import { createHash, timingSafeEqual } from 'node:crypto';
import type { WebSocket } from 'ws';
import type {
  BotDifficulty,
  ChatMessage,
  ClientMessage,
  ForgeDesign,
  GameMode,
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

const OPEN = 1;
const MAX_MESSAGE_BYTES = 16_384;
// WebRTC offers/answers can grow past the normal message cap when a browser
// lists many ICE candidates. Let voice signalling use a larger frame limit,
// while every other message type keeps the 16 KB guard.
const MAX_VOICE_SIGNAL_BYTES = 49_152;
const VOICE_SIGNAL_WINDOW_MS = 10_000;
const MAX_VOICE_SIGNALS_PER_WINDOW = 200;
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
  ping: number;
  lastPingT: number | null;
  lastPingAt: number | null;
  voice: { muted: boolean; speaking: boolean };
  lastChatAt: number;
  lastChatText: string;
  voiceSignalWindowAt: number;
  voiceSignalCount: number;
  /** Server-verified Developer Mode; never set by client-controlled input. */
  developerMode: boolean;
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
  entries: { playerId: string; joinedAt: number }[];
  startedAt: number;
}

type IncomingMessage = ClientMessage & Record<string, unknown>;

export class RoomManager {
  private readonly sessions = new Map<string, ClientSession>();
  private readonly rooms = new Map<string, RoomInternal>();
  private readonly queues = new Map<PlaylistId, QueueBucket>();
  private stepTimer: ReturnType<typeof setInterval> | null = null;
  private secondTimer: ReturnType<typeof setInterval> | null = null;
  private readonly startedAt = Date.now();

  constructor() {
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
  }

  stats(): { rooms: number; players: number; uptime: number } {
    return { rooms: this.rooms.size, players: this.sessions.size, uptime: Math.floor((Date.now() - this.startedAt) / 1000) };
  }

  // ---------- WebSocket connection lifecycle ----------

