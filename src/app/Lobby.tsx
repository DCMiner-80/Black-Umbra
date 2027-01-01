import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Crown,
  Flag,
  Loader2,
  MessageSquare,
  Mic,
  Play,
  Send,
  Shield,
  UserMinus,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DEFAULT_SETTINGS } from '../../shared/types';
import type {
  BotDifficulty,
  ChatMessage,
  ClientMessage,
  GameMode,
  LobbyMember,
  RoomSettings,
  RoomState,
  Team,
} from '../../shared/types';
import { normalizeCode } from './joinCode';
import { useTacticalMusic } from './tacticalMusic';
import {
  BOT_DIFFICULTY,
  MODES,
  TEAM_NAMES,
  TEAM_COLORS,
  INFECTION_TEAM_COLORS,
} from '../../shared/weapons';
import { loadSavedForgeDesigns } from './storage';
import {
  MapThumb,
  ServerOutdatedBanner,
  buildMapOptions,
  goalLimits,
  mapInfoForSettings,
  mapSelectionValue,
  timeLimits,
} from './mapChoices';
import { EmblemBadge, ModeGlyph, TeamTag, copyText, formatClock, modeLabel, teamColor, teamName } from './ui';

interface LobbyProps {
  room: RoomState;
  selfId: string;
  profile: { name: string; color: string; emblem: string };
  connected: boolean;
  onSend: (message: ClientMessage) => void;
  onLeave: () => void;
  voiceSlot?: ReactNode;
  serverOutdated?: boolean;
  mutedIds?: string[];
  onToggleMute?: (playerId: string) => void;
  onReportPlayer?: (playerId: string) => void;
  musicVolume?: number;
  masterVolume?: number;
}

const MODE_ORDER: GameMode[] = ['slayer', 'ctf', 'koth', 'oddball', 'infection'];
const DIFFICULTIES: BotDifficulty[] = ['recruit', 'normal', 'heroic', 'legendary'];

function CommitNumber({
  value,
  min,
  max,
  step,
  onCommit,
  suffix,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (value: number) => void;
  suffix?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, Math.round(n / step) * step));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <div className="input-suffix">
      <input
        className="text-input"
        type="number"
        min={min}
        max={max}
        step={step}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
      />
      {suffix ? <span>{suffix}</span> : null}
    </div>
  );
}

function chatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function Lobby({
  room,
  selfId,
  connected,
  onSend,
  onLeave,
  voiceSlot,
  serverOutdated = false,
  mutedIds = [],
  onToggleMute,
  onReportPlayer,
  musicVolume = DEFAULT_SETTINGS.musicVolume,
  masterVolume = DEFAULT_SETTINGS.masterVolume,
}: LobbyProps) {
  const lobbyMusicOn = useTacticalMusic(true, musicVolume, masterVolume);
  const mode = room.settings.mode;
  const modeDef = MODES[mode];
  const infection = mode === 'infection';
  const isHost = room.hostId === selfId;
  const me = room.members.find((m) => m.id === selfId) ?? null;
  const host = room.members.find((m) => m.id === room.hostId) ?? null;
  const humans = room.members.filter((m) => !m.isBot);
  const bots = room.members.filter((m) => m.isBot);
  const notReady = humans.filter((m) => m.id !== room.hostId && !m.ready);
  const showHostControls = isHost && !room.isMatchmaking;
  const savedForge = useMemo(() => loadSavedForgeDesigns(), []);
  const mapOptions = useMemo(() => buildMapOptions(savedForge, room.settings.customMap), [savedForge, room.settings.customMap]);
  const mapValue = mapSelectionValue(room.settings.mapId, room.settings.customMap, mapOptions);
  const mapInfo = mapInfoForSettings(room.settings);
  const goal = goalLimits(mode);
  const time = timeLimits(mode);
  const settings: RoomSettings = room.settings;

  const [chatText, setChatText] = useState('');
  const [copied, setCopied] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const chatLength = room.chat.length;
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end' });
  }, [chatLength]);

  useEffect(
    () => () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  // Send only the fields that changed. The server merges each patch into the
  // current room settings, so a quick click right after an arena change can
  // never resend an old map and undo the pick. The server sanitizes every field.
  const update = (patch: Partial<RoomSettings>) => {
    onSend({ type: 'roomUpdate', patch });
  };

  const changeMode = (nextMode: GameMode) => {
    if (nextMode === settings.mode) return;
    onSend({ type: 'roomUpdate', patch: { mode: nextMode } });
  };

  const changeMap = (value: string) => {
    const option = mapOptions.find((o) => o.value === value);
    if (!option || value === mapValue) return;
    onSend({
      type: 'roomUpdate',
      patch: { mapId: option.mapId, customMap: option.customMap },
    });
  };

  const sendChat = (e: FormEvent) => {
    e.preventDefault();
    const text = chatText.replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!text) return;
    onSend({ type: 'roomChat', text, channel: 'lobby' });
    setChatText('');
  };

  const handleCopy = async () => {
    const ok = await copyText(room.code);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800);
    }
  };

  const teamHeaderColor = (team: Team) => (infection ? INFECTION_TEAM_COLORS[team] : TEAM_COLORS[team]);
  const alpha = room.members.filter((m) => m.team === 'alpha');
  const bravo = room.members.filter((m) => m.team === 'bravo');
  const half = Math.ceil(Math.max(2, settings.maxPlayers) / 2);
  const alphaSlots: (LobbyMember | null)[] = [
    ...alpha,
    ...Array.from({ length: Math.max(0, half - alpha.length) }, () => null),
  ];
  const bravoSlots: (LobbyMember | null)[] = [
    ...bravo,
    ...Array.from({ length: Math.max(0, Math.floor(Math.max(2, settings.maxPlayers) / 2) - bravo.length) }, () => null),
  ];

  const renderMember = (m: LobbyMember) => {
    const you = m.id === selfId;
    const memberIsHost = m.id === room.hostId;
    return (
      <div key={m.id} className={`member-card${you ? ' is-you' : ''}${m.isBot ? ' is-bot' : ''}`}>
        <EmblemBadge emblem={m.emblem} color={m.isBot ? '#8d99ae' : m.color} size={38} />
        <div className="member-copy">
          <b>
            {m.name}
            {memberIsHost ? (
              <span className="host-crown" title="Lobby host">
                <Crown size={12} />
              </span>
            ) : null}
          </b>
          <span>
            {m.isBot ? 'BOT' : `${m.rank} · LVL ${m.level}`}
            {you ? ' · YOU' : ''}
          </span>
        </div>
        <div className="member-side">
          {m.ready || memberIsHost || m.isBot ? (
            <span className="ready-chip">
              <Check size={12} /> READY
            </span>
          ) : (
            <span className="ready-chip ready-chip--wait">WAITING</span>
          )}
          {showHostControls && !you && m.isBot ? (
            <button
              type="button"
              className="member-remove"
              title="Remove bot"
              aria-label={`Remove bot ${m.name}`}
              onClick={() => onSend({ type: 'roomRemoveBot', playerId: m.id })}
            >
              <UserMinus size={14} />
            </button>
          ) : null}
          {!you && !m.isBot && onToggleMute ? (
            <button
              type="button"
              className={`member-remove${mutedIds.includes(m.id) ? ' is-muted' : ''}`}
              title={mutedIds.includes(m.id) ? 'Unmute player' : 'Mute player'}
              aria-label={`${mutedIds.includes(m.id) ? 'Unmute' : 'Mute'} ${m.name}`}
              aria-pressed={mutedIds.includes(m.id)}
              onClick={() => onToggleMute(m.id)}
            >
              {mutedIds.includes(m.id) ? <Volume2 size={14} /> : <VolumeX size={14} />}
            </button>
          ) : null}
          {!you && !m.isBot && onReportPlayer ? (
            <button
              type="button"
              className="member-remove member-report"
              title="Report player"
              aria-label={`Report ${m.name}`}
              onClick={() => onReportPlayer(m.id)}
            >
              <Flag size={14} />
            </button>
          ) : null}
          {showHostControls && !you && !m.isBot ? (
            <button
              type="button"
              className="member-remove"
              title="Kick player"
              aria-label={`Kick ${m.name}`}
              onClick={() => onSend({ type: 'roomKick', playerId: m.id })}
            >
              <UserMinus size={14} />
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  const statusLabel =
    room.status === 'lobby'
      ? 'WAITING FOR PLAYERS'
      : room.status === 'countdown'
        ? 'STARTING…'
        : room.status === 'playing'
          ? 'IN MATCH'
          : 'MATCH COMPLETE';
  const canEdit = isHost && room.status === 'lobby' && !room.isMatchmaking;

  return (
    <div className="lobby-shell" data-lobby-music={lobbyMusicOn ? 'on' : 'off'}>
      <div className="lobby-bg" />
      <div className="lobby-grid-overlay" />

      <header className="lobby-topbar">
        <button type="button" className="btn btn-ghost btn-sm lobby-back" onClick={onLeave}>
          <ArrowLeft size={16} /> LEAVE LOBBY
        </button>
        <div className={`lobby-status-pill lobby-status-pill--${room.status}`}>
          <i /> {statusLabel}
        </div>
        <div className="lobby-topbar-right">
          <span className={`conn-dot conn-dot--${connected ? 'on' : 'reconnecting'}`} />
          <span>{connected ? 'NETWORK ONLINE' : 'RECONNECTING…'}</span>
        </div>
      </header>

      <div className="lobby-head">
        <div className="lobby-title-block">
          <div className="eyebrow">{room.isMatchmaking ? 'MATCHMAKING LOBBY' : 'CUSTOM LOBBY'}</div>
          <h1>{room.name}</h1>
          <div className="lobby-meta">
            <span className="lobby-meta-item mode-accent" style={{ '--chip-color': modeDef.accent } as CSSProperties}>
              <ModeGlyph mode={mode} size={14} /> {modeLabel(mode)}
            </span>
            <span className="lobby-meta-item">
              <Shield size={14} /> {room.mapName || mapInfo.name}
            </span>
            <span className="lobby-meta-item">
              <Users size={14} /> {room.members.length}/{settings.maxPlayers} OPERATORS
            </span>
            <span className="lobby-meta-item">
              {infection ? `${formatClock(settings.timeLimit)} SURVIVE` : `${settings.killGoal} ${goalOverline(mode)} · ${formatClock(settings.timeLimit)}`}
            </span>
          </div>
        </div>
        <button type="button" className="code-badge" onClick={handleCopy} title="Copy lobby code">
          <span className="code-badge-label">LOBBY CODE</span>
          <span className="code-badge-value">{room.code}</span>
          <span className="code-badge-icon">{copied ? <Check size={17} /> : <Copy size={17} />}</span>
        </button>
      </div>

      {serverOutdated ? <ServerOutdatedBanner placement="lobby" /> : null}

      <div className="lobby-layout">
        <main className="lobby-main">
          <section className="roster-panel glass-panel">
            <div className="roster-head">
              <div>
                <div className="eyebrow">FIRE TEAMS</div>
                <h2>ROSTER</h2>
              </div>
              <div className="roster-summary">
                <span>
                  <i className="dot dot--alpha" /> {alpha.length} {teamName('alpha', mode)}
                </span>
                <span>
                  <i className="dot dot--bravo" /> {bravo.length} {teamName('bravo', mode)}
                </span>
              </div>
            </div>

            <div className="teams-grid">
              <div className="team-column" style={{ '--team-color': teamHeaderColor('alpha') } as CSSProperties}>
                <div className="team-column-head">
                  <span className="team-column-name">{teamName('alpha', mode)}</span>
                  <span className="team-column-count">{alpha.length.toString().padStart(2, '0')}</span>
                </div>
                <div className="team-column-members">
                  {alphaSlots.map((m, i) =>
                    m ? (
                      renderMember(m)
                    ) : (
                      <div className="member-card member-card--ghost" key={`ghost-a-${i}`}>
                        <span className="ghost-emblem" />
                        <span>OPEN SLOT</span>
                      </div>
                    ),
                  )}
                </div>
              </div>

              <div className="team-column" style={{ '--team-color': teamHeaderColor('bravo') } as CSSProperties}>
                <div className="team-column-head">
                  <span className="team-column-name">{teamName('bravo', mode)}</span>
                  <span className="team-column-count">{bravo.length.toString().padStart(2, '0')}</span>
                </div>
                <div className="team-column-members">
                  {bravoSlots.map((m, i) =>
                    m ? (
                      renderMember(m)
                    ) : (
                      <div className="member-card member-card--ghost" key={`ghost-b-${i}`}>
                        <span className="ghost-emblem" />
                        <span>OPEN SLOT</span>
                      </div>
                    ),
                  )}
                </div>
              </div>
            </div>

            <div className="roster-actions">
              {room.isMatchmaking ? (
                <div className="matchmaking-note">
                  <Users size={16} />
                  <span>Teams are balanced automatically. The match starts when the queue fills.</span>
                </div>
              ) : null}
              {me && room.status === 'lobby' ? (
                <button
                  type="button"
                  className={`btn ${me.ready ? 'btn-ghost' : 'btn-primary'} btn-ready`}
                  onClick={() => onSend({ type: 'roomReady', ready: !me.ready })}
                  disabled={!connected}
                >
                  {me.ready ? (
                    <>
                      <Check size={17} /> READY — CLICK TO UNREADY
                    </>
                  ) : (
                    <>
                      <Play size={16} /> MARK AS READY
                    </>
                  )}
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => onSend({ type: 'roomSwitchTeam' })}
                disabled={!connected || room.status !== 'lobby' || room.isMatchmaking}
                title={room.isMatchmaking ? 'Teams are auto-balanced in matchmaking' : 'Switch team'}
              >
                SWITCH TEAM
              </button>
              {showHostControls && room.status === 'lobby' ? (
                <button
                  type="button"
                  className="btn btn-secondary squad-queue-btn"
                  onClick={() => onSend({ type: 'roomQueue', playlist: 'quick' })}
                  disabled={!connected}
                  title="Queue everyone in this lobby together with skill-aware matchmaking"
                >
                  <Users size={16} /> QUEUE SQUAD
                </button>
              ) : null}
            </div>
          </section>

          {showHostControls ? (
            <section className="host-panel glass-panel">
              <div className="panel-title-row">
                <div>
                  <div className="eyebrow">HOST CONTROLS</div>
                  <h2>LOBBY SETUP</h2>
                </div>
                <span className="host-badge">
                  <Crown size={14} /> YOU ARE HOST
                </span>
              </div>

              <div className="host-grid">
                <label className="field">
                  <span className="field-label">Game Mode</span>
                  <div className="select-wrap">
                    <select
                      className="select-input"
                      value={mode}
                      disabled={!canEdit}
                      onChange={(e) => changeMode(e.target.value as GameMode)}
                    >
                      {MODE_ORDER.map((id) => (
                        <option key={id} value={id}>
                          {MODES[id].name}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>
                <label className="field">
                  <span className="field-label">Arena</span>
                  <div className="select-wrap">
                    <select
                      className="select-input"
                      value={mapValue}
                      disabled={!canEdit}
                      onChange={(e) => changeMap(e.target.value)}
                    >
                      {mapOptions.some((o) => o.theme !== 'forge') ? (
                        <optgroup label="Official Arenas">
                          {mapOptions
                            .filter((o) => o.theme !== 'forge')
                            .map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                        </optgroup>
                      ) : null}
                      {mapOptions.some((o) => o.theme === 'forge') ? (
                        <optgroup label="Forge Creations">
                          {mapOptions
                            .filter((o) => o.theme === 'forge')
                            .map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                        </optgroup>
                      ) : null}
                    </select>
                  </div>
                </label>

                {!infection ? (
                  <label className="field">
                    <span className="field-label">{goal.label}</span>
                    <CommitNumber
                      value={settings.killGoal}
                      min={goal.min}
                      max={goal.max}
                      step={goal.step}
                      onCommit={(v) => update({ killGoal: v })}
                    />
                  </label>
                ) : (
                  <div className="field">
                    <span className="field-label">Win Condition</span>
                    <div className="readonly-value">Last survivor standing</div>
                  </div>
                )}
                <label className="field">
                  <span className="field-label">Time Limit</span>
                  <CommitNumber
                    value={settings.timeLimit}
                    min={time.min}
                    max={time.max}
                    step={time.step}
                    onCommit={(v) => update({ timeLimit: v })}
                    suffix="sec"
                  />
                </label>

                <label className="field">
                  <span className="field-label">Bot Difficulty</span>
                  <div className="select-wrap">
                    <select
                      className="select-input"
                      value={settings.botDifficulty}
                      disabled={!canEdit}
                      onChange={(e) => update({ botDifficulty: e.target.value as BotDifficulty })}
                    >
                      {DIFFICULTIES.map((d) => (
                        <option key={d} value={d}>
                          {BOT_DIFFICULTY[d].name}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>
                <label className="field">
                  <span className="field-label">Max Players</span>
                  <div className="select-wrap">
                    <select
                      className="select-input"
                      value={settings.maxPlayers}
                      disabled={!canEdit}
                      onChange={(e) => update({ maxPlayers: Number(e.target.value) })}
                    >
                      {[2, 4, 6, 8, 10, 12].map((n) => (
                        <option key={n} value={n}>
                          {n} operators
                        </option>
                      ))}
                    </select>
                  </div>
                </label>
              </div>

              <div className="host-subpanels">
                <div className="bot-controls">
                  <div className="bot-controls-head">
                    <span className="field-label">Bots</span>
                    <b>{bots.length} / {Math.max(0, settings.maxPlayers - humans.length)} slots</b>
                  </div>
                  <div className="bot-controls-row">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={!canEdit || bots.length <= 0}
                      onClick={() => update({ botCount: Math.max(0, bots.length - 1) })}
                    >
                      − Remove Bot
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={!canEdit || bots.length + humans.length >= settings.maxPlayers || bots.length >= 9}
                      onClick={() => {
                        if (bots.length < settings.botCount) update({ botCount: bots.length + 1 });
                        else onSend({ type: 'roomAddBot' });
                      }}
                    >
                      + Add Bot
                    </button>
                  </div>
                </div>

                <div className="private-control">
                  <span className="field-label">Visibility</span>
                  <div className="segmented">
                    <button
                      type="button"
                      className={`segmented-btn${!settings.isPrivate ? ' is-active' : ''}`}
                      disabled={!canEdit}
                      onClick={() => update({ isPrivate: false })}
                    >
                      PUBLIC
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn${settings.isPrivate ? ' is-active' : ''}`}
                      disabled={!canEdit}
                      onClick={() => update({ isPrivate: true })}
                    >
                      PRIVATE
                    </button>
                  </div>
                </div>
              </div>

              <div className="start-area">
                <div className="start-status">
                  {notReady.length === 0 ? (
                    <>
                      <Check size={15} /> All players are ready.
                    </>
                  ) : (
                    <>
                      <span className="wait-dot" /> Waiting for {notReady.map((m) => m.name).join(', ')} to ready up.
                    </>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-start"
                  disabled={!canEdit}
                  onClick={() => onSend({ type: 'roomStart' })}
                >
                  <Play size={19} /> START MATCH
                </button>
              </div>
            </section>
          ) : (
            <section className="host-panel glass-panel briefing-panel">
              <div className="panel-title-row">
                <div>
                  <div className="eyebrow">{room.isMatchmaking ? 'MATCH BRIEFING' : 'ROOM BRIEFING'}</div>
                  <h2>{modeDef.name.toUpperCase()}</h2>
                </div>
                <MapThumb theme={mapInfo.theme} size="sm" />
              </div>
              <p className="briefing-text">{modeDef.description}</p>
              <div className="briefing-facts">
                <span>
                  <b>ARENA</b> {room.mapName || mapInfo.name}
                </span>
                <span>
                  <b>GOAL</b> {infection ? 'Survive to time-out' : `${settings.killGoal} ${goalOverline(mode).toLowerCase()}`}
                </span>
                <span>
                  <b>TIME</b> {formatClock(settings.timeLimit)}
                </span>
                <span>
                  <b>BOTS</b> {BOT_DIFFICULTY[settings.botDifficulty].name}
                </span>
              </div>
              {!isHost && !room.isMatchmaking ? (
                <p className="briefing-host-note">
                  <Crown size={14} /> {host?.name ?? 'The host'} controls the lobby setup. Ready up when your fire team is set.
                </p>
              ) : null}
            </section>
          )}

          <section className="lobby-info glass-panel">
            <div>
              <div className="eyebrow">FIELD NOTES</div>
              <p>
                {mapInfo.description} {infection
                  ? 'Infected hunt with Tactical Knives. Survivors hold out until the timer ends.'
                  : 'Shields recharge. Power weapons and vehicles spawn on the arena.'}
              </p>
            </div>
            <div className="lobby-info-keys">
              <span><kbd>WASD</kbd> Move</span>
              <span><kbd>LMB</kbd> Fire</span>
              <span><kbd>RMB</kbd> Frag / M.O.A.B.</span>
              <span><kbd>Shift</kbd> Zoom</span>
              <span><kbd>G</kbd> Plasma</span>
              <span><kbd>F</kbd> Melee</span>
              <span><kbd>E</kbd> Vehicle</span>
              <span><kbd>X</kbd> Bubble</span>
              <span><kbd>Tab</kbd> Scores</span>
            </div>
          </section>
        </main>

        <aside className="lobby-right">
          <section className="chat-panel glass-panel">
            <div className="panel-title-row chat-title">
              <div>
                <div className="eyebrow">COMMS</div>
                <h2>
                  <MessageSquare size={18} /> LOBBY CHAT
                </h2>
              </div>
              <span className="chat-count">{room.chat.length}</span>
            </div>
            <div className="chat-messages" aria-live="polite">
              {room.chat.length === 0 ? (
                <div className="chat-empty">
                  <MessageSquare size={22} />
                  <span>No messages yet. Say hello to your squad.</span>
                </div>
              ) : (
                room.chat.map((msg: ChatMessage) => {
                  const hidden = msg.channel !== 'system' && msg.from !== selfId && mutedIds.includes(msg.from);
                  return (
                    <div key={msg.id} className={`chat-msg chat-msg--${msg.channel}${hidden ? ' is-muted' : ''}`}>
                      <div className="chat-msg-head">
                        <b style={{ color: msg.team ? teamColor(msg.team, mode) : '#8fb3c2' }}>
                          {msg.channel === 'system' ? 'SYSTEM' : msg.name}
                        </b>
                        {msg.channel !== 'lobby' && msg.channel !== 'system' ? <em>{msg.channel.toUpperCase()}</em> : null}
                        <time>{chatTime(msg.ts)}</time>
                      </div>
                      <p>{hidden ? 'Message hidden — you muted this player.' : msg.text}</p>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>
            <form className="chat-form" onSubmit={sendChat}>
              <input
                className="text-input"
                type="text"
                value={chatText}
                maxLength={200}
                placeholder={room.status === 'lobby' ? 'Message your squad…' : 'Chat is closed during the match'}
                disabled={room.status !== 'lobby'}
                onChange={(e) => setChatText(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-secondary chat-send"
                disabled={!chatText.trim() || room.status !== 'lobby'}
                aria-label="Send message"
              >
                <Send size={16} />
              </button>
            </form>
          </section>

          {voiceSlot ?? (
            <div className="lobby-voice-reserve" aria-hidden="true">
              <Mic size={17} />
              <span>VOICE COMMS</span>
            </div>
          )}
        </aside>
      </div>

      {room.status === 'countdown' || room.status === 'playing' ? (
        <div className="deploying-overlay" role="status" aria-live="assertive">
          <div className="deploying-card">
            <Loader2 size={32} className="spin" />
            <div className="eyebrow">SQUAD DEPLOYING</div>
            <h2>ENTERING {room.mapName || mapInfo.name}</h2>
            <p>{modeDef.name} · Stand by for deployment.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function goalOverline(mode: GameMode): string {
  switch (mode) {
    case 'ctf':
      return 'CAPTURES';
    case 'oddball':
    case 'koth':
      return 'POINTS';
    default:
      return 'KILLS';
  }
}

export { normalizeCode, TEAM_NAMES };
