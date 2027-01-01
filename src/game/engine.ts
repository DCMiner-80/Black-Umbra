import * as THREE from 'three';
import { DEFAULT_KEYBINDS } from '../../shared/types';
import type {
  GameEvent,
  GameMode,
  GameSettings,
  GameSnapshot,
  KeybindMap,
  MapCollider,
  MapDef,
  PlayerInput,
  PlayerProfile,
  PlayerSnapshot,
  Team,
  VehicleKind,
  VehicleSnapshot,
  WeaponId,
} from '../../shared/types';
import {
  INFECTION_TEAM_COLORS,
  TEAM_COLORS,
  WEAPONS,
  EQUIPMENT,
  VEHICLE_ENTER_RANGE,
  VEHICLE_ENTER_VERTICAL_TOLERANCE,
  SKYBIKE_ENTER_VERTICAL_TOLERANCE,
  GUNSHIP_ENTER_VERTICAL_TOLERANCE,
  VEHICLE_SPECS,
  VEHICLE_TURRET_AIM_MAX_SPEED,
  normalizeVehicleKind,
} from '../../shared/weapons';
import { TUNING_CONFIG } from '../../shared/tuning';
import {
  createMoveState,
  resetMoveEvents,
  resetMoveState,
  stepMovement,
  supportHeightAt,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
  type MoveState,
} from '../../shared/movement';
import { resolveMap } from '../../shared/maps';
import { clamp, lerpAngle, normalizeAngle, rayBoxDistance, raycastColliders as raycastColliders2D, resolveCircleVsCollidersAtHeight, type CircleHit } from '../../shared/collision';
import { World } from './world';
import { FxSystem } from './effects';
import { PickupManager, ObjectiveViews } from './entities';
import { Hud, type HudLiveInfo } from './hud';
import { SoundSystem } from './audio';
import { ShieldFeedback } from './shieldFeedback';
import { Spring, criticalDamping, impulsePeakFactor } from './springs';
import {
  WeaponRig,
  createRigFrameInput,
  createRigPose,
  createWallClipPose,
  computeWallClipBlock,
  resolveWallClipTuck,
  wallClipProbeMax,
  type RigPose,
  type WallClipPose,
} from './weaponRig';
import { BallisticSystem } from './ballistics';
import {
  ModelFactory,
  PlayerModel,
  createGunshipModel,
  createRaiderModel,
  createSkybikeModel,
  createGoliathModel,
  createProwlerModel,
  createTankModel,
  createWeaponModel,
  disposeModelGeometry,
  type PoseInput,
  type RaiderModel,
  type WeaponModelInfo,
} from './models';
import { PostFX, type PostFXFrame } from './postfx';
import { createEnvironmentMap } from './pbr/environment';
import { WeaponVisualFX, type WeaponVisualState } from './weaponVisuals';
import { resolveRenderProfile, ultraPixelRatio, type RenderOverrides } from './pbr/renderQuality';
import { makeSoftSprite } from './textures';

export interface EngineRoomMember {
  id: string;
  name: string;
  team: 'alpha' | 'bravo';
  color: string;
  emblem: string;
  isBot: boolean;
}

export interface EngineSafetyState {
  selfId?: string;
  hostId?: string;
  members?: EngineRoomMember[];
  mutedIds?: string[];
}

export interface EngineCallbacks {
  onInput: (input: PlayerInput) => void;
  onExit: () => void;
  onToggleMute?: (id: string) => void;
  onReportPlayer?: (id: string) => void;
  onKickPlayer?: (id: string) => void;
  onPauseChange?: (paused: boolean) => void;
  onMuteChange?: (muted: boolean) => void;
  initialSafety?: EngineSafetyState;
}

/** Merge saved keybinds with defaults, ignoring empty or oversized entries. */
export function resolveKeybinds(custom?: Partial<KeybindMap> | null): KeybindMap {
  const out: KeybindMap = { ...DEFAULT_KEYBINDS };
  if (!custom || typeof custom !== 'object') return out;
  for (const key of Object.keys(DEFAULT_KEYBINDS) as (keyof KeybindMap)[]) {
    const value = custom[key];
    if (typeof value === 'string' && value.trim().length > 0 && value.length <= 32) out[key] = value;
  }
  return out;
}

/** Builds a physical-code -> canonical-action lookup for the current keybinds. */
export function buildKeybindLookup(binds: KeybindMap): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const add = (code: string, canonical: string): void => {
    if (!code) return;
    let list = map.get(code);
    if (!list) {
      list = [];
      map.set(code, list);
    }
    if (!list.includes(canonical)) list.push(canonical);
  };
  add(binds.forward, 'KeyW');
  add(binds.backward, 'KeyS');
  add(binds.left, 'KeyA');
  add(binds.right, 'KeyD');
  add(binds.jump, 'Space');
  add(binds.crouch, 'KeyC');
  add(binds.sprint, 'ShiftLeft');
  add(binds.reload, 'KeyR');
  add(binds.melee, 'KeyF');
  add(binds.interact, 'KeyE');
  add(binds.shield, 'KeyX');
  add(binds.drop, 'KeyZ');
  add(binds.frag, 'KeyQ');
  add(binds.plasma, 'KeyG');
  add(binds.scoreboard, 'Tab');
  // Arrow movement stays as a fallback. Only add the right-Shift alias when
  // Shift is still the bound zoom/boost key, so a custom bind never leaves
  // an unintended extra zoom key behind.
  add('ArrowUp', 'KeyW');
  add('ArrowDown', 'KeyS');
  add('ArrowLeft', 'KeyA');
  add('ArrowRight', 'KeyD');
  if (binds.sprint === 'ShiftLeft') add('ShiftRight', 'ShiftLeft');
  return map;
}

/** Short display label for a physical KeyboardEvent.code value. */
export function formatKeyLabel(code: string): string {
  if (!code) return '?';
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
  if (code.startsWith('Numpad') && code.length > 6) return code.slice(6).toUpperCase();
  switch (code) {
    case 'ShiftLeft':
    case 'ShiftRight': return 'SHIFT';
    case 'ControlLeft':
    case 'ControlRight': return 'CTRL';
    case 'AltLeft':
    case 'AltRight': return 'ALT';
    case 'Space': return 'SPACE';
    case 'ArrowUp': return 'UP';
    case 'ArrowDown': return 'DOWN';
    case 'ArrowLeft': return 'LEFT';
    case 'ArrowRight': return 'RIGHT';
    case 'Tab': return 'TAB';
    case 'Escape': return 'ESC';
    case 'Enter': return 'ENTER';
    case 'Backspace': return 'BKSP';
    case 'Comma': return ',';
    case 'Period': return '.';
    case 'Slash': return '/';
    case 'Semicolon': return ';';
    case 'Quote': return "'";
    case 'BracketLeft': return '[';
    case 'BracketRight': return ']';
    case 'Backslash': return '\\';
    case 'Minus': return '-';
    case 'Equal': return '=';
    case 'Backquote': return '`';
    default: return code.toUpperCase().slice(0, 6);
  }
}

/** Radial deadzone: returns 0 inside the zone, then rescales the remaining range to 0..1. */
export function padAxis(value: number, deadzone = 0.18): number {
  const v = Number.isFinite(value) ? clamp(value, -1, 1) : 0;
  const a = Math.abs(v);
  if (a <= deadzone) return 0;
  const scaled = (a - deadzone) / Math.max(0.0001, 1 - deadzone);
  return v < 0 ? -scaled : scaled;
}

function padAxesValue(axes: readonly number[] | undefined | null, index: number): number {
  return axes && index < axes.length ? axes[index] : 0;
}

/** Reads a gamepad button as pressed for both digital and analog triggers. */
export function padButtonPressed(
  buttons: ReadonlyArray<{ pressed?: boolean; value?: number }> | null | undefined,
  index: number,
): boolean {
  const b = buttons?.[index];
  if (!b) return false;
  return Boolean(b.pressed) || (typeof b.value === 'number' && b.value > 0.5);
}

/**
 * Pure touch-device gate used by the engine and unit tests.
 * A coarse primary pointer is required when the browser exposes the media
 * query. Only old browsers without matchMedia fall back to maxTouchPoints,
 * so desktop touchscreen laptops do not get the overlay by default.
 */
export function resolveTouchEnabled(
  setting: boolean | undefined,
  coarse: boolean,
  maxTouchPoints: number,
  hasPointerMedia = true,
): boolean {
  if (setting === false) return false;
  if (hasPointerMedia) return coarse;
  return maxTouchPoints > 0;
}

export function shouldShowTouchControls(settings: GameSettings): boolean {
  let coarse = false;
  let points = 0;
  let hasPointerMedia = false;
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      hasPointerMedia = true;
      coarse = window.matchMedia('(pointer: coarse)').matches;
    }
  } catch {
    hasPointerMedia = false;
    coarse = false;
  }
  try {
    if (typeof navigator !== 'undefined') points = Number(navigator.maxTouchPoints) || 0;
  } catch {
    points = 0;
  }
  return resolveTouchEnabled(settings.touchControls, coarse, points, hasPointerMedia);
}

interface PlayerSample {
  t: number;
  s: PlayerSnapshot;
}

interface PlayerRunner {
  model: PlayerModel;
  samples: PlayerSample[];
  pos: THREE.Vector3;
  pose: PoseInput;
  speed: number;
  firingUntil: number;
  lookKey: string;
  weapon: WeaponId | null;
  labelVisible: boolean;
  current: PlayerSnapshot;
}

interface PlayerInterp {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  s: PlayerSnapshot | null;
}

interface VehicleSample {
  t: number;
  kind: VehicleKind;
  x: number;
  y: number;
  z: number;
  vy: number;
  pitch: number;
  yaw: number;
  yawVel: number;
  vx: number;
  vz: number;
  speed: number;
  steer: number;
  boost: number;
  health: number;
  wheelSpin: number;
  driverId: string | null;
  turretYaw: number;
  turretPitch: number;
}

interface VehicleRunner {
  id: string;
  model: RaiderModel;
  kind: VehicleKind;
  samples: VehicleSample[];
  x: number;
  y: number;
  z: number;
  vy: number;
  pitch: number;
  yaw: number;
  yawVel: number;
  vx: number;
  vz: number;
  speed: number;
  steer: number;
  boost: number;
  health: number;
  maxHealth: number;
  wheelSpin: number;
  driverId: string | null;
  turretYaw: number;
  turretPitch: number;
  turretAimYaw: number;
  turretAimPitch: number;
  smokeTimer: number;
  boostTimer: number;
  /** True while a flying vehicle rests on the ground, deck or ramp. */
  grounded: boolean;
  /** Smoothed chassis tilt that matches the ramp slope while landed. */
  rampPitch: number;
  rampRoll: number;
  current: VehicleSnapshot;
}

interface PendingEdges {
  melee: boolean;
  grenade: 'frag' | 'plasma' | null;
  swap: boolean;
  interact: boolean;
  equipment: boolean;
  drop: boolean;
  moab: boolean;
}

const ZERO_EDGES = (): PendingEdges => ({ melee: false, grenade: null, swap: false, interact: false, equipment: false, drop: false, moab: false });
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _v = new THREE.Vector3();
/** Mouse steering gain relative to look sensitivity, and how fast the virtual wheel re-centers. */
const VEHICLE_MOUSE_STEER_GAIN = 2.4;
const VEHICLE_MOUSE_STEER_RETURN = 3.2;

/** Rear afterburner heat-shimmer cone anchors in each vehicle's local space. */
// Anchors match the physical exhaust outlets in models.ts: apex sits at the pipe mouth,
// and each cone extends along +Z (behind the vehicle) from there.
const BOOST_CONE_SPECS: Record<VehicleKind, { x: number; y: number; z: number; w: number; l: number }[]> = {
  raider: [
    { x: -0.42, y: 0.88, z: 1.77, w: 0.34, l: 2.3 },
    { x: 0.42, y: 0.88, z: 1.77, w: 0.34, l: 2.3 },
  ],
  goliath: [
    { x: -0.72, y: 2.02, z: 1.99, w: 0.38, l: 2.4 },
    { x: 0.72, y: 2.02, z: 1.99, w: 0.38, l: 2.4 },
  ],
  prowler: [
    { x: -0.34, y: 1.02, z: 1.92, w: 0.34, l: 2.1 },
    { x: 0.34, y: 1.02, z: 1.92, w: 0.34, l: 2.1 },
  ],
  skybike: [
    { x: -0.18, y: 0.70, z: 1.54, w: 0.32, l: 2.3 },
    { x: 0.18, y: 0.70, z: 1.54, w: 0.32, l: 2.3 },
  ],
  // Vanguard tank: twin rear turbine vents, short heavy plume.
  tank: [
    { x: -0.44, y: 0.94, z: 2.84, w: 0.36, l: 1.9 },
    { x: 0.44, y: 0.94, z: 2.84, w: 0.36, l: 1.9 },
  ],
  // Kestrel gunship: twin side turboshaft exhausts.
  gunship: [
    { x: -0.8, y: 1.84, z: 1.78, w: 0.30, l: 1.9 },
    { x: 0.8, y: 1.84, z: 1.78, w: 0.30, l: 1.9 },
  ],
};

/** Builds the right vehicle model for a vehicle kind (unknown kinds fall back to the Raider). */
function createVehicleModel(kind: VehicleKind, factory: ModelFactory): RaiderModel {
  switch (normalizeVehicleKind(kind)) {
    case 'skybike': return createSkybikeModel(factory);
    case 'goliath': return createGoliathModel(factory);
    case 'prowler': return createProwlerModel(factory);
    case 'tank': return createTankModel(factory);
    case 'gunship': return createGunshipModel(factory);
    default: return createRaiderModel(factory);
  }
}

interface VehicleViewSpec {
  flying: boolean;
  markerHeight: number;
  enterVerticalTolerance: number;
  turretTraverse: number;
  boostJets: boolean;
  camera: { distance: number; height: number; minPitch: number; maxPitch: number; bank: number; bob: number };
}

/** Fallback view tuning for legacy tank/gunship kinds if the shared spec table does not list them. */
const VEHICLE_VIEW_FALLBACKS: Record<string, VehicleViewSpec> = {
  raider: {
    flying: false, markerHeight: 0.8, enterVerticalTolerance: VEHICLE_ENTER_VERTICAL_TOLERANCE, turretTraverse: Math.PI * 0.75, boostJets: false,
    camera: { distance: 6.4, height: 3.15, minPitch: -0.28, maxPitch: 0.42, bank: 0, bob: 0.02 },
  },
  skybike: {
    flying: true, markerHeight: 0.85, enterVerticalTolerance: SKYBIKE_ENTER_VERTICAL_TOLERANCE, turretTraverse: Math.PI, boostJets: true,
    camera: { distance: 7.2, height: 2.6, minPitch: -0.85, maxPitch: 0.65, bank: 0.52, bob: 0.035 },
  },
  tank: {
    flying: false, markerHeight: 1.25, enterVerticalTolerance: VEHICLE_ENTER_VERTICAL_TOLERANCE, turretTraverse: Math.PI, boostJets: false,
    camera: { distance: 8.4, height: 3.6, minPitch: -0.18, maxPitch: 0.36, bank: 0, bob: 0.012 },
  },
  gunship: {
    flying: true, markerHeight: 1.15, enterVerticalTolerance: GUNSHIP_ENTER_VERTICAL_TOLERANCE, turretTraverse: Math.PI, boostJets: false,
    camera: { distance: 9.6, height: 3.8, minPitch: -0.85, maxPitch: 0.65, bank: 0.34, bob: 0.035 },
  },
  goliath: {
    flying: false, markerHeight: 1.1, enterVerticalTolerance: VEHICLE_ENTER_VERTICAL_TOLERANCE, turretTraverse: Math.PI, boostJets: false,
    camera: { distance: 8.8, height: 4.3, minPitch: -0.34, maxPitch: 0.38, bank: 0, bob: 0.02 },
  },
  prowler: {
    flying: false, markerHeight: 0.75, enterVerticalTolerance: VEHICLE_ENTER_VERTICAL_TOLERANCE, turretTraverse: Math.PI / 2, boostJets: true,
    camera: { distance: 5.6, height: 2.4, minPitch: -0.3, maxPitch: 0.4, bank: 0.14, bob: 0.025 },
  },
};

/** Reads the shared vehicle spec, with safe view fallbacks for every supported kind. */
function vehicleViewSpec(kind: VehicleKind): VehicleViewSpec {
  const normalized = normalizeVehicleKind(kind);
  const fromShared = (VEHICLE_SPECS as unknown as Record<string, VehicleViewSpec | undefined>)[normalized];
  return fromShared ?? VEHICLE_VIEW_FALLBACKS[normalized] ?? VEHICLE_VIEW_FALLBACKS.raider;
}

// Adaptive internal resolution keeps weak GPUs fluid without changing CSS/HUD size.
const MIN_RENDER_SCALE = 0.65;
const RENDER_SCALE_DOWN_STEP = 0.1;
const RENDER_SCALE_UP_STEP = 0.05;
const PERF_WINDOW_SECONDS = 0.85;
const PERF_SLOW_FRAME_SECONDS = 0.028;
const PERF_FAST_FRAME_SECONDS = 0.018;
const PERF_SLOW_WINDOWS_TO_DROP = 2;
const PERF_FAST_WINDOWS_TO_RAISE = 2;
const PERF_CHANGE_COOLDOWN_SECONDS = 1.4;
const PERF_DOWNSCALE_PAUSE_SECONDS = 20;
const PERF_EVAL_MIN_GAIN = 0.04;
const PERF_MAX_SAMPLE_SECONDS = 1.5;

/** Nearest wall ahead at weapon height. Colliders below the muzzle or under the player's feet are skipped. */
function raycastColliders(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  maxDist: number,
  colliders: MapCollider[],
  probeY: number,
): number {
  let best = maxDist;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return best;
  const rdx = dx / len;
  const rdz = dz / len;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const top = c.pos[1] + c.size[1] / 2;
    const bottom = c.pos[1] - c.size[1] / 2;
    // Low cover below the muzzle and the platform under the player's feet never block the gun.
    if (top <= probeY + 0.06 || bottom >= probeY + 0.45) continue;
    const minX = c.pos[0] - c.size[0] / 2;
    const maxX = c.pos[0] + c.size[0] / 2;
    const minZ = c.pos[2] - c.size[2] / 2;
    const maxZ = c.pos[2] + c.size[2] / 2;
    let tmin = 0;
    let tmax = best;
    if (Math.abs(rdx) < 1e-8) {
      if (ox < minX || ox > maxX) continue;
    } else {
      let t1 = (minX - ox) / rdx;
      let t2 = (maxX - ox) / rdx;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(rdz) < 1e-8) {
      if (oz < minZ || oz > maxZ) continue;
    } else {
      let t1 = (minZ - oz) / rdz;
      let t2 = (maxZ - oz) / rdz;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < best) best = tmin;
  }
  return best;
}

export class GameEngine {
  private container: HTMLElement;
  private settings: GameSettings;
  private profile: PlayerProfile;
  private callbacks: EngineCallbacks;
  private renderer: THREE.WebGLRenderer | null = null;
  private postfx: PostFX | null = null;
  private envMap: { texture: THREE.Texture; dispose(): void } | null = null;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private factory: ModelFactory;
  private overridesCache: RenderOverrides | null = null;
  private world: World | null = null;
  private fx: FxSystem | null = null;
  private pickups: PickupManager | null = null;
  private objectives: ObjectiveViews | null = null;
  private hud: Hud;
  private audio: SoundSystem;
  private shieldFx: ShieldFeedback;
  private ballistics: BallisticSystem | null = null;
  private raf = 0;
  private lastFrameMs = 0;
  private disposed = false;
  private time = 0;
  private map: MapDef | null = null;
  private mode: GameMode = 'slayer';
  private viewW = 1280;
  private viewH = 720;
  private resizeObs: ResizeObserver | null = null;

  // Snapshot state.
  private snapshot: GameSnapshot | null = null;
  private local: PlayerSnapshot | null = null;
  private lastEventId = -1;
  private serverOffset: number | null = null;
  private phase: GameSnapshot['phase'] | null = null;
  private ended = false;
  private runners = new Map<string, PlayerRunner>();
  private vehicles = new Map<string, VehicleRunner>();
  private revealed = new Map<string, number>();
  private readonly runnerSeen = new Set<string>();
  private readonly vehicleSeen = new Set<string>();
  private readonly playerSample: PlayerInterp = { pos: _v, yaw: 0, pitch: 0, s: null };
  private readonly hudLive: HudLiveInfo = {
    serverNow: 0,
    localYaw: 0,
    zoomed: false,
    inVehicle: false,
    nearVehicle: false,
    nearVehicleKind: null,
    vehicleKind: 'raider',
    vehicleLockName: null,
    vehicleSpeed: 0,
    vehicleAltitude: 0,
    vehicleVerticalSpeed: 0,
    vehicleBoost: 0,
    vehicleHealth: 0,
    vehicleMaxHealth: 280,
    fps: 60,
    revealed: this.revealed,
    bloom: 0,
  };

