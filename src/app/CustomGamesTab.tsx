import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Bot,
  Clock,
  Globe,
  Hammer,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Users,
} from 'lucide-react';
import type { BotDifficulty, GameMode, RoomSettings, RoomSummary } from '../../shared/types';
import { normalizeCode } from './joinCode';
import { defaultSettingsForMode, sanitizeRoomSettings } from '../../shared/maps';
import {
  BOT_DIFFICULTY,
  MODES,
} from '../../shared/weapons';
import { loadSavedForgeDesigns } from './storage';
import {
  MapThumb,
  ServerOutdatedBanner,
  applyModeChange,
  buildMapOptions,
  goalLimits,
  mapInfoForSettings,
  mapSelectionValue,
  timeLimits,
  useServerOutdated,
} from './mapChoices';
import { ModeGlyph, RangeField, SectionHeading, Toggle, formatClock } from './ui';

interface CustomGamesTabProps {
  profileName: string;
  connectedReady: boolean;
  rooms: RoomSummary[];
  onCreateRoom: (name: string, settings: RoomSettings) => void;
  onJoinRoom: (args: { roomId?: string; code?: string }) => void;
  onRefreshRooms: () => void;
  onOpenForge: () => void;
}

const MODE_ORDER: GameMode[] = ['slayer', 'ctf', 'koth', 'oddball', 'infection'];
const DIFFICULTIES: BotDifficulty[] = ['recruit', 'normal', 'heroic', 'legendary'];

