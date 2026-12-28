import { useState, type CSSProperties, type FormEvent } from 'react';
import {
  Check,
  CircleDot,
  Crosshair,
  Crown,
  Flag,
  Gamepad2,
  Keyboard,
  Mic,
  Monitor,
  RotateCcw,
  Save,
  Shuffle,
  SlidersHorizontal,
  Trophy,
  Volume2,
  Zap,
} from 'lucide-react';
import type { GameSettings, OperatorClass, PickupWeaponId, PlayerProfile, Quality, QueueUpdate } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/types';
import { TUNING_CONFIG } from '../../shared/tuning';
import {
  ARMOR_COLORS,
  EMBLEMS,
  LOADOUT_WEAPONS,
  MODES,
  OPERATORS,
  OPERATOR_CLASSES,
  PLAYLISTS,
  WEAPONS,
} from '../../shared/weapons';
import type { CareerData, Progress } from './progression';
import { getProgress } from './progression';
import { EMBLEM_NAMES, emblemSvg } from './emblemArt';
import { EmblemBadge, Modal, ModeGlyph, RangeField, Toggle, formatClock } from './ui';

// ---------- Profile editor ----------

export function ProfileEditorModal({
  profile,
  career,
  onSave,
  onClose,
}: {
  profile: PlayerProfile;
  career: CareerData;
  onSave: (profile: PlayerProfile) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(profile.name);
  const [color, setColor] = useState(profile.color);
  const [emblem, setEmblem] = useState(profile.emblem);
  const [operator, setOperator] = useState<OperatorClass>(profile.operator ?? 'assault');
  const [primaryWeapon, setPrimaryWeapon] = useState<PickupWeaponId>(profile.primaryWeapon ?? 'pulse');
  const progress = getProgress(career.xp);
  const cleanName = name.replace(/\s+/g, ' ').trim().slice(0, 16);
  const valid = cleanName.length >= 1;
  const activeOp = OPERATORS[operator];

  const randomize = () => {
    setName(`RECRUIT-${Math.floor(1000 + Math.random() * 9000)}`);
    setColor(ARMOR_COLORS[Math.floor(Math.random() * ARMOR_COLORS.length)]);
    setEmblem(EMBLEMS[Math.floor(Math.random() * EMBLEMS.length)]);
    setOperator(OPERATOR_CLASSES[Math.floor(Math.random() * OPERATOR_CLASSES.length)]);
    setPrimaryWeapon(LOADOUT_WEAPONS[Math.floor(Math.random() * LOADOUT_WEAPONS.length)]);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    onSave({ name: cleanName, color, emblem, operator, primaryWeapon });
  };

  return (
    <Modal title="Operator Profile" eyebrow="IDENTITY // KIT & LOADOUT" onClose={onClose} size="lg">
      <form className="profile-editor" onSubmit={submit}>
        <div className="profile-preview" style={{ '--profile-color': color } as CSSProperties}>
          <div className="profile-preview-glow" />
          <EmblemBadge emblem={emblem} color={color} size={72} />
          <div className="profile-preview-copy">
            <div className="eyebrow">ACTIVE OPERATOR · {activeOp.name.toUpperCase()}</div>
            <div className="profile-preview-name">{cleanName || 'UNNAMED'}</div>
            <div className="profile-preview-rank">
              {progress.rank} <span>·</span> LEVEL {progress.level} <span>·</span> {WEAPONS[primaryWeapon].name.toUpperCase()}
            </div>
          </div>
          <div className="profile-preview-xp">
            <span>{progress.xpInLevel} / {progress.xpForNext} XP</span>
            <div className="xp-track">
              <div style={{ width: `${progress.percent}%` }} />
            </div>
          </div>
        </div>

        <label className="field">
          <span className="field-label">
            Callsign <em>{cleanName.length}/16</em>
          </span>
          <div className="input-with-action">
            <input
              className="text-input"
              type="text"
              value={name}
              maxLength={16}
              autoFocus
              spellCheck={false}
              placeholder="Enter callsign"
              onChange={(e) => setName(e.target.value)}
            />
            <button type="button" className="btn btn-ghost btn-sm" onClick={randomize} title="Randomize profile">
              <Shuffle size={15} /> Randomize
            </button>
          </div>
          {!valid ? <span className="field-error">Enter at least one character.</span> : null}
        </label>

        <div className="field">
          <span className="field-label">Operator Class <em>{activeOp.role}</em></span>
          <div className="operator-grid">
            {OPERATOR_CLASSES.map((id) => {
              const info = OPERATORS[id];
              const active = operator === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={`operator-card${active ? ' is-active' : ''}`}
                  onClick={() => setOperator(id)}
                  aria-pressed={active}
                >
                  <span className="operator-card-head">
                    <strong>{info.name}</strong>
                    <em>{info.callsign}</em>
                  </span>
                  <span className="operator-card-kit">{info.role}</span>
                  <span className="operator-card-desc">{info.gearSummary}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <span className="field-label">Primary Loadout <em>{WEAPONS[primaryWeapon].role}</em></span>
          <div className="loadout-grid">
            {LOADOUT_WEAPONS.map((wid) => {
              const w = WEAPONS[wid];
              const active = primaryWeapon === wid;
              return (
                <button
                  key={wid}
                  type="button"
                  className={`loadout-card${active ? ' is-active' : ''}`}
                  onClick={() => setPrimaryWeapon(wid)}
                  aria-pressed={active}
                >
                  <strong>{w.name}</strong>
                  <span>{w.role} · {w.magazine} RDS</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="field">
          <span className="field-label">Armor Color</span>
          <div className="swatch-grid">
            {ARMOR_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch${color.toLowerCase() === c.toLowerCase() ? ' is-active' : ''}`}
                style={{ '--swatch': c } as CSSProperties}
                onClick={() => setColor(c)}
                aria-label={`Armor color ${c}`}
                aria-pressed={color.toLowerCase() === c.toLowerCase()}
              >
                {color.toLowerCase() === c.toLowerCase() ? <Check size={16} /> : null}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <span className="field-label">
            Emblem <em>{EMBLEM_NAMES[emblem] ?? 'CREST'}</em>
          </span>
          <div className="emblem-grid" role="group" aria-label="Choose an emblem crest">
            {EMBLEMS.map((e) => {
              const active = emblem === e;
              const name = EMBLEM_NAMES[e] ?? 'Emblem';
              return (
                <button
                  key={e}
                  type="button"
                  className={`emblem-option${active ? ' is-active' : ''}`}
                  onClick={() => setEmblem(e)}
                  aria-label={name}
                  aria-pressed={active}
                  title={name}
                  style={{ '--emblem-color': color } as CSSProperties}
                >
                  <span
                    className="emblem-option-art"
                    aria-hidden="true"
                    dangerouslySetInnerHTML={{ __html: emblemSvg(e, 'emblem-art emblem-option-svg') }}
                  />
                  <span className="emblem-option-name" aria-hidden="true">{name}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>
            <Save size={16} /> Save Profile
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- Settings ----------

const CROSSHAIR_PRESETS = ['#7df9ff', '#ffffff', '#52ff8a', '#ffdd57', '#ff5d7e', '#c77dff'];
const QUALITY_OPTIONS: { id: Quality; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

export function SettingsModal({
  settings,
  devStatus,
  onChange,
  onClose,
}: {
  settings: GameSettings;
  devStatus: { unlocked: boolean; enabled: boolean; attempted: boolean };
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}) {
  const set = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const hasDevKey = settings.developerKey.trim().length > 0;
  const devStatusText = devStatus.unlocked && devStatus.enabled
    ? 'Server verified — Developer Mode active'
    : devStatus.unlocked
      ? 'Server verified — toggle to enable'
      : hasDevKey
        ? (devStatus.attempted ? 'Developer access locked — key not accepted' : 'Checking developer key with the server…')
        : 'Set DEVELOPER_MODE_KEY on the server to unlock';
  const devStatusColor = devStatus.unlocked
    ? (devStatus.enabled ? '#8be28b' : '#e8c56a')
    : hasDevKey ? '#ff8a7a' : 'rgba(225, 235, 240, 0.65)';

  return (
    <Modal
      title="Settings"
      eyebrow="SYSTEM CONFIGURATION"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={() => onChange({ ...DEFAULT_SETTINGS })}>
            <RotateCcw size={15} /> Reset Defaults
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            <Check size={16} /> Done
          </button>
        </>
      }
    >
      <div className="settings-layout">
        <section className="settings-section">
          <h3>
            <Crosshair size={17} /> Gameplay
          </h3>
          <div className="settings-fields">
            <RangeField
              label="Look Sensitivity"
              value={settings.sensitivity}
              min={0.3}
              max={2.5}
              step={0.05}
              display={settings.sensitivity.toFixed(2)}
              onChange={(v) => set('sensitivity', v)}
            />
            <RangeField
              label="Field of View"
              value={settings.fov}
              min={TUNING_CONFIG.player.minFov}
              max={TUNING_CONFIG.player.maxFov}
              step={1}
              display={`${settings.fov}°`}
              onChange={(v) => set('fov', v)}
            />
            <Toggle checked={settings.invertY} onChange={(v) => set('invertY', v)} label="Invert Vertical Look" />
            <Toggle checked={settings.showFps} onChange={(v) => set('showFps', v)} label="Show FPS Counter" />
            <div className="field">
              <span className="field-label">Crosshair Color</span>
              <div className="crosshair-row">
                {CROSSHAIR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`crosshair-swatch${settings.crosshairColor.toLowerCase() === c ? ' is-active' : ''}`}
                    style={{ '--swatch': c } as CSSProperties}
                    onClick={() => set('crosshairColor', c)}
                    aria-label={`Crosshair color ${c}`}
                  />
                ))}
                <label className="crosshair-custom" title="Custom color">
                  <input
                    type="color"
                    value={settings.crosshairColor}
                    onChange={(e) => set('crosshairColor', e.target.value)}
                    aria-label="Custom crosshair color"
                  />
                  <span>Custom</span>
                </label>
              </div>
            </div>
          </div>
        </section>

        <section className="settings-section">
          <h3>
            <Volume2 size={17} /> Audio
          </h3>
          <div className="settings-fields">
            <RangeField
              label="Master Volume"
              value={settings.masterVolume}
              min={0}
              max={1}
              step={0.01}
              display={pct(settings.masterVolume)}
              onChange={(v) => set('masterVolume', v)}
            />
            <RangeField
              label="Effects Volume"
              value={settings.sfxVolume}
              min={0}
              max={1}
              step={0.01}
              display={pct(settings.sfxVolume)}
              onChange={(v) => set('sfxVolume', v)}
            />
            <RangeField
              label="Music Volume"
              value={settings.musicVolume}
              min={0}
              max={1}
              step={0.01}
              display={pct(settings.musicVolume)}
              onChange={(v) => set('musicVolume', v)}
            />
            <RangeField
              label="Voice Chat Volume"
              value={settings.voiceVolume}
              min={0}
              max={1}
              step={0.01}
              display={pct(settings.voiceVolume)}
              onChange={(v) => set('voiceVolume', v)}
            />
          </div>
        </section>

        <section className="settings-section">
          <h3>
            <Mic size={17} /> Voice
          </h3>
          <div className="settings-fields">
            <Toggle
              checked={settings.voiceEnabled}
              onChange={(v) => set('voiceEnabled', v)}
              label="Voice Chat Enabled"
              hint="Voice is opt-in. Turn it on, then click ENABLE VOICE in the lobby or the mic button in a match and allow microphone permission."
            />
            <Toggle
              checked={settings.pushToTalk}
              onChange={(v) => set('pushToTalk', v)}
              label="Push-to-Talk"
              hint="Hold V to transmit while Push-to-Talk is on. When off, voice chat uses an open mic."
            />
            <RangeField
              label="Microphone Gain"
              value={settings.micGain}
              min={0}
              max={2}
              step={0.05}
              display={pct(settings.micGain)}
              onChange={(v) => set('micGain', v)}
            />
          </div>
          <p className="settings-note">
            Voice needs HTTPS or localhost and microphone permission. Click ENABLE VOICE in the lobby or the mic button in a match to start it. If the game is open inside another page and mic access is blocked, open it in its own browser tab. M mutes game audio, not your microphone.
          </p>
        </section>

        <section className="settings-section">
          <h3>
            <Monitor size={17} /> Video &amp; Accessibility
          </h3>
          <div className="settings-fields">
            <div className="field">
              <span className="field-label">Graphics Quality</span>
              <div className="segmented">
                {QUALITY_OPTIONS.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    className={`segmented-btn${settings.quality === q.id ? ' is-active' : ''}`}
                    onClick={() => set('quality', q.id)}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
            <Toggle
              checked={settings.subtitles}
              onChange={(v) => set('subtitles', v)}
              label="Subtitles & Callouts"
              hint="Show text descriptions for voice callouts and battle audio."
            />
          </div>
        </section>

        <section className="settings-section">
          <h3>
            <Zap size={17} /> Developer
          </h3>
          <div className="settings-fields">
            <label className="field">
              <span className="field-label">Developer Key</span>
              <input
                className="text-input"
                type="password"
                value={settings.developerKey}
                maxLength={128}
                autoComplete="off"
                spellCheck={false}
                placeholder="Server DEVELOPER_MODE_KEY"
                aria-label="Developer key"
                onChange={(e) => set('developerKey', e.target.value.slice(0, 128))}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <span className="toggle-hint">
                Test-only access. The server checks the key against its DEVELOPER_MODE_KEY value.
              </span>
            </label>
            <Toggle
              checked={settings.developerMode}
              onChange={(v) => set('developerMode', v)}
              label="Developer Mode (testing only)"
              hint="Blocks all damage for you, including vehicles. Other players are not affected."
            />
            <p className="settings-note" style={{ color: devStatusColor, margin: 0 }} role="status">
              {devStatusText}
            </p>
          </div>
        </section>
      </div>
      <p className="settings-note">Changes save automatically. Gameplay and video settings apply the next time you deploy. Developer Mode applies immediately.</p>
    </Modal>
  );
}

// ---------- How to play ----------

const CONTROLS: [string, string][] = [
  ['W A S D', 'Move (hold forward to tactical sprint) · drive vehicle hull'],
  ['MOUSE', 'Aim · aim tank 120mm turret · steer Raider, Skybike, Gunship, Goliath or Prowler'],
  ['MOUSE (STOPPED)', 'Aim the turret (or Skybike missiles) with the mouse while the vehicle is not moving'],
  ['LEFT CLICK', 'Fire weapon · tank 120mm cannon · 30mm chain gun & seeking missiles · vehicle guns'],
  ['RIGHT CLICK', 'Throw frag grenade / Skybike M.O.A.B.'],
  ['SHIFT / MIDDLE CLICK', 'Zoom / scope'],
  ['SHIFT (SKYBIKE)', 'Boost · ground vehicles boost with SPACE'],
  ['R', 'Reload'],
  ['SPACE', 'Jump / ascend in Skybike & Gunship (release to hold in Skybike) / boost in Raider, Tank, Goliath or Prowler'],
  ['C', 'Crouch / slide / descend in Skybike & Gunship'],
  ['G', 'Throw plasma grenade'],
  ['Q', 'Throw frag grenade (alternate)'],
  ['F', 'Melee strike'],
  ['E', 'Enter / exit Raider, Tank, Gunship, Skybike, Goliath or Prowler'],
  ['X', 'Deploy bubble shield'],
  ['1 / 2 / WHEEL', 'Swap weapons'],
  ['Z', 'Drop flag or skull'],
  ['TAB', 'Scoreboard'],
  ['V', 'Push-to-talk (hold, when Push-to-Talk is on)'],
  ['M', 'Mute or unmute game audio'],
  ['ESC', 'Pause / release cursor'],
];

const TIPS = [
  'Voice chat is opt-in. Click ENABLE VOICE in the lobby or the mic button in a match, then allow microphone permission in your browser. Hold V to talk only when Push-to-Talk is on in Settings.',
  'Your shield recharges after a few seconds without damage. Health does not recharge until you respawn.',
  'Headshots deal bonus damage to health. Strip the shield first, then aim high.',
  'Customize your Operator Class (Vanguard, Spectre, Juggernaut, Ghost) and starting primary weapon in your Operator Profile.',
  'The M1A-V Vanguard Tank features an independent 360° turret (aim with Mouse, drive hull with WASD) firing high-explosive 120mm shells.',
  'The AH-9 Kestrel Attack Gunship combines VTOL flight (SPACE rise, C descend, SHIFT boost) with a 30mm chin cannon and seeking missiles.',
  'The Skybike fires seeking dual missiles with unlimited ammo and automatic target lock; they launch one after another from alternating pods (left click). It holds altitude after takeoff: SPACE rises, C sinks, SHIFT boosts.',
  'Power weapons — including the M249-S Sawtooth LMG, M32-X 40mm Grenade Launcher, SR-7 Longshot, and LAW — spawn on tactical pads.',
  'Power weapons respawn on glowing pads. The Raider carries a twin cannon and can ram enemies. SPACE boosts.',
  'The Goliath is a heavy siege tank. Its slow cannon hits hard and its thick hull soaks damage. SPACE boosts.',
  'The Prowler is a fast attack buggy with light armor and rapid pulse repeaters. Use its speed to flank. SPACE boosts.',
  'Stop a vehicle, then move the mouse to swing its turret around the hull. The Skybike aims its missile launch direction the same way. Drive again to bring the aim back to forward.',
  'Oddball carriers cannot fire. Protect your carrier and drop the skull with Z when in trouble.',
  'In CTF, your own flag must be home before you can score a capture.',
  'King of the Hill moves every 40 seconds. Control the marked zone to earn one point per second.',
  'In Infection, any survivor who dies joins the infected. One survivor alive at time-out wins.',
  'The bubble shield blocks gunfire and explosions for ten seconds. Step inside to reset the fight.',
];

export function HowToPlayModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How to Play" eyebrow="FIELD MANUAL // BLACK UMBRA" onClose={onClose} size="lg">
      <div className="howto-layout">
        <section className="howto-section">
          <h3>
            <Keyboard size={17} /> Controls
          </h3>
          <div className="controls-grid">
            {CONTROLS.map(([key, action]) => (
              <div className="control-row" key={key}>
                <kbd>{key}</kbd>
                <span>{action}</span>
              </div>
            ))}
          </div>
        </section>

        <div className="howto-side">
          <section className="howto-section">
            <h3>
              <Trophy size={17} /> Modes
            </h3>
            <div className="howto-modes">
              {(Object.keys(MODES) as (keyof typeof MODES)[]).map((id) => (
                <div className="howto-mode" key={id} style={{ '--mode-accent': MODES[id].accent } as CSSProperties}>
                  <span className="howto-mode-icon">
                    <ModeGlyph mode={id} size={18} />
                  </span>
                  <div>
                    <b>{MODES[id].name}</b>
                    <p>{MODES[id].description}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="howto-section">
            <h3>
              <Gamepad2 size={17} /> Field Tips
            </h3>
            <ul className="tips-list">
              {TIPS.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </Modal>
  );
}

// ---------- Queue overlay ----------

export function QueueOverlay({ queue, onCancel }: { queue: QueueUpdate; onCancel: () => void }) {
  if (!queue.inQueue) return null;
  const playlist = queue.playlist ? PLAYLISTS[queue.playlist] : null;
  const mode = queue.mode ?? playlist?.modes[0] ?? null;
  const accent = playlist?.accent ?? '#62e8ff';
  return (
    <div className="queue-overlay" role="dialog" aria-modal="true" aria-label="Matchmaking">
      <div className="queue-card" style={{ '--queue-accent': accent } as CSSProperties}>
        <div className="queue-scan" />
        <div className="queue-radar" aria-hidden="true">
          <div className="queue-radar-ring queue-radar-ring--a" />
          <div className="queue-radar-ring queue-radar-ring--b" />
          <div className="queue-radar-ring queue-radar-ring--c" />
          <div className="queue-radar-sweep" />
          <div className="queue-radar-core">
            <span className="queue-radar-dot" />
            <span className="queue-radar-dot queue-radar-dot--b" />
            <span className="queue-radar-dot queue-radar-dot--c" />
          </div>
        </div>
        <div className="eyebrow" style={{ color: accent }}>
          MATCHMAKING // {playlist?.name.toUpperCase() ?? 'SEARCHING'}
        </div>
        <h2>SEARCHING FOR PLAYERS</h2>
        <p className="queue-sub">
          {mode ? `Operation: ${MODES[mode].name}` : 'Selecting operation'}
          {queue.humans > 0 ? ` · ${queue.humans} operator${queue.humans === 1 ? '' : 's'} in queue` : ''}
          {queue.etaSeconds !== null ? ` · Est. wait ${formatClock(queue.etaSeconds)}` : ''}
        </p>
        <div className="queue-points">
          <span />
          <span />
          <span />
        </div>
        <p className="queue-note">Bots fill empty slots when the drop window opens. Stay on station.</p>
        <button type="button" className="btn btn-ghost queue-cancel" onClick={onCancel}>
          Cancel Search
        </button>
      </div>
    </div>
  );
}

export function useProgressLabel(career: CareerData): Progress {
  return getProgress(career.xp);
}

export { CircleDot, Crown, Flag, Zap, SlidersHorizontal };