  // Local state.
  private localYaw = 0;
  private localPitch = 0;
  private vehiclePitch = 0.04;
  /** Self-centering virtual steering wheel driven by mouse X while driving. */
  private vehicleMouseSteer = 0;
  /** Parked vehicle aim offset from hull forward (radians), driven by mouse X. */
  private vehicleTurretAim = 0;
  private vehicleCamYaw = 0;
  private vehicleCamX = 0;
  private vehicleCamY = 3.15;
  private vehicleCamZ = 0;
  private vehicleCamReady = false;
  private vehicleLookCeil = Infinity;
  private vehicleRoll = 0;
  /** Cached wall and bounds probe for the parked aim orbit camera boom. */
  private parkedBoomDist = 0;
  private parkedBoomAt = -1;
  private parkedBoomX = NaN;
  private parkedBoomZ = NaN;
  private parkedBoomYaw = NaN;
  private pred: MoveState = createMoveState();
  private readonly moveCmd: MoveCommand = { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false, sprint: false };
  private readonly moveCtx: MoveContext = { colliders: [], halfSize: 0, speedMultiplier: 1 };
  private readonly moveEvents: MoveEvents = {
    jumped: false,
    landed: false,
    landingSpeed: 0,
    slideStarted: false,
    slideEnded: false,
    mantleStarted: false,
    mantleFinished: false,
  };
  private keys = new Set<string>();
  /** Physical keys currently held, so WASD/arrow aliases release independently. */
  private rawKeys = new Set<string>();
  /** Resolved keybinds; physical codes map to canonical action codes kept in `keys`. */
  private keybinds: KeybindMap = { ...DEFAULT_KEYBINDS };
  private bindMap: Map<string, string[]> = new Map();
  private fireHeld = false;
  private zoomHeld = false;
  private edges: PendingEdges = ZERO_EDGES();

  // Gamepad state (polled once per frame).
  private pad = {
    connected: false,
    forward: 0,
    strafe: 0,
    lookX: 0,
    lookY: 0,
    fire: false,
    zoom: false,
    jump: false,
    crouch: false,
    reload: false,
    prevInteract: false,
    prevMelee: false,
    prevEquipment: false,
    prevGrenade: false,
    prevScore: false,
    prevPause: false,
    prevSwap: false,
    prevDrop: false,
  };

  // Touch controls (phones and tablets).
  private touchRoot: HTMLElement | null = null;
  private touchStickEl: HTMLElement | null = null;
  private touchKnobEl: HTMLElement | null = null;
  private touchStickId: number | null = null;
  private touchLookId: number | null = null;
  private touchLookX = 0;
  private touchLookY = 0;
  private touchMoveX = 0;
  private touchMoveY = 0;
  private readonly touchButtons = new Map<number, string>();
  private locked = false;
  private fallbackActive = false;
  private hasLockedOnce = false;
  private paused = false;
  private briefingOpen = false;
  private suppressPause = false;
  private inputSeq = 0;
  private sendAccum = 0;
  private lastSentActive = false;
  private neutralDirty = false;
  private wasAlive = true;
  private scoreboardShown = false;

  // Camera / viewmodel.
  private viewGroup = new THREE.Group();
  private viewModels = new Map<WeaponId, WeaponModelInfo>();
  private muzzleFlash = new THREE.Group();
  private muzzleFlashMats: THREE.MeshBasicMaterial[] = [];
  private muzzleLight = new THREE.PointLight('#ffbe6b', 0, 14, 2);
  private activeViewModel: WeaponId | null = null;
  private readonly rig = new WeaponRig();
  private weaponFx: WeaponVisualFX;
  private readonly weaponFxState: WeaponVisualState = {
    activeWeapon: 'pulse',
    ads: 0,
    sprinting: false,
    firing: false,
    alive: true,
  };
  private readonly rigPose: RigPose = createRigPose();
  private readonly rigInput = createRigFrameInput();
  private readonly cameraDip = new Spring(190, 22);
  private readonly fovSpring = new Spring(144, criticalDamping(144), 92);
  private crouchAmt = 0;
  private roll = 0;
  private shake = 0;
  private stepAccum = 0;
  private stepPhase = 0;
  private wallProbeTimer = 0;
  private wallProbeBlock = 0;
  private wallProbeTarget = 0;
  private readonly wallClipPose: WallClipPose = createWallClipPose();
  // Decaying post-processing feedback impulses.
  private shieldHitPulse = 0;
  private shieldBreakPulse = 0;
  private empPulse = 0;
  private blastPulse = 0;
  private punchX = 0;
  private punchY = 0;
  private readonly postFrame: PostFXFrame = {
    flash: 0,
    damage: 0,
    speed: 0,
    shieldHit: 0,
    shieldBreak: 0,
    emp: 0,
    blast: 0,
    hitPunchX: 0,
    hitPunchY: 0,
  };
  private controlsShown = false;
  private prevLocalAlive = true;
  private prevReloading = false;
  private prevWeapon: WeaponId | null = null;
  private prevVehicleId: string | null = null;
  private vehicleAudioActive = false;
  private prevPhase: GameSnapshot['phase'] | null = null;
  private effectiveZoomed = false;

  // Timing.
  private lastCountdownSec = -1;
  private countdownClearAt = 0;
  private muzzleUntil = 0;
  private crosshairBloom = 0;
  private lastLocalShotPerf = -10000;
  private urgent = false;
  private fps = 60;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private shadowTick = 0;
  private shadowDirty = true;
  private renderScale = 1;
  private perfAccum = 0;
  private perfFrames = 0;
  private perfSlowWindows = 0;
  private perfFastWindows = 0;
  private perfCooldown = 0;
  private perfDownscalePause = 0;
  private perfEvalActive = false;
  private perfEvalPrevScale = 1;
  private perfEvalBaseline = 0;
  private readonly remotePushScratch: CircleHit = { x: 0, z: 0, hit: false };
  private radarAccum = 0;
  private toastUntil = 0;
  private lastHurtSfx = -10000;
  private lastHitSfx = -10000;

  // Bound handlers.
  private onKeyDownBound = (e: KeyboardEvent) => this.onKeyDown(e);
  private onKeyUpBound = (e: KeyboardEvent) => this.onKeyUp(e);
  private onMouseMoveBound = (e: MouseEvent) => this.onMouseMove(e);
  private onMouseDownBound = (e: MouseEvent) => this.onMouseDown(e);
  private onMouseUpBound = (e: MouseEvent) => this.onMouseUp(e);
  private onWheelBound = (e: WheelEvent) => this.onWheel(e);
  private onContextBound = (e: Event) => e.preventDefault();
  private onPointerLockBound = () => this.onPointerLockChange();
  private onBlurBound = () => this.onWindowBlur();
  private onResizeBound = () => this.resize();
  private onTouchDownBound = (e: PointerEvent) => this.onTouchPointerDown(e);
  private onTouchMoveBound = (e: PointerEvent) => this.onTouchPointerMove(e);
  private onTouchUpBound = (e: PointerEvent) => this.onTouchPointerUp(e);