export function CustomGamesTab({
  profileName,
  connectedReady,
  rooms,
  onCreateRoom,
  onJoinRoom,
  onRefreshRooms,
  onOpenForge,
}: CustomGamesTabProps) {
  const savedForge = useMemo(() => loadSavedForgeDesigns(), []);
  const serverOutdated = useServerOutdated();
  const [lobbyName, setLobbyName] = useState(`${profileName}'s Lobby`);
  const [settings, setSettings] = useState<RoomSettings>(() => defaultSettingsForMode('slayer'));
  const [joinCode, setJoinCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [creating, setCreating] = useState(false);

  const mapOptions = useMemo(() => buildMapOptions(savedForge), [savedForge]);
  // Derive the select value from settings so the shown arena always matches
  // the arena that will be sent to the server (mode changes keep the pick).
  const mapValue = mapSelectionValue(settings.mapId, settings.customMap, mapOptions);
  const mapInfo = mapInfoForSettings(settings);
  const modeDef = MODES[settings.mode];
  const goal = goalLimits(settings.mode);
  const time = timeLimits(settings.mode);
  const publicRooms = rooms.filter((r) => !r.isPrivate);

  const patch = (next: Partial<RoomSettings>) => setSettings((prev) => ({ ...prev, ...next }));

  const changeMode = (mode: GameMode) => {
    setSettings((prev) => applyModeChange(prev, mode));
  };

  const changeMap = (value: string) => {
    const opt = mapOptions.find((o) => o.value === value);
    if (!opt) return;
    patch({ mapId: opt.mapId, customMap: opt.customMap });
  };

  const submitCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!connectedReady) return;
    setCreating(true);
    const clean = sanitizeRoomSettings(settings);
    const name = lobbyName.replace(/\s+/g, ' ').trim().slice(0, 32) || `${profileName}'s Lobby`;
    onCreateRoom(name, clean);
    window.setTimeout(() => setCreating(false), 1200);
  };

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!connectedReady) return;
    const code = normalizeCode(joinCode);
    if (code.length !== 6) {
      setCodeError('Enter the full 6-character lobby code.');
      return;
    }
    setCodeError('');
    onJoinRoom({ code });
  };

  const refresh = () => {
    setCreating(false);
    onRefreshRooms();
  };

  return (
    <div className="custom-tab">
      <SectionHeading
        eyebrow="STEP 02 // YOUR RULES"
        title="CUSTOM GAMES"
        right={
          <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenForge}>
            <Hammer size={15} /> Open Forge
          </button>
        }
      />

      <div className="custom-grid">
        <form className="create-panel glass-panel" onSubmit={submitCreate}>
          <div className="panel-title-row">
            <div>
              <div className="eyebrow">HOST A LOBBY</div>
              <h2>CREATE GAME</h2>
            </div>
            <span className="panel-icon">
              <Plus size={19} />
            </span>
          </div>

          {serverOutdated ? <ServerOutdatedBanner placement="custom" /> : null}

          <label className="field">
            <span className="field-label">Lobby Name</span>
            <input
              className="text-input"
              type="text"
              value={lobbyName}
              maxLength={32}
              onChange={(e) => setLobbyName(e.target.value)}
              placeholder="Name your lobby"
            />
          </label>

          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Game Mode</span>
              <div className="select-wrap">
                <select className="select-input" value={settings.mode} onChange={(e) => changeMode(e.target.value as GameMode)}>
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
                <select className="select-input" value={mapValue} onChange={(e) => changeMap(e.target.value)}>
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
          </div>

          <div className="map-summary">
            <MapThumb theme={mapInfo.theme} size="md" />
            <div>
              <div className="eyebrow">SELECTED ARENA</div>
              <b>{mapInfo.name}</b>
              <p>{mapInfo.description}</p>
            </div>
          </div>
          {savedForge.length === 0 ? (
            <button type="button" className="forge-nudge" onClick={onOpenForge}>
              <Hammer size={14} /> No saved Forge maps yet. Build one and it appears in this list.
            </button>
          ) : null}

          <div className="mode-callout" style={{ borderColor: `${modeDef.accent}55` }}>
            <span className="mode-callout-icon" style={{ color: modeDef.accent }}>
              <ModeGlyph mode={settings.mode} size={19} />
            </span>
            <p>{modeDef.description}</p>
          </div>

          <div className="form-grid-2">
            {settings.mode !== 'infection' ? (
              <label className="field">
                <span className="field-label">{goal.label}</span>
                <input
                  className="text-input"
                  type="number"
                  min={goal.min}
                  max={goal.max}
                  step={goal.step}
                  value={settings.killGoal}
                  onChange={(e) => patch({ killGoal: Number(e.target.value) })}
                />
              </label>
            ) : (
              <div className="field">
                <span className="field-label">Win Condition</span>
                <div className="readonly-value">Last survivor standing at time-out</div>
              </div>
            )}
            <label className="field">
              <span className="field-label">
                Time Limit <em>{formatClock(settings.timeLimit)}</em>
              </span>
              <input
                className="text-input"
                type="number"
                min={time.min}
                max={time.max}
                step={time.step}
                value={settings.timeLimit}
                onChange={(e) => patch({ timeLimit: Number(e.target.value) })}
              />
            </label>
          </div>

          <RangeField
            label="Bot Fill"
            value={settings.botCount}
            min={0}
            max={9}
            step={1}
            display={`${settings.botCount} bot${settings.botCount === 1 ? '' : 's'}`}
            onChange={(v) => patch({ botCount: v })}
          />

          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">Bot Difficulty</span>
              <div className="select-wrap">
                <select
                  className="select-input"
                  value={settings.botDifficulty}
                  onChange={(e) => patch({ botDifficulty: e.target.value as BotDifficulty })}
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
                  onChange={(e) => patch({ maxPlayers: Number(e.target.value) })}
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

          <Toggle
            checked={settings.isPrivate}
            onChange={(v) => patch({ isPrivate: v })}
            label="Private Lobby"
            hint="Hidden from the public list. Friends join with your 6-character code."
          />

          <button type="submit" className="btn btn-primary btn-block btn-create" disabled={!connectedReady || creating}>
            <Plus size={18} /> {creating ? 'CREATING LOBBY…' : 'CREATE LOBBY'}
          </button>
          {!connectedReady ? <p className="field-hint">Waiting for server connection…</p> : null}
        </form>

        <div className="join-column">
          <section className="join-code-panel glass-panel">
            <div className="eyebrow">HAVE A CODE?</div>
            <h2>JOIN WITH CODE</h2>
            <form className="join-code-form" onSubmit={submitCode}>
              <div className="code-input-wrap">
                <Search size={17} />
                <input
                  className="code-input"
                  type="text"
                  value={joinCode}
                  maxLength={6}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="ABC123"
                  aria-label="Lobby code"
                  onChange={(e) => {
                    setJoinCode(normalizeCode(e.target.value));
                    setCodeError('');
                  }}
                />
              </div>
              <button type="submit" className="btn btn-secondary" disabled={!connectedReady}>
                Join <ArrowRight size={16} />
              </button>
            </form>
            {codeError ? <p className="field-error">{codeError}</p> : null}
            <p className="field-hint">Codes are six letters or numbers. Private lobbies only accept code joins.</p>
          </section>

          <section className="lobbies-panel glass-panel">
            <div className="panel-title-row">
              <div>
                <div className="eyebrow">OPEN SQUADS</div>
                <h2>PUBLIC LOBBIES</h2>
              </div>
              <button type="button" className="icon-btn" onClick={refresh} aria-label="Refresh public lobbies" title="Refresh">
                <RefreshCw size={17} />
              </button>
            </div>

            {publicRooms.length === 0 ? (
              <div className="empty-lobbies">
                <span className="empty-icon">
                  <Globe size={26} />
                </span>
                <b>No public lobbies right now</b>
                <p>Create one on the left, or hit refresh. Matchmaking is the fastest way into a fight.</p>
                <button type="button" className="btn btn-small btn-ghost" onClick={refresh}>
                  <RefreshCw size={14} /> Refresh
                </button>
              </div>
            ) : (
              <div className="lobby-list">
                {publicRooms.map((room) => {
                  const full = room.players >= room.maxPlayers;
                  const open = room.status === 'lobby' || room.status === 'countdown';
                  const mode = MODES[room.mode];
                  return (
                    <article className="lobby-row" key={room.id}>
                      <span className="lobby-row-icon" style={{ color: mode?.accent ?? '#62e8ff' }}>
                        <ModeGlyph mode={room.mode} size={20} />
                      </span>
                      <div className="lobby-row-copy">
                        <b>{room.name}</b>
                        <span>
                          {mode?.name ?? room.mode} · {room.mapName} · Host {room.hostName}
                        </span>
                      </div>
                      <div className="lobby-row-players">
                        <Users size={14} /> {room.players}/{room.maxPlayers}
                      </div>
                      <button
                        type="button"
                        className="btn btn-small btn-secondary"
                        disabled={!connectedReady || full || !open}
                        onClick={() => onJoinRoom({ roomId: room.id })}
                      >
                        {full ? 'FULL' : open ? 'JOIN' : 'IN MATCH'}
                      </button>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="custom-info-panel glass-panel">
            <div className="custom-info-item">
              <Lock size={17} />
              <div>
                <b>Private by code</b>
                <span>Host controls map, mode, bots and rules.</span>
              </div>
            </div>
            <div className="custom-info-item">
              <Bot size={17} />
              <div>
                <b>Bots on demand</b>
                <span>Add, remove and tune bots from the lobby.</span>
              </div>
            </div>
            <div className="custom-info-item">
              <Clock size={17} />
              <div>
                <b>Fast rematches</b>
                <span>The host can relaunch from the results screen.</span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
