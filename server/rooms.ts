import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { WebSocket } from 'ws';
import type {
  AccountView,
  BotDifficulty,
  ChatMessage,
  ClientMessage,
  ForgeDesign,
  GameMode,
  LeaderboardEntry,
  LobbyMember,
  MatchSummary,
  OperatorClass,
  PickupWeaponId,
  PlaylistId,
  PlayerProfile,
  QueueUpdate,
  RoomSettings,
  RoomState,
  RoomStatus,
  RoomSummary,
  ServerMessage,
  Team,
  VoicePresence,
} from '../shared/types';
import { ARMOR_COLORS, EMBLEMS, LOADOUT_WEAPONS, MODES, OPERATOR_CLASSES, PLAYLISTS, RANKS, TICK_RATE } from '../shared/weapons';
import {
  BUILTIN_MAPS,
  FORGE_MAP_ID,
  defaultSettingsForMode,
  mapNameFor,
  resolveMap,
  sanitizeForgeDesign,
  sanitizeRoomSettings,
} from '../shared/maps';
import { clamp, randomId } from '../shared/collision';
import { Match } from './match';
import type { MatchPlayerSeed } from './match';
import { CloudSaveStore } from './cloudStore';
import { AccountStore } from './accountStore';

const OPEN = 1;
const MAX_MESSAGE_BYTES = 16_384;
// WebRTC offers/answers can grow past the normal message cap when a browser
// lists many ICE candidates. Let voice signalling use a larger frame limit,
// while every other message type keeps the 16 KB guard.
const MAX_VOICE_SIGNAL_BYTES = 49_152;
// Cloud backup codes are opaque strings up to 60,000 chars. The envelope adds a
// small JSON header, so cloudSave gets its own frame ceiling below.
const MAX_CLOUD_SAVE_FRAME_BYTES = 65_536;
const VOICE_SIGNAL_WINDOW_MS = 10_000;
const MAX_VOICE_SIGNALS_PER_WINDOW = 200;
// Failed account sign-in/registration attempts are throttled per session.
const ACCOUNT_AUTH_WINDOW_MS = 30_000;
const ACCOUNT_AUTH_MAX_FAILURES = 10;