  constructor(container: HTMLElement, settings: GameSettings, profile: PlayerProfile, callbacks: EngineCallbacks) {
    this.container = container;
    const playerCfg = TUNING_CONFIG.player;
    const baseFov = clamp(settings.fov > 0 ? settings.fov : playerCfg.defaultFov, playerCfg.minFov, playerCfg.maxFov);
    this.settings = { ...settings, fov: baseFov };
    this.factory = new ModelFactory(this.settings.quality);
    this.profile = { ...profile };
    this.callbacks = callbacks;
    this.keybinds = resolveKeybinds(settings.keybinds);
    this.buildKeybindMap();
    this.camera = new THREE.PerspectiveCamera(baseFov, 16 / 9, 0.07, 720);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
    this.camera.add(this.viewGroup);
    this.viewGroup.visible = false;

    this.audio = new SoundSystem(settings);
    this.hud = new Hud(container, {
      onEnterBattle: () => this.enterBattle(),
      onResume: () => this.resumeBattle(),
      onLeave: () => this.leaveMatch(),
      onToggleMute: (id) => this.callbacks.onToggleMute?.(id),
      onReportPlayer: (id) => this.callbacks.onReportPlayer?.(id),
      onKickPlayer: (id) => this.callbacks.onKickPlayer?.(id),
    });
    this.hud.setFpsVisible(settings.showFps);
    this.hud.setKeybinds({
      forward: formatKeyLabel(this.keybinds.forward),
      backward: formatKeyLabel(this.keybinds.backward),
      left: formatKeyLabel(this.keybinds.left),
      right: formatKeyLabel(this.keybinds.right),
      jump: formatKeyLabel(this.keybinds.jump),
      crouch: formatKeyLabel(this.keybinds.crouch),
      sprint: formatKeyLabel(this.keybinds.sprint),
      reload: formatKeyLabel(this.keybinds.reload),
      melee: formatKeyLabel(this.keybinds.melee),
      interact: formatKeyLabel(this.keybinds.interact),
      shield: formatKeyLabel(this.keybinds.shield),
      drop: formatKeyLabel(this.keybinds.drop),
      frag: formatKeyLabel(this.keybinds.frag),
      plasma: formatKeyLabel(this.keybinds.plasma),
      scoreboard: formatKeyLabel(this.keybinds.scoreboard),
    });
    if (callbacks.initialSafety) this.setSafetyState(callbacks.initialSafety);
    this.hud.setTouchControls(shouldShowTouchControls(settings));
    this.setupTouchControls();
    this.shieldFx = new ShieldFeedback(container);
    this.weaponFx = new WeaponVisualFX(this.settings.quality);
    this.fovSpring.snap(baseFov);

    // Muzzle flash and light (soft sprite planes, so the flash glows instead of showing a hard quad).
    const flashColor = '#ffe4a8';
    const flashSprites: [THREE.Texture, string, number][] = [
      [makeSoftSprite('muzzle', 64), '#fff0cf', 0.24],
      [makeSoftSprite('glow', 64), flashColor, 0.34],
    ];
    for (let i = 0; i < flashSprites.length; i++) {
      const [map, color, size] = flashSprites[i];
      const mat = new THREE.MeshBasicMaterial({
        map,
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
      plane.rotation.z = i * (Math.PI / 4);
      plane.rotation.x = i === 0 ? 0 : Math.PI / 2;
      plane.renderOrder = 20;
      this.muzzleFlashMats.push(mat);
      this.muzzleFlash.add(plane);
    }
    const flashCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.035, 8, 6),
      new THREE.MeshBasicMaterial({ color: '#fff6d8', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false }),
    );
    flashCore.renderOrder = 21;
    this.muzzleFlash.add(flashCore);
    this.muzzleFlash.visible = false;
    this.viewGroup.add(this.muzzleFlash);
    this.muzzleLight.intensity = 0;
    this.scene.add(this.muzzleLight);

    // Renderer.
    try {
      const renderer = new THREE.WebGLRenderer({ antialias: settings.quality !== 'low', powerPreference: 'high-performance', alpha: false });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.04;
      renderer.shadowMap.enabled = settings.quality !== 'low';
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      // Shadow maps refresh every second rendered frame instead of doubling every geometry pass.
      renderer.shadowMap.autoUpdate = false;
      renderer.domElement.className = 'bu-canvas';
      renderer.domElement.setAttribute('aria-label', 'BLACK UMBRA game view');
      container.appendChild(renderer.domElement);
      this.renderer = renderer;
    } catch {
      this.renderer = null;
      this.hud.setFatal('WebGL could not start. Enable hardware acceleration or use a WebGL-capable browser.');
      return;
    }

    this.resize();
    this.renderer.domElement.addEventListener('click', () => {
      if (!this.locked && !this.fallbackActive && !this.ended && this.snapshot && !this.briefingOpen && !this.paused) this.requestPointer();
    });
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    document.addEventListener('mousemove', this.onMouseMoveBound);
    document.addEventListener('mousedown', this.onMouseDownBound);
    window.addEventListener('mouseup', this.onMouseUpBound);
    window.addEventListener('wheel', this.onWheelBound, { passive: false });
    window.addEventListener('contextmenu', this.onContextBound);
    document.addEventListener('pointerlockchange', this.onPointerLockBound);
    document.addEventListener('visibilitychange', this.onBlurBound);
    window.addEventListener('blur', this.onBlurBound);
    window.addEventListener('resize', this.onResizeBound);
    if (this.touchRoot) {
      this.touchRoot.addEventListener('pointerdown', this.onTouchDownBound);
      this.touchRoot.addEventListener('pointermove', this.onTouchMoveBound);
      this.touchRoot.addEventListener('pointerup', this.onTouchUpBound);
      this.touchRoot.addEventListener('pointercancel', this.onTouchUpBound);
      this.touchRoot.addEventListener('lostpointercapture', this.onTouchUpBound);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(container);
    }

    this.lastFrameMs = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  // =========================================================================
  // Public API
  // =========================================================================

  /** Update the pause-menu roster used for mute, report and host kick controls. */
  setSafetyState(state: EngineSafetyState): void {
    this.hud.setSafetyState({
      selfId: state.selfId,
      hostId: state.hostId,
      members: state.members ?? [],
      mutedIds: state.mutedIds ?? [],
    });
  }

  pushSnapshot(snapshot: GameSnapshot): void {
    if (this.disposed || !this.renderer) return;
    const first = this.snapshot === null;
    const rawOffset = snapshot.serverTime - Date.now();
    if (this.serverOffset === null) this.serverOffset = rawOffset;
    else this.serverOffset += (rawOffset - this.serverOffset) * 0.1;
    const now = this.serverNow();

    const prevLocal = this.local;
    const prevSnapshot = this.snapshot;
    this.snapshot = snapshot;
    this.mode = snapshot.mode;
    this.local = snapshot.players.find((p) => p.id === snapshot.youId) ?? null;
    this.prevPhase = prevSnapshot?.phase ?? null;

    if (first) {
      this.initWorld(snapshot);
      this.hud.setLinking(false);
      this.briefingOpen = true;
      this.hud.setBriefing(true, snapshot);
    } else if (this.briefingOpen) {
      this.hud.setBriefing(true, snapshot);
    }

    this.syncPlayers(snapshot, now);
    this.syncVehicles(snapshot);
    this.fx?.syncSnapshot(snapshot, this.serverOffset ?? 0);
    this.pickups?.sync(snapshot);
    this.objectives?.syncSnapshot(snapshot);

    this.handleLocalSnapshot(prevLocal, snapshot, now);
    this.handleEvents(snapshot, now);
    this.handlePhase(snapshot, now);

    this.hud.setSnapshot(snapshot, now);
    this.radarAccum = 0;
  }

  releasePointer(): void {
    this.suppressPause = true;
    this.fallbackActive = false;
    this.clearInputs();
    this.sendNeutral();
    this.hud.setBriefing(false);
    this.hud.setLocked(false);
    this.briefingOpen = false;
    this.setPausedState(false);
    const canvas = this.renderer?.domElement;
    if (canvas && document.pointerLockElement === canvas) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore.
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.paused) {
      this.paused = false;
      this.hud.setPaused(false);
      this.callbacks.onPauseChange?.(false);
    }
    cancelAnimationFrame(this.raf);
    this.audio.vehicleStop();
    this.vehicleAudioActive = false;
    this.audio.dispose();
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    document.removeEventListener('mousemove', this.onMouseMoveBound);
    document.removeEventListener('mousedown', this.onMouseDownBound);
    window.removeEventListener('mouseup', this.onMouseUpBound);
    window.removeEventListener('wheel', this.onWheelBound);
    window.removeEventListener('contextmenu', this.onContextBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockBound);
    document.removeEventListener('visibilitychange', this.onBlurBound);
    window.removeEventListener('blur', this.onBlurBound);
    window.removeEventListener('resize', this.onResizeBound);
    if (this.touchRoot) {
      this.touchRoot.removeEventListener('pointerdown', this.onTouchDownBound);
      this.touchRoot.removeEventListener('pointermove', this.onTouchMoveBound);
      this.touchRoot.removeEventListener('pointerup', this.onTouchUpBound);
      this.touchRoot.removeEventListener('pointercancel', this.onTouchUpBound);
      this.touchRoot.removeEventListener('lostpointercapture', this.onTouchUpBound);
      this.touchRoot = null;
      this.touchStickEl = null;
      this.touchKnobEl = null;
    }
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    if (this.renderer && document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore.
      }
    }
    for (const r of this.runners.values()) r.model.dispose();
    this.runners.clear();
    for (const v of this.vehicles.values()) {
      disposeModelGeometry(v.model.group);
      v.model.group.removeFromParent();
    }
    this.vehicles.clear();
    this.fx?.dispose();
    this.pickups?.dispose();
    this.objectives?.dispose();
    this.ballistics?.dispose();
    this.ballistics = null;
    this.weaponFx.dispose();
    this.rig.dispose();
    this.teardownPostFX();
    this.world?.dispose();
    this.shieldFx.dispose();
    this.hud.dispose();
    for (const vm of this.viewModels.values()) {
      disposeModelGeometry(vm.group);
      vm.group.removeFromParent();
    }
    this.viewModels.clear();
    this.muzzleFlashMats.forEach((m) => m.dispose());
    this.muzzleFlash.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      }
    });
    this.factory.dispose();
    this.scene.clear();
    if (this.renderer) {
      try {
        this.renderer.dispose();
        this.renderer.forceContextLoss();
      } catch {
        // Ignore.
      }
      this.renderer.domElement.remove();
      this.renderer = null;
    }
  }

  // =========================================================================
  // Initialization
  // =========================================================================

  private initWorld(snapshot: GameSnapshot): void {
    this.map = resolveMap(snapshot.settings.mapId, snapshot.settings.customMap);
    if (!this.renderer) return;
    this.resetDynamicResolution();
    this.applyRenderPixelRatio();
    this.world = new World(this.scene, this.map, this.settings.quality, this.renderOverrides());
    this.shadowDirty = true;
    this.setupPostFX();
    this.hud.setBases(this.map.bases);
    this.fx = new FxSystem(this.scene, this.factory, this.settings.quality);
    this.fx.setServerOffset(this.serverOffset ?? 0);
    this.fx.onBlast = (strength, x, y, z) => {
      const d = Math.hypot(this.camera.position.x - x, this.camera.position.y - y, this.camera.position.z - z);
      const near = clamp(1 - d / 20, 0, 1);
      if (near > 0.04) this.blastPulse = Math.max(this.blastPulse, strength * near);
    };
    this.ballistics = new BallisticSystem(this.scene);
    this.ballistics.onImpact = (x, y, z, hitPlayer) => {
      if (hitPlayer || !this.fx) return;
      const theme = this.map?.theme ?? 'canyon';
      const mapId = this.map?.id ?? '';
      // Wet dockyard floors (Harbor Zero and dock maps) splash water on low impacts.
      const wetDock = mapId === 'harbor_zero' || mapId === 'iron_harbor' || mapId === 'ironclad_dockyard';
      const mat = wetDock && y < 0.75 ? 'water' : theme === 'frost' ? 'snow' : theme === 'forge' ? 'metal' : 'concrete';
      this.fx.impact({ x, y, z }, '#ffd9a0', 3, mat);
    };
    this.ballistics.onShellBounce = (x, y, z) => {
      this.audio.shellBounceAt(x, y, z, performance.now());
    };
    this.moveCtx.colliders = this.map.colliders;
    this.moveCtx.halfSize = this.map.halfSize;
    this.moveCtx.speedMultiplier = 1;
    this.moveCtx.ramps = this.map.ramps;
    this.audio.setAcousticWorld(this.map.colliders, this.map.halfSize);
    this.pickups = new PickupManager(this.scene, this.factory);
    this.objectives = new ObjectiveViews(this.scene, this.factory, this.map.halfSize);
    this.weaponFx.dispose();
    this.weaponFx = new WeaponVisualFX(this.settings.quality);
    for (const id of Object.keys(WEAPONS) as WeaponId[]) {
      const model = createWeaponModel(this.factory, id, 'view');
      model.group.visible = false;
      this.weaponFx.register(this.factory, id, model.group, 'view');
      this.viewModels.set(id, model);
      this.viewGroup.add(model.group);
    }
    const rig = TUNING_CONFIG.weaponRig;
    this.viewGroup.position.set(rig.baseX, rig.baseY, rig.baseZ);
    this.viewGroup.rotation.set(0, rig.baseYaw, 0);
    this.rig.reset();
    this.cameraDip.reset();
    this.fovSpring.snap(this.baseFov());
    this.wallProbeTimer = 0;
    this.wallProbeBlock = 0;
    this.wallProbeTarget = 0;
    const local = snapshot.players.find((p) => p.id === snapshot.youId);
    if (local) {
      this.localYaw = local.yaw;
      this.localPitch = local.pitch;
      resetMoveState(this.pred, local.x, local.y, local.z, true, 0);
      this.prevLocalAlive = local.alive;
    }
  }

  // =========================================================================
  // Post-processing + PBR environment
  // =========================================================================

  /** Ultra-only Settings overrides. Lower tiers ignore these and keep their fixed profiles. */
  private renderOverrides(): RenderOverrides {
    if (this.overridesCache) return this.overridesCache;
    this.overridesCache = this.settings.quality === 'ultra'
      ? {
        shadowMapSize: this.settings.ultraShadowResolution,
        volumetric: this.settings.ultraVolumetrics,
        maxPixelRatio: this.settings.ultraResolutionScale,
      }
      : {};
    return this.overridesCache;
  }

  private currentPixelRatio(): number {
    const profile = resolveRenderProfile(this.settings.quality, undefined, undefined, this.renderOverrides());
    const cap = profile.maxPixelRatio;
    const dpr = window.devicePixelRatio || 1;
    if (profile.ultra) {
      // Ultra (GPU Showcase): 1.0x equals device-native pixels (DPR aware), 1.25x/1.5x supersample.
      return ultraPixelRatio(cap, dpr);
    }
    const base = Math.min(dpr, cap);
    return Math.max(0.5, base * this.renderScale);
  }

  /** Apply only the internal render size; CSS layout, camera and shadow maps stay unchanged. */
  private applyRenderPixelRatio(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    const dpr = this.currentPixelRatio();
    renderer.setPixelRatio(dpr);
    renderer.setSize(this.viewW, this.viewH, false);
    this.postfx?.setSize(this.viewW, this.viewH, dpr);
  }

  private clearPerfWindow(): void {
    this.perfAccum = 0;
    this.perfFrames = 0;
    this.perfSlowWindows = 0;
    this.perfFastWindows = 0;
    this.perfEvalActive = false;
    this.perfCooldown = 0;
  }

  private resetDynamicResolution(): void {
    this.renderScale = 1;
    this.perfDownscalePause = 0;
    this.perfEvalPrevScale = 1;
    this.perfEvalBaseline = 0;
    this.clearPerfWindow();
  }

  /**
   * Dynamic resolution: trade internal pixels for frame rate only when sustained
   * real frame time is slow. Two slow windows are required per step, changes are
   * throttled, and a downscale that does not improve frame time is reverted.
   */
  private updateDynamicResolution(rawDt: number, active: boolean): void {
    if (!active || this.briefingOpen || document.hidden) {
      this.clearPerfWindow();
      return;
    }
    const profile = resolveRenderProfile(this.settings.quality, undefined, undefined, this.renderOverrides());
    if (profile.ultra) {
      // Ultra pins the internal resolution at native or above (floor 1.0x).
      this.renderScale = 1;
      this.clearPerfWindow();
      return;
    }
    // Ignore multi-second pauses (hidden tab, OS stall) instead of treating them as load.
    if (!(rawDt > 0) || rawDt > PERF_MAX_SAMPLE_SECONDS) {
      this.perfAccum = 0;
      this.perfFrames = 0;
      this.perfSlowWindows = 0;
      this.perfFastWindows = 0;
      return;
    }
    const sample = Math.min(1, rawDt);
    if (this.perfCooldown > 0) this.perfCooldown = Math.max(0, this.perfCooldown - sample);
    if (this.perfDownscalePause > 0) this.perfDownscalePause = Math.max(0, this.perfDownscalePause - sample);
    this.perfAccum += sample;
    this.perfFrames++;
    if (this.perfAccum < PERF_WINDOW_SECONDS) return;
    const avg = this.perfAccum / this.perfFrames;
    this.perfAccum = 0;
    this.perfFrames = 0;

    // Measure the window after a downscale step. If lower resolution did not help
    // (30 Hz refresh cap or CPU-bound frame), restore the previous scale and pause trials.
    if (this.perfEvalActive) {
      this.perfEvalActive = false;
      const gain = this.perfEvalBaseline > 0 ? (this.perfEvalBaseline - avg) / this.perfEvalBaseline : 0;
      if (gain < PERF_EVAL_MIN_GAIN) {
        this.renderScale = this.perfEvalPrevScale;
        this.perfDownscalePause = PERF_DOWNSCALE_PAUSE_SECONDS;
        this.perfSlowWindows = 0;
        this.perfFastWindows = 0;
        this.perfCooldown = PERF_CHANGE_COOLDOWN_SECONDS;
        this.applyRenderPixelRatio();
        return;
      }
    }

    const canChange = this.perfCooldown <= 0;
    if (avg > PERF_SLOW_FRAME_SECONDS && this.renderScale > MIN_RENDER_SCALE + 0.001) {
      this.perfFastWindows = 0;
      if (this.perfDownscalePause > 0) {
        this.perfSlowWindows = 0;
      } else {
        this.perfSlowWindows++;
        if (this.perfSlowWindows >= PERF_SLOW_WINDOWS_TO_DROP && canChange) {
          const prev = this.renderScale;
          const next = Math.max(MIN_RENDER_SCALE, Math.round((this.renderScale - RENDER_SCALE_DOWN_STEP) * 100) / 100);
          if (next < prev - 0.001) {
            this.renderScale = next;
            this.perfSlowWindows = 0;
            this.perfCooldown = PERF_CHANGE_COOLDOWN_SECONDS;
            this.perfEvalActive = true;
            this.perfEvalPrevScale = prev;
            this.perfEvalBaseline = avg;
            this.applyRenderPixelRatio();
          }
        }
      }
    } else if (avg < PERF_FAST_FRAME_SECONDS && this.renderScale < 0.999) {
      this.perfFastWindows++;
      this.perfSlowWindows = 0;
      if (this.perfFastWindows >= PERF_FAST_WINDOWS_TO_RAISE && canChange) {
        this.renderScale = Math.min(1, Math.round((this.renderScale + RENDER_SCALE_UP_STEP) * 100) / 100);
        this.perfFastWindows = 0;
        this.perfSlowWindows = 0;
        this.perfCooldown = PERF_CHANGE_COOLDOWN_SECONDS;
        this.applyRenderPixelRatio();
      }
    } else {
      this.perfSlowWindows = 0;
      this.perfFastWindows = 0;
    }
  }

  private setupPostFX(): void {
    if (!this.renderer || !this.map) return;
    this.teardownPostFX();
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, {
      quality: this.settings.quality,
      theme: this.map.theme,
      width: this.viewW,
      height: this.viewH,
      pixelRatio: this.currentPixelRatio(),
    });
    const env = createEnvironmentMap(this.renderer, this.map.theme, this.settings.quality);
    if (env) {
      this.envMap = env;
      this.scene.environment = env.texture;
      const pbr = TUNING_CONFIG.pbr;
      const envBase = pbr.envIntensity * (this.settings.quality === 'low' ? 0.85 : 1);
      // Frostline's snow is near-white already; a softer environment keeps it from clipping.
      this.scene.environmentIntensity = this.map.theme === 'frost' ? Math.min(envBase, pbr.envIntensity * 0.72) : envBase;
    }
  }

  private teardownPostFX(): void {
    this.postfx?.dispose();
    this.postfx = null;
    if (this.envMap) {
      if (this.scene.environment === this.envMap.texture) this.scene.environment = null;
      this.envMap.dispose();
      this.envMap = null;
    }
  }

  // =========================================================================
  // Snapshot handling
  // =========================================================================

  private syncPlayers(snapshot: GameSnapshot, now: number): void {
    const seen = this.runnerSeen;
    seen.clear();
    for (const p of snapshot.players) {
      if (p.id === snapshot.youId) continue;
      seen.add(p.id);
      const op = p.operator ?? 'assault';
      let r = this.runners.get(p.id);
      if (r && r.model.operator !== op) {
        r.model.dispose();
        this.runners.delete(p.id);
        r = undefined;
      }
      if (!r) {
        const model = new PlayerModel(
          this.factory,
          { id: p.id, name: p.name, team: p.team, color: p.color, emblem: p.emblem, infected: p.infected, operator: op },
          this.hud.labelsLayer,
        );
        model.root.position.set(p.x, p.y, p.z);
        this.scene.add(model.root);
        r = {
          model,
          samples: [],
          pos: new THREE.Vector3(p.x, p.y, p.z),
          pose: { alive: true, movingSpeed: 0, firing: 0, reloading: false, vehicleId: null, time: 0, pitch: 0, crouching: false, sprinting: false },
          speed: 0,
          firingUntil: 0,
          lookKey: this.lookKey(p),
          weapon: null,
          labelVisible: false,
          current: p,
        };
        this.runners.set(p.id, r);
      }
      const last = r.samples[r.samples.length - 1];
      if (!last || last.t !== snapshot.serverTime) {
        r.samples.push({ t: snapshot.serverTime, s: p });
        if (r.samples.length > 20) r.samples.shift();
      }
      r.current = p;
      const key = this.lookKey(p);
      if (key !== r.lookKey) {
        r.lookKey = key;
        r.model.setLook({ id: p.id, name: p.name, team: p.team, color: p.color, emblem: p.emblem, infected: p.infected, operator: op });
      }
    }
    for (const [id, r] of this.runners) {
      if (!seen.has(id)) {
        r.model.dispose();
        this.runners.delete(id);
      }
    }
    void now;
  }

  private lookKey(p: PlayerSnapshot): string {
    return `${p.team}|${p.color}|${p.emblem}|${p.name}|${p.infected}|${p.operator ?? 'assault'}`;
  }

  private syncVehicles(snapshot: GameSnapshot): void {
    const seen = this.vehicleSeen;
    seen.clear();
    for (const v of snapshot.vehicles) {
      seen.add(v.id);
      const kind: VehicleKind = normalizeVehicleKind(v.kind);
      const y = typeof v.y === 'number' && Number.isFinite(v.y) ? v.y : 0;
      const vy = typeof v.vy === 'number' && Number.isFinite(v.vy) ? v.vy : 0;
      const pitch = typeof v.pitch === 'number' && Number.isFinite(v.pitch) ? v.pitch : 0;
      const turretYaw = typeof v.turretYaw === 'number' && Number.isFinite(v.turretYaw) ? normalizeAngle(v.turretYaw) : 0;
      const turretPitch = typeof v.turretPitch === 'number' && Number.isFinite(v.turretPitch) ? v.turretPitch : 0;
      let r = this.vehicles.get(v.id);
      const isNewVehicle = !r;
      const wasDestroyed = r ? r.current.destroyedAt !== null || r.current.health <= 0 : false;
      const nowDestroyed = v.destroyedAt !== null || v.health <= 0;
      if (!r) {
        const model = createVehicleModel(kind, this.factory);
        this.scene.add(model.group);
        const cones = BOOST_CONE_SPECS[kind] ?? BOOST_CONE_SPECS.raider;
        for (let i = 0; i < cones.length; i++) {
          const c = cones[i];
          this.fx?.attachBoostCone(`${v.id}:${i}`, v.id, model.group, c.x, c.y, c.z, c.w, c.l);
        }
        r = {
          id: v.id,
          model,
          kind,
          samples: [],
          x: v.x,
          y,
          z: v.z,
          vy,
          pitch,
          yaw: v.yaw,
          yawVel: v.yawVel,
          vx: v.vx,
          vz: v.vz,
          speed: v.speed,
          steer: v.steer,
          boost: v.boost,
          health: v.health,
          maxHealth: v.maxHealth,
          wheelSpin: v.wheelSpin,
          driverId: v.driverId,
          turretYaw,
          turretPitch,
          turretAimYaw: turretYaw,
          turretAimPitch: turretPitch,
          smokeTimer: 0,
          boostTimer: 0,
          grounded: true,
          rampPitch: 0,
          rampRoll: 0,
          current: v,
        };
        this.vehicles.set(v.id, r);
      }
      const last = r.samples[r.samples.length - 1];
      if (!last || last.t !== snapshot.serverTime) {
        // A destroyed vehicle that respawns, or any large server teleport, must snap to
        // the new pose instead of gliding through the map between old and new samples.
        const justRespawned = r.current.health <= 0 && v.health > 0;
        const jumped = Math.hypot(v.x - r.x, v.z - r.z) > 6;
        if (justRespawned || jumped) r.samples.length = 0;
        r.samples.push({
          t: snapshot.serverTime,
          kind,
          x: v.x,
          y,
          z: v.z,
          vy,
          pitch,
          yaw: v.yaw,
          yawVel: v.yawVel,
          vx: v.vx,
          vz: v.vz,
          speed: v.speed,
          steer: v.steer,
          boost: v.boost,
          health: v.health,
          wheelSpin: v.wheelSpin,
          driverId: v.driverId,
          turretYaw,
          turretPitch,
        });
        if (r.samples.length > 20) r.samples.shift();
      }
      r.current = v;
      r.maxHealth = v.maxHealth;
      if (!isNewVehicle) {
        if (!wasDestroyed && nowDestroyed) this.handleVehicleDestroyed(r, v);
        else if (wasDestroyed && !nowDestroyed) this.handleVehicleRespawned(r, v);
      }
    }
    for (const [id, r] of this.vehicles) {
      if (!seen.has(id)) {
        this.fx?.detachBoostCones(id);
        disposeModelGeometry(r.model.group);
        r.model.group.removeFromParent();
        this.vehicles.delete(id);
      }
    }
  }

  /** Feed line + wreck alert cue when a vehicle is destroyed. */
  private handleVehicleDestroyed(r: VehicleRunner, v: VehicleSnapshot): void {
    this.hud.addVehicleFeed(r.kind, 'destroyed');
    const dist = this.camera.position.distanceTo(_a.set(v.x, v.y + 1, v.z));
    const near = clamp(1 - dist / 55, 0, 1);
    if (near > 0.04) this.audio.vehicleDestroyedCue(near);
  }

  /** Feed line + rebuild cue when a wrecked vehicle returns at its spawn pad. */
  private handleVehicleRespawned(r: VehicleRunner, v: VehicleSnapshot): void {
    r.grounded = true;
    r.rampPitch = 0;
    r.rampRoll = 0;
    r.model.group.rotation.x = 0;
    r.model.group.rotation.z = 0;
    this.hud.addVehicleFeed(r.kind, 'respawned');
    const dist = this.camera.position.distanceTo(_a.set(v.x, v.y + 1, v.z));
    const near = clamp(1 - dist / 55, 0, 1);
    if (near > 0.04) this.audio.vehicleRespawnCue(near);
  }

  private handleLocalSnapshot(prevLocal: PlayerSnapshot | null, snapshot: GameSnapshot, now: number): void {
    const local = this.local;
    if (!local) return;
    const wasAlive = this.prevLocalAlive;
    const justExitedVehicle = Boolean(prevLocal?.vehicleId && !local.vehicleId);
    if (local.alive && !wasAlive) {
      // Respawn: reset camera, procedural weapon rig and shared movement state.
      resetMoveState(this.pred, local.x, local.y, local.z, true, 0);
      this.localYaw = local.yaw;
      this.localPitch = 0;
      this.vehiclePitch = 0.04;
      this.vehicleMouseSteer = 0;
      this.vehicleTurretAim = 0;
      this.vehicleRoll = 0;
      this.vehicleCamReady = false;
      this.vehicleLookCeil = Infinity;
      this.cameraDip.reset();
      this.fovSpring.snap(this.baseFov());
      this.rig.reset();
      this.punchX = 0;
      this.punchY = 0;
      this.shieldHitPulse = 0;
      this.shieldBreakPulse = 0;
      this.empPulse = 0;
      this.blastPulse = 0;
    } else if (local.alive) {
      if (!local.vehicleId) {
        if (justExitedVehicle) {
          resetMoveState(this.pred, local.x, local.y, local.z, local.onGround ?? local.y <= 0.02, local.vy ?? 0);
          this.rig.reset();
          this.triggerLandingDip(3.8);
        }
        const ex = local.x - this.pred.x;
        const ez = local.z - this.pred.z;
        const err = Math.hypot(ex, ez);
        if (err > 2.2) {
          // Large desync (respawn/teleport/knockback): snap to the authoritative state.
          resetMoveState(this.pred, local.x, local.y, local.z, local.onGround ?? local.y <= 0.02, local.vy ?? 0);
        } else if (err > 0.95) {
          // Soft reconciliation: ease toward the server without touching vertical/platform state.
          this.pred.x += ex * 0.28;
          this.pred.z += ez * 0.28;
        }
        if (Math.abs(this.pred.y - local.y) > 1.4) {
          this.pred.y = local.y;
          this.pred.vy = local.vy ?? 0;
          this.pred.onGround = local.onGround ?? local.y <= 0.02;
        }
      } else {
        // In a vehicle: keep predicted camera pivot near the vehicle for a clean exit.
        const v = this.vehicles.get(local.vehicleId);
        if (v) {
          this.pred.x = v.x;
          this.pred.z = v.z;
          this.pred.y = v.y;
          this.pred.vx = 0;
          this.pred.vy = 0;
          this.pred.vz = 0;
          this.pred.onGround = true;
        }
      }
    }
    this.prevLocalAlive = local.alive;

    // Sound transitions.
    const justRespawned = local.alive && !wasAlive;
    if (local.reloading && !this.prevReloading) {
      this.audio.reload(WEAPONS[local.weapon].reloadTime);
    }
    this.prevReloading = local.reloading;
    if (prevLocal && !justRespawned && prevLocal.alive && local.alive && prevLocal.weapon !== local.weapon) {
      this.audio.swap();
      this.rig.resetCameraKick();
    }
    if (local.vehicleId && !this.prevVehicleId) {
      this.vehiclePitch = 0.04;
      this.vehicleMouseSteer = 0;
      this.vehicleTurretAim = 0;
      this.vehicleRoll = 0;
      this.vehicleCamReady = false;
      this.vehicleLookCeil = Infinity;
      const yaw = this.vehicles.get(local.vehicleId)?.yaw ?? local.yaw;
      this.vehicleCamYaw = yaw;
      this.localYaw = yaw;
      this.audio.vehicleStart();
      this.vehicleAudioActive = true;
      this.rig.reset();
    } else if (!local.vehicleId && this.prevVehicleId) {
      this.vehicleMouseSteer = 0;
      this.vehicleTurretAim = 0;
      this.vehicleRoll = 0;
      this.vehicleCamReady = false;
      this.vehicleLookCeil = Infinity;
      this.audio.vehicleStop();
      this.vehicleAudioActive = false;
    }
    this.prevVehicleId = local.vehicleId;

    // Track revealed enemies.
    for (const [id, until] of this.revealed) {
      if (until < now) this.revealed.delete(id);
    }
  }

  private handlePhase(snapshot: GameSnapshot, now: number): void {
    const prev = this.phase;
    if (prev === 'countdown' && snapshot.phase === 'playing') {
      this.hud.setCountdown('FIGHT', true);
      if (this.audio.ready) this.audio.countdownBeep(true);
      this.countdownClearAt = performance.now() + 1100;
      this.lastCountdownSec = -1;
    }
    this.phase = snapshot.phase;
    if (snapshot.phase === 'ended' && !this.ended) {
      this.finishMatch();
    }
    if (snapshot.phase === 'playing' && !this.controlsShown && this.inputLive()) {
      this.controlsShown = true;
      this.hud.showControlsHint();
    }
    void now;
  }

  private finishMatch(): void {
    this.ended = true;
    this.fallbackActive = false;
    this.suppressPause = true;
    this.clearInputs();
    this.sendNeutral();
    this.audio.setUrgent(false);
    this.urgent = false;
    this.audio.vehicleStop();
    this.vehicleAudioActive = false;
    this.hud.setCountdown(null);
    this.hud.setScoreboardVisible(false);
    this.scoreboardShown = false;
    this.hud.setBriefing(false);
    this.hud.setLocked(false);
    this.briefingOpen = false;
    this.setPausedState(false);
    if (this.renderer && document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore.
      }
    }
  }

  // =========================================================================
  // Events
  // =========================================================================

  private handleEvents(snapshot: GameSnapshot, now: number): void {
    if (!snapshot.events.length) return;
    const sorted = snapshot.events.slice().sort((a, b) => a.id - b.id);
    for (const ev of sorted) {
      if (ev.id <= this.lastEventId) continue;
      this.lastEventId = ev.id;
      try {
        this.handleEvent(ev, snapshot, now);
      } catch (err) {
        // Never let a malformed event break the render loop.
        console.warn('[BLACK UMBRA] event error', ev.type, err);
      }
    }
  }

  private handleEvent(ev: GameEvent, snapshot: GameSnapshot, now: number): void {
    const youId = snapshot.youId;
    const fx = this.fx;
    switch (ev.type) {
      case 'shot': {
        const local = ev.playerId === youId;
        const def = WEAPONS[ev.weapon];
        const nowPerf = performance.now();
        if (local) {
          this.lastLocalShotPerf = nowPerf;
          // Multi-stage recoil: snappy viewmodel kick here, bounded camera kick inside the rig.
          this.rig.addShot(ev.weapon, !this.local?.vehicleId);
          this.weaponFx.onShot(ev.weapon);
          this.muzzleUntil = nowPerf + 65;
          if (this.local?.vehicleId) this.shake = Math.min(1, this.shake + 0.1);
        } else {
          const r = this.runners.get(ev.playerId);
          if (r) r.firingUntil = nowPerf + 140;
        }
        if (local && ev.hit && ev.targetId && !snapshot.players.some((p) => p.id === ev.targetId)) {
          // Vehicle hit (trace target is a vehicle id, not a player).
          this.hud.hitmarker('hit');
          if (nowPerf - this.lastHitSfx > 45) {
            this.lastHitSfx = nowPerf;
            this.audio.hitmarker('hit');
          }
        }
        // Visual rounds: hitscan shots become fast travelling pooled tracers.
        // Sniper bolt and rocket projectiles are drawn from authoritative snapshots by FxSystem.
        const dir = new THREE.Vector3(ev.dir[0], ev.dir[1], ev.dir[2]);
        if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
        dir.normalize();
        const end = this.computeShotEnd(ev, dir, snapshot);
        const origin = new THREE.Vector3(ev.origin[0], ev.origin[1], ev.origin[2]);
        let from = origin;
        if (local) {
          from = this.localShotOrigin(ev.weapon, origin, dir);
          if (ev.weapon === 'rocket') from.addScaledVector(dir, 0.8);
        }
        if (ev.weapon !== 'rocket' && ev.weapon !== 'voidblade' && ev.weapon !== 'sniper' && ev.weapon !== 'gl') {
          this.ballistics?.onShot(ev.weapon, def.tracer, from, end, dir, Boolean(ev.hit && ev.targetId), local);
        }
        if (ev.weapon !== 'voidblade') {
          const lightDist = this.camera.position.distanceTo(from);
          if (local || lightDist < 26) {
            this.muzzleLight.position.copy(from);
            this.muzzleLight.intensity = local ? 3.2 : Math.max(0.8, 2.2 * (1 - lightDist / 26));
          }
        }
        // Spatial audio: occlusion, distance attenuation and supersonic whiz live in SoundSystem.
        this.audio.shotAt(ev.weapon, local, ev.origin, nowPerf);
        this.audio.bulletWhiz(ev.origin, ev.dir, ev.weapon, local, nowPerf);
        if (ev.playerId !== youId) {
          this.revealed.set(ev.playerId, now + 1500);
        }
        break;
      }
      case 'missile': {
        const local = ev.playerId === youId;
        const nowPerf = performance.now();
        if (local) {
          this.lastLocalShotPerf = nowPerf;
          this.muzzleUntil = nowPerf + 80;
          this.rig.addShot('rocket', !this.local?.vehicleId);
          this.shake = Math.min(1, this.shake + 0.14);
        } else {
          const r = this.runners.get(ev.playerId);
          if (r) r.firingUntil = nowPerf + 160;
        }
        const mDist = this.camera.position.distanceTo(_a.set(ev.origin[0], ev.origin[1], ev.origin[2]));
        if (local || mDist < 34) {
          this.muzzleLight.position.set(ev.origin[0], ev.origin[1], ev.origin[2]);
          this.muzzleLight.intensity = local ? 4.2 : 2.6;
        }
        this.audio.shotAt('rocket', local, ev.origin, nowPerf);
        if (ev.playerId !== youId) {
          this.revealed.set(ev.playerId, now + 1500);
        }
        break;
      }
      case 'moab': {
        const local = ev.playerId === youId;
        const nowPerf = performance.now();
        if (local) {
          this.lastLocalShotPerf = nowPerf;
          this.muzzleUntil = nowPerf + 120;
          this.rig.addShot('rocket', !this.local?.vehicleId);
          this.shake = Math.min(1.3, this.shake + 0.24);
          this.hud.popup('M.O.A.B. RELEASED');
        } else {
          const r = this.runners.get(ev.playerId);
          if (r) r.firingUntil = nowPerf + 220;
        }
        const moabDist = this.camera.position.distanceTo(_a.set(ev.origin[0], ev.origin[1], ev.origin[2]));
        if (local || moabDist < 140) {
          this.audio.moabLaunch(ev.origin[0], ev.origin[1], ev.origin[2], nowPerf);
        }
        if (ev.playerId !== youId) {
          this.revealed.set(ev.playerId, now + 2400);
        }
        break;
      }
      case 'hit': {
        const target = this.runners.get(ev.target);
        const targetPos = this.entityPos(ev.target);
        const col = this.teamColor(target?.current.team ?? 'bravo');
        if (targetPos && fx) {
          fx.sparks({ x: targetPos.x, y: targetPos.y + 1.2, z: targetPos.z }, col, ev.shieldBroken ? 20 : 6, ev.shieldBroken ? 6.5 : 3.5, 0.35, 6, 0.2);
        }
        if (target) {
          target.model.flashShield();
          target.firingUntil = 0;
        }
        const nowPerf = performance.now();
        if (ev.by === youId) {
          const kind = ev.killed ? 'kill' : ev.shieldBroken ? 'shield' : ev.headshot ? 'head' : 'hit';
          this.hud.hitmarker(kind);
          if (!ev.killed && nowPerf - this.lastHitSfx > 40) {
            this.lastHitSfx = nowPerf;
            this.audio.hitmarker(kind);
          }
          this.revealed.set(ev.target, now + 2400);
          // Tiny downward settle on confirmed hits keeps gunfights tactile without moving aim.
          this.punchY = clamp(this.punchY + 0.05, -1.2, 1.2);
          this.shieldHitPulse = Math.min(1.25, this.shieldHitPulse + 0.16);
        }
        if (ev.target === youId) {
          this.revealed.set(ev.by, now + 2600);
          this.hud.flashDamage();
          this.shake = Math.min(1, this.shake + clamp(ev.damage / 80, 0.18, 0.6));
          const hitAngle = this.angleTo(ev.by);
          this.hud.damageFrom(hitAngle, ev.damage / 40);
          // Shield flare overlay + post-processing impulses + directional camera punch.
          const loc = this.local;
          this.shieldFx.onHit(ev.damage, ev.shieldBroken, (loc?.shield ?? 0) / Math.max(1, loc?.maxShield ?? 1), hitAngle);
          this.shieldHitPulse = Math.min(1.35, this.shieldHitPulse + clamp(ev.damage / 38, 0.35, 1));
          if (ev.shieldBroken) this.shieldBreakPulse = 1;
          const punch = clamp(ev.damage / 60, 0.22, 0.9);
          this.punchX = clamp(this.punchX + Math.sin(hitAngle) * punch * 0.75, -1.2, 1.2);
          this.punchY = clamp(this.punchY + clamp(ev.damage / 75, 0.2, 0.8) * 0.85, -0.4, 1.2);
          if (nowPerf - this.lastHurtSfx > 55) {
            this.lastHurtSfx = nowPerf;
            this.audio.hurt();
          }
          if (ev.shieldBroken) {
            this.hud.flashShieldBreak();
            this.audio.shieldBreak();
          }
        }
        if (ev.shieldBroken && targetPos && fx) {
          fx.shieldHit({ x: targetPos.x, y: targetPos.y + 1.15, z: targetPos.z }, col, true);
        }
        break;
      }
      case 'kill': {
        this.hud.addKillFeed(ev, snapshot.players, youId);
        const vpos = this.entityPos(ev.victimId);
        if (vpos && fx) {
          const col = this.teamColor(ev.victimTeam);
          fx.sparks({ x: vpos.x, y: vpos.y + 1.1, z: vpos.z }, col, 18, 6, 0.55, 9, 0.3);
          fx.shockwave({ x: vpos.x, y: 1.0, z: vpos.z }, col, 1.4, 0.4);
        }
        if (ev.killerId === youId) {
          this.audio.hitmarker('kill');
          const label = ev.headshot ? 'HEADSHOT ELIMINATION' : ev.infected ? 'INFECTION' : 'ELIMINATION';
          this.hud.popup(`+100 ${label}`);
        } else if (ev.victimId === youId) {
          this.hud.popup(ev.infected ? 'YOU WERE INFECTED' : 'YOU WERE ELIMINATED', 'info');
        }
        break;
      }
      case 'explosion': {
        const pos = { x: ev.x, y: Math.max(0.8, ev.y), z: ev.z };
        const isMoab = ev.kind === 'moab';
        const blastColor = isMoab ? '#ffd27a' : ev.kind === 'plasma' ? '#67e8ff' : ev.kind === 'shell' ? '#ff8e38' : ev.kind === 'grenade40' ? '#ffaa50' : '#ff9a4b';
        const dist = Math.hypot(this.camera.position.x - ev.x, this.camera.position.y - pos.y, this.camera.position.z - ev.z);
        const nowPerf = performance.now();
        if (isMoab) {
          // Nuclear-scale mushroom cloud, flash and long shockwave replace the normal blast.
          fx?.moab(pos.x, pos.y, pos.z, ev.radius);
          this.audio.moabAt(ev.x, pos.y, ev.z, nowPerf);
          const closeness = clamp(1 - dist / Math.max(4, ev.radius * 3.6), 0, 1);
          this.empPulse = Math.max(this.empPulse, 0.35 + closeness * 0.65);
          const side = Math.random() < 0.5 ? -1 : 1;
          this.punchX = clamp(this.punchX + side * (0.35 + closeness * 0.75), -1.2, 1.2);
          this.punchY = clamp(this.punchY + 0.4 + closeness * 0.75, -0.4, 1.2);
          this.shake = Math.min(1.5, this.shake + 0.5 + closeness * 0.95);
          break;
        }
        fx?.explosion(pos.x, pos.y, pos.z, ev.radius, blastColor);
        this.audio.explosionAt(ev.x, pos.y, ev.z, nowPerf);
        const closeness = clamp(1 - dist / Math.max(4, ev.radius * 4.2), 0, 1);
        this.empPulse = Math.max(this.empPulse, closeness * 0.92);
        const side = Math.random() < 0.5 ? -1 : 1;
        this.punchX = clamp(this.punchX + side * closeness * 0.65, -1.2, 1.2);
        this.punchY = clamp(this.punchY + closeness * 0.5, -0.4, 1.2);
        this.shake = Math.min(1.3, this.shake + clamp(1 - dist / 26, 0, 0.95));
        break;
      }
      case 'pickup': {
        fx?.impact({ x: ev.x, y: ev.y + 0.9, z: ev.z }, '#eafcff', 9);
        const near = this.camera.position.distanceTo(_a.set(ev.x, ev.y + 1, ev.z)) < 14;
        if (ev.playerId === youId || near) this.audio.pickup();
        if (ev.playerId === youId) {
          const names: Record<string, string> = {
            pulse: WEAPONS.pulse.name.toUpperCase(),
            sidearm: WEAPONS.sidearm.name.toUpperCase(),
            shotgun: WEAPONS.shotgun.name.toUpperCase(),
            sniper: WEAPONS.sniper.name.toUpperCase(),
            rocket: WEAPONS.rocket.name.toUpperCase(),
            voidblade: WEAPONS.voidblade.name.toUpperCase(),
            smg: WEAPONS.smg.name.toUpperCase(),
            dmr: WEAPONS.dmr.name.toUpperCase(),
            lmg: WEAPONS.lmg.name.toUpperCase(),
            gl: WEAPONS.gl.name.toUpperCase(),
            overshield: 'OVERSHIELD',
            grenades: 'GRENADE PACK',
            bubble: 'BUBBLE SHIELD',
          };
          this.hud.popup(names[ev.item] ?? ev.item.toUpperCase(), 'objective');
        }
        break;
      }
      case 'flag': {
        this.audio.flag(ev.action);
        if (ev.x !== undefined && ev.z !== undefined) fx?.shockwave({ x: ev.x, y: 0.8, z: ev.z }, this.teamColor(ev.team), 2.2, 0.5);
        if (ev.playerId === youId) {
          if (ev.action === 'taken') this.hud.popup('FLAG SECURED — RETURN TO BASE', 'objective');
          else if (ev.action === 'captured') this.hud.popup('+1 FLAG CAPTURE', 'objective');
        }
        break;
      }
      case 'ball': {
        if (ev.action === 'scored') this.audio.flag('captured');
        else this.audio.flag(ev.action === 'taken' ? 'taken' : ev.action === 'dropped' ? 'dropped' : 'returned');
        if (ev.playerId === youId) {
          if (ev.action === 'taken') this.hud.popup('SKULL SECURED — HOLD TO SCORE', 'objective');
          else if (ev.action === 'scored') this.hud.popup('+10 SKULL POINTS', 'objective');
        }
        break;
      }
      case 'announce': {
        // The local countdown already displays a big FIGHT banner; don't stack a duplicate.
        if (ev.text.trim().toUpperCase() === 'FIGHT' && this.countdownClearAt > performance.now()) break;
        this.hud.announce(ev.text, ev.subtitle, ev.tone ?? 'info');
        if (ev.tone && ev.tone !== 'info') this.audio.announceTone(ev.tone);
        break;
      }
      case 'spawn': {
        if (ev.playerId === youId) {
          this.audio.spawn();
          fx?.shockwave({ x: ev.x, y: 0.8, z: ev.z }, this.teamColor(this.local?.team ?? 'alpha'), 2.6, 0.55);
          this.hud.setCountdown(null);
        }
        break;
      }
      case 'bubble': {
        const near = this.camera.position.distanceTo(_a.set(ev.x, ev.y, ev.z)) < 24;
        if (ev.ownerId === youId || near) this.audio.bubbleDeploy();
        fx?.shockwave({ x: ev.x, y: 0.7, z: ev.z }, '#66e6ff', ev.radius, 0.55);
        break;
      }
      case 'vehicle': {
        const v = this.vehicles.get(ev.vehicleId);
        if (ev.action === 'destroyed') {
          const vx = v?.x ?? 0;
          const vy = (v?.y ?? 0) + 1.1;
          const vz = v?.z ?? 0;
          fx?.explosion(vx, vy, vz, 6.2, '#ff944a');
          const dist = this.camera.position.distanceTo(_a.set(vx, vy, vz));
          const nowPerf = performance.now();
          this.audio.explosionAt(vx, vy, vz, nowPerf);
          const closeness = clamp(1 - dist / 28, 0, 1);
          this.empPulse = Math.max(this.empPulse, closeness * 0.8);
          const side = Math.random() < 0.5 ? -1 : 1;
          this.punchX = clamp(this.punchX + side * closeness * 0.55, -1.2, 1.2);
          this.punchY = clamp(this.punchY + closeness * 0.4, -0.4, 1.2);
          this.shake = Math.min(1.3, this.shake + clamp(1 - dist / 24, 0, 0.9));
        } else if (ev.playerId === youId) {
          this.audio.swap();
          if (ev.action === 'exit') this.audio.land();
        }
        break;
      }
      case 'melee': {
        const local = ev.playerId === youId;
        const r = local ? null : this.runners.get(ev.playerId);
        const from = r?.pos ?? this.pred;
        const dist = this.camera.position.distanceTo(_a.set(from.x, 1, from.z));
        if (local || dist < 26) this.audio.melee(ev.hit, ev.lunge);
        if (local) this.rig.addShot('voidblade', !this.local?.vehicleId);
        if (ev.hit && r) r.firingUntil = performance.now() + 170;
        break;
      }
      case 'medal': {
        if (ev.playerId === youId) {
          this.hud.medal(ev.label, ev.medal);
          this.audio.announceTone('good');
          this.hud.popup(`MEDAL · ${ev.label.toUpperCase()}  +25 XP`, 'objective');
        }
        break;
      }
      default:
        break;
    }
  }

  private computeShotEnd(ev: Extract<GameEvent, { type: 'shot' }>, dir: THREE.Vector3, snapshot: GameSnapshot): THREE.Vector3 {
    const def = WEAPONS[ev.weapon];
    let maxRange = def.range;
    if (ev.weapon === 'voidblade') maxRange = def.meleeRange;
    const origin = _a.set(ev.origin[0], ev.origin[1], ev.origin[2]);
    let dist = maxRange;
    if (this.map) {
      for (const c of this.map.colliders) {
        const t = rayBoxDistance(
          ev.origin[0], ev.origin[1], ev.origin[2],
          dir.x, dir.y, dir.z,
          c.pos[0] - c.size[0] / 2, c.pos[1] - c.size[1] / 2, c.pos[2] - c.size[2] / 2,
          c.pos[0] + c.size[0] / 2, c.pos[1] + c.size[1] / 2, c.pos[2] + c.size[2] / 2,
        );
        if (t !== null && t > 0.01 && t < dist) dist = t;
      }
      if (dir.y < -1e-5 && ev.origin[1] > 0) {
        const tGround = -ev.origin[1] / dir.y;
        if (tGround > 0.01 && tGround < dist) dist = tGround;
      }
    }
    if (ev.hit && ev.targetId) {
      const tp = this.entityPos(ev.targetId, snapshot);
      if (tp) {
        const d = Math.hypot(tp.x - ev.origin[0], tp.y + 1.15 - ev.origin[1], tp.z - ev.origin[2]);
        if (d > 0.2) dist = Math.max(1.4, Math.min(maxRange + 2, d));
      }
    }
    return new THREE.Vector3().copy(origin).addScaledVector(dir, dist);
  }

  private localShotOrigin(weapon: WeaponId, fallback: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    if (this.local?.vehicleId) {
      // Use the authoritative muzzle origin so twin Skybike tracers start at their own barrels.
      return fallback.clone();
    }
    const vm = this.viewModels.get(weapon);
    if (vm) {
      _c.copy(vm.muzzle);
      _c.z -= 0.08;
      this.viewGroup.localToWorld(_c);
      return _c.clone();
    }
    return this.camera.position.clone().addScaledVector(dir, 0.7);
  }

  private entityPos(id: string, snapshot?: GameSnapshot): { x: number; y: number; z: number } | null {
    if (this.snapshot && id === this.snapshot.youId && this.local) {
      if (this.local.vehicleId) {
        const v = this.vehicles.get(this.local.vehicleId);
        if (v) return { x: v.x, y: v.y + vehicleViewSpec(v.kind).markerHeight, z: v.z };
      }
      return { x: this.pred.x, y: this.pred.y, z: this.pred.z };
    }
    const r = this.runners.get(id);
    if (r) return { x: r.pos.x, y: r.pos.y, z: r.pos.z };
    const veh = this.vehicles.get(id);
    if (veh) return { x: veh.x, y: veh.y + 0.9, z: veh.z };
    const snap = snapshot ?? this.snapshot;
    const p = snap?.players.find((pl) => pl.id === id);
    return p ? { x: p.x, y: p.y, z: p.z } : null;
  }

  private angleTo(attackerId: string): number {
    const p = this.entityPos(attackerId);
    if (!p) return Math.random() * Math.PI * 2;
    const dx = p.x - this.pred.x;
    const dz = p.z - this.pred.z;
    const forwardX = -Math.sin(this.localYaw);
    const forwardZ = -Math.cos(this.localYaw);
    const rightX = Math.cos(this.localYaw);
    const rightZ = -Math.sin(this.localYaw);
    const rf = dx * forwardX + dz * forwardZ;
    const rr = dx * rightX + dz * rightZ;
    return Math.atan2(rr, rf);
  }

  private teamColor(team: Team): string {
    if (this.mode === 'infection') return INFECTION_TEAM_COLORS[team];
    return TEAM_COLORS[team];
  }

  // =========================================================================
  // Pointer lock / overlays / input
  // =========================================================================

  private enterBattle(): void {
    this.audio.ensure();
    this.audio.startMusic();
    this.requestPointer();
  }

  private resumeBattle(): void {
    this.audio.ensure();
    if (this.fallbackActive) {
      this.activateFallback(false);
      return;
    }
    this.setPausedState(false);
    this.audio.startMusic();
    this.requestPointer();
  }

  /** Single place for pause changes so the HUD, React overlay and music stay in sync. */
  private setPausedState(paused: boolean): void {
    const next = Boolean(paused);
    if (next === this.paused) return;
    this.paused = next;
    this.hud.setPaused(next);
    this.callbacks.onPauseChange?.(next);
    if (next) {
      this.audio.stopMusic();
    } else if (this.snapshot && this.renderer && !this.briefingOpen && !this.ended && !this.disposed) {
      this.audio.startMusic();
    }
  }

  private inputLive(): boolean {
    return this.locked || this.fallbackActive;
  }

  /**
   * Free-cursor mode for embedded frames or browsers that reject pointer lock.
   * The player aims by moving the mouse over the game and pauses with Escape.
   */
  private activateFallback(announce: boolean): void {
    this.fallbackActive = true;
    this.hasLockedOnce = true;
    this.briefingOpen = false;
    this.suppressPause = false;
    this.hud.setBriefing(false);
    this.setPausedState(false);
    this.hud.setLocked(true);
    this.audio.ensure();
    this.audio.startMusic();
    if (!this.controlsShown) {
      this.controlsShown = true;
      this.hud.showControlsHint();
    }
    if (announce) {
      this.hud.showLockMessage('FREE-CURSOR MODE — MOVE MOUSE TO AIM. PRESS ESC TO PAUSE.');
    }
    this.sendAccum = 1;
  }

  private toggleFallbackPause(): void {
    if (this.ended || !this.fallbackActive) return;
    const next = !this.paused;
    this.clearInputs();
    this.sendNeutral();
    if (next && this.scoreboardShown) {
      this.scoreboardShown = false;
      this.hud.setScoreboardVisible(false);
    }
    this.setPausedState(next);
  }

  /** Touch PAUSE button: use the same pause state as Escape/free-cursor mode. */
  private pauseFromTouch(): void {
    if (this.ended || this.paused || this.briefingOpen) return;
    this.suppressPause = false;
    this.clearInputs();
    this.sendNeutral();
    if (this.scoreboardShown) {
      this.scoreboardShown = false;
      this.hud.setScoreboardVisible(false);
    }
    if (this.locked) {
      try {
        document.exitPointerLock();
      } catch {
        // The explicit paused state below still opens the menu.
      }
      this.setPausedState(true);
      return;
    }
    this.fallbackActive = true;
    this.hasLockedOnce = true;
    this.hud.setLocked(true);
    this.setPausedState(true);
  }

  private leaveMatch(): void {
    this.suppressPause = true;
    this.clearInputs();
    this.sendNeutral();
    this.audio.vehicleStop();
    this.vehicleAudioActive = false;
    if (this.renderer && document.pointerLockElement === this.renderer.domElement) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore.
      }
    }
    this.callbacks.onExit();
  }

  private requestPointer(): void {
    const canvas = this.renderer?.domElement;
    if (!canvas || this.ended) return;
    try {
      const maybe = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybe && typeof maybe.catch === 'function') {
        maybe.catch(() => this.onPointerLockFail());
      }
    } catch {
      this.onPointerLockFail();
    }
  }

  private onPointerLockFail(): void {
    // Pointer lock can be rejected (embedded frames, unusual browser settings).
    // Fall back to a playable free-cursor mode instead of trapping the player.
    if (!this.ended && this.snapshot) this.activateFallback(true);
  }

  private onPointerLockChange(): void {
    const canvas = this.renderer?.domElement;
    const isLocked = Boolean(canvas && document.pointerLockElement === canvas);
    if (isLocked === this.locked) return;
    this.locked = isLocked;
    if (isLocked) {
      this.fallbackActive = false;
      this.hasLockedOnce = true;
      this.briefingOpen = false;
      this.suppressPause = false;
      this.hud.setBriefing(false);
      this.setPausedState(false);
      this.hud.setLocked(true);
      this.audio.ensure();
      this.audio.startMusic();
      if (!this.controlsShown) {
        this.controlsShown = true;
        this.hud.showControlsHint();
      }
      this.sendAccum = 1;
    } else {
      this.hud.setLocked(false);
      this.clearInputs();
      if (this.scoreboardShown) {
        this.scoreboardShown = false;
        this.hud.setScoreboardVisible(false);
      }
      this.sendNeutral();
      if (!this.ended && !this.suppressPause && this.hasLockedOnce) {
        this.setPausedState(true);
      }
    }
  }

  private onWindowBlur(): void {
    this.clearPerfWindow();
    if (this.inputLive()) {
      this.keys.clear();
      this.rawKeys.clear();
      this.fireHeld = false;
      this.zoomHeld = false;
      this.vehicleMouseSteer = 0;
      this.edges = ZERO_EDGES();
      this.clearPadHeld();
      this.resetTouchState();
      if (this.scoreboardShown) {
        this.scoreboardShown = false;
        this.hud.setScoreboardVisible(false);
      }
      this.sendNeutral();
    }
  }

  private clearInputs(): void {
    this.keys.clear();
    this.rawKeys.clear();
    this.fireHeld = false;
    this.zoomHeld = false;
    this.vehicleMouseSteer = 0;
    this.edges = ZERO_EDGES();
    this.clearPadHeld();
    this.resetTouchState();
  }

  /** Drops held gamepad inputs while keeping the pad and its button edges tracked. */
  private clearPadHeld(): void {
    this.pad.forward = 0;
    this.pad.strafe = 0;
    this.pad.lookX = 0;
    this.pad.lookY = 0;
    this.pad.fire = false;
    this.pad.zoom = false;
    this.pad.jump = false;
    this.pad.crouch = false;
    this.pad.reload = false;
  }

  private resetPadState(): void {
    this.pad.connected = false;
    this.clearPadHeld();
    this.pad.prevInteract = false;
    this.pad.prevMelee = false;
    this.pad.prevEquipment = false;
    this.pad.prevGrenade = false;
    this.pad.prevScore = false;
    this.pad.prevPause = false;
    this.pad.prevSwap = false;
    this.pad.prevDrop = false;
  }

  private isTypingTarget(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
  }

  /** Arrow keys mirror WASD so vehicles and movement work on either layout. */
  private keyAlias(code: string): string {
    if (code === 'ArrowUp') return 'KeyW';
    if (code === 'ArrowDown') return 'KeyS';
    if (code === 'ArrowLeft') return 'KeyA';
    if (code === 'ArrowRight') return 'KeyD';
    return code;
  }

  /** Physical key -> canonical action codes (KeyW forward, KeyR reload, ...). */
  private buildKeybindMap(): void {
    this.bindMap = buildKeybindLookup(this.keybinds);
  }

  private canonicalCodes(raw: string): string[] | null {
    const list = this.bindMap.get(raw);
    return list && list.length > 0 ? list : null;
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (this.disposed || this.isTypingTarget(e)) return;
    const raw = e.code;
    const code = this.keyAlias(raw);
    if (e.metaKey || e.ctrlKey) return;
    if (code === 'Escape') {
      if (this.fallbackActive) {
        e.preventDefault();
        this.toggleFallbackPause();
      } else if (this.locked) {
        // Most browsers release pointer lock before this keydown arrives. If it
        // does reach the page, release lock here so Escape still pauses.
        try {
          document.exitPointerLock();
        } catch {
          // Ignore.
        }
      }
      return;
    }
    if (!this.inputLive()) return;
    if (e.repeat) return;
    const playing = this.snapshot?.phase === 'playing';
    const alive = Boolean(this.local?.alive);
    const canon = this.canonicalCodes(raw);
    const isScoreboardKey = Boolean(canon && canon.includes('Tab'));
    if (isScoreboardKey) {
      e.preventDefault();
      if (playing) {
        this.scoreboardShown = true;
        this.hud.setScoreboardVisible(true);
      }
      return;
    }
    if (code === 'KeyM') {
      const m = this.audio.toggleMuted();
      this.hud.setMuted(m);
      this.callbacks.onMuteChange?.(m);
      return;
    }
    const handled = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyC', 'KeyR', 'KeyQ', 'KeyG', 'KeyF', 'KeyE', 'KeyX', 'KeyZ', 'Digit1', 'Digit2', 'ShiftLeft'];
    const fixed = raw === 'Digit1' || raw === 'Digit2';
    if (!fixed && !canon && !handled.includes(raw)) return;
    e.preventDefault();
    this.rawKeys.add(raw);
    if (canon) {
      for (let i = 0; i < canon.length; i++) this.keys.add(canon[i]);
    }
    if (!playing || !alive) return;
    if (fixed) {
      this.edges.swap = true;
      return;
    }
    if (!canon) return;
    for (let i = 0; i < canon.length; i++) {
      switch (canon[i]) {
        case 'KeyQ': this.edges.grenade = 'frag'; break;
        case 'KeyG': this.edges.grenade = 'plasma'; break;
        case 'KeyF': this.edges.melee = true; break;
        case 'KeyE': this.edges.interact = true; break;
        case 'KeyX': this.edges.equipment = true; break;
        case 'KeyZ': this.edges.drop = true; break;
        default: break;
      }
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    const raw = e.code;
    const canon = this.canonicalCodes(raw);
    if (canon && canon.includes('Tab')) {
      if (this.scoreboardShown) {
        this.scoreboardShown = false;
        this.hud.setScoreboardVisible(false);
      }
      return;
    }
    this.rawKeys.delete(raw);
    if (!canon) return;
    for (let i = 0; i < canon.length; i++) {
      const target = canon[i];
      let stillHeld = false;
      for (const held of this.rawKeys) {
        const heldCanon = this.bindMap.get(held);
        if (heldCanon && heldCanon.includes(target)) {
          stillHeld = true;
          break;
        }
      }
      if (!stillHeld) this.keys.delete(target);
    }
  }

  /** True when the local vehicle is still and no throttle key is held, so mouse X aims the turret. */
  private vehicleParkedForAim(veh: VehicleRunner | null | undefined): boolean {
    return Boolean(
      veh &&
      Math.abs(veh.speed) < VEHICLE_TURRET_AIM_MAX_SPEED &&
      !this.keys.has('KeyW') &&
      !this.keys.has('KeyS') &&
      Math.abs(this.touchMoveY) < 0.2 &&
      Math.abs(this.pad.forward) < 0.2,
    );
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this.inputLive() || !this.snapshot || this.ended) return;
    if (this.paused || this.briefingOpen) return;
    const canvas = this.renderer?.domElement;
    if (this.locked && (!canvas || document.pointerLockElement !== canvas)) return;
    this.applyLookDelta(e.movementX || 0, e.movementY || 0);
  }

  /** Shared look path for mouse, right stick and touch drag. */
  private applyLookDelta(rawDx: number, rawDy: number): void {
    if (!this.snapshot || this.ended) return;
    const sens = TUNING_CONFIG.player.sensitivity * this.settings.sensitivity;
    const dx = clamp(rawDx, -120, 120);
    const dy = clamp(rawDy, -120, 120);
    if (dx === 0 && dy === 0) return;
    const invert = this.settings.invertY ? -1 : 1;
    const driving = Boolean(this.local?.vehicleId);
    if (driving) {
      const veh = this.vehicles.get(this.local?.vehicleId ?? '');
      const drivingKind = normalizeVehicleKind(veh?.kind);
      const spec = vehicleViewSpec(drivingKind);
      const parked = this.vehicleParkedForAim(veh);
      if (parked) {
        // Parked: mouse X swings the turret aim around the hull instead of steering.
        this.vehicleTurretAim = clamp(this.vehicleTurretAim - dx * sens, -spec.turretTraverse, spec.turretTraverse);
      } else if (drivingKind === 'tank') {
        // Tank mouse X rotates the 120mm turret independently while A/D steers the hull.
        this.localYaw -= dx * sens;
        if (this.localYaw > Math.PI * 3) this.localYaw -= Math.PI * 2;
        if (this.localYaw < -Math.PI * 3) this.localYaw += Math.PI * 2;
        this.vehicleMouseSteer = 0;
      } else {
        // Accumulate a virtual wheel from mouse X; it re-centers in the frame loop.
        this.vehicleMouseSteer = clamp(this.vehicleMouseSteer + dx * sens * VEHICLE_MOUSE_STEER_GAIN, -1, 1);
      }
      const camSpec = spec.camera;
      this.vehiclePitch = clamp(this.vehiclePitch - dy * 0.0018 * this.settings.sensitivity * invert, camSpec.minPitch, camSpec.maxPitch);
    } else {
      this.localYaw -= dx * sens;
      const pitchLim = TUNING_CONFIG.player.pitchLimit;
      this.localPitch = clamp(this.localPitch - dy * sens * invert, -pitchLim, pitchLim);
      // Keep yaw bounded to avoid float drift.
      if (this.localYaw > Math.PI * 3) this.localYaw -= Math.PI * 2;
      if (this.localYaw < -Math.PI * 3) this.localYaw += Math.PI * 2;
      // Feed pointer motion into the procedural weapon rig springs.
      this.rig.addLook(dx, dy);
    }
  }

  private inputForward(): number {
    let value = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    value += this.touchMoveY;
    if (this.pad.connected) value += this.pad.forward;
    return clamp(value, -1, 1);
  }

  private inputStrafe(): number {
    let value = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    value += this.touchMoveX;
    if (this.pad.connected) value += this.pad.strafe;
    return clamp(value, -1, 1);
  }

  /** Polls the first connected gamepad and applies stick look + edge actions. */
  private pollGamepad(dt: number): void {
    const enabled = this.settings.gamepadEnabled !== false;
    if (!enabled || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function' || this.ended) {
      if (this.pad.connected) this.resetPadState();
      return;
    }
    let pad: Gamepad | null = null;
    try {
      const list = navigator.getGamepads();
      if (list) {
        for (let i = 0; i < list.length; i++) {
          const candidate = list[i];
          if (candidate && candidate.connected !== false && candidate.buttons && candidate.buttons.length > 0) {
            pad = candidate;
            break;
          }
        }
      }
    } catch {
      pad = null;
    }
    if (!pad) {
      if (this.pad.connected) this.resetPadState();
      return;
    }
    this.pad.connected = true;
    const buttons = pad.buttons;
    const pause = padButtonPressed(buttons, 9);
    const live = this.inputLive() && !this.paused && !this.briefingOpen && Boolean(this.snapshot);
    if (!live) {
      this.clearPadHeld();
      // Start/A enters from the briefing, resumes from pause, or pauses a live battle.
      if (pause && !this.pad.prevPause) {
        if (this.briefingOpen) this.enterBattle();
        else if (this.paused) this.resumeBattle();
      }
      this.pad.prevInteract = padButtonPressed(buttons, 3);
      this.pad.prevMelee = padButtonPressed(buttons, 5) || padButtonPressed(buttons, 11);
      this.pad.prevEquipment = padButtonPressed(buttons, 4);
      this.pad.prevGrenade = padButtonPressed(buttons, 10);
      this.pad.prevScore = padButtonPressed(buttons, 8);
      this.pad.prevPause = pause;
      this.pad.prevSwap = padButtonPressed(buttons, 14);
      this.pad.prevDrop = padButtonPressed(buttons, 13);
      return;
    }
    const axes = pad.axes;
    let forward = -padAxis(padAxesValue(axes, 1));
    let strafe = padAxis(padAxesValue(axes, 0));
    // D-pad adds digital movement.
    if (padButtonPressed(buttons, 12)) forward += 1;
    if (padButtonPressed(buttons, 13)) forward -= 1;
    if (padButtonPressed(buttons, 14)) strafe -= 1;
    if (padButtonPressed(buttons, 15)) strafe += 1;
    this.pad.forward = clamp(forward, -1, 1);
    this.pad.strafe = clamp(strafe, -1, 1);
    const lookX = padAxis(padAxesValue(axes, 2));
    const lookY = padAxis(padAxesValue(axes, 3));
    this.pad.lookX = lookX;
    this.pad.lookY = lookY;
    if (lookX !== 0 || lookY !== 0) {
      this.applyLookDelta(lookX * 760 * dt, lookY * 520 * dt);
    }
    this.pad.fire = padButtonPressed(buttons, 7);
    this.pad.zoom = padButtonPressed(buttons, 6);
    this.pad.jump = padButtonPressed(buttons, 0);
    this.pad.crouch = padButtonPressed(buttons, 1);
    this.pad.reload = padButtonPressed(buttons, 2);
    const interact = padButtonPressed(buttons, 3);
    // RB (5) or R3 (11) melee; D-pad left swaps weapons, D-pad down drops flag/skull.
    const melee = padButtonPressed(buttons, 5) || padButtonPressed(buttons, 11);
    const equipment = padButtonPressed(buttons, 4);
    const grenade = padButtonPressed(buttons, 10);
    const score = padButtonPressed(buttons, 8);
    const swap = padButtonPressed(buttons, 14);
    const drop = padButtonPressed(buttons, 13);
    const canAct = this.snapshot?.phase === 'playing' && Boolean(this.local?.alive);
    if (canAct) {
      if (interact && !this.pad.prevInteract) this.edges.interact = true;
      if (melee && !this.pad.prevMelee) this.edges.melee = true;
      if (equipment && !this.pad.prevEquipment) this.edges.equipment = true;
      if (grenade && !this.pad.prevGrenade) this.edges.grenade = 'frag';
      if (swap && !this.pad.prevSwap) this.edges.swap = true;
      if (drop && !this.pad.prevDrop) this.edges.drop = true;
    }
    if (score && !this.pad.prevScore) {
      this.scoreboardShown = !this.scoreboardShown;
      this.hud.setScoreboardVisible(this.scoreboardShown);
    }
    if (pause && !this.pad.prevPause) {
      if (this.fallbackActive) this.toggleFallbackPause();
      else if (this.locked) {
        try {
          document.exitPointerLock();
        } catch {
          // Ignore.
        }
      }
    }
    this.pad.prevInteract = interact;
    this.pad.prevMelee = melee;
    this.pad.prevEquipment = equipment;
    this.pad.prevGrenade = grenade;
    this.pad.prevScore = score;
    this.pad.prevPause = pause;
    this.pad.prevSwap = swap;
    this.pad.prevDrop = drop;
  }

  // -------------------------------------------------------------------------
  // Touch controls
  // -------------------------------------------------------------------------

  private setupTouchControls(): void {
    const root = this.hud.getTouchRoot();
    if (!root) return;
    this.touchRoot = root;
    this.touchStickEl = root.querySelector('[data-touch-stick]') as HTMLElement | null;
    this.touchKnobEl = root.querySelector('.bu-touch-knob') as HTMLElement | null;
  }

  private resetTouchState(): void {
    this.touchStickId = null;
    this.touchLookId = null;
    this.touchMoveX = 0;
    this.touchMoveY = 0;
    this.touchButtons.clear();
    if (this.touchKnobEl) this.touchKnobEl.style.transform = 'translate(-50%, -50%)';
  }

  private onTouchPointerDown(e: PointerEvent): void {
    if (e.pointerType === 'mouse') return;
    if (!this.snapshot || this.ended || this.paused || this.briefingOpen) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    const actionEl = target.closest('[data-touch]') as HTMLElement | null;
    if (actionEl) {
      const action = actionEl.dataset.touch;
      if (!action) return;
      this.touchButtons.set(e.pointerId, action);
      this.applyTouchButton(action, true);
      try {
        actionEl.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic events may not support capture.
      }
      return;
    }
    const stickEl = target.closest('[data-touch-stick]') as HTMLElement | null;
    if (stickEl) {
      this.touchStickId = e.pointerId;
      this.updateTouchStick(e.clientX, e.clientY);
      try {
        stickEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
      return;
    }
    const lookEl = target.closest('[data-touch-look]') as HTMLElement | null;
    if (lookEl) {
      this.touchLookId = e.pointerId;
      this.touchLookX = e.clientX;
      this.touchLookY = e.clientY;
      try {
        lookEl.setPointerCapture(e.pointerId);
      } catch {
        // Ignore.
      }
    }
  }

  private onTouchPointerMove(e: PointerEvent): void {
    if (e.pointerType === 'mouse') return;
    if (e.pointerId === this.touchStickId) {
      e.preventDefault();
      this.updateTouchStick(e.clientX, e.clientY);
    } else if (e.pointerId === this.touchLookId) {
      e.preventDefault();
      const dx = e.clientX - this.touchLookX;
      const dy = e.clientY - this.touchLookY;
      this.touchLookX = e.clientX;
      this.touchLookY = e.clientY;
      if (!this.paused && !this.briefingOpen) this.applyLookDelta(dx * 1.25, dy * 1.25);
    }
  }

  private onTouchPointerUp(e: PointerEvent): void {
    if (e.pointerType === 'mouse') return;
    if (e.pointerId === this.touchStickId) {
      this.touchStickId = null;
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      if (this.touchKnobEl) this.touchKnobEl.style.transform = 'translate(-50%, -50%)';
    }
    if (e.pointerId === this.touchLookId) this.touchLookId = null;
    const action = this.touchButtons.get(e.pointerId);
    if (action) {
      this.touchButtons.delete(e.pointerId);
      this.applyTouchButton(action, false);
    }
  }

  private updateTouchStick(clientX: number, clientY: number): void {
    const stick = this.touchStickEl;
    if (!stick) return;
    const rect = stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const max = Math.max(24, rect.width * 0.38);
    let dx = clientX - cx;
    let dy = clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    this.touchMoveX = clamp(dx / max, -1, 1);
    this.touchMoveY = clamp(-dy / max, -1, 1);
    if (this.touchKnobEl) this.touchKnobEl.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${dy.toFixed(1)}px))`;
  }

  private applyTouchButton(action: string, pressed: boolean): void {
    if (action === 'pause') {
      if (pressed) this.pauseFromTouch();
      return;
    }
    switch (action) {
      case 'fire': this.fireHeld = pressed; break;
      case 'zoom': this.zoomHeld = pressed; break;
      case 'jump':
        if (pressed) this.keys.add('Space'); else this.keys.delete('Space');
        break;
      case 'crouch':
        if (pressed) this.keys.add('KeyC'); else this.keys.delete('KeyC');
        break;
      case 'reload':
        if (pressed) this.keys.add('KeyR'); else this.keys.delete('KeyR');
        break;
      default: break;
    }
    if (!pressed) return;
    const canAct = this.snapshot?.phase === 'playing' && Boolean(this.local?.alive) && !this.paused && !this.briefingOpen && !this.ended;
    if (!canAct) return;
    switch (action) {
      case 'interact': this.edges.interact = true; break;
      case 'shield': this.edges.equipment = true; break;
      case 'frag': this.edges.grenade = 'frag'; break;
      case 'moab': this.edges.moab = true; break;
      case 'melee': this.edges.melee = true; break;
      case 'swap': this.edges.swap = true; break;
      case 'drop': this.edges.drop = true; break;
      default: break;
    }
  }

  private onMouseDown(e: MouseEvent): void {
    if (!this.inputLive() || this.ended) return;
    if (e.button === 0) {
      this.fireHeld = true;
      e.preventDefault();
    } else if (e.button === 2) {
      // Right mouse button quick-throws a frag grenade on foot, or releases the Skybike
      // M.O.A.B. secondary (one edge per click, never auto-repeats).
      const canAct = !this.paused && !this.briefingOpen && !this.isTypingTarget(e)
        && this.snapshot?.phase === 'playing' && Boolean(this.local?.alive);
      if (canAct) {
        const vehicleId = this.local?.vehicleId;
        if (vehicleId) {
          const veh = this.vehicles.get(vehicleId);
          if (veh && normalizeVehicleKind(veh.kind) === 'skybike') this.edges.moab = true;
        } else {
          this.edges.grenade = 'frag';
        }
      }
      e.preventDefault();
    } else if (e.button === 1) {
      // Zoom / ADS moved to middle mouse button; right mouse button is the grenade control.
      const canZoom = !this.paused && !this.briefingOpen && this.snapshot?.phase === 'playing'
        && Boolean(this.local?.alive) && !this.local?.vehicleId;
      if (canZoom) this.zoomHeld = true;
      e.preventDefault();
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (e.button === 0) this.fireHeld = false;
    else if (e.button === 1) this.zoomHeld = false;
  }

  /**
   * The 'sprint' keybind (default Shift) is the zoom / Skybike boost key.
   * Right Shift is only a fallback when Shift is still the bound key; a
   * custom bind maps to the same canonical action without leaving Shift active.
   */
  private isZoomActive(): boolean {
    const shiftDown = this.keys.has('ShiftLeft');
    const rightShiftFallback = this.keybinds.sprint === 'ShiftLeft' && this.rawKeys.has('ShiftRight');
    return this.zoomHeld || shiftDown || rightShiftFallback || this.pad.zoom;
  }

  /** Tactical sprint is requested only while moving forward without aiming, firing, crouching or reloading. */
  private wantsSprint(forward: number): boolean {
    if (this.pad.fire || this.pad.reload || this.pad.crouch || this.keys.has('KeyC')) return false;
    return forward > 0 && !this.isZoomActive() && !this.fireHeld && !this.keys.has('KeyR') && !this.local?.reloading && this.local?.alive !== false;
  }

  private onWheel(e: WheelEvent): void {
    if (!this.inputLive() || this.ended) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) < 1 && Math.abs(e.deltaX) < 1) return;
    if (this.snapshot?.phase === 'playing' && this.local?.alive) this.edges.swap = true;
  }

  private buildInput(active: boolean): PlayerInput {
    const local = this.local;
    const veh = local?.vehicleId ? this.vehicles.get(local.vehicleId) : null;
    // Aim follows the smoothed camera yaw (also while driving) so cannon shots match the crosshair.
    const yaw = this.localYaw;
    const pitch = veh ? this.vehiclePitch : this.localPitch;
    if (!active) {
      return {
        seq: ++this.inputSeq,
        forward: 0, strafe: 0, steer: 0, yaw, pitch,
        sprint: false,
        jump: false, crouch: false, fire: false, zoom: false, reload: false,
        melee: false, grenade: null, swap: false, interact: false, equipment: false, drop: false, moab: false,
      };
    }
    const forward = this.inputForward();
    const strafe = this.inputStrafe();
    const drivingInput = Boolean(local?.vehicleId);
    const steer = drivingInput ? clamp(strafe + this.vehicleMouseSteer, -1, 1) : 0;
    const input: PlayerInput = {
      seq: ++this.inputSeq,
      forward,
      strafe,
      steer,
      yaw,
      pitch,
      sprint: this.wantsSprint(forward),
      jump: this.keys.has('Space') || this.pad.jump,
      crouch: this.keys.has('KeyC') || this.pad.crouch,
      fire: this.fireHeld || this.pad.fire,
      zoom: this.isZoomActive(),
      reload: this.keys.has('KeyR') || this.pad.reload,
      melee: this.edges.melee,
      grenade: this.edges.grenade,
      swap: this.edges.swap,
      interact: this.edges.interact,
      equipment: this.edges.equipment,
      drop: this.edges.drop,
      moab: this.edges.moab,
    };
    this.edges = ZERO_EDGES();
    return input;
  }

  private sendNeutral(): void {
    if (!this.snapshot) return;
    this.callbacks.onInput(this.buildInput(false));
    this.lastSentActive = false;
  }

  private serverNow(): number {
    return Date.now() + (this.serverOffset ?? 0);
  }

  /** Base (hip-fire) FOV clamped by live player tuning. */
  private baseFov(): number {
    const cfg = TUNING_CONFIG.player;
    const raw = this.settings.fov > 0 ? this.settings.fov : cfg.defaultFov;
    return clamp(raw, cfg.minFov, cfg.maxFov);
  }

  // =========================================================================
  // Frame loop
  // =========================================================================

  private frame = (nowMs: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const rawDt = Math.max(0.001, (nowMs - this.lastFrameMs) / 1000);
    const dt = Math.min(0.05, rawDt);
    this.lastFrameMs = nowMs;
    this.time += dt;

    // FPS smoothing uses real elapsed time, not the clamped simulation step.
    this.fpsAccum += Math.min(1, rawDt);
    this.fpsFrames++;
    if (this.fpsAccum >= 0.35) {
      this.fps = this.fpsFrames / this.fpsAccum;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    const renderer = this.renderer;
    if (!renderer) return;
    const serverNow = this.serverNow();
    this.pollGamepad(dt);
    const active = this.isActive();

    // Decay camera/post-processing feedback impulses once per frame.
    const punchDecay = Math.exp(-TUNING_CONFIG.postfx.cameraPunch.decay * dt);
    this.punchX *= punchDecay;
    this.punchY *= punchDecay;
    this.shieldHitPulse *= Math.exp(-6.2 * dt);
    this.shieldBreakPulse *= Math.exp(-3.4 * dt);
    this.empPulse *= Math.exp(-3.6 * dt);
    this.blastPulse *= Math.exp(-4.4 * dt);
    if (this.local?.vehicleId && active) {
      // Center the virtual wheel with real elapsed time so low frame rates do not slow it down.
      this.vehicleMouseSteer *= Math.exp(-VEHICLE_MOUSE_STEER_RETURN * rawDt);
      if (Math.abs(this.vehicleMouseSteer) < 0.004) this.vehicleMouseSteer = 0;
      // A moving or accelerating vehicle brings the turret back to hull forward and resumes mouse steering.
      const localVeh = this.vehicles.get(this.local.vehicleId);
      if (!this.vehicleParkedForAim(localVeh)) {
        this.vehicleTurretAim *= Math.exp(-10 * rawDt);
        if (Math.abs(this.vehicleTurretAim) < 0.004) this.vehicleTurretAim = 0;
      }
    } else {
      this.vehicleMouseSteer = 0;
      // Keep the parked aim while paused; clear it only after leaving the vehicle.
      if (!this.local?.vehicleId) this.vehicleTurretAim = 0;
    }

    if (this.world) this.world.update(dt, this.time);

    // Input and local prediction.
    if (active) {
      this.updatePrediction(dt);
      this.sendAccum += dt;
      if (this.sendAccum >= 1 / 30) {
        this.sendAccum = this.sendAccum % (1 / 30);
        this.callbacks.onInput(this.buildInput(true));
        this.lastSentActive = true;
      }
    } else if (this.lastSentActive) {
      this.sendAccum = 0;
      this.sendNeutral();
    }

    // Vehicles -> camera -> remote entities -> world effects.
    const renderTime = serverNow - 100;
    this.updateVehicles(dt, renderTime);
    this.updateCameraAndViewmodel(dt, serverNow, active);
    // Spatial audio listener follows the camera; acoustics update is throttled inside SoundSystem.
    const cam = this.camera.position;
    this.audio.setListener(cam.x, cam.y, cam.z, this.localYaw);
    this.audio.updateAcoustics(dt, performance.now());
    this.updateRemotePlayers(dt, renderTime, serverNow);
    this.pickups?.update(dt, this.time);
    this.objectives?.update(dt, this.time);
    this.fx?.update(dt);
    this.ballistics?.update(dt);

    this.updateLiveSystems(dt, serverNow);
    this.updateHudLive(dt, serverNow, active);
    this.updateDynamicResolution(rawDt, active);

    // Shadow maps: ultra refreshes every frame; other tiers keep the throttled cadence.
    if (renderer.shadowMap.enabled) {
      this.shadowTick++;
      if (this.settings.quality === 'ultra') {
        renderer.shadowMap.needsUpdate = true;
        this.shadowDirty = false;
      } else {
        const shadowCadence = this.fps < 34 ? 4 : 2;
        if (this.shadowDirty || this.shadowTick % shadowCadence === 0) {
          renderer.shadowMap.needsUpdate = true;
          this.shadowDirty = false;
        }
      }
    }

    // Weapon optics, barrel heat and viewmodel material animation.
    const localShot = this.local;
    this.weaponFxState.activeWeapon = localShot?.weapon ?? 'pulse';
    this.weaponFxState.ads = this.rigPose.ads;
    this.weaponFxState.sprinting = this.rigPose.sprint > 0.05;
    this.weaponFxState.firing = performance.now() < this.muzzleUntil;
    this.weaponFxState.alive = Boolean(localShot?.alive) && !localShot?.vehicleId;
    this.weaponFx.update(dt, this.weaponFxState);

    if (this.postfx) {
      const local = this.local;
      const veh = local?.vehicleId ? this.vehicles.get(local.vehicleId) : null;
      const damage = active && local?.alive ? clamp(1 - local.health / 40, 0, 1) * 0.85 : 0;
      const speed = veh ? clamp(veh.boost * 0.7 + Math.abs(veh.speed) / 42, 0, 1) : 0;
      const flash = this.world?.lightningFlash ?? 0;
      const pf = this.postFrame;
      pf.flash = flash;
      pf.damage = damage;
      pf.speed = speed;
      pf.shieldHit = clamp(this.shieldHitPulse, 0, 1.35);
      pf.shieldBreak = clamp(this.shieldBreakPulse, 0, 1);
      pf.emp = clamp(this.empPulse, 0, 1);
      pf.blast = clamp(this.blastPulse + this.empPulse * 0.5 + this.shieldBreakPulse * 0.15, 0, 1);
      pf.hitPunchX = clamp(this.punchX, -1.2, 1.2);
      pf.hitPunchY = clamp(this.punchY, -1.2, 1.2);
      this.postfx.update(dt, this.time, pf);
      this.postfx.render(this.scene, this.camera);
    } else {
      renderer.render(this.scene, this.camera);
    }
  };

  private isActive(): boolean {
    return Boolean(
      this.inputLive() &&
      !this.paused &&
      !this.ended &&
      this.snapshot &&
      this.snapshot.phase === 'playing' &&
      this.local,
    );
  }

  private updatePrediction(dt: number): void {
    const local = this.local;
    if (!local || !local.alive || local.vehicleId || !this.map) return;
    const forward = this.inputForward();
    const strafe = this.inputStrafe();
    const crouch = this.keys.has('KeyC') || this.pad.crouch;
    const cfg = TUNING_CONFIG.movement;

    // Speed modifiers mirror the authoritative server exactly.
    let mult = 1;
    if (local.infected) mult *= cfg.infectedSpeedMultiplier;
    if (local.hasBall) mult *= cfg.ballSpeedMultiplier;
    if (local.hasFlag) mult *= cfg.flagSpeedMultiplier;

    // Reusable command/context; no per-frame allocations.
    this.moveCmd.forward = forward;
    this.moveCmd.strafe = strafe;
    this.moveCmd.yaw = this.localYaw;
    this.moveCmd.sprint = this.wantsSprint(forward);
    this.moveCmd.jump = this.keys.has('Space') || this.pad.jump;
    this.moveCmd.crouch = crouch;
    this.moveCtx.colliders = this.map.colliders;
    this.moveCtx.halfSize = this.map.halfSize;
    this.moveCtx.speedMultiplier = mult;

    // Fixed sub-steps keep the shared integrator close to the 30 Hz server tick.
    resetMoveEvents(this.moveEvents);
    const fixed = Math.max(1 / 120, cfg.fixedStep);
    const steps = Math.min(Math.max(1, cfg.maxSubSteps), Math.max(1, Math.ceil(dt / fixed)));
    const h = dt / steps;
    let jumped = false;
    let landed = false;
    let landingSpeed = 0;
    for (let i = 0; i < steps; i++) {
      stepMovement(this.pred, this.moveCmd, this.moveCtx, h, this.moveEvents);
      const ev = this.moveEvents;
      if (ev.jumped) jumped = true;
      if (ev.landed) {
        landed = true;
        if (ev.landingSpeed > landingSpeed) landingSpeed = ev.landingSpeed;
      }
    }
    if (jumped) {
      this.audio.jump();
    }
    if (landed) {
      this.triggerLandingDip(landingSpeed);
      this.audio.land();
    }

    // Footsteps follow the same stride cadence as the weapon bob.
    const moving = (forward !== 0 || strafe !== 0) && this.pred.onGround && !this.pred.mantling;
    if (moving) {
      const crouching = crouch || this.pred.crouching;
      const sprinting = this.pred.sprinting;
      this.stepPhase += dt * (crouching ? 7.6 : sprinting ? 13.2 : 10.6);
      this.stepAccum += dt * (crouching ? 0.72 : sprinting ? 1.22 : 1);
      if (this.stepAccum >= 0.44) {
        this.stepAccum = 0;
        this.audio.footstep(this.map.theme);
      }
    } else {
      this.stepAccum = Math.min(this.stepAccum, 0.3);
    }
  }

  /** Landing feedback: rig knee dip, camera dip and a subtle roll settle. */
  private triggerLandingDip(landingSpeed: number): void {
    this.rig.triggerLand(landingSpeed);
    const move = TUNING_CONFIG.movement;
    const r = TUNING_CONFIG.weaponRig;
    if (!move.landingDip) return;
    this.cameraDip.setParams(r.landingDipStiffness, r.landingDipDamping);
    const speed = Number.isFinite(landingSpeed) ? Math.max(0, landingSpeed) : 0;
    if (speed < move.landingDipMinSpeed) return;
    const targetDip = Math.min(move.landingDipMax * 0.09, (speed - move.landingDipMinSpeed) * move.landingDipGain * 0.42);
    if (targetDip <= 0) return;
    const factor = Math.max(0.012, impulsePeakFactor(r.landingDipStiffness, r.landingDipDamping));
    this.cameraDip.impulse(-targetDip / factor);
  }

  // =========================================================================
  // Remote entities
  // =========================================================================

  private samplePlayers(r: PlayerRunner, renderTime: number): PlayerInterp {
    const out = this.playerSample;
    const samples = r.samples;
    if (samples.length === 1) {
      const s = samples[0].s;
      out.pos.set(s.x, s.y, s.z);
      out.yaw = s.yaw;
      out.pitch = s.pitch;
      out.s = s;
      return out;
    }
    // Find bracketing samples around renderTime without allocating a closure.
    let nextIdx = -1;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].t >= renderTime) {
        nextIdx = i;
        break;
      }
    }
    if (nextIdx === -1) {
      // Extrapolate from latest sample.
      const latest = samples[samples.length - 1];
      const s = latest.s;
      const extra = clamp((renderTime - latest.t) / 1000, 0, 0.18);
      let x = s.x;
      let z = s.z;
      let y = s.y;
      if (s.alive && extra > 0) {
        x += s.vx * extra;
        z += s.vz * extra;
        if (this.map) {
          // Height-aware push: keep ground players out of walls without shoving
          // players who are under a tunnel ceiling or on an upper deck.
          if (!s.mantling) {
            const res = resolveCircleVsCollidersAtHeight(x, z, 0.32, s.y, TUNING_CONFIG.movement.playerHeight, this.map.colliders, this.remotePushScratch);
            x = res.x;
            z = res.z;
          }
          const lim = this.map.halfSize - 0.35;
          x = clamp(x, -lim, lim);
          z = clamp(z, -lim, lim);
        }
        y = Math.max(0, s.y + s.vy * extra - 0.5 * TUNING_CONFIG.movement.gravity * extra * extra);
        if (y < 0.01) y = 0;
      }
      out.pos.set(x, y, z);
      out.yaw = s.yaw;
      out.pitch = s.pitch;
      out.s = s;
      return out;
    }
    if (nextIdx === 0) {
      const s = samples[0].s;
      out.pos.set(s.x, s.y, s.z);
      out.yaw = s.yaw;
      out.pitch = s.pitch;
      out.s = s;
      return out;
    }
    const prev = samples[nextIdx - 1];
    const next = samples[nextIdx];
    const span = Math.max(1, next.t - prev.t);
    const alpha = clamp((renderTime - prev.t) / span, 0, 1);
    const a = prev.s;
    const b = next.s;
    // Death/respawn/teleport discontinuities: never slide a body across the arena.
    const jump = a.alive !== b.alive || Math.hypot(b.x - a.x, b.z - a.z) > 6;
    if (jump) {
      const useNext = alpha >= 0.999;
      const ss = useNext ? b : a;
      out.pos.set(ss.x, ss.y, ss.z);
      out.yaw = ss.yaw;
      out.pitch = ss.pitch;
      out.s = ss;
      return out;
    }
    const x = a.x + (b.x - a.x) * alpha;
    const z = a.z + (b.z - a.z) * alpha;
    const y = a.y + (b.y - a.y) * alpha;
    out.pos.set(x, y, z);
    out.yaw = lerpAngle(a.yaw, b.yaw, alpha);
    out.pitch = a.pitch + (b.pitch - a.pitch) * alpha;
    out.s = alpha < 0.5 ? a : b;
    return out;
  }

  private updateRemotePlayers(dt: number, renderTime: number, serverNow: number): void {
    const local = this.local;
    const nowPerf = performance.now();
    let width = this.viewW;
    let height = this.viewH;
    for (const r of this.runners.values()) {
      this.samplePlayers(r, renderTime);
      const interp = this.playerSample;
      const pos = interp.pos;
      const s = interp.s;
      if (!s) continue;
      const prevX = r.pos.x;
      const prevZ = r.pos.z;
      const moved = Math.hypot(pos.x - prevX, pos.z - prevZ);
      const instSpeed = dt > 0.0001 ? moved / dt : 0;
      r.speed += (Math.min(instSpeed, 12) - r.speed) * Math.min(1, dt * 9);
      r.pos.copy(pos);
      r.model.root.position.set(pos.x, pos.y, pos.z);
      r.model.root.rotation.y = interp.yaw;

      const inVehicle = Boolean(s.vehicleId);
      const alive = s.alive;
      const showModel = alive && !inVehicle;
      r.model.root.visible = alive && !inVehicle;
      if (alive && !inVehicle) {
        if (r.weapon !== s.weapon) {
          r.weapon = s.weapon;
          r.model.setWeapon(s.weapon);
        }
        const pose = r.pose;
        pose.alive = true;
        pose.movingSpeed = r.speed;
        pose.firing = nowPerf < r.firingUntil ? 1 : 0;
        pose.reloading = s.reloading;
        pose.vehicleId = s.vehicleId;
        pose.time = this.time;
        pose.pitch = interp.pitch;
        pose.crouching = Boolean(s.crouching);
        pose.sprinting = Boolean(s.sprinting);
        r.model.update(dt, pose, s.health, s.maxShield, s.shield);
      } else if (!alive) {
        // Allow the death fall animation to run, then keep the body on the ground.
        if (r.weapon !== null) {
          r.weapon = null;
          r.model.setWeapon(null);
        }
        r.model.root.visible = true;
        const pose = r.pose;
        pose.alive = false;
        pose.movingSpeed = 0;
        pose.firing = 0;
        pose.reloading = false;
        pose.vehicleId = null;
        pose.time = this.time;
        pose.pitch = 0;
        pose.crouching = false;
        pose.sprinting = false;
        r.model.update(dt, pose, s.health, s.maxShield, s.shield);
      } else {
        r.model.root.visible = false;
      }

      // Nameplate.
      const isEnemy = Boolean(local && s.team !== local.team);
      if (alive && !inVehicle && this.inputLive()) {
        r.model.updateLabel(this.camera, width, height, pos.x, pos.y, pos.z, true, local?.team ?? 'alpha', isEnemy);
      } else {
        r.model.updateLabel(this.camera, width, height, pos.x, pos.y, pos.z, false, local?.team ?? 'alpha', isEnemy);
      }
      void serverNow;
    }
  }

  /** Touchdown feedback: dust burst, landing thud and a camera dip for the pilot. */
  private emitVehicleLanding(r: VehicleRunner, x: number, y: number, z: number, yaw: number, localDriver: boolean): void {
    const scale = r.kind === 'gunship' ? 1.3 : 1;
    this.fx?.landingDust({ x, y, z }, yaw, scale);
    const dist = this.camera.position.distanceTo(_a.set(x, y + 0.8, z));
    const near = localDriver ? 1 : clamp(1 - dist / 42, 0, 1);
    if (near > 0.03) this.audio.vehicleLand(localDriver ? 1 : near * 0.7);
    if (localDriver) {
      this.triggerLandingDip(3.4);
      this.shake = Math.min(1, this.shake + 0.1);
    }
  }

  private updateVehicles(dt: number, renderTime: number): void {
    const nowPerf = performance.now();
    for (const r of this.vehicles.values()) {
      const samples = r.samples;
      let x = r.x;
      let y = r.y;
      let z = r.z;
      let vy = r.vy;
      let pitch = r.pitch;
      let yaw = r.yaw;
      let yawVel = r.yawVel;
      let vx = r.vx;
      let vz = r.vz;
      let speed = r.speed;
      let steer = r.steer;
      let boost = r.boost;
      let health = r.health;
      let wheelSpin = r.wheelSpin;
      let driverId = r.driverId;
      let turretYaw = r.turretYaw;
      let turretPitch = r.turretPitch;
      if (samples.length > 0) {
        let nextIdx = samples.findIndex((s) => s.t >= renderTime);
        if (nextIdx === -1) {
          const latest = samples[samples.length - 1];
          const extra = clamp((renderTime - latest.t) / 1000, 0, 0.2);
          x = latest.x + latest.vx * extra;
          y = Math.max(0, latest.y + latest.vy * extra);
          z = latest.z + latest.vz * extra;
          // Extrapolate heading with the authoritative yaw rate so turns do not freeze between snapshots.
          yaw = normalizeAngle(latest.yaw + latest.yawVel * extra);
          turretYaw = latest.turretYaw;
          yawVel = latest.yawVel;
          vx = latest.vx; vz = latest.vz;
          vy = latest.vy; pitch = latest.pitch;
          speed = latest.speed; steer = latest.steer; boost = latest.boost; health = latest.health; wheelSpin = latest.wheelSpin; driverId = latest.driverId;
          turretYaw = latest.turretYaw; turretPitch = latest.turretPitch;
        } else if (nextIdx === 0) {
          const s = samples[0];
          x = s.x; y = s.y; z = s.z; yaw = s.yaw; turretYaw = s.turretYaw; yawVel = s.yawVel; vx = s.vx; vz = s.vz;
          vy = s.vy; pitch = s.pitch;
          speed = s.speed; steer = s.steer; boost = s.boost; health = s.health; wheelSpin = s.wheelSpin; driverId = s.driverId;
          turretYaw = s.turretYaw; turretPitch = s.turretPitch;
        } else {
          const a = samples[nextIdx - 1];
          const b = samples[nextIdx];
          const alpha = clamp((renderTime - a.t) / Math.max(1, b.t - a.t), 0, 1);
          x = a.x + (b.x - a.x) * alpha;
          y = a.y + (b.y - a.y) * alpha;
          z = a.z + (b.z - a.z) * alpha;
          yaw = lerpAngle(a.yaw, b.yaw, alpha);
          turretYaw = lerpAngle(a.turretYaw, b.turretYaw, alpha);
          yawVel = b.yawVel;
          vx = b.vx; vz = b.vz;
          vy = b.vy; pitch = a.pitch + (b.pitch - a.pitch) * alpha;
          speed = a.speed + (b.speed - a.speed) * alpha;
          steer = a.steer + (b.steer - a.steer) * alpha;
          boost = a.boost + (b.boost - a.boost) * alpha;
          health = a.health + (b.health - a.health) * alpha;
          wheelSpin = a.wheelSpin + (b.wheelSpin - a.wheelSpin) * alpha;
          driverId = b.driverId;
          turretYaw = lerpAngle(a.turretYaw, b.turretYaw, alpha);
          turretPitch = a.turretPitch + (b.turretPitch - a.turretPitch) * alpha;
        }
      }
      r.x = x; r.y = y; r.z = z; r.vy = vy; r.pitch = pitch; r.yaw = yaw; r.turretYaw = turretYaw; r.yawVel = yawVel; r.vx = vx; r.vz = vz;
      r.speed = speed; r.steer = steer; r.boost = boost; r.health = health; r.wheelSpin = wheelSpin; r.driverId = driverId;
      r.turretYaw = turretYaw; r.turretPitch = turretPitch;
      const destroyed = health <= 0;
      // Per-vehicle hull scorch: fades in below 50% HP and smoulders on wrecks.
      if (r.model.scorch) {
        const scorchAmt = destroyed ? 1 : Math.max(0, Math.min(1, 1 - health / (r.maxHealth * 0.5)));
        r.model.scorch.visible = scorchAmt > 0.02;
        const mats = r.model.scorchMats;
        if (mats) {
          mats.soot.opacity = Math.min(0.8, scorchAmt * 0.8);
          mats.ember.opacity = scorchAmt > 0.55 && !destroyed
            ? Math.min(0.7, ((scorchAmt - 0.55) / 0.45) * (0.55 + 0.22 * Math.sin(nowPerf * 0.012 + wheelSpin)))
            : destroyed ? 0.12 : 0;
        }
      }
      const group = r.model.group;
      group.position.set(x, y + (destroyed ? -0.22 : 0), z);
      group.rotation.y = yaw;
      const spec = vehicleViewSpec(r.kind);
      const flying = spec.flying;
      const localDriver = this.local?.vehicleId === r.id;
      // Touchdown detection and ramp slope tilt for flying vehicles. Wrecks and
      // parked craft reset to grounded so a respawn never fires a false landing.
      let rampTargetPitch = 0;
      let rampTargetRoll = 0;
      if (flying && !destroyed && this.map) {
        const radius = VEHICLE_SPECS[normalizeVehicleKind(r.kind)].radius;
        const map = this.map;
        const support = supportHeightAt(x, z, radius, map.colliders, y + 0.6, map.ramps);
        const seated = y <= support + 0.06 && Math.abs(vy) < 0.6;
        const landedNow = seated || (r.grounded && y <= support + 0.35 && Math.abs(vy) < 0.9);
        if (landedNow && !r.grounded) this.emitVehicleLanding(r, x, y, z, yaw, localDriver);
        r.grounded = landedNow;
        if (landedNow) {
          // Sample the surface fore/aft and left/right to match a ramp deck.
          const halfBase = r.kind === 'gunship' ? 1.35 : 0.95;
          const fX = -Math.sin(yaw);
          const fZ = -Math.cos(yaw);
          const rX = Math.cos(yaw);
          const rZ = -Math.sin(yaw);
          const maxH = y + 1.0;
          const hF = supportHeightAt(x + fX * halfBase, z + fZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);
          const hB = supportHeightAt(x - fX * halfBase, z - fZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);
          const hR = supportHeightAt(x + rX * halfBase, z + rZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);
          const hL = supportHeightAt(x - rX * halfBase, z - rZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);
          rampTargetPitch = Math.atan(clamp((hF - hB) / (2 * halfBase), -0.42, 0.42));
          rampTargetRoll = Math.atan(clamp((hR - hL) / (2 * halfBase), -0.42, 0.42));
        }
      } else if (flying) {
        r.grounded = true;
      }
      const rampFollow = 1 - Math.exp(-(r.grounded ? 10 : 6) * dt);
      r.rampPitch += (rampTargetPitch - r.rampPitch) * rampFollow;
      r.rampRoll += (rampTargetRoll - r.rampRoll) * rampFollow;
      let bankRoll = 0;
      if (spec.camera.bank > 0) {
        bankRoll = clamp(-steer * (spec.camera.bank * 0.885) - (Math.abs(speed) > 4 ? steer * 0.12 : 0), -spec.camera.bank, spec.camera.bank);
        bankRoll *= Math.min(1, 0.35 + Math.abs(speed) / 14);
      }
      const targetRoll = destroyed ? 0.24 : (flying && r.grounded) ? r.rampRoll + bankRoll * 0.25 : bankRoll;
      group.rotation.z += (targetRoll - group.rotation.z) * Math.min(1, dt * (flying ? 6 : 4));
      const targetPitch = destroyed ? -0.1 : pitch + (flying ? r.rampPitch : 0);
      group.rotation.x += (targetPitch - group.rotation.x) * Math.min(1, dt * (flying ? 8 : 10));
      // Turret aim: the local driver follows live aim; remote vehicles follow snapshots.
      let targetTurretYaw = 0;
      let targetTurretPitch = 0;
      if (!destroyed) {
        if (localDriver) {
          targetTurretYaw = clamp(normalizeAngle(this.localYaw - yaw), -spec.turretTraverse, spec.turretTraverse);
          targetTurretPitch = clamp(this.vehiclePitch, -0.6, 0.6);
        } else {
          targetTurretYaw = clamp(normalizeAngle(turretYaw), -spec.turretTraverse, spec.turretTraverse);
          targetTurretPitch = clamp(turretPitch, -0.6, 0.6);
        }
      }
      const turretFollow = 1 - Math.exp(-14 * dt);
      r.turretAimYaw += normalizeAngle(targetTurretYaw - r.turretAimYaw) * turretFollow;
      r.turretAimPitch += (targetTurretPitch - r.turretAimPitch) * turretFollow;
      if (r.model.turrets) {
        for (const turret of r.model.turrets) {
          turret.rotation.y = r.turretAimYaw;
          turret.rotation.x = r.turretAimPitch;
        }
      }
      for (const w of r.model.wheels) w.rotation.x = wheelSpin;
      // Independent Tank 120mm turret rotation relative to hull heading.
      const turret = r.model.turret;
      if (turret) {
        const relTurret = localDriver && !destroyed ? r.turretAimYaw : clamp(normalizeAngle(turretYaw), -spec.turretTraverse, spec.turretTraverse);
        turret.rotation.y = lerpAngle(turret.rotation.y, relTurret, Math.min(1, dt * 14));
        turret.rotation.x += ((localDriver && !destroyed ? r.turretAimPitch : clamp(turretPitch, -0.6, 0.6)) - turret.rotation.x) * Math.min(1, dt * 14);
      }
      // Gunship spinning main & tail rotors (idle spin on pad, full RPM when piloted).
      const rotors = r.model.rotors;
      if (rotors && !destroyed) {
        const rpm = driverId ? 24 : 4.2;
        if (rotors.length > 0) rotors[0].rotation.y += dt * rpm;
        if (rotors.length > 1) rotors[1].rotation.x += dt * (rpm * 1.45);
      }
      const boostingNow = !destroyed && boost > 0.15;
      const glowS = 0.8 + boost * 0.5 + Math.sin(nowPerf * 0.03) * 0.08;
      let glowX = 0.32;
      let glowY = 1.15;
      if (r.kind === 'skybike') {
        glowX = 0.3;
        glowY = 1.3;
      } else if (r.kind === 'gunship') {
        glowX = 0.26;
        glowY = 1.05;
      } else if (r.kind === 'goliath') {
        glowX = 0.44;
        glowY = 1.5;
      } else if (r.kind === 'prowler') {
        glowX = 0.24;
        glowY = 0.95;
      }
      for (const glow of r.model.boostGlows) {
        glow.visible = boostingNow;
        if (boostingNow) glow.scale.set(glowX * glowS, glowY * glowS, glowX * glowS);
      }
      // Animated heat-shimmer cones trail the exhaust while boosting.
      this.fx?.setBoostCone(r.id, boostingNow, 0.45 + boost * 0.8);
      // Rear exhaust jets for boosting Skybike and Prowler models.
      if (spec.boostJets) {
        r.boostTimer -= dt;
        if (boostingNow && this.fx && r.boostTimer <= 0) {
          r.boostTimer = 0.04;
          const rearX = Math.sin(yaw);
          const rearZ = Math.cos(yaw);
          const rightX = Math.cos(yaw);
          const rightZ = -Math.sin(yaw);
          const jetRear = flying ? 1.62 : 1.94;
          const jetSide = flying ? 0.18 : 0.34;
          const jetY = flying ? 0.7 : 1.02;
          for (const side of [-1, 1]) {
            const nx = x + rightX * side * jetSide + rearX * jetRear;
            const nz = z + rightZ * side * jetSide + rearZ * jetRear;
            this.fx.boostJet(nx, y + jetY, nz, rearX, rearZ);
          }
        }
      }
      // Boost dust kickup for ground vehicles (Skybike/Prowler use the jet path above).
      if (boostingNow && !flying && this.fx) {
        r.boostTimer -= dt;
        if (r.boostTimer <= 0) {
          r.boostTimer = 0.055;
          const rearX = Math.sin(yaw);
          const rearZ = Math.cos(yaw);
          this.fx.groundDust(x - rearX * 1.75, y + 0.16, z - rearZ * 1.75, rearX, rearZ);
        }
      }
      // Hull damage feedback below 50%: smoke, sparks and scorch trails.
      r.smokeTimer -= dt;
      if (r.smokeTimer <= 0 && this.fx) {
        const damaged = health < r.maxHealth * 0.5;
        r.smokeTimer = destroyed ? 0.09 : damaged ? 0.14 : 1;
        if (destroyed) {
          this.fx.sparks({ x: x - Math.sin(yaw) * 0.9, y: y + 1.2, z: z - Math.cos(yaw) * 0.9 }, Math.random() > 0.5 ? '#ff9d4b' : '#5a5a5a', 2, 2.4, 0.7, 5, 0.5);
          if (Math.random() > 0.55) this.fx.sparks({ x, y: y + 1.1, z }, '#ffcf8a', 2, 1.4, 0.3, 3, 0.2);
        } else if (damaged) {
          this.fx.sparks({ x: x + (Math.random() - 0.5) * 0.5, y: y + 1.45, z: z + 0.8 + (Math.random() - 0.5) * 0.5 }, '#676a70', 2, 1.8, 0.85, -2.5, 0.8);
          if (health < r.maxHealth * 0.28 && Math.random() > 0.5) {
            this.fx.sparks({ x: x + (Math.random() - 0.5) * 0.9, y: y + 1.2, z: z + (Math.random() - 0.5) * 0.9 }, '#ff9a4b', 2, 2.6, 0.4, 7, 0.4);
          }
        }
      }
    }
  }

  /** Throttled wall and bounds probe for the parked aim orbit camera boom. */
  private parkedCameraBoom(vehX: number, vehZ: number, yaw: number, probeY: number, maxDist: number): number {
    const now = this.time;
    const moved = this.parkedBoomAt < 0
      || now - this.parkedBoomAt > 0.25
      || Math.abs(vehX - this.parkedBoomX) + Math.abs(vehZ - this.parkedBoomZ) > 0.05
      || Math.abs(normalizeAngle(yaw - this.parkedBoomYaw)) > 0.02;
    if (moved) {
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const map = this.map;
      let cap = maxDist;
      if (map) {
        const half = Math.max(0.5, map.halfSize - 0.3);
        if (fx > 1e-4) cap = Math.min(cap, (half - vehX) / fx);
        else if (fx < -1e-4) cap = Math.min(cap, (-half - vehX) / fx);
        if (fz > 1e-4) cap = Math.min(cap, (half - vehZ) / fz);
        else if (fz < -1e-4) cap = Math.min(cap, (-half - vehZ) / fz);
        cap = Math.max(0.8, cap);
        const wall = raycastColliders(vehX, vehZ, fx, fz, cap, map.colliders, probeY);
        this.parkedBoomDist = wall < cap ? Math.max(0.8, wall - 0.2) : cap;
      } else {
        this.parkedBoomDist = cap;
      }
      this.parkedBoomAt = now;
      this.parkedBoomX = vehX;
      this.parkedBoomZ = vehZ;
      this.parkedBoomYaw = yaw;
    }
    return this.parkedBoomDist;
  }

  // =========================================================================
  // Camera + viewmodel
  // =========================================================================

  private updateCameraAndViewmodel(dt: number, serverNow: number, active: boolean): void {
    const local = this.local;
    const snap = this.snapshot;
    const camera = this.camera;
    if (!snap || !local) {
      camera.position.set(0, 12, 26);
      camera.lookAt(0, 2, 0);
      this.viewGroup.visible = false;
      return;
    }

    const driving = Boolean(local.vehicleId);
    const veh = driving ? this.vehicles.get(local.vehicleId!) : null;
    let zoomed = Boolean(local.zoomed) && local.alive && !driving;
    if (!driving) {
      // Use held zoom directly for a snappier scope transition; server snapshots take over quickly.
      const heldZoomFov = TUNING_CONFIG.weapons[local.weapon].zoomFov > 0
        ? TUNING_CONFIG.weapons[local.weapon].zoomFov
        : TUNING_CONFIG.weaponRig.defaultZoomFov;
      const zoomHeld = this.isZoomActive();
      if (active && local.alive && zoomHeld && local.weapon !== 'voidblade' && heldZoomFov < this.baseFov()) zoomed = true;
      if (!zoomHeld || local.weapon === 'voidblade') zoomed = false;
    }
    this.effectiveZoomed = zoomed;

    // Camera landing spring + shake decay. The viewmodel keeps its own springs in WeaponRig.
    this.shake *= Math.exp(-5.5 * dt);
    const rigCfg = TUNING_CONFIG.weaponRig;
    this.cameraDip.setParams(rigCfg.landingDipStiffness, rigCfg.landingDipDamping);
    this.cameraDip.setTarget(0);
    this.cameraDip.update(dt);

    if (driving && veh) {
      // Chase camera behind the active vehicle. Orbit, anchor position, height and body
      // roll are smoothed separately so 20 Hz snapshots and hard steering do not
      // snap or jitter the view. Skybike & Gunship flight follow chassis altitude;
      // Tank keeps its independent 120mm turret aim, and parked vehicles aim like a turret.
      const drivingKind = normalizeVehicleKind(veh.kind);
      const camSpec = vehicleViewSpec(drivingKind);
      const isBike = camSpec.flying;
      const isTank = drivingKind === 'tank';
      const chaseDist = camSpec.camera.distance;
      const camHeight = camSpec.camera.height;
      const minCeilBottom = veh.y > 0.2 ? veh.y + 1.6 : 1.4;
      // Parked vehicles aim with the mouse like a turret: the view orbits the vehicle
      // behind the aim direction so the crosshair and shots stay aligned.
      const parked = this.vehicleParkedForAim(veh);
      const targetYaw = isTank && !parked ? this.localYaw : veh.yaw;
      const aimOffset = clamp(this.vehicleTurretAim, -camSpec.turretTraverse, camSpec.turretTraverse);
      const targetAimYaw = normalizeAngle(targetYaw + aimOffset);
      // Keep the boom tied to the aim while parked and while the turret returns forward after moving off.
      const orbitAim = parked || Math.abs(this.vehicleTurretAim) > 0.003;
      if (!this.vehicleCamReady) {
        this.vehicleCamReady = true;
        this.vehicleCamYaw = targetAimYaw;
        this.localYaw = targetAimYaw;
        this.vehicleRoll = 0;
        this.vehicleLookCeil = Infinity;
        const fx0 = -Math.sin(targetAimYaw);
        const fz0 = -Math.cos(targetAimYaw);
        this.vehicleCamX = veh.x - fx0 * chaseDist;
        this.vehicleCamZ = veh.z - fz0 * chaseDist;
        this.vehicleCamY = veh.y + camHeight;
      }
      if (orbitAim) {
        // One shared yaw for aim and boom keeps shots on the crosshair while swinging or recentring.
        this.localYaw = lerpAngle(this.localYaw, targetAimYaw, 1 - Math.exp(-(parked ? 26 : 18) * dt));
        this.vehicleCamYaw = this.localYaw;
      } else {
        this.vehicleCamYaw = lerpAngle(this.vehicleCamYaw, targetYaw, 1 - Math.exp(-(isTank ? 12 : 8.5) * dt));
        // Slightly faster aim yaw keeps the crosshair close to where the turret fires.
        this.localYaw = lerpAngle(this.localYaw, targetYaw, 1 - Math.exp(-16 * dt));
      }
      const posFx = -Math.sin(this.vehicleCamYaw);
      const posFz = -Math.cos(this.vehicleCamYaw);
      const aimFx = -Math.sin(this.localYaw);
      const aimFz = -Math.cos(this.localYaw);
      if (orbitAim) {
        // Place the boom directly on the aim axis, pulled in ahead of walls and arena bounds.
        const probeY = veh.y + camHeight - 0.35;
        const boomDist = this.parkedCameraBoom(veh.x, veh.z, this.localYaw, probeY, chaseDist);
        this.vehicleCamX = veh.x - posFx * boomDist;
        this.vehicleCamZ = veh.z - posFz * boomDist;
      } else {
        const follow = 1 - Math.exp(-22 * dt);
        this.vehicleCamX += (veh.x - posFx * chaseDist - this.vehicleCamX) * follow;
        this.vehicleCamZ += (veh.z - posFz * chaseDist - this.vehicleCamZ) * follow;
      }
      const bobAmp = camSpec.camera.bob;
      const desiredCamY = veh.y + camHeight + Math.sin(this.time * 7) * bobAmp * Math.min(1, Math.abs(veh.speed) / 10);
      const camCeil = Math.min(
        this.ceilingLimitAt(this.vehicleCamX, this.vehicleCamZ, 0.35, minCeilBottom),
        this.ceilingLimitAt(veh.x, veh.z, 0.6, minCeilBottom),
      );
      // Ease toward the lowered tunnel/deck height while keeping a hard safety cap below the slab.
      const hardCamMaxY = Number.isFinite(camCeil) ? Math.max(1.4, camCeil - 0.08) : Infinity;
      const softCamMaxY = Number.isFinite(camCeil) ? Math.max(1.4, camCeil - 0.32) : Infinity;
      const targetCamY = Math.min(desiredCamY, softCamMaxY);
      this.vehicleCamY += (targetCamY - this.vehicleCamY) * (1 - Math.exp(-14 * dt));
      if (this.vehicleCamY > hardCamMaxY) this.vehicleCamY = hardCamMaxY;
      const shakeX = (Math.random() - 0.5) * this.shake * 0.16;
      const shakeY = (Math.random() - 0.5) * this.shake * 0.16;
      const camX = this.vehicleCamX + shakeX;
      const camZ = this.vehicleCamZ + (Math.random() - 0.5) * this.shake * 0.16;
      const camY = clamp(this.vehicleCamY + shakeY + this.cameraDip.value * 0.6, 1.4, hardCamMaxY);
      camera.position.set(camX, camY, camZ);
      this.world?.updateCascadeShadow(camX, camZ);
      // Look along the turret pitch so the crosshair matches where the cannon fires.
      const cp = Math.cos(this.vehiclePitch);
      const sp = Math.sin(this.vehiclePitch);
      const lookX = camX + aimFx * 18 * cp;
      const lookZ = camZ + aimFz * 18 * cp;
      const baseLookY = camY + 18 * sp;
      const lookCeil = Math.min(
        this.ceilingLimitAt(lookX, lookZ, 0.2, minCeilBottom),
        this.ceilingLimitAt(veh.x + aimFx * 3, veh.z + aimFz * 3, 0.4, minCeilBottom),
      );
      // Ease the look-height limit under overhead cover instead of popping the view down.
      const softLookMaxY = Number.isFinite(lookCeil) ? lookCeil - 0.32 : Infinity;
      if (!Number.isFinite(softLookMaxY)) {
        // Leaving cover: ease the stored limit back to the free look height before clearing it.
        if (Number.isFinite(this.vehicleLookCeil)) {
          this.vehicleLookCeil += (baseLookY - this.vehicleLookCeil) * (1 - Math.exp(-6 * dt));
          if (Math.abs(baseLookY - this.vehicleLookCeil) < 0.05) this.vehicleLookCeil = Infinity;
        }
      } else if (!Number.isFinite(this.vehicleLookCeil)) {
        this.vehicleLookCeil = Math.max(softLookMaxY, baseLookY);
      } else {
        const ceilRate = softLookMaxY < this.vehicleLookCeil ? 24 : 6;
        this.vehicleLookCeil += (softLookMaxY - this.vehicleLookCeil) * (1 - Math.exp(-ceilRate * dt));
      }
      const lookY = Number.isFinite(this.vehicleLookCeil)
        ? Math.min(baseLookY, Math.max(camY - 0.9, this.vehicleLookCeil))
        : baseLookY;
      _a.set(lookX, lookY, lookZ);
      camera.up.set(0, 1, 0);
      camera.lookAt(_a);
      const targetRoll = isTank ? 0 : -this.boostSteerVisual(veh) * (isBike ? 0.075 : 0.03);
      this.vehicleRoll += (targetRoll - this.vehicleRoll) * (1 - Math.exp(-7 * dt));
      camera.rotation.z += this.vehicleRoll + (Math.random() - 0.5) * this.shake * 0.02;
      const boostFov = veh.boost > 0.15 ? (isBike ? 7.5 : isTank ? 3.5 : 5) : 0;
      const targetFov = Math.max(72, this.baseFov() * 0.92) + boostFov + Math.min(5, Math.abs(veh.speed) * 0.18);
      camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
      this.viewGroup.visible = false;
      this.muzzleFlash.visible = false;
      this.effectiveZoomed = false;
      this.rigPose.movingBob = 0;
      this.rigPose.landDip = 0;
      this.rigPose.bloom = 0;
      this.rigPose.cameraPitch = 0;
      this.rigPose.cameraYaw = 0;
      this.rigPose.strafeRoll = 0;
      this.rigPose.sprint = 0;
      return;
    }

    if (!local.alive) {
      this.effectiveZoomed = false;
      // Death camera.
      camera.position.set(this.pred.x, Math.max(0.5, this.pred.y + 0.72), this.pred.z);
      camera.rotation.set(this.localPitch * 0.6, this.localYaw, 0.22 + this.roll * 0.1, 'YXZ');
      this.roll += (0.4 - this.roll) * Math.min(1, dt * 2);
      camera.fov += (this.baseFov() - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
      this.viewGroup.visible = false;
      this.muzzleFlash.visible = false;
      this.rigPose.movingBob = 0;
      this.rigPose.landDip = 0;
      this.rigPose.bloom = 0;
      this.rigPose.cameraPitch = 0;
      this.rigPose.cameraYaw = 0;
      this.rigPose.strafeRoll = 0;
      this.rigPose.sprint = 0;
      return;
    }

    // First person camera + procedural weapon rig.
    const weapon = local.weapon;
    const wdef = WEAPONS[weapon];
    const crouching = active && (this.keys.has('KeyC') || this.pad.crouch || this.pred.crouching);
    this.crouchAmt += ((crouching ? 1 : 0) - this.crouchAmt) * Math.min(1, dt * 11);
    const moveCfg = TUNING_CONFIG.movement;
    const eye = moveCfg.playerEye - (moveCfg.playerEye - moveCfg.crouchEye) * this.crouchAmt;
    const fx = -Math.sin(this.localYaw);
    const fz = -Math.cos(this.localYaw);
    const rx = Math.cos(this.localYaw);
    const rz = -Math.sin(this.localYaw);
    const strafe = active ? this.inputStrafe() : 0;
    const forward = active ? this.inputForward() : 0;
    const sniperScoped = zoomed && weapon === 'sniper';

    let reloadTarget = 0;
    if (local.reloading && local.reloadEnd) {
      const remain = Math.max(0, local.reloadEnd - serverNow);
      const p = 1 - remain / Math.max(1, wdef.reloadTime * 1000);
      reloadTarget = Math.sin(clamp(p, 0, 1) * Math.PI);
    }

    // Reusable rig input; one update drives sway, bob, roll, inertia, ADS and recoil stages.
    const ri = this.rigInput;
    ri.weapon = weapon;
    ri.zoomed = zoomed && weapon !== 'sniper' && weapon !== 'voidblade' && !sniperScoped;
    ri.reloading = local.reloading;
    ri.reloadAmount = reloadTarget;
    ri.moving = (forward !== 0 || strafe !== 0) && this.pred.onGround && !this.pred.mantling;
    ri.crouching = this.pred.crouching || crouching;
    ri.sprinting = active && this.pred.sprinting && !zoomed && !this.fireHeld && !local.reloading;
    ri.strafe = strafe;
    ri.onGround = this.pred.onGround;
    ri.vy = this.pred.vy;
    ri.speed = Math.hypot(this.pred.vx, this.pred.vz);
    ri.inVehicle = false;
    ri.alive = true;
    ri.scoped = sniperScoped;
    ri.ended = this.ended;
    this.rig.update(dt, ri, this.rigPose);
    const rp = this.rigPose;

    // Camera bob follows the same stride phase as the viewmodel.
    const bobY = Math.sin(rp.bobPhase * 2) * 0.032 * rp.movingBob;
    const bobX = Math.cos(rp.bobPhase) * 0.022 * rp.movingBob;
    const shakeX = (Math.random() - 0.5) * this.shake * 0.15;
    const shakeY = (Math.random() - 0.5) * this.shake * 0.15;
    camera.position.set(
      this.pred.x + rx * bobX + shakeX,
      this.pred.y + eye + bobY + this.cameraDip.value * 0.7 + shakeY,
      this.pred.z + rz * bobX,
    );
    this.world?.updateCascadeShadow(camera.position.x, camera.position.z);
    const targetRoll = rp.strafeRoll * 0.5
      + Math.cos(rp.bobPhase) * 0.006 * rp.movingBob
      - this.punchX * 0.012
      + (this.pred.sliding ? 0.012 : 0);
    this.roll += (targetRoll - this.roll) * Math.min(1, dt * 8);
    // Recoil and hit punch are temporary offsets; aim never walks off target.
    camera.rotation.set(
      clamp(this.localPitch + rp.cameraPitch + this.punchY * 0.018 + shakeY * 0.1, -1.5, 1.5),
      this.localYaw + rp.cameraYaw + this.punchX * 0.02 + shakeX * 0.06,
      this.roll + (Math.random() - 0.5) * this.shake * 0.015,
      'YXZ',
    );

    // Smooth binocular / ADS zoom via a spring whose stiffness is live-tunable.
    const fovK = Math.max(20, rigCfg.zoomStiffness * 8);
    const fovD = rigCfg.zoomDamping > 0 ? rigCfg.zoomDamping : criticalDamping(fovK);
    this.fovSpring.setParams(fovK, fovD);
    // Per-weapon ADS FOV is read live from the central tuning config.
    const zoomFov = TUNING_CONFIG.weapons[weapon].zoomFov > 0
      ? TUNING_CONFIG.weapons[weapon].zoomFov
      : rigCfg.defaultZoomFov;
    // Sprint adds a subtle FOV push; ADS still owns the FOV target while zoomed.
    const sprintFov = rp.sprint * Math.max(0, moveCfg.sprint.fovKick);
    this.fovSpring.setTarget(zoomed ? zoomFov : this.baseFov() + sprintFov);
    this.fovSpring.update(dt);
    camera.fov = clamp(this.fovSpring.value, 12, 140);
    camera.updateProjectionMatrix();

    // Viewmodel.
    if (this.activeViewModel !== weapon || !this.viewGroup.children.includes(this.viewModels.get(weapon)!.group)) {
      this.activeViewModel = weapon;
      for (const [id, vm] of this.viewModels) vm.group.visible = id === weapon;
    }
    this.viewGroup.visible = !sniperScoped && !this.ended;
    const model = this.viewModels.get(weapon);
    const muzzle = model?.muzzle ?? _b.set(0, 0.06, -0.7);
    this.muzzleFlash.position.copy(muzzle);
    this.muzzleFlash.position.z -= 0.04;
    const nowPerf = performance.now();
    const flashOn = nowPerf < this.muzzleUntil;
    this.muzzleFlash.visible = flashOn && this.viewGroup.visible;
    if (flashOn) {
      this.muzzleFlash.rotation.z = Math.random() * Math.PI;
      const fs = 0.68 + Math.random() * 0.32;
      this.muzzleFlash.scale.setScalar(fs);
      for (const m of this.muzzleFlashMats) m.opacity = 0.5 + Math.random() * 0.3;
    }

    // Wall-clipping guard: throttled height-aware probe at weapon height. The
    // retract distance comes from the active weapon's muzzle reach, so long
    // barrels pull back further and no part of the gun can cross a wall plane.
    const muzzleReach = Math.abs(model?.muzzle.z ?? 0.7);
    this.wallProbeTimer -= dt;
    if (this.wallProbeTimer <= 0 && this.map) {
      this.wallProbeTimer = 0.08;
      const probeMax = wallClipProbeMax(muzzleReach);
      // Eye line minus a small drop approximates the barrel height. Colliders
      // under the feet (crate tops) or below the muzzle (low cover) are ignored.
      const probeY = this.pred.y + eye - 0.08;
      const dist = raycastColliders(this.pred.x, this.pred.z, fx, fz, probeMax, this.map.colliders, probeY);
      this.wallProbeTarget = computeWallClipBlock(muzzleReach, dist);
    } else if (this.wallProbeTimer <= 0) {
      this.wallProbeTimer = 0.08;
      this.wallProbeTarget = 0;
    }
    // Retract quickly when approaching a wall, ease out slowly when backing away.
    const clipRate = this.wallProbeTarget > this.wallProbeBlock ? 30 : 8;
    this.wallProbeBlock += (this.wallProbeTarget - this.wallProbeBlock) * Math.min(1, dt * clipRate);
    const clip = resolveWallClipTuck(muzzleReach, this.wallProbeBlock, this.wallClipPose);
    const block = clip.block;
    this.viewGroup.position.set(rp.x + block * 0.028, rp.y - block * 0.05, rp.z + clip.retractZ);
    this.viewGroup.rotation.set(
      rp.rotX - clip.tilt,
      rp.rotY + block * 0.22 * (1 - block * 0.5),
      rp.rotZ + block * 0.05,
      'XYZ',
    );
  }

  private boostSteerVisual(veh: VehicleRunner): number {
    // Body roll follows the smoothed steering state plus any lateral slip.
    const rx = Math.cos(veh.yaw);
    const rz = -Math.sin(veh.yaw);
    const lateral = veh.vx * rx + veh.vz * rz;
    return clamp(veh.steer * 0.8 + lateral / 14, -1, 1);
  }

  // =========================================================================
  // Live systems: countdown, music urgency, HUD
  // =========================================================================

  private updateLiveSystems(dt: number, serverNow: number): void {
    const snap = this.snapshot;
    const local = this.local;

    // Decay dynamic muzzle-flash point light smoothly without per-frame allocations.
    if (this.muzzleLight.intensity > 0.02) {
      this.muzzleLight.intensity *= Math.exp(-26 * dt);
    } else if (this.muzzleLight.intensity !== 0) {
      this.muzzleLight.intensity = 0;
    }

    // Countdown numbers.
    if (snap && snap.phase === 'countdown' && snap.countdownEndsAt) {
      const sec = Math.ceil((snap.countdownEndsAt - serverNow) / 1000);
      if (sec !== this.lastCountdownSec) {
        this.lastCountdownSec = sec;
        if (sec >= 1 && sec <= 5) {
          this.hud.setCountdown(String(sec));
          this.audio.countdownBeep(false);
        }
      }
    }
    if (this.countdownClearAt > 0 && performance.now() >= this.countdownClearAt) {
      this.countdownClearAt = 0;
      this.hud.setCountdown(null);
    }

    // Music urgency in the final 30 seconds.
    if (snap && snap.phase === 'playing' && snap.endsAt) {
      const remain = (snap.endsAt - serverNow) / 1000;
      const urgent = remain <= 30 && remain > 0;
      if (urgent !== this.urgent) {
        this.urgent = urgent;
        this.audio.setUrgent(urgent);
      }
    } else if (this.urgent) {
      this.urgent = false;
      this.audio.setUrgent(false);
    }

    // Vehicle engine audio. Stop only once after leaving a vehicle instead of every on-foot frame.
    if (local?.vehicleId && this.inputLive()) {
      const v = this.vehicles.get(local.vehicleId);
      if (v) this.audio.vehicleUpdate(v.speed, v.boost > 0.15);
    } else if (!local?.vehicleId && this.vehicleAudioActive) {
      this.audio.vehicleStop();
      this.vehicleAudioActive = false;
    }

    // Crosshair bloom follows motion, landing and recoil bloom.
    const targetBloom = clamp(
      (this.rigPose.movingBob > 0.2 ? 0.26 : 0) +
      (performance.now() - this.lastLocalShotPerf < 180 ? 0.42 : 0) +
      (this.rigPose.landDip < -0.02 ? 0.16 : 0) +
      this.rigPose.bloom,
      0,
      1,
    );
    this.crosshairBloom += (targetBloom - this.crosshairBloom) * Math.min(1, dt * 14);

    // Reset countdown if match ends.
    void serverNow;
  }

  /** Lowest overhead slab bottom over a point, or Infinity in the open. */
  private ceilingLimitAt(x: number, z: number, radius: number, minBottom = 1.4): number {
    const colliders = this.map?.colliders;
    if (!colliders) return Infinity;
    let limit = Infinity;
    for (const c of colliders) {
      const bottom = c.pos[1] - c.size[1] / 2;
      const top = c.pos[1] + c.size[1] / 2;
      if (bottom < minBottom || top < minBottom + 0.6) continue;
      if (x < c.pos[0] - c.size[0] / 2 - radius || x > c.pos[0] + c.size[0] / 2 + radius) continue;
      if (z < c.pos[2] - c.size[2] / 2 - radius || z > c.pos[2] + c.size[2] / 2 + radius) continue;
      if (bottom < limit) limit = bottom;
    }
    return limit;
  }

  private updateHudLive(dt: number, serverNow: number, active: boolean): void {
    const local = this.local;
    const veh = local?.vehicleId ? this.vehicles.get(local.vehicleId) : null;
    // Enter-vehicle prompt: on foot, alive, inside interaction range of a free vehicle.
    let nearVehicle = false;
    let nearVehicleKind: VehicleKind | null = null;
    if (local && local.alive && !local.vehicleId && !local.hasFlag && !local.hasBall && this.snapshot?.phase === 'playing') {
      let best = VEHICLE_ENTER_RANGE + 0.35;
      for (const r of this.vehicles.values()) {
        if (r.driverId || r.current.destroyedAt !== null) continue;
        const verticalTolerance = vehicleViewSpec(r.kind).enterVerticalTolerance;
        if (Math.abs(r.y - this.pred.y) > verticalTolerance) continue;
        const d = Math.hypot(r.x - this.pred.x, r.z - this.pred.z);
        if (d <= best) {
          best = d;
          nearVehicle = true;
          nearVehicleKind = r.kind;
        }
      }
    }
    const info = this.hudLive;
    info.serverNow = serverNow;
    info.localYaw = veh && veh.kind !== 'tank' ? veh.yaw : this.localYaw;
    info.zoomed = this.effectiveZoomed;
    info.inVehicle = Boolean(veh);
    info.nearVehicle = nearVehicle;
    info.nearVehicleKind = nearVehicleKind;
    info.vehicleKind = veh ? normalizeVehicleKind(veh.kind) : 'raider';
    info.vehicleSpeed = veh?.speed ?? 0;
    info.vehicleAltitude = veh?.y ?? 0;
    info.vehicleVerticalSpeed = veh?.vy ?? 0;
    let vehicleLanded = false;
    if (veh && this.map) {
      const spec = vehicleViewSpec(veh.kind);
      if (spec.flying) {
        const radius = VEHICLE_SPECS[normalizeVehicleKind(veh.kind)].radius;
        const support = supportHeightAt(veh.x, veh.z, radius, this.map.colliders, veh.y + 0.6, this.map.ramps);
        vehicleLanded = veh.y <= support + 0.06 && Math.abs(veh.vy) < 0.6;
      }
    }
    info.vehicleLanded = vehicleLanded;
    if (veh?.current?.lockTargetId) {
      const lockId = veh.current.lockTargetId;
      let lockName: string | null = null;
      if (this.snapshot) {
        for (const p of this.snapshot.players) {
          if (p.id === lockId) { lockName = p.name; break; }
        }
      }
      info.vehicleLockName = lockName;
    } else {
      info.vehicleLockName = null;
    }
    info.vehicleBoost = veh?.boost ?? 0;
    info.vehicleHealth = veh?.health ?? 0;
    info.vehicleMaxHealth = veh?.maxHealth ?? 280;
    info.fps = this.fps;
    info.revealed = this.revealed;
    info.bloom = this.crosshairBloom;
    this.hud.updateLive(dt, info);
    // Local shield flare/break/recharge overlay (DOM pooled inside ShieldFeedback).
    this.shieldFx.update(dt, local?.shield ?? 0, local?.maxShield ?? 1, Boolean(local?.alive));

    // Local hitmarker / HUD scope uses server zoom flag (already in snapshot); the scope CSS class
    // toggles from info.zoomed which matches isZoomActive() for responsiveness.
    void EQUIPMENT;
  }

  // =========================================================================
  // Resize
  // =========================================================================

  private resize(): void {
    if (!this.renderer) return;
    const w = Math.max(320, this.container.clientWidth || window.innerWidth || 1280);
    const h = Math.max(200, this.container.clientHeight || window.innerHeight || 720);
    this.viewW = w;
    this.viewH = h;
    this.applyRenderPixelRatio();
    this.clearPerfWindow();
    this.shadowDirty = true;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

