import type {
  GameEvent,
  GameMode,
  GameSnapshot,
  LobbyMember,
  MapDef,
  PlayerSnapshot,
  Team,
  VehicleKind,
} from '../../shared/types';
import { MODES, WEAPONS, HILL_RADIUS, VEHICLE_SPECS, VEHICLE_RESPAWN_MS, normalizeVehicleKind } from '../../shared/weapons';
import { emblemSvg } from '../app/emblemArt';

// Tactical HUD palette: muted steel for Alpha, muted copper for Bravo.
// These are display colours only; gameplay team identity stays unchanged.
const HUD_TEAM_COLORS: Record<Team, string> = { alpha: '#8db4c4', bravo: '#d9915c' };
const HUD_INFECTION_COLORS: Record<Team, string> = { alpha: '#c9b486', bravo: '#b47b93' };
const HUD_WEAPON_ACCENT = '#d6b37a';
export interface HudKeyLabels {
  forward: string;
  backward: string;
  left: string;
  right: string;
  jump: string;
  crouch: string;
  sprint: string;
  reload: string;
  melee: string;
  interact: string;
  shield: string;
  drop: string;
  frag: string;
  plasma: string;
  scoreboard: string;
}

const DEFAULT_KEY_LABELS: HudKeyLabels = {
  forward: 'W',
  backward: 'S',
  left: 'A',
  right: 'D',
  jump: 'SPACE',
  crouch: 'C',
  sprint: 'SHIFT',
  reload: 'R',
  melee: 'F',
  interact: 'E',
  shield: 'X',
  drop: 'Z',
  frag: 'Q',
  plasma: 'G',
  scoreboard: 'TAB',
};