/** Public server safety limits and timers. Exported for tests and documentation. */
export const SERVER_LIMITS = {
  maxSessions: 500,
  maxRooms: 200,
  helloTimeoutMs: 10_000,
  resumeGraceMs: 90_000,
  gameInputPerWindow: 300,
  gameInputWindowMs: 2_000,
  nonInputPerWindow: 240,
  nonInputWindowMs: 10_000,
  roomActionsPerWindow: 30,
  roomActionWindowMs: 10_000,
  queueSkillFallbackMs: 8_000,
  maxReports: 200,
} as const;
const BOT_NAMES = [
  'Vesper', 'Kestrel', 'Mantis', 'Onyx', 'Rook', 'Sable', 'Talon', 'Wraith',
  'Cinder', 'Echo', 'Havoc', 'Juno', 'Nyx', 'Orbit', 'Pyre', 'Quill',
  'Rift', 'Vex', 'Warden', 'Zephyr',
];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Constant-time developer key check. An unset server key always locks developer mode. */
function developerKeyMatches(candidate: unknown): boolean {
  const expected = (process.env.DEVELOPER_MODE_KEY ?? '').trim();
  if (!expected || typeof candidate !== 'string') return false;
  const supplied = candidate.trim();
  if (!supplied || supplied.length > 256) return false;
  const a = createHash('sha256').update(supplied, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(a, b);
}

interface ClientSession {
  id: string;
  ws: WebSocket;
  profile: PlayerProfile;
  alive: boolean;
  roomId: string | null;
  queue: PlaylistId | null;
  queueSince: number | null;
  queuePartyId: string | null;
  /** Local career level supplied at hello, clamped for skill-aware matchmaking. */
  level: number;
  /** Secret token used to resume an active match after a short disconnect. */
  resumeToken: string;
  resumeExpiresAt: number | null;
  ping: number;
  lastPingT: number | null;
  lastPingAt: number | null;
  voice: { muted: boolean; speaking: boolean };
  lastChatAt: number;
  lastChatText: string;
  voiceSignalWindowAt: number;
  voiceSignalCount: number;
  inputWindowAt: number;
  inputCount: number;
  messageWindowAt: number;
  messageCount: number;
  roomActionWindowAt: number;
  roomActionCount: number;
  accountAuthWindowAt: number;
  accountAuthFailures: number;
  /** Account session token proven by register/login/me, used to credit finished matches. */
  accountToken: string | null;
  /** Server-verified Developer Mode; never set by client-controlled input. */
  developerMode: boolean;
}

interface QueueEntry {
  playerId: string;
  joinedAt: number;
  level: number;
  partyId: string | null;
}

interface PlayerReport {
  at: number;
  roomId: string;
  targetId: string;
  targetName: string;
  reason: string;
}

interface MemberInternal {
  id: string;
  name: string;
  color: string;
  emblem: string;
  operator: OperatorClass;
  primaryWeapon?: PickupWeaponId;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  team: Team;
  ready: boolean;
  level: number;
  rank: string;
  connected: boolean;
  /** Squad group from a lobby queue; members of one party stay together. */
  partyId?: string | null;
}

interface RoomInternal {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: RoomStatus;
  settings: RoomSettings;
  mapName: string;
  members: MemberInternal[];
  chat: ChatMessage[];
  createdAt: number;
  summary: MatchSummary | null;
  isMatchmaking: boolean;
  match: Match | null;
  endHandled: boolean;
  endedAt: number | null;
  cleanupAt: number | null;
  lastSnapshotAt: number;
}

interface QueueBucket {
  playlist: PlaylistId;
  mode: GameMode;
  mapId: string;
  entries: QueueEntry[];
  startedAt: number;
}

function makeResumeToken(): string {
  return randomBytes(24).toString('base64url');
}

function levelBand(level: number): 0 | 1 | 2 {
  if (level >= 25) return 2;
  if (level >= 10) return 1;
  return 0;
}

function sanitizeLevel(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1;
  return clamp(Math.round(n), 1, 1000);
}

function sanitizeReportReason(raw: unknown): string {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
  return text || 'No reason provided';
}

function isRoomAction(type: string): boolean {
  switch (type) {
    case 'queue':
    case 'roomQueue':
    case 'cancelQueue':
    case 'createRoom':
    case 'joinRoom':
    case 'leaveRoom':
    case 'roomReady':
    case 'roomSwitchTeam':
    case 'roomUpdate':
    case 'roomAddBot':
    case 'roomRemoveBot':
    case 'roomKick':
    case 'roomStart':
    case 'roomRematch':
    case 'roomReturn':
    case 'reportPlayer':
    case 'cloudSave':
    case 'cloudLoad':
    case 'accountRegister':
    case 'accountLogin':
    case 'accountSync':
    case 'accountLogout':
    case 'accountMe':
    case 'accountChangePassphrase':
    case 'accountGenerateRecoveryCodes':
    case 'accountRecover':
    case 'leaderboardGet':
      return true;
    default:
      return false;
  }
}

type IncomingMessage = ClientMessage & Record<string, unknown>;

export class RoomManager {
  private readonly sessions = new Map<string, ClientSession>();
  private readonly rooms = new Map<string, RoomInternal>();
  private readonly queues = new Map<PlaylistId, QueueBucket>();
  private readonly reports: PlayerReport[] = [];
  private readonly cloudStore: CloudSaveStore;
  private readonly accountStore: AccountStore;
  private stepTimer: ReturnType<typeof setInterval> | null = null;
  private secondTimer: ReturnType<typeof setInterval> | null = null;
  private readonly startedAt = Date.now();
  private readonly helloTimeoutMs: number;

  constructor(
    options: {
      helloTimeoutMs?: number;
      cloudStore?: CloudSaveStore;
      cloudSaveFile?: string;
      accountStore?: AccountStore;
      accountFile?: string;
    } = {},
  ) {
    this.helloTimeoutMs = options.helloTimeoutMs ?? SERVER_LIMITS.helloTimeoutMs;
    this.cloudStore = options.cloudStore ?? new CloudSaveStore({ filePath: options.cloudSaveFile });
    this.accountStore = options.accountStore ?? new AccountStore({ filePath: options.accountFile });
    this.stepTimer = setInterval(() => this.stepRoomTicks(), 1000 / TICK_RATE);
    this.secondTimer = setInterval(() => this.secondTick(), 1000);
    // Do not hold the event loop open because of timers.
    this.stepTimer.unref?.();
    this.secondTimer.unref?.();
  }

  destroy(): void {
    if (this.stepTimer) clearInterval(this.stepTimer);
    if (this.secondTimer) clearInterval(this.secondTimer);
    this.stepTimer = null;
    this.secondTimer = null;
    for (const s of this.sessions.values()) {
      try {
        s.ws.close();
      } catch {
        // ignore
      }
    }
    this.sessions.clear();
    this.rooms.clear();
    this.queues.clear();
    this.reports.length = 0;
  }

  /** Public global leaderboard, also served over HTTP at /api/leaderboard. */
  leaderboard(limit?: number): LeaderboardEntry[] {
    return this.accountStore.leaderboard(limit);
  }

  stats(): { rooms: number; players: number; uptime: number; reports: number } {
    return {
      rooms: this.rooms.size,
      players: this.sessions.size,
      uptime: Math.floor((Date.now() - this.startedAt) / 1000),
      reports: this.reports.length,
    };
  }

  // ---------- WebSocket connection lifecycle ----------

  handleConnection(ws: WebSocket): void {
    let session: ClientSession | null = null;
    const helloTimer = setTimeout(() => {
      if (session) return;
      try {
        ws.close(1008, 'Hello timeout');
      } catch {
        // ignore
      }
    }, this.helloTimeoutMs);
    helloTimer.unref?.();

    ws.on('message', (data, isBinary) => {
      try {
        // Ignore messages from a socket that has been replaced by a resume.
        if (session && session.ws !== ws) return;
        if (isBinary) return;
        const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
        if (text.length > MAX_CLOUD_SAVE_FRAME_BYTES) {
          try {
            ws.close(1009, 'Message too large');
          } catch {
            // ignore
          }
          return;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          if (session) this.sendError(session, 'Invalid message format.', 'BAD_JSON');
          return;
        }
        if (!parsed || typeof parsed !== 'object' || typeof (parsed as { type?: unknown }).type !== 'string') {
          if (session) this.sendError(session, 'Invalid message.', 'BAD_MESSAGE');
          return;
        }
        const frameType = (parsed as { type?: unknown }).type;
        const isVoiceSignal = frameType === 'voiceSignal';
        // Account register/sync can carry the same 60,000-character backup as cloudSave.
        const isCloudSave =
          frameType === 'cloudSave' ||
          frameType === 'accountRegister' ||
          frameType === 'accountSync';
        const frameLimit = isCloudSave
          ? MAX_CLOUD_SAVE_FRAME_BYTES
          : isVoiceSignal
            ? MAX_VOICE_SIGNAL_BYTES
            : MAX_MESSAGE_BYTES;
        if (text.length > frameLimit) {
          try {
            ws.close(1009, 'Message too large');
          } catch {
            // ignore
          }
          return;
        }
        const msg = parsed as IncomingMessage;
        if (!session) {
          if (msg.type !== 'hello') {
            this.sendRaw(ws, { type: 'error', message: 'Send a hello message first.', code: 'HELLO_REQUIRED' });
            try {
              ws.close(1008, 'Hello required');
            } catch {
              // ignore
            }
            return;
          }
          clearTimeout(helloTimer);
          session = this.onHello(ws, msg);
          return;
        }
        this.handleMessage(session, msg);
      } catch (err) {
        console.error('[ws] message handler error:', err);
        if (session) this.sendError(session, 'Server could not process that message.', 'INTERNAL');
      }
    });

    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (!session) return;
      // A resumed socket replaces the old one. Ignore a late close from the old socket.
      if (session.ws !== ws) return;
      session.alive = false;
      try {
        this.onDisconnect(session);
      } catch (err) {
        console.error('[ws] disconnect handler error:', err);
      }
      if (session.resumeExpiresAt === null) this.sessions.delete(session.id);
    });

    ws.on('error', () => {
      // 'close' fires after error; cleanup happens there.
    });
  }

  private onHello(ws: WebSocket, msg: IncomingMessage): ClientSession | null {
    const level = sanitizeLevel((msg as { level?: unknown }).level);
    const resumeRaw = typeof (msg as { resumeToken?: unknown }).resumeToken === 'string'
      ? (msg as { resumeToken: string }).resumeToken.trim()
      : '';

    if (resumeRaw) {
      const existing = [...this.sessions.values()].find((s) => s.resumeToken === resumeRaw);
      const room = existing?.roomId ? this.rooms.get(existing.roomId) : undefined;
      const member = existing && room ? this.memberFor(room, existing.id) : undefined;
      const now = Date.now();
      // A live session can be taken over while its old socket is still half-open
      // (Wi-Fi drop or network switch). A suspended session needs an unexpired grace window.
      const resumable = Boolean(
        existing && (existing.alive || (existing.resumeExpiresAt !== null && existing.resumeExpiresAt > now)),
      );
      const active = room?.status === 'countdown' || room?.status === 'playing';
      const ended = room?.status === 'ended' && room.summary !== null;
      if (existing && room && room.match && member && resumable && (active || ended) && room.match.reconnectPlayer(existing.id)) {
        this.attachResumedSession(ws, existing, room, member, level);
        this.send(existing, {
          type: 'welcome',
          id: existing.id,
          profile: existing.profile,
          serverTime: Date.now(),
          resumeToken: existing.resumeToken,
          resumed: true,
        });
        const state = this.buildRoomState(room);
        this.send(existing, { type: 'room', room: state });
        const snapshot = room.match.buildSnapshot(existing.id);
        this.send(existing, { type: 'matchStart', room: state, snapshot });
        room.match.clearEvents();
        if (ended && room.summary) {
          this.send(existing, { type: 'matchSummary', summary: room.summary });
        }
        this.broadcastRoom(room);
        this.sendVoicePresence(room);
        return existing;
      }
    }

    if (this.sessions.size >= SERVER_LIMITS.maxSessions) {
      this.sendRaw(ws, { type: 'error', message: 'Server is full. Try again soon.', code: 'SERVER_FULL' });
      try {
        ws.close(1013, 'Server full');
      } catch {
        // ignore
      }
      return null;
    }

    const rawPrimary = (msg as { primaryWeapon?: unknown }).primaryWeapon;
    const primaryWeapon = sanitizePrimaryWeapon(rawPrimary);
    const profile: PlayerProfile = {
      name: sanitizeName((msg as { name?: unknown }).name, 16, 'Recruit'),
      color: sanitizeColor((msg as { color?: unknown }).color),
      emblem: sanitizeEmblem((msg as { emblem?: unknown }).emblem),
      operator: sanitizeOperator((msg as { operator?: unknown }).operator),
      ...(primaryWeapon ? { primaryWeapon } : {}),
    };
    const id = randomId('p-');
    const resumeToken = makeResumeToken();
    const session: ClientSession = {
      id,
      ws,
      profile,
      alive: true,
      roomId: null,
      queue: null,
      queueSince: null,
      queuePartyId: null,
      level,
      resumeToken,
      resumeExpiresAt: null,
      ping: 28,
      lastPingT: null,
      lastPingAt: null,
      voice: { muted: true, speaking: false },
      lastChatAt: 0,
      lastChatText: '',
      voiceSignalWindowAt: 0,
      voiceSignalCount: 0,
      inputWindowAt: 0,
      inputCount: 0,
      messageWindowAt: 0,
      messageCount: 0,
      roomActionWindowAt: 0,
      roomActionCount: 0,
      accountAuthWindowAt: 0,
      accountAuthFailures: 0,
      accountToken: null,
      developerMode: false,
    };
    this.sessions.set(id, session);
    this.send(session, { type: 'welcome', id, profile, serverTime: Date.now(), resumeToken, resumed: false });
    this.send(session, { type: 'roomList', rooms: this.publicRoomList() });
    return session;
  }

  /** Swap the resumed socket into the kept session and restore their room membership. */
  private attachResumedSession(
    ws: WebSocket,
    existing: ClientSession,
    room: RoomInternal,
    member: MemberInternal,
    level: number,
  ): void {
    const oldWs = existing.ws;
    existing.ws = ws;
    existing.alive = true;
    existing.resumeExpiresAt = null;
    existing.developerMode = false;
    existing.level = level;
    existing.queue = null;
    existing.queueSince = null;
    existing.queuePartyId = null;
    existing.inputWindowAt = 0;
    existing.inputCount = 0;
    existing.messageWindowAt = 0;
    existing.messageCount = 0;
    existing.roomActionWindowAt = 0;
    existing.roomActionCount = 0;
    existing.accountAuthWindowAt = 0;
    existing.accountAuthFailures = 0;
    existing.lastChatAt = 0;
    existing.lastChatText = '';
    member.connected = true;
    member.level = level;
    member.rank = rankForLevel(level);
    room.cleanupAt = null;
    this.ensureConnectedHost(room);
    // Release a half-open old socket. Its message/close handlers ignore it because
    // existing.ws now points at the new socket.
    if (oldWs !== ws && oldWs.readyState === OPEN) {
      try {
        oldWs.close(1000, 'Resumed elsewhere');
      } catch {
        // ignore
      }
    }
  }

  /** Promote a connected human when the recorded host is missing or disconnected. */
  private ensureConnectedHost(room: RoomInternal): boolean {
    const host = this.memberFor(room, room.hostId);
    if (host && host.connected) return false;
    return this.promoteHost(room);
  }

  private onDisconnect(session: ClientSession): void {
    this.removeFromQueue(session, false);
    const room = session.roomId ? this.rooms.get(session.roomId) : undefined;
    if (room?.match && (room.status === 'countdown' || room.status === 'playing')) {
      this.suspendForResume(session, room);
      return;
    }
    session.resumeExpiresAt = null;
    if (session.roomId) this.leaveRoomInternal(session, 'disconnect');
  }

  /** Keep an active-match player and their bot-controlled body for the resume grace window. */
  private suspendForResume(session: ClientSession, room: RoomInternal): void {
    const now = Date.now();
    session.alive = false;
    session.resumeExpiresAt = now + SERVER_LIMITS.resumeGraceMs;
    session.voice = { muted: true, speaking: false };
    session.queue = null;
    session.queueSince = null;
    session.queuePartyId = null;
    const member = this.memberFor(room, session.id);
    if (member) {
      member.connected = false;
      member.ready = false;
    }
    room.match?.disconnectPlayer(session.id);
    if (room.hostId === session.id) this.promoteHost(room);
    this.broadcastRoom(room);
    this.sendVoicePresence(room);
    if (this.connectedHumans(room).length === 0) {
      this.scheduleRoomCleanup(room, now, SERVER_LIMITS.resumeGraceMs + 5_000);
    }
  }

  private hasPendingResumeInRoom(room: RoomInternal): boolean {
    for (const s of this.sessions.values()) {
      if (s.roomId === room.id && s.resumeExpiresAt !== null) return true;
    }
    return false;
  }

  private scheduleRoomCleanup(room: RoomInternal, now: number, minDelayMs: number): void {
    let delay = minDelayMs;
    for (const s of this.sessions.values()) {
      if (s.roomId === room.id && s.resumeExpiresAt !== null) {
        delay = Math.max(delay, s.resumeExpiresAt - now + 5_000);
      }
    }
    room.cleanupAt = now + Math.max(0, delay);
  }

  /** Per-session message rate limits. Game input is capped separately so 30-60 Hz play stays smooth. */
  private allowMessage(session: ClientSession, type: string): boolean {
    const now = Date.now();
    if (type === 'gameInput') {
      if (now - session.inputWindowAt >= SERVER_LIMITS.gameInputWindowMs) {
        session.inputWindowAt = now;
        session.inputCount = 0;
      }
      session.inputCount += 1;
      return session.inputCount <= SERVER_LIMITS.gameInputPerWindow;
    }
    if (now - session.messageWindowAt >= SERVER_LIMITS.nonInputWindowMs) {
      session.messageWindowAt = now;
      session.messageCount = 0;
    }
    if (session.messageCount >= SERVER_LIMITS.nonInputPerWindow) {
      if (session.messageCount === SERVER_LIMITS.nonInputPerWindow) {
        this.sendError(session, 'Too many messages. Slow down.', 'RATE_LIMITED');
      }
      session.messageCount += 1;
      return false;
    }
    session.messageCount += 1;
    if (isRoomAction(type)) {
      if (now - session.roomActionWindowAt >= SERVER_LIMITS.roomActionWindowMs) {
        session.roomActionWindowAt = now;
        session.roomActionCount = 0;
      }
      if (session.roomActionCount >= SERVER_LIMITS.roomActionsPerWindow) {
        if (session.roomActionCount === SERVER_LIMITS.roomActionsPerWindow) {
          this.sendError(session, 'Too many room actions. Slow down.', 'RATE_LIMITED');
        }
        session.roomActionCount += 1;
        return false;
      }
      session.roomActionCount += 1;
    }
    return true;
  }

  private handleMessage(session: ClientSession, msg: IncomingMessage): void {
    if (msg.type === 'cloudSave' || msg.type === 'cloudLoad') {
      this.handleCloudMessage(session, msg);
      return;
    }
    if (
      msg.type === 'accountRegister' ||
      msg.type === 'accountLogin' ||
      msg.type === 'accountSync' ||
      msg.type === 'accountLogout' ||
      msg.type === 'accountMe' ||
      msg.type === 'accountChangePassphrase' ||
      msg.type === 'accountGenerateRecoveryCodes' ||
      msg.type === 'accountRecover' ||
      msg.type === 'leaderboardGet'
    ) {
      this.handleAccountMessage(session, msg);
      return;
    }
    if (!this.allowMessage(session, msg.type)) return;
    switch (msg.type) {
      case 'listRooms':
        this.send(session, { type: 'roomList', rooms: this.publicRoomList() });
        break;
      case 'queue':
        this.startQueue(session, (msg as { playlist?: unknown }).playlist);
        break;
      case 'roomQueue':
        this.roomQueue(session, (msg as { playlist?: unknown }).playlist);
        break;
      case 'cancelQueue':
        this.removeFromQueue(session, true);
        break;
      case 'createRoom':
        this.createRoom(session, msg);
        break;
      case 'joinRoom':
        this.joinRoom(session, (msg as { roomId?: unknown }).roomId, (msg as { code?: unknown }).code);
        break;
      case 'leaveRoom':
        this.leaveRoomInternal(session, 'leave');
        this.send(session, { type: 'room', room: null });
        this.pushRoomList();
        break;
      case 'updateProfile':
        this.updateProfile(session, (msg as { profile?: unknown }).profile);
        break;
      case 'roomReady':
        this.roomReady(session, Boolean((msg as { ready?: unknown }).ready));
        break;
      case 'roomSwitchTeam':
        this.roomSwitchTeam(session);
        break;
      case 'roomUpdate':
        this.roomUpdate(session, (msg as { patch?: unknown }).patch, (msg as { name?: unknown }).name);
        break;
      case 'roomAddBot':
        this.roomAddBot(session);
        break;
      case 'roomRemoveBot':
        this.roomRemoveBot(session, String((msg as { playerId?: unknown }).playerId ?? ''));
        break;
      case 'roomKick':
        this.roomKick(session, String((msg as { playerId?: unknown }).playerId ?? ''));
        break;
      case 'reportPlayer':
        this.reportPlayer(session, (msg as { playerId?: unknown }).playerId, (msg as { reason?: unknown }).reason);
        break;
      case 'roomStart':
        this.roomStart(session);
        break;
      case 'roomRematch':
        this.roomRematch(session);
        break;
      case 'roomReturn':
        this.roomReturn(session);
        break;
      case 'roomChat':
        this.roomChat(session, (msg as { text?: unknown }).text, (msg as { channel?: unknown }).channel);
        break;
      case 'gameInput': {
        const room = session.roomId ? this.rooms.get(session.roomId) : null;
        if (room?.match && (room.status === 'playing' || room.status === 'countdown')) {
          room.match.handleInput(session.id, (msg as { input?: unknown }).input);
        }
        break;
      }
      case 'setDevMode': {
        const key = (msg as { key?: unknown }).key;
        const enabled = (msg as { enabled?: unknown }).enabled === true;
        const unlocked = developerKeyMatches(key);
        session.developerMode = unlocked ? enabled : false;
        const room = session.roomId ? this.rooms.get(session.roomId) : null;
        if (room?.match) room.match.setDeveloperMode(session.id, session.developerMode);
        this.send(session, { type: 'devMode', unlocked, enabled: session.developerMode });
        break;
      }
      case 'voiceSignal': {
        const room = this.getRoom(session);
        if (!room) break;
        const to = String((msg as { to?: unknown }).to ?? '');
        const target = this.sessions.get(to);
        if (!target || !target.alive || target.id === session.id) break;
        // Voice is room audio: only relay between members of the same room.
        if (target.roomId !== room.id) break;
        if (!this.memberFor(room, session.id) || !this.memberFor(room, target.id)) break;
        const data = (msg as { data?: unknown }).data;
        if (!data || typeof data !== 'object' || Array.isArray(data)) break;
        let wireSize = 0;
        try {
          wireSize = JSON.stringify(data).length;
        } catch {
          break;
        }
        if (wireSize > MAX_VOICE_SIGNAL_BYTES) break;
        const now = Date.now();
        if (now - session.voiceSignalWindowAt >= VOICE_SIGNAL_WINDOW_MS) {
          session.voiceSignalWindowAt = now;
          session.voiceSignalCount = 0;
        }
        if (session.voiceSignalCount >= MAX_VOICE_SIGNALS_PER_WINDOW) break;
        session.voiceSignalCount += 1;
        this.send(target, { type: 'voiceSignal', from: session.id, data });
        break;
      }
      case 'voicePresence': {
        const room = session.roomId ? this.rooms.get(session.roomId) : null;
        if (!room) break;
        const muted = Boolean((msg as { muted?: unknown }).muted);
        const speaking = Boolean((msg as { speaking?: unknown }).speaking) && !muted;
        session.voice = { muted, speaking };
        this.sendVoicePresence(room, session.id);
        break;
      }
      case 'ping': {
        const now = Date.now();
        const t = Number((msg as { t?: unknown }).t);
        if (session.lastPingT !== null && session.lastPingAt !== null && Number.isFinite(t)) {
          const rtt = now - session.lastPingAt - (t - session.lastPingT);
          if (rtt >= 0 && rtt < 3000) session.ping = Math.round(session.ping * 0.65 + rtt * 0.35);
        }
        if (Number.isFinite(t)) {
          session.lastPingT = t;
          session.lastPingAt = now;
        }
        this.send(session, { type: 'pong', t: Number.isFinite(t) ? t : 0, serverTime: now });
        break;
      }
      case 'hello':
        this.sendError(session, 'Already connected.', 'ALREADY_HELLO');
        break;
      default:
        this.sendError(session, 'Unknown message type.', 'UNKNOWN_TYPE');
    }
  }

  /** Recovery-code cloud saves. Always replies with cloudResult so client promises settle. */
  private handleCloudMessage(session: ClientSession, msg: IncomingMessage): void {
    const action: 'save' | 'load' = msg.type === 'cloudSave' ? 'save' : 'load';
    const rawId = (msg as { requestId?: unknown }).requestId;
    const rawRequestId = typeof rawId === 'string' ? rawId : '';
    const validRequestId = rawRequestId.length > 0 && rawRequestId.length <= 80 && rawRequestId.trim().length > 0;
    // Echo a bounded id even for malformed requests so the client promise settles.
    const requestId = validRequestId ? rawRequestId : rawRequestId.slice(0, 80);
    const reply = (payload: { ok: boolean; code?: string; data?: string; updatedAt?: number; message?: string }): void => {
      this.send(session, { type: 'cloudResult', requestId, action, ...payload });
    };
    if (!validRequestId) {
      reply({ ok: false, message: 'Cloud request id is invalid.' });
      return;
    }
    if (!this.allowMessage(session, msg.type)) {
      reply({ ok: false, message: 'Too many cloud save requests. Slow down.' });
      return;
    }
    if (action === 'save') {
      const rawData = (msg as { data?: unknown }).data;
      const rawCode = (msg as { code?: unknown }).code;
      const result = this.cloudStore.save(rawData, rawCode);
      if (result.ok) reply({ ok: true, code: result.code, updatedAt: result.updatedAt });
      else reply({ ok: false, message: result.message });
      return;
    }
    const result = this.cloudStore.load((msg as { code?: unknown }).code);
    if (result.ok) reply({ ok: true, code: result.code, data: result.data, updatedAt: result.updatedAt });
    else reply({ ok: false, message: result.message });
  }

  /** Save a backup for an account and link the resulting cloud recovery code. */
  private applyAccountCloudBackup(token: string, rawSaveData: unknown, rawCloudCode: unknown): AccountView | null {
    const hasData = typeof rawSaveData === 'string' && rawSaveData.length > 0;
    if (!hasData) {
      const rawCode = typeof rawCloudCode === 'string' && rawCloudCode.trim() ? rawCloudCode : '';
      if (!rawCode) return null;
      const loaded = this.cloudStore.load(rawCode);
      if (!loaded.ok) return null;
      const linked = this.accountStore.linkCloudCode(token, loaded.code);
      return linked.ok ? linked.account : null;
    }
    const rawCode = typeof rawCloudCode === 'string' && rawCloudCode.trim() ? rawCloudCode : undefined;
    let saved = this.cloudStore.save(rawSaveData, rawCode);
    if (!saved.ok && rawCode && /not found/i.test(saved.message)) {
      // The old recovery code is gone; make a fresh one for this account.
      saved = this.cloudStore.save(rawSaveData);
    }
    if (!saved.ok) return null;
    const linked = this.accountStore.linkCloudCode(token, saved.code);
    return linked.ok ? linked.account : null;
  }

  /** Cloud accounts and the global leaderboard. Always replies so client promises settle. */
  private handleAccountMessage(session: ClientSession, msg: IncomingMessage): void {
    const type = msg.type as
      | 'accountRegister'
      | 'accountLogin'
      | 'accountSync'
      | 'accountLogout'
      | 'accountMe'
      | 'accountChangePassphrase'
      | 'accountGenerateRecoveryCodes'
      | 'accountRecover'
      | 'leaderboardGet';
    const action:
      | 'register'
      | 'login'
      | 'sync'
      | 'logout'
      | 'me'
      | 'changePassphrase'
      | 'recoveryCodes'
      | 'recover'
      | undefined =
      type === 'accountRegister'
        ? 'register'
        : type === 'accountLogin'
          ? 'login'
          : type === 'accountSync'
            ? 'sync'
            : type === 'accountLogout'
              ? 'logout'
              : type === 'accountMe'
                ? 'me'
                : type === 'accountChangePassphrase'
                  ? 'changePassphrase'
                  : type === 'accountGenerateRecoveryCodes'
                    ? 'recoveryCodes'
                    : type === 'accountRecover'
                      ? 'recover'
                      : undefined;
    const rawId = (msg as { requestId?: unknown }).requestId;
    const rawRequestId = typeof rawId === 'string' ? rawId : '';
    const validRequestId = rawRequestId.length > 0 && rawRequestId.length <= 80 && rawRequestId.trim().length > 0;
    const requestId = validRequestId ? rawRequestId : rawRequestId.slice(0, 80);

    if (type === 'leaderboardGet') {
      if (!validRequestId) {
        this.send(session, { type: 'error', message: 'Leaderboard request id is invalid.', code: 'BAD_REQUEST', requestId: requestId || undefined });
        return;
      }
      if (!this.allowMessage(session, msg.type)) {
        this.send(session, { type: 'error', message: 'Too many leaderboard requests. Slow down.', code: 'RATE_LIMITED', requestId });
        return;
      }
      this.send(session, { type: 'leaderboard', requestId, entries: this.accountStore.leaderboard(), updatedAt: Date.now() });
      return;
    }

    const reply = (payload: {
      ok: boolean;
      message?: string;
      token?: string;
      account?: AccountView;
      leaderboard?: LeaderboardEntry[];
      recoveryCodes?: string[];
    }): void => {
      this.send(session, { type: 'accountState', requestId, ...(action ? { action } : {}), ...payload });
    };
    if (!validRequestId) {
      reply({ ok: false, message: 'Account request id is invalid.' });
      return;
    }
    if (!this.allowMessage(session, msg.type)) {
      reply({ ok: false, message: 'Too many account requests. Slow down.' });
      return;
    }

    const now = Date.now();
    const tokenValue = (msg as { token?: unknown }).token;
    const token = typeof tokenValue === 'string' ? tokenValue : '';

    if (type === 'accountRegister' || type === 'accountLogin' || type === 'accountRecover') {
      if (now - session.accountAuthWindowAt >= ACCOUNT_AUTH_WINDOW_MS) {
        session.accountAuthWindowAt = now;
        session.accountAuthFailures = 0;
      }
      if (session.accountAuthFailures >= ACCOUNT_AUTH_MAX_FAILURES) {
        reply({ ok: false, message: 'Too many account attempts. Wait a moment and try again.' });
        return;
      }
      if (type === 'accountRegister') {
        const result = this.accountStore.register(
          (msg as { name?: unknown }).name,
          (msg as { passphrase?: unknown }).passphrase,
        );
        if (!result.ok) {
          session.accountAuthFailures += 1;
          reply({ ok: false, message: result.message });
          return;
        }
        session.accountAuthFailures = 0;
        const issuedToken = result.session.token;
        session.accountToken = issuedToken;
        let account = result.session.account;
        const rawSaveData = (msg as { saveData?: unknown }).saveData;
        const rawCloudCode = (msg as { cloudCode?: unknown }).cloudCode;
        const linked = this.applyAccountCloudBackup(issuedToken, rawSaveData, rawCloudCode);
        if (linked) account = linked;
        const message =
          typeof rawSaveData === 'string' && rawSaveData.length > 0 && !linked
            ? 'Account created, but the cloud backup could not be saved. Use SYNC PROGRESS to try again.'
            : undefined;
        reply({ ok: true, ...(message ? { message } : {}), token: issuedToken, account, leaderboard: this.accountStore.leaderboard() });
        return;
      }
      if (type === 'accountRecover') {
        const result = this.accountStore.recover(
          (msg as { name?: unknown }).name,
          (msg as { recoveryCode?: unknown }).recoveryCode,
          (msg as { newPassphrase?: unknown }).newPassphrase,
        );
        if (!result.ok) {
          session.accountAuthFailures += 1;
          reply({ ok: false, message: result.message });
          return;
        }
        session.accountAuthFailures = 0;
        session.accountToken = result.session.token;
        reply({ ok: true, token: result.session.token, account: result.session.account, leaderboard: this.accountStore.leaderboard() });
        return;
      }
      const result = this.accountStore.login((msg as { name?: unknown }).name, (msg as { passphrase?: unknown }).passphrase);
      if (!result.ok) {
        session.accountAuthFailures += 1;
        reply({ ok: false, message: result.message });
        return;
      }
      session.accountAuthFailures = 0;
      session.accountToken = result.session.token;
      reply({ ok: true, token: result.session.token, account: result.session.account, leaderboard: this.accountStore.leaderboard() });
      return;
    }

    if (type === 'accountMe') {
      const account = this.accountStore.authenticate(token);
      if (!account) {
        reply({ ok: false, message: 'Session expired. Sign in again.' });
        return;
      }
      session.accountToken = token;
      reply({ ok: true, account, leaderboard: this.accountStore.leaderboard() });
      return;
    }

    if (type === 'accountLogout') {
      this.accountStore.logout(token);
      if (session.accountToken === token) session.accountToken = null;
      reply({ ok: true, message: 'Signed out.' });
      return;
    }

    if (type === 'accountChangePassphrase') {
      if (now - session.accountAuthWindowAt >= ACCOUNT_AUTH_WINDOW_MS) {
        session.accountAuthWindowAt = now;
        session.accountAuthFailures = 0;
      }
      if (session.accountAuthFailures >= ACCOUNT_AUTH_MAX_FAILURES) {
        reply({ ok: false, message: 'Too many account attempts. Wait a moment and try again.' });
        return;
      }
      const result = this.accountStore.changePassphrase(
        token,
        (msg as { currentPassphrase?: unknown }).currentPassphrase,
        (msg as { newPassphrase?: unknown }).newPassphrase,
      );
      if (!result.ok) {
        session.accountAuthFailures += 1;
        reply({ ok: false, message: result.message });
        return;
      }
      session.accountAuthFailures = 0;
      // The change revokes old sessions; this socket keeps working with the new token.
      session.accountToken = result.session.token;
      reply({ ok: true, token: result.session.token, account: result.session.account, leaderboard: this.accountStore.leaderboard() });
      return;
    }

    if (type === 'accountGenerateRecoveryCodes') {
      if (now - session.accountAuthWindowAt >= ACCOUNT_AUTH_WINDOW_MS) {
        session.accountAuthWindowAt = now;
        session.accountAuthFailures = 0;
      }
      if (session.accountAuthFailures >= ACCOUNT_AUTH_MAX_FAILURES) {
        reply({ ok: false, message: 'Too many account attempts. Wait a moment and try again.' });
        return;
      }
      const result = this.accountStore.generateRecoveryCodes(
        token,
        (msg as { currentPassphrase?: unknown }).currentPassphrase,
      );
      if (!result.ok) {
        session.accountAuthFailures += 1;
        reply({ ok: false, message: result.message });
        return;
      }
      session.accountAuthFailures = 0;
      session.accountToken = token;
      reply({
        ok: true,
        recoveryCodes: result.codes,
        account: result.account,
        leaderboard: this.accountStore.leaderboard(),
      });
      return;
    }

    // accountSync: uploads cloud save/settings data and refreshes the account view.
    // Career counters from the client are ignored; finished matches credit them.
    const synced = this.accountStore.sync(token);
    if (!synced.ok) {
      reply({ ok: false, message: synced.message });
      return;
    }
    session.accountToken = token;
    let account = synced.account;
    let warning: string | undefined;
    const rawSaveData = (msg as { saveData?: unknown }).saveData;
    if (typeof rawSaveData === 'string' && rawSaveData.length > 0) {
      const linked = this.applyAccountCloudBackup(token, rawSaveData, (msg as { cloudCode?: unknown }).cloudCode);
      if (linked) account = linked;
      else warning = 'Account refreshed, but the cloud backup could not be updated.';
    }
    reply({
      ok: true,
      ...(warning ? { message: warning } : {}),
      token,
      account,
      leaderboard: this.accountStore.leaderboard(),
    });
  }

  // ---------- Low level send helpers ----------

  private sendRaw(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState !== OPEN) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private send(session: ClientSession, msg: ServerMessage): void {
    if (!session.alive) return;
    this.sendRaw(session.ws, msg);
  }

  private sendError(session: ClientSession, message: string, code = 'ERROR'): void {
    this.send(session, { type: 'error', message, code });
  }

  private connectedHumans(room: RoomInternal): MemberInternal[] {
    return room.members.filter((m) => !m.isBot && m.connected && this.sessions.get(m.id)?.roomId === room.id && this.sessions.get(m.id)?.alive);
  }

  private memberFor(room: RoomInternal, id: string): MemberInternal | undefined {
    return room.members.find((m) => m.id === id);
  }

  private sessionFor(room: RoomInternal, id: string): ClientSession | undefined {
    const s = this.sessions.get(id);
    if (!s || !s.alive || s.roomId !== room.id) return undefined;
    return s;
  }

  private buildRoomState(room: RoomInternal): RoomState {
    const members: LobbyMember[] = room.members.map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      emblem: m.emblem,
      operator: m.operator,
      isBot: m.isBot,
      team: m.team,
      ready: m.isBot || m.id === room.hostId ? true : m.ready,
      isHost: m.id === room.hostId,
      level: m.level,
      rank: m.rank,
      connected: m.isBot ? true : m.connected,
    }));
    return {
      id: room.id,
      code: room.code,
      name: room.name,
      hostId: room.hostId,
      status: room.status,
      settings: room.settings,
      mapName: room.mapName,
      members,
      chat: room.chat.slice(-60),
      createdAt: room.createdAt,
      summary: room.summary,
      isMatchmaking: room.isMatchmaking,
    };
  }

  private broadcastRoom(room: RoomInternal): void {
    const state = this.buildRoomState(room);
    for (const h of this.connectedHumans(room)) {
      const s = this.sessionFor(room, h.id);
      if (s) this.send(s, { type: 'room', room: state });
    }
  }

  private publicRoomList(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (room.status !== 'lobby' || room.settings.isPrivate || room.isMatchmaking) continue;
      const host = this.memberFor(room, room.hostId);
      const humans = room.members.filter((m) => !m.isBot).length;
      out.push({
        id: room.id,
        name: room.name,
        hostName: host?.name ?? 'Unknown',
        status: room.status,
        mode: room.settings.mode,
        mapId: room.settings.mapId,
        mapName: room.mapName,
        players: room.members.length,
        maxPlayers: room.settings.maxPlayers,
        isPrivate: room.settings.isPrivate,
        isMatchmaking: room.isMatchmaking,
      });
    }
    return out;
  }

  private pushRoomList(): void {
    const rooms = this.publicRoomList();
    for (const s of this.sessions.values()) {
      if (s.alive && !s.roomId) this.send(s, { type: 'roomList', rooms });
    }
  }

  // ---------- Matchmaking queue ----------

  private emptyQueueUpdate(): QueueUpdate {
    return { inQueue: false, playlist: null, mode: null, humans: 0, etaSeconds: null, squad: 0 };
  }

  private queueBucketFor(playlist: PlaylistId, now: number): QueueBucket {
    let bucket = this.queues.get(playlist);
    if (!bucket) {
      const cfg = pickMatchConfig(playlist);
      bucket = { playlist, mode: cfg.mode, mapId: cfg.mapId, entries: [], startedAt: now };
      this.queues.set(playlist, bucket);
    }
    return bucket;
  }

  private queueUpdateFor(session: ClientSession, bucket: QueueBucket | undefined): QueueUpdate {
    if (!bucket || !session.queue) return this.emptyQueueUpdate();
    const myEntry = bucket.entries.find((e) => e.playerId === session.id);
    if (!myEntry) return this.emptyQueueUpdate();
    const myBand = levelBand(myEntry.level);
    const peers = bucket.entries.filter((e) => levelBand(e.level) === myBand);
    const humans = Math.max(1, peers.length);
    const squad = myEntry.partyId
      ? Math.max(1, bucket.entries.filter((e) => e.partyId === myEntry.partyId).length)
      : 1;
    const elapsed = Date.now() - bucket.startedAt;
    return {
      inQueue: true,
      playlist: bucket.playlist,
      mode: bucket.mode,
      humans,
      etaSeconds: humans >= 2 ? 0 : Math.max(0, Math.ceil((5_000 - elapsed) / 1000)),
      squad,
    };
  }

  private sendQueueUpdate(session: ClientSession): void {
    if (!session.queue) {
      this.send(session, { type: 'queueUpdate', update: this.emptyQueueUpdate() });
      return;
    }
    this.send(session, { type: 'queueUpdate', update: this.queueUpdateFor(session, this.queues.get(session.queue)) });
  }

  private startQueue(session: ClientSession, playlistRaw: unknown): void {
    if (typeof playlistRaw !== 'string' || !(playlistRaw in PLAYLISTS)) {
      this.sendError(session, 'Unknown playlist.', 'BAD_PLAYLIST');
      return;
    }
    const playlist = playlistRaw as PlaylistId;
    if (session.roomId) {
      this.leaveRoomInternal(session, 'leave');
      this.send(session, { type: 'room', room: null });
      this.pushRoomList();
    }
    this.removeFromQueue(session, false);
    const now = Date.now();
    const bucket = this.queueBucketFor(playlist, now);
    bucket.entries.push({ playerId: session.id, joinedAt: now, level: session.level, partyId: null });
    session.queue = playlist;
    session.queueSince = now;
    session.queuePartyId = null;
    this.evaluateQueues();
    if (session.alive && session.queue === playlist) this.sendQueueUpdate(session);
  }

  /** Host queues every connected human in the lobby as one squad that stays together. */
  private roomQueue(session: ClientSession, playlistRaw: unknown): void {
    if (typeof playlistRaw !== 'string' || !(playlistRaw in PLAYLISTS)) {
      this.sendError(session, 'Unknown playlist.', 'BAD_PLAYLIST');
      return;
    }
    const playlist = playlistRaw as PlaylistId;
    const room = this.getRoom(session);
    if (!room) {
      this.sendError(session, 'Join a lobby before queuing as a squad.', 'NOT_IN_LOBBY');
      return;
    }
    if (!this.requireHost(session, room)) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'Squads can only queue from the lobby.', 'NOT_IN_LOBBY');
      return;
    }
    const members: { member: MemberInternal; session: ClientSession }[] = [];
    for (const h of this.connectedHumans(room)) {
      const s = this.sessionFor(room, h.id);
      if (s) members.push({ member: h, session: s });
    }
    if (members.length === 0) return;
    const now = Date.now();
    const partyId = randomId('party-');
    const squadLevel = sanitizeLevel(
      members.reduce((sum, m) => sum + m.session.level, 0) / members.length,
    );
    this.deleteRoom(room, true);
    const bucket = this.queueBucketFor(playlist, now);
    for (const { session: s } of members) {
      this.removeFromQueue(s, false);
      s.queue = playlist;
      s.queueSince = now;
      s.queuePartyId = partyId;
      bucket.entries.push({ playerId: s.id, joinedAt: now, level: squadLevel, partyId });
    }
    for (const { session: s } of members) if (s.alive) this.sendQueueUpdate(s);
    this.evaluateQueues();
    for (const { session: s } of members) if (s.alive && s.queue === playlist) this.sendQueueUpdate(s);
  }

  private removeFromQueue(session: ClientSession, sendUpdate: boolean): void {
    const playlist = session.queue;
    if (!playlist) {
      if (sendUpdate) this.sendQueueUpdate(session);
      return;
    }
    session.queue = null;
    session.queueSince = null;
    session.queuePartyId = null;
    const bucket = this.queues.get(playlist);
    if (bucket) {
      bucket.entries = bucket.entries.filter((e) => e.playerId !== session.id);
      if (bucket.entries.length === 0) this.queues.delete(playlist);
    }
    if (sendUpdate) this.sendQueueUpdate(session);
  }

  /**
   * Prefer players in the same skill band. A lone player falls back to bots after 5 s.
   * Mixed bands wait up to queueSkillFallbackMs, then combine. Squads never split.
   */
  private pickQueueSessions(bucket: QueueBucket, now: number): ClientSession[] {
    if (bucket.entries.length === 0) return [];
    const groups = new Map<string, QueueEntry[]>();
    for (const e of bucket.entries) {
      const key = e.partyId ?? `solo:${e.playerId}`;
      const list = groups.get(key);
      if (list) list.push(e);
      else groups.set(key, [e]);
    }
    const earliest = (g: QueueEntry[]): number => Math.min(...g.map((e) => e.joinedAt));
    const allGroups = [...groups.values()].sort((a, b) => earliest(a) - earliest(b));
    const totalHumans = bucket.entries.length;
    const oldest = Math.min(...bucket.entries.map((e) => e.joinedAt));
    const waited = now - oldest;
    let chosenGroups: QueueEntry[][] | null = null;

    if (waited >= SERVER_LIMITS.queueSkillFallbackMs && totalHumans >= 2) {
      chosenGroups = allGroups;
    } else {
      const byBand = new Map<number, QueueEntry[][]>();
      for (const g of allGroups) {
        const band = levelBand(g[0].level);
        const list = byBand.get(band);
        if (list) list.push(g);
        else byBand.set(band, [g]);
      }
      let best: { groups: QueueEntry[][]; humans: number; oldest: number } | null = null;
      for (const gs of byBand.values()) {
        const humans = gs.reduce((sum, g) => sum + g.length, 0);
        const first = Math.min(...gs.map(earliest));
        if (humans >= 2 && (!best || humans > best.humans || (humans === best.humans && first < best.oldest))) {
          best = { groups: gs, humans, oldest: first };
        }
      }
      if (best) chosenGroups = best.groups;
      else if (totalHumans === 1 && waited >= 5_000) chosenGroups = allGroups;
    }
    if (!chosenGroups) return [];

    const picked: QueueEntry[] = [];
    for (const g of chosenGroups) {
      if (picked.length + g.length > 12) continue;
      picked.push(...g);
      if (picked.length === 12) break;
    }
    const selected: ClientSession[] = [];
    for (const e of picked) {
      const s = this.sessions.get(e.playerId);
      if (s && s.alive && s.queue === bucket.playlist && !s.roomId) selected.push(s);
    }
    return selected;
  }

  private evaluateQueues(): void {
    const now = Date.now();
    for (const bucket of [...this.queues.values()]) {
      // Remove entries whose session vanished or left the queue.
      bucket.entries = bucket.entries.filter((e) => {
        const s = this.sessions.get(e.playerId);
        return Boolean(s && s.alive && s.queue === bucket.playlist && !s.roomId);
      });
      if (bucket.entries.length === 0) {
        this.queues.delete(bucket.playlist);
        continue;
      }
      if (this.rooms.size >= SERVER_LIMITS.maxRooms) continue;
      const taken = this.pickQueueSessions(bucket, now);
      if (taken.length === 0) continue;

      const takenIds = new Set(taken.map((s) => s.id));
      const takenParty = new Map(taken.map((s) => [s.id, s.queuePartyId]));
      bucket.entries = bucket.entries.filter((e) => !takenIds.has(e.playerId));
      if (bucket.entries.length === 0) this.queues.delete(bucket.playlist);

      for (const s of taken) {
        s.queue = null;
        s.queueSince = null;
        s.queuePartyId = null;
        this.send(s, { type: 'queueUpdate', update: this.emptyQueueUpdate() });
      }

      const mode = bucket.mode;
      const base = defaultSettingsForMode(mode);
      const humans = taken.length;
      const botCount = Math.max(0, 8 - humans);
      const settings = sanitizeRoomSettings(
        { ...base, mode, mapId: bucket.mapId, botCount, maxPlayers: Math.max(8, humans), isPrivate: true, customMap: null },
        base,
      );
      const room: RoomInternal = {
        id: randomId('r-'),
        code: this.uniqueCode(),
        name: sanitizeRoomName(`${PLAYLISTS[bucket.playlist].name}: ${MODES[mode].name}`, 28),
        hostId: taken[0].id,
        status: 'lobby',
        settings,
        mapName: mapNameFor(settings.mapId, null),
        members: [],
        chat: [],
        createdAt: now,
        summary: null,
        isMatchmaking: true,
        match: null,
        endHandled: false,
        endedAt: null,
        cleanupAt: null,
        lastSnapshotAt: 0,
      };
      // Assign a whole squad to the same team. Solo players are groups of one.
      const partyGroups = new Map<string, ClientSession[]>();
      for (const s of taken) {
        const key = takenParty.get(s.id) ?? `solo:${s.id}`;
        const group = partyGroups.get(key);
        if (group) group.push(s);
        else partyGroups.set(key, [s]);
      }
      for (const group of partyGroups.values()) {
        const team = this.chooseBalancedTeam(room);
        for (const s of group) {
          const member: MemberInternal = {
            id: s.id,
            name: s.profile.name,
            color: s.profile.color,
            emblem: s.profile.emblem,
            operator: s.profile.operator ?? 'assault',
            ...(s.profile.primaryWeapon ? { primaryWeapon: s.profile.primaryWeapon } : {}),
            isBot: false,
            team,
            ready: true,
            level: s.level,
            rank: rankForLevel(s.level),
            connected: true,
            partyId: takenParty.get(s.id) ?? null,
          };
          room.members.push(member);
          s.roomId = room.id;
          s.voice = { muted: true, speaking: false };
        }
      }
      this.rooms.set(room.id, room);
      this.reconcileBots(room, botCount);
      this.startMatch(room);
    }
  }

  /** Expire unanswered resume tokens and clean up their room membership. */
  private expirePendingResumes(now: number): void {
    for (const [id, s] of [...this.sessions.entries()]) {
      if (s.resumeExpiresAt === null || now < s.resumeExpiresAt) continue;
      const room = s.roomId ? this.rooms.get(s.roomId) : undefined;
      s.resumeExpiresAt = null;
      s.roomId = null;
      this.sessions.delete(id);
      if (!room) continue;
      room.members = room.members.filter((m) => m.id !== id);
      if (room.status === 'ended' && room.summary) this.refreshSummary(room);
      this.ensureConnectedHost(room);
      if (this.connectedHumans(room).length === 0) {
        if (this.hasPendingResumeInRoom(room)) {
          let latest = now;
          for (const other of this.sessions.values()) {
            if (other.roomId === room.id && other.resumeExpiresAt !== null) {
              latest = Math.max(latest, other.resumeExpiresAt);
            }
          }
          room.cleanupAt = latest + 5_000;
        } else {
          room.cleanupAt = now;
        }
      } else {
        this.broadcastRoom(room);
        this.sendVoicePresence(room);
        this.pushRoomList();
      }
    }
  }

  private secondTick(): void {
    try {
      const now = Date.now();
      this.expirePendingResumes(now);
      this.evaluateQueues();
      for (const s of this.sessions.values()) {
        if (s.alive && s.queue) this.sendQueueUpdate(s);
      }
      for (const room of [...this.rooms.values()]) {
        if (room.cleanupAt !== null && now >= room.cleanupAt) {
          this.deleteRoom(room, true);
          continue;
        }
        if (room.status === 'ended' && room.endedAt !== null && now - room.endedAt > 120_000) {
          this.deleteRoom(room, true);
          continue;
        }
        if (room.status === 'lobby' && this.connectedHumans(room).length === 0) {
          this.deleteRoom(room, false);
        }
      }
    } catch (err) {
      console.error('[rooms] second tick error:', err);
    }
  }

  // ---------- Room creation, joining and leaving ----------

  private uniqueCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      let taken = false;
      for (const r of this.rooms.values()) if (r.code === code) taken = true;
      if (!taken) return code;
    }
    return randomId('').toUpperCase().slice(0, 6).padEnd(6, 'X');
  }

  private sanitizeProfilePatch(session: ClientSession, raw: unknown): Partial<PlayerProfile> {
    if (!raw || typeof raw !== 'object') return {};
    const p = raw as Record<string, unknown>;
    const patch: Partial<PlayerProfile> = {};
    if (typeof p.name === 'string') {
      const n = sanitizeName(p.name, 16, '');
      if (n) patch.name = n;
    }
    if (p.color !== undefined) patch.color = sanitizeColor(p.color);
    if (typeof p.emblem === 'string' && EMBLEMS.includes(p.emblem)) patch.emblem = p.emblem;
    if (typeof p.operator === 'string' && (OPERATOR_CLASSES as readonly string[]).includes(p.operator)) {
      patch.operator = p.operator as OperatorClass;
    }
    if (p.primaryWeapon !== undefined) {
      const primary = sanitizePrimaryWeapon(p.primaryWeapon);
      if (primary) patch.primaryWeapon = primary;
    }
    return patch;
  }

  private updateProfile(session: ClientSession, raw: unknown): void {
    const patch = this.sanitizeProfilePatch(session, raw);
    session.profile = { ...session.profile, ...patch };
    const room = session.roomId ? this.rooms.get(session.roomId) : null;
    if (room) {
      const m = this.memberFor(room, session.id);
      if (m) {
        if (patch.name) m.name = patch.name;
        if (patch.color) m.color = patch.color;
        if (patch.emblem) m.emblem = patch.emblem;
        if (patch.operator) m.operator = patch.operator;
        if (patch.primaryWeapon) m.primaryWeapon = patch.primaryWeapon;
      }
      room.match?.updateProfile(session.id, patch);
      this.broadcastRoom(room);
    }
    this.pushRoomList();
  }

  private createRoom(session: ClientSession, msg: IncomingMessage): void {
    if (this.rooms.size >= SERVER_LIMITS.maxRooms) {
      this.sendError(session, 'Server is at the room limit. Try again soon.', 'SERVER_FULL');
      return;
    }
    if (session.roomId) {
      this.leaveRoomInternal(session, 'leave');
      this.send(session, { type: 'room', room: null });
    }
    this.removeFromQueue(session, false);

    const playlistRaw = (msg as { playlist?: unknown }).playlist;
    const playlist = typeof playlistRaw === 'string' && playlistRaw in PLAYLISTS ? (playlistRaw as PlaylistId) : null;
    const cfg = playlist ? pickMatchConfig(playlist) : null;
    const reqRaw = (msg as { settings?: unknown }).settings;
    const req = (reqRaw && typeof reqRaw === 'object' ? reqRaw : {}) as Partial<RoomSettings>;
    const mode: GameMode = cfg ? cfg.mode : (req.mode && req.mode in MODES ? req.mode : 'slayer');
    const base = defaultSettingsForMode(mode);
    const mapId = req.mapId ?? (cfg ? cfg.mapId : base.mapId);
    const merged: Partial<RoomSettings> = {
      ...base,
      ...req,
      mode,
      mapId,
      killGoal: req.killGoal ?? base.killGoal,
      timeLimit: req.timeLimit ?? base.timeLimit,
      botCount: req.botCount ?? base.botCount,
      maxPlayers: req.maxPlayers ?? base.maxPlayers,
      customMap: req.customMap ?? null,
      isPrivate: req.isPrivate ?? false,
    };
    if (merged.mapId === FORGE_MAP_ID && !sanitizeForgeDesign(merged.customMap)) {
      this.sendError(session, 'A valid Forge map is required for a custom map room.', 'BAD_MAP');
      return;
    }
    const settings = sanitizeRoomSettings(merged, base);
    if (settings.mapId === FORGE_MAP_ID && !settings.customMap) {
      this.sendError(session, 'Forge map data is invalid.', 'BAD_MAP');
      return;
    }

    const now = Date.now();
    const reqName = sanitizeRoomName((msg as { name?: unknown }).name, 28);
    const fallbackName = playlist ? `${PLAYLISTS[playlist].name}: ${MODES[mode].name}` : `${session.profile.name}'s Custom Game`;
    const room: RoomInternal = {
      id: randomId('r-'),
      code: this.uniqueCode(),
      name: reqName || sanitizeRoomName(fallbackName, 28),
      hostId: session.id,
      status: 'lobby',
      settings,
      mapName: mapNameFor(settings.mapId, settings.customMap),
      members: [
        {
          id: session.id,
          name: session.profile.name,
          color: session.profile.color,
          emblem: session.profile.emblem,
          operator: session.profile.operator ?? 'assault',
          ...(session.profile.primaryWeapon ? { primaryWeapon: session.profile.primaryWeapon } : {}),
          isBot: false,
          team: 'alpha',
          ready: true,
          level: session.level,
          rank: rankForLevel(session.level),
          connected: true,
        },
      ],
      chat: [],
      createdAt: now,
      summary: null,
      isMatchmaking: false,
      match: null,
      endHandled: false,
      endedAt: null,
      cleanupAt: null,
      lastSnapshotAt: 0,
    };
    this.rooms.set(room.id, room);
    session.roomId = room.id;
    session.voice = { muted: true, speaking: false };
    this.reconcileBots(room, settings.botCount);
    this.send(session, { type: 'room', room: this.buildRoomState(room) });
    this.sendVoicePresence(room);
    this.pushRoomList();
  }

  private joinRoom(session: ClientSession, roomIdRaw: unknown, codeRaw: unknown): void {
    const now = Date.now();
    let room: RoomInternal | undefined;
    if (typeof roomIdRaw === 'string' && roomIdRaw) {
      room = this.rooms.get(roomIdRaw);
    } else if (typeof codeRaw === 'string' && codeRaw.trim()) {
      const code = codeRaw.trim().toUpperCase().slice(0, 6);
      room = [...this.rooms.values()].find((r) => r.code === code);
    }
    if (!room) {
      this.sendError(session, 'Room not found. Check the room code.', 'ROOM_NOT_FOUND');
      return;
    }
    if (room.isMatchmaking) {
      this.sendError(session, 'Matchmaking games cannot be joined directly.', 'MATCHMAKING_ROOM');
      return;
    }
    if (room.status !== 'lobby') {
      this.sendError(session, 'That game has already started.', 'ROOM_IN_GAME');
      return;
    }
    if (session.roomId === room.id) {
      this.send(session, { type: 'room', room: this.buildRoomState(room) });
      return;
    }
    if (room.members.length >= room.settings.maxPlayers) {
      this.sendError(session, 'That room is full.', 'ROOM_FULL');
      return;
    }
    if (session.roomId) {
      this.leaveRoomInternal(session, 'leave');
      this.send(session, { type: 'room', room: null });
    }
    this.removeFromQueue(session, false);
    const member: MemberInternal = {
      id: session.id,
      name: session.profile.name,
      color: session.profile.color,
      emblem: session.profile.emblem,
      operator: session.profile.operator ?? 'assault',
      ...(session.profile.primaryWeapon ? { primaryWeapon: session.profile.primaryWeapon } : {}),
      isBot: false,
      team: this.chooseBalancedTeam(room),
      ready: false,
      level: session.level,
      rank: rankForLevel(session.level),
      connected: true,
    };
    room.members.push(member);
    session.roomId = room.id;
    session.voice = { muted: true, speaking: false };
    void now;
    this.broadcastRoom(room);
    this.sendVoicePresence(room);
    this.pushRoomList();
  }

  private promoteHost(room: RoomInternal): boolean {
    const next = this.connectedHumans(room)[0];
    if (!next) return false;
    room.hostId = next.id;
    next.ready = true;
    return true;
  }

  private deleteRoom(room: RoomInternal, notify: boolean): void {
    if (!this.rooms.has(room.id)) return;
    this.rooms.delete(room.id);
    for (const m of room.members) {
      if (m.isBot) continue;
      const s = this.sessions.get(m.id);
      if (!s || s.roomId !== room.id) continue;
      s.roomId = null;
      s.resumeExpiresAt = null;
      if (!s.alive) {
        this.sessions.delete(s.id);
        continue;
      }
      if (notify) {
        this.send(s, { type: 'room', room: null });
        this.send(s, { type: 'voicePresence', presence: { playerId: '', muted: true, speaking: false }, members: [] });
      }
    }
    room.match = null;
    room.members = [];
    this.pushRoomList();
  }

  private leaveRoomInternal(session: ClientSession, _reason: 'leave' | 'disconnect'): void {
    const roomId = session.roomId;
    if (!roomId) return;
    session.roomId = null;
    session.resumeExpiresAt = null;
    const room = this.rooms.get(roomId);
    if (!room) return;
    const member = this.memberFor(room, session.id);
    if (!member) return;
    const now = Date.now();
    const active = room.status === 'countdown' || room.status === 'playing';
    if (active && room.match) {
      member.connected = false;
      member.ready = false;
      session.voice = { muted: true, speaking: false };
      room.match.disconnectPlayer(session.id);
      if (room.hostId === session.id) this.promoteHost(room);
      this.broadcastRoom(room);
      this.sendVoicePresence(room);
      if (this.connectedHumans(room).length === 0) this.scheduleRoomCleanup(room, now, 15_000);
      return;
    }
    room.members = room.members.filter((m) => m.id !== session.id);
    if (room.hostId === session.id) this.promoteHost(room);
    if (room.status === 'ended' && room.summary) this.refreshSummary(room);
    if (!room.members.some((m) => !m.isBot)) {
      this.deleteRoom(room, false);
      return;
    }
    if (this.connectedHumans(room).length === 0) {
      this.deleteRoom(room, false);
      return;
    }
    this.broadcastRoom(room);
    this.sendVoicePresence(room);
    this.pushRoomList();
  }

  // ---------- Host and member room controls ----------

  private getRoom(session: ClientSession): RoomInternal | null {
    return session.roomId ? this.rooms.get(session.roomId) ?? null : null;
  }

  private requireHost(session: ClientSession, room: RoomInternal): boolean {
    if (room.hostId !== session.id) {
      this.sendError(session, 'Only the host can do that.', 'NOT_HOST');
      return false;
    }
    return true;
  }

  private roomReady(session: ClientSession, ready: boolean): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'The match has already started.', 'NOT_IN_LOBBY');
      return;
    }
    const m = this.memberFor(room, session.id);
    if (!m) return;
    m.ready = m.id === room.hostId ? true : ready;
    this.broadcastRoom(room);
  }

  private roomSwitchTeam(session: ClientSession): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'Teams are locked after the match starts.', 'NOT_IN_LOBBY');
      return;
    }
    const m = this.memberFor(room, session.id);
    if (!m) return;
    m.team = m.team === 'alpha' ? 'bravo' : 'alpha';
    m.ready = m.id === room.hostId ? true : false;
    this.broadcastRoom(room);
  }

  private roomUpdate(session: ClientSession, patchRaw: unknown, nameRaw: unknown): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (!this.requireHost(session, room)) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'Settings can only be changed in the lobby.', 'NOT_IN_LOBBY');
      return;
    }
    const patch = (patchRaw && typeof patchRaw === 'object' ? patchRaw : {}) as Partial<RoomSettings>;
    const current = room.settings;
    const humans = room.members.filter((m) => !m.isBot).length;
    if (patch.maxPlayers !== undefined && Number(patch.maxPlayers) < humans) {
      this.sendError(session, 'Too many players in the room for that capacity.', 'CAPACITY');
      return;
    }
    const nextMode: GameMode = typeof patch.mode === 'string' && patch.mode in MODES ? patch.mode : current.mode;
    const modeChanged = nextMode !== current.mode;
    const mapId = patch.mapId ?? current.mapId;
    const customMap = patch.customMap !== undefined ? patch.customMap : room.settings.customMap;
    const merged: Partial<RoomSettings> = {
      ...current,
      ...patch,
      mode: nextMode,
      mapId,
      killGoal: patch.killGoal ?? (modeChanged ? MODES[nextMode].defaultGoal : current.killGoal),
      timeLimit: patch.timeLimit ?? (modeChanged ? MODES[nextMode].defaultTime : current.timeLimit),
      botCount: patch.botCount ?? current.botCount,
      maxPlayers: patch.maxPlayers ?? current.maxPlayers,
      customMap: customMap ?? null,
    };
    if (mapId === FORGE_MAP_ID && !sanitizeForgeDesign(customMap)) {
      this.sendError(session, 'A valid Forge map is required for a custom map room.', 'BAD_MAP');
      return;
    }
    const next = sanitizeRoomSettings(merged, current);
    if (next.mapId === FORGE_MAP_ID && !next.customMap) {
      this.sendError(session, 'Forge map data is invalid.', 'BAD_MAP');
      return;
    }
    if (typeof nameRaw === 'string') {
      const newName = sanitizeRoomName(nameRaw, 28);
      if (newName) room.name = newName;
    }
    room.settings = next;
    room.mapName = mapNameFor(next.mapId, next.customMap);
    this.reconcileBots(room, next.botCount);
    this.broadcastRoom(room);
    this.pushRoomList();
  }

  private roomAddBot(session: ClientSession): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (!this.requireHost(session, room)) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'Bots can only be added in the lobby.', 'NOT_IN_LOBBY');
      return;
    }
    if (room.members.length >= room.settings.maxPlayers) {
      this.sendError(session, 'Room is full. Increase player capacity or remove a bot.', 'ROOM_FULL');
      return;
    }
    const bots = room.members.filter((m) => m.isBot).length;
    if (bots >= 9) {
      this.sendError(session, 'Bot limit reached.', 'BOT_LIMIT');
      return;
    }
    room.members.push(this.createBotMember(room));
    room.settings = { ...room.settings, botCount: room.members.filter((m) => m.isBot).length };
    this.broadcastRoom(room);
    this.pushRoomList();
  }

  private roomRemoveBot(session: ClientSession, playerId: string): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (!this.requireHost(session, room)) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'Bots can only be removed in the lobby.', 'NOT_IN_LOBBY');
      return;
    }
    const target = this.memberFor(room, playerId);
    if (!target || !target.isBot) {
      this.sendError(session, 'Bot not found.', 'NOT_FOUND');
      return;
    }
    room.members = room.members.filter((m) => m.id !== playerId);
    room.settings = { ...room.settings, botCount: room.members.filter((m) => m.isBot).length };
    this.broadcastRoom(room);
    this.pushRoomList();
  }

  private roomKick(session: ClientSession, playerId: string): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (!this.requireHost(session, room)) return;
    const active = room.status === 'countdown' || room.status === 'playing';
    if (room.status !== 'lobby' && !active) {
      this.sendError(session, 'Players can only be kicked in the lobby or during a match.', 'NOT_IN_LOBBY');
      return;
    }
    if (!playerId || playerId === room.hostId) return;
    const target = this.memberFor(room, playerId);
    if (!target) {
      this.sendError(session, 'Player not found.', 'NOT_FOUND');
      return;
    }
    if (target.isBot) {
      if (room.status !== 'lobby') {
        this.sendError(session, 'Bots can only be removed in the lobby.', 'NOT_IN_LOBBY');
        return;
      }
      room.members = room.members.filter((m) => m.id !== playerId);
      room.settings = { ...room.settings, botCount: room.members.filter((m) => m.isBot).length };
      this.broadcastRoom(room);
      this.pushRoomList();
      return;
    }
    if (active) {
      target.connected = false;
      target.ready = false;
      const s = this.sessions.get(playerId);
      if (s) {
        s.resumeExpiresAt = null;
        s.developerMode = false;
        s.voice = { muted: true, speaking: false };
        if (s.roomId === room.id) s.roomId = null;
        if (s.alive) {
          this.send(s, { type: 'kicked', reason: 'You were removed from the match.' });
          this.send(s, { type: 'room', room: null });
        } else {
          this.sessions.delete(s.id);
        }
      }
      room.match?.disconnectPlayer(playerId);
      room.members = room.members.filter((m) => m.id !== playerId);
      this.broadcastRoom(room);
      this.sendVoicePresence(room);
      this.pushRoomList();
      return;
    }
    room.members = room.members.filter((m) => m.id !== playerId);
    const s = this.sessions.get(playerId);
    if (s) {
      if (s.roomId === room.id) s.roomId = null;
      s.resumeExpiresAt = null;
      s.voice = { muted: true, speaking: false };
      this.send(s, { type: 'kicked', reason: 'You were removed from the lobby.' });
      this.send(s, { type: 'room', room: null });
    }
    if (!room.members.some((m) => !m.isBot) || this.connectedHumans(room).length === 0) {
      this.deleteRoom(room, false);
      return;
    }
    this.broadcastRoom(room);
    this.sendVoicePresence(room);
    this.pushRoomList();
  }

  /** Store a concise report for review. The log does not include the reporter identity. */
  private reportPlayer(session: ClientSession, targetRaw: unknown, reasonRaw: unknown): void {
    const room = this.getRoom(session);
    if (!room) {
      this.sendError(session, 'Join a room before reporting a player.', 'NOT_IN_ROOM');
      return;
    }
    const targetId = typeof targetRaw === 'string' ? targetRaw : '';
    if (!targetId || targetId === session.id) {
      this.sendError(session, 'Choose another player to report.', 'NOT_FOUND');
      return;
    }
    const target = this.memberFor(room, targetId);
    if (!target || target.isBot) {
      this.sendError(session, 'Player not found in this room.', 'NOT_FOUND');
      return;
    }
    const reason = sanitizeReportReason(reasonRaw);
    this.reports.push({
      at: Date.now(),
      roomId: room.id,
      targetId,
      targetName: target.name,
      reason,
    });
    if (this.reports.length > SERVER_LIMITS.maxReports) {
      this.reports.splice(0, this.reports.length - SERVER_LIMITS.maxReports);
    }
    console.warn(`[report] target=${target.name} room=${room.id} reason=${reason}`);
  }

  private roomStart(session: ClientSession): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (!this.requireHost(session, room)) return;
    if (room.status !== 'lobby') {
      this.sendError(session, 'The match has already started.', 'ALREADY_STARTED');
      return;
    }
    const humans = this.connectedHumans(room);
    const notReady = humans.filter((m) => m.id !== room.hostId && !m.ready);
    if (!room.isMatchmaking && notReady.length > 0) {
      this.sendError(session, 'All players must be ready.', 'NOT_READY');
      return;
    }
    this.reconcileBots(room, room.settings.botCount);
    this.startMatch(room);
  }

  private roomRematch(session: ClientSession): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (!this.requireHost(session, room)) return;
    if (room.status !== 'ended') {
      this.sendError(session, 'A rematch is only available after a match ends.', 'NOT_ENDED');
      return;
    }
    this.startMatch(room);
  }

  private roomReturn(session: ClientSession): void {
    const room = this.getRoom(session);
    if (!room) return;
    if (room.status !== 'ended') {
      this.sendError(session, 'Returning to the lobby is only available after a match.', 'NOT_ENDED');
      return;
    }
    room.status = 'lobby';
    room.summary = null;
    room.match = null;
    room.endHandled = false;
    room.endedAt = null;
    room.cleanupAt = null;
    room.lastSnapshotAt = 0;
    room.isMatchmaking = false;
    room.settings = { ...room.settings };
    if (!this.memberFor(room, room.hostId) || !this.memberFor(room, room.hostId)?.connected) this.promoteHost(room);
    for (const m of room.members) {
      m.ready = m.isBot || m.id === room.hostId;
      m.connected = m.isBot ? true : Boolean(this.sessionFor(room, m.id));
    }
    room.mapName = mapNameFor(room.settings.mapId, room.settings.customMap);
    this.addSystemChat(room, 'Returned to the lobby.');
    this.broadcastRoom(room);
    this.sendVoicePresence(room);
    this.pushRoomList();
  }

  // ---------- Bots and team helpers ----------

  private chooseBalancedTeam(room: RoomInternal): Team {
    let a = 0;
    let b = 0;
    for (const m of room.members) {
      if (m.team === 'alpha') a++;
      else b++;
    }
    return a <= b ? 'alpha' : 'bravo';
  }

  private createBotMember(room: RoomInternal): MemberInternal {
    const used = new Set(room.members.map((m) => m.name));
    let name = BOT_NAMES.find((n) => !used.has(n));
    if (!name) {
      let i = 2;
      while (used.has(`Vex ${i}`)) i++;
      name = `Vex ${i}`;
    }
    const level = 4 + Math.floor(Math.random() * 26);
    const botIndex = room.members.filter((m) => m.isBot).length;
    const operator = OPERATOR_CLASSES[botIndex % OPERATOR_CLASSES.length];
    const member: MemberInternal = {
      id: `bot-${randomId('')}`,
      name,
      color: ARMOR_COLORS[Math.floor(Math.random() * ARMOR_COLORS.length)],
      emblem: EMBLEMS[Math.floor(Math.random() * EMBLEMS.length)],
      operator,
      isBot: true,
      botDifficulty: room.settings.botDifficulty,
      team: this.chooseBalancedTeam(room),
      ready: true,
      level,
      rank: rankForLevel(level),
      connected: true,
    };
    return member;
  }

  private reconcileBots(room: RoomInternal, desiredInput: number): void {
    const humans = room.members.filter((m) => !m.isBot).length;
    const desired = Math.min(clamp(Math.round(Number(desiredInput) || 0), 0, 9), Math.max(0, room.settings.maxPlayers - humans));
    let bots = room.members.filter((m) => m.isBot);
    if (bots.length > desired) {
      const removeIds = new Set(bots.slice(desired).map((m) => m.id));
      room.members = room.members.filter((m) => !removeIds.has(m.id));
      bots = room.members.filter((m) => m.isBot);
    }
    while (bots.length < desired) {
      const bot = this.createBotMember(room);
      room.members.push(bot);
      bots.push(bot);
    }
    for (const b of bots) b.botDifficulty = room.settings.botDifficulty;
    room.settings = { ...room.settings, botCount: bots.length };
  }

  private refreshSummary(room: RoomInternal): void {
    const summary = room.summary;
    if (!summary) return;
    const keep = new Set(room.members.map((m) => m.id));
    const players = summary.players.filter((p) => keep.has(p.id));
    const next: MatchSummary = {
      ...summary,
      players,
      xpGained: players.filter((p) => !p.isBot).reduce((sum, p) => sum + p.xp, 0),
      replay: { ...summary.replay, players: summary.replay.players.filter((p) => keep.has(p.id)) },
    };
    room.summary = next;
  }

  // ---------- Starting matches and ticking ----------

  private assignInfectionTeams(room: RoomInternal): void {
    const total = room.members.length;
    for (const m of room.members) m.team = 'alpha';
    if (total < 2) return;
    const infectedCount = clamp(Math.floor(total * 0.25), 1, total - 1);
    const bots = room.members.filter((m) => m.isBot);
    // Group humans by squad so a queued party is never split between roles.
    const groups = new Map<string, MemberInternal[]>();
    const humanUnits: MemberInternal[][] = [];
    for (const m of room.members) {
      if (m.isBot) continue;
      const key = m.partyId ? `party:${m.partyId}` : `solo:${m.id}`;
      let group = groups.get(key);
      if (!group) {
        group = [];
        groups.set(key, group);
        humanUnits.push(group);
      }
      group.push(m);
    }
    const nonHostUnits = humanUnits.filter((g) => !g.some((m) => m.id === room.hostId));
    const hostUnit = humanUnits.find((g) => g.some((m) => m.id === room.hostId));
    const units: MemberInternal[][] = [
      ...bots.map((b) => [b]),
      ...nonHostUnits,
      ...(hostUnit ? [hostUnit] : []),
    ];
    let infected = 0;
    for (const unit of units) {
      if (infected >= infectedCount) break;
      // Keep at least one survivor so the round can be won.
      if (infected + unit.length > total - 1) continue;
      for (const m of unit) m.team = 'bravo';
      infected += unit.length;
    }
    if (infected === 0) {
      // Only a single squad that fills the whole room cannot stay whole and still
      // leave a survivor. Split one non-host player so Infection remains playable.
      const pick =
        room.members.find((m) => !m.isBot && m.id !== room.hostId) ??
        room.members.find((m) => m.id !== room.hostId) ??
        room.members[0];
      if (pick) pick.team = 'bravo';
    }
  }

  private ensureBothTeams(room: RoomInternal): void {
    if (room.members.length < 2) return;
    const alpha = room.members.filter((m) => m.team === 'alpha');
    const bravo = room.members.filter((m) => m.team === 'bravo');
    if (alpha.length > 0 && bravo.length > 0) return;
    const full = alpha.length === 0 ? 'bravo' : 'alpha';
    const empty = alpha.length === 0 ? 'alpha' : 'bravo';
    const movers = room.members.filter((m) => m.team === full && m.id !== room.hostId);
    const pick = movers.find((m) => m.isBot) ?? movers[movers.length - 1] ?? null;
    if (pick) pick.team = empty;
  }

  private startMatch(room: RoomInternal): void {
    if (room.status === 'countdown' || room.status === 'playing') return;
    this.reconcileBots(room, room.settings.botCount);
    room.members = room.members.filter((m) => m.isBot || (m.connected && this.sessionFor(room, m.id) !== undefined));
    const humans = this.connectedHumans(room);
    if (humans.length === 0) {
      for (const h of room.members) if (!h.isBot) h.connected = false;
      if (!humans.length) return;
    }
    if (!humans.some((h) => h.id === room.hostId)) this.promoteHost(room);
    if (room.settings.mode === 'infection') this.assignInfectionTeams(room);
    else this.ensureBothTeams(room);

    const map = resolveMap(room.settings.mapId, room.settings.customMap);
    const seeds: MatchPlayerSeed[] = room.members.map((m) => ({
      id: m.id,
      name: m.name,
      team: m.team,
      color: m.color,
      emblem: m.emblem,
      operator: m.operator,
      ...(m.primaryWeapon && !m.isBot ? { primaryWeapon: m.primaryWeapon } : {}),
      isBot: m.isBot,
      ...(m.isBot ? { botDifficulty: m.botDifficulty ?? room.settings.botDifficulty } : {}),
      connected: true,
      botControlled: false,
      developerMode: m.isBot ? false : this.sessionFor(room, m.id)?.developerMode === true,
    }));

    room.mapName = map.name;
    room.summary = null;
    room.endHandled = false;
    room.endedAt = null;
    room.cleanupAt = null;
    room.status = 'countdown';

    const match = new Match({
      roomId: room.id,
      settings: { ...room.settings, customMap: room.settings.customMap },
      map,
      seeds,
    });
    room.match = match;
    const now = Date.now();
    room.lastSnapshotAt = now;
    const state = this.buildRoomState(room);
    const recipients: { session: ClientSession; member: MemberInternal }[] = [];
    for (const h of humans) {
      const s = this.sessionFor(room, h.id);
      if (!s) continue;
      match.setPing(h.id, s.ping);
      recipients.push({ session: s, member: h });
    }
    for (const { session } of recipients) this.send(session, { type: 'room', room: state });
    if (recipients.length > 0) {
      const baseSnapshot = match.buildSnapshot(recipients[0].session.id);
      for (const { session } of recipients) {
        const snapshot = session.id === baseSnapshot.youId ? baseSnapshot : { ...baseSnapshot, youId: session.id };
        this.send(session, { type: 'matchStart', room: state, snapshot });
      }
    }
    match.clearEvents();
    void now;
    this.pushRoomList();
  }

  private stepRoomTicks(): void {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      if (!room.match) continue;
      if (room.status !== 'countdown' && room.status !== 'playing') continue;
      try {
        room.match.step(now);
        this.syncRoomWithMatch(room, now);
      } catch (err) {
        console.error('[match] tick error:', err);
      }
    }
  }

  private syncRoomWithMatch(room: RoomInternal, now: number): void {
    const match = room.match;
    if (!match) return;
    const prevStatus = room.status;
    if (match.phase === 'countdown') room.status = 'countdown';
    else if (match.phase === 'playing') room.status = 'playing';

    if (match.phase === 'ended') {
      if (!room.endHandled) {
        room.status = 'ended';
        room.endedAt = now;
        this.sendSnapshots(room);
        this.finalizeMatch(room, now);
        room.endHandled = true;
      }
      return;
    }
    if (prevStatus !== room.status) {
      this.broadcastRoom(room);
      this.pushRoomList();
    }
    if (now - room.lastSnapshotAt >= 48) {
      room.lastSnapshotAt = now;
      this.sendSnapshots(room);
    }
  }

  private sendSnapshots(room: RoomInternal): void {
    const match = room.match;
    if (!match) return;
    const humans = this.connectedHumans(room);
    if (humans.length === 0) {
      match.clearEvents();
      return;
    }
    for (const h of humans) {
      const s = this.sessionFor(room, h.id);
      if (s) match.setPing(h.id, s.ping);
    }
    // buildSnapshot differs per recipient only by youId. Build once, then send
    // shallow copies with each human's own id instead of rebuilding the full
    // snapshot for every player on every tick.
    const baseSnapshot = match.buildSnapshot(humans[0].id);
    for (const h of humans) {
      const s = this.sessionFor(room, h.id);
      if (!s) continue;
      const snapshot = h.id === baseSnapshot.youId ? baseSnapshot : { ...baseSnapshot, youId: h.id };
      this.send(s, { type: 'snapshot', snapshot });
    }
    match.clearEvents();
  }

  /** Credit finished matches to signed-in players using server match results only. */
  private creditAccountsForSummary(room: RoomInternal, summary: MatchSummary | null): void {
    if (!summary) return;
    for (const member of room.members) {
      if (member.isBot) continue;
      const session = this.sessions.get(member.id);
      if (!session || session.roomId !== room.id || !session.accountToken) continue;
      const result = summary.players.find((p) => p.id === member.id && !p.isBot);
      if (!result) continue;
      const won = summary.winner !== null && summary.winner === result.team;
      const flagMedals = result.medals.filter((m) => /flag/i.test(m)).length;
      const captures = summary.mode === 'ctf' ? Math.max(flagMedals, won ? 1 : 0) : flagMedals;
      const credited = this.accountStore.creditMatch(session.accountToken, {
        won,
        kills: result.kills,
        deaths: result.deaths,
        assists: result.assists,
        captures,
        medals: result.medals.length,
        xp: result.xp,
      });
      if (!credited.ok && /expired/i.test(credited.message)) session.accountToken = null;
    }
  }

  private finalizeMatch(room: RoomInternal, now: number): void {
    if (room.match?.summary) room.summary = room.match.summary;
    this.creditAccountsForSummary(room, room.summary);
    // Keep disconnected players who can still resume inside the grace window so
    // their result and XP are ready when they return.
    const keepPending = (id: string): boolean => {
      const s = this.sessions.get(id);
      return Boolean(
        s &&
        s.roomId === room.id &&
        s.resumeExpiresAt !== null &&
        s.resumeExpiresAt > now,
      );
    };
    room.members = room.members.filter(
      (m) => m.isBot || (m.connected && this.sessionFor(room, m.id) !== undefined) || keepPending(m.id),
    );
    const humans = this.connectedHumans(room);
    if (humans.length === 0) {
      this.refreshSummary(room);
      this.scheduleRoomCleanup(room, now, 10_000);
      return;
    }
    if (!humans.some((h) => h.id === room.hostId)) this.promoteHost(room);
    this.refreshSummary(room);
    const state = this.buildRoomState(room);
    const summary = room.summary;
    for (const h of humans) {
      const s = this.sessionFor(room, h.id);
      if (!s) continue;
      if (summary) this.send(s, { type: 'matchSummary', summary });
      this.send(s, { type: 'room', room: state });
    }
    this.pushRoomList();
  }

  // ---------- Chat ----------

  private addChatToHistory(room: RoomInternal, msg: ChatMessage): void {
    room.chat.push(msg);
    if (room.chat.length > 60) room.chat.splice(0, room.chat.length - 60);
  }

  private addSystemChat(room: RoomInternal, text: string): void {
    const msg: ChatMessage = {
      id: randomId('c-'),
      from: 'system',
      name: 'SYSTEM',
      team: null,
      text,
      ts: Date.now(),
      channel: 'system',
    };
    this.addChatToHistory(room, msg);
    for (const h of this.connectedHumans(room)) {
      const s = this.sessionFor(room, h.id);
      if (s) this.send(s, { type: 'chat', message: msg });
    }
  }

  private roomChat(session: ClientSession, textRaw: unknown, channelRaw: unknown): void {
    const room = this.getRoom(session);
    if (!room) return;
    const member = this.memberFor(room, session.id);
    if (!member) return;
    const text = sanitizeChatText(textRaw);
    if (!text) return;
    const now = Date.now();
    if (now - session.lastChatAt < 250) return;
    if (text === session.lastChatText && now - session.lastChatAt < 1500) return;
    session.lastChatAt = now;
    session.lastChatText = text;

    const inMatch = room.status === 'countdown' || room.status === 'playing' || room.status === 'ended';
    const channel: ChatMessage['channel'] = !inMatch ? 'lobby' : channelRaw === 'team' ? 'team' : 'all';
    const msg: ChatMessage = {
      id: randomId('c-'),
      from: session.id,
      name: member.name,
      team: member.team,
      text,
      ts: now,
      channel,
    };
    const humans = this.connectedHumans(room);
    if (channel === 'lobby') {
      this.addChatToHistory(room, msg);
      for (const h of humans) {
        const s = this.sessionFor(room, h.id);
        if (s) this.send(s, { type: 'chat', message: msg });
      }
    } else if (channel === 'team') {
      for (const h of humans) {
        if (h.team !== member.team) continue;
        const s = this.sessionFor(room, h.id);
        if (s) this.send(s, { type: 'chat', message: msg });
      }
    } else {
      for (const h of humans) {
        const s = this.sessionFor(room, h.id);
        if (s) this.send(s, { type: 'chat', message: msg });
      }
    }
  }

  // ---------- Voice presence ----------

  private sendVoicePresence(room: RoomInternal, onlySenderId?: string): void {
    const humans = this.connectedHumans(room);
    if (humans.length === 0) return;
    const members = humans.map((h) => h.id);
    const senders = onlySenderId ? humans.filter((h) => h.id === onlySenderId) : humans;
    if (senders.length === 0) return;
    for (const recipient of humans) {
      const rs = this.sessionFor(room, recipient.id);
      if (!rs) continue;
      for (const sender of senders) {
        const ss = this.sessions.get(sender.id);
        if (!ss) continue;
        const presence: VoicePresence = {
          playerId: sender.id,
          muted: ss.voice.muted,
          speaking: ss.voice.speaking && !ss.voice.muted,
        };
        this.send(rs, { type: 'voicePresence', presence, members });
      }
    }
  }
}