  handleConnection(ws: WebSocket): void {
    let session: ClientSession | null = null;

    ws.on('message', (data, isBinary) => {
      try {
        if (isBinary) return;
        const text = typeof data === 'string' ? data : Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
        if (text.length > MAX_VOICE_SIGNAL_BYTES) {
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
        const isVoiceSignal = (parsed as { type?: unknown }).type === 'voiceSignal';
        if (text.length > (isVoiceSignal ? MAX_VOICE_SIGNAL_BYTES : MAX_MESSAGE_BYTES)) {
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
      if (!session) return;
      session.alive = false;
      try {
        this.onDisconnect(session);
      } catch (err) {
        console.error('[ws] disconnect handler error:', err);
      }
      this.sessions.delete(session.id);
    });

    ws.on('error', () => {
      // 'close' fires after error; cleanup happens there.
    });
  }

  private onHello(ws: WebSocket, msg: IncomingMessage): ClientSession {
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
    const session: ClientSession = {
      id,
      ws,
      profile,
      alive: true,
      roomId: null,
      queue: null,
      queueSince: null,
      ping: 28,
      lastPingT: null,
      lastPingAt: null,
      voice: { muted: true, speaking: false },
      lastChatAt: 0,
      lastChatText: '',
      voiceSignalWindowAt: 0,
      voiceSignalCount: 0,
      developerMode: false,
    };
    this.sessions.set(id, session);
    this.send(session, { type: 'welcome', id, profile, serverTime: Date.now() });
    this.send(session, { type: 'roomList', rooms: this.publicRoomList() });
    return session;
  }

  private onDisconnect(session: ClientSession): void {
    this.removeFromQueue(session, false);
    if (session.roomId) this.leaveRoomInternal(session, 'disconnect');
  }

  private handleMessage(session: ClientSession, msg: IncomingMessage): void {
    switch (msg.type) {
      case 'listRooms':
        this.send(session, { type: 'roomList', rooms: this.publicRoomList() });
        break;
      case 'queue':
        this.startQueue(session, (msg as { playlist?: unknown }).playlist);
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

  private queueUpdateFor(bucket: QueueBucket | undefined, playlist: PlaylistId | null): QueueUpdate {
    if (!bucket || !playlist) return { inQueue: false, playlist: null, mode: null, humans: 0, etaSeconds: null };
    const humans = bucket.entries.length;
    const elapsed = Date.now() - bucket.startedAt;
    return {
      inQueue: true,
      playlist: bucket.playlist,
      mode: bucket.mode,
      humans,
      etaSeconds: humans >= 2 ? 0 : Math.max(0, Math.ceil((5000 - elapsed) / 1000)),
    };
  }

  private sendQueueUpdate(session: ClientSession): void {
    if (!session.queue) {
      this.send(session, { type: 'queueUpdate', update: this.queueUpdateFor(undefined, null) });
      return;
    }
    this.send(session, { type: 'queueUpdate', update: this.queueUpdateFor(this.queues.get(session.queue), session.queue) });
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
    let bucket = this.queues.get(playlist);
    if (!bucket) {
      const cfg = pickMatchConfig(playlist);
      bucket = { playlist, mode: cfg.mode, mapId: cfg.mapId, entries: [], startedAt: now };
      this.queues.set(playlist, bucket);
    }
    bucket.entries.push({ playerId: session.id, joinedAt: now });
    session.queue = playlist;
    session.queueSince = now;
    this.evaluateQueues();
    if (session.alive && session.queue === playlist) this.sendQueueUpdate(session);
  }

  private removeFromQueue(session: ClientSession, sendUpdate: boolean): void {
    const playlist = session.queue;
    if (!playlist) {
      if (sendUpdate) this.sendQueueUpdate(session);
      return;
    }
    session.queue = null;
    session.queueSince = null;
    const bucket = this.queues.get(playlist);
    if (bucket) {
      bucket.entries = bucket.entries.filter((e) => e.playerId !== session.id);
      if (bucket.entries.length === 0) this.queues.delete(playlist);
    }
    if (sendUpdate) this.sendQueueUpdate(session);
  }

  private evaluateQueues(): void {
    const now = Date.now();
    for (const bucket of [...this.queues.values()]) {
      // Remove entries whose session vanished or left the queue.
      bucket.entries = bucket.entries.filter((e) => {
        const s = this.sessions.get(e.playerId);
        return Boolean(s && s.alive && s.queue === bucket.playlist);
      });
      if (bucket.entries.length === 0) {
        this.queues.delete(bucket.playlist);
        continue;
      }
      const ready = bucket.entries.length >= 2 || now - bucket.startedAt >= 5000;
      if (!ready) continue;

      const valid = bucket.entries
        .map((e) => this.sessions.get(e.playerId))
        .filter((s): s is ClientSession => Boolean(s && s.alive && s.queue === bucket.playlist && !s.roomId));
      if (valid.length === 0) {
        this.queues.delete(bucket.playlist);
        continue;
      }
      const taken = valid.slice(0, 12);
      const leftover = valid.slice(12);
      this.queues.delete(bucket.playlist);

      for (const s of taken) {
        s.queue = null;
        s.queueSince = null;
        this.send(s, { type: 'queueUpdate', update: this.queueUpdateFor(undefined, null) });
      }
      if (leftover.length > 0) {
        this.queues.set(bucket.playlist, {
          ...bucket,
          entries: leftover.map((s) => ({ playerId: s.id, joinedAt: now - 5000 })),
          startedAt: now - 5000,
        });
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
      for (const s of taken) {
        const member: MemberInternal = {
          id: s.id,
          name: s.profile.name,
          color: s.profile.color,
          emblem: s.profile.emblem,
          operator: s.profile.operator ?? 'assault',
          ...(s.profile.primaryWeapon ? { primaryWeapon: s.profile.primaryWeapon } : {}),
          isBot: false,
          team: this.chooseBalancedTeam(room),
          ready: true,
          level: 1,
          rank: 'Recruit',
          connected: true,
        };
        room.members.push(member);
        s.roomId = room.id;
        s.voice = { muted: true, speaking: false };
      }
      this.rooms.set(room.id, room);
      this.reconcileBots(room, botCount);
      this.startMatch(room);
    }
  }

  private secondTick(): void {
    try {
      this.evaluateQueues();
      for (const s of this.sessions.values()) {
        if (s.alive && s.queue) this.sendQueueUpdate(s);
      }
      const now = Date.now();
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
          level: 1,
          rank: 'Recruit',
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
      level: 1,
      rank: 'Recruit',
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
      if (notify && s.alive) {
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
      if (this.connectedHumans(room).length === 0) room.cleanupAt = now + 15_000;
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
    if (room.status !== 'lobby') {
      this.sendError(session, 'Players can only be kicked in the lobby.', 'NOT_IN_LOBBY');
      return;
    }
    if (!playerId || playerId === room.hostId) return;
    const target = this.memberFor(room, playerId);
    if (!target) {
      this.sendError(session, 'Player not found.', 'NOT_FOUND');
      return;
    }
    room.members = room.members.filter((m) => m.id !== playerId);
    if (target.isBot) {
      room.settings = { ...room.settings, botCount: room.members.filter((m) => m.isBot).length };
      this.broadcastRoom(room);
      this.pushRoomList();
      return;
    }
    const s = this.sessions.get(playerId);
    if (s) {
      if (s.roomId === room.id) s.roomId = null;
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
    const otherHumans = room.members.filter((m) => !m.isBot && m.id !== room.hostId);
    const host = this.memberFor(room, room.hostId);
    const ordered: MemberInternal[] = [...bots, ...otherHumans];
    if (host && ordered.length < infectedCount) ordered.push(host);
    for (let i = 0; i < infectedCount && i < ordered.length; i++) ordered[i].team = 'bravo';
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

  private finalizeMatch(room: RoomInternal, now: number): void {
    if (room.match?.summary) room.summary = room.match.summary;
    room.members = room.members.filter((m) => m.isBot || (m.connected && this.sessionFor(room, m.id) !== undefined));
    const humans = this.connectedHumans(room);
    if (humans.length === 0) {
      this.refreshSummary(room);
      room.cleanupAt = now + 10_000;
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

