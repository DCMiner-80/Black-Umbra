import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { defaultSettingsForMode } from '../shared/maps';
import { GameSocket, type SocketStatus } from './app/socket';
import {
  loadCareer,
  loadProfile,
  loadSettings,
  saveCareer,
  saveProfile,
  saveSettings,
} from './app/storage';
import {
  applyMatchResult,
  getProgress,
  type AppliedMatch,
  type CareerData,
} from './app/progression';
import { MainMenu } from './app/MainMenu';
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
import ForgeView from './forge/ForgeView';
import TheaterView from './theater/TheaterView';
import { VoicePanel } from './voice/VoicePanel';
import { createVoiceSignalBus } from './voice/signalBus';
import { saveFilmToLibrary } from './theater/filmStore';

type Screen = 'menu' | 'forge' | 'theater';
type ActivePanel = 'profile' | 'settings' | 'howto' | null;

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

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [queue, setQueue] = useState<QueueUpdate>(EMPTY_QUEUE);
  const [currentRoom, setCurrentRoom] = useState<RoomState | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [socketStatus, setSocketStatus] = useState<SocketStatus>('connecting');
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

  const hadWelcomeRef = useRef(false);
  const hadLostRef = useRef(false);
  const lostNotifiedRef = useRef(false);
  const closedRef = useRef(false);
  const processedSummariesRef = useRef<Set<string>>(new Set());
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
  }

  function showGameChat(message: ChatMessage) {
    if (message.channel === 'system') return;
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

  function handleStatus(status: SocketStatus) {
    if (closedRef.current) return;
    setSocketStatus(status);

    if (status === 'connected') {
      const p = profileRef.current;
      const socket = socketRef.current;
      socket?.send({
        type: 'hello',
        name: p.name,
        color: p.color,
        emblem: p.emblem,
        operator: p.operator,
        primaryWeapon: p.primaryWeapon,
      });
      const dev = settingsRef.current;
      if (dev.developerMode || dev.developerKey.trim().length > 0) {
        socket?.send({ type: 'setDevMode', enabled: dev.developerMode, key: dev.developerKey });
      }
      return;
    }

    if ((status === 'reconnecting' || status === 'offline') && hadWelcomeRef.current) {
      hadLostRef.current = true;
      selfIdRef.current = null;
      setSelfId(null);
      setPingMs(null);
      setDevStatus({ unlocked: false, enabled: false, attempted: false });
      resetSession();
      if (!lostNotifiedRef.current) {
        lostNotifiedRef.current = true;
        pushToast('Connection lost. Reconnecting…', 'error', 'UPLINK LOST');
      }
    }
  }

  function handleMessage(message: ServerMessage) {
    switch (message.type) {
      case 'welcome': {
        hadWelcomeRef.current = true;
        selfIdRef.current = message.id;
        setSelfId(message.id);
        setBooted(true);
        resetArenaGuard();
        lostNotifiedRef.current = false;
        socketRef.current?.send({ type: 'listRooms' });
        if (hadLostRef.current) {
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

      case 'kicked': {
        pushToast(message.reason || 'You were removed from the lobby.', 'error', 'REMOVED');
        resetSession();
        break;
      }

      case 'error': {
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
      socket.close();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, []);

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

  function leaveRoom() {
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

  const renderVoice = (compact: boolean) =>
    currentRoom && voiceBusRef.current ? (
      <VoicePanel
        selfId={selfId ?? ''}
        members={voiceMembers}
        settings={settings}
        remotePresence={remotePresence}
        sendSignal={(to, data) => {
          socketRef.current?.send({ type: 'voiceSignal', to, data });
        }}
        sendPresence={(muted, speaking) => {
          socketRef.current?.send({ type: 'voicePresence', muted, speaking });
        }}
        signalBus={voiceBusRef.current}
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
        />
      ) : screen === 'forge' ? (
        <ForgeView profile={profile} onExit={() => setScreen('menu')} onPlaytest={handlePlaytest} />
      ) : screen === 'theater' ? (
        <TheaterView onExit={() => setScreen('menu')} />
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
              activePanel={activePanel}
              onQueue={handleQueue}
              onCancelQueue={handleCancelQueue}
              onCreateRoom={handleCreateRoom}
              onJoinRoom={handleJoinRoom}
              onRefreshRooms={handleRefreshRooms}
              onOpenForge={handleOpenForge}
              onOpenTheater={handleOpenTheater}
              onOpenProfile={() => setActivePanel('profile')}
              onOpenSettings={() => setActivePanel('settings')}
              onOpenHowTo={() => setActivePanel('howto')}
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
            />
          ) : null}

          {activePanel === 'howto' ? <HowToPlayModal onClose={() => setActivePanel(null)} /> : null}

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