// ---------- Module helpers ----------

function sanitizeName(raw: unknown, maxLen: number, fallback: string): string {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return s || fallback;
}

function sanitizeRoomName(raw: unknown, maxLen: number): string {
  return sanitizeName(raw, maxLen, '');
}

function sanitizeColor(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
  return ARMOR_COLORS[Math.floor(Math.random() * ARMOR_COLORS.length)];
}

function sanitizeEmblem(raw: unknown): string {
  if (typeof raw === 'string' && EMBLEMS.includes(raw)) return raw;
  return EMBLEMS[0];
}

function sanitizeOperator(raw: unknown): OperatorClass {
  if (typeof raw === 'string' && (OPERATOR_CLASSES as readonly string[]).includes(raw)) {
    return raw as OperatorClass;
  }
  return 'assault';
}

function sanitizePrimaryWeapon(raw: unknown): PickupWeaponId | undefined {
  if (typeof raw === 'string' && (LOADOUT_WEAPONS as readonly string[]).includes(raw)) {
    return raw as PickupWeaponId;
  }
  return undefined;
}

function sanitizeChatText(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function rankForLevel(level: number): string {
  const idx = clamp(Math.floor((Math.max(1, level) - 1) / 5), 0, RANKS.length - 1);
  return RANKS[idx].name;
}

function pickMatchConfig(playlist: PlaylistId): { mode: GameMode; mapId: string } {
  const modes = PLAYLISTS[playlist].modes;
  const mode = modes[Math.floor(Math.random() * modes.length)];
  let pool: string[];
  if (mode === 'ctf') pool = ['kestrel_airfield', 'iron_harbor', 'frostline', 'umbra_basin', 'umbra_depths'];
  else if (mode === 'oddball' || mode === 'koth') pool = ['kestrel_airfield', 'iron_harbor', 'citadel_nine', 'umbra_basin', 'umbra_depths'];
  else if (mode === 'infection') pool = ['citadel_nine', 'frostline', 'umbra_depths'];
  else pool = BUILTIN_MAPS.map((m) => m.id);
  return { mode, mapId: pool[Math.floor(Math.random() * pool.length)] };
}