const KEY_HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escKey(value: string): string {
  return String(value).replace(/[&<>"']/g, (c) => KEY_HTML_ESCAPES[c] ?? c);
}

function keyKbd(value: string): string {
  return `<kbd>${escKey(value)}</kbd>`;
}

/** Per-vehicle control hint shown in the vehicle panel, built from current keybinds. */
function vehicleHintHtml(kind: VehicleKind, labels: HudKeyLabels = DEFAULT_KEY_LABELS): string {
  const ws = `${keyKbd(labels.forward)}${keyKbd(labels.backward)}`;
  const ad = `${keyKbd(labels.left)}${keyKbd(labels.right)}`;
  const exit = `${keyKbd(labels.interact)} EXIT`;
  switch (kind) {
    case 'skybike':
      return `${ws} THROTTLE ${ad} / <kbd>MOUSE</kbd> STEER <kbd>STILL</kbd>+<kbd>MOUSE</kbd> AIM MISSILES ${keyKbd(labels.jump)} ASCEND / LIFT OFF ${keyKbd(labels.crouch)} DESCEND / LAND ${keyKbd(labels.sprint)} BOOST <kbd>LMB</kbd> SEEKER MISSILES ∞ <kbd>RMB</kbd> M.O.A.B. ∞ ${exit}`;
    case 'tank':
      return `${ws} DRIVE ${ad} TURN HULL <kbd>MOUSE</kbd> AIM TURRET <kbd>LMB</kbd> 120MM CANNON ${keyKbd(labels.jump)} OVERDRIVE ${exit}`;
    case 'gunship':
      return `${ws} THRUST ${ad} / <kbd>MOUSE</kbd> YAW ${keyKbd(labels.jump)} ASCEND / LIFT OFF ${keyKbd(labels.crouch)} DESCEND / LAND ${keyKbd(labels.sprint)} BOOST <kbd>LMB</kbd> 30MM + ROCKETS ${exit}`;
    case 'goliath':
      return `${ws} THROTTLE ${ad} / <kbd>MOUSE</kbd> STEER <kbd>STOP</kbd>+<kbd>MOUSE</kbd> AIM TURRET ${keyKbd(labels.jump)} BOOST <kbd>LMB</kbd> HEAVY CANNON ${exit}`;
    case 'prowler':
      return `${ws} THROTTLE ${ad} / <kbd>MOUSE</kbd> STEER <kbd>STOP</kbd>+<kbd>MOUSE</kbd> AIM TURRET ${keyKbd(labels.jump)} BOOST <kbd>LMB</kbd> PULSE REPEATERS ${exit}`;
    case 'raider':
    default:
      return `${ws} THROTTLE ${ad} / <kbd>MOUSE</kbd> STEER <kbd>STOP</kbd>+<kbd>MOUSE</kbd> AIM TURRET <kbd>LMB</kbd> CANNON ${exit}`;
  }
}

function pauseControlsHtml(labels: HudKeyLabels): string {
  const move = `${escKey(labels.forward)}${escKey(labels.left)}${escKey(labels.backward)}${escKey(labels.right)}`;
  return `<span><kbd>${move}</kbd> MOVE</span><span><kbd>LMB</kbd> FIRE</span><span><kbd>RMB</kbd> FRAG / SKYBIKE M.O.A.B.</span><span><kbd>${escKey(labels.sprint)}</kbd>/<kbd>MMB</kbd> ZOOM</span><span><kbd>${escKey(labels.reload)}</kbd> RELOAD</span>\n      <span><kbd>${escKey(labels.frag)}</kbd> FRAG</span><span><kbd>${escKey(labels.plasma)}</kbd> PLASMA</span><span><kbd>${escKey(labels.melee)}</kbd> MELEE</span><span><kbd>${escKey(labels.interact)}</kbd> VEHICLE</span>\n      <span><kbd>${escKey(labels.shield)}</kbd> BUBBLE</span><span><kbd>1</kbd>/<kbd>2</kbd> SWAP</span><span><kbd>${escKey(labels.drop)}</kbd> DROP</span><span><kbd>M</kbd> MUTE</span>`;
}

function controlsHintHtml(labels: HudKeyLabels): string {
  const move = `${escKey(labels.forward)}${escKey(labels.left)}${escKey(labels.backward)}${escKey(labels.right)}`;
  return `<span><kbd>${move}</kbd> MOVE</span><span><kbd>LMB</kbd> FIRE</span><span><kbd>RMB</kbd> FRAG / SKYBIKE M.O.A.B.</span><span><kbd>${escKey(labels.sprint)}</kbd>/<kbd>MMB</kbd> ZOOM</span><span><kbd>${escKey(labels.reload)}</kbd> RELOAD</span><span><kbd>${escKey(labels.plasma)}</kbd> PLASMA</span><span><kbd>${escKey(labels.melee)}</kbd> MELEE</span><span><kbd>${escKey(labels.interact)}</kbd> VEHICLE</span><span><kbd>${escKey(labels.shield)}</kbd> BUBBLE</span><span><kbd>${escKey(labels.scoreboard)}</kbd> SCORES</span>`;
}

/** Precomputed enter prompts so the live HUD path allocates no strings. */
const ENTER_PROMPT: Record<VehicleKind, string> = {
  raider: 'ENTER RAIDER',
  skybike: 'ENTER SKYBIKE',
  goliath: 'ENTER GOLIATH',
  prowler: 'ENTER PROWLER',
  tank: 'ENTER TANK',
  gunship: 'ENTER GUNSHIP',
};

/** Whole seconds until a destroyed vehicle rebuilds at its pad, never below zero. */
export function vehicleRespawnSeconds(destroyedAt: number, serverNow: number): number {
  return Math.max(0, Math.ceil((destroyedAt + VEHICLE_RESPAWN_MS - serverNow) / 1000));
}

/** Compact countdown label for the wreck tracker. */
export function vehicleRespawnLabel(seconds: number): string {
  return seconds > 0 ? `${seconds}s` : 'READY';
}
const COMPASS_CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const COMPASS_PX_PER_DEG = 4;
const COMPASS_CENTER_PX = 190;
const COMPASS_BASE_PX = 360 * COMPASS_PX_PER_DEG;
const ROSTER_TEAMS: readonly Team[] = ['alpha', 'bravo'];
const RADAR_SIZE = 180;
const RADAR_CENTER = RADAR_SIZE / 2;
const RADAR_RADIUS = 80;
const RADAR_RANGE = 22;
const RADAR_SCALE = RADAR_RADIUS / RADAR_RANGE;
const RADAR_RINGS = [0.33, 0.66, 1] as const;

type KillEvent = Extract<GameEvent, { type: 'kill' }>;

interface RosterRow {
  root: HTMLDivElement;
  emblem: HTMLSpanElement;
  name: HTMLSpanElement;
  kd: HTMLSpanElement;
  ballTag: HTMLSpanElement | null;
  flagTag: HTMLSpanElement | null;
  epoch: number;
  emblemText: string;
  emblemColor: string;
  nameText: string;
  kdText: string;
  dead: boolean;
  local: boolean;
}

interface TimedItem {
  el: HTMLElement;
  until: number;
  faded?: boolean;
}

export interface HudSafetyMember {
  id: string;
  name: string;
  team: 'alpha' | 'bravo';
  color: string;
  emblem: string;
  isBot: boolean;
}

export interface HudSafetyState {
  selfId?: string;
  hostId?: string;
  members: HudSafetyMember[];
  mutedIds: string[];
}

export interface HudCallbacks {
  onEnterBattle: () => void;
  onResume: () => void;
  onLeave: () => void;
  onToggleMute?: (id: string) => void;
  onReportPlayer?: (id: string) => void;
  onKickPlayer?: (id: string) => void;
}

export interface HudLiveInfo {
  serverNow: number;
  localYaw: number;
  zoomed: boolean;
  inVehicle: boolean;
  /** True when a living player on foot can press E to enter a nearby free vehicle. */
  nearVehicle: boolean;
  /** Type of the nearby free vehicle, when nearVehicle is true. */
  nearVehicleKind?: VehicleKind | null;
  /** Type of the vehicle the local player is driving. */
  vehicleKind?: VehicleKind;
  /** Name of the enemy currently locked by the Skybike missile seeker, or null. */
  vehicleLockName?: string | null;
  vehicleSpeed: number;
  /** Vehicle chassis height above the arena base in meters. */
  vehicleAltitude: number;
  /** Vehicle vertical speed in m/s; positive is rising. */
  vehicleVerticalSpeed: number;
  /** True when a flying vehicle rests on the ground, deck or ramp. */
  vehicleLanded?: boolean;
  vehicleBoost: number;
  vehicleHealth: number;
  vehicleMaxHealth: number;
  fps: number;
  revealed: Map<string, number>;
  bloom: number;
}

const HUD_HTML = /* html */ `
<div class="bu-fx-vignette damage"></div>
<div class="bu-lowhealth"></div>
<div class="bu-shieldbreak-flash"></div>
<div class="bu-scope">
  <div class="bu-scope-vignette"></div>
  <div class="bu-scope-lines h"></div>
  <div class="bu-scope-lines v"></div>
  <div class="bu-scope-tick t1"></div><div class="bu-scope-tick t2"></div>
  <div class="bu-scope-tick b1"></div><div class="bu-scope-tick b2"></div>
  <div class="bu-scope-tick l1"></div><div class="bu-scope-tick l2"></div>
  <div class="bu-scope-tick r1"></div><div class="bu-scope-tick r2"></div>
  <div class="bu-scope-dot"></div>
  <div class="bu-scope-info">SR-7 LONGSHOT <span>·</span> 6.0× OPTIC</div>
</div>

<div class="bu-hud-main">
  <div class="bu-topbar">
    <div class="bu-score alpha">
      <div class="bu-score-text"><span class="bu-team-label">ALPHA</span><span class="bu-score-num" data-ref="scoreAlpha">0</span></div>
    </div>
    <div class="bu-match-center">
      <div class="bu-mode-line" data-ref="modeLine">TEAM SLAYER · FIRST TO 25</div>
      <div class="bu-timer" data-ref="timer">08:00</div>
      <div class="bu-score-progress"><i class="alpha"><b data-ref="barAlpha"></b></i><i class="bravo"><b data-ref="barBravo"></b></i></div>
    </div>
    <div class="bu-score bravo">
      <div class="bu-score-text"><span class="bu-score-num" data-ref="scoreBravo">0</span><span class="bu-team-label">BRAVO</span></div>
    </div>
  </div>

  <div class="bu-compass" data-ref="compassStrip" aria-hidden="true">
    <div class="bu-compass-track" data-ref="compassTrack"></div>
    <i class="bu-compass-caret"></i>
    <div class="bu-compass-bearing" data-ref="compassBearing">000°</div>
  </div>

  <div class="bu-roster alpha" data-ref="rosterAlpha"></div>
  <div class="bu-roster bravo" data-ref="rosterBravo"></div>

  <div class="bu-objective">
    <div class="bu-obj-head"><span class="bu-obj-label">OBJECTIVE</span><span class="bu-obj-arrow" data-ref="objArrow">▲</span><span class="bu-obj-dist" data-ref="objDist"></span></div>
    <div class="bu-obj-text" data-ref="objText"></div>
    <div class="bu-obj-extra" data-ref="objExtra"></div>
  </div>

  <div class="bu-killfeed" data-ref="killfeed"></div>

  <div class="bu-announce" data-ref="announce">
    <div class="bu-announce-main" data-ref="announceMain"></div>
    <div class="bu-announce-sub" data-ref="announceSub"></div>
  </div>

  <div class="bu-medals" data-ref="medals"></div>
  <div class="bu-popups" data-ref="popups"></div>
  <div class="bu-vehicle-respawn" data-ref="vehicleRespawn" aria-label="Vehicle respawn timers" hidden></div>
  <div class="bu-dev-badge" data-ref="devBadge" title="Developer-only invulnerability is active">
    <b>DEVELOPER MODE</b><span>ACTIVE // INVULNERABLE</span>
  </div>

  <div class="bu-center">
    <div class="bu-crosshair" data-ref="crosshair">
      <i class="bu-ch-line t"></i><i class="bu-ch-line b"></i><i class="bu-ch-line l"></i><i class="bu-ch-line r"></i>
      <i class="bu-ch-dot"></i>
      <div class="bu-hitmarker"><i></i><i></i><i></i><i></i></div>
    </div>
    <div class="bu-damage-layer" data-ref="damageLayer"></div>
    <div class="bu-lock-msg" data-ref="lockMsg"></div>
    <div class="bu-vehicle-prompt" data-ref="vehiclePrompt"><kbd>E</kbd><span data-ref="enterVehicleText">ENTER RAIDER</span></div>
  </div>

  <div class="bu-bottomleft">
    <div class="bu-vitals">
      <div class="bu-callsign"><span class="bu-emblem" data-ref="emblem">▲</span><span class="bu-player-name" data-ref="playerName">RECRUIT</span><span class="bu-ping" data-ref="ping"></span></div>
      <div class="bu-bar-row"><span class="bu-bar-label">SHIELD</span><div class="bu-bar shield"><i data-ref="shieldFill"></i></div><span class="bu-bar-num" data-ref="shieldNum">70</span></div>
      <div class="bu-bar-row"><span class="bu-bar-label">HEALTH</span><div class="bu-bar health"><i data-ref="healthFill"></i></div><span class="bu-bar-num" data-ref="healthNum">70</span></div>
      <div class="bu-gear-row">
        <span class="bu-gear-item bu-gear-frag"><kbd>RMB</kbd> FRAG <b data-ref="fragCount">5</b></span>
        <span class="bu-gear-item bu-gear-moab"><kbd>RMB</kbd> M.O.A.B. <b>∞</b></span>
        <span class="bu-gear-item"><kbd>G</kbd> PLASMA <b data-ref="plasmaCount">1</b></span>
        <span class="bu-gear-item"><kbd>X</kbd> BUBBLE <b data-ref="bubbleCount">1</b></span>
      </div>
    </div>
    <div class="bu-radar-wrap">
      <canvas class="bu-radar" width="180" height="180" data-ref="radar"></canvas>
      <div class="bu-radar-label"><span>MOTION TRACKER</span><span>22M</span></div>
    </div>
  </div>

  <div class="bu-bottomright">
    <div class="bu-weapon-panel">
      <div class="bu-locked-note" data-ref="lockedNote">OBJECTIVE CARRIER — WEAPONS LOCKED</div>
      <div class="bu-weapon-role" data-ref="weaponRole">ASSAULT RIFLE</div>
      <div class="bu-weapon-name" data-ref="weaponName">MK-4 CARBINE</div>
      <div class="bu-ammo"><span class="bu-ammo-cur" data-ref="ammoCur">36</span><span class="bu-ammo-max" data-ref="ammoMax">/ 36</span></div>
      <div class="bu-reload"><i data-ref="reloadFill"></i></div>
      <div class="bu-reload-label" data-ref="reloadLabel"></div>
      <div class="bu-weapon-slots">
        <span class="bu-slot" data-ref="slotPrimary"><kbd>1</kbd><b>MK-4</b></span>
        <span class="bu-slot" data-ref="slotSecondary"><kbd>2</kbd><b>SIDEARM</b></span>
      </div>
    </div>
    <div class="bu-vehicle-panel">
      <div class="bu-veh-title"><span class="bu-veh-name" data-ref="vehName">RAIDER</span> <span data-ref="vehClass">ALL-TERRAIN ASSAULT VEHICLE</span></div>
      <div class="bu-veh-speed"><b data-ref="vehSpeed">0</b><span>KM/H</span></div>
      <div class="bu-veh-flight">
        <span class="bu-veh-flight-label">ALT</span>
        <b data-ref="vehAlt">0.0</b>
        <span class="bu-veh-flight-unit">M</span>
        <span class="bu-veh-flight-state" data-ref="vehFlight">HOVER</span>
      </div>
      <div class="bu-veh-lock">
        <span class="bu-veh-lock-label">LOCK</span>
        <b data-ref="vehLock">SCANNING</b>
      </div>
      <div class="bu-veh-row"><span>HULL</span><div class="bu-veh-bar hull"><i data-ref="vehHullFill"></i></div><b data-ref="vehHullNum">280</b></div>
      <div class="bu-veh-row"><span>BOOST</span><div class="bu-veh-bar boost"><i data-ref="vehBoostFill"></i></div><b data-ref="vehBoostKey">SPACE</b></div>
      <div class="bu-veh-hint"><span data-ref="vehHintText"><kbd>W</kbd><kbd>S</kbd> THROTTLE <kbd>A</kbd><kbd>D</kbd> / <kbd>MOUSE</kbd> STEER <kbd>STOP</kbd>+<kbd>MOUSE</kbd> AIM TURRET <kbd>LMB</kbd> CANNON <kbd>E</kbd> EXIT</span></div>
    </div>
  </div>

  <div class="bu-countdown" data-ref="countdown"></div>

  <div class="bu-respawn" data-ref="respawn">
    <div class="bu-respawn-kicker" data-ref="respawnKicker">REDEPLOYING</div>
    <div class="bu-respawn-count" data-ref="respawnCount">5</div>
    <div class="bu-respawn-sub" data-ref="respawnSub">AUTO-DEPLOY WHEN READY</div>
  </div>

  <div class="bu-scoreboard" data-ref="scoreboard"></div>
  <div class="bu-controls-hint" data-ref="controlsHint">
    <span><kbd>WASD</kbd> MOVE</span><span><kbd>LMB</kbd> FIRE</span><span><kbd>RMB</kbd> FRAG / SKYBIKE M.O.A.B.</span><span><kbd>SHIFT</kbd>/<kbd>MMB</kbd> ZOOM</span><span><kbd>R</kbd> RELOAD</span><span><kbd>G</kbd> PLASMA</span><span><kbd>F</kbd> MELEE</span><span><kbd>E</kbd> VEHICLE</span><span><kbd>X</kbd> BUBBLE</span><span><kbd>TAB</kbd> SCORES</span>
  </div>
  <div class="bu-fps" data-ref="fps"></div>
  <div class="bu-muted-tag" data-ref="mutedTag">AUDIO MUTED · [M]</div>
</div>

<div class="bu-labels" data-ref="labels"></div>

<div class="bu-overlay bu-linking">
  <div class="bu-link-rings"><i></i><i></i><i></i></div>
  <div class="bu-link-title">LINKING TO BATTLE</div>
  <div class="bu-link-sub">ESTABLISHING UPLINK · SYNCING ARENA TELEMETRY</div>
</div>

<div class="bu-overlay bu-fatal">
  <div class="bu-fatal-title">RENDERER OFFLINE</div>
  <div class="bu-fatal-msg" data-ref="fatalMsg">WebGL could not start in this browser.</div>
  <button class="bu-btn ghost" data-action="leave">RETURN TO MENU</button>
</div>

<div class="bu-overlay bu-briefing">
  <div class="bu-brief-card">
    <div class="bu-brief-top"><span class="bu-brief-kicker">BLACK UMBRA // MISSION BRIEFING</span><span class="bu-brief-code" data-ref="briefCode">UMBRA-01</span></div>
    <div class="bu-brief-grid">
      <div class="bu-brief-main">
        <div class="bu-brief-mode" data-ref="briefMode">TEAM SLAYER</div>
        <div class="bu-brief-title" data-ref="briefTitle">UMBRA BASIN</div>
        <div class="bu-brief-desc" data-ref="briefDesc">Two teams. First team to reach the kill goal wins.</div>
        <div class="bu-brief-objective"><span>OBJECTIVE</span><b data-ref="briefObjective">FIRST TO 25 KILLS</b></div>
        <div class="bu-brief-roster" data-ref="briefRoster"></div>
      </div>
      <div class="bu-brief-controls">
        <div class="bu-brief-controls-title">FIELD CONTROLS</div>
        <div class="bu-ctl"><kbd>W A S D</kbd><span>Move · hold forward to tactical sprint</span></div>
        <div class="bu-ctl"><kbd>MOUSE</kbd><span>Aim · steer vehicle while driving · aim turret when stopped</span></div>
        <div class="bu-ctl"><kbd>LMB</kbd><span>Fire weapon · vehicle weapons</span></div>
        <div class="bu-ctl"><kbd>RMB</kbd><span>Throw frag grenade · Skybike launches M.O.A.B.</span></div>
        <div class="bu-ctl"><kbd>SHIFT / MMB</kbd><span>Zoom / aim · Shift boosts Skybike only</span></div>
        <div class="bu-ctl"><kbd>SPACE</kbd><span>Jump / ascend Skybike or Gunship or lift off after landing / boost Raider, Goliath or Prowler</span></div>
        <div class="bu-ctl"><kbd>C</kbd><span>Crouch / slide · descend and land Skybike or Gunship</span></div>
        <div class="bu-ctl"><kbd>R</kbd><span>Reload</span></div>
        <div class="bu-ctl"><kbd>G / Q</kbd><span>Plasma / frag grenade</span></div>
        <div class="bu-ctl"><kbd>F</kbd><span>Melee strike</span></div>
        <div class="bu-ctl"><kbd>E</kbd><span>Enter / exit Raider, Skybike, Goliath or Prowler</span></div>
        <div class="bu-ctl"><kbd>X</kbd><span>Deploy bubble shield</span></div>
        <div class="bu-ctl"><kbd>1 / 2</kbd><span>Swap weapon</span></div>
        <div class="bu-ctl"><kbd>Z</kbd><span>Drop flag / skull</span></div>
        <div class="bu-ctl"><kbd>TAB</kbd><span>Scoreboard</span></div>
        <div class="bu-ctl"><kbd>ESC</kbd><span>Pause menu</span></div>
      </div>
    </div>
    <div class="bu-brief-actions">
      <button class="bu-btn primary" data-action="enter">ENTER BATTLE <span>▸</span></button>
      <button class="bu-btn ghost" data-action="leave">LEAVE</button>
      <div class="bu-brief-note">Mouse is captured in battle. Press <kbd>ESC</kbd> to release it.</div>
    </div>
  </div>
</div>

<div class="bu-overlay bu-pause">
  <div class="bu-pause-card">
    <div class="bu-brief-kicker">SIMULATION PAUSED</div>
    <div class="bu-pause-title">PAUSED</div>
    <div class="bu-pause-sub">Your controls are released. The battle continues without your input.</div>
    <div class="bu-pause-controls">
      <span><kbd>WASD</kbd> MOVE</span><span><kbd>LMB</kbd> FIRE</span><span><kbd>RMB</kbd> FRAG / SKYBIKE M.O.A.B.</span><span><kbd>SHIFT</kbd>/<kbd>MMB</kbd> ZOOM</span><span><kbd>R</kbd> RELOAD</span>
      <span><kbd>Q</kbd> FRAG</span><span><kbd>G</kbd> PLASMA</span><span><kbd>F</kbd> MELEE</span><span><kbd>E</kbd> VEHICLE</span>
      <span><kbd>X</kbd> BUBBLE</span><span><kbd>1</kbd>/<kbd>2</kbd> SWAP</span><span><kbd>Z</kbd> DROP</span><span><kbd>M</kbd> MUTE</span>
    </div>
    <div class="bu-pause-roster" data-ref="pauseRoster"></div>
    <div class="bu-pause-actions">
      <button class="bu-btn primary" data-action="resume">RESUME BATTLE <span>▸</span></button>
      <button class="bu-btn danger" data-action="leave">LEAVE MATCH</button>
    </div>
  </div>
</div>

<div class="bu-touch" data-ref="touch" role="group" aria-label="Touch controls">
  <div class="bu-touch-look" data-touch-look></div>
  <div class="bu-touch-stick" data-touch-stick><span class="bu-touch-knob"></span></div>
  <div class="bu-touch-buttons">
    <button type="button" data-touch="pause" class="bu-touch-pause">PAUSE</button>
    <button type="button" data-touch="swap">SWAP</button>
    <button type="button" data-touch="drop">DROP</button>
    <button type="button" data-touch="melee">MELEE</button>
    <button type="button" data-touch="zoom">AIM</button>
    <button type="button" data-touch="fire">FIRE</button>
    <button type="button" data-touch="jump">JUMP</button>
    <button type="button" data-touch="crouch">CROUCH</button>
    <button type="button" data-touch="reload">RELOAD</button>
    <button type="button" data-touch="interact">USE</button>
    <button type="button" data-touch="shield">SHIELD</button>
    <button type="button" data-touch="frag">FRAG</button>
    <button type="button" data-touch="moab">M.O.A.B.</button>
  </div>
</div>
`;

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function weaponKillLabel(weapon: string): string {
  if (weapon in WEAPONS) return WEAPONS[weapon as keyof typeof WEAPONS].shortName;
  switch (weapon) {
    case 'grenade': return 'GRENADE';
    case 'melee': return 'MELEE';
    case 'fall': return 'MISADVENTURE';
    case 'infection': return 'INFECTION';
    case 'vehicle': return 'VEHICLE';
    case 'missile': return 'SKYBIKE MISSILE';
    case 'moab': return 'M.O.A.B.';
    case 'shell': return '120MM CANNON';
    case 'grenade40': return '40MM GRENADE';
    case 'bubble': return 'BUBBLE';
    default: return weapon.toUpperCase();
  }
}

const MEDAL_ICONS: Record<string, string> = {
  double: '×2',
  triple: '×3',
  overkill: '×4',
  killtacular: '★',
  spree: '⚔',
  sniper: '⌖',
  stick: '✹',
  flag: '⚑',
  ball: '◉',
  infection: '☣',
  revenge: '⟲',
  carrier: '◆',
};

export class Hud {
  root: HTMLDivElement;
  labelsLayer: HTMLDivElement;
  private q = <T extends HTMLElement = HTMLElement>(ref: string): T => this.root.querySelector(`[data-ref="${ref}"]`) as T;
  private refs: Record<string, HTMLElement> = {};

  private callbacks: HudCallbacks;
  private lastSnapshot: GameSnapshot | null = null;
  private local: PlayerSnapshot | null = null;
  private mode: GameMode = 'slayer';
  private attackColor: string = HUD_TEAM_COLORS.alpha;
  private defendColor: string = HUD_TEAM_COLORS.bravo;
  private bases: Record<Team, { x: number; z: number }> = { alpha: { x: 0, z: -36 }, bravo: { x: 0, z: 36 } };
  private attackName = 'ALPHA';
  private defendName = 'BRAVO';

  // Cached non-ref nodes (queried once at construction, never per frame).
  private teamLabelAlpha: HTMLElement;
  private teamLabelBravo: HTMLElement;
  private shieldBar: HTMLElement;
  private fragItem: HTMLElement;
  private plasmaItem: HTMLElement;
  private bubbleItem: HTMLElement;
  private weaponPanel: HTMLElement;
  private hitmarkerEl: HTMLElement;
  private damageVignette: HTMLElement;
  private shieldBreakFlash: HTMLElement;
  private slotPrimaryName: HTMLElement;
  private slotSecondaryName: HTMLElement;
  private toastEl: HTMLElement | null = null;

  // Roster nodes are reused across snapshots and moved only when order changes.
  private readonly rosterRows: Record<Team, Map<string, RosterRow>> = { alpha: new Map(), bravo: new Map() };
  private readonly rosterTitles: Record<Team, HTMLDivElement | null> = { alpha: null, bravo: null };
  private readonly rosterTitleText: Record<Team, string> = { alpha: '', bravo: '' };
  private rosterEpoch = 0;

  // Change-gated DOM writes. These objects are allocated once at construction.
  private readonly topCache = {
    themeMode: null as GameMode | null,
    modeLine: '',
    scoreAlpha: '',
    scoreBravo: '',
    barAlpha: '',
    barBravo: '',
    driving: false,
    timerUrgent: false,
    objArrowAngle: Number.POSITIVE_INFINITY,
    objDist: '',
    objText: '',
    objExtra: '',
    objArrowVisible: null as boolean | null,
    reloadWidth: '',
    reloadLabel: '',
    reloadPct: -1,
    reloadTenths: -1,
    vehSpeed: -1,
    vehAlt: -1,
    vehFlight: '',
    vehLock: '',
    vehHullPct: -1,
    vehHullNum: -1,
    vehHullLow: false,
    vehBoostPct: -1,
    lowHealth: false,
    scoped: false,
    ads: false,
    deadLocal: false,
    ballCarrier: false,
    flagCarrier: false,
    crosshairGapTenths: -1,
    crosshairOpacity: '',
    vehiclePrompt: false,
    enterVehicleText: '',
    vehicleKind: '' as VehicleKind | '',
    vehBoostKeyText: '',
    turbo: false,
    respawnShown: false,
    respawnKicker: '',
    respawnSub: '',
    damageFlash: false,
    shieldFlash: false,
    announceShown: false,
    weaponLocked: false,
    weaponLowAmmo: false,
    lockedNote: '',
    weaponRole: '',
    weaponName: '',
    ammoCur: '',
    ammoMax: '',
    primaryName: '',
    secondaryName: '',
    slotActive: false,
    weaponId: '',
  };
  private readonly vitalsCache = {
    emblem: '',
    emblemColor: '',
    name: '',
    ping: '',
    shieldWidth: '',
    healthWidth: '',
    shieldNum: '',
    healthNum: '',
    shieldOver: false,
    shieldEmpty: false,
    frags: '',
    plasmas: '',
    bubble: '',
    fragEmpty: false,
    plasmaEmpty: false,
    bubbleEmpty: false,
    infected: false,
    localColor: '',
  };

  // Radar 2D context, backdrop gradient and projection scratch are reusable.
  private radarCtx: CanvasRenderingContext2D | null = null;
  private radarGradient: CanvasGradient | null = null;
  private readonly radarPoint = { x: 0, y: 0, dist: 0 };

  // Live timers / queues.
  private killfeedItems: TimedItem[] = [];
  private wreckRows: { el: HTMLDivElement; name: HTMLElement; timer: HTMLElement; id: string; kind: VehicleKind | ''; secs: number }[] = [];
  private wreckShown = false;
  private announceQueue: { text: string; subtitle?: string; tone: string; dur: number }[] = [];
  private announceBusyUntil = 0;
  private medalItems: TimedItem[] = [];
  private popupItems: TimedItem[] = [];
  private dmgItems: TimedItem[] = [];
  private hitmarkerUntil = 0;
  private damageFlashUntil = 0;
  private shieldFlashUntil = 0;
  private lockMsgUntil = 0;
  private toastUntil = 0;
  private controlsHintUntil = 0;
  private lastTimerText = '';
  private compassBearingQ = -1;
  private compassBearingLast = -1;
  private compassX = Number.NaN;
  private lastRespawnNum = -1;
  private lastCountdownText: string | null = null;
  private radarAccum = 0;
  private radarRecent: { x: number; z: number; color: string; enemy: boolean }[] = [];
  private fpsText = '';
  private scoreboardDirty = true;
  private scoreboardVisible = false;
  private resultsActive = false;
  private reducedMotion = false;
  private safetyState: HudSafetyState = { members: [], mutedIds: [] };
  private keyLabels: HudKeyLabels = { ...DEFAULT_KEY_LABELS };

  constructor(private container: HTMLElement, callbacks: HudCallbacks) {
    this.callbacks = callbacks;
    this.root = document.createElement('div');
    this.root.className = 'bu-hud linking';
    this.root.innerHTML = HUD_HTML;
    container.appendChild(this.root);
    this.labelsLayer = this.q('labels');
    const names = [
      'scoreAlpha', 'scoreBravo', 'modeLine', 'timer', 'barAlpha', 'barBravo', 'rosterAlpha', 'rosterBravo',
      'objArrow', 'objDist', 'objText', 'objExtra', 'killfeed', 'announce', 'announceMain', 'announceSub',
      'medals', 'popups', 'vehicleRespawn', 'crosshair', 'damageLayer', 'lockMsg', 'emblem', 'playerName', 'ping',
      'shieldFill', 'shieldNum', 'healthFill', 'healthNum', 'fragCount', 'plasmaCount', 'bubbleCount',
      'radar', 'lockedNote', 'weaponRole', 'weaponName', 'ammoCur', 'ammoMax', 'reloadFill', 'reloadLabel',
      'slotPrimary', 'slotSecondary', 'vehSpeed', 'vehAlt', 'vehFlight', 'vehLock', 'vehHullFill', 'vehHullNum', 'vehBoostFill', 'countdown',
      'respawn', 'respawnKicker', 'respawnCount', 'respawnSub', 'scoreboard', 'controlsHint', 'fps', 'mutedTag',
      'fatalMsg', 'briefCode', 'briefMode', 'briefTitle', 'briefDesc', 'briefObjective', 'briefRoster',
      'compassTrack', 'compassBearing', 'devBadge', 'vehiclePrompt',
      'enterVehicleText', 'vehName', 'vehClass', 'vehHintText', 'vehBoostKey',
      'pauseRoster', 'touch',
    ];
    for (const n of names) this.refs[n] = this.q(n);
    this.teamLabelAlpha = this.root.querySelector('.bu-score.alpha .bu-team-label') as HTMLElement;
    this.teamLabelBravo = this.root.querySelector('.bu-score.bravo .bu-team-label') as HTMLElement;
    this.shieldBar = this.root.querySelector('.bu-bar.shield') as HTMLElement;
    this.fragItem = this.refs.fragCount.parentElement as HTMLElement;
    this.plasmaItem = this.refs.plasmaCount.parentElement as HTMLElement;
    this.bubbleItem = this.refs.bubbleCount.parentElement as HTMLElement;
    this.weaponPanel = this.root.querySelector('.bu-weapon-panel') as HTMLElement;
    this.weaponPanel.style.setProperty('--weapon-color', HUD_WEAPON_ACCENT);
    this.hitmarkerEl = this.root.querySelector('.bu-hitmarker') as HTMLElement;
    this.damageVignette = this.root.querySelector('.bu-fx-vignette.damage') as HTMLElement;
    this.shieldBreakFlash = this.root.querySelector('.bu-shieldbreak-flash') as HTMLElement;
    this.slotPrimaryName = this.refs.slotPrimary.querySelector('b') as HTMLElement;
    this.slotSecondaryName = this.refs.slotSecondary.querySelector('b') as HTMLElement;
    this.buildCompass();

    this.root.querySelectorAll<HTMLButtonElement>('button[data-action]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const action = btn.dataset.action;
        if (action === 'enter') this.callbacks.onEnterBattle();
        else if (action === 'resume') this.callbacks.onResume();
        else if (action === 'leave') this.callbacks.onLeave();
      });
    });
    try {
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      this.reducedMotion = false;
    }
  }

  /** Builds the fixed three-turn compass tape once; updateLive only moves the tape. */
  private buildCompass(): void {
    const track = this.refs.compassTrack;
    const frag = document.createDocumentFragment();
    for (let heading = -360; heading <= 1080; heading += 15) {
      const tick = document.createElement('span');
      tick.className = 'bu-compass-tick';
      const norm = ((heading % 360) + 360) % 360;
      if (norm % 45 === 0) {
        tick.classList.add('cardinal');
        tick.textContent = COMPASS_CARDINALS[norm / 45];
      } else {
        tick.textContent = norm < 100 ? `0${norm}` : String(norm);
      }
      tick.style.left = `${(heading + 360) * COMPASS_PX_PER_DEG}px`;
      frag.appendChild(tick);
    }
    track.appendChild(frag);
  }

  // -------------------------------------------------------------------------
  // Overlay state
  // -------------------------------------------------------------------------

  setLinking(visible: boolean): void {
    this.root.classList.toggle('linking', visible);
  }

  setBases(bases: Record<Team, { x: number; z: number }>): void {
    this.bases = { alpha: { ...bases.alpha }, bravo: { ...bases.bravo } };
  }

  setFatal(message: string): void {
    this.root.classList.remove('linking', 'briefing-open', 'paused', 'locked');
    this.root.classList.add('fatal');
    this.refs.fatalMsg.textContent = message;
  }

  setBriefing(visible: boolean, snapshot?: GameSnapshot): void {
    this.root.classList.toggle('briefing-open', visible);
    if (snapshot) this.fillBriefing(snapshot);
  }

  private fillBriefing(s: GameSnapshot): void {
    const map: MapDef | undefined = undefined;
    void map;
    const def = MODES[s.mode];
    const teamA = s.mode === 'infection' ? 'SURVIVORS' : 'ALPHA';
    const teamB = s.mode === 'infection' ? 'INFECTED' : 'BRAVO';
    this.refs.briefCode.textContent = `${s.mapName.toUpperCase().replace(/[^A-Z0-9]+/g, '-').slice(0, 16)} // ${s.settings.botDifficulty.toUpperCase()}`;
    this.refs.briefMode.textContent = def.name.toUpperCase();
    this.refs.briefTitle.textContent = s.mapName.toUpperCase();
    this.refs.briefDesc.textContent = def.description;
    const obj = s.mode === 'slayer'
      ? `FIRST TO ${s.targetScore} KILLS · ${Math.round(s.settings.timeLimit / 60)} MIN LIMIT`
      : s.mode === 'ctf'
        ? `CAPTURE ${s.targetScore} FLAGS · ${Math.round(s.settings.timeLimit / 60)} MIN LIMIT`
        : s.mode === 'infection'
          ? `SURVIVE ${Math.round(s.settings.timeLimit / 60)} MIN · DON'T GET INFECTED`
          : `RACK UP ${s.targetScore} POINTS · ${Math.round(s.settings.timeLimit / 60)} MIN LIMIT`;
    this.refs.briefObjective.textContent = obj;
    const alpha = s.players.filter((p) => p.team === 'alpha').length;
    const bravo = s.players.filter((p) => p.team === 'bravo').length;
    this.refs.briefRoster.textContent = `${teamA} ${alpha}  ·  ${teamB} ${bravo}  ·  ${s.settings.mapId === 'forge_custom' ? 'COMMUNITY FORGE MAP' : 'RANKED-SIZE ARENA'}`;
  }

  setPaused(visible: boolean): void {
    this.root.classList.toggle('paused', visible);
    if (visible) this.renderPauseRoster();
  }

  /** Updates HUD control text and gear labels when saved keybinds are active. */
  setKeybinds(labels: Partial<HudKeyLabels>): void {
    this.keyLabels = { ...DEFAULT_KEY_LABELS, ...labels };
    const pause = this.root.querySelector('.bu-pause-controls');
    if (pause) pause.innerHTML = pauseControlsHtml(this.keyLabels);
    if (this.refs.controlsHint) this.refs.controlsHint.innerHTML = controlsHintHtml(this.keyLabels);
    const setGearKey = (countEl: HTMLElement | undefined, key: keyof HudKeyLabels): void => {
      const kbd = countEl?.parentElement?.querySelector('kbd');
      if (kbd) kbd.textContent = this.keyLabels[key];
    };
    setGearKey(this.refs.plasmaCount, 'plasma');
    setGearKey(this.refs.bubbleCount, 'shield');
    const vKind = this.topCache.vehicleKind;
    if (vKind) this.refs.vehHintText.innerHTML = vehicleHintHtml(vKind, this.keyLabels);
    this.topCache.vehBoostKeyText = '';
  }

  /** Visibility gate for the touch control layer (coarse pointer devices only). */
  setTouchControls(visible: boolean): void {
    this.root.classList.toggle('touch-on', visible);
  }

  getTouchRoot(): HTMLElement | null {
    return this.refs.touch ?? null;
  }

  /** Stores the human roster shown in the pause menu for mute, report and host kick. */
  setSafetyState(state: HudSafetyState): void {
    this.safetyState = {
      selfId: state.selfId,
      hostId: state.hostId,
      members: state.members ?? [],
      mutedIds: state.mutedIds ?? [],
    };
    // The roster is only visible while paused. Avoid rebuilding hidden DOM on
    // every room or mute update; setPaused(true) renders the latest state.
    if (this.root.classList.contains('paused')) this.renderPauseRoster();
  }

  private renderPauseRoster(): void {
    const host = this.refs.pauseRoster;
    if (!host) return;
    host.replaceChildren();
    const selfId = this.safetyState.selfId;
    const isHost = Boolean(selfId && this.safetyState.hostId && selfId === this.safetyState.hostId);
    const others = this.safetyState.members.filter((m) => !m.isBot && m.id !== selfId);
    if (others.length === 0) return;
    const title = document.createElement('div');
    title.className = 'bu-pause-roster-title';
    title.textContent = 'SQUAD CONTROLS';
    host.appendChild(title);
    for (const member of others) {
      const row = document.createElement('div');
      row.className = 'bu-pause-member';
      const name = document.createElement('span');
      name.className = 'bu-pause-member-name';
      name.textContent = member.name;
      row.appendChild(name);
      const addButton = (label: string, cls: string, action: () => void): void => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `bu-pause-member-btn ${cls}`.trim();
        btn.textContent = label;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          action();
        });
        row.appendChild(btn);
      };
      const muted = this.safetyState.mutedIds.includes(member.id);
      addButton(muted ? 'UNMUTE' : 'MUTE', muted ? 'is-on' : '', () => this.callbacks.onToggleMute?.(member.id));
      addButton('REPORT', '', () => this.callbacks.onReportPlayer?.(member.id));
      if (isHost) addButton('KICK', 'danger', () => this.callbacks.onKickPlayer?.(member.id));
      host.appendChild(row);
    }
  }

  setLocked(locked: boolean): void {
    this.root.classList.toggle('locked', locked);
  }

  setResults(active: boolean): void {
    this.resultsActive = active;
    this.root.classList.toggle('results', active);
    if (active) {
      this.root.classList.remove('locked', 'paused', 'briefing-open');
    }
  }

  setMuted(muted: boolean): void {
    this.root.classList.toggle('muted', muted);
  }

  setFpsVisible(visible: boolean): void {
    this.refs.fps.style.display = visible ? 'block' : 'none';
  }

  showLockMessage(message: string): void {
    this.refs.lockMsg.textContent = message;
    this.refs.lockMsg.classList.add('show');
    this.lockMsgUntil = performance.now() + 2800;
    let toast = this.toastEl;
    if (!toast) {
      toast = document.createElement('div');
      toast.className = 'bu-toast';
      this.root.appendChild(toast);
      this.toastEl = toast;
    }
    toast.textContent = message;
    toast.classList.add('show');
    this.toastUntil = performance.now() + 3000;
  }

  showControlsHint(): void {
    this.controlsHintUntil = performance.now() + 9000;
    this.refs.controlsHint.classList.add('show');
  }

  setCountdown(text: string | null, final = false): void {
    const el = this.refs.countdown;
    if (text === this.lastCountdownText) return;
    this.lastCountdownText = text;
    if (!text) {
      el.classList.remove('show', 'final');
      el.textContent = '';
      return;
    }
    el.textContent = text;
    el.classList.toggle('final', final);
    el.classList.remove('show');
    // Force reflow so the pop animation replays.
    void el.offsetWidth;
    el.classList.add('show');
  }

  setScoreboardVisible(visible: boolean): void {
    this.scoreboardVisible = visible;
    this.refs.scoreboard.classList.toggle('show', visible);
    if (visible && this.scoreboardDirty) this.rebuildScoreboard();
  }

  // -------------------------------------------------------------------------
  // Snapshot-driven updates
  // -------------------------------------------------------------------------

  setSnapshot(snapshot: GameSnapshot, serverNow: number): void {
    this.lastSnapshot = snapshot;
    const local = snapshot.players.find((p) => p.id === snapshot.youId) ?? null;
    this.local = local;
    this.mode = snapshot.mode;

    if (snapshot.mode === 'infection') {
      this.attackColor = HUD_INFECTION_COLORS.alpha;
      this.defendColor = HUD_INFECTION_COLORS.bravo;
      this.attackName = 'SURVIVORS';
      this.defendName = 'INFECTED';
    } else {
      this.attackColor = HUD_TEAM_COLORS.alpha;
      this.defendColor = HUD_TEAM_COLORS.bravo;
      this.attackName = 'ALPHA';
      this.defendName = 'BRAVO';
    }
    if (this.topCache.themeMode !== snapshot.mode) {
      this.topCache.themeMode = snapshot.mode;
      this.root.style.setProperty('--alpha-color', this.attackColor);
      this.root.style.setProperty('--bravo-color', this.defendColor);
      this.root.dataset.mode = snapshot.mode;
      this.teamLabelAlpha.textContent = this.attackName;
      this.teamLabelBravo.textContent = this.defendName;
    }

    // Top score bar.
    const def = MODES[snapshot.mode];
    const modeLine = snapshot.mode === 'slayer'
      ? `${def.name.toUpperCase()} · FIRST TO ${snapshot.targetScore}`
      : snapshot.mode === 'infection'
        ? `INFECTION · ${snapshot.targetScore > 0 ? 'ELIMINATE ALL SURVIVORS' : 'SURVIVE'}`
        : `${def.name.toUpperCase()} · FIRST TO ${snapshot.targetScore} ${def.goalLabel}`;
    if (modeLine !== this.topCache.modeLine) {
      this.topCache.modeLine = modeLine;
      this.refs.modeLine.textContent = modeLine;
    }
    const scoreAlpha = String(Math.floor(snapshot.score.alpha));
    if (scoreAlpha !== this.topCache.scoreAlpha) {
      this.topCache.scoreAlpha = scoreAlpha;
      this.refs.scoreAlpha.textContent = scoreAlpha;
    }
    const scoreBravo = String(Math.floor(snapshot.score.bravo));
    if (scoreBravo !== this.topCache.scoreBravo) {
      this.topCache.scoreBravo = scoreBravo;
      this.refs.scoreBravo.textContent = scoreBravo;
    }
    const target = Math.max(1, snapshot.targetScore);
    const barAlpha = `${Math.max(0, Math.min(1, snapshot.score.alpha / target)) * 100}%`;
    if (barAlpha !== this.topCache.barAlpha) {
      this.topCache.barAlpha = barAlpha;
      this.refs.barAlpha.style.width = barAlpha;
    }
    const barBravo = `${Math.max(0, Math.min(1, snapshot.score.bravo / target)) * 100}%`;
    if (barBravo !== this.topCache.barBravo) {
      this.topCache.barBravo = barBravo;
      this.refs.barBravo.style.width = barBravo;
    }

    this.rebuildRosters(snapshot);
    this.updateObjectives(snapshot, local);
    this.updateVitals(local);
    this.updateWeaponPanel(snapshot, local, serverNow);
    this.updateRespawn(snapshot, local, serverNow);
    const driving = Boolean(local?.vehicleId);
    if (driving !== this.topCache.driving) {
      this.topCache.driving = driving;
      this.root.classList.toggle('driving', driving);
    }
    this.scoreboardDirty = true;
    if (this.scoreboardVisible) this.rebuildScoreboard();
  }

  private rebuildRosters(snapshot: GameSnapshot): void {
    this.rosterEpoch++;
    const epoch = this.rosterEpoch;
    this.updateRoster('alpha', snapshot, epoch);
    this.updateRoster('bravo', snapshot, epoch);
  }

  private updateRoster(team: Team, snapshot: GameSnapshot, epoch: number): void {
    const container = team === 'alpha' ? this.refs.rosterAlpha : this.refs.rosterBravo;
    const players = snapshot.players
      .filter((p) => p.team === team)
      .sort((a, b) => b.score - a.score || b.kills - a.kills);
    let title = this.rosterTitles[team];
    if (!title) {
      title = document.createElement('div');
      title.className = 'bu-roster-title';
      container.appendChild(title);
      this.rosterTitles[team] = title;
    }
    const titleText = `${team === 'alpha' ? this.attackName : this.defendName} · ${players.length}`;
    if (this.rosterTitleText[team] !== titleText) {
      this.rosterTitleText[team] = titleText;
      title.textContent = titleText;
    }
    const rows = this.rosterRows[team];
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      let row = rows.get(p.id);
      if (!row) {
        const root = document.createElement('div');
        root.className = 'bu-roster-row';
        const emblem = document.createElement('span');
        emblem.className = 'bu-rr-emblem';
        const name = document.createElement('span');
        name.className = 'bu-rr-name';
        const kd = document.createElement('span');
        kd.className = 'bu-rr-kd';
        root.append(emblem, name, kd);
        row = {
          root, emblem, name, kd, ballTag: null, flagTag: null, epoch: 0,
          emblemText: '', emblemColor: '', nameText: '', kdText: '', dead: false, local: false,
        };
        rows.set(p.id, row);
      }
      row.epoch = epoch;
      const emblemMarkup = emblemSvg(p.emblem || '▲', 'bu-emblem-svg');
      if (row.emblemText !== emblemMarkup) {
        row.emblemText = emblemMarkup;
        row.emblem.innerHTML = emblemMarkup;
      }
      if (row.emblemColor !== p.color) {
        row.emblemColor = p.color;
        row.emblem.style.color = p.color;
      }
      const nameText = p.name + (p.isBot ? '' : ' ●');
      if (row.nameText !== nameText) {
        row.nameText = nameText;
        row.name.textContent = nameText;
      }
      const kdText = p.alive ? `${p.kills}` : '×';
      if (row.kdText !== kdText) {
        row.kdText = kdText;
        row.kd.textContent = kdText;
      }
      const dead = !p.alive;
      if (row.dead !== dead) {
        row.dead = dead;
        row.root.classList.toggle('dead', dead);
      }
      const local = p.id === snapshot.youId;
      if (row.local !== local) {
        row.local = local;
        row.root.classList.toggle('local', local);
      }
      if (p.hasBall) {
        if (!row.ballTag) {
          const tag = document.createElement('span');
          tag.className = 'bu-rr-tag';
          tag.textContent = '◉';
          row.root.insertBefore(tag, row.flagTag);
          row.ballTag = tag;
        }
      } else if (row.ballTag) {
        row.ballTag.remove();
        row.ballTag = null;
      }
      if (p.hasFlag) {
        if (!row.flagTag) {
          const tag = document.createElement('span');
          tag.className = 'bu-rr-tag flag';
          tag.textContent = '⚑';
          row.root.appendChild(tag);
          row.flagTag = tag;
        }
      } else if (row.flagTag) {
        row.flagTag.remove();
        row.flagTag = null;
      }
      const wantedAt = i + 1;
      if (container.children[wantedAt] !== row.root) {
        container.insertBefore(row.root, container.children[wantedAt] ?? null);
      }
    }
    for (const [id, row] of rows) {
      if (row.epoch !== epoch) {
        row.root.remove();
        rows.delete(id);
      }
    }
  }

  private updateObjectives(snapshot: GameSnapshot, local: PlayerSnapshot | null): void {
    const playersById = snapshot.mode === 'ctf' || snapshot.mode === 'oddball'
      ? new Map(snapshot.players.map((p) => [p.id, p]))
      : null;
    let text = '';
    let extra = '';
    let arrowTarget: { x: number; z: number } | null = null;
    switch (snapshot.mode) {
      case 'slayer':
        text = `FIRST TEAM TO ${snapshot.targetScore} KILLS`;
        extra = local ? `YOUR ELIMINATIONS ${local.kills} · STREAK ${local.streak}` : '';
        break;
      case 'ctf': {
        if (snapshot.flags) {
          const fa = snapshot.flags.alpha;
          const fb = snapshot.flags.bravo;
          const desc = (t: Team) => {
            const f = snapshot.flags![t];
            if (f.state === 'home') return 'AT BASE';
            if (f.state === 'dropped') return 'DROPPED';
            return `${playersById?.get(f.carrier ?? '')?.name.toUpperCase() ?? 'ENEMY'} HAS IT`;
          };
          if (local?.hasFlag) {
            const ownHome = snapshot.flags[local.team].state === 'home';
            text = ownHome ? 'RETURN THE FLAG TO YOUR BASE' : 'RECOVER YOUR FLAG FIRST';
            extra = `${this.attackName} FLAG: ${desc('alpha')}  ·  ${this.defendName} FLAG: ${desc('bravo')}`;
            arrowTarget = this.bases[local.team];
          } else {
            const enemyFlag = snapshot.flags[local?.team === 'alpha' ? 'bravo' : 'alpha'];
            text = local?.team === 'alpha' ? `CAPTURE ${this.defendName}'S FLAG` : `CAPTURE ${this.attackName}'S FLAG`;
            if (enemyFlag.state === 'home' || enemyFlag.state === 'dropped') arrowTarget = { x: enemyFlag.x, z: enemyFlag.z };
            else arrowTarget = this.bases[local?.team === 'alpha' ? 'bravo' : 'alpha'];
            extra = `${this.attackName} FLAG: ${desc('alpha')}  ·  ${this.defendName} FLAG: ${desc('bravo')}`;
          }
          void fa;
          void fb;
        }
        break;
      }
      case 'oddball': {
        if (snapshot.ball) {
          const carrier = snapshot.ball.carrier ? playersById?.get(snapshot.ball.carrier) ?? null : null;
          if (local?.hasBall) {
            text = 'HOLD THE SKULL — WEAPONS LOCKED';
          } else if (carrier) {
            text = `${carrier.name.toUpperCase()} HOLDS THE SKULL`;
            arrowTarget = { x: carrier.x, z: carrier.z };
          } else {
            text = 'GRAB THE SKULL';
            arrowTarget = { x: snapshot.ball.x, z: snapshot.ball.z };
          }
          extra = `FIRST TO ${snapshot.targetScore} SECONDS · CARRIER EARNS POINTS`;
        }
        break;
      }
      case 'koth': {
        if (snapshot.hill) {
          const ctrl = snapshot.hill.controllingTeam;
          text = ctrl === 'alpha' ? `${this.attackName} CONTROLS THE HILL` : ctrl === 'bravo' ? `${this.defendName} CONTROLS THE HILL` : 'CONTEST OR CAPTURE THE HILL';
          arrowTarget = { x: snapshot.hill.x, z: snapshot.hill.z };
          const dist = local ? Math.hypot(local.x - snapshot.hill.x, local.z - snapshot.hill.z) : 0;
          extra = dist <= snapshot.hill.radius ? 'YOU ARE IN THE HILL' : `HILL ${Math.round(dist)}M AWAY · FIRST TO ${snapshot.targetScore} SECONDS`;
        }
        break;
      }
      case 'infection': {
        let aliveSurvivors = 0;
        for (const p of snapshot.players) if (p.team === 'alpha' && p.alive) aliveSurvivors++;
        if (local?.team === 'bravo' || local?.infected) {
          text = 'HUNT THE SURVIVORS';
          extra = `${aliveSurvivors} SURVIVOR${aliveSurvivors === 1 ? '' : 'S'} REMAIN${aliveSurvivors ? '' : 'S'} · ELIMINATE THEM ALL`;
        } else {
          text = 'SURVIVE UNTIL TIME EXPIRES';
          extra = `${aliveSurvivors} SURVIVOR${aliveSurvivors === 1 ? '' : 'S'} REMAIN · STAY TOGETHER`;
        }
        break;
      }
    }
    if (this.topCache.objText !== text) {
      this.topCache.objText = text;
      this.refs.objText.textContent = text;
    }
    if (this.topCache.objExtra !== extra) {
      this.topCache.objExtra = extra;
      this.refs.objExtra.textContent = extra;
    }
    this.objArrowTarget = arrowTarget;
    if (!arrowTarget) {
      if (this.topCache.objArrowVisible !== false) {
        this.topCache.objArrowVisible = false;
        this.refs.objArrow.style.display = 'none';
      }
      if (this.topCache.objDist !== '') {
        this.topCache.objDist = '';
        this.refs.objDist.textContent = '';
      }
    } else if (this.topCache.objArrowVisible !== true) {
      this.topCache.objArrowVisible = true;
      this.refs.objArrow.style.display = 'inline-block';
    }
  }

  private objArrowTarget: { x: number; z: number } | null = null;

  private updateVitals(local: PlayerSnapshot | null): void {
    if (!local) {
      this.refs.devBadge.classList.remove('show');
      return;
    }
    this.refs.devBadge.classList.toggle('show', Boolean(local.developerMode));
    const c = this.vitalsCache;
    const emblemMarkup = emblemSvg(local.emblem || '▲', 'bu-emblem-svg');
    if (c.emblem !== emblemMarkup) {
      c.emblem = emblemMarkup;
      this.refs.emblem.innerHTML = emblemMarkup;
    }
    if (c.emblemColor !== local.color) {
      c.emblemColor = local.color;
      this.refs.emblem.style.color = local.color;
    }
    const playerName = local.name.toUpperCase();
    if (c.name !== playerName) {
      c.name = playerName;
      this.refs.playerName.textContent = playerName;
    }
    const ping = local.ping > 0 ? `${Math.round(local.ping)}ms` : '';
    if (c.ping !== ping) {
      c.ping = ping;
      this.refs.ping.textContent = ping;
    }
    const maxS = Math.max(1, local.maxShield);
    const sPct = local.infected && local.maxShield <= 0 ? 0 : Math.max(0, Math.min(1, local.shield / maxS));
    const hPct = Math.max(0, Math.min(1, local.health / 70));
    const shieldWidth = `${sPct * 100}%`;
    if (c.shieldWidth !== shieldWidth) {
      c.shieldWidth = shieldWidth;
      this.refs.shieldFill.style.width = shieldWidth;
    }
    const healthWidth = `${hPct * 100}%`;
    if (c.healthWidth !== healthWidth) {
      c.healthWidth = healthWidth;
      this.refs.healthFill.style.width = healthWidth;
    }
    const shieldNum = String(Math.max(0, Math.ceil(local.shield)));
    if (c.shieldNum !== shieldNum) {
      c.shieldNum = shieldNum;
      this.refs.shieldNum.textContent = shieldNum;
    }
    const healthNum = String(Math.max(0, Math.ceil(local.health)));
    if (c.healthNum !== healthNum) {
      c.healthNum = healthNum;
      this.refs.healthNum.textContent = healthNum;
    }
    const shieldOver = local.maxShield > 70;
    if (c.shieldOver !== shieldOver) {
      c.shieldOver = shieldOver;
      this.shieldBar.classList.toggle('over', shieldOver);
    }
    const shieldEmpty = local.shield <= 0 && !(local.infected && local.maxShield <= 0);
    if (c.shieldEmpty !== shieldEmpty) {
      c.shieldEmpty = shieldEmpty;
      this.shieldBar.classList.toggle('empty', shieldEmpty);
    }
    const frags = String(local.frags);
    if (c.frags !== frags) {
      c.frags = frags;
      this.refs.fragCount.textContent = frags;
    }
    const plasmas = String(local.plasmas);
    if (c.plasmas !== plasmas) {
      c.plasmas = plasmas;
      this.refs.plasmaCount.textContent = plasmas;
    }
    const bubble = local.equipment ? '1' : '0';
    if (c.bubble !== bubble) {
      c.bubble = bubble;
      this.refs.bubbleCount.textContent = bubble;
    }
    const fragEmpty = local.frags <= 0;
    if (c.fragEmpty !== fragEmpty) {
      c.fragEmpty = fragEmpty;
      this.fragItem.classList.toggle('empty', fragEmpty);
    }
    const plasmaEmpty = local.plasmas <= 0;
    if (c.plasmaEmpty !== plasmaEmpty) {
      c.plasmaEmpty = plasmaEmpty;
      this.plasmaItem.classList.toggle('empty', plasmaEmpty);
    }
    const bubbleEmpty = !local.equipment;
    if (c.bubbleEmpty !== bubbleEmpty) {
      c.bubbleEmpty = bubbleEmpty;
      this.bubbleItem.classList.toggle('empty', bubbleEmpty);
    }
    if (c.infected !== local.infected) {
      c.infected = local.infected;
      this.root.classList.toggle('infected-local', local.infected);
    }
    if (c.localColor !== local.color) {
      c.localColor = local.color;
      this.root.style.setProperty('--local-color', local.color);
    }
  }

  private updateWeaponPanel(snapshot: GameSnapshot, local: PlayerSnapshot | null, serverNow: number): void {
    if (!local) return;
    const c = this.topCache;
    const panel = this.weaponPanel;
    const locked = Boolean(local.hasBall || local.hasFlag);
    if (c.weaponLocked !== locked) {
      c.weaponLocked = locked;
      panel.classList.toggle('locked', locked);
    }
    const lockedNote = local.hasBall ? 'ODDBALL CARRIER — WEAPONS LOCKED' : 'FLAG CARRIER — WEAPONS LOCKED';
    if (c.lockedNote !== lockedNote) {
      c.lockedNote = lockedNote;
      this.refs.lockedNote.textContent = lockedNote;
    }
    const w = WEAPONS[local.weapon];
    if (c.weaponId !== local.weapon) {
      c.weaponId = local.weapon;
      // A weapon swap restarts the reload view even if no non-reloading snapshot arrived.
      c.reloadPct = -1;
      c.reloadTenths = -1;
    }
    const role = w.role.toUpperCase();
    if (c.weaponRole !== role) {
      c.weaponRole = role;
      this.refs.weaponRole.textContent = role;
    }
    const weaponName = w.name.toUpperCase();
    if (c.weaponName !== weaponName) {
      c.weaponName = weaponName;
      this.refs.weaponName.textContent = weaponName;
    }
    const ammoCur = w.id === 'voidblade' ? '∞' : String(local.ammo);
    if (c.ammoCur !== ammoCur) {
      c.ammoCur = ammoCur;
      this.refs.ammoCur.textContent = ammoCur;
    }
    const ammoMax = w.id === 'voidblade' ? 'MELEE' : `/ ${w.magazine}`;
    if (c.ammoMax !== ammoMax) {
      c.ammoMax = ammoMax;
      this.refs.ammoMax.textContent = ammoMax;
    }
    const lowAmmo = w.id !== 'voidblade' && local.ammo <= Math.max(1, Math.floor(w.magazine * 0.2));
    if (c.weaponLowAmmo !== lowAmmo) {
      c.weaponLowAmmo = lowAmmo;
      panel.classList.toggle('low-ammo', lowAmmo);
    }
    if (!c.slotActive) {
      c.slotActive = true;
      this.refs.slotPrimary.classList.add('active');
      this.refs.slotSecondary.classList.remove('active');
    }
    const primaryName = w.shortName;
    if (c.primaryName !== primaryName) {
      c.primaryName = primaryName;
      this.slotPrimaryName.textContent = primaryName;
    }
    const secondaryName = WEAPONS[local.secondary].shortName;
    if (c.secondaryName !== secondaryName) {
      c.secondaryName = secondaryName;
      this.slotSecondaryName.textContent = secondaryName;
    }
    // Reload progress updated live, but reset label here.
    if (!local.reloading) {
      if (c.reloadWidth !== '0%') {
        c.reloadWidth = '0%';
        this.refs.reloadFill.style.width = '0%';
      }
      if (c.reloadLabel !== '') {
        c.reloadLabel = '';
        this.refs.reloadLabel.textContent = '';
      }
      c.reloadPct = -1;
      c.reloadTenths = -1;
    }
    void snapshot;
    void serverNow;
  }

  private updateRespawn(snapshot: GameSnapshot, local: PlayerSnapshot | null, serverNow: number): void {
    const c = this.topCache;
    const show = Boolean(local && !local.alive && snapshot.phase === 'playing' && !this.resultsActive);
    if (c.respawnShown !== show) {
      c.respawnShown = show;
      this.refs.respawn.classList.toggle('show', show);
    }
    if (!show) {
      this.lastRespawnNum = -1;
      return;
    }
    if (!local) return;
    let kicker: string;
    let sub: string;
    if (snapshot.mode === 'infection' && local.team === 'alpha') {
      kicker = 'INFECTED';
      sub = 'CONVERSION INBOUND · YOU WILL JOIN THE HORDE';
    } else if (snapshot.mode === 'infection' && local.infected) {
      kicker = 'REDEPLOYING';
      sub = 'INFECTED LOADOUT · TACTICAL KNIFE · UNSTOPPABLE';
    } else {
      kicker = 'REDEPLOYING';
      const w1 = WEAPONS[local.weapon];
      sub = `${w1.shortName} LOADOUT · BUBBLE SHIELD READY · AUTO-DEPLOY`;
    }
    if (c.respawnKicker !== kicker) {
      c.respawnKicker = kicker;
      this.refs.respawnKicker.textContent = kicker;
    }
    if (c.respawnSub !== sub) {
      c.respawnSub = sub;
      this.refs.respawnSub.textContent = sub;
    }
    const num = Math.max(0, Math.ceil(((local.respawnAt ?? serverNow + 1000) - serverNow) / 1000));
    if (num !== this.lastRespawnNum) {
      this.lastRespawnNum = num;
      this.refs.respawnCount.textContent = String(num);
    }
  }

  private rebuildScoreboard(): void {
    this.scoreboardDirty = false;
    const snap = this.lastSnapshot;
    if (!snap) return;
    const sb = this.refs.scoreboard;
    sb.replaceChildren();
    const inner = document.createElement('div');
    inner.className = 'bu-sb-inner';
    const title = document.createElement('div');
    title.className = 'bu-sb-title';
    title.textContent = `${MODES[snap.mode].name.toUpperCase()} · ${snap.mapName.toUpperCase()}`;
    const sub = document.createElement('div');
    sub.className = 'bu-sb-sub';
    sub.textContent = `${this.attackName} ${Math.floor(snap.score.alpha)} — ${Math.floor(snap.score.bravo)} ${this.defendName}`;
    inner.append(title, sub);
    for (const team of ['alpha', 'bravo'] as Team[]) {
      const players = snap.players.filter((p) => p.team === team).sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
      const head = document.createElement('div');
      head.className = `bu-sb-team ${team}`;
      head.textContent = team === 'alpha' ? this.attackName : this.defendName;
      inner.appendChild(head);
      const cols = document.createElement('div');
      cols.className = 'bu-sb-row bu-sb-head';
      cols.innerHTML = '<span class="c-name">OPERATIVE</span><span>K</span><span>D</span><span>A</span><span>SCORE</span>';
      inner.appendChild(cols);
      for (const p of players) {
        const row = document.createElement('div');
        row.className = 'bu-sb-row';
        if (p.id === snap.youId) row.classList.add('local');
        if (!p.alive) row.classList.add('dead');
        const name = document.createElement('span');
        name.className = 'c-name';
        const em = document.createElement('b');
        em.textContent = p.emblem || '▲';
        em.style.color = p.color;
        name.append(em, document.createTextNode(` ${p.name}${p.id === snap.youId ? ' (YOU)' : ''}${p.isBot ? '' : ' ●'}`));
        if (p.hasBall) name.append(document.createTextNode(' ◉'));
        if (p.hasFlag) name.append(document.createTextNode(' ⚑'));
        const c = (v: string | number) => {
          const s = document.createElement('span');
          s.textContent = String(v);
          return s;
        };
        row.append(name, c(p.kills), c(p.deaths), c(p.assists), c(p.score));
        inner.appendChild(row);
      }
    }
    const foot = document.createElement('div');
    foot.className = 'bu-sb-foot';
    foot.textContent = `${snap.players.filter((p) => !p.isBot).length} HUMAN · ${snap.players.filter((p) => p.isBot).length} BOT · RELEASE TAB TO CLOSE`;
    inner.appendChild(foot);
    sb.appendChild(inner);
  }

  // -------------------------------------------------------------------------
  // Events / transient feedback
  // -------------------------------------------------------------------------

  addKillFeed(ev: KillEvent, players: PlayerSnapshot[], youId: string): void {
    const kf = this.refs.killfeed;
    const row = document.createElement('div');
    row.className = 'bu-kf-row';
    const youKill = ev.killerId === youId || ev.victimId === youId;
    if (youKill) row.classList.add('you');
    if (ev.teamKill) row.classList.add('betrayal');
    const killer = document.createElement('span');
    killer.className = `bu-kf-name ${ev.killerTeam ?? 'neutral'}`;
    killer.textContent = ev.killerId ? ev.killerName : '—';
    const mid = document.createElement('span');
    mid.className = 'bu-kf-weapon';
    mid.textContent = weaponKillLabel(ev.weapon);
    const victim = document.createElement('span');
    victim.className = `bu-kf-name ${ev.victimTeam}`;
    victim.textContent = ev.victimName;
    row.append(killer, mid);
    if (ev.headshot) {
      const hs = document.createElement('span');
      hs.className = 'bu-kf-headshot';
      hs.textContent = '⌖';
      row.append(hs);
    }
    row.append(victim);
    if (ev.infected) {
      const tag = document.createElement('span');
      tag.className = 'bu-kf-tag';
      tag.textContent = 'INFECTED';
      row.append(tag);
    }
    kf.appendChild(row);
    this.killfeedItems.push({ el: row, until: performance.now() + 5600 });
    const v = players.find((p) => p.id === ev.victimId);
    void v;
    while (this.killfeedItems.length > 5) {
      const old = this.killfeedItems.shift()!;
      old.el.remove();
    }
  }

  announce(text: string, subtitle?: string, tone: 'info' | 'good' | 'warn' | 'bad' = 'info', dur = 2400): void {
    this.announceQueue.push({ text, subtitle, tone, dur });
  }

  /** Feed line for a destroyed or rebuilt vehicle, shared by every vehicle kind. */
  addVehicleFeed(kind: VehicleKind, action: 'destroyed' | 'respawned'): void {
    const kf = this.refs.killfeed;
    const norm = normalizeVehicleKind(kind);
    const row = document.createElement('div');
    row.className = `bu-kf-row bu-kf-vehicle is-${action}`;
    row.dataset.vehicleKind = norm;
    row.dataset.vehicleAction = action;
    const name = document.createElement('span');
    name.className = 'bu-kf-vname';
    name.textContent = VEHICLE_SPECS[norm].name.toUpperCase();
    const tag = document.createElement('span');
    tag.className = 'bu-kf-weapon';
    tag.textContent = action === 'destroyed' ? 'DESTROYED' : 'RESPAWNED';
    row.append(name, ' ', tag);
    if (action === 'destroyed') {
      const eta = document.createElement('span');
      eta.className = 'bu-kf-veta';
      eta.textContent = `RESPAWN IN ${Math.round(VEHICLE_RESPAWN_MS / 1000)}s`;
      row.append(' ', eta);
    }
    kf.appendChild(row);
    this.killfeedItems.push({ el: row, until: performance.now() + 5600 });
    while (this.killfeedItems.length > 5) {
      const old = this.killfeedItems.shift()!;
      old.el.remove();
    }
  }

  medal(label: string, medalId?: string): void {
    const el = document.createElement('div');
    el.className = 'bu-medal';
    const icon = document.createElement('span');
    icon.className = 'bu-medal-icon';
    icon.textContent = MEDAL_ICONS[medalId ?? ''] ?? '✦';
    const txt = document.createElement('span');
    txt.className = 'bu-medal-label';
    txt.textContent = label.toUpperCase();
    el.append(icon, txt);
    this.refs.medals.appendChild(el);
    this.medalItems.push({ el, until: performance.now() + 2100 });
    while (this.medalItems.length > 3) {
      this.medalItems.shift()!.el.remove();
    }
  }

  popup(text: string, kind: 'kill' | 'info' | 'objective' = 'kill'): void {
    const el = document.createElement('div');
    el.className = `bu-popup ${kind}`;
    el.textContent = text;
    this.refs.popups.appendChild(el);
    this.popupItems.push({ el, until: performance.now() + 2000 });
    while (this.popupItems.length > 4) this.popupItems.shift()!.el.remove();
  }

  hitmarker(kind: 'hit' | 'shield' | 'head' | 'kill'): void {
    this.hitmarkerEl.className = `bu-hitmarker show ${kind}`;
    this.hitmarkerUntil = performance.now() + (kind === 'kill' ? 320 : 170);
  }

  damageFrom(angle: number, strength = 1): void {
    const el = document.createElement('div');
    el.className = 'bu-dmg-arc';
    el.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
    el.style.opacity = String(Math.max(0.45, Math.min(1, strength)));
    this.refs.damageLayer.appendChild(el);
    this.dmgItems.push({ el, until: performance.now() + 1300 });
    while (this.dmgItems.length > 6) this.dmgItems.shift()!.el.remove();
  }

  flashDamage(): void {
    this.damageFlashUntil = performance.now() + 190;
  }

  flashShieldBreak(): void {
    this.shieldFlashUntil = performance.now() + 420;
  }

  /**
   * Vehicle wreck respawn timers. Rows are pooled and only touched when a wreck
   * appears, changes second or rebuilds, so the per-frame path allocates nothing
   * once the small pool exists.
   */
  private updateVehicleRespawn(info: HudLiveInfo): void {
    const container = this.refs.vehicleRespawn;
    const snap = this.lastSnapshot;
    const rows = this.wreckRows;
    let count = 0;
    if (snap && snap.phase !== 'ended' && !this.resultsActive) {
      for (let i = 0; i < snap.vehicles.length; i++) {
        const v = snap.vehicles[i];
        if (v.destroyedAt === null) continue;
        let row = rows[count];
        if (!row) {
          const el = document.createElement('div');
          el.className = 'bu-wreck-row';
          el.innerHTML = '<i class="bu-wreck-mark" aria-hidden="true"></i><span class="bu-wreck-name"></span> <span class="bu-wreck-label">RESPAWN</span> <b class="bu-wreck-timer"></b>';
          row = {
            el,
            name: el.querySelector('.bu-wreck-name') as HTMLElement,
            timer: el.querySelector('.bu-wreck-timer') as HTMLElement,
            id: '',
            kind: '',
            secs: -1,
          };
          rows.push(row);
          container.appendChild(el);
        }
        const kind = normalizeVehicleKind(v.kind);
        if (row.id !== v.id) {
          row.id = v.id;
          row.el.dataset.vehicleId = v.id;
        }
        if (row.kind !== kind) {
          row.kind = kind;
          row.el.dataset.vehicleKind = kind;
          row.name.textContent = VEHICLE_SPECS[kind].name.toUpperCase();
        }
        const secs = vehicleRespawnSeconds(v.destroyedAt, info.serverNow);
        if (row.secs !== secs) {
          row.secs = secs;
          row.el.dataset.seconds = String(secs);
          row.timer.textContent = vehicleRespawnLabel(secs);
          row.el.classList.toggle('is-ready', secs <= 0);
        }
        if (row.el.hidden) row.el.hidden = false;
        count++;
      }
    }
    for (let i = count; i < rows.length; i++) {
      const row = rows[i];
      if (!row.el.hidden) {
        row.el.hidden = true;
        row.id = '';
        row.kind = '';
        row.secs = -1;
        delete row.el.dataset.vehicleId;
        delete row.el.dataset.vehicleKind;
        delete row.el.dataset.seconds;
        row.el.classList.remove('is-ready');
        row.name.textContent = '';
        row.timer.textContent = '';
      }
    }
    const any = count > 0;
    if (any !== this.wreckShown) {
      this.wreckShown = any;
      container.hidden = !any;
      container.classList.toggle('show', any);
    }
  }

  // -------------------------------------------------------------------------
  // Per-frame live updates
  // -------------------------------------------------------------------------

  updateLive(dt: number, info: HudLiveInfo): void {
    const now = performance.now();
    const snap = this.lastSnapshot;
    const local = this.local;
    const root = this.root;
    const c = this.topCache;

    // Tactical compass: yaw 0 looks toward -Z (north), clockwise bearing increases to the right.
    const rawBearing = (((-info.localYaw * 180) / Math.PI) % 360 + 360) % 360;
    const bearingQ = Math.round(rawBearing * 4) / 4;
    if (bearingQ !== this.compassBearingQ) {
      this.compassBearingQ = bearingQ;
      const x = COMPASS_CENTER_PX - COMPASS_BASE_PX - bearingQ * COMPASS_PX_PER_DEG;
      if (x !== this.compassX) {
        this.compassX = x;
        this.refs.compassTrack.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
      }
    }
    const roundedBearing = Math.round(rawBearing) % 360;
    if (roundedBearing !== this.compassBearingLast) {
      this.compassBearingLast = roundedBearing;
      this.refs.compassBearing.textContent = `${roundedBearing < 10 ? '00' : roundedBearing < 100 ? '0' : ''}${roundedBearing}°`;
    }

    if (snap) {
      // Timer.
      let secs = 0;
      if (snap.phase === 'playing') {
        secs = snap.endsAt ? Math.max(0, (snap.endsAt - info.serverNow) / 1000) : snap.timeLeft;
      } else if (snap.phase === 'countdown') {
        secs = snap.settings.timeLimit;
      }
      const tt = fmtTime(secs);
      if (tt !== this.lastTimerText) {
        this.lastTimerText = tt;
        this.refs.timer.textContent = tt;
      }
      const timerUrgent = snap.phase === 'playing' && secs <= 30;
      if (timerUrgent !== c.timerUrgent) {
        c.timerUrgent = timerUrgent;
        this.refs.timer.classList.toggle('urgent', timerUrgent);
      }

      // Respawn countdown seconds.
      if (local && !local.alive && snap.phase === 'playing') {
        const el = this.refs.respawn;
        if (!c.respawnShown) {
          c.respawnShown = true;
          el.classList.add('show');
        }
        const num = Math.max(0, Math.ceil(((local.respawnAt ?? info.serverNow + 1000) - info.serverNow) / 1000));
        if (num !== this.lastRespawnNum) {
          this.lastRespawnNum = num;
          this.refs.respawnCount.textContent = String(num);
        }
      }

      // Objective arrow.
      if (this.objArrowTarget && local) {
        const dx = this.objArrowTarget.x - local.x;
        const dz = this.objArrowTarget.z - local.z;
        const dist = Math.hypot(dx, dz);
        const forwardX = -Math.sin(info.localYaw);
        const forwardZ = -Math.cos(info.localYaw);
        const rightX = Math.cos(info.localYaw);
        const rightZ = -Math.sin(info.localYaw);
        const rf = dx * forwardX + dz * forwardZ;
        const rr = dx * rightX + dz * rightZ;
        const angle = Math.atan2(rr, rf);
        if (Math.abs(angle - c.objArrowAngle) > 0.0005) {
          c.objArrowAngle = angle;
          this.refs.objArrow.style.transform = `rotate(${angle}rad)`;
        }
        let label = `${Math.round(dist)}M`;
        if (snap.mode === 'koth' && snap.hill && dist <= snap.hill.radius) label = 'IN HILL';
        if (snap.mode === 'ctf' && local.hasFlag) label = 'BASE';
        if (label !== c.objDist) {
          c.objDist = label;
          this.refs.objDist.textContent = label;
        }
      }

      // Weapon reload progress.
      if (local) {
        if (local.reloading && local.reloadEnd) {
          const w = WEAPONS[local.weapon];
          const remain = Math.max(0, local.reloadEnd - info.serverNow);
          const pct = Math.max(0, Math.min(1, 1 - remain / (w.reloadTime * 1000)));
          const pctInt = Math.round(pct * 100);
          if (pctInt !== c.reloadPct) {
            c.reloadPct = pctInt;
            c.reloadWidth = `${pctInt}%`;
            this.refs.reloadFill.style.width = c.reloadWidth;
          }
          const tenths = Math.max(0, Math.ceil(remain / 100));
          if (tenths !== c.reloadTenths) {
            c.reloadTenths = tenths;
            const label = `RELOADING ${(tenths / 10).toFixed(1)}s`;
            c.reloadLabel = label;
            this.refs.reloadLabel.textContent = label;
          }
        } else {
          if (c.reloadWidth !== '0%') {
            c.reloadWidth = '0%';
            this.refs.reloadFill.style.width = '0%';
          }
          if (c.reloadLabel !== '') {
            c.reloadLabel = '';
            this.refs.reloadLabel.textContent = '';
          }
          c.reloadPct = -1;
          c.reloadTenths = -1;
        }
      }

      // Vehicle HUD.
      if (local?.vehicleId) {
        const speed = Math.round(Math.abs(info.vehicleSpeed) * 3.6);
        if (speed !== c.vehSpeed) {
          c.vehSpeed = speed;
          this.refs.vehSpeed.textContent = String(speed);
        }
        const alt = Math.round(Math.max(0, info.vehicleAltitude) * 10) / 10;
        if (alt !== c.vehAlt) {
          c.vehAlt = alt;
          this.refs.vehAlt.textContent = alt.toFixed(1);
        }
        const flight = info.vehicleLanded
          ? 'LANDED'
          : info.vehicleVerticalSpeed > 0.6 ? 'CLIMB' : info.vehicleVerticalSpeed < -0.6 ? 'DESCEND' : 'HOVER';
        if (flight !== c.vehFlight) {
          c.vehFlight = flight;
          this.refs.vehFlight.textContent = flight;
          this.refs.vehFlight.dataset.state = flight.toLowerCase();
        }
        const rawLock = info.vehicleLockName ?? '';
        if (rawLock !== c.vehLock) {
          c.vehLock = rawLock;
          const locked = rawLock.length > 0;
          this.refs.vehLock.textContent = locked ? rawLock.toUpperCase() : 'SCANNING';
          this.refs.vehLock.dataset.locked = locked ? 'true' : 'false';
        }
        const hp = Math.max(0, Math.min(1, info.vehicleHealth / Math.max(1, info.vehicleMaxHealth)));
        const hpTenths = Math.round(hp * 1000) / 10;
        if (hpTenths !== c.vehHullPct) {
          c.vehHullPct = hpTenths;
          this.refs.vehHullFill.style.width = `${hpTenths}%`;
        }
        const hull = Math.max(0, Math.ceil(info.vehicleHealth));
        if (hull !== c.vehHullNum) {
          c.vehHullNum = hull;
          this.refs.vehHullNum.textContent = String(hull);
        }
        const hullLow = hp < 0.32;
        if (hullLow !== c.vehHullLow) {
          c.vehHullLow = hullLow;
          this.refs.vehHullFill.classList.toggle('low', hullLow);
        }
        const boostTenths = Math.round(Math.max(0, Math.min(1, info.vehicleBoost)) * 1000) / 10;
        if (boostTenths !== c.vehBoostPct) {
          c.vehBoostPct = boostTenths;
          this.refs.vehBoostFill.style.width = `${boostTenths}%`;
        }
        const vKind: VehicleKind = normalizeVehicleKind(info.vehicleKind);
        const vSpec = VEHICLE_SPECS[vKind];
        const isAir = vSpec.flying;
        if (vKind !== c.vehicleKind) {
          c.vehicleKind = vKind;
          this.refs.vehName.textContent = vSpec.name;
          this.refs.vehClass.textContent = vSpec.className;
          this.refs.vehHintText.innerHTML = vehicleHintHtml(vKind, this.keyLabels);
          root.classList.toggle('skybike', isAir);
        }
        const turbo = isAir && info.vehicleBoost > 0.15;
        if (turbo !== c.turbo) {
          c.turbo = turbo;
          root.classList.toggle('turbo', turbo);
        }
        const boostKey = isAir ? (turbo ? 'TURBO' : this.keyLabels.sprint) : this.keyLabels.jump;
        if (boostKey !== c.vehBoostKeyText) {
          c.vehBoostKeyText = boostKey;
          this.refs.vehBoostKey.textContent = boostKey;
        }
      } else if (c.vehicleKind) {
        c.vehicleKind = '';
        c.vehBoostKeyText = '';
        c.turbo = false;
        root.classList.remove('skybike', 'turbo');
      }

      // Damage indicators, objective icon visibility, low health, vehicle mode.
      const lowHealth = Boolean(local && local.alive && local.health <= 28);
      if (lowHealth !== c.lowHealth) {
        c.lowHealth = lowHealth;
        root.classList.toggle('low-health', lowHealth);
      }
      const canZoomView = Boolean(local && local.alive && info.zoomed && snap.phase === 'playing' && !this.resultsActive && info.inVehicle === false);
      const scoped = Boolean(canZoomView && local && local.weapon === 'sniper' && !local.vehicleId);
      if (scoped !== c.scoped) {
        c.scoped = scoped;
        root.classList.toggle('scoped', scoped);
      }
      const ads = Boolean(canZoomView && local && local.weapon !== 'sniper' && !local.vehicleId);
      if (ads !== c.ads) {
        c.ads = ads;
        root.classList.toggle('ads', Boolean(canZoomView && local && local.weapon !== 'sniper' && !local.vehicleId));
      }
      const deadLocal = Boolean(local && !local.alive);
      if (deadLocal !== c.deadLocal) {
        c.deadLocal = deadLocal;
        root.classList.toggle('dead-local', deadLocal);
      }
      const ballCarrier = Boolean(local?.hasBall);
      if (ballCarrier !== c.ballCarrier) {
        c.ballCarrier = ballCarrier;
        root.classList.toggle('ball-carrier', ballCarrier);
      }
      const flagCarrier = Boolean(local?.hasFlag);
      if (flagCarrier !== c.flagCarrier) {
        c.flagCarrier = flagCarrier;
        root.classList.toggle('flag-carrier', flagCarrier);
      }

      // Crosshair gap/bloom (set on the crosshair only, never the whole HUD root).
      const gapTenths = Math.round((7 + info.bloom * 11) * 10);
      if (gapTenths !== c.crosshairGapTenths) {
        c.crosshairGapTenths = gapTenths;
        this.refs.crosshair.style.setProperty('--ch-gap', `${(gapTenths / 10).toFixed(1)}px`);
      }
      const chOpacity = local?.alive && (local.vehicleId || local.weapon !== 'voidblade') ? '1' : '0';
      if (chOpacity !== c.crosshairOpacity) {
        c.crosshairOpacity = chOpacity;
        this.refs.crosshair.style.setProperty('--ch-opacity', chOpacity);
      }
      const nearKind: VehicleKind = normalizeVehicleKind(info.nearVehicleKind);
      const enterText = ENTER_PROMPT[nearKind];
      if (enterText !== c.enterVehicleText) {
        c.enterVehicleText = enterText;
        this.refs.enterVehicleText.textContent = enterText;
      }
      const vehiclePrompt = Boolean(info.nearVehicle) && !local?.vehicleId && snap.phase === 'playing' && !this.resultsActive;
      if (vehiclePrompt !== c.vehiclePrompt) {
        c.vehiclePrompt = vehiclePrompt;
        this.refs.vehiclePrompt.classList.toggle('show', vehiclePrompt);
      }
    }

    // FPS.
    if (info.fps !== 0) {
      const f = `FPS ${Math.round(info.fps)}`;
      if (f !== this.fpsText) {
        this.fpsText = f;
        this.refs.fps.textContent = f;
      }
    }

    // Hitmarker expiry.
    if (this.hitmarkerUntil > 0 && now > this.hitmarkerUntil) {
      this.hitmarkerUntil = 0;
      this.hitmarkerEl.className = 'bu-hitmarker';
    }
    const damageFlash = now < this.damageFlashUntil;
    if (damageFlash !== c.damageFlash) {
      c.damageFlash = damageFlash;
      this.damageVignette.classList.toggle('show', damageFlash);
    }
    const shieldFlash = now < this.shieldFlashUntil;
    if (shieldFlash !== c.shieldFlash) {
      c.shieldFlash = shieldFlash;
      this.shieldBreakFlash.classList.toggle('show', shieldFlash);
    }
    if (this.lockMsgUntil > 0 && now > this.lockMsgUntil) {
      this.lockMsgUntil = 0;
      this.refs.lockMsg.classList.remove('show');
    }
    if (this.toastUntil > 0 && now > this.toastUntil) {
      this.toastUntil = 0;
      this.toastEl?.classList.remove('show');
    }
    if (this.controlsHintUntil > 0 && now > this.controlsHintUntil) {
      this.controlsHintUntil = 0;
      this.refs.controlsHint.classList.remove('show');
    }

    // Kill feed expiry.
    for (let i = this.killfeedItems.length - 1; i >= 0; i--) {
      const it = this.killfeedItems[i];
      if (now > it.until) {
        it.el.remove();
        this.killfeedItems.splice(i, 1);
      } else if (!it.faded && now > it.until - 500) {
        it.faded = true;
        it.el.classList.add('fade');
      }
    }
    for (let i = this.medalItems.length - 1; i >= 0; i--) {
      const it = this.medalItems[i];
      if (now > it.until) {
        it.el.remove();
        this.medalItems.splice(i, 1);
      } else if (!it.faded && now > it.until - 400) {
        it.faded = true;
        it.el.classList.add('fade');
      }
    }
    for (let i = this.popupItems.length - 1; i >= 0; i--) {
      const it = this.popupItems[i];
      if (now > it.until) {
        it.el.remove();
        this.popupItems.splice(i, 1);
      } else if (!it.faded && now > it.until - 350) {
        it.faded = true;
        it.el.classList.add('fade');
      }
    }
    for (let i = this.dmgItems.length - 1; i >= 0; i--) {
      const it = this.dmgItems[i];
      if (now > it.until) {
        it.el.remove();
        this.dmgItems.splice(i, 1);
      }
    }

    // Announcements.
    if (now >= this.announceBusyUntil) {
      const next = this.announceQueue.shift();
      if (next) {
        const a = this.refs.announce;
        this.refs.announceMain.textContent = next.text;
        this.refs.announceSub.textContent = next.subtitle ?? '';
        a.className = `bu-announce tone-${next.tone}`;
        void a.offsetWidth;
        a.classList.add('show');
        c.announceShown = true;
        this.announceBusyUntil = now + next.dur;
      } else if (c.announceShown) {
        c.announceShown = false;
        this.refs.announce.classList.remove('show');
      }
    }

    // Vehicle wreck respawn timers.
    this.updateVehicleRespawn(info);

    // Radar (throttled to ~15 fps).
    this.radarAccum += dt;
    if (this.radarAccum >= 0.066 && snap && local) {
      this.radarAccum = 0;
      this.drawRadar(snap, local, info, now);
    }
  }

  // -------------------------------------------------------------------------
  // Motion tracker
  // -------------------------------------------------------------------------

  private radarProject(localX: number, localZ: number, cosY: number, sinY: number, x: number, z: number): void {
    const dx = x - localX;
    const dz = z - localZ;
    const rx = dx * cosY - dz * sinY;
    const rf = -dx * sinY - dz * cosY;
    const pt = this.radarPoint;
    pt.x = RADAR_CENTER + rx * RADAR_SCALE;
    pt.y = RADAR_CENTER - rf * RADAR_SCALE;
    pt.dist = Math.hypot(dx, dz);
  }

  private drawRadarMarker(
    ctx: CanvasRenderingContext2D,
    localX: number,
    localZ: number,
    cosY: number,
    sinY: number,
    x: number,
    z: number,
    color: string,
    filled: boolean,
  ): void {
    this.radarProject(localX, localZ, cosY, sinY, x, z);
    const pt = this.radarPoint;
    let px = pt.x - RADAR_CENTER;
    let py = pt.y - RADAR_CENTER;
    const len = Math.hypot(px, py);
    const maxLen = RADAR_RADIUS - 9;
    if (len > maxLen) {
      px = (px / len) * maxLen;
      py = (py / len) * maxLen;
    }
    ctx.save();
    ctx.translate(RADAR_CENTER + px, RADAR_CENTER + py);
    ctx.rotate(Math.PI / 4);
    ctx.strokeStyle = color;
    ctx.fillStyle = filled ? color : 'rgba(0,0,0,0)';
    ctx.lineWidth = 1.6;
    ctx.fillRect(-4, -4, 8, 8);
    ctx.strokeRect(-4, -4, 8, 8);
    ctx.restore();
  }

  private drawRadar(snap: GameSnapshot, local: PlayerSnapshot, info: HudLiveInfo, now: number): void {
    const canvas = this.refs.radar as HTMLCanvasElement;
    if (!this.radarCtx) this.radarCtx = canvas.getContext('2d');
    const ctx = this.radarCtx;
    if (!ctx) return;
    const cx = RADAR_CENTER;
    const cy = RADAR_CENTER;
    const R = RADAR_RADIUS;
    const range = RADAR_RANGE;
    const yaw = info.localYaw;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const pt = this.radarPoint;

    ctx.clearRect(0, 0, RADAR_SIZE, RADAR_SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();

    // Backdrop: the radial gradient is built once and reused every radar draw.
    let bg = this.radarGradient;
    if (!bg) {
      bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      bg.addColorStop(0, 'rgba(30, 31, 29, 0.88)');
      bg.addColorStop(0.7, 'rgba(17, 19, 18, 0.9)');
      bg.addColorStop(1, 'rgba(6, 7, 7, 0.94)');
      this.radarGradient = bg;
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, RADAR_SIZE, RADAR_SIZE);

    // Range rings.
    ctx.strokeStyle = 'rgba(214, 196, 164, 0.17)';
    ctx.lineWidth = 1;
    for (let i = 0; i < RADAR_RINGS.length; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * RADAR_RINGS[i], 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - R, cy);
    ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R);
    ctx.lineTo(cx, cy + R);
    ctx.stroke();

    // Sweep.
    const sweep = (now / 1000) * 1.7 - Math.PI / 2;
    ctx.fillStyle = 'rgba(214, 179, 122, 0.07)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, sweep - 0.55, sweep);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(214, 179, 122, 0.38)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweep) * R, cy + Math.sin(sweep) * R);
    ctx.stroke();

    // Objective markers.
    if (snap.mode === 'ctf' && snap.flags) {
      for (let i = 0; i < ROSTER_TEAMS.length; i++) {
        const t = ROSTER_TEAMS[i];
        const f = snap.flags[t];
        const col = t === 'alpha' ? this.attackColor : this.defendColor;
        if (!(local.team === t && f.state === 'carried' && f.carrier === local.id)) {
          this.drawRadarMarker(ctx, local.x, local.z, cosY, sinY, f.x, f.z, col, f.state === 'carried');
        }
      }
    }
    if (snap.mode === 'oddball' && snap.ball && !(snap.ball.carrier === local.id)) {
      this.drawRadarMarker(ctx, local.x, local.z, cosY, sinY, snap.ball.x, snap.ball.z, '#c0a0ad', snap.ball.state === 'carried');
    }
    if (snap.mode === 'koth' && snap.hill) {
      this.drawRadarMarker(ctx, local.x, local.z, cosY, sinY, snap.hill.x, snap.hill.z, '#d6b37a', true);
    }

    // Vehicle markers: rendered on the radar rim when out of range so a Raider is
    // easy to find on the larger arenas.
    for (const v of snap.vehicles) {
      if (v.destroyedAt !== null) continue;
      this.radarProject(local.x, local.z, cosY, sinY, v.x, v.z);
      let vx = pt.x - cx;
      let vy = pt.y - cy;
      const vlen = Math.hypot(vx, vy);
      const vmax = R - 5;
      if (vlen > vmax) {
        vx = (vx / vlen) * vmax;
        vy = (vy / vlen) * vmax;
      }
      ctx.save();
      ctx.translate(cx + vx, cy + vy);
      ctx.strokeStyle = '#d6b37a';
      ctx.fillStyle = 'rgba(214, 179, 122, 0.24)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(0, -4.6);
      ctx.lineTo(4.6, 0);
      ctx.lineTo(0, 4.6);
      ctx.lineTo(-4.6, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Players.
    for (const p of snap.players) {
      if (p.id === local.id || !p.alive) continue;
      this.radarProject(local.x, local.z, cosY, sinY, p.x, p.z);
      if (pt.dist > range) continue;
      const enemy = p.team !== local.team;
      if (enemy) {
        const speed = Math.hypot(p.vx, p.vz);
        const revealed = (info.revealed.get(p.id) ?? 0) > info.serverNow;
        const visible = pt.dist < 6 || speed > 2.4 || info.serverNow - p.lastShotAt < 1600 || revealed;
        if (!visible) continue;
      }
      const col = enemy ? '#d66a54' : '#9dbcc8';
      const size = enemy ? 4.4 : 3.2;
      const px = pt.x;
      const py = pt.y;
      // A cheap halo arc replaces per-dot shadow blur work in the 2D canvas.
      if (enemy) {
        ctx.beginPath();
        ctx.arc(px, py, size + 2.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(214, 106, 84, 0.22)';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(px, py, size, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      if (p.hasBall || p.hasFlag) {
        ctx.beginPath();
        ctx.arc(px, py, size + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = p.hasBall ? '#c0a0ad' : '#d6b37a';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }

    // Local arrow.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = '#efe8d8';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 5);
    ctx.lineTo(0, 2.5);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // Outer bezel.
    ctx.beginPath();
    ctx.arc(cx, cy, R + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(214, 196, 164, 0.48)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, R + 6, 0.2, 1.15);
    ctx.strokeStyle = 'rgba(214, 179, 122, 0.3)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  dispose(): void {
    this.root.remove();
    this.killfeedItems = [];
    this.wreckRows = [];
    this.wreckShown = false;
    this.announceQueue = [];
    this.medalItems = [];
    this.popupItems = [];
    this.dmgItems = [];
    this.toastEl = null;
    this.radarCtx = null;
    this.radarGradient = null;
  }
}

void HILL_RADIUS;
void (null as unknown as LobbyMember[]);
