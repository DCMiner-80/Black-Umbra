import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Check,
  CircleDot,
  Copy,
  Crosshair,
  Crown,
  Flag,
  Gamepad2,
  Keyboard,
  KeyRound,
  Mic,
  Monitor,
  RotateCcw,
  Save,
  Shuffle,
  SlidersHorizontal,
  Trophy,
  Upload,
  Volume2,
  Zap,
} from 'lucide-react';
import type { GameSettings, KeybindMap, OperatorClass, PickupWeaponId, PlayerProfile, Quality, QueueUpdate } from '../../shared/types';
import { DEFAULT_KEYBINDS, DEFAULT_SETTINGS } from '../../shared/types';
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
import { normalizeCloudCode } from './backup';
import { useTacticalMusic } from './tacticalMusic';
import { EmblemBadge, Modal, ModeGlyph, RangeField, Toggle, copyText, formatClock } from './ui';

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
  { id: 'ultra', label: 'Ultra' },
];
const ULTRA_RESOLUTION_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: '1.0x Native' },
  { value: 1.25, label: '1.25x' },
  { value: 1.5, label: '1.5x' },
];
const ULTRA_SHADOW_OPTIONS: { value: number; label: string }[] = [
  { value: 2048, label: '2048' },
  { value: 4096, label: '4096' },
];

const KEYBIND_ROWS: { key: keyof KeybindMap; label: string }[] = [
  { key: 'forward', label: 'Move Forward' },
  { key: 'backward', label: 'Move Back' },
  { key: 'left', label: 'Move Left' },
  { key: 'right', label: 'Move Right' },
  { key: 'jump', label: 'Jump / Ascend' },
  { key: 'crouch', label: 'Crouch / Slide / Descend' },
  { key: 'sprint', label: 'Zoom / Skybike Boost' },
  { key: 'reload', label: 'Reload' },
  { key: 'melee', label: 'Melee Strike' },
  { key: 'interact', label: 'Enter / Exit Vehicle' },
  { key: 'shield', label: 'Bubble Shield' },
  { key: 'drop', label: 'Drop Flag / Skull' },
  { key: 'frag', label: 'Frag Grenade' },
  { key: 'plasma', label: 'Plasma Grenade' },
  { key: 'voice', label: 'Push-to-Talk' },
  { key: 'scoreboard', label: 'Scoreboard' },
];

function keybindProblem(action: keyof KeybindMap, code: string, binds: KeybindMap): string | null {
  if (/^(Control|Alt|Meta)(Left|Right)?$/.test(code) || code === 'Escape') {
    return 'Control, Alt, Meta and Escape cannot be bound to an action.';
  }
  if (code === 'KeyM') return 'M is reserved for game audio mute.';
  if (code === 'Digit1' || code === 'Digit2') return '1 and 2 are reserved for swapping weapons.';
  if (code === 'Tab' && action !== 'scoreboard') return 'Tab is reserved for the scoreboard.';
  const owner = KEYBIND_ROWS.find((row) => row.key !== action && binds[row.key] === code);
  if (owner) return `That key is already used by "${owner.label}". Pick another key or rebind that action first.`;
  return null;
}

function keyLabel(code: string): string {
  if (!code) return '—';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NUM ${code.slice(6)}`;
  switch (code) {
    case 'ShiftLeft':
    case 'ShiftRight':
      return 'SHIFT';
    case 'ControlLeft':
    case 'ControlRight':
      return 'CTRL';
    case 'AltLeft':
    case 'AltRight':
      return 'ALT';
    case 'Space':
      return 'SPACE';
    case 'Tab':
      return 'TAB';
    case 'Backquote':
      return '`';
    case 'Minus':
      return '-';
    case 'Equal':
      return '=';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Backslash':
      return '\\';
    case 'Semicolon':
      return ';';
    case 'Quote':
      return "'";
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    default:
      return code.replace(/(Left|Right)$/, '').toUpperCase();
  }
}

