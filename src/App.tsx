import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { WifiOff } from 'lucide-react';
import type {
  ChatMessage,
  ClientMessage,
  ForgeDesign,
  GameSettings,
  GameSnapshot,
  MatchSummary,
  PlayerInput,
  PlayerProfile,
  PlaylistId,
  QueueUpdate,
  RoomSettings,
  RoomState,
  RoomSummary,
  ServerMessage,
  VoicePresence,
} from '../shared/types';
import type { DailyChallengeBoard } from '../shared/challenges';
import { defaultSettingsForMode } from '../shared/maps';
import { GameSocket, type SocketStatus } from './app/socket';
import {
  loadCareer,
  loadOnboardingSeen,
  loadProfile,
  loadSavedForgeDesigns,
  loadSettings,
  replaceSavedForgeDesigns,
    resetOnboardingSeen,
  saveCareer,
  saveOnboardingSeen,
  saveProfile,
  saveSettings,
} from './app/storage';
import { decodeBackup, encodeBackup, normalizeCloudCode } from './app/backup';
import { loadMutedIds, saveMutedIds, toggleMutedId } from './app/moderation';
import {
  applyMatchResult,
  getProgress,
  type AppliedMatch,
  type CareerData,
} from './app/progression';
import { MainMenu } from './app/MainMenu';
import { AccountPanel } from './app/AccountPanel';
import { newRequestId, readAccountToken } from './app/account';
import { Onboarding } from './app/Onboarding';
import { Lobby } from './app/Lobby';
import {
  HowToPlayModal,
  ProfileEditorModal,
  QueueOverlay,
  SettingsModal,
} from './app/Modals';
import { ToastStack } from './app/ui';
import {
  INITIAL_ARENA_REVERT_GUARD,
  ServerOutdatedContext,
  clearPendingArenaRequest,
  noteArenaRequest,
  resolveArenaRoomState,
  type ArenaRevertGuard,
} from './app/mapChoices';
import type { MenuTab, ToastItem, ToastKind } from './app/types';
import ResultsOverlay from './app/ResultsOverlay';
import GameView, { type GameViewHandle } from './game/GameView';
import { loadVoiceIceServers } from './app/voiceConfig';
import { VoicePanel } from './voice/VoicePanel';
import { createVoiceSignalBus } from './voice/signalBus';
import { saveFilmToLibrary } from './theater/filmStore';

const ForgeView = lazy(() => import('./forge/ForgeView'));
const TheaterView = lazy(() => import('./theater/TheaterView'));

const RESUME_TOKEN_KEY = 'black-umbra-resume-token';
const RESUME_GRACE_MS = 90_000;
const CLOUD_CODE_KEY = 'black-umbra-cloud-code-v1';
const CLOUD_REQUEST_TIMEOUT_MS = 10_000;

type CloudResultMessage = Extract<ServerMessage, { type: 'cloudResult' }>;

interface PendingCloudRequest {
  action: 'save' | 'load';
  resolve: (result: CloudResultMessage) => void;
  timer: number;
}

function readCloudCode(): string {
  try {
    return normalizeCloudCode(window.localStorage.getItem(CLOUD_CODE_KEY) ?? '');
  } catch {
    return '';
  }
}

function writeCloudCode(code: string | null): void {
  try {
    if (code) window.localStorage.setItem(CLOUD_CODE_KEY, code);
    else window.localStorage.removeItem(CLOUD_CODE_KEY);
  } catch {
    // Private mode can block storage. The recovery code still works for this session.
  }
}

function makeCloudRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall back to a timestamp id below.
  }
  return `cloud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readResumeToken(): string | null {
  try {
    return window.sessionStorage.getItem(RESUME_TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeResumeToken(token: string | null): void {
  try {
    if (token) window.sessionStorage.setItem(RESUME_TOKEN_KEY, token);
    else window.sessionStorage.removeItem(RESUME_TOKEN_KEY);
  } catch {
    // Private mode can block storage. Resume still works for this page session.
  }
}

type Screen = 'menu' | 'forge' | 'theater';
type ActivePanel = 'profile' | 'settings' | 'howto' | 'account' | null;

interface GameChatToast {
  id: number;
  name: string;
  text: string;
  channel: ChatMessage['channel'];
}

const EMPTY_QUEUE: QueueUpdate = {
  inQueue: false,
  playlist: null,
  mode: null,
  humans: 0,
  etaSeconds: null,
};

/** Drop voice presence entries for players who left the room. */
function pruneVoicePresence(
  prev: Record<string, VoicePresence>,
  allowed: Set<string>,
): Record<string, VoicePresence> {
  const ids = Object.keys(prev);
  if (ids.every((id) => allowed.has(id))) return prev;
  const next: Record<string, VoicePresence> = {};
  for (const id of ids) {
    if (allowed.has(id)) next[id] = prev[id];
  }
  return next;
}

export default function App() {
  const [profile, setProfile] = useState<PlayerProfile>(() => loadProfile());
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [career, setCareer] = useState<CareerData>(() => loadCareer());

  const [screen, setScreen] = useState<Screen>('menu');
  const [menuTab, setMenuTab] = useState<MenuTab>('play');
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [showOnboarding, setShowOnboarding] = useState<boolean>(() => !loadOnboardingSeen());

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [queue, setQueue] = useState<QueueUpdate>(EMPTY_QUEUE);
  const [currentRoom, setCurrentRoom] = useState<RoomState | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [socketStatus, setSocketStatus] = useState<SocketStatus>('connecting');
  const [voiceIceServers, setVoiceIceServers] = useState<RTCIceServer[]>([]);
  const [booted, setBooted] = useState(false);
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [devStatus, setDevStatus] = useState<{ unlocked: boolean; enabled: boolean; attempted: boolean }>({
    unlocked: false,
    enabled: false,
    attempted: false,
  });

  const [activeGame, setActiveGame] = useState(false);
  const [matchKey, setMatchKey] = useState(0);
  const [summary, setSummary] = useState<MatchSummary | null>(null);
  const [applied, setApplied] = useState<AppliedMatch | null>(null);
  const [remotePresence, setRemotePresence] = useState<Record<string, VoicePresence>>({});
  const [voiceArmed, setVoiceArmed] = useState(false);
  const [serverOutdated, setServerOutdated] = useState(false);
  const [gameChatToast, setGameChatToast] = useState<GameChatToast | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [mutedIds, setMutedIds] = useState<string[]>(() => loadMutedIds());
  const mutedIdsRef = useRef(mutedIds);
  const [cloudCode, setCloudCode] = useState<string>(() => readCloudCode());
  const cloudCodeRef = useRef(cloudCode);
  cloudCodeRef.current = cloudCode;
  const [dailyChallenges, setDailyChallenges] = useState<DailyChallengeBoard | null>(null);
  const [accountSignedIn, setAccountSignedIn] = useState<boolean>(() => Boolean(readAccountToken()));

  const socketRef = useRef<GameSocket | null>(null);
  const gameRef = useRef<GameViewHandle | null>(null);
  const latestSnapshotRef = useRef<GameSnapshot | null>(null);
  const voiceBusRef = useRef<ReturnType<typeof createVoiceSignalBus> | null>(null);
  if (!voiceBusRef.current) voiceBusRef.current = createVoiceSignalBus();

  // Latest-value refs for socket handlers and async callbacks.
  const profileRef = useRef(profile);
  const settingsRef = useRef(settings);
  const careerRef = useRef(career);
  const selfIdRef = useRef<string | null>(selfId);
  const roomRef = useRef<RoomState | null>(null);
  const arenaGuardRef = useRef<ArenaRevertGuard>(INITIAL_ARENA_REVERT_GUARD);
  const activeGameRef = useRef(false);
  profileRef.current = profile;
  settingsRef.current = settings;
  careerRef.current = career;
  selfIdRef.current = selfId;
  mutedIdsRef.current = mutedIds;

  const hadWelcomeRef = useRef(false);
  const hadLostRef = useRef(false);
  const lostNotifiedRef = useRef(false);
  const closedRef = useRef(false);
  const resumeTokenRef = useRef<string | null>(readResumeToken());
  const sentResumeRef = useRef(false);
  const resumePendingRef = useRef(false);
  const resumeTimerRef = useRef<number | null>(null);
  const processedSummariesRef = useRef<Set<string>>(new Set());
  const pendingCloudRef = useRef<Map<string, PendingCloudRequest>>(new Map());
  const pendingAccountRef = useRef<Map<string, { resolve: (message: ServerMessage) => void; timer: number }>>(new Map());
  const toastIdRef = useRef(0);
  const chatToastSeqRef = useRef(0);
  const chatToastTimerRef = useRef<number | null>(null);

  const onMessageRef = useRef<(message: ServerMessage) => void>(() => {});
  const onStatusRef = useRef<(status: SocketStatus) => void>(() => {});

  const connectedReady = socketStatus === 'connected' && selfId !== null;
  const progress = useMemo(() => getProgress(career.xp), [career.xp]);

  const pushToast = useCallback((message: string, kind: ToastKind = 'info', title?: string) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-4), { id, kind, title, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4600);
  }, []);

  function dismissToast(id: number) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  function clearChatToast() {
    if (chatToastTimerRef.current !== null) {
      window.clearTimeout(chatToastTimerRef.current);
      chatToastTimerRef.current = null;
    }
    setGameChatToast(null);
  }

  function clearGameState() {
    activeGameRef.current = false;
    setActiveGame(false);
    latestSnapshotRef.current = null;
    setSummary(null);
    setApplied(null);
    clearChatToast();
  }

  function applyArenaGuard(next: ArenaRevertGuard) {
    if (next === arenaGuardRef.current) return;
    arenaGuardRef.current = next;
    setServerOutdated(next.outdated);
  }

  function resetArenaGuard() {
    arenaGuardRef.current = INITIAL_ARENA_REVERT_GUARD;
    setServerOutdated(false);
  }

  function trackArenaRequestInMessage(message: ClientMessage) {
    if (message.type === 'createRoom') {
      const mapId = message.settings?.mapId;
      if (typeof mapId === 'string') {
        arenaGuardRef.current = noteArenaRequest(arenaGuardRef.current, mapId);
      }
      return;
    }
    if (message.type === 'roomUpdate') {
      const mapId = message.patch?.mapId;
      if (typeof mapId === 'string') {
        arenaGuardRef.current = noteArenaRequest(arenaGuardRef.current, mapId);
      }
    }
  }

  function clearResumeTimer() {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }

  function storeResumeToken(token: string | null) {
    resumeTokenRef.current = token;
    writeResumeToken(token);
  }

  function clearResumeState() {
    clearResumeTimer();
    resumePendingRef.current = false;
    sentResumeRef.current = false;
    storeResumeToken(null);
  }

  function resetSession() {
    roomRef.current = null;
    setCurrentRoom(null);
    clearGameState();
    setRemotePresence({});
    setVoiceArmed(false);
    setQueue(EMPTY_QUEUE);
    resetArenaGuard();
  }

  function processSummary(nextSummary: MatchSummary) {
    const key =
      nextSummary.replay?.id ||
      `${nextSummary.roomId}:${nextSummary.mapName}:${nextSummary.duration}:${nextSummary.score.alpha}-${nextSummary.score.bravo}:${nextSummary.players.length}`;

    if (processedSummariesRef.current.has(key)) {
      // A room broadcast can repeat the summary after matchSummary. Show it, but never apply XP twice.
      setSummary(nextSummary);
      return;
    }
    processedSummariesRef.current.add(key);
    setSummary(nextSummary);
    setApplied(null);

    try {
      gameRef.current?.releasePointer();
    } catch {
      // The engine may already be unmounted.
    }

    try {
      if (nextSummary.replay) saveFilmToLibrary(nextSummary.replay);
    } catch (err) {
      console.warn('[BLACK UMBRA] Could not save replay to Theater:', err);
    }

    const myId = selfIdRef.current ?? '';
    const result = applyMatchResult(careerRef.current, nextSummary, myId, profileRef.current.name);
    careerRef.current = result.career;
    setCareer(result.career);
    saveCareer(result.career);
    setApplied(result);
    // Signed-in players get their cloud save and account refreshed after a match.
    // The server credits career stats from its own match summary.
    void autoSyncAccountProgress();
  }

  function showGameChat(message: ChatMessage) {
    if (message.channel === 'system') return;
    if (message.from && mutedIdsRef.current.includes(message.from)) return;
    const id = ++chatToastSeqRef.current;
    setGameChatToast({
      id,
      name: message.channel === 'team' ? `${message.name} → TEAM` : message.name,
      text: message.text,
      channel: message.channel,
    });
    if (chatToastTimerRef.current !== null) window.clearTimeout(chatToastTimerRef.current);
    chatToastTimerRef.current = window.setTimeout(() => {
      setGameChatToast((prev) => (prev && prev.id === id ? null : prev));
      chatToastTimerRef.current = null;
    }, 5200);
  }

  function settleCloudRequest(requestId: string, result: CloudResultMessage): void {
    const pending = pendingCloudRef.current.get(requestId);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingCloudRef.current.delete(requestId);
    pending.resolve(result);
  }

  function failPendingCloud(message: string): void {
    for (const [requestId, pending] of [...pendingCloudRef.current]) {
      settleCloudRequest(requestId, {
        type: 'cloudResult',
        requestId,
        ok: false,
        action: pending.action,
        message,
      });
    }
  }

  function settleAccountRequest(requestId: string, message: ServerMessage): void {
    const pending = pendingAccountRef.current.get(requestId);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingAccountRef.current.delete(requestId);
    pending.resolve(message);
  }

  function failPendingAccount(message: string): void {
    for (const [requestId, pending] of [...pendingAccountRef.current]) {
      window.clearTimeout(pending.timer);
      pendingAccountRef.current.delete(requestId);
      pending.resolve({ type: 'error', message });
    }
  }

  function requestAccount(message: ClientMessage): Promise<ServerMessage> {
    const requestId = (message as { requestId?: string }).requestId ?? '';
    const socket = socketRef.current;
    if (!socket || !socket.isOpen()) {
      return Promise.resolve({ type: 'error', message: 'Not connected to the server yet. Wait a moment and try again.' });
    }
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        settleAccountRequest(requestId, { type: 'error', message: 'Account request timed out. Try again.' });
      }, CLOUD_REQUEST_TIMEOUT_MS);
      pendingAccountRef.current.set(requestId, { resolve, timer });
      if (!socket.send(message)) {
        settleAccountRequest(requestId, { type: 'error', message: 'Could not send the account request. Check your connection.' });
      }
    });
  }

  async function autoSyncAccountProgress(): Promise<void> {
    const token = readAccountToken();
    if (!token || !socketRef.current?.isOpen()) return;
    let saveData: string | undefined;
    try {
      saveData = handleExportBackup();
    } catch {
      saveData = undefined;
    }
    const existingCode = cloudCodeRef.current;
    try {
      const res = await requestAccount({
        type: 'accountSync',
        requestId: newRequestId('autosync'),
        token,
        career: careerRef.current,
        ...(existingCode ? { cloudCode: existingCode } : {}),
        ...(saveData ? { saveData } : {}),
      });
      if (res.type === 'accountState' && res.ok && res.account?.cloudCode && res.account.cloudCode !== cloudCodeRef.current) {
        const normalized = normalizeCloudCode(res.account.cloudCode);
        if (normalized) {
          cloudCodeRef.current = normalized;
          setCloudCode(normalized);
          writeCloudCode(normalized);
        }
      }
    } catch {
      // Auto-sync is best effort; the next manual sync or match retries it.
    }
  }

  type CloudRequest = { action: 'save'; code?: string; data: string } | { action: 'load'; code: string };

  function requestCloud(req: CloudRequest): Promise<CloudResultMessage> {
    const requestId = makeCloudRequestId();
    const socket = socketRef.current;
    if (!socket || !socket.isOpen()) {
      return Promise.resolve({
        type: 'cloudResult',
        requestId,
        ok: false,
        action: req.action,
        message: 'Not connected to the server yet. Wait a moment and try again.',
      });
    }
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        settleCloudRequest(requestId, {
          type: 'cloudResult',
          requestId,
          ok: false,
          action: req.action,
          message: 'Cloud request timed out. Try again.',
        });
      }, CLOUD_REQUEST_TIMEOUT_MS);
      pendingCloudRef.current.set(requestId, { action: req.action, resolve, timer });
      const message: ClientMessage =
        req.action === 'save'
          ? { type: 'cloudSave', requestId, data: req.data, ...(req.code ? { code: req.code } : {}) }
          : { type: 'cloudLoad', requestId, code: req.code };
      if (!socket.send(message)) {
        settleCloudRequest(requestId, {
          type: 'cloudResult',
          requestId,
          ok: false,
          action: req.action,
          message: 'Could not send the cloud request. Check your connection.',
        });
      }
    });
  }

  function handleStatus(status: SocketStatus) {
    if (closedRef.current) return;
    setSocketStatus(status);
    if (status === 'reconnecting' || status === 'offline') {
      failPendingCloud('Connection lost. Cloud request cancelled.');
      failPendingAccount('Connection lost. Account request cancelled.');
    }

    if (status === 'connected') {
      const p = profileRef.current;
      const socket = socketRef.current;
      const token = resumeTokenRef.current;
      sentResumeRef.current = Boolean(token);
      socket?.send({
        type: 'hello',
        name: p.name,
        color: p.color,
        emblem: p.emblem,
        operator: p.operator,
        primaryWeapon: p.primaryWeapon,
        level: getProgress(careerRef.current.xp).level,
        ...(token ? { resumeToken: token } : {}),
      });
      const dev = settingsRef.current;
      if (dev.developerMode || dev.developerKey.trim().length > 0) {
        socket?.send({ type: 'setDevMode', enabled: dev.developerMode, key: dev.developerKey });
      }
      // Re-bind a saved account session so matches finished after a reconnect
      // still credit the signed-in account. No pending promise is needed.
      const accountToken = readAccountToken();
      if (accountToken) {
        socket?.send({ type: 'accountMe', requestId: newRequestId('bind'), token: accountToken });
      } else {
        setDailyChallenges(null);
        setAccountSignedIn(false);
      }
      return;
    }

    if ((status === 'reconnecting' || status === 'offline') && hadWelcomeRef.current) {
      hadLostRef.current = true;
      setPingMs(null);
      setDevStatus({ unlocked: false, enabled: false, attempted: false });
      const canResumeActiveMatch = Boolean(
        activeGameRef.current
        && roomRef.current
        && roomRef.current.status !== 'ended',
      );
      if (canResumeActiveMatch) {
        // Keep the match mounted while the socket reconnects. The server keeps
        // our body for a short grace window and resumes the same session.
        if (!resumePendingRef.current) {
          resumePendingRef.current = true;
          clearResumeTimer();
          resumeTimerRef.current = window.setTimeout(() => {
            resumeTimerRef.current = null;
            if (!resumePendingRef.current) return;
            resumePendingRef.current = false;
            hadLostRef.current = false;
            lostNotifiedRef.current = false;
            resetSession();
            storeResumeToken(null);
            setSelfId(null);
            pushToast('Could not resume the match.', 'error', 'MATCH ENDED');
          }, RESUME_GRACE_MS);
        }
      } else {
        selfIdRef.current = null;
        setSelfId(null);
        resetSession();
      }
      if (!lostNotifiedRef.current) {
        lostNotifiedRef.current = true;
        pushToast('Connection lost. Reconnecting…', 'error', 'UPLINK LOST');
      }
    }
  }

  function handleMessage(message: ServerMessage) {
    switch (message.type) {
      case 'accountState':
      case 'leaderboard': {
        // Track daily challenges and sign-in state from every account reply, including pending ones.
        if (message.type === 'accountState') {
          if (message.ok) {
            if (message.action === 'logout') {
              setAccountSignedIn(false);
              setDailyChallenges(null);
            } else {
              if (message.account || message.token) setAccountSignedIn(true);
              if (message.account?.dailyChallenges) setDailyChallenges(message.account.dailyChallenges);
            }
          } else if (/session expired/i.test(message.message ?? '')) {
            setAccountSignedIn(false);
            setDailyChallenges(null);
          }
        }
        if (message.requestId && pendingAccountRef.current.has(message.requestId)) {
          settleAccountRequest(message.requestId, message);
          break;
        }
        // A silent reconnect bind (accountMe with no waiter) can report the
        // account's linked cloud code. Adopt it so the next sync or auto-sync
        // updates that save instead of creating a second, orphaned cloud save.
        if (message.type === 'accountState' && message.ok && message.account?.cloudCode) {
          const linkedCode = normalizeCloudCode(message.account.cloudCode);
          if (linkedCode && linkedCode !== cloudCodeRef.current) {
            cloudCodeRef.current = linkedCode;
            setCloudCode(linkedCode);
            writeCloudCode(linkedCode);
          }
        }
        break;
      }

      case 'welcome': {
        const wasResumeAttempt = sentResumeRef.current;
        const wasPendingResume = resumePendingRef.current;
        const hadLost = hadLostRef.current;
        sentResumeRef.current = false;
        clearResumeTimer();

        if (message.resumed) {
          resumePendingRef.current = false;
          hadLostRef.current = false;
          lostNotifiedRef.current = false;
          if (message.resumeToken) storeResumeToken(message.resumeToken);
          hadWelcomeRef.current = true;
          selfIdRef.current = message.id;
          setSelfId(message.id);
          setBooted(true);
          socketRef.current?.send({ type: 'listRooms' });
          const dev = settingsRef.current;
          if (dev.developerMode || dev.developerKey.trim().length > 0) {
            socketRef.current?.send({ type: 'setDevMode', enabled: dev.developerMode, key: dev.developerKey });
          }
          if (hadLost) pushToast('Connection restored. Match resumed.', 'success', 'UPLINK RESTORED');
          break;
        }

        if (wasResumeAttempt && wasPendingResume) {
          resumePendingRef.current = false;
          hadLostRef.current = false;
          lostNotifiedRef.current = false;
          resetSession();
          storeResumeToken(null);
          pushToast('Could not resume the match.', 'error', 'MATCH ENDED');
        }

        if (message.resumeToken) storeResumeToken(message.resumeToken);
        hadWelcomeRef.current = true;
        selfIdRef.current = message.id;
        setSelfId(message.id);
        setBooted(true);
        resetArenaGuard();
        lostNotifiedRef.current = false;
        socketRef.current?.send({ type: 'listRooms' });
        if (hadLost && !(wasResumeAttempt && wasPendingResume)) {
          hadLostRef.current = false;
          pushToast('Connection restored. Room state was reset.', 'success', 'UPLINK RESTORED');
        }
        break;
      }

      case 'devMode': {
        setDevStatus({ unlocked: message.unlocked, enabled: message.enabled, attempted: true });
        break;
      }

      case 'rooms':
      case 'roomList': {
        setRooms(Array.isArray(message.rooms) ? message.rooms : []);
        break;
      }

      case 'queueUpdate': {
        setQueue(message.update);
        break;
      }

      case 'room': {
        const room = message.room;
        if (!room) {
          // Keep the resume token: roomQueue clears the room before building the
          // next match, and the same session token must still resume it.
          roomRef.current = null;
          setCurrentRoom(null);
          clearGameState();
          setRemotePresence({});
          setVoiceArmed(false);
          resetArenaGuard();
          break;
        }
        const prevRoom = roomRef.current;
        roomRef.current = room;
        setCurrentRoom(room);
        setQueue((q) => (q.inQueue ? EMPTY_QUEUE : q));
        applyArenaGuard(
          resolveArenaRoomState(
            arenaGuardRef.current,
            room.id,
            prevRoom ? prevRoom.id : null,
            room.settings?.mapId,
          ),
        );
        const memberIds = new Set(room.members.map((m) => m.id));
        if (!prevRoom || prevRoom.id !== room.id) {
          setRemotePresence({});
        } else {
          setRemotePresence((prev) => pruneVoicePresence(prev, memberIds));
        }
        if (room.status === 'lobby') {
          clearGameState();
        } else if (room.status === 'ended' && room.summary) {
          processSummary(room.summary);
        }
        break;
      }

      case 'matchStart': {
        clearResumeTimer();
        resumePendingRef.current = false;
        sentResumeRef.current = false;
        hadLostRef.current = false;
        roomRef.current = message.room;
        setCurrentRoom(message.room);
        setQueue(EMPTY_QUEUE);
        const memberIds = new Set(message.room.members.map((m) => m.id));
        setRemotePresence((prev) => pruneVoicePresence(prev, memberIds));
        latestSnapshotRef.current = message.snapshot;
        activeGameRef.current = true;
        setActiveGame(true);
        setSummary(null);
        setApplied(null);
        clearChatToast();
        setMatchKey((k) => k + 1);
        break;
      }

      case 'snapshot': {
        latestSnapshotRef.current = message.snapshot;
        if (activeGameRef.current && gameRef.current) {
          try {
            gameRef.current.pushSnapshot(message.snapshot);
          } catch (err) {
            console.error('[BLACK UMBRA] Game view rejected a snapshot:', err);
          }
        }
        break;
      }

      case 'matchSummary': {
        processSummary(message.summary);
        break;
      }

      case 'chat': {
        const chat = message.message;
        if (!chat || typeof chat.id !== 'string') break;
        const room = roomRef.current;
        if (room && !room.chat.some((c) => c.id === chat.id)) {
          const nextRoom: RoomState = { ...room, chat: [...room.chat, chat].slice(-60) };
          roomRef.current = nextRoom;
          setCurrentRoom((prev) => (prev && prev.id === nextRoom.id ? nextRoom : prev));
        }
        if (activeGameRef.current) showGameChat(chat);
        break;
      }

      case 'voiceSignal': {
        // Only an active room can carry voice signalling. Drop stray frames so
        // a later VoicePanel never replays old SDP or ICE data.
        if (!roomRef.current) break;
        if (typeof message.from === 'string' && message.from.length > 0) {
          voiceBusRef.current?.push(message.from, message.data);
        }
        break;
      }

      case 'voicePresence': {
        const presence = message.presence;
        const members = Array.isArray(message.members)
          ? message.members.filter((id): id is string => typeof id === 'string' && id.length > 0)
          : null;
        setRemotePresence((prev) => {
          let next = prev;
          if (members) {
            if (members.length === 0) return Object.keys(prev).length === 0 ? prev : {};
            next = pruneVoicePresence(prev, new Set(members));
          }
          if (!presence || typeof presence.playerId !== 'string' || presence.playerId.length === 0) return next;
          if (members && !members.includes(presence.playerId)) return next;
          const existing = next[presence.playerId];
          if (existing && existing.muted === presence.muted && existing.speaking === presence.speaking) return next;
          return { ...next, [presence.playerId]: presence };
        });
        break;
      }

      case 'pong': {
        const sentAt = Number(message.t);
        if (Number.isFinite(sentAt)) setPingMs(Math.max(0, Date.now() - sentAt));
        break;
      }

      case 'cloudResult': {
        settleCloudRequest(message.requestId, message);
        break;
      }

      case 'kicked': {
        clearResumeState();
        pushToast(message.reason || 'You were removed from the lobby.', 'error', 'REMOVED');
        resetSession();
        break;
      }

      case 'error': {
        if (message.requestId) {
          // Routed to the account request that owns this id; its panel shows the message.
          settleAccountRequest(message.requestId, message);
          break;
        }
        applyArenaGuard(clearPendingArenaRequest(arenaGuardRef.current));
        pushToast(message.message || 'The server could not complete that request.', 'error');
        break;
      }

      default:
        break;
    }
  }

  onMessageRef.current = handleMessage;
  onStatusRef.current = handleStatus;

  // One socket for the lifetime of the app.
  useEffect(() => {
    closedRef.current = false;
    const socket = new GameSocket({
      onMessage: (message) => onMessageRef.current(message),
      onStatus: (status) => onStatusRef.current(status),
    });
    socketRef.current = socket;
    socket.connect();

    return () => {
      closedRef.current = true;
      if (chatToastTimerRef.current !== null) {
        window.clearTimeout(chatToastTimerRef.current);
        chatToastTimerRef.current = null;
      }
      if (resumeTimerRef.current !== null) {
        window.clearTimeout(resumeTimerRef.current);
        resumeTimerRef.current = null;
      }
      for (const pending of pendingCloudRef.current.values()) window.clearTimeout(pending.timer);
      pendingCloudRef.current.clear();
      for (const pending of pendingAccountRef.current.values()) window.clearTimeout(pending.timer);
      pendingAccountRef.current.clear();
      socket.close();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, []);

  // TURN relay settings from the connected game server, for voice behind strict NAT.
  useEffect(() => {
    if (!connectedReady) return;
    let cancelled = false;
    void loadVoiceIceServers().then((servers) => {
      if (!cancelled && servers.length > 0) setVoiceIceServers(servers);
    });
    return () => {
      cancelled = true;
    };
  }, [connectedReady]);

  // Latency probe.
  useEffect(() => {
    const id = window.setInterval(() => {
      const socket = socketRef.current;
      if (socket?.isOpen()) socket.send({ type: 'ping', t: Date.now() });
    }, 4000);
    return () => window.clearInterval(id);
  }, []);

  // Feed the newest snapshot to a freshly mounted engine (first match and rematches).
  useEffect(() => {
    if (!activeGame) return;
    let cancelled = false;
    const feed = () => {
      if (cancelled) return;
      const g = gameRef.current;
      const snap = latestSnapshotRef.current;
      if (!g || !snap || !activeGameRef.current) return;
      try {
        g.pushSnapshot(snap);
      } catch (err) {
        console.error('[BLACK UMBRA] Could not feed the initial snapshot:', err);
      }
    };
    const t1 = window.setTimeout(feed, 0);
    const t2 = window.setTimeout(feed, 80);
    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [activeGame, matchKey]);

  // ---------- User actions ----------

  function send(message: ClientMessage): boolean {
    const socket = socketRef.current;
    if (!socket || !socket.isOpen()) {
      pushToast('Not connected to the server yet. Wait a moment and try again.', 'error');
      return false;
    }
    const ok = socket.send(message);
    if (ok) {
      if (message.type === 'joinRoom' || message.type === 'leaveRoom') {
        resetArenaGuard();
      } else {
        trackArenaRequestInMessage(message);
      }
    }
    return ok;
  }

  function handleGameInput(input: PlayerInput) {
    const socket = socketRef.current;
    if (socket?.isOpen()) socket.send({ type: 'gameInput', input });
  }

  function handleQueue(playlist: PlaylistId) {
    if (!connectedReady) {
      pushToast('Not connected to the server yet.', 'error');
      return;
    }
    if (queue.inQueue) return;
    if (send({ type: 'queue', playlist })) {
      setMenuTab('play');
      setActivePanel(null);
    }
  }

  function handleCancelQueue() {
    send({ type: 'cancelQueue' });
  }

  function handleCreateRoom(name: string, roomSettings: RoomSettings) {
    if (!connectedReady) {
      pushToast('Not connected to the server yet.', 'error');
      return;
    }
    send({ type: 'createRoom', name, settings: roomSettings });
  }

  function handleJoinRoom(args: { roomId?: string; code?: string }) {
    if (!connectedReady) {
      pushToast('Not connected to the server yet.', 'error');
      return;
    }
    send({ type: 'joinRoom', roomId: args.roomId, code: args.code });
  }

  function handleRefreshRooms() {
    if (socketRef.current?.isOpen()) socketRef.current.send({ type: 'listRooms' });
  }

  function handleSaveProfile(next: PlayerProfile) {
    setProfile(next);
    profileRef.current = next;
    saveProfile(next);
    if (socketRef.current?.isOpen()) socketRef.current.send({ type: 'updateProfile', profile: next });
    setActivePanel(null);
    pushToast('Operator profile updated.', 'success');
  }

  function handleSettingsChange(next: GameSettings) {
    const prev = settingsRef.current;
    setSettings(next);
    settingsRef.current = next;
    saveSettings(next);
    if (prev.developerKey !== next.developerKey || prev.developerMode !== next.developerMode) {
      const clearing = next.developerKey.trim().length === 0 && !next.developerMode;
      setDevStatus((s) => (clearing ? { unlocked: false, enabled: false, attempted: false } : { ...s, attempted: true }));
      if (socketRef.current?.isOpen()) {
        socketRef.current.send({ type: 'setDevMode', enabled: next.developerMode, key: next.developerKey });
      }
    }
  }

  function toggleMute(playerId: string) {
    setMutedIds((prev) => {
      const next = toggleMutedId(prev, playerId);
      saveMutedIds(next);
      return next;
    });
  }

  function handleReportPlayer(playerId: string) {
    if (!connectedReady) return;
    if (send({ type: 'reportPlayer', playerId, reason: 'Unsportsmanlike conduct' })) {
      pushToast('Report sent to the server.', 'success');
    }
  }

  function leaveRoom() {
    clearResumeState();
    const socket = socketRef.current;
    if (socket?.isOpen()) {
      socket.send({ type: 'leaveRoom' });
    }
    resetSession();
    setScreen('menu');
    if (socket?.isOpen()) socket.send({ type: 'listRooms' });
  }

  function handleReturnToLobby() {
    if (!send({ type: 'roomReturn' })) return;
  }

  function handleRematch() {
    send({ type: 'roomRematch' });
  }

  function handleOpenForge() {
    setActivePanel(null);
    setScreen('forge');
  }

  function handleOpenTheater() {
    setActivePanel(null);
    setScreen('theater');
  }

  function dismissOnboarding() {
    saveOnboardingSeen();
    setShowOnboarding(false);
  }

  function handleReplayOnboarding() {
    resetOnboardingSeen();
    setActivePanel(null);
    setMenuTab('play');
    setShowOnboarding(true);
  }

  function handlePractice() {
    if (!connectedReady) {
      pushToast('Not connected to the server yet.', 'error');
      return;
    }
    const base = defaultSettingsForMode('slayer');
    const roomSettings: RoomSettings = {
      ...base,
      mode: 'slayer',
      mapId: 'kestrel_airfield',
      customMap: null,
      botCount: 2,
      maxPlayers: 4,
      timeLimit: 900,
      killGoal: 100,
      botDifficulty: 'recruit',
      isPrivate: true,
    };
    if (send({ type: 'createRoom', name: 'Training Range', settings: roomSettings })) {
      setMenuTab('custom');
      setActivePanel(null);
      pushToast('Creating your private Training Range…', 'info');
    }
  }

  function handleExportBackup(): string {
    return encodeBackup({
      profile: profileRef.current,
      career: careerRef.current,
      settings: settingsRef.current,
      forge: loadSavedForgeDesigns(),
    });
  }

  function handleImportBackup(code: string): { ok: boolean; message: string } {
    try {
      const data = decodeBackup(code);
      setProfile(data.profile);
      profileRef.current = data.profile;
      saveProfile(data.profile);
      setCareer(data.career);
      careerRef.current = data.career;
      saveCareer(data.career);
      setSettings(data.settings);
      settingsRef.current = data.settings;
      saveSettings(data.settings);
      replaceSavedForgeDesigns(data.forge);
      setDevStatus({ unlocked: false, enabled: false, attempted: false });
      if (socketRef.current?.isOpen()) {
        socketRef.current.send({ type: 'updateProfile', profile: data.profile });
        socketRef.current.send({ type: 'setDevMode', enabled: false, key: '' });
      }
      pushToast('Backup restored. Profile, career, settings and Forge maps are updated.', 'success');
      return { ok: true, message: 'Backup restored. Profile, career, settings and Forge maps are updated.' };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not restore that backup code.';
      pushToast(message, 'error');
      return { ok: false, message };
    }
  }

  async function handleCloudSave(): Promise<{ ok: boolean; code?: string; message: string }> {
    let data: string;
    try {
      data = handleExportBackup();
    } catch {
      return { ok: false, message: 'Could not create a backup code to upload.' };
    }
    const existingCode = cloudCodeRef.current;
    let result = await requestCloud({ action: 'save', data, ...(existingCode ? { code: existingCode } : {}) });
    if (!result.ok && existingCode && /code not found/i.test(result.message ?? '')) {
      // The old recovery code is gone (for example after a server wipe). Make a fresh one.
      result = await requestCloud({ action: 'save', data });
    }
    if (result.ok && result.code) {
      const normalized = normalizeCloudCode(result.code);
      setCloudCode(normalized);
      cloudCodeRef.current = normalized;
      writeCloudCode(normalized);
    }
    const message = result.message || (result.ok ? 'Progress saved to the cloud.' : 'Cloud save failed. Try again.');
    return { ok: result.ok, code: result.code ? normalizeCloudCode(result.code) : undefined, message };
  }

  async function handleCloudLoad(rawCode: string): Promise<{ ok: boolean; message: string }> {
    const code = normalizeCloudCode(rawCode);
    if (!code) return { ok: false, message: 'Enter your cloud recovery code.' };
    const result = await requestCloud({ action: 'load', code });
    if (!result.ok || typeof result.data !== 'string') {
      return { ok: false, message: result.message || 'Cloud save not found. Check the recovery code.' };
    }
    const applied = handleImportBackup(result.data);
    if (!applied.ok) return { ok: false, message: applied.message };
    const savedCode = normalizeCloudCode(result.code || code);
    if (savedCode) {
      setCloudCode(savedCode);
      cloudCodeRef.current = savedCode;
      writeCloudCode(savedCode);
    }
    return { ok: true, message: 'Cloud save loaded. Profile, career, settings and Forge maps are updated.' };
  }

  function handleAccountCloudCode(rawCode: string): void {
    const normalized = normalizeCloudCode(rawCode);
    if (!normalized) return;
    cloudCodeRef.current = normalized;
    setCloudCode(normalized);
    writeCloudCode(normalized);
  }

  function handlePlaytest(design: ForgeDesign) {
    if (!connectedReady) {
      pushToast('Not connected to the server yet.', 'error');
      return;
    }
    const base = defaultSettingsForMode('slayer');
    const roomSettings: RoomSettings = {
      ...base,
      mode: 'slayer',
      mapId: 'forge_custom',
      customMap: design,
      botCount: 5,
      maxPlayers: 10,
      timeLimit: 480,
      killGoal: 25,
      botDifficulty: 'normal',
      isPrivate: false,
    };
    const roomName = `${(design.name || 'Forge Map').trim()} · Forge`.slice(0, 32);
    if (!socketRef.current?.isOpen()) {
      pushToast('Not connected to the server yet.', 'error');
      return;
    }
    const ok = socketRef.current.send({ type: 'createRoom', name: roomName, settings: roomSettings });
    if (!ok) {
      pushToast('Could not create the Forge lobby.', 'error');
      return;
    }
    trackArenaRequestInMessage({ type: 'createRoom', name: roomName, settings: roomSettings });
    setScreen('menu');
    setMenuTab('custom');
    pushToast(`Creating lobby for "${design.name || 'Forge Map'}"…`, 'info');
  }

  // ---------- Derived render data ----------

  const inGame = activeGame && currentRoom !== null;
  const onboardingVisible =
    showOnboarding &&
    screen === 'menu' &&
    menuTab === 'play' &&
    activePanel === null &&
    currentRoom === null &&
    !inGame &&
    !queue.inQueue;
  const showOffline = booted && (socketStatus === 'reconnecting' || socketStatus === 'offline');
  const publicRoomCount = useMemo(() => rooms.filter((r) => !r.isPrivate).length, [rooms]);
  const voiceMembers = useMemo(
    () =>
                currentRoom
        ? currentRoom.members.map((m) => ({
            id: m.id,
            name: m.name,
            color: m.color,
            isBot: m.isBot,
            team: m.team,
            connected: m.connected,
          }))
        : [],
    [currentRoom],
  );
  const safetyMembers = useMemo(
    () =>
      currentRoom
        ? currentRoom.members.map((m) => ({
            id: m.id,
            name: m.name,
            team: m.team,
            color: m.color,
            emblem: m.emblem,
            isBot: m.isBot,
          }))
        : [],
    [currentRoom?.members],
  );

  const renderVoice = (compact: boolean) =>
    currentRoom && voiceBusRef.current ? (
      <VoicePanel
        selfId={selfId ?? ''}
        members={voiceMembers}
        settings={settings}
        mutedIds={mutedIds}
        remotePresence={remotePresence}
        sendSignal={(to, data) => {
          socketRef.current?.send({ type: 'voiceSignal', to, data });
        }}
        sendPresence={(muted, speaking) => {
          socketRef.current?.send({ type: 'voicePresence', muted, speaking });
        }}
        signalBus={voiceBusRef.current}
        iceServers={voiceIceServers}
        compact={compact}
        autoEnable={voiceArmed}
        onVoiceActiveChange={setVoiceArmed}
      />
    ) : null;

  return (
    <div className="app-root">
      {inGame && currentRoom ? (
        <div className="game-stage">
          <GameView
            key={matchKey}
            ref={gameRef}
            localProfile={profile}
            settings={settings}
            onInput={handleGameInput}
            onExit={leaveRoom}
            selfId={selfId ?? ''}
            hostId={currentRoom.hostId}
            members={safetyMembers}
            mutedIds={mutedIds}
            onToggleMute={toggleMute}
            onReportPlayer={handleReportPlayer}
            onKickPlayer={(id) => send({ type: 'roomKick', playerId: id })}
          />
        </div>
      ) : currentRoom ? (
        <Lobby
          room={currentRoom}
          selfId={selfId ?? ''}
          profile={profile}
          connected={connectedReady}
          onSend={send}
          onLeave={leaveRoom}
          voiceSlot={renderVoice(false)}
          serverOutdated={serverOutdated}
          mutedIds={mutedIds}
          onToggleMute={toggleMute}
          onReportPlayer={handleReportPlayer}
          musicVolume={settings.musicVolume}
          masterVolume={settings.masterVolume}
        />
      ) : screen === 'forge' ? (
        <Suspense fallback={<div className="screen-loading" role="status">LOADING FORGE…</div>}>
          <ForgeView profile={profile} onExit={() => setScreen('menu')} onPlaytest={handlePlaytest} />
        </Suspense>
      ) : screen === 'theater' ? (
        <Suspense fallback={<div className="screen-loading" role="status">LOADING THEATER…</div>}>
          <TheaterView onExit={() => setScreen('menu')} />
        </Suspense>
      ) : (
        <>
          <ServerOutdatedContext.Provider value={serverOutdated}>
            <MainMenu
              tab={menuTab}
              onTab={(tab) => {
                setMenuTab(tab);
                setActivePanel(null);
              }}
              profile={profile}
              career={career}
              progress={progress}
              connectedReady={connectedReady}
              socketStatus={socketStatus}
              pingMs={pingMs}
              roomsCount={publicRoomCount}
              rooms={rooms}
              queue={queue}
              dailyChallenges={dailyChallenges}
              accountSignedIn={accountSignedIn}
              activePanel={activePanel}
              musicVolume={settings.musicVolume}
              masterVolume={settings.masterVolume}
              onQueue={handleQueue}
              onCancelQueue={handleCancelQueue}
              onCreateRoom={handleCreateRoom}
              onPractice={handlePractice}
              onJoinRoom={handleJoinRoom}
              onRefreshRooms={handleRefreshRooms}
              onOpenForge={handleOpenForge}
              onOpenTheater={handleOpenTheater}
              onOpenProfile={() => setActivePanel('profile')}
              onOpenSettings={() => setActivePanel('settings')}
              onOpenHowTo={() => setActivePanel('howto')}
              onOpenAccount={() => setActivePanel('account')}
            />
          </ServerOutdatedContext.Provider>

          {queue.inQueue ? <QueueOverlay queue={queue} onCancel={handleCancelQueue} /> : null}

          {activePanel === 'profile' ? (
            <ProfileEditorModal
              profile={profile}
              career={career}
              onSave={handleSaveProfile}
              onClose={() => setActivePanel(null)}
            />
          ) : null}

          {activePanel === 'settings' ? (
            <SettingsModal
              settings={settings}
              devStatus={devStatus}
              onChange={handleSettingsChange}
              onClose={() => setActivePanel(null)}
              onExportBackup={handleExportBackup}
              onImportBackup={handleImportBackup}
              cloudCode={cloudCode}
              onCloudSave={handleCloudSave}
              onCloudLoad={handleCloudLoad}
            />
          ) : null}

          {activePanel === 'howto' ? (
            <HowToPlayModal onClose={() => setActivePanel(null)} onReplayGuide={handleReplayOnboarding} />
          ) : null}

          <AccountPanel
            open={activePanel === 'account'}
            onClose={() => setActivePanel(null)}
            connected={connectedReady}
            profile={profile}
            career={career}
            cloudCode={cloudCode}
            exportBackup={handleExportBackup}
            request={requestAccount}
            onRestoreCloudCode={handleCloudLoad}
            onCloudCodeChange={handleAccountCloudCode}
            onSignedOut={() => {
              setDailyChallenges(null);
              setAccountSignedIn(false);
            }}
            pushToast={pushToast}
          />

          {onboardingVisible ? (
            <Onboarding
              onPractice={handlePractice}
              onOpenHowTo={() => setActivePanel('howto')}
              onDismiss={dismissOnboarding}
            />
          ) : null}

        </>
      )}

      {inGame && currentRoom && voiceBusRef.current ? (
        <div className="voice-dock voice-dock--game">{renderVoice(true)}</div>
      ) : null}

      {inGame && summary && currentRoom ? (
        <ResultsOverlay
          summary={summary}
          room={currentRoom}
          selfId={selfId ?? ''}
          applied={applied}
          onReturnToLobby={handleReturnToLobby}
          onRematch={handleRematch}
          onLeave={leaveRoom}
        />
      ) : null}

      {inGame && gameChatToast ? (
        <div
          key={gameChatToast.id}
          className={`game-chat-toast game-chat-toast--${gameChatToast.channel}`}
          role="status"
          aria-live="polite"
        >
          <span className="game-chat-toast-name">{gameChatToast.name}</span>
          <span className="game-chat-toast-text">{gameChatToast.text}</span>
        </div>
      ) : null}

      {showOffline ? (
        <div className="offline-banner" role="status" aria-live="assertive">
          <WifiOff size={16} />
          <span>CONNECTION LOST — RECONNECTING…</span>
        </div>
      ) : null}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