export function SettingsModal({
  settings,
  devStatus,
  onChange,
  onClose,
  onExportBackup,
  onImportBackup,
  cloudCode,
  onCloudSave,
  onCloudLoad,
}: {
  settings: GameSettings;
  devStatus: { unlocked: boolean; enabled: boolean; attempted: boolean };
  onChange: (next: GameSettings) => void;
  onClose: () => void;
  onExportBackup?: () => string;
  onImportBackup?: (code: string) => { ok: boolean; message: string };
  cloudCode?: string;
  onCloudSave?: () => Promise<{ ok: boolean; code?: string; message?: string }>;
  onCloudLoad?: (code: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const settingsMusicOn = useTacticalMusic(true, settings.musicVolume, settings.masterVolume);
  const set = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };
  const [listening, setListening] = useState<keyof KeybindMap | null>(null);
  const [bindError, setBindError] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [importCode, setImportCode] = useState('');
  const [backupMessage, setBackupMessage] = useState('');
  const [cloudCodeInput, setCloudCodeInput] = useState('');
  const [cloudBusy, setCloudBusy] = useState<'save' | 'load' | null>(null);
  const [cloudMessage, setCloudMessage] = useState('');
  const binds: KeybindMap = { ...DEFAULT_KEYBINDS, ...(settings.keybinds ?? {}) };

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.code === 'Escape') {
        setListening(null);
        setBindError('');
        return;
      }
      if (!e.code || !/^[A-Za-z0-9]{1,32}$/.test(e.code)) return;
      const current: KeybindMap = { ...DEFAULT_KEYBINDS, ...(settings.keybinds ?? {}) };
      const problem = keybindProblem(listening, e.code, current);
      if (problem) {
        setBindError(problem);
        return;
      }
      onChange({ ...settings, keybinds: { ...current, [listening]: e.code } });
      setListening(null);
      setBindError('');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, settings, onChange]);

  const exportBackup = () => {
    if (!onExportBackup) return;
    try {
      const code = onExportBackup();
      setBackupCode(code);
      setBackupMessage('Backup code ready. Copy it to a safe place.');
      void copyText(code);
    } catch {
      setBackupMessage('Could not create a backup code.');
    }
  };

  const importBackup = () => {
    if (!onImportBackup) return;
    const result = onImportBackup(importCode);
    setBackupMessage(result.message);
    if (result.ok) setImportCode('');
  };

  const saveCloud = async () => {
    if (!onCloudSave || cloudBusy) return;
    setCloudBusy('save');
    setCloudMessage('');
    try {
      const result = await onCloudSave();
      if (result.code) setCloudCodeInput(normalizeCloudCode(result.code));
      setCloudMessage(result.message || (result.ok ? 'Progress saved to the cloud.' : 'Cloud save failed. Try again.'));
    } catch {
      setCloudMessage('Cloud save failed. Check your connection and try again.');
    } finally {
      setCloudBusy(null);
    }
  };

  const loadCloud = async () => {
    if (!onCloudLoad || cloudBusy) return;
    const code = normalizeCloudCode(cloudCodeInput);
    if (!code) {
      setCloudMessage('Enter your cloud recovery code.');
      return;
    }
    setCloudCodeInput(code);
    setCloudBusy('load');
    setCloudMessage('');
    try {
      const result = await onCloudLoad(code);
      setCloudMessage(result.message || (result.ok ? 'Cloud save loaded.' : 'Cloud save not found. Check the recovery code.'));
    } catch {
      setCloudMessage('Cloud load failed. Check your connection and try again.');
    } finally {
      setCloudBusy(null);
    }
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
      <div className="settings-layout" data-settings-music={settingsMusicOn ? 'on' : 'off'}>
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
              hint="Hold V to transmit while Push-to-Talk is on. When off, voice chat uses an open mic. Rebind it in Controls."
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
              <p className="settings-note">
                Ultra (GPU Showcase): device-native 1.0x–1.5x resolution (1.0x default), 4096 shadows every frame, half-res ambient occlusion, high-res PBR maps, volumetric light shafts, and the full filmic effects stack. Use on a strong dedicated GPU.
              </p>
            </div>
            {settings.quality === 'ultra' ? (
              <div className="ultra-options" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="field">
                  <span className="field-label">Resolution Scale</span>
                  <div className="segmented">
                    {ULTRA_RESOLUTION_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`segmented-btn${settings.ultraResolutionScale === opt.value ? ' is-active' : ''}`}
                        onClick={() => set('ultraResolutionScale', opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="settings-note">
                    1.0x (default) matches your screen pixel density, including Retina displays. 1.25x and 1.5x supersample beyond it and use much more memory. Lower it if frame time is high.
                  </p>
                </div>
                <div className="field">
                  <span className="field-label">Shadow Resolution</span>
                  <div className="segmented">
                    {ULTRA_SHADOW_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`segmented-btn${settings.ultraShadowResolution === opt.value ? ' is-active' : ''}`}
                        onClick={() => set('ultraShadowResolution', opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="settings-note">
                    Ultra refreshes shadow maps every frame. 4096 is sharpest; 2048 is lighter on memory.
                  </p>
                </div>
                <Toggle
                  checked={settings.ultraVolumetrics}
                  onChange={(v) => set('ultraVolumetrics', v)}
                  label="Volumetric Effects"
                  hint="Light shafts, dust motes and layered ground fog. Turn off to keep the rest of the Ultra preset without volumetrics."
                />
              </div>
            ) : null}
            <Toggle
              checked={settings.subtitles}
              onChange={(v) => set('subtitles', v)}
              label="Subtitles & Callouts"
              hint="Show text descriptions for voice callouts and battle audio."
            />
          </div>
        </section>

        <section className="settings-section settings-section--wide">
          <h3>
            <Keyboard size={17} /> Controls
          </h3>
          <div className="settings-fields">
            <div className="keybind-controls-head">
              <Toggle
                checked={settings.gamepadEnabled !== false}
                onChange={(v) => set('gamepadEnabled', v)}
                label="Gamepad Support"
                hint="Use a connected controller for movement, look, fire, jump, crouch and vehicle controls."
              />
            </div>
            <Toggle
              checked={settings.touchControls !== false}
              onChange={(v) => set('touchControls', v)}
              label="Touch Controls"
              hint="Show touch sticks and buttons on phones and tablets."
            />
            <div className="keybind-head">
              <span className="field-label">Key Binds</span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setListening(null);
                  setBindError('');
                  set('keybinds', { ...DEFAULT_KEYBINDS });
                }}
              >
                <RotateCcw size={14} /> Reset Keys
              </button>
            </div>
            {listening ? <p className="settings-note keybind-listening">Press a key for "{KEYBIND_ROWS.find((row) => row.key === listening)?.label}"… Esc cancels.</p> : null}
            {bindError ? <p className="settings-note keybind-error" style={{ color: '#ff8a7a', margin: 0 }} role="alert">{bindError}</p> : null}
            <div className="keybind-grid">
              {KEYBIND_ROWS.map((row) => {
                const active = listening === row.key;
                return (
                  <div className={`keybind-row${active ? ' is-listening' : ''}`} key={row.key}>
                    <span>{row.label}</span>
                    <button
                      type="button"
                      className="keybind-btn"
                      aria-label={`Rebind ${row.label}`}
                      aria-pressed={active}
                      onClick={() => {
                        setBindError('');
                        setListening(active ? null : row.key);
                      }}
                    >
                      <KeyRound size={13} /> {active ? 'PRESS KEY…' : keyLabel(binds[row.key])}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="settings-section settings-section--wide">
          <h3>
            <Upload size={17} /> Backup &amp; Restore
          </h3>
          <div className="settings-fields backup-panel">
            <p className="settings-note">
              Save your operator profile, career XP, settings and Forge maps in one backup code. Developer keys are never included. Theater films are not included.
            </p>
            <div className="backup-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={exportBackup} disabled={!onExportBackup}>
                <Copy size={14} /> Export Backup Code
              </button>
              {backupCode ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copyText(backupCode)}>
                  <Copy size={14} /> Copy Code
                </button>
              ) : null}
            </div>
            <textarea
              className="text-input backup-code"
              value={backupCode}
              readOnly
              placeholder="Exported backup code appears here."
              aria-label="Exported backup code"
              rows={3}
            />
            <label className="field">
              <span className="field-label">Import Backup Code</span>
              <textarea
                className="text-input backup-code"
                value={importCode}
                onChange={(e) => {
                  setImportCode(e.target.value);
                  setBackupMessage('');
                }}
                placeholder="Paste a BU-BACKUP-1: code here."
                aria-label="Import backup code"
                rows={3}
                spellCheck={false}
              />
            </label>
            <div className="backup-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={importBackup}
                disabled={!onImportBackup || !importCode.trim()}
              >
                <Upload size={14} /> Restore Backup
              </button>
              {backupMessage ? <span className="backup-message" role="status">{backupMessage}</span> : null}
            </div>

            <div className="field">
              <span className="field-label">Cloud Save</span>
              <p className="settings-note">
                Store this backup on the game server and load it on another device with your recovery code. Anyone with the recovery code can load the save. Developer keys are never uploaded.
              </p>
              <div className="backup-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void saveCloud()}
                  disabled={!onCloudSave || cloudBusy !== null}
                >
                  <Upload size={14} /> {cloudBusy === 'save' ? 'SAVING TO CLOUD…' : cloudCode ? 'SAVE TO CLOUD' : 'UPLOAD TO CLOUD'}
                </button>
                {cloudCode ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void copyText(cloudCode)}
                  >
                    <Copy size={14} /> Copy Code
                  </button>
                ) : null}
              </div>
              {cloudCode ? (
                <span className="field-hint">
                  Recovery code: <b>{cloudCode}</b>
                </span>
              ) : null}
              <div className="input-with-action">
                <input
                  className="text-input"
                  type="text"
                  value={cloudCodeInput}
                  maxLength={24}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="BU-XXXX-XXXX-XXXX"
                  aria-label="Cloud recovery code"
                  onChange={(e) => {
                    setCloudCodeInput(e.target.value);
                    setCloudMessage('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void loadCloud();
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void loadCloud()}
                  disabled={!onCloudLoad || cloudBusy !== null || !cloudCodeInput.trim()}
                >
                  <Upload size={14} /> {cloudBusy === 'load' ? 'LOADING…' : 'LOAD FROM CLOUD'}
                </button>
              </div>
              {cloudMessage ? (
                <span className="backup-message" role="status" aria-live="polite">{cloudMessage}</span>
              ) : null}
            </div>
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
  ['SPACE', 'Jump / ascend in Skybike & Gunship or lift off after landing (release in the air to hold altitude) / boost in Raider, Tank, Goliath or Prowler'],
  ['C', 'Crouch / slide / descend and land in Skybike & Gunship'],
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
  'The AH-9 Kestrel Attack Gunship combines VTOL flight (SPACE rise and lift off, C descend and land, SHIFT boost) with a 30mm chin cannon and seeking missiles.',
  'The Skybike fires seeking dual missiles with unlimited ammo and automatic target lock; they launch one after another from alternating pods (left click). It holds altitude in the air: SPACE rises and lifts off after landing, C descends and lands, SHIFT boosts.',
  'Power weapons — including the M249-S Sawtooth LMG, M32-X 40mm Grenade Launcher, SR-7 Longshot, and LAW — spawn on tactical pads.',
  'Power weapons respawn on glowing pads. The Raider carries a twin cannon and can ram enemies. SPACE boosts.',
  'Destroyed vehicles respawn at their spawn pad after 15 seconds with full hull.',
  'The Goliath is a heavy siege tank. Its slow cannon hits hard and its thick hull soaks damage. SPACE boosts.',
  'The Prowler is a fast attack buggy with light armor and rapid pulse repeaters. Use its speed to flank. SPACE boosts.',
  'Stop a vehicle, then move the mouse to swing its turret around the hull. The Skybike aims its missile launch direction the same way. Drive again to bring the aim back to forward.',
  'Oddball carriers cannot fire. Protect your carrier and drop the skull with Z when in trouble.',
  'In CTF, your own flag must be home before you can score a capture.',
  'King of the Hill moves every 40 seconds. Control the marked zone to earn one point per second.',
  'In Infection, any survivor who dies joins the infected. One survivor alive at time-out wins.',
  'The bubble shield blocks gunfire and explosions for ten seconds. Step inside to reset the fight.',
];

export function HowToPlayModal({ onClose, onReplayGuide }: { onClose: () => void; onReplayGuide?: () => void }) {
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
      {onReplayGuide ? (
        <div className="howto-replay-row">
          <button type="button" className="btn btn-ghost btn-sm howto-replay" onClick={onReplayGuide}>
            <RotateCcw size={14} /> REPLAY FIRST-TIME GUIDE
          </button>
        </div>
      ) : null}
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
          {queue.squad && queue.squad > 1 ? ` · Squad of ${queue.squad}` : ''}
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

// ---------- Official trailer ----------

// Short sound-cue captions for the trailer. The trailer has no spoken words: the
// burned-in lines are gameplay tags and title cards, so captions describe audio.
const TRAILER_CC_CUES: { start: number; end: number; text: string }[] = [
  { start: 0, end: 2.4, text: '[Battle music · distant gunfire]' },
  { start: 2.4, end: 4.8, text: '[Tank cannon blast]' },
  { start: 4.8, end: 7.2, text: '[Rifle fire]' },
  { start: 7.2, end: 9.6, text: '[Explosion · rifle fire]' },
  { start: 9.6, end: 12, text: '[Frag grenade blast]' },
  { start: 12, end: 14.4, text: '[Rocket launch · explosion]' },
  { start: 14.4, end: 16.8, text: '[Rifle fire · hex shield hum]' },
  { start: 16.8, end: 19.2, text: '[Tank cannon blast]' },
  { start: 19.2, end: 21.6, text: '[Rifle fire · respawn tone]' },
  { start: 21.6, end: 26, text: '[Gunship rotor roar]' },
  { start: 26, end: 28, text: '[Jet engines · rising siren]' },
  { start: 28, end: 30.5, text: '[Siren rises · jet flyby]' },
  { start: 30.5, end: 32, text: '[Low rumble · music cuts out]' },
  { start: 32, end: 35.2, text: '[M.O.A.B. detonation · massive blast]' },
  { start: 35.2, end: 40.1, text: '[Music resolves · title stinger]' },
];

// Complete timed text version: every on-screen line plus the sound cues.
const TRAILER_TEXT_VERSION: { time: string; kind: 'line' | 'sound'; text: string }[] = [
  { time: '0:00', kind: 'line', text: 'LIVE GAMEPLAY // HARBOR ZERO · REAL IN-GAME FOOTAGE // NO CGI' },
  { time: '0:00', kind: 'sound', text: 'Battle music and distant gunfire' },
  { time: '0:02', kind: 'line', text: 'VANGUARD MBT // 120MM CANNON' },
  { time: '0:02', kind: 'sound', text: 'Tank cannon blast' },
  { time: '0:05', kind: 'line', text: 'FIRST-PERSON // HARBOR ZERO' },
  { time: '0:05', kind: 'sound', text: 'Rifle fire' },
  { time: '0:07', kind: 'line', text: 'HOSTILE CONTACT // HARBOR ZERO' },
  { time: '0:07', kind: 'sound', text: 'Explosion and rifle fire' },
  { time: '0:10', kind: 'line', text: 'FRAG OUT // HARBOR ZERO' },
  { time: '0:10', kind: 'sound', text: 'Frag grenade blast' },
  { time: '0:12', kind: 'line', text: 'KESTREL AH-9 // ROCKET RUN' },
  { time: '0:12', kind: 'sound', text: 'Rocket launch and explosion' },
  { time: '0:14', kind: 'line', text: 'HEX SHIELD // LIVE FIREFIGHT' },
  { time: '0:14', kind: 'sound', text: 'Rifle fire and hex shield hum' },
  { time: '0:17', kind: 'line', text: 'VANGUARD MBT // SECOND VOLLEY' },
  { time: '0:17', kind: 'sound', text: 'Tank cannon blast' },
  { time: '0:19', kind: 'line', text: 'RESPAWN // RE-ENGAGE' },
  { time: '0:19', kind: 'sound', text: 'Rifle fire' },
  { time: '0:22', kind: 'line', text: 'KESTREL AH-9 // LOW-ALTITUDE RUN' },
  { time: '0:22', kind: 'sound', text: 'Gunship rotor roar' },
  { time: '0:24', kind: 'line', text: 'HARBOR ZERO // LIVE MATCH' },
  { time: '0:24', kind: 'sound', text: 'Gunfire and explosion' },
  { time: '0:26', kind: 'line', text: 'M.O.A.B. INBOUND · LIVE WARHEAD RELEASE // CLEAR THE BLAST ZONE' },
  { time: '0:26', kind: 'sound', text: 'Jet engines and rising siren' },
  { time: '0:27', kind: 'line', text: 'COUNTDOWN 3 · 2 · 1' },
  { time: '0:31', kind: 'line', text: 'BRACE FOR IMPACT' },
  { time: '0:31', kind: 'sound', text: 'Low rumble and jet flyby; music cuts out' },
  { time: '0:32', kind: 'line', text: 'M.O.A.B. DETONATED · MOTHER OF ALL BOMBS // LIVE IN-GAME DETONATION' },
  { time: '0:32', kind: 'sound', text: 'Massive M.O.A.B. detonation' },
  { time: '0:35', kind: 'line', text: '100% REAL IN-GAME FOOTAGE // CAPTURED LIVE' },
  { time: '0:35', kind: 'sound', text: 'Music resolves with title stinger' },
  { time: '0:36', kind: 'line', text: 'BLACK UMBRA · BLACK-UMBRA.DCMINER80.DPDNS.ORG' },
  { time: '0:36', kind: 'line', text: 'TACTICAL WARFARE // 2+ PLAYERS ONLINE' },
  { time: '0:36', kind: 'line', text: '5 MODES // 8 ARENAS // 6 VEHICLES // M.O.A.B. · PLAY FREE NOW' },
  { time: '0:37', kind: 'line', text: 'NO DOWNLOAD // DESKTOP AND MOBILE BROWSER' },
];

export function TrailerModal({ onClose }: { onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [captionsOn, setCaptionsOn] = useState(true);
  const [cueIndex, setCueIndex] = useState(0);

  const syncCaptions = () => {
    const t = videoRef.current?.currentTime ?? 0;
    setCueIndex(TRAILER_CC_CUES.findIndex((cue) => t >= cue.start && t < cue.end));
  };

  const activeCue = cueIndex >= 0 ? TRAILER_CC_CUES[cueIndex] : null;

  return (
    <Modal title="BLACK UMBRA — Official Trailer" eyebrow="LIVE IN-GAME FOOTAGE // 40 SECONDS" onClose={onClose} size="xl">
      <div className="trailer-player">
        <video
          ref={videoRef}
          className="trailer-video"
          src="/video/black-umbra-trailer.mp4"
          poster="/images/trailer-poster.jpg"
          controls
          autoPlay
          playsInline
          preload="metadata"
          aria-label="BLACK UMBRA official gameplay trailer"
          onTimeUpdate={syncCaptions}
          onSeeked={syncCaptions}
          onLoadedMetadata={syncCaptions}
        />
        <button
          type="button"
          className={`trailer-cc-toggle${captionsOn ? ' is-on' : ''}`}
          aria-pressed={captionsOn}
          aria-label={captionsOn ? 'Turn trailer sound captions off' : 'Turn trailer sound captions on'}
          onClick={() => {
            if (!captionsOn) syncCaptions();
            setCaptionsOn((on) => !on);
          }}
        >
          CC {captionsOn ? 'ON' : 'OFF'}
        </button>
        {captionsOn && activeCue ? (
          <div className="trailer-cc-line" role="status" aria-live="polite">
            {activeCue.text}
          </div>
        ) : null}
      </div>
      <p className="trailer-caption">
        Real in-game footage from live matches, ending with the M.O.A.B. detonation. Turn your sound on. Captions and a full text version are below.
      </p>
      <details className="trailer-text-version">
        <summary>TEXT VERSION // TIMED LINES &amp; SOUND CUES</summary>
        <p className="trailer-text-note">
          The trailer has no spoken words. This text lists the on-screen lines and sound cues by time.
        </p>
        <ol className="trailer-text-list">
          {TRAILER_TEXT_VERSION.map((entry, index) => (
            <li key={`${entry.time}-${index}`} className={`trailer-text-item trailer-text-item--${entry.kind}`}>
              <span className="trailer-text-time">{entry.time}</span>
              <span className={`trailer-text-${entry.kind}`}>{entry.kind === 'sound' ? `[${entry.text}]` : entry.text}</span>
            </li>
          ))}
        </ol>
      </details>
    </Modal>
  );
}

export function useProgressLabel(career: CareerData): Progress {
  return getProgress(career.xp);
}

export { CircleDot, Crown, Flag, Zap, SlidersHorizontal };
