import type {
  BallState,
  BotDifficulty,
  BubbleSnapshot,
  EquipmentId,
  FlagState,
  GameEvent,
  GameMode,
  GameSnapshot,
  GrenadeId,
  HillState,
  MapCollider,
  MapDef,
  MatchPlayerResult,
  MatchSummary,
  OperatorClass,
  PickupSnapshot,
  PickupWeaponId,
  PlayerInput,
  PlayerSnapshot,
  ProjectileSnapshot,
  ReplayData,
  ReplayEvent,
  ReplayFrame,
  RoomSettings,
  ScoreState,
  Team,
  Vec3,
  VehicleKind,
  VehicleSnapshot,
  WeaponId,
} from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';
import {
  BALL_PICKUP_RADIUS,
  BALL_RESET_MS,
  BOT_DIFFICULTY,
  BUBBLE_DURATION,
  BUBBLE_RADIUS,
  COUNTDOWN_MS,
  CROUCH_EYE,
  FLAG_PICKUP_RADIUS,
  FLAG_RETURN_MS,
  GRENADES,
  GUNSHIP_ACCEL,
  GUNSHIP_ASCEND_SPEED,
  GUNSHIP_BOOST_ACCEL,
  GUNSHIP_BOOST_SPEED,
  GUNSHIP_BRAKE,
  GUNSHIP_CANNON_DAMAGE,
  GUNSHIP_CANNON_FIRE_INTERVAL,
  GUNSHIP_COAST_DRAG,
  GUNSHIP_COLLISION_HEIGHT,
  GUNSHIP_DESCEND_SPEED,
  GUNSHIP_ENTER_VERTICAL_TOLERANCE,
  GUNSHIP_HOVER_HEIGHT,
  GUNSHIP_MAX_ALTITUDE,
  GUNSHIP_MAX_HEALTH,
  GUNSHIP_MAX_YAW_RATE,
  GUNSHIP_RADIUS,
  GUNSHIP_REVERSE_ACCEL,
  GUNSHIP_ROCKET_INTERVAL,
  GUNSHIP_ROCKET_SPEED,
  GUNSHIP_SEAT_HEIGHT,
  GUNSHIP_SPEED,
  GUNSHIP_VERTICAL_ACCEL,
  VEHICLE_COLLISION_SCRUB,
  VEHICLE_STEER_RESPONSE,
  VEHICLE_STEER_RETURN,
  VEHICLE_YAW_RESPONSE,
  VEHICLE_YAW_RETURN,
  HILL_RADIUS,
  HILL_ROTATE_MS,
  MAX_HEALTH,
  MAX_SHIELD,
  OVERSHIELD_DURATION,
  OVERSHIELD_EXTRA,
  PICKUP_RADIUS,
  PICKUP_WEAPONS,
  PLAYER_EYE,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  RESPAWN_TIME,
  SPAWN_PROTECTION_MS,
  TANK_ACCEL,
  TANK_BOOST_ACCEL,
  TANK_BOOST_SPEED,
  TANK_BRAKE,
  TANK_COAST_DRAG,
  TANK_COLLISION_HEIGHT,
  TANK_MAX_HEALTH,
  TANK_MAX_YAW_RATE,
  TANK_RADIUS,
  TANK_REVERSE_ACCEL,
  TANK_SEAT_HEIGHT,
  TANK_SHELL_DAMAGE,
  TANK_SHELL_FIRE_INTERVAL,
  TANK_SHELL_LIFETIME_MS,
  TANK_SHELL_SPEED,
  TANK_SHELL_SPLASH_RADIUS,
  TANK_SPEED,
  TEAM_NAMES,
  SKYBIKE_ASCEND_SPEED,
  SKYBIKE_COLLISION_PROBES,
  SKYBIKE_DESCEND_SPEED,
  SKYBIKE_HOVER_HEIGHT,
  SKYBIKE_MAX_ALTITUDE,
  SKYBIKE_MISSILE_CLOSE_LOCK_RANGE,
  SKYBIKE_MISSILE_DAMAGE,
  SKYBIKE_MISSILE_FIRE_INTERVAL,
  SKYBIKE_MISSILE_LIFETIME_MS,
  SKYBIKE_MISSILE_LOCK_RANGE,
  SKYBIKE_MISSILE_MUZZLE_SPACING,
  SKYBIKE_MISSILE_ORIGIN_HEIGHT,
  SKYBIKE_MISSILE_SPEED,
  SKYBIKE_MISSILE_SPLASH_RADIUS,
  SKYBIKE_MISSILE_TURN_RATE,
  SKYBIKE_NOSE_EXTENT,
  SKYBIKE_RIDER_HEIGHT,
  SKYBIKE_SEAT_HEIGHT,
  SKYBIKE_TAIL_EXTENT,
  SKYBIKE_VERTICAL_ACCEL,
  VEHICLE_ENTER_RANGE,
  VEHICLE_RESPAWN_MS,
  VEHICLE_SPECS,
  VEHICLE_TURRET_AIM_MAX_SPEED,
  WEAPONS,
  normalizeVehicleKind,
} from '../shared/weapons';
import {
  circleFreeAtHeight,
  circleHitsCollider,
  clamp,
  type CircleHit,
  dist2D,
  normalizeAngle,
  randomId,
  rayBoxDistance,
  raySphereDistance,
  resolveCircleVsColliders,
  resolveCircleVsCollidersAtHeight,
  segmentBlocked,
} from '../shared/collision';
import { TUNING_CONFIG } from '../shared/tuning';
import {
  MOAB_BLAST_RADIUS_MIN,
  MOAB_BLAST_RADIUS_RATIO,
  MOAB_DAMAGE,
  MOAB_FALL_SPEED,
  MOAB_FIRE_INTERVAL,
  MOAB_FUSE_MS,
} from '../shared/moab';
import { raycastColliders3D, resolveCircleAtHeight, segmentBlocked3D } from '../shared/combatCollision';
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
} from '../shared/movement';
import { BotController } from './bots';
import type { BotThinkContext } from './bots';

export type KillWeapon = WeaponId | 'grenade' | 'melee' | 'fall' | 'infection' | 'vehicle' | 'bubble' | 'missile' | 'shell' | 'grenade40' | 'moab';

export interface InternalPlayer {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  operator: OperatorClass;
  primaryWeapon?: PickupWeaponId;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  connected: boolean;
  botControlled: boolean;
  /** Server-verified Developer Mode. Bots can never receive it. */
  developerMode: boolean;
  ping: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  crouching: boolean;
  /** Shared deterministic movement state; p.x/y/z/vx/vy/vz/onGround mirror it. */
  move: MoveState;
  alive: boolean;
  health: number;
  shield: number;
  maxShieldBase: number;
  respawnAt: number | null;
  respawnProtectUntil: number;
  overshieldUntil: number;
  weapon: PickupWeaponId;
  secondary: PickupWeaponId;
  ammo: number;
  secondaryAmmo: number;
  reloading: boolean;
  reloadEnd: number | null;
  frags: number;
  plasmas: number;
  equipment: EquipmentId | null;
  bubbleUntil: number;
  bubbleCooldownUntil: number;
  zoomed: boolean;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  objectivePoints: number;
  streak: number;
  hasFlag: Team | null;
  hasBall: boolean;
  infected: boolean;
  pendingInfected: boolean;
  vehicleId: string | null;
  lastShotAt: number;
  lastMoabAt: number;
  lastMeleeAt: number;
  nextGrenadeAt: number;
  lastDamageAt: number;
  lastDamageFrom: string | null;
  lastInputSeq: number;
  lastInputAt: number;
  input: PlayerInput;
  edgeQueue: PendingEdges[];
  attackers: Map<string, number>;
  recentKills: number[];
  medals: string[];
  brain: BotController | null;
}

export interface PendingEdges {
  melee: boolean;
  grenade: GrenadeId | null;
  swap: boolean;
  interact: boolean;
  equipment: boolean;
  drop: boolean;
  moab: boolean;
}

/** Developer Mode is active only for a connected, human-controlled player in this match. */
function hasActiveDeveloperMode(p: { developerMode: boolean; isBot: boolean; connected: boolean; botControlled: boolean }): boolean {
  return p.developerMode && !p.isBot && p.connected && !p.botControlled;
}

export interface MatchPlayerSeed {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  operator?: OperatorClass;
  primaryWeapon?: PickupWeaponId;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  connected?: boolean;
  botControlled?: boolean;
  developerMode?: boolean;
}

export interface MatchOptions {
  roomId: string;
  settings: RoomSettings;
  map: MapDef;
  seeds: MatchPlayerSeed[];
}

interface VehicleInternal {
  id: string;
  kind: VehicleKind;
  x: number;
  y: number;
  z: number;
  vy: number;
  pitch: number;
  yaw: number;
  vx: number;
  vz: number;
  speed: number;
  steer: number;
  yawVel: number;
  health: number;
  maxHealth: number;
  driverId: string | null;
  boost: number;
  wheelSpin: number;
  destroyedAt: number | null;
  /** Spawn pad pose, used to rebuild the vehicle after it is destroyed. */
  spawnX: number;
  spawnY: number;
  spawnZ: number;
  spawnYaw: number;
  ram: Map<string, number>;
  nextMissileSide: -1 | 1;
  lastRocketAt: number;
  lockTargetId: string | null;
  /** Parked turret aim offset from hull forward (radians). */
  turretYaw: number;
  /** Turret elevation (radians, positive up). */
  turretPitch: number;
}

interface ProjectileInternal {
  id: string;
  kind: 'rocket' | 'frag' | 'plasma' | 'bolt' | 'missile' | 'shell' | 'grenade40' | 'moab';
  /** Weapon that fired a physical bolt (sniper). */
  weapon?: WeaponId;
  /** Locked enemy player id for a seeking missile. */
  targetId?: string | null;
  ownerId: string;
  team: Team;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  stickyTarget: string | null;
  createdAt: number;
  fuseAt: number;
  dead: boolean;
  /** Bolt-only payload and remaining travel distance. */
  damage?: number;
  headshotMultiplier?: number;
  rangeLeft?: number;
}

interface PickupInternal {
  id: string;
  kind: 'weapon' | 'powerup';
  item: PickupWeaponId | 'overshield' | 'grenades' | 'bubble';
  x: number;
  y: number;
  z: number;
  available: boolean;
  respawnAt: number | null;
}

interface BubbleInternal extends BubbleSnapshot {}

interface DamageInfo {
  kind: KillWeapon;
  headshot: boolean;
  multiplier: number;
  sticky?: boolean;
}

interface DamageResult {
  dealt: number;
  killed: boolean;
  shieldBroken: boolean;
  protected: boolean;
  hit: boolean;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type GameEventInput = DistributiveOmit<GameEvent, 'id'>;

const n1 = (v: number) => Math.round(v * 10) / 10;
const n3 = (v: number) => Math.round(v * 1000) / 1000;
const PICKUP_WEAPON_SET = new Set<string>(PICKUP_WEAPONS);

function forwardFrom(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

/** Hit box half extent in XZ for a vehicle kind. */
function vehicleHitHalfExtent(kind: VehicleKind): number {
  return VEHICLE_SPECS[normalizeVehicleKind(kind)].hitHalfExtent;
}

/** Hit box height for a vehicle kind. */
function vehicleHitHeight(kind: VehicleKind): number {
  return VEHICLE_SPECS[normalizeVehicleKind(kind)].hitHeight;
}

/**
 * Highest Y the top of a flying Skybike may reach at (x, z) without clipping an
 * overhead collider. Ignores ground-based walls (their bottom is below the bike).
 */
function vehicleCeilingLimit(
  x: number,
  z: number,
  radius: number,
  currentY: number,
  height: number,
  colliders: MapCollider[],
): number {
  let cap = Infinity;
  for (const c of colliders) {
    const bottom = c.pos[1] - c.size[1] / 2;
    if (bottom <= currentY + 0.12) continue;
    if (!circleHitsCollider(x, z, radius + 0.35, c)) continue;
    const allowed = bottom - height - 0.05;
    if (allowed < cap) cap = allowed;
  }
  return cap;
}

/** Highest Y across every Skybike footprint probe, so long forks clear low ceilings. */
function skybikeCeilingLimit(
  x: number,
  z: number,
  yaw: number,
  currentY: number,
  height: number,
  colliders: MapCollider[],
): number {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  let cap = Infinity;
  for (const probe of SKYBIKE_COLLISION_PROBES) {
    const limit = vehicleCeilingLimit(
      x + fx * probe.offset,
      z + fz * probe.offset,
      probe.radius,
      currentY,
      height,
      colliders,
    );
    if (limit < cap) cap = limit;
  }
  return cap;
}

/** Push the whole Skybike out of walls when any footprint probe, including the forks, hits. */
function resolveSkybikeFootprint(
  x: number,
  z: number,
  yaw: number,
  feetY: number,
  height: number,
  colliders: MapCollider[],
): CircleHit {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  let px = x;
  let pz = z;
  let hit = false;
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const probe of SKYBIKE_COLLISION_PROBES) {
      const qx = px + fx * probe.offset;
      const qz = pz + fz * probe.offset;
      const res = resolveCircleVsCollidersAtHeight(qx, qz, probe.radius, feetY, height, colliders);
      if (!res.hit) continue;
      hit = true;
      const dx = res.x - qx;
      const dz = res.z - qz;
      if (dx * dx + dz * dz > 1e-10) {
        px += dx;
        pz += dz;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return { x: px, z: pz, hit };
}

function approach(value: number, target: number, maxDelta: number): number {
  if (value < target) return Math.min(target, value + maxDelta);
  if (value > target) return Math.max(target, value - maxDelta);
  return value;
}

export class Match {
  readonly roomId: string;
  readonly settings: RoomSettings;
  readonly map: MapDef;
  readonly mode: GameMode;
  readonly players = new Map<string, InternalPlayer>();
  phase: 'countdown' | 'playing' | 'ended' = 'countdown';
  tick = 0;
  now: number;
  countdownEndsAt: number | null;
  startedAt: number | null = null;
  endsAt: number | null = null;
  winner: Team | null = null;
  targetScore = 0;
  score: ScoreState = { alpha: 0, bravo: 0 };
  events: GameEvent[] = [];
  eventSeq = 0;
  flags: Record<Team, FlagState> | null = null;
  ball: BallState | null = null;
  hill: HillState | null = null;
  projectiles: ProjectileInternal[] = [];
  pickups: PickupInternal[] = [];
  vehicles = new Map<string, VehicleInternal>();
  bubbles: BubbleInternal[] = [];
  summary: MatchSummary | null = null;

  private lastTickAt: number;
  // Reused movement scratch objects (no per-tick allocations).
  private readonly moveCmd: MoveCommand = { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false };
  private readonly moveCtx: MoveContext = { colliders: [], halfSize: 44, speedMultiplier: 1 };
  private readonly moveEvents: MoveEvents = {
    jumped: false,
    landed: false,
    landingSpeed: 0,
    slideStarted: false,
    slideEnded: false,
    mantleStarted: false,
    mantleFinished: false,
  };
  private initialAlphaCount = 0;
  private firstBloodAwarded = false;
  private ballMilestone: Record<Team, number> = { alpha: 0, bravo: 0 };
  private lastBallCarrierId: string | null = null;
  private ballPickupCooldownUntil = 0;
  private replayFrames: ReplayFrame[] = [];
  private replayEvents: ReplayEvent[] = [];

  constructor(opts: MatchOptions) {
    this.roomId = opts.roomId;
    this.settings = opts.settings;
    this.map = opts.map;
    this.moveCtx.colliders = this.map.colliders;
    this.moveCtx.halfSize = this.map.halfSize;
    this.moveCtx.ramps = this.map.ramps;
    this.mode = opts.settings.mode;
    this.now = Date.now();
    this.lastTickAt = this.now;
    this.countdownEndsAt = this.now + COUNTDOWN_MS;

    this.initPickups();
    this.initVehicles();
    this.initObjectiveState();

    const sorted = [...opts.seeds].sort((a, b) => (a.team === b.team ? 0 : a.team === 'alpha' ? -1 : 1));
    for (const seed of sorted) this.addPlayer(seed);
    // Spawn survivors first so infected can pick a start point near them.
    for (const p of this.players.values()) {
      if (this.mode === 'infection' && p.team === 'bravo') continue;
      this.spawnPlayer(p, this.now, true);
    }
    for (const p of this.players.values()) {
      if (this.mode === 'infection' && p.team === 'bravo') this.spawnPlayer(p, this.now, true);
    }
    this.initialAlphaCount = [...this.players.values()].filter((p) => p.team === 'alpha').length;
    this.targetScore = this.mode === 'infection' ? this.initialAlphaCount : this.settings.killGoal;
  }

  // ---------- Initialisation ----------

  private addPlayer(seed: MatchPlayerSeed): void {
    const connected = seed.connected ?? true;
    const botControlled = seed.botControlled ?? false;
    const p: InternalPlayer = {
      id: seed.id,
      name: seed.name,
      team: seed.team,
      color: seed.color,
      emblem: seed.emblem,
      operator: seed.operator ?? 'assault',
      primaryWeapon: seed.primaryWeapon,
      isBot: seed.isBot,
      botDifficulty: seed.botDifficulty,
      connected,
      botControlled,
      developerMode: seed.developerMode === true && !seed.isBot && connected && !botControlled,
      ping: seed.isBot ? 0 : 26,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      pitch: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      onGround: true,
      crouching: false,
      move: createMoveState(),
      alive: false,
      health: MAX_HEALTH,
      shield: MAX_SHIELD,
      maxShieldBase: MAX_SHIELD,
      respawnAt: null,
      respawnProtectUntil: 0,
      overshieldUntil: 0,
      weapon: 'pulse',
      secondary: 'sidearm',
      ammo: WEAPONS.pulse.magazine,
      secondaryAmmo: WEAPONS.sidearm.magazine,
      reloading: false,
      reloadEnd: null,
      frags: TUNING_CONFIG.grenades.startingFrags,
      plasmas: TUNING_CONFIG.grenades.startingPlasmas,
      equipment: 'bubble',
      bubbleUntil: 0,
      bubbleCooldownUntil: 0,
      zoomed: false,
      kills: 0,
      deaths: 0,
      assists: 0,
      score: 0,
      objectivePoints: 0,
      streak: 0,
      hasFlag: null,
      hasBall: false,
      infected: false,
      pendingInfected: false,
      vehicleId: null,
      lastShotAt: 0,
      lastMoabAt: 0,
      lastMeleeAt: 0,
      nextGrenadeAt: 0,
      lastDamageAt: 0,
      lastDamageFrom: null,
      lastInputSeq: 0,
      lastInputAt: 0,
      input: { ...EMPTY_INPUT },
      edgeQueue: [],
      attackers: new Map(),
      recentKills: [],
      medals: [],
      brain: null,
    };
    this.players.set(p.id, p);
  }

  private initPickups(): void {
    for (const pad of this.map.weaponPads) {
      const isWeapon = PICKUP_WEAPON_SET.has(pad.item);
      this.pickups.push({
        id: pad.id,
        kind: isWeapon ? 'weapon' : 'powerup',
        item: pad.item,
        x: pad.x,
        y: 0,
        z: pad.z,
        available: true,
        respawnAt: null,
      });
    }
  }

  private initVehicles(): void {
    for (const def of this.map.vehicles) {
      const kind = normalizeVehicleKind(def.kind);
      const spec = VEHICLE_SPECS[kind];
      const radius = spec.radius;
      const spawnSupport = supportHeightAt(def.x, def.z, radius, this.map.colliders, 0.8, this.map.ramps);
      const hoverOffset =
        kind === 'skybike' ? SKYBIKE_HOVER_HEIGHT
        : kind === 'gunship' ? GUNSHIP_HOVER_HEIGHT
        : 0;
      const spawnY = spawnSupport + hoverOffset;
      const maxHealth = spec.maxHealth;
      this.vehicles.set(def.id, {
        id: def.id,
        kind,
        x: def.x,
        y: spawnY,
        z: def.z,
        vy: 0,
        pitch: 0,
        yaw: def.yaw,
        vx: 0,
        vz: 0,
        speed: 0,
        steer: 0,
        yawVel: 0,
        health: maxHealth,
        maxHealth,
        driverId: null,
        boost: 0,
        wheelSpin: 0,
        destroyedAt: null,
        spawnX: def.x,
        spawnY,
        spawnZ: def.z,
        spawnYaw: def.yaw,
        ram: new Map(),
        nextMissileSide: -1,
        lastRocketAt: 0,
        lockTargetId: null,
        turretYaw: 0,
        turretPitch: 0,
      });
    }
  }

  private initObjectiveState(): void {
    if (this.mode === 'ctf') {
      const mkFlag = (team: Team): FlagState => ({
        team,
        state: 'home',
        x: this.map.bases[team].x,
        y: 0.3,
        z: this.map.bases[team].z,
        carrier: null,
        droppedAt: null,
        returnAt: null,
      });
      this.flags = { alpha: mkFlag('alpha'), bravo: mkFlag('bravo') };
    }
    if (this.mode === 'oddball') {
      this.ball = {
        state: 'home',
        x: this.map.ballSpawn[0],
        y: 0.8,
        z: this.map.ballSpawn[2],
        carrier: null,
        droppedAt: null,
        returnAt: null,
      };
    }
    if (this.mode === 'koth') {
      const pt = this.map.hillPoints[0] ?? [0, 0, 0];
      this.hill = {
        index: 0,
        x: pt[0],
        z: pt[2],
        radius: HILL_RADIUS,
        nextRotateAt: this.now + HILL_ROTATE_MS,
        controllingTeam: null,
      };
    }
  }

  // ---------- Public control ----------

  setPing(playerId: string, ping: number): void {
    const p = this.players.get(playerId);
    if (p) p.ping = clamp(Math.round(ping), 0, 999);
  }

  updateProfile(
    playerId: string,
    profile: { name?: string; color?: string; emblem?: string; operator?: OperatorClass; primaryWeapon?: PickupWeaponId },
  ): void {
    const p = this.players.get(playerId);
    if (!p) return;
    if (profile.name) p.name = profile.name;
    if (profile.color) p.color = profile.color;
    if (profile.emblem) p.emblem = profile.emblem;
    if (profile.operator) p.operator = profile.operator;
    if (profile.primaryWeapon) p.primaryWeapon = profile.primaryWeapon;
  }

  disconnectPlayer(playerId: string): void {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = false;
    p.botControlled = true;
    // A developer who drops mid-match must not leave an invulnerable bot body behind.
    p.developerMode = false;
    p.edgeQueue = [];
    p.input = { ...EMPTY_INPUT, yaw: p.yaw, pitch: p.pitch, seq: p.lastInputSeq };
    p.brain = p.brain ?? null;
  }

  /** Return a disconnected human to their own body within the resume grace window. */
  reconnectPlayer(playerId: string): boolean {
    const p = this.players.get(playerId);
    if (!p || p.isBot) return false;
    p.connected = true;
    p.botControlled = false;
    p.developerMode = false;
    p.edgeQueue = [];
    if (this.phase !== 'ended') p.lastInputAt = this.now;
    p.input = { ...EMPTY_INPUT, yaw: p.yaw, pitch: p.pitch, seq: p.lastInputSeq };
    p.brain = null;
    return true;
  }

  /** Enable or disable Developer Mode. Only human players in this match can be changed. */
  setDeveloperMode(playerId: string, enabled: boolean): boolean {
    const p = this.players.get(playerId);
    if (!p || p.isBot || !p.connected || p.botControlled) return false;
    p.developerMode = enabled === true;
    if (p.developerMode) {
      p.health = p.maxShieldBase > 0 ? MAX_HEALTH : Math.max(p.health, 100);
      p.shield = p.maxShieldBase;
      p.lastDamageAt = 0;
    }
    return true;
  }

  handleInput(playerId: string, raw: unknown): void {
    if (this.phase !== 'playing') return;
    const p = this.players.get(playerId);
    if (!p || p.isBot || p.botControlled || !p.connected) return;
    if (!raw || typeof raw !== 'object') return;
    const seq = Number((raw as { seq?: unknown }).seq);
    if (!Number.isFinite(seq) || seq < p.lastInputSeq || (seq === p.lastInputSeq && seq !== 0)) return;
    this.applyIncoming(p, raw as Partial<PlayerInput>, seq);
  }

  private applyIncoming(p: InternalPlayer, raw: Partial<PlayerInput>, seqOverride?: number): void {
    const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
    const yaw = normalizeAngle(num(raw.yaw, p.yaw));
    const pitch = clamp(num(raw.pitch, p.pitch), -1.45, 1.45);
    const grenade: GrenadeId | null = raw.grenade === 'frag' || raw.grenade === 'plasma' ? raw.grenade : null;
    const moab = Boolean(raw.moab);
    const fire = Boolean(raw.fire);
    const zoom = Boolean(raw.zoom);
    const reload = Boolean(raw.reload);
    const crouch = Boolean(raw.crouch);
    // Server-authoritative sprint gate: a modified client cannot sprint while firing, aiming, crouched or reloading.
    const sprint = Boolean(raw.sprint) && !fire && !zoom && !reload && !crouch && !p.reloading;
    const steer = typeof raw.steer === 'number' && Number.isFinite(raw.steer) ? clamp(raw.steer, -1, 1) : undefined;
    const clean: PlayerInput = {
      seq: seqOverride ?? num(raw.seq, p.lastInputSeq + 1),
      forward: clamp(num(raw.forward, 0), -1, 1),
      strafe: clamp(num(raw.strafe, 0), -1, 1),
      ...(steer !== undefined ? { steer } : {}),
      yaw,
      pitch,
      sprint,
      jump: Boolean(raw.jump),
      crouch,
      fire,
      zoom,
      reload,
      melee: Boolean(raw.melee),
      grenade,
      swap: Boolean(raw.swap),
      interact: Boolean(raw.interact),
      equipment: Boolean(raw.equipment),
      drop: Boolean(raw.drop),
      moab,
    };
    if (seqOverride !== undefined) p.lastInputSeq = seqOverride;
    p.lastInputAt = this.now;
    p.input = clean;
    if (clean.melee || clean.grenade || clean.swap || clean.interact || clean.equipment || clean.drop || clean.moab) {
      if (p.edgeQueue.length >= 12) p.edgeQueue.shift();
      p.edgeQueue.push({
        melee: clean.melee,
        grenade: clean.grenade,
        swap: clean.swap,
        interact: clean.interact,
        equipment: clean.equipment,
        drop: clean.drop,
        moab: Boolean(clean.moab),
      });
    }
  }

  // ---------- Tick ----------

  step(now: number): void {
    this.now = now;
    if (this.phase === 'ended') {
      this.lastTickAt = now;
      return;
    }
    if (this.phase === 'countdown') {
      this.lastTickAt = now;
      if (now >= (this.countdownEndsAt ?? 0)) this.beginPlaying(now);
      return;
    }
    const dt = clamp((now - this.lastTickAt) / 1000, 0.001, 0.05);
    this.lastTickAt = now;
    this.tick++;

    for (const p of this.players.values()) {
      if (!p.alive && p.respawnAt !== null && now >= p.respawnAt) this.spawnPlayer(p, now, false);
    }

    // Stop acting on stale input if a human stops sending (lag, tab switch, network drop).
    for (const p of this.players.values()) {
      if (p.alive && !p.isBot && !p.botControlled && p.connected && now - p.lastInputAt > 300) {
        const inp = p.input;
        if (
          inp.forward !== 0 || inp.strafe !== 0 || (inp.steer ?? 0) !== 0
          || inp.fire || inp.zoom || inp.jump || inp.reload || inp.crouch
        ) {
          inp.forward = 0;
          inp.strafe = 0;
          inp.steer = 0;
          inp.fire = false;
          inp.zoom = false;
          inp.jump = false;
          inp.reload = false;
          inp.crouch = false;
        }
      }
    }

    this.updateBots(now, dt);
    this.updateVehicles(now, dt);

    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.vehicleId) {
        this.processEdges(p, now, true);
        if (!p.alive) continue;
        if (p.vehicleId) {
          this.processInVehicleFire(p, now);
          continue;
        }
      }
      this.movePlayer(p, dt);
      this.updateReload(p, now);
      this.processEdges(p, now, false);
      if (!p.alive) continue;
      if (p.vehicleId) continue;
      this.updateZoom(p);
      if (p.input.reload) this.startReload(p, now);
      if (p.input.fire) this.tryFire(p, now);
    }

    this.updateProjectiles(now, dt);
    this.updatePickups(now);
    this.updateObjectives(now, dt);
    this.updateStatus(now, dt);
    this.checkEndConditions(now);
    if (this.phase === 'playing' && this.tick % 6 === 0) this.captureReplayFrame(now);
  }

  private beginPlaying(now: number): void {
    this.phase = 'playing';
    this.countdownEndsAt = null;
    this.startedAt = now;
    this.endsAt = now + this.settings.timeLimit * 1000;
    this.lastTickAt = now;
    if (this.hill) this.hill.nextRotateAt = now + HILL_ROTATE_MS;
    for (const p of this.players.values()) {
      p.edgeQueue = [];
      if (p.alive) p.respawnProtectUntil = Math.max(p.respawnProtectUntil, now + SPAWN_PROTECTION_MS);
    }
    this.pushEvent({ type: 'announce', text: 'FIGHT', subtitle: this.mode === 'infection' ? 'Survive the outbreak' : 'First to the objective wins', tone: 'info' });
    this.captureReplayFrame(now);
  }

  // ---------- Spawning / loadouts ----------

  private chooseSpawn(p: InternalPlayer): { x: number; z: number; yaw: number } {
    const enemies = [...this.players.values()].filter((o) => o.alive && o.team !== p.team && o.id !== p.id);
    const mates = [...this.players.values()].filter((o) => o.alive && o.team === p.team && o.id !== p.id);
    const teamSpawns = this.map.spawns[p.team].length ? this.map.spawns[p.team] : this.map.spawns.alpha;
    const infectedApproach = this.mode === 'infection' && p.team === 'bravo';
    const candidates: Vec3[] = infectedApproach ? [...this.map.spawns.alpha, ...this.map.spawns.bravo] : teamSpawns;
    let best = candidates[0] ?? [0, 0, 0];
    let bestScore = -Infinity;
    for (const s of candidates) {
      let minEnemy = 45;
      for (const e of enemies) minEnemy = Math.min(minEnemy, dist2D(s[0], s[2], e.x, e.z));
      let crowd = 0;
      for (const m of mates) if (dist2D(s[0], s[2], m.x, m.z) < 1.8) crowd++;
      let score: number;
      if (infectedApproach) score = -Math.abs(minEnemy - 13) - crowd * 35;
      else score = minEnemy - crowd * 90;
      score += Math.random() * 0.6;
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    const lim = this.map.halfSize - PLAYER_RADIUS - 0.05;
    const x = clamp(best[0], -lim, lim);
    const z = clamp(best[2], -lim, lim);
    let yaw = p.team === 'alpha' ? Math.PI : 0;
    let nearest: InternalPlayer | null = null;
    let nearestDist = Infinity;
    for (const e of enemies) {
      const d = dist2D(x, z, e.x, e.z);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = e;
      }
    }
    if (nearest) yaw = Math.atan2(-(nearest.x - x), -(nearest.z - z));
    return { x, z, yaw };
  }

  private spawnPlayer(p: InternalPlayer, now: number, initial: boolean): void {
    if (!initial && this.mode === 'infection' && p.pendingInfected) {
      p.team = 'bravo';
    }
    const spawn = this.chooseSpawn(p);
    p.pendingInfected = false;
    p.x = spawn.x;
    p.y = 0;
    p.z = spawn.z;
    p.yaw = normalizeAngle(spawn.yaw);
    p.pitch = 0;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.onGround = true;
    p.crouching = false;
    resetMoveState(p.move, p.x, p.y, p.z, true, 0);
    p.alive = true;
    p.respawnAt = null;
    p.respawnProtectUntil = now + SPAWN_PROTECTION_MS;
    p.overshieldUntil = 0;
    p.reloading = false;
    p.reloadEnd = null;
    p.zoomed = false;
    p.hasFlag = null;
    p.hasBall = false;
    p.vehicleId = null;
    p.bubbleUntil = 0;
    p.bubbleCooldownUntil = 0;
    p.streak = 0;
    p.edgeQueue = [];
    p.attackers.clear();
    p.lastDamageAt = 0;
    p.lastDamageFrom = null;
    p.lastShotAt = 0;
    p.lastMoabAt = 0;
    p.lastMeleeAt = 0;
    p.nextGrenadeAt = 0;

    if (this.mode === 'infection' && p.team === 'bravo') {
      p.infected = true;
      p.weapon = 'voidblade';
      p.secondary = 'voidblade';
      p.ammo = 100;
      p.secondaryAmmo = 100;
      p.maxShieldBase = 0;
      p.shield = 0;
      p.health = 100;
      p.frags = 0;
      p.plasmas = 0;
      p.equipment = null;
    } else {
      p.infected = false;
      const customPrimary = !p.isBot && p.primaryWeapon && p.primaryWeapon in WEAPONS ? p.primaryWeapon : 'pulse';
      const secondary: PickupWeaponId = customPrimary === 'sidearm' ? 'pulse' : 'sidearm';
      p.weapon = customPrimary;
      p.secondary = secondary;
      p.ammo = WEAPONS[customPrimary].magazine;
      p.secondaryAmmo = WEAPONS[secondary].magazine;
      p.maxShieldBase = MAX_SHIELD;
      p.shield = MAX_SHIELD;
      p.health = MAX_HEALTH;
      p.frags = TUNING_CONFIG.grenades.startingFrags;
      p.plasmas = TUNING_CONFIG.grenades.startingPlasmas;
      p.equipment = 'bubble';
    }
    p.input = { ...EMPTY_INPUT, yaw: p.yaw, pitch: 0, seq: p.lastInputSeq };
    this.pushEvent({ type: 'spawn', playerId: p.id, x: n3(p.x), y: 0, z: n3(p.z) });
  }

  // ---------- Bots ----------

  private updateBots(now: number, dt: number): void {
    const list: InternalPlayer[] = [];
    let firstActive: InternalPlayer | null = null;
    for (const p of this.players.values()) {
      list.push(p);
      if ((p.isBot || p.botControlled) && p.alive && !firstActive) firstActive = p;
    }
    if (!firstActive) return;

    // The pickups list, visibility closures and context are identical for every bot
    // this tick; only ctx.self changes per bot. Building them once cuts thousands of
    // short-lived objects per second in full bot matches.
    const colliders = this.map.colliders;
    const ctx: BotThinkContext = {
      now,
      dt,
      mode: this.mode,
      map: this.map,
      colliders,
      self: firstActive,
      players: list,
      pickups: this.pickups.map((pk) => ({ id: pk.id, kind: pk.kind, item: pk.item, x: pk.x, y: pk.y, z: pk.z, available: pk.available, respawnAt: pk.respawnAt })),
      vehicles: [...this.vehicles.values()].map((v) => ({
        id: v.id,
        kind: v.kind,
        x: v.x,
        y: v.y,
        z: v.z,
        yaw: v.yaw,
        speed: v.speed,
        health: v.health,
        maxHealth: v.maxHealth,
        driverId: v.driverId,
        destroyedAt: v.destroyedAt,
      })),
      projectiles: this.projectiles.map((pj) => ({
        kind: pj.kind,
        x: pj.x,
        y: pj.y,
        z: pj.z,
        vx: pj.vx,
        vy: pj.vy,
        vz: pj.vz,
        team: pj.team,
        ownerId: pj.ownerId,
        fuseAt: pj.fuseAt,
      })),
      ball: this.ball,
      flags: this.flags,
      hill: this.hill,
      lineBlocked: (ax, az, bx, bz) => segmentBlocked(ax, az, bx, bz, colliders),
      lineBlockedAt: (ax, ay, az, bx, by, bz) => segmentBlocked3D(ax, ay, az, bx, by, bz, colliders),
    };
    for (const p of list) {
      if (!(p.isBot || p.botControlled) || !p.alive) continue;
      if (!p.brain) p.brain = new BotController(p.id, p.botDifficulty ?? this.settings.botDifficulty, this.map);
      ctx.self = p;
      const input = p.brain.think(ctx);
      this.applyIncoming(p, input, p.lastInputSeq + 1);
    }
  }

  // ---------- Player movement and actions ----------

  private eyeHeight(p: InternalPlayer): number {
    return p.y + (p.crouching ? CROUCH_EYE : PLAYER_EYE);
  }

  /** Copy authoritative player position fields into the shared movement state. */
  private syncMoveFromPlayer(p: InternalPlayer, onGround = p.onGround): void {
    resetMoveState(p.move, p.x, p.y, p.z, onGround, p.vy);
  }

  private movePlayer(p: InternalPlayer, dt: number): void {
    const inp = p.input;
    p.yaw = normalizeAngle(inp.yaw);
    p.pitch = clamp(inp.pitch, -1.45, 1.45);

    const moveCfg = TUNING_CONFIG.movement;
    let mult = 1;
    if (p.infected) mult *= moveCfg.infectedSpeedMultiplier;
    if (p.hasBall) mult *= moveCfg.ballSpeedMultiplier;
    if (p.hasFlag) mult *= moveCfg.flagSpeedMultiplier;

    const cmd = this.moveCmd;
    cmd.forward = inp.forward;
    cmd.strafe = inp.strafe;
    cmd.yaw = p.yaw;
    cmd.sprint = Boolean(inp.sprint) && !inp.fire && !inp.zoom && !inp.reload && !p.reloading
      && !inp.crouch && inp.forward > 0.1;
    cmd.jump = inp.jump;
    cmd.crouch = inp.crouch;
    const ctx = this.moveCtx;
    ctx.colliders = this.map.colliders;
    ctx.halfSize = this.map.halfSize;
    ctx.speedMultiplier = mult;

    // Shared deterministic movement: floaty jump, air control, slides and clamber.
    stepMovement(p.move, cmd, ctx, dt, this.moveEvents);

    p.x = p.move.x;
    p.y = p.move.y;
    p.z = p.move.z;
    p.vx = p.move.vx;
    p.vy = p.move.vy;
    p.vz = p.move.vz;
    p.onGround = p.move.onGround;
    p.crouching = p.move.crouching;
  }

  private updateReload(p: InternalPlayer, now: number): void {
    if (p.reloading && p.reloadEnd !== null && now >= p.reloadEnd) {
      p.ammo = WEAPONS[p.weapon].magazine;
      p.reloading = false;
      p.reloadEnd = null;
    }
  }

  private startReload(p: InternalPlayer, now: number): void {
    if (!p.alive || p.reloading || p.vehicleId) return;
    if (p.hasFlag || p.hasBall) return;
    const def = WEAPONS[p.weapon];
    if (def.reloadTime <= 0 || p.ammo >= def.magazine) return;
    p.reloading = true;
    p.reloadEnd = now + def.reloadTime * 1000;
    p.zoomed = false;
  }

  private updateZoom(p: InternalPlayer): void {
    const inp = p.input;
    p.zoomed = Boolean(inp.zoom) && !p.hasFlag && !p.hasBall && !p.vehicleId && p.weapon !== 'voidblade' && !p.reloading;
  }

  private processEdges(p: InternalPlayer, now: number, inVehicle: boolean): void {
    while (p.edgeQueue.length > 0 && p.alive) {
      const e = p.edgeQueue.shift()!;
      if (e.drop) this.handleDrop(p, now);
      if (inVehicle || p.vehicleId) {
        if (e.moab) this.launchMoab(p, now);
        if (e.interact) this.handleInteract(p);
        continue;
      }
      if (e.swap) this.swapWeapon(p);
      if (e.interact) {
        this.handleInteract(p);
        if (p.vehicleId) continue;
      }
      if (e.equipment) this.useEquipment(p, now);
      if (e.grenade) this.throwGrenade(p, e.grenade, now);
      if (e.melee) this.doMelee(p, now);
    }
  }

  private handleDrop(p: InternalPlayer, now: number): void {
    if (p.hasFlag) this.dropFlag(p.hasFlag, now, p.x, p.z);
    else if (p.hasBall) this.dropBall(p, now);
  }

  private swapWeapon(p: InternalPlayer): void {
    if (p.reloading || p.vehicleId) return;
    const w = p.weapon;
    const a = p.ammo;
    p.weapon = p.secondary;
    p.ammo = p.secondaryAmmo;
    p.secondary = w;
    p.secondaryAmmo = a;
    p.zoomed = false;
  }

  private useEquipment(p: InternalPlayer, now: number): void {
    if (p.equipment !== 'bubble' || p.hasFlag || p.hasBall || p.vehicleId) return;
    if (now < p.bubbleCooldownUntil) return;
    const expiresAt = now + BUBBLE_DURATION;
    this.bubbles.push({
      id: randomId('bub-'),
      ownerId: p.id,
      team: p.team,
      x: n3(p.x),
      y: n3(p.y + 1.0),
      z: n3(p.z),
      radius: BUBBLE_RADIUS,
      expiresAt,
    });
    p.equipment = null;
    p.bubbleUntil = expiresAt;
    p.bubbleCooldownUntil = now + 15_000;
    this.pushEvent({ type: 'bubble', ownerId: p.id, x: n3(p.x), y: n3(p.y + 1.0), z: n3(p.z), radius: BUBBLE_RADIUS });
  }

  private throwGrenade(p: InternalPlayer, type: GrenadeId, now: number): void {
    if (p.hasFlag || p.hasBall || p.vehicleId || !p.alive) return;
    if (now < p.nextGrenadeAt) return;
    if (type === 'frag') {
      if (p.frags <= 0) return;
      p.frags--;
    } else {
      if (p.plasmas <= 0) return;
      p.plasmas--;
    }
    p.nextGrenadeAt = now + Math.max(0, TUNING_CONFIG.grenades.throwCooldownMs);
    if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
    const g = GRENADES[type];
    const yaw = p.yaw;
    const pitch = clamp(p.pitch + 0.12, -1.45, 1.45);
    const dir = forwardFrom(yaw, pitch);
    const ox = p.x + dir[0] * 0.4;
    const oy = this.eyeHeight(p) + dir[1] * 0.4;
    const oz = p.z + dir[2] * 0.4;
    this.projectiles.push({
      id: randomId('gr-'),
      kind: type,
      ownerId: p.id,
      team: p.team,
      x: ox,
      y: Math.max(0.25, oy),
      z: oz,
      vx: dir[0] * g.speed + p.vx * 0.3,
      vy: dir[1] * g.speed + 3.4,
      vz: dir[2] * g.speed + p.vz * 0.3,
      stickyTarget: null,
      createdAt: now,
      fuseAt: now + g.fuseMs,
      dead: false,
    });
  }

  private tryFire(p: InternalPlayer, now: number): void {
    if (!p.alive || p.vehicleId) return;
    if (p.hasFlag || p.hasBall) return;
    const weapon = p.weapon;
    const def = WEAPONS[weapon];
    if (p.reloading) return;
    if (now - p.lastShotAt < 1000 / def.fireRate) return;

    if (weapon === 'voidblade') {
      if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
      p.lastShotAt = now;
      this.performBladeStrike(p, now);
      return;
    }
    if (p.ammo <= 0 || p.ammo < def.burst) {
      this.startReload(p, now);
      return;
    }
    if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
    p.ammo -= def.burst;
    p.lastShotAt = now;

    const baseDir = forwardFrom(p.yaw, p.pitch);
    const origin: Vec3 = [n3(p.x), n3(this.eyeHeight(p)), n3(p.z)];

    // Hybrid ballistics: the sniper fires a high-velocity physical bolt. Close and
    // mid-range weapons stay responsive server-authoritative hitscan.
    const sniperTune = TUNING_CONFIG.weapons.sniper;
    if (weapon === 'sniper' && sniperTune.delivery === 'projectile') {
      const boltSpeed = sniperTune.projectileSpeed > 0 ? sniperTune.projectileSpeed : def.projectileSpeed || 300;
      const spread = p.zoomed ? def.spreadZoom : def.spreadHip * (p.crouching ? 0.8 : 1);
      const boltYaw = p.yaw + (spread > 0 ? (Math.random() + Math.random() - 1) * spread : 0);
      const boltPitch = clamp(p.pitch + (spread > 0 ? (Math.random() + Math.random() - 1) * spread : 0), -1.45, 1.45);
      const boltDir = forwardFrom(boltYaw, boltPitch);
      this.pushEvent({ type: 'shot', playerId: p.id, weapon, origin, dir: baseDir, hit: false });
      this.projectiles.push({
        id: randomId('bl-'),
        kind: 'bolt',
        weapon: 'sniper',
        ownerId: p.id,
        team: p.team,
        x: p.x + boltDir[0] * 0.5,
        y: this.eyeHeight(p) + boltDir[1] * 0.5,
        z: p.z + boltDir[2] * 0.5,
        vx: boltDir[0] * boltSpeed,
        vy: boltDir[1] * boltSpeed,
        vz: boltDir[2] * boltSpeed,
        stickyTarget: null,
        createdAt: now,
        fuseAt: now + 5000,
        dead: false,
        damage: def.damage,
        headshotMultiplier: def.headshotMultiplier,
        rangeLeft: def.range,
      });
      return;
    }

    if (weapon === 'rocket' || weapon === 'gl') {
      this.pushEvent({ type: 'shot', playerId: p.id, weapon, origin, dir: baseDir, hit: false });
      const speed = def.projectileSpeed;
      const isGl = weapon === 'gl';
      this.projectiles.push({
        id: randomId(isGl ? 'gl-' : 'rk-'),
        kind: isGl ? 'grenade40' : 'rocket',
        ownerId: p.id,
        team: p.team,
        x: p.x + baseDir[0] * 0.55,
        y: this.eyeHeight(p) + baseDir[1] * 0.55,
        z: p.z + baseDir[2] * 0.55,
        vx: baseDir[0] * speed,
        vy: baseDir[1] * speed + (isGl ? 3.2 : 0),
        vz: baseDir[2] * speed,
        stickyTarget: null,
        createdAt: now,
        fuseAt: now + (isGl ? 3800 : 4000),
        dead: false,
      });
      return;
    }

    const spread = p.zoomed ? def.spreadZoom : def.spreadHip * (p.crouching ? 0.8 : 1);
    const traces = def.burst * def.pellets;
    let anyHit = false;
    let firstTarget: string | undefined;
    for (let i = 0; i < traces; i++) {
      const yaw = p.yaw + (Math.random() + Math.random() - 1) * spread;
      const pitch = clamp(p.pitch + (Math.random() + Math.random() - 1) * spread, -1.45, 1.45);
      const dir = forwardFrom(yaw, pitch);
      const res = this.traceHitscan(p, origin, dir, def.range, now, def.damage, def.headshotMultiplier, weapon);
      if (res.connected) {
        anyHit = true;
        if (!firstTarget) firstTarget = res.targetId;
      }
    }
    this.pushEvent({ type: 'shot', playerId: p.id, weapon, origin, dir: baseDir, hit: anyHit, ...(firstTarget ? { targetId: firstTarget } : {}) });
  }

  // ---------- Combat ----------

  private traceHitscan(
    shooter: InternalPlayer,
    origin: Vec3,
    dir: Vec3,
    range: number,
    now: number,
    damage: number,
    multiplier: number,
    weaponKind: KillWeapon,
  ): { connected: boolean; targetId?: string } {
    const [ox, oy, oz] = origin;
    const [dx, dy, dz] = dir;
    let limit = range;
    // Height-aware ray: walkable crate tops never block a shot that clears them,
    // while tall walls and boxes still stop rounds.
    limit = Math.min(limit, raycastColliders3D(ox, oy, oz, dx, dy, dz, limit, this.map.colliders));
    const half = this.map.halfSize;
    if (dx > 1e-6) limit = Math.min(limit, (half - ox) / dx);
    else if (dx < -1e-6) limit = Math.min(limit, (-half - ox) / dx);
    if (dz > 1e-6) limit = Math.min(limit, (half - oz) / dz);
    else if (dz < -1e-6) limit = Math.min(limit, (-half - oz) / dz);

    for (const b of this.bubbles) {
      if (b.expiresAt <= now) continue;
      if (Math.hypot(ox - b.x, oy - b.y, oz - b.z) <= b.radius - 0.05) continue;
      const t = raySphereDistance(ox, oy, oz, dx, dy, dz, b.x, b.y, b.z, b.radius);
      if (t !== null && t >= 0 && t < limit) limit = t;
    }

    let bestT = limit;
    let hitPlayer: InternalPlayer | null = null;
    let hitVehicle: VehicleInternal | null = null;
    let headshot = false;

    for (const target of this.players.values()) {
      if (!target.alive || target.id === shooter.id || target.team === shooter.team || target.vehicleId) continue;
      const height = target.crouching ? 1.25 : PLAYER_HEIGHT;
      const bodyT = rayBoxDistance(
        ox, oy, oz, dx, dy, dz,
        target.x - PLAYER_RADIUS, target.y, target.z - PLAYER_RADIUS,
        target.x + PLAYER_RADIUS, target.y + height, target.z + PLAYER_RADIUS,
      );
      const headY = target.y + (target.crouching ? 0.95 : PLAYER_EYE);
      const headT = raySphereDistance(ox, oy, oz, dx, dy, dz, target.x, headY, target.z, 0.28);
      let candT: number | null = null;
      let candHead = false;
      if (bodyT !== null && bodyT < bestT) {
        candT = bodyT;
        candHead = headT !== null && headT <= bodyT + 0.5;
      } else if (headT !== null && headT < bestT) {
        candT = headT;
        candHead = true;
      }
      if (candT !== null && candT < bestT) {
        bestT = candT;
        hitPlayer = target;
        hitVehicle = null;
        headshot = candHead;
      }
    }

    for (const v of this.vehicles.values()) {
      if (v.destroyedAt !== null) continue;
      const driver = v.driverId ? this.players.get(v.driverId) : null;
      if (driver && driver.team === shooter.team) continue;
      const halfExtent = vehicleHitHalfExtent(v.kind);
      const bodyHeight = vehicleHitHeight(v.kind);
      const t = rayBoxDistance(
        ox, oy, oz, dx, dy, dz,
        v.x - halfExtent, v.y, v.z - halfExtent,
        v.x + halfExtent, v.y + bodyHeight, v.z + halfExtent,
      );
      if (t !== null && t < bestT) {
        bestT = t;
        hitVehicle = v;
        hitPlayer = null;
        headshot = false;
      }
    }

    if (hitPlayer) {
      const res = this.applyDamage(hitPlayer, damage, shooter, { kind: weaponKind, headshot, multiplier: headshot ? multiplier : 1 }, now);
      if (res.dealt > 0) {
        this.pushEvent({
          type: 'hit',
          by: shooter.id,
          target: hitPlayer.id,
          damage: n1(res.dealt),
          shieldBroken: res.shieldBroken,
          headshot,
          killed: res.killed,
        });
      }
      return { connected: true, targetId: hitPlayer.id };
    }
    if (hitVehicle) {
      const vd = damage * (weaponKind === 'turret' ? 0.8 : 0.5);
      this.damageVehicle(hitVehicle, vd, shooter, now);
      return { connected: true, targetId: hitVehicle.id };
    }
    return { connected: false };
  }

  private applyDamage(target: InternalPlayer, amount: number, attacker: InternalPlayer | null, info: DamageInfo, now: number): DamageResult {
    const miss: DamageResult = { dealt: 0, killed: false, shieldBroken: false, protected: false, hit: false };
    if (!target.alive || this.phase !== 'playing') return miss;
    // Developer Mode: absorb every damage source without touching shields, health or attackers.
    if (hasActiveDeveloperMode(target)) {
      return { dealt: 0, killed: false, shieldBroken: false, protected: true, hit: true };
    }
    if (now < target.respawnProtectUntil) return { ...miss, protected: true };
    if (attacker && attacker.id !== target.id && attacker.team === target.team) return miss;
    if (!(amount > 0)) return miss;

    let remaining = amount;
    let shieldBroken = false;
    const shieldBefore = target.shield;
    let shieldDmg = 0;
    if (target.shield > 0) {
      shieldDmg = Math.min(target.shield, remaining);
      target.shield -= shieldDmg;
      remaining -= shieldDmg;
      if (shieldBefore > 0 && target.shield <= 0.001) {
        target.shield = 0;
        shieldBroken = true;
      }
    }
    const healthDmg = remaining > 0 ? remaining * (info.headshot ? info.multiplier : 1) : 0;
    if (healthDmg > 0) target.health = Math.max(0, target.health - healthDmg);
    const dealt = shieldDmg + healthDmg;
    target.lastDamageAt = now;
    if (attacker) {
      target.lastDamageFrom = attacker.id;
      if (attacker.id !== target.id) target.attackers.set(attacker.id, now);
    } else {
      target.lastDamageFrom = null;
    }

    if (target.health <= 0.001) {
      target.health = 0;
      this.killPlayer(target, attacker, info, now);
      return { dealt, killed: true, shieldBroken, protected: false, hit: true };
    }
    return { dealt, killed: false, shieldBroken, protected: false, hit: true };
  }

  private killPlayer(victim: InternalPlayer, attacker: InternalPlayer | null, info: DamageInfo, now: number): void {
    if (!victim.alive || hasActiveDeveloperMode(victim)) return;
    const killer = attacker && attacker.id !== victim.id ? attacker : null;
    const victimTeamBefore = victim.team;
    const infectedNow = this.mode === 'infection' && victim.team === 'alpha';

    if (victim.vehicleId) this.exitVehicle(victim, true);
    if (victim.hasFlag) this.dropFlag(victim.hasFlag, now, victim.x, victim.z);
    if (victim.hasBall) this.dropBall(victim, now);

    victim.alive = false;
    victim.health = 0;
    victim.shield = 0;
    victim.respawnAt = now + RESPAWN_TIME;
    victim.deaths++;
    victim.reloading = false;
    victim.reloadEnd = null;
    victim.zoomed = false;
    victim.hasFlag = null;
    victim.hasBall = false;
    victim.streak = 0;
    victim.edgeQueue = [];
    victim.pendingInfected = infectedNow;

    for (const [aid, t] of victim.attackers) {
      if (aid === killer?.id || aid === victim.id || now - t > 5000) continue;
      const assister = this.players.get(aid);
      if (!assister || assister.team === victimTeamBefore) continue;
      assister.assists++;
      assister.score += 50;
    }
    victim.attackers.clear();

    if (killer) {
      killer.kills++;
      killer.score += 100;
      killer.streak++;
      killer.recentKills = killer.recentKills.filter((t) => now - t <= 4000);
      killer.recentKills.push(now);
      if (this.mode === 'slayer' && killer.team !== victimTeamBefore) {
        this.score[killer.team] += 1;
      }
    }

    this.pushEvent({
      type: 'kill',
      killerId: killer?.id ?? null,
      killerName: killer?.name ?? '',
      killerTeam: killer?.team ?? null,
      victimId: victim.id,
      victimName: victim.name,
      victimTeam: victimTeamBefore,
      weapon: info.kind,
      headshot: info.headshot,
      teamKill: false,
      infected: infectedNow,
    });
    this.recordReplayEvent({
      type: 'kill',
      text: killer ? `${killer.name} eliminated ${victim.name}` : `${victim.name} was eliminated`,
      team: killer?.team ?? null,
      x: n1(victim.x),
      z: n1(victim.z),
    });

    if (killer) {
      if (!this.firstBloodAwarded) {
        this.firstBloodAwarded = true;
        this.awardMedal(killer, 'first-blood', 'First Blood');
      }
      const n = killer.recentKills.length;
      if (n === 2) this.awardMedal(killer, 'double', 'Double Kill');
      else if (n === 3) this.awardMedal(killer, 'triple', 'Triple Kill');
      else if (n === 4) this.awardMedal(killer, 'overkill', 'Overkill');
      else if (n >= 5) this.awardMedal(killer, 'killtacular', 'Killtacular');
      if (killer.streak > 0 && killer.streak % 5 === 0) this.awardMedal(killer, 'spree', 'Killing Spree');
      if (info.kind === 'sniper' && dist2D(killer.x, killer.z, victim.x, victim.z) > 30) this.awardMedal(killer, 'sniper', 'Longshot');
      if (info.sticky && info.kind === 'grenade') this.awardMedal(killer, 'stick', 'Stick');
    }
  }

  private awardMedal(p: InternalPlayer, medal: string, label: string): void {
    if (!p.medals.includes(label)) p.medals.push(label);
    this.pushEvent({ type: 'medal', playerId: p.id, medal, label });
    this.recordReplayEvent({ type: 'medal', text: `${p.name}: ${label}`, team: p.team });
  }

  private performBladeStrike(p: InternalPlayer, now: number): void {
    const def = WEAPONS.voidblade;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const origin: Vec3 = [n3(p.x), n3(this.eyeHeight(p)), n3(p.z)];
    const attackerEye = this.eyeHeight(p);
    let target: InternalPlayer | null = null;
    let bestDist = def.range + 0.9;
    for (const o of this.players.values()) {
      if (!o.alive || o.id === p.id || o.team === p.team || o.vehicleId) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestDist) continue;
      const dot = d > 1e-4 ? (fx * dx + fz * dz) / d : 1;
      if (dot < 0.3) continue;
      const chestY = o.y + (o.crouching ? 0.8 : 1.15);
      if (segmentBlocked3D(p.x, attackerEye, p.z, o.x, chestY, o.z, this.map.colliders)) continue;
      bestDist = d;
      target = o;
    }
    if (!target) {
      this.pushEvent({ type: 'shot', playerId: p.id, weapon: 'voidblade', origin, dir: [fx, 0, fz], hit: false });
      return;
    }
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 1.25) {
      const move = d - 1.25;
      const nx = p.x + (dx / d) * move;
      const nz = p.z + (dz / d) * move;
      // Height-aware lunge: skip the platform the attacker is standing on.
      const res = resolveCircleAtHeight(nx, nz, PLAYER_RADIUS, p.y, this.map.colliders);
      const lim = this.map.halfSize - PLAYER_RADIUS;
      p.x = clamp(res.x, -lim, lim);
      p.z = clamp(res.z, -lim, lim);
      this.syncMoveFromPlayer(p);
    }
    const dir: Vec3 = d > 1e-4 ? [dx / d, 0, dz / d] : [fx, 0, fz];
    const res = this.applyDamage(target, def.damage, p, { kind: 'voidblade', headshot: false, multiplier: 1 }, now);
    this.pushEvent({ type: 'shot', playerId: p.id, weapon: 'voidblade', origin, dir, hit: res.dealt > 0 || res.protected, targetId: target.id });
  }

  private doMelee(p: InternalPlayer, now: number): void {
    if (!p.alive || p.vehicleId || p.hasFlag || p.hasBall) return;
    if (now - p.lastMeleeAt < 650) return;
    p.lastMeleeAt = now;
    if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    const attackerEye = this.eyeHeight(p);
    let target: InternalPlayer | null = null;
    let bestDist = WEAPONS.pulse.meleeRange + 0.15;
    for (const o of this.players.values()) {
      if (!o.alive || o.id === p.id || o.team === p.team || o.vehicleId) continue;
      const dx = o.x - p.x;
      const dz = o.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > bestDist || d < 1e-4) continue;
      const dot = (fx * dx + fz * dz) / d;
      if (dot < 0.25) continue;
      const chestY = o.y + (o.crouching ? 0.8 : 1.15);
      if (segmentBlocked3D(p.x, attackerEye, p.z, o.x, chestY, o.z, this.map.colliders)) continue;
      bestDist = d;
      target = o;
    }
    if (!target) {
      this.pushEvent({ type: 'melee', playerId: p.id, hit: false, lunge: false });
      return;
    }
    const dx = target.x - p.x;
    const dz = target.z - p.z;
    const d = Math.hypot(dx, dz);
    let lunge = false;
    if (d > 1.15) {
      lunge = true;
      const move = d - 1.15;
      // Height-aware lunge: skip the platform the attacker is standing on.
      const res = resolveCircleAtHeight(p.x + (dx / d) * move, p.z + (dz / d) * move, PLAYER_RADIUS, p.y, this.map.colliders);
      const lim = this.map.halfSize - PLAYER_RADIUS;
      p.x = clamp(res.x, -lim, lim);
      p.z = clamp(res.z, -lim, lim);
      this.syncMoveFromPlayer(p);
    }
    const tfx = -Math.sin(target.yaw);
    const tfz = -Math.cos(target.yaw);
    const toAttackerX = (p.x - target.x) / Math.max(d, 0.001);
    const toAttackerZ = (p.z - target.z) / Math.max(d, 0.001);
    const behind = tfx * toAttackerX + tfz * toAttackerZ < -0.3;
    const dmg = behind ? 200 : 70;
    const res = this.applyDamage(target, dmg, p, { kind: 'melee', headshot: false, multiplier: 1 }, now);
    this.pushEvent({ type: 'melee', playerId: p.id, hit: res.dealt > 0 || res.protected, lunge });
  }

  // ---------- Vehicles ----------

  private handleInteract(p: InternalPlayer): void {
    if (!p.alive) return;
    if (p.vehicleId) {
      this.exitVehicle(p, false);
      return;
    }
    if (p.hasFlag || p.hasBall) return;
    let best: VehicleInternal | null = null;
    let bestD = VEHICLE_ENTER_RANGE;
    for (const v of this.vehicles.values()) {
      if (v.destroyedAt !== null || v.driverId) continue;
      const verticalTolerance = VEHICLE_SPECS[normalizeVehicleKind(v.kind)].enterVerticalTolerance;
      if (Math.abs(v.y - p.y) > verticalTolerance) continue;
      const d = dist2D(p.x, p.z, v.x, v.z);
      if (d <= bestD) {
        bestD = d;
        best = v;
      }
    }
    if (best) this.enterVehicle(p, best);
  }

  private enterVehicle(p: InternalPlayer, v: VehicleInternal): void {
    p.vehicleId = v.id;
    v.driverId = p.id;
    v.steer = 0;
    v.yawVel = 0;
    p.x = v.x;
    p.z = v.z;
    p.y = v.y + VEHICLE_SPECS[normalizeVehicleKind(v.kind)].seatHeight;
    p.yaw = v.yaw;
    v.turretYaw = 0;
    v.turretPitch = 0;
    p.pitch = 0;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.onGround = true;
    p.crouching = false;
    this.syncMoveFromPlayer(p, true);
    p.reloading = false;
    p.reloadEnd = null;
    p.zoomed = false;
    p.bubbleUntil = 0;
    p.input = { ...p.input, yaw: normalizeAngle(p.yaw), pitch: 0 };
    this.pushEvent({ type: 'vehicle', action: 'enter', playerId: p.id, vehicleId: v.id });
  }

  /**
   * Find a free spot beside a vehicle that fits a standing player, respecting
   * overhead decks/tunnel ceilings and avoiding other vehicles. Prefers the
   * driver's left/right side, then front/back diagonals, with a wider fallback ring.
   */
  private vehicleExitSpot(v: VehicleInternal): { x: number; z: number; y: number } {
    const lim = this.map.halfSize - PLAYER_RADIUS - 0.02;
    const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
    const sky = v.kind === 'skybike';
    const air = sky || v.kind === 'gunship';
    const vehRadius = spec.radius;
    const airSupport = air
      ? supportHeightAt(v.x, v.z, vehRadius, this.map.colliders, v.y + 0.5, this.map.ramps)
      : 0;
    const landedAir = air && v.y <= airSupport + 0.06;
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);
    // A Skybike rider must step clear of the long fork tips and rear tail. Ground hulls
    // keep the legacy Raider offsets and widen only for larger chassis such as the Goliath,
    // Tank and Gunship.
    const sideBase =
      v.kind === 'tank' ? 2.65
      : v.kind === 'gunship' ? 2.45
      : Math.max(2.0, vehRadius + 0.55);
    const frontNear =
      sky ? SKYBIKE_NOSE_EXTENT + PLAYER_RADIUS + 0.35
      : v.kind === 'tank' ? 3.1
      : Math.max(2.15, vehRadius + PLAYER_RADIUS + 0.28);
    const frontFar = sky ? frontNear + 0.55 : Math.max(2.7, frontNear + 0.55);
    const frontRing = sky ? frontNear + 0.65 : Math.max(3.5, frontNear + 1.2);
    const rearNear =
      sky ? SKYBIKE_TAIL_EXTENT + PLAYER_RADIUS + 0.25
      : v.kind === 'tank' ? 2.8
      : Math.max(2.15, vehRadius + PLAYER_RADIUS + 0.15);
    const rearFar = Math.max(2.7, rearNear);
    const rearRing = Math.max(3.5, rearNear + 0.65);
    const sideNear = sideBase;
    const sideFar = sideBase + 0.6;
    const sideRing = sideBase + 1.4;
    const candidates: [number, number][] = [
      [rx * sideNear, rz * sideNear],
      [-rx * sideNear, -rz * sideNear],
      [-fx * rearNear, -fz * rearNear],
      [fx * frontNear, fz * frontNear],
      [rx * sideFar, rz * sideFar],
      [-rx * sideFar, -rz * sideFar],
      [-fx * rearFar, -fz * rearFar],
      [fx * frontFar, fz * frontFar],
      [rx * sideNear - fx * rearNear, rz * sideNear - fz * rearNear],
      [-rx * sideNear - fx * rearNear, -rz * sideNear - fz * rearNear],
      [rx * sideNear + fx * frontNear, rz * sideNear + fz * frontNear],
      [-rx * sideNear + fx * frontNear, -rz * sideNear + fz * frontNear],
      [rx * sideRing, rz * sideRing],
      [-rx * sideRing, -rz * sideRing],
      [-fx * rearRing, -fz * rearRing],
      [fx * frontRing, fz * frontRing],
    ];
    for (const [ox, oz] of candidates) {
      const cx = v.x + ox;
      const cz = v.z + oz;
      if (Math.abs(cx) > lim || Math.abs(cz) > lim) continue;
      const sy = supportHeightAt(
        cx, cz, PLAYER_RADIUS, this.map.colliders,
        air ? v.y + 0.5 : v.y + 1.25, this.map.ramps,
      );
      if (air) {
        // Step down to the nearest surface below the hovering craft, never up through a deck.
        if (sy > v.y + 0.05) continue;
        // A landed flyer keeps its pilot on the same deck or surface instead of dropping off an edge.
        if (landedAir && v.y - sy > 1.25) continue;
      } else if (v.y <= 0.2) {
        // Preserve ground-level exit behavior: never teleport onto a crate or ramp wedge.
        if (Math.abs(sy - v.y) > 0.15) continue;
      } else if (Math.abs(sy - v.y) > 1.25) {
        // Elevated ground-vehicle exits stay on the same deck or a flush ramp.
        continue;
      }
      if (!circleFreeAtHeight(cx, cz, PLAYER_RADIUS, sy, PLAYER_HEIGHT, this.map.halfSize, this.map.colliders)) continue;
      // Do not step out into another vehicle at the same elevation.
      let blockedByVehicle = false;
      for (const other of this.vehicles.values()) {
        if (other.destroyedAt !== null) continue;
        if (Math.abs(other.y - sy) > 2.4) continue;
        if (dist2D(cx, cz, other.x, other.z) < vehRadius + PLAYER_RADIUS + 0.05) {
          blockedByVehicle = true;
          break;
        }
      }
      if (!blockedByVehicle) return { x: cx, z: cz, y: sy };
    }
    // Fallback: push out of any solid geometry at the vehicle position, using the
    // highest standable surface at or below the vehicle.
    let fallbackY = supportHeightAt(
      v.x, v.z, PLAYER_RADIUS, this.map.colliders,
      air ? v.y + 0.5 : Math.max(0, v.y + 1.25), this.map.ramps,
    );
    if (!air && v.y <= 0.2) fallbackY = 0;
    if (air && fallbackY > v.y) fallbackY = 0;
    const res = resolveCircleVsCollidersAtHeight(v.x, v.z, PLAYER_RADIUS, fallbackY, PLAYER_HEIGHT, this.map.colliders);
    return { x: clamp(res.x, -lim, lim), z: clamp(res.z, -lim, lim), y: fallbackY };
  }

  private exitVehicle(p: InternalPlayer, silent: boolean): void {
    const id = p.vehicleId;
    if (!id) return;
    const v = this.vehicles.get(id);
    p.vehicleId = null;
    if (v) {
      if (v.driverId === p.id) v.driverId = null;
      // Stop the parked vehicle immediately so a same-tick snapshot cannot coast on stale velocity.
      v.speed = 0;
      v.vx = 0;
      v.vz = 0;
      v.steer = 0;
      v.yawVel = 0;
      v.boost = 0;
      v.turretYaw = 0;
      v.turretPitch = 0;
      const spot = this.vehicleExitSpot(v);
      p.x = spot.x;
      p.z = spot.z;
      p.y = spot.y;
      p.onGround = true;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      this.syncMoveFromPlayer(p, true);
      if (!silent) this.pushEvent({ type: 'vehicle', action: 'exit', playerId: p.id, vehicleId: v.id });
    }
  }

  /** Keep unmanned vehicles settled: wrecked air craft drop, parked aircraft hover, parked ground vehicles hold deck/ramp height and pitch. */
  private settleUnmannedVehicle(v: VehicleInternal, sky: boolean, radius: number, dt: number): void {
    const gunship = v.kind === 'gunship';
    if (sky || gunship) {
      if (v.destroyedAt !== null) {
        const support = supportHeightAt(v.x, v.z, radius, this.map.colliders, v.y + 0.5, this.map.ramps);
        v.vy = Math.max(v.vy - 22 * dt, -30);
        let ny = v.y + v.vy * dt;
        if (ny <= support) {
          ny = support;
          v.vy = 0;
        } else if (ny < 0) {
          ny = 0;
          v.vy = 0;
        }
        v.y = ny;
        v.pitch = approach(v.pitch, clamp(v.vy * 0.03, -0.4, 0.4), 5 * dt);
        return;
      }
      const support = supportHeightAt(v.x, v.z, radius, this.map.colliders, v.y + 0.6, this.map.ramps);
      const hoverH = gunship ? GUNSHIP_HOVER_HEIGHT : SKYBIKE_HOVER_HEIGHT;
      const vertAccel = gunship ? GUNSHIP_VERTICAL_ACCEL : SKYBIKE_VERTICAL_ACCEL;
      const maxAirAlt = gunship ? GUNSHIP_MAX_ALTITUDE : SKYBIKE_MAX_ALTITUDE;
      const hoverY = support + hoverH;
      // Parked aircraft hold their current altitude; a landed craft stays on the ground.
      v.vy = approach(v.vy, 0, vertAccel * dt);
      const ceil = sky
        ? skybikeCeilingLimit(v.x, v.z, v.yaw, v.y, SKYBIKE_RIDER_HEIGHT, this.map.colliders)
        : vehicleCeilingLimit(v.x, v.z, radius, v.y, GUNSHIP_COLLISION_HEIGHT, this.map.colliders);
      const floor = Math.max(0, Math.min(support, ceil));
      let ny = v.y + v.vy * dt;
      if (ny > ceil) {
        ny = Math.max(0, ceil);
        if (v.vy > 0) v.vy = 0;
      }
      const maxAlt = Math.max(maxAirAlt, hoverY);
      if (ny > maxAlt) {
        ny = maxAlt;
        if (v.vy > 0) v.vy = 0;
      }
      if (ny < floor) {
        ny = floor;
        if (v.vy < 0) v.vy = 0;
      }
      v.y = ny;
      v.pitch = approach(v.pitch, 0, 3 * dt);
      return;
    }
    const supportRadius = radius * 1.6;
    let support = supportHeightAt(v.x, v.z, supportRadius, this.map.colliders, v.y + 0.75, this.map.ramps);
    if (v.y > support + 0.9) {
      v.vy = Math.max(v.vy - 22 * dt, -30);
      v.y += v.vy * dt;
      if (v.y <= support) {
        v.y = support;
        v.vy = 0;
      } else if (v.y < 0) {
        v.y = 0;
        v.vy = 0;
      }
    } else {
      v.y = support;
      v.vy = 0;
    }
    support = supportHeightAt(v.x, v.z, supportRadius, this.map.colliders, v.y + 0.2, this.map.ramps);
    if (Math.abs(v.y - support) <= 0.12) {
      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      const probe = 1.35;
      const frontY = supportHeightAt(v.x + fx * probe, v.z + fz * probe, radius, this.map.colliders, v.y + 0.8, this.map.ramps);
      const backY = supportHeightAt(v.x - fx * probe, v.z - fz * probe, radius, this.map.colliders, v.y + 0.8, this.map.ramps);
      const frontDelta = clamp(frontY - v.y, -0.85, 0.85);
      const backDelta = clamp(backY - v.y, -0.85, 0.85);
      v.pitch = approach(v.pitch, clamp(Math.atan2(frontDelta - backDelta, probe * 2), -0.55, 0.55), 9 * dt);
    } else {
      v.pitch = approach(v.pitch, clamp(v.vy * 0.03, -0.4, 0.4), 9 * dt);
    }
  }

  /** Nearest enemy pilot target for the Skybike's automatic missile lock along the current aim yaw. */
  private findSkybikeLockTarget(v: VehicleInternal, owner: InternalPlayer, aimYaw = v.yaw): InternalPlayer | null {
    const fx = -Math.sin(aimYaw);
    const fz = -Math.cos(aimYaw);
    let front: InternalPlayer | null = null;
    let frontDist = Infinity;
    let close: InternalPlayer | null = null;
    let closeDist = Infinity;
    for (const p of this.players.values()) {
      if (!p.alive || p.id === owner.id || p.team === owner.team) continue;
      const dx = p.x - v.x;
      const dy = p.y - v.y;
      const dz = p.z - v.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > SKYBIKE_MISSILE_LOCK_RANGE) continue;
      const flat = Math.hypot(dx, dz);
      const dot = flat > 1e-4 ? (dx * fx + dz * fz) / flat : 1;
      if (dot >= 0.2 && d < frontDist) {
        frontDist = d;
        front = p;
      }
      if (d <= SKYBIKE_MISSILE_CLOSE_LOCK_RANGE && d < closeDist) {
        closeDist = d;
        close = p;
      }
    }
    return front ?? close;
  }

  private updateVehicles(now: number, dt: number): void {
    for (const v of this.vehicles.values()) {
      v.lockTargetId = null;
      const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
      const sky = v.kind === 'skybike';
      const gunship = v.kind === 'gunship';
      const tank = v.kind === 'tank';
      const air = sky || gunship;
      const radius = spec.radius;
      const bodyHeight =
        sky ? SKYBIKE_RIDER_HEIGHT
        : gunship ? GUNSHIP_COLLISION_HEIGHT
        : tank ? TANK_COLLISION_HEIGHT
        : spec.collisionHeight;
      const topSpeed = tank ? TANK_SPEED : gunship ? GUNSHIP_SPEED : spec.speed;
      const topBoostSpeed = tank ? TANK_BOOST_SPEED : gunship ? GUNSHIP_BOOST_SPEED : spec.boostSpeed;
      const accel = tank ? TANK_ACCEL : gunship ? GUNSHIP_ACCEL : spec.accel;
      const reverseAccel = tank ? TANK_REVERSE_ACCEL : gunship ? GUNSHIP_REVERSE_ACCEL : spec.reverseAccel;
      const boostAccel = tank ? TANK_BOOST_ACCEL : gunship ? GUNSHIP_BOOST_ACCEL : spec.boostAccel;
      const brake = tank ? TANK_BRAKE : gunship ? GUNSHIP_BRAKE : spec.brake;
      const coastDrag = tank ? TANK_COAST_DRAG : gunship ? GUNSHIP_COAST_DRAG : spec.coastDrag;
      const steerResponse = tank || gunship ? VEHICLE_STEER_RESPONSE : spec.steerResponse;
      const steerReturn = tank || gunship ? VEHICLE_STEER_RETURN : spec.steerReturn;
      const maxYawRate = tank ? TANK_MAX_YAW_RATE : gunship ? GUNSHIP_MAX_YAW_RATE : spec.maxYawRate;
      const yawResponse = tank || gunship ? VEHICLE_YAW_RESPONSE : spec.yawResponse;
      const yawReturn = tank || gunship ? VEHICLE_YAW_RETURN : spec.yawReturn;
      const collisionScrub = tank || gunship ? VEHICLE_COLLISION_SCRUB : spec.collisionScrub;
      const supportRadius = air ? radius : radius * 1.6;

      if (v.destroyedAt !== null) {
        if (now - v.destroyedAt >= VEHICLE_RESPAWN_MS && !this.vehicleSpawnBlocked(v)) {
          this.respawnVehicle(v);
        } else {
          v.speed = 0;
          v.vx = 0;
          v.vz = 0;
          v.steer = 0;
          v.yawVel = 0;
          v.boost = 0;
          v.turretYaw = 0;
          v.turretPitch = 0;
          this.settleUnmannedVehicle(v, sky, radius, dt);
          continue;
        }
      }
      let driver = v.driverId ? this.players.get(v.driverId) : null;
      if (driver && (!driver.alive || driver.vehicleId !== v.id)) {
        if (driver.vehicleId === v.id) driver.vehicleId = null;
        driver = null;
      }
      if (!driver) {
        v.driverId = null;
        v.speed = 0;
        v.vx = 0;
        v.vz = 0;
        v.steer = 0;
        v.yawVel = 0;
        v.boost = 0;
        v.turretYaw = 0;
        v.turretPitch = 0;
        this.settleUnmannedVehicle(v, sky, radius, dt);
        continue;
      }
      const inp = driver.input;
      const throttle = Number.isFinite(inp.forward) ? clamp(inp.forward, -1, 1) : 0;
      const lockAimYaw = Number.isFinite(inp.yaw) ? normalizeAngle(inp.yaw) : v.yaw;
      v.lockTargetId = sky ? (this.findSkybikeLockTarget(v, driver, lockAimYaw)?.id ?? null) : null;
      const rawSteer = inp.steer ?? inp.strafe;
      const steerTarget = Number.isFinite(rawSteer) ? clamp(rawSteer, -1, 1) : 0;
      const wantsBoost = (air ? Boolean(inp.zoom || inp.sprint) : Boolean(inp.jump || inp.sprint)) && throttle > 0;

      // Smoothed analog steering: no snap on mouse/keyboard input and clean self-centering.
      const steerSpeed = Math.abs(steerTarget) > 0.01 ? steerResponse : steerReturn;
      v.steer = approach(v.steer, steerTarget, steerSpeed * dt);
      if (steerTarget === 0 && Math.abs(v.steer) < 0.01) v.steer = 0;

      // Smooth throttle/reverse acceleration with braking when throttle opposes motion.
      const boosting = wantsBoost && v.speed >= -0.2;
      if (throttle > 0) {
        if (v.speed < -0.1) {
          v.speed = approach(v.speed, 0, brake * throttle * dt);
        } else {
          const maxSpeed = boosting ? topBoostSpeed : topSpeed;
          const useAccel = boosting ? boostAccel : accel;
          v.speed = approach(v.speed, maxSpeed * throttle, useAccel * dt);
        }
      } else if (throttle < 0) {
        if (v.speed > 0.1) {
          v.speed = approach(v.speed, 0, brake * -throttle * dt);
        } else {
          v.speed = approach(v.speed, -topSpeed * -throttle, reverseAccel * -throttle * dt);
        }
      } else {
        v.speed = approach(v.speed, 0, coastDrag * dt);
        if (Math.abs(v.speed) < 0.03) v.speed = 0;
      }

      // Speed-sensitive yaw with low-speed assist, boost taper and reverse steering sign.
      // Tanks and VTOL gunships can also pivot in place while turning.
      const absSpeed = Math.abs(v.speed);
      const canSteer = Math.abs(v.steer) > 0.01 && (tank || gunship || absSpeed > 0.15 || Math.abs(throttle) > 0.01);
      if (canSteer) {
        const lowSpeedAssist = 0.55 + 0.45 * Math.min(1, absSpeed / 6);
        const boostTaper = 1 - 0.25 * clamp((absSpeed - topSpeed) / Math.max(0.01, topBoostSpeed - topSpeed), 0, 1);
        const reverseSign = v.speed < -0.05 ? -1 : 1;
        const targetYawVel = -v.steer * maxYawRate * lowSpeedAssist * boostTaper * reverseSign;
        v.yawVel = approach(v.yawVel, targetYawVel, yawResponse * dt);
      } else {
        v.yawVel = approach(v.yawVel, 0, yawReturn * dt);
      }
      if (Math.abs(v.yawVel) < 0.0005) v.yawVel = 0;
      v.yaw = normalizeAngle(v.yaw + v.yawVel * dt);

      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      const intendedVx = fx * v.speed;
      const intendedVz = fz * v.speed;
      const moveX = intendedVx * dt;
      const moveZ = intendedVz * dt;
      const moveDist = Math.hypot(moveX, moveZ);
      const lim = this.map.halfSize - radius;
      const steps = moveDist > 1e-6 ? Math.max(1, Math.ceil(moveDist / 0.45)) : 1;
      const sx = moveDist > 1e-6 ? moveX / steps : 0;
      const sz = moveDist > 1e-6 ? moveZ / steps : 0;
      let nx = v.x + moveX;
      let nz = v.z + moveZ;
      let collided = false;
      let curY = v.y;
      let curVy = v.vy;
      let airGrounded = false;

      if (air) {
        // Vertical flight: Space rises, C descends, and releasing both holds current altitude.
        // C can descend all the way to the surface to land; the craft stays landed until Space.
        const support = supportHeightAt(v.x, v.z, radius, this.map.colliders, v.y + 0.6, this.map.ramps);
        const hoverH = gunship ? GUNSHIP_HOVER_HEIGHT : SKYBIKE_HOVER_HEIGHT;
        const ascSpeed = gunship ? GUNSHIP_ASCEND_SPEED : SKYBIKE_ASCEND_SPEED;
        const descSpeed = gunship ? GUNSHIP_DESCEND_SPEED : SKYBIKE_DESCEND_SPEED;
        const vertAccel = gunship ? GUNSHIP_VERTICAL_ACCEL : SKYBIKE_VERTICAL_ACCEL;
        const maxAirAlt = gunship ? GUNSHIP_MAX_ALTITUDE : SKYBIKE_MAX_ALTITUDE;
        const hoverY = support + hoverH;
        const wantsUp = Boolean(inp.jump) && !inp.crouch;
        const wantsDown = Boolean(inp.crouch);
        let targetVy: number;
        if (wantsDown) targetVy = -descSpeed;
        else if (wantsUp) targetVy = ascSpeed * (boosting ? 1.15 : 1);
        else targetVy = 0;
        curVy = approach(v.vy, targetVy, vertAccel * dt);
        let ny = v.y + curVy * dt;
        const ceil = sky
          ? skybikeCeilingLimit(v.x, v.z, v.yaw, v.y, bodyHeight, this.map.colliders)
          : vehicleCeilingLimit(v.x, v.z, radius, v.y, bodyHeight, this.map.colliders);
        const groundFloor = Math.max(0, Math.min(support, ceil));
        if (ny > ceil) {
          ny = Math.max(0, ceil);
          if (curVy > 0) curVy = 0;
        }
        const maxAlt = Math.max(maxAirAlt, hoverY);
        if (ny > maxAlt) {
          ny = maxAlt;
          if (curVy > 0) curVy = 0;
        }
        if (ny < groundFloor) {
          ny = groundFloor;
          if (curVy < 0) curVy = 0;
        }
        curY = ny;

        // Height-aware flight collision at the new altitude: clears low cover when high enough.
        let px = v.x;
        let pz = v.z;
        if (moveDist > 1e-6) {
          for (let i = 0; i < steps; i++) {
            px += sx;
            pz += sz;
            const res = sky
              ? resolveSkybikeFootprint(px, pz, v.yaw, curY, bodyHeight, this.map.colliders)
              : resolveCircleVsCollidersAtHeight(px, pz, radius, curY, bodyHeight, this.map.colliders);
            px = res.x;
            pz = res.z;
            if (res.hit) collided = true;
          }
          nx = px;
          nz = pz;
        } else {
          const res = sky
            ? resolveSkybikeFootprint(v.x, v.z, v.yaw, curY, bodyHeight, this.map.colliders)
            : resolveCircleVsCollidersAtHeight(v.x, v.z, radius, curY, bodyHeight, this.map.colliders);
          if (res.hit) {
            nx = res.x;
            nz = res.z;
            collided = true;
          }
        }
        // Rising ground, ramps and decks under the new position carry the craft up so it
        // cannot sink into terrain while flying or rolling along the ground.
        const movedSupport = supportHeightAt(nx, nz, radius, this.map.colliders, curY + 0.6, this.map.ramps);
        if (curY < movedSupport) {
          curY = movedSupport;
          if (curVy < 0) curVy = 0;
        }
        airGrounded = curY <= movedSupport + 0.06;
      } else if (moveDist > 1e-6) {
        // Raider & Tank: sub-stepped ramp/deck tracking with step-up, snap-down, airborne gravity
        // and height-aware collision so walls block while the deck it stands on does not.
        const subDt = dt / steps;
        let px = v.x;
        let pz = v.z;
        for (let i = 0; i < steps; i++) {
          px += sx;
          pz += sz;
          let sup = supportHeightAt(px, pz, supportRadius, this.map.colliders, curY + 0.75, this.map.ramps);
          if (curY > sup + 0.9) {
            curVy = Math.max(curVy - 22 * subDt, -30);
            curY += curVy * subDt;
            sup = supportHeightAt(px, pz, supportRadius, this.map.colliders, curY + 0.75, this.map.ramps);
            if (curY <= sup) {
              curY = sup;
              curVy = 0;
            } else if (curY < 0) {
              curY = 0;
              curVy = 0;
            }
          } else {
            curY = sup;
            curVy = 0;
          }
          const res = resolveCircleVsCollidersAtHeight(px, pz, radius, curY, bodyHeight, this.map.colliders);
          if (res.hit) {
            px = res.x;
            pz = res.z;
            collided = true;
            const resolvedSup = supportHeightAt(px, pz, supportRadius, this.map.colliders, curY + 0.75, this.map.ramps);
            if (resolvedSup >= curY - 0.9) {
              curY = resolvedSup;
              curVy = 0;
            }
          }
        }
        nx = px;
        nz = pz;
      } else {
        // Stationary ground vehicle still settles onto support or falls when left over an edge.
        const sup = supportHeightAt(v.x, v.z, supportRadius, this.map.colliders, curY + 0.75, this.map.ramps);
        if (curY > sup + 0.9) {
          curVy = Math.max(curVy - 22 * dt, -30);
          curY += curVy * dt;
          if (curY <= sup) {
            curY = sup;
            curVy = 0;
          } else if (curY < 0) {
            curY = 0;
            curVy = 0;
          }
        } else {
          curY = sup;
          curVy = 0;
        }
      }
      // Arena bounds follow the whole footprint, not only the center circle.
      let minX = -lim;
      let maxX = lim;
      let minZ = -lim;
      let maxZ = lim;
      if (sky) {
        minX = -Infinity;
        maxX = Infinity;
        minZ = -Infinity;
        maxZ = Infinity;
        for (const probe of SKYBIKE_COLLISION_PROBES) {
          const ox = fx * probe.offset;
          const oz = fz * probe.offset;
          minX = Math.max(minX, -this.map.halfSize + probe.radius - ox);
          maxX = Math.min(maxX, this.map.halfSize - probe.radius - ox);
          minZ = Math.max(minZ, -this.map.halfSize + probe.radius - oz);
          maxZ = Math.min(maxZ, this.map.halfSize - probe.radius - oz);
        }
      }
      const boundary = nx < minX - 1e-6 || nx > maxX + 1e-6 || nz < minZ - 1e-6 || nz > maxZ + 1e-6;
      const tx = clamp(nx, minX, maxX);
      const tz = clamp(nz, minZ, maxZ);
      const dx = tx - v.x;
      const dz = tz - v.z;
      if (collided || boundary) {
        const dtSafe = Math.max(dt, 1e-4);
        const actualSpeed = Math.hypot(dx, dz) / dtSafe;
        const direction = v.speed < 0 ? -1 : 1;
        const slideSpeed = clamp(actualSpeed * direction, -topBoostSpeed, topBoostSpeed);
        v.speed = approach(v.speed, slideSpeed, collisionScrub * dt);
        v.vx = dx / dtSafe;
        v.vz = dz / dtSafe;
      } else {
        v.vx = intendedVx;
        v.vz = intendedVz;
      }
      v.x = tx;
      v.z = tz;
      v.y = curY;
      v.vy = curVy;
      v.boost = clamp(boosting ? v.boost + dt * 2.5 : v.boost - dt * 2.5, 0, 1);
      v.wheelSpin += (v.speed * dt) / (sky ? 0.4 : 0.45);

      if (air) {
        const forwardTilt = gunship && !airGrounded ? clamp(-v.speed * 0.011, -0.24, 0.24) : 0;
        const liftTilt = boosting && !airGrounded ? (gunship ? -0.06 : 0.07) : 0;
        const targetPitch = airGrounded ? 0 : clamp(curVy * 0.025 + forwardTilt + liftTilt, -0.35, 0.35);
        v.pitch = approach(v.pitch, targetPitch, 5 * dt);
      } else {
        const groundProbe = supportHeightAt(v.x, v.z, supportRadius, this.map.colliders, curY + 0.2, this.map.ramps);
        let targetPitch: number;
        if (Math.abs(curY - groundProbe) <= 0.12) {
          const probe = tank ? 1.85 : 1.35;
          const frontY = supportHeightAt(v.x + fx * probe, v.z + fz * probe, radius, this.map.colliders, curY + 0.8, this.map.ramps);
          const backY = supportHeightAt(v.x - fx * probe, v.z - fz * probe, radius, this.map.colliders, curY + 0.8, this.map.ramps);
          const frontDelta = clamp(frontY - curY, -0.85, 0.85);
          const backDelta = clamp(backY - curY, -0.85, 0.85);
          targetPitch = clamp(Math.atan2(frontDelta - backDelta, probe * 2), -0.55, 0.55);
        } else {
          targetPitch = clamp(curVy * 0.03, -0.4, 0.4);
        }
        v.pitch = approach(v.pitch, targetPitch, 9 * dt);
      }

      const seatY = sky ? SKYBIKE_SEAT_HEIGHT : gunship ? GUNSHIP_SEAT_HEIGHT : spec.seatHeight;
      driver.x = v.x;
      driver.z = v.z;
      driver.y = v.y + seatY;
      driver.vx = v.vx;
      driver.vz = v.vz;
      driver.vy = air ? v.vy : 0;
      driver.onGround = true;
      driver.crouching = false;
      driver.yaw = normalizeAngle(inp.yaw);
      driver.pitch = Number.isFinite(inp.pitch) ? clamp(inp.pitch, -1.25, 1.25) : 0;
      // Parked vehicles may swing their aim with the mouse like a turret. Shots already
      // follow the driver yaw/pitch, so the snapshot only mirrors the turret pose.
      const parkedForAim = Math.abs(v.speed) < VEHICLE_TURRET_AIM_MAX_SPEED && Math.abs(throttle) < 0.01;
      const rawAim = normalizeAngle(driver.yaw - v.yaw);
      const targetAimYaw = clamp(rawAim, -spec.turretTraverse, spec.turretTraverse);
      if (parkedForAim) {
        v.turretYaw = Math.abs(rawAim) < 0.02 ? 0 : targetAimYaw;
      } else if (tank) {
        // Tank turret keeps independent 360-degree tracking while the hull moves.
        const diff = normalizeAngle(targetAimYaw - v.turretYaw);
        const maxStep = 4.2 * dt;
        v.turretYaw = normalizeAngle(v.turretYaw + clamp(diff, -maxStep, maxStep));
      } else {
        v.turretYaw = 0;
      }
      v.turretPitch = clamp(driver.pitch, -0.6, 0.6);

      if (Math.abs(v.speed) > (tank ? 4.5 : 6)) {
        for (const victim of this.players.values()) {
          if (!victim.alive || victim.vehicleId || victim.team === driver.team) continue;
          if (dist2D(v.x, v.z, victim.x, victim.z) > radius + PLAYER_RADIUS + 0.25) continue;
          if (victim.y > v.y + bodyHeight + 0.15 || victim.y + PLAYER_HEIGHT < v.y - 0.15) continue;
          if (now < (v.ram.get(victim.id) ?? 0)) continue;
          v.ram.set(victim.id, now + 750);
          const ramDmg = tank
            ? 78 + Math.abs(v.speed) * 2.2
            : (55 + Math.abs(v.speed) * 1.4) * spec.ramMultiplier;
          this.applyDamage(victim, ramDmg, driver, { kind: 'vehicle', headshot: false, multiplier: 1 }, now);
        }
      }
    }
  }

  /** Release the Skybike's unlimited M.O.A.B. secondary (RMB edge). */
  private launchMoab(p: InternalPlayer, now: number): void {
    if (!p.alive || !p.vehicleId) return;
    const v = this.vehicles.get(p.vehicleId);
    if (!v || v.destroyedAt !== null) return;
    if (normalizeVehicleKind(v.kind) !== 'skybike') return;
    if (now - p.lastMoabAt < MOAB_FIRE_INTERVAL) return;
    if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
    p.lastMoabAt = now;
    const origin: Vec3 = [n3(v.x), n3(Math.max(0.6, v.y - 0.6)), n3(v.z)];
    this.projectiles.push({
      id: randomId('mb-'),
      kind: 'moab',
      ownerId: p.id,
      team: p.team,
      x: origin[0],
      y: origin[1],
      z: origin[2],
      vx: n3(v.vx * 0.5),
      vy: -MOAB_FALL_SPEED,
      vz: n3(v.vz * 0.5),
      stickyTarget: null,
      createdAt: now,
      fuseAt: now + MOAB_FUSE_MS,
      dead: false,
    });
    this.pushEvent({ type: 'moab', playerId: p.id, origin });
    // Launch is a feed announcement; the big blast ring belongs to the detonation.
    this.recordReplayEvent({
      type: 'announce',
      text: `${p.name} released a M.O.A.B.`,
      team: p.team,
      x: n1(origin[0]),
      z: n1(origin[2]),
    });
    this.pushEvent({
      type: 'announce',
      text: 'M.O.A.B. INBOUND',
      subtitle: 'MOTHER OF ALL BOMBS',
      tone: 'bad',
    });
  }

  private processInVehicleFire(p: InternalPlayer, now: number): void {
    if (!p.alive || !p.vehicleId) return;
    const v = this.vehicles.get(p.vehicleId);
    if (!v || v.destroyedAt !== null) return;
    p.zoomed = Boolean(p.input.zoom);
    if (!p.input.fire) return;
    const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
    if (spec.kind === 'skybike') {
      // Unlimited seeking missiles: dual pods launch alternately and auto-lock.
      if (now - p.lastShotAt < SKYBIKE_MISSILE_FIRE_INTERVAL * 1000) return;
      if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
      p.lastShotAt = now;
      const target = this.findSkybikeLockTarget(v, p, p.yaw);
      const targetId = target?.id ?? null;
      v.lockTargetId = targetId;
      const side = v.nextMissileSide;
      v.nextMissileSide = side === -1 ? 1 : -1;
      const rx = Math.cos(v.yaw);
      const rz = -Math.sin(v.yaw);
      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      const lateral = side * SKYBIKE_MISSILE_MUZZLE_SPACING;
      const origin: Vec3 = [
        n3(v.x + rx * lateral + fx * 0.2),
        n3(v.y + SKYBIKE_MISSILE_ORIGIN_HEIGHT),
        n3(v.z + rz * lateral + fz * 0.2),
      ];
      const dir = forwardFrom(p.yaw, p.pitch);
      this.projectiles.push({
        id: randomId('ms-'),
        kind: 'missile',
        ownerId: p.id,
        team: p.team,
        x: origin[0],
        y: origin[1],
        z: origin[2],
        vx: dir[0] * SKYBIKE_MISSILE_SPEED,
        vy: dir[1] * SKYBIKE_MISSILE_SPEED,
        vz: dir[2] * SKYBIKE_MISSILE_SPEED,
        targetId,
        stickyTarget: null,
        createdAt: now,
        fuseAt: now + SKYBIKE_MISSILE_LIFETIME_MS,
        dead: false,
      });
      this.pushEvent({ type: 'missile', playerId: p.id, origin, targetId });
      return;
    }
    if (v.kind === 'tank') {
      // M1A-V Vanguard 120mm AP-HE main cannon.
      if (now - p.lastShotAt < TANK_SHELL_FIRE_INTERVAL * 1000) return;
      if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
      p.lastShotAt = now;
      const aimPitch = clamp(p.pitch, -0.35, 0.65);
      const dir = forwardFrom(p.yaw, aimPitch);
      v.turretYaw = clamp(normalizeAngle(p.yaw - v.yaw), -spec.turretTraverse, spec.turretTraverse);
      const origin: Vec3 = [
        n3(v.x + dir[0] * 2.4),
        n3(v.y + 1.85 + dir[1] * 2.0),
        n3(v.z + dir[2] * 2.4),
      ];
      this.projectiles.push({
        id: randomId('sh-'),
        kind: 'shell',
        ownerId: p.id,
        team: p.team,
        x: origin[0],
        y: origin[1],
        z: origin[2],
        vx: dir[0] * TANK_SHELL_SPEED,
        vy: dir[1] * TANK_SHELL_SPEED,
        vz: dir[2] * TANK_SHELL_SPEED,
        stickyTarget: null,
        createdAt: now,
        fuseAt: now + TANK_SHELL_LIFETIME_MS,
        dead: false,
      });
      this.pushEvent({ type: 'shot', playerId: p.id, weapon: 'rocket', origin, dir, hit: false });
      return;
    }
    if (v.kind === 'gunship') {
      // AH-9 Kestrel: 30mm chin chain gun + periodic wing-pod lock-on rockets.
      if (now - p.lastShotAt >= GUNSHIP_CANNON_FIRE_INTERVAL * 1000) {
        if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
        p.lastShotAt = now;
        const spread = p.input.zoom ? 0.005 : 0.015;
        const yaw = p.yaw + (Math.random() + Math.random() - 1) * spread;
        const pitch = clamp(p.pitch + (Math.random() + Math.random() - 1) * spread, -1.45, 1.45);
        const dir = forwardFrom(yaw, pitch);
        const fx = -Math.sin(v.yaw);
        const fz = -Math.cos(v.yaw);
        const origin: Vec3 = [n3(v.x + fx * 1.9), n3(v.y + 0.55), n3(v.z + fz * 1.9)];
        const res = this.traceHitscan(p, origin, dir, 115, now, GUNSHIP_CANNON_DAMAGE, 1.25, 'turret');
        this.pushEvent({
          type: 'shot',
          playerId: p.id,
          weapon: 'turret',
          origin,
          dir,
          hit: res.connected,
          ...(res.targetId ? { targetId: res.targetId } : {}),
        });
      }
      if (now - v.lastRocketAt >= GUNSHIP_ROCKET_INTERVAL * 1000) {
        v.lastRocketAt = now;
        const target = this.findSkybikeLockTarget(v, p, p.yaw);
        const targetId = target?.id ?? null;
        v.lockTargetId = targetId;
        const side = v.nextMissileSide;
        v.nextMissileSide = side === -1 ? 1 : -1;
        const rx = Math.cos(v.yaw);
        const rz = -Math.sin(v.yaw);
        const fx = -Math.sin(v.yaw);
        const fz = -Math.cos(v.yaw);
        const origin: Vec3 = [
          n3(v.x + rx * side * 1.45 + fx * 0.4),
          n3(v.y + 0.95),
          n3(v.z + rz * side * 1.45 + fz * 0.4),
        ];
        const dir = forwardFrom(p.yaw, p.pitch);
        this.projectiles.push({
          id: randomId('ms-'),
          kind: 'missile',
          ownerId: p.id,
          team: p.team,
          x: origin[0],
          y: origin[1],
          z: origin[2],
          vx: dir[0] * GUNSHIP_ROCKET_SPEED,
          vy: dir[1] * GUNSHIP_ROCKET_SPEED,
          vz: dir[2] * GUNSHIP_ROCKET_SPEED,
          targetId,
          stickyTarget: null,
          createdAt: now,
          fuseAt: now + SKYBIKE_MISSILE_LIFETIME_MS,
          dead: false,
        });
        this.pushEvent({ type: 'missile', playerId: p.id, origin, targetId });
      }
      return;
    }
    const def = spec.cannon;
    if (!def) return;
    if (now - p.lastShotAt < 1000 / def.fireRate) return;
    if (now < p.respawnProtectUntil) p.respawnProtectUntil = now;
    p.lastShotAt = now;
    const spread = p.input.zoom ? def.spreadZoom : def.spreadHip;
    const yaw = p.yaw + (Math.random() + Math.random() - 1) * spread;
    const pitch = clamp(p.pitch + (Math.random() + Math.random() - 1) * spread, -1.45, 1.45);
    const dir = forwardFrom(yaw, pitch);
    const origin: Vec3 = [n3(p.x), n3(p.y + def.originHeight), n3(p.z)];
    const res = this.traceHitscan(p, origin, dir, def.range, now, def.damage, 1, 'turret');
    this.pushEvent({ type: 'shot', playerId: p.id, weapon: 'turret', origin, dir, hit: res.connected, ...(res.targetId ? { targetId: res.targetId } : {}) });
  }

  private damageVehicle(v: VehicleInternal, amount: number, attacker: InternalPlayer | null, now: number): void {
    if (v.destroyedAt !== null || !(amount > 0)) return;
    const driver = v.driverId ? this.players.get(v.driverId) : null;
    if (driver && hasActiveDeveloperMode(driver)) return;
    v.health = Math.max(0, v.health - amount);
    if (v.health <= 0) this.destroyVehicle(v, attacker, now);
  }

  /** True while a living player stands on the pad where this vehicle would rebuild. */
  private vehicleSpawnBlocked(v: VehicleInternal): boolean {
    const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
    const reach = spec.radius + PLAYER_RADIUS + 0.05;
    for (const p of this.players.values()) {
      if (!p.alive || p.vehicleId) continue;
      if (dist2D(p.x, p.z, v.spawnX, v.spawnZ) > reach) continue;
      if (p.y > v.spawnY + spec.collisionHeight || p.y + PLAYER_HEIGHT < v.spawnY - 0.5) continue;
      return true;
    }
    return false;
  }

  /** Rebuilds a destroyed vehicle at its spawn pad with full health. */
  private respawnVehicle(v: VehicleInternal): void {
    const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
    v.x = v.spawnX;
    v.y = v.spawnY;
    v.z = v.spawnZ;
    v.yaw = v.spawnYaw;
    v.vx = 0;
    v.vy = 0;
    v.vz = 0;
    v.pitch = 0;
    v.speed = 0;
    v.steer = 0;
    v.yawVel = 0;
    v.health = spec.maxHealth;
    v.maxHealth = spec.maxHealth;
    v.driverId = null;
    v.boost = 0;
    v.wheelSpin = 0;
    v.destroyedAt = null;
    v.ram.clear();
    v.nextMissileSide = -1;
    v.lastRocketAt = 0;
    v.lockTargetId = null;
    v.turretYaw = 0;
    v.turretPitch = 0;
  }

  private destroyVehicle(v: VehicleInternal, attacker: InternalPlayer | null, now: number): void {
    if (v.destroyedAt !== null) return;
    v.destroyedAt = now;
    v.health = 0;
    v.speed = 0;
    v.vx = 0;
    v.vz = 0;
    v.steer = 0;
    v.yawVel = 0;
    v.boost = 0;
    v.vy = 0;
    v.turretYaw = 0;
    v.turretPitch = 0;
    const driver = v.driverId ? this.players.get(v.driverId) : null;
    v.driverId = null;
    if (driver && driver.vehicleId === v.id) {
      driver.vehicleId = null;
      const spot = this.vehicleExitSpot(v);
      driver.x = spot.x;
      driver.z = spot.z;
      driver.y = spot.y;
      driver.onGround = true;
      driver.vx = 0;
      driver.vy = 0;
      driver.vz = 0;
      this.syncMoveFromPlayer(driver, true);
    }
    this.pushEvent({ type: 'vehicle', action: 'destroyed', vehicleId: v.id, ...(driver ? { playerId: driver.id } : {}) });
    const vName = VEHICLE_SPECS[normalizeVehicleKind(v.kind)].name;
    this.recordReplayEvent({
      type: 'vehicle',
      text: driver ? `${driver.name}'s ${vName} was destroyed` : `${vName} was destroyed`,
      team: driver?.team ?? attacker?.team ?? null,
      x: n1(v.x),
      z: n1(v.z),
    });
    if (driver && driver.alive) {
      this.applyDamage(driver, 50, attacker, { kind: 'vehicle', headshot: false, multiplier: 1 }, now);
    }
  }

  // ---------- Projectiles and explosions ----------

  private isPointInBubble(x: number, y: number, z: number, now: number): boolean {
    for (const b of this.bubbles) {
      if (b.expiresAt <= now) continue;
      if (Math.hypot(x - b.x, y - b.y, z - b.z) <= b.radius) return true;
    }
    return false;
  }

  private applyBlast(
    x: number,
    y: number,
    z: number,
    ownerId: string,
    ownerTeam: Team,
    radius: number,
    maxDmg: number,
    kind: 'rocket' | 'grenade' | 'missile' | 'shell' | 'grenade40' | 'moab',
    now: number,
    sticky: boolean,
  ): void {
    const owner = this.players.get(ownerId) ?? null;
    const ignoreBubbles = kind === 'moab';
    const centerInBubble = ignoreBubbles || this.isPointInBubble(x, y, z, now);

    for (const v of [...this.vehicles.values()]) {
      if (v.destroyedAt !== null) continue;
      const driver = v.driverId ? this.players.get(v.driverId) : null;
      if (driver && owner && driver.id !== owner.id && driver.team === ownerTeam) continue;
      if ((kind === 'missile' || kind === 'shell' || kind === 'moab') && owner && v.driverId === owner.id) continue;
      const vSpec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
      // Goliath is wider and Prowler narrower; the other hulls keep the legacy 1 m reach.
      const hullReach =
        vSpec.kind === 'goliath' || vSpec.kind === 'prowler'
          ? vSpec.radius * 0.7
          : 1.0;
      const d = dist2D(v.x, v.z, x, z);
      if (d > radius + hullReach) continue;
      const vHeight = vehicleHitHeight(v.kind);
      if (y < v.y - radius * 0.5 || y > v.y + vHeight + radius * 0.5) continue;
      if (!ignoreBubbles && !centerInBubble && this.isPointInBubble(v.x, v.y + 1, v.z, now)) continue;
      const dmg = maxDmg * (1 - 0.5 * clamp(d / radius, 0, 1));
      this.damageVehicle(v, dmg, owner, now);
    }

    for (const target of [...this.players.values()]) {
      if (!target.alive || target.vehicleId) continue;
      if ((kind === 'missile' || kind === 'shell' || kind === 'moab') && target.id === ownerId) continue;
      const d = dist2D(target.x, target.z, x, z);
      if (d > radius) continue;
      if (owner && target.id !== owner.id && target.team === owner.team) continue;
      if ((kind === 'missile' || kind === 'moab') && (y < target.y - radius * 0.5 || y > target.y + PLAYER_HEIGHT + radius * 0.5)) continue;
      if (!ignoreBubbles && !centerInBubble && this.isPointInBubble(target.x, target.y + 1.0, target.z, now)) continue;
      const dmg = maxDmg * (1 - 0.6 * clamp(d / radius, 0, 1));
      this.applyDamage(target, dmg, owner, { kind, headshot: false, multiplier: 1, sticky }, now);
    }
  }

  private explodeProjectile(proj: ProjectileInternal, x: number, y: number, z: number, now: number, sticky: boolean): void {
    if (proj.kind === 'rocket' || proj.kind === 'missile' || proj.kind === 'shell' || proj.kind === 'grenade40' || proj.kind === 'moab') {
      const moabRadius = Math.max(MOAB_BLAST_RADIUS_MIN, this.map.halfSize * MOAB_BLAST_RADIUS_RATIO);
      const radius =
        proj.kind === 'moab' ? moabRadius
        : proj.kind === 'missile' ? SKYBIKE_MISSILE_SPLASH_RADIUS
        : proj.kind === 'shell' ? TANK_SHELL_SPLASH_RADIUS
        : proj.kind === 'grenade40' ? WEAPONS.gl.explosionRadius
        : WEAPONS.rocket.explosionRadius;
      const damage =
        proj.kind === 'moab' ? MOAB_DAMAGE
        : proj.kind === 'missile' ? SKYBIKE_MISSILE_DAMAGE
        : proj.kind === 'shell' ? TANK_SHELL_DAMAGE
        : proj.kind === 'grenade40' ? WEAPONS.gl.damage
        : WEAPONS.rocket.damage;
      const kind: 'rocket' | 'missile' | 'shell' | 'grenade40' | 'moab' = proj.kind;
      this.pushEvent({ type: 'explosion', kind, x: n3(x), y: n3(y), z: n3(z), radius, ownerId: proj.ownerId, team: proj.team });
      if (kind === 'moab' || kind === 'rocket' || kind === 'shell' || kind === 'grenade40') {
        const ownerName = this.players.get(proj.ownerId)?.name ?? 'Unknown';
        const labels: Record<'rocket' | 'missile' | 'shell' | 'grenade40' | 'moab', string> = {
          moab: 'M.O.A.B. detonated',
          rocket: 'LAW rocket exploded',
          shell: '120mm shell exploded',
          grenade40: '40mm grenade exploded',
          missile: 'missile exploded',
        };
        this.recordReplayEvent({
          type: kind === 'moab' ? 'moab' : 'explosion',
          text: `${ownerName}: ${labels[kind]}`,
          team: proj.team,
          x: n1(x),
          z: n1(z),
        });
      }
      this.applyBlast(x, y, z, proj.ownerId, proj.team, radius, damage, kind, now, false);
    } else if (proj.kind === 'frag' || proj.kind === 'plasma') {
      const g = GRENADES[proj.kind];
      this.pushEvent({ type: 'explosion', kind: proj.kind, x: n3(x), y: n3(y), z: n3(z), radius: g.radius, ownerId: proj.ownerId, team: proj.team });
      this.applyBlast(x, y, z, proj.ownerId, proj.team, g.radius, g.damage, 'grenade', now, sticky);
    }
  }

  /**
   * Nearest world hit for a physical bolt travelling along a unit direction.
   * Colliders are true 3D boxes (expanded by the bolt radius) so rounds can fly
   * over low cover; floor and arena boundary planes are included.
   */
  private bulletWorldHit(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist: number,
    radius: number,
  ): number {
    let best = maxDist;
    const colliders = this.map.colliders;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const minX = c.pos[0] - c.size[0] / 2 - radius;
      const maxX = c.pos[0] + c.size[0] / 2 + radius;
      const minY = c.pos[1] - c.size[1] / 2 - radius;
      const maxY = c.pos[1] + c.size[1] / 2 + radius;
      const minZ = c.pos[2] - c.size[2] / 2 - radius;
      const maxZ = c.pos[2] + c.size[2] / 2 + radius;
      let tmin = 0;
      let tmax = best;
      // X slab
      if (Math.abs(dx) < 1e-9) {
        if (ox < minX || ox > maxX) continue;
      } else {
        let t1 = (minX - ox) / dx;
        let t2 = (maxX - ox) / dx;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      // Y slab
      if (Math.abs(dy) < 1e-9) {
        if (oy < minY || oy > maxY) continue;
      } else {
        let t1 = (minY - oy) / dy;
        let t2 = (maxY - oy) / dy;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      // Z slab
      if (Math.abs(dz) < 1e-9) {
        if (oz < minZ || oz > maxZ) continue;
      } else {
        let t1 = (minZ - oz) / dz;
        let t2 = (maxZ - oz) / dz;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) continue;
      }
      if (tmin >= 0 && tmin < best) best = tmin;
    }
    // Floor plane.
    if (dy < -1e-9) {
      const t = (radius - oy) / dy;
      if (t >= 0 && t < best) best = t;
    }
    // Arena boundary planes.
    const half = this.map.halfSize;
    if (dx > 1e-9) {
      const t = (half - ox) / dx;
      if (t >= 0 && t < best) best = t;
    } else if (dx < -1e-9) {
      const t = (-half - ox) / dx;
      if (t >= 0 && t < best) best = t;
    }
    if (dz > 1e-9) {
      const t = (half - oz) / dz;
      if (t >= 0 && t < best) best = t;
    } else if (dz < -1e-9) {
      const t = (-half - oz) / dz;
      if (t >= 0 && t < best) best = t;
    }
    return best;
  }

  /** Advance one physical sniper bolt by a swept segment (no tunnelling at 30 Hz). */
  private updateBoltProjectile(proj: ProjectileInternal, now: number, dt: number): void {
    const speed = Math.hypot(proj.vx, proj.vy, proj.vz);
    if (speed < 1e-4) {
      proj.dead = true;
      return;
    }
    const rangeLeft = proj.rangeLeft ?? WEAPONS.sniper.range;
    const stepDist = Math.min(speed * dt, Math.max(0, rangeLeft));
    if (stepDist <= 1e-5) {
      proj.dead = true;
      return;
    }
    const ux = proj.vx / speed;
    const uy = proj.vy / speed;
    const uz = proj.vz / speed;
    const ox = proj.x;
    const oy = proj.y;
    const oz = proj.z;
    const radius = Math.max(0.01, TUNING_CONFIG.weapons.sniper.projectileRadius);
    const def = WEAPONS.sniper;

    // World geometry, floor and arena bounds.
    let stopT = this.bulletWorldHit(ox, oy, oz, ux, uy, uz, stepDist, radius);

    // Bubble shields block bolts from outside just like hitscan rounds.
    for (const b of this.bubbles) {
      if (b.expiresAt <= now) continue;
      if (Math.hypot(ox - b.x, oy - b.y, oz - b.z) <= b.radius - 0.05) continue;
      const t = raySphereDistance(ox, oy, oz, ux, uy, uz, b.x, b.y, b.z, b.radius + radius);
      if (t !== null && t >= 0 && t < stopT) stopT = t;
    }

    // Swept tests against enemy players (head sphere included).
    let bestT = stopT;
    let hitPlayer: InternalPlayer | null = null;
    let hitVehicle: VehicleInternal | null = null;
    let headshot = false;
    const shooter = this.players.get(proj.ownerId) ?? null;
    for (const target of this.players.values()) {
      if (!target.alive || target.id === proj.ownerId || target.team === proj.team || target.vehicleId) continue;
      const height = target.crouching ? 1.25 : PLAYER_HEIGHT;
      const bodyT = rayBoxDistance(
        ox, oy, oz, ux, uy, uz,
        target.x - PLAYER_RADIUS - radius, target.y - radius, target.z - PLAYER_RADIUS - radius,
        target.x + PLAYER_RADIUS + radius, target.y + height + radius, target.z + PLAYER_RADIUS + radius,
      );
      const headY = target.y + (target.crouching ? 0.95 : PLAYER_EYE);
      const headT = raySphereDistance(ox, oy, oz, ux, uy, uz, target.x, headY, target.z, 0.28 + radius);
      let candT: number | null = null;
      let candHead = false;
      if (bodyT !== null && bodyT < bestT) {
        candT = bodyT;
        candHead = headT !== null && headT <= bodyT + 0.5;
      } else if (headT !== null && headT < bestT) {
        candT = headT;
        candHead = true;
      }
      if (candT !== null && candT < bestT) {
        bestT = candT;
        hitPlayer = target;
        hitVehicle = null;
        headshot = candHead;
      }
    }
    // Swept tests against enemy vehicles.
    for (const v of this.vehicles.values()) {
      if (v.destroyedAt !== null) continue;
      const driver = v.driverId ? this.players.get(v.driverId) : null;
      if (driver && driver.team === proj.team) continue;
      const halfExtent = vehicleHitHalfExtent(v.kind);
      const bodyHeight = vehicleHitHeight(v.kind);
      const t = rayBoxDistance(
        ox, oy, oz, ux, uy, uz,
        v.x - halfExtent - radius, v.y - radius, v.z - halfExtent - radius,
        v.x + halfExtent + radius, v.y + bodyHeight + radius, v.z + halfExtent + radius,
      );
      if (t !== null && t < bestT) {
        bestT = t;
        hitVehicle = v;
        hitPlayer = null;
        headshot = false;
      }
    }

    if (hitPlayer) {
      const dmg = proj.damage ?? def.damage;
      const hsMult = proj.headshotMultiplier ?? def.headshotMultiplier;
      const res = this.applyDamage(
        hitPlayer,
        dmg,
        shooter,
        { kind: 'sniper', headshot, multiplier: headshot ? hsMult : 1 },
        now,
      );
      if (res.dealt > 0) {
        this.pushEvent({
          type: 'hit',
          by: proj.ownerId,
          target: hitPlayer.id,
          damage: n1(res.dealt),
          shieldBroken: res.shieldBroken,
          headshot,
          killed: res.killed,
        });
      }
      proj.x = ox + ux * bestT;
      proj.y = oy + uy * bestT;
      proj.z = oz + uz * bestT;
      proj.dead = true;
      return;
    }
    if (hitVehicle) {
      this.damageVehicle(hitVehicle, (proj.damage ?? def.damage) * 0.5, shooter, now);
      proj.x = ox + ux * bestT;
      proj.y = oy + uy * bestT;
      proj.z = oz + uz * bestT;
      proj.dead = true;
      return;
    }

    // No body hit: stop at walls/bubbles/bounds, otherwise continue flying.
    // bulletWorldHit returns the segment length when nothing blocks it, so a
    // smaller value means a real world/bubble hit.
    const blocked = stopT < stepDist - 1e-6;
    const travel = blocked ? stopT : stepDist;
    proj.x = ox + ux * travel;
    proj.y = oy + uy * travel;
    proj.z = oz + uz * travel;
    proj.rangeLeft = rangeLeft - stepDist;
    if (blocked || (proj.rangeLeft ?? 0) <= 1e-4) {
      proj.dead = true;
    }
  }

  /** Turn a seeking missile toward its target at a bounded rate. */
  private steerMissile(proj: ProjectileInternal, target: InternalPlayer, dt: number): void {
    const dx = target.x - proj.x;
    const dy = target.y + 1.0 - proj.y;
    const dz = target.z - proj.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1e-4) return;
    const tx = dx / d;
    const ty = dy / d;
    const tz = dz / d;
    const speed = SKYBIKE_MISSILE_SPEED;
    const curSpeed = Math.hypot(proj.vx, proj.vy, proj.vz) || speed;
    const cx = proj.vx / curSpeed;
    const cy = proj.vy / curSpeed;
    const cz = proj.vz / curSpeed;
    const dot = clamp(cx * tx + cy * ty + cz * tz, -1, 1);
    const angle = Math.acos(dot);
    let nx = tx;
    let ny = ty;
    let nz = tz;
    if (angle > 1e-4) {
      const maxTurn = SKYBIKE_MISSILE_TURN_RATE * dt;
      if (angle > maxTurn) {
        // Rotate the current heading toward the target around the c×t axis.
        // A true rotation also handles targets directly behind the missile.
        let ax = cy * tz - cz * ty;
        let ay = cz * tx - cx * tz;
        let az = cx * ty - cy * tx;
        const al = Math.hypot(ax, ay, az);
        if (al < 1e-5) {
          if (Math.abs(cx) < 0.9) {
            ax = 0;
            ay = -cz;
            az = cy;
          } else {
            ax = cy;
            ay = -cx;
            az = 0;
          }
          const pl = Math.hypot(ax, ay, az) || 1;
          ax /= pl;
          ay /= pl;
          az /= pl;
        } else {
          ax /= al;
          ay /= al;
          az /= al;
        }
        const s = Math.sin(maxTurn);
        const co = Math.cos(maxTurn);
        const ca = cx * ax + cy * ay + cz * az;
        nx = cx * co + (ay * cz - az * cy) * s + ax * ca * (1 - co);
        ny = cy * co + (az * cx - ax * cz) * s + ay * ca * (1 - co);
        nz = cz * co + (ax * cy - ay * cx) * s + az * ca * (1 - co);
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl;
        ny /= nl;
        nz /= nl;
      }
    }
    // Tighten the turn radius under hard course corrections while keeping full speed when aligned.
    const turnSpeed = angle > 0.08 ? speed * clamp(1 - angle * 0.55, 0.38, 1) : speed;
    proj.vx = nx * turnSpeed;
    proj.vy = ny * turnSpeed;
    proj.vz = nz * turnSpeed;
  }

  private updateProjectiles(now: number, dt: number): void {
    const half = this.map.halfSize;
    for (const proj of [...this.projectiles]) {
      if (proj.dead) continue;

      if (proj.kind === 'bolt') {
        this.updateBoltProjectile(proj, now, dt);
        continue;
      }

      if (proj.kind === 'rocket' || proj.kind === 'missile' || proj.kind === 'shell' || proj.kind === 'grenade40' || proj.kind === 'moab') {
        if (proj.kind === 'grenade40') {
          proj.vy -= 14 * dt;
        } else if (proj.kind === 'shell') {
          proj.vy -= 4.5 * dt;
        } else if (proj.kind === 'moab') {
          proj.vy -= 12 * dt;
        }
        if (proj.kind === 'missile' && now - proj.createdAt >= 200) {
          // Brief straight launch run before the seeker starts turning.
          let target = proj.targetId ? this.players.get(proj.targetId) ?? null : null;
          if (!target || !target.alive || target.team === proj.team || target.id === proj.ownerId) {
            target = null;
            proj.targetId = null;
            let bestDist = Infinity;
            for (const p of this.players.values()) {
              if (!p.alive || p.team === proj.team || p.id === proj.ownerId) continue;
              const d = Math.hypot(p.x - proj.x, p.y + 1.0 - proj.y, p.z - proj.z);
              if (d <= SKYBIKE_MISSILE_CLOSE_LOCK_RANGE && d < bestDist) {
                bestDist = d;
                target = p;
              }
            }
            if (target) proj.targetId = target.id;
          }
          if (target) this.steerMissile(proj, target, dt);
        }
        const speed = Math.hypot(proj.vx, proj.vy, proj.vz);
        if (speed < 1e-4) {
          proj.dead = true;
          this.explodeProjectile(proj, proj.x, proj.y, proj.z, now, false);
          continue;
        }
        const ux = proj.vx / speed;
        const uy = proj.vy / speed;
        const uz = proj.vz / speed;
        const step = speed * dt;
        const nx = proj.x + proj.vx * dt;
        const ny = proj.y + proj.vy * dt;
        const nz = proj.z + proj.vz * dt;
        let bestFrac = 1;
        let hit = false;

        // Height-aware swept world hit.
        const rocketRadius =
          proj.kind === 'moab' ? 0.35
          : proj.kind === 'missile' ? 0.2
          : proj.kind === 'shell' ? 0.16
          : proj.kind === 'grenade40' ? 0.14
          : TUNING_CONFIG.weapons.rocket.projectileRadius;
        const worldT = raycastColliders3D(proj.x, proj.y, proj.z, ux, uy, uz, step, this.map.colliders, rocketRadius);
        if (worldT < step - 1e-4) {
          bestFrac = worldT / step;
          hit = true;
        }
        // Floor plane: steep projectiles must not pass below the map.
        if (proj.y <= rocketRadius) {
          bestFrac = 0;
          hit = true;
        } else if (uy < -1e-6) {
          const tGround = (rocketRadius - proj.y) / uy;
          if (tGround >= 0 && tGround < step) {
            const f = tGround / step;
            if (f < bestFrac) { bestFrac = f; hit = true; }
          }
        }
        if (proj.vx > 1e-6) {
          const f = (half - proj.x) / (proj.vx * dt);
          if (f >= 0 && f < bestFrac) { bestFrac = f; hit = true; }
        } else if (proj.vx < -1e-6) {
          const f = (-half - proj.x) / (proj.vx * dt);
          if (f >= 0 && f < bestFrac) { bestFrac = f; hit = true; }
        }
        if (proj.vz > 1e-6) {
          const f = (half - proj.z) / (proj.vz * dt);
          if (f >= 0 && f < bestFrac) { bestFrac = f; hit = true; }
        } else if (proj.vz < -1e-6) {
          const f = (-half - proj.z) / (proj.vz * dt);
          if (f >= 0 && f < bestFrac) { bestFrac = f; hit = true; }
        }
        if (proj.kind !== 'moab') {
          for (const b of this.bubbles) {
            if (b.expiresAt <= now) continue;
            if (Math.hypot(proj.x - b.x, proj.y - b.y, proj.z - b.z) <= b.radius - 0.05) continue;
            const t = raySphereDistance(proj.x, proj.y, proj.z, ux, uy, uz, b.x, b.y, b.z, b.radius);
            if (t !== null && t >= 0 && t <= step) {
              const f = Math.max(0, (t - 0.45) / step);
              if (f < bestFrac) { bestFrac = f; hit = true; }
            }
          }
        }
        for (const target of this.players.values()) {
          if (!target.alive || target.id === proj.ownerId || target.team === proj.team || target.vehicleId) continue;
          const cx = target.x;
          const cy = target.y + 1.0;
          const cz = target.z;
          const ex = nx - proj.x, ey = ny - proj.y, ez = nz - proj.z;
          const len2 = ex * ex + ey * ey + ez * ez;
          const s = len2 > 1e-9 ? clamp(((cx - proj.x) * ex + (cy - proj.y) * ey + (cz - proj.z) * ez) / len2, 0, 1) : 0;
          const qx = proj.x + ex * s, qy = proj.y + ey * s, qz = proj.z + ez * s;
          const hitRadius = proj.kind === 'missile' ? 2.0 : proj.kind === 'moab' ? 2.5 : 1.0;
          if (Math.hypot(qx - cx, qy - cy, qz - cz) <= hitRadius && s < bestFrac) { bestFrac = s; hit = true; }
        }
        for (const v of this.vehicles.values()) {
          if (v.destroyedAt !== null) continue;
          const driver = v.driverId ? this.players.get(v.driverId) : null;
          if (driver && (driver.team === proj.team || driver.id === proj.ownerId)) continue;
          const sky = v.kind === 'skybike';
          const gunship = v.kind === 'gunship';
          const cx = v.x, cy = v.y + (sky || gunship ? 1.0 : 1.15), cz = v.z;
          const ex = nx - proj.x, ey = ny - proj.y, ez = nz - proj.z;
          const len2 = ex * ex + ey * ey + ez * ez;
          const s = len2 > 1e-9 ? clamp(((cx - proj.x) * ex + (cy - proj.y) * ey + (cz - proj.z) * ez) / len2, 0, 1) : 0;
          const qx = proj.x + ex * s, qy = proj.y + ey * s, qz = proj.z + ez * s;
          // Missiles keep the generous 2 m proximity fuse; solid rounds use each hull's own size.
          const vehicleHitRadius = proj.kind === 'missile'
            ? 2.0
            : proj.kind === 'moab'
              ? 2.5
              : sky ? 1.3
              : v.kind === 'tank' ? 2.0
                : v.kind === 'gunship' ? 1.65
                  : v.kind === 'raider' ? 1.65
                    : VEHICLE_SPECS[normalizeVehicleKind(v.kind)].hitHalfExtent + 0.1;
          if (Math.hypot(qx - cx, qy - cy, qz - cz) <= vehicleHitRadius && s < bestFrac) { bestFrac = s; hit = true; }
        }
        const maxLifeMs =
          proj.kind === 'moab' ? MOAB_FUSE_MS
          : proj.kind === 'missile' ? SKYBIKE_MISSILE_LIFETIME_MS
          : proj.kind === 'shell' ? TANK_SHELL_LIFETIME_MS
          : proj.kind === 'grenade40' ? 3800
          : 4000;
        if (hit) {
          const ex = proj.x + (nx - proj.x) * bestFrac;
          const ey = proj.y + (ny - proj.y) * bestFrac;
          const ez = proj.z + (nz - proj.z) * bestFrac;
          proj.dead = true;
          this.explodeProjectile(proj, ex, ey, ez, now, false);
        } else if (now - proj.createdAt >= maxLifeMs) {
          proj.dead = true;
          this.explodeProjectile(proj, nx, ny, nz, now, false);
        } else {
          proj.x = nx;
          proj.y = ny;
          proj.z = nz;
        }
        continue;
      }

      // Frag and plasma grenades.
      if (proj.kind === 'plasma' && proj.stickyTarget) {
        const stuck = this.players.get(proj.stickyTarget);
        if (!stuck || !stuck.alive) {
          proj.dead = true;
          this.explodeProjectile(proj, proj.x, proj.y, proj.z, now, true);
          continue;
        }
        proj.x = stuck.x;
        proj.y = stuck.y + 1.0;
        proj.z = stuck.z;
        proj.vx = 0;
        proj.vy = 0;
        proj.vz = 0;
        if (now >= proj.fuseAt) {
          proj.dead = true;
          this.explodeProjectile(proj, proj.x, proj.y, proj.z, now, true);
        }
        continue;
      }
      if (now >= proj.fuseAt) {
        proj.dead = true;
        this.explodeProjectile(proj, proj.x, proj.y, proj.z, now, false);
        continue;
      }

      const prevX = proj.x;
      const prevY = proj.y;
      const prevZ = proj.z;
      proj.vy -= 18 * dt;
      const wallR = 0.2;
      let nx = proj.x + proj.vx * dt;
      if (Math.abs(nx) > half - 0.3) {
        proj.vx *= -0.45;
        nx = proj.x;
      } else {
        const res = resolveCircleVsColliders(nx, proj.z, wallR, this.map.colliders);
        if (res.hit) {
          proj.vx *= -0.45;
          nx = proj.x;
        }
      }
      proj.x = nx;
      let nz = proj.z + proj.vz * dt;
      if (Math.abs(nz) > half - 0.3) {
        proj.vz *= -0.45;
        nz = proj.z;
      } else {
        const res = resolveCircleVsColliders(proj.x, nz, wallR, this.map.colliders);
        if (res.hit) {
          proj.vz *= -0.45;
          nz = proj.z;
        }
      }
      proj.z = nz;
      const ny = proj.y + proj.vy * dt;
      if (ny < 0.22) {
        proj.y = 0.22;
        if (proj.vy < -0.6) {
          proj.vy = -proj.vy * 0.35;
          proj.vx *= 0.72;
          proj.vz *= 0.72;
        } else {
          proj.vy = 0;
          proj.vx *= 0.8;
          proj.vz *= 0.8;
        }
      } else {
        proj.y = ny;
      }

      // Bubble shields deflect grenades thrown from outside.
      for (const b of this.bubbles) {
        if (b.expiresAt <= now) continue;
        const startD = Math.hypot(prevX - b.x, prevY - b.y, prevZ - b.z);
        if (startD <= b.radius) continue;
        const endD = Math.hypot(proj.x - b.x, proj.y - b.y, proj.z - b.z);
        if (endD >= b.radius) continue;
        let bx = prevX - b.x, by = prevY - b.y, bz = prevZ - b.z;
        const bl = Math.hypot(bx, by, bz) || 1;
        bx /= bl;
        by /= bl;
        bz /= bl;
        proj.x = b.x + bx * (b.radius + 0.3);
        proj.y = Math.max(0.22, b.y + by * (b.radius + 0.3));
        proj.z = b.z + bz * (b.radius + 0.3);
        const vn = proj.vx * bx + proj.vy * by + proj.vz * bz;
        if (vn < 0) {
          proj.vx -= 1.6 * vn * bx;
          proj.vy -= 1.6 * vn * by;
          proj.vz -= 1.6 * vn * bz;
        }
        proj.vx *= 0.55;
        proj.vy *= 0.55;
        proj.vz *= 0.55;
        break;
      }

      if (proj.kind === 'plasma' && now - proj.createdAt > 120) {
        let stuck: InternalPlayer | null = null;
        let bestD = 0.85;
        for (const t of this.players.values()) {
          if (!t.alive || t.team === proj.team || t.vehicleId) continue;
          const d = dist2D(proj.x, proj.z, t.x, t.z);
          if (d < bestD && proj.y > t.y - 0.2 && proj.y < t.y + 2.05) {
            bestD = d;
            stuck = t;
          }
        }
        if (stuck) {
          proj.stickyTarget = stuck.id;
          proj.x = stuck.x;
          proj.y = stuck.y + 1.0;
          proj.z = stuck.z;
          proj.vx = 0;
          proj.vy = 0;
          proj.vz = 0;
        }
      }
    }
    // Compact in place; most ticks have no dead projectiles, so avoid a new array.
    let writeIdx = 0;
    for (let i = 0; i < this.projectiles.length; i++) {
      const proj = this.projectiles[i];
      if (!proj.dead) this.projectiles[writeIdx++] = proj;
    }
    if (writeIdx !== this.projectiles.length) this.projectiles.length = writeIdx;
  }

  // ---------- Pickups ----------

  private updatePickups(now: number): void {
    for (const pk of this.pickups) {
      if (!pk.available && pk.respawnAt !== null && now >= pk.respawnAt) {
        pk.available = true;
        pk.respawnAt = null;
      }
    }
    for (const p of this.players.values()) {
      if (!p.alive || p.vehicleId) continue;
      let best: PickupInternal | null = null;
      let bestD = PICKUP_RADIUS;
      for (const pk of this.pickups) {
        if (!pk.available) continue;
        const d = dist2D(p.x, p.z, pk.x, pk.z);
        if (d <= bestD) {
          bestD = d;
          best = pk;
        }
      }
      if (best && this.tryPickup(p, best, now)) {
        // One pickup per player per tick is enough.
      }
    }
  }

  private tryPickup(p: InternalPlayer, pk: PickupInternal, now: number): boolean {
    const item = pk.item;
    let consumed = false;
    if (PICKUP_WEAPON_SET.has(item)) {
      const wid = item as PickupWeaponId;
      const def = WEAPONS[wid];
      if (p.weapon === wid) {
        if (p.ammo >= def.magazine) return false;
        p.ammo = def.magazine;
        p.reloading = false;
        p.reloadEnd = null;
      } else if (p.secondary === wid) {
        if (p.secondaryAmmo >= def.magazine) return false;
        p.secondaryAmmo = def.magazine;
      } else {
        p.weapon = wid;
        p.ammo = def.magazine;
        p.reloading = false;
        p.reloadEnd = null;
        p.zoomed = false;
      }
      consumed = true;
    } else if (item === 'overshield') {
      if (p.maxShieldBase > 0) {
        p.overshieldUntil = now + OVERSHIELD_DURATION;
        p.shield = p.maxShieldBase + OVERSHIELD_EXTRA;
        consumed = true;
      } else if (p.health < 100) {
        p.health = Math.min(100, p.health + 35);
        consumed = true;
      }
    } else if (item === 'grenades') {
      const caps = TUNING_CONFIG.grenades;
      if (p.frags >= caps.maxFrags && p.plasmas >= caps.maxPlasmas) return false;
      p.frags = Math.min(caps.maxFrags, p.frags + 1);
      p.plasmas = Math.min(caps.maxPlasmas, p.plasmas + 1);
      consumed = true;
    } else if (item === 'bubble') {
      if (p.equipment === 'bubble') return false;
      p.equipment = 'bubble';
      consumed = true;
    }
    if (!consumed) return false;
    pk.available = false;
    pk.respawnAt = now + (PICKUP_WEAPON_SET.has(item) ? 25_000 : item === 'bubble' ? 30_000 : 40_000);
    this.pushEvent({ type: 'pickup', playerId: p.id, item, x: pk.x, y: pk.y + 0.8, z: pk.z });
    return true;
  }

  // ---------- Objectives ----------

  private flagHome(team: Team): void {
    if (!this.flags) return;
    const flag = this.flags[team];
    const base = this.map.bases[team];
    flag.state = 'home';
    flag.carrier = null;
    flag.x = base.x;
    flag.y = 0.3;
    flag.z = base.z;
    flag.droppedAt = null;
    flag.returnAt = null;
  }

  private returnFlag(team: Team, now: number): void {
    if (!this.flags) return;
    const flag = this.flags[team];
    const c = flag.carrier ? this.players.get(flag.carrier) : null;
    if (c) c.hasFlag = null;
    this.flagHome(team);
    this.pushEvent({ type: 'flag', action: 'returned', team, x: flag.x, z: flag.z });
    this.pushEvent({ type: 'announce', text: `${TEAM_NAMES[team]} FLAG RETURNED`, tone: team === 'alpha' ? 'good' : 'warn' });
    this.recordReplayEvent({ type: 'flag', text: `${TEAM_NAMES[team]} flag returned`, team, x: n1(flag.x), z: n1(flag.z) });
    void now;
  }

  private dropFlag(flagTeam: Team, now: number, x: number, z: number): void {
    if (!this.flags) return;
    const flag = this.flags[flagTeam];
    if (flag.state !== 'carried') return;
    const c = flag.carrier ? this.players.get(flag.carrier) : null;
    if (c) c.hasFlag = null;
    flag.state = 'dropped';
    flag.carrier = null;
    flag.x = clamp(x, -(this.map.halfSize - 1), this.map.halfSize - 1);
    flag.y = 0.35;
    flag.z = clamp(z, -(this.map.halfSize - 1), this.map.halfSize - 1);
    flag.droppedAt = now;
    flag.returnAt = now + FLAG_RETURN_MS;
    this.pushEvent({ type: 'flag', action: 'dropped', team: flagTeam, x: flag.x, z: flag.z });
    this.pushEvent({ type: 'announce', text: `${TEAM_NAMES[flagTeam]} FLAG DROPPED`, tone: 'info' });
    this.recordReplayEvent({ type: 'flag', text: `${TEAM_NAMES[flagTeam]} flag dropped`, team: flagTeam, x: n1(flag.x), z: n1(flag.z) });
  }

  private updateFlags(now: number): void {
    const flags = this.flags;
    if (!flags) return;
    const teams: Team[] = ['alpha', 'bravo'];

    for (const team of teams) {
      const flag = flags[team];
      if (flag.state === 'carried') {
        const c = flag.carrier ? this.players.get(flag.carrier) : null;
        if (!c || !c.alive || c.hasFlag !== team) {
          if (c) c.hasFlag = null;
          flag.state = 'dropped';
          flag.carrier = null;
          flag.droppedAt = now;
          flag.returnAt = now + FLAG_RETURN_MS;
          flag.y = 0.35;
          continue;
        }
        flag.x = c.x;
        flag.y = c.y + 0.9;
        flag.z = c.z;
      } else if (flag.state === 'dropped' && flag.returnAt !== null && now >= flag.returnAt) {
        this.returnFlag(team, now);
      }
    }

    for (const team of teams) {
      const flag = flags[team];
      if (flag.state === 'carried') continue;
      if (flag.state === 'dropped') {
        let returned = false;
        for (const p of this.players.values()) {
          if (!p.alive || p.vehicleId || p.hasFlag || p.hasBall || p.team !== team) continue;
          if (dist2D(p.x, p.z, flag.x, flag.z) > FLAG_PICKUP_RADIUS) continue;
          this.returnFlag(team, now);
          returned = true;
          break;
        }
        if (returned) continue;
      }
      for (const p of this.players.values()) {
        if (!p.alive || p.vehicleId || p.hasFlag || p.hasBall || p.team === team) continue;
        if (dist2D(p.x, p.z, flag.x, flag.z) > FLAG_PICKUP_RADIUS) continue;
        flag.state = 'carried';
        flag.carrier = p.id;
        flag.droppedAt = null;
        flag.returnAt = null;
        p.hasFlag = team;
        p.reloading = false;
        p.reloadEnd = null;
        p.zoomed = false;
        this.pushEvent({ type: 'flag', action: 'taken', team, playerId: p.id, playerName: p.name });
        this.pushEvent({ type: 'announce', text: `${TEAM_NAMES[team]} FLAG TAKEN`, subtitle: `${p.name} has the flag`, tone: p.team === 'alpha' ? 'good' : 'warn' });
        this.recordReplayEvent({ type: 'flag', text: `${p.name} took the ${TEAM_NAMES[team]} flag`, team: p.team, x: n1(p.x), z: n1(p.z) });
        break;
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive || !p.hasFlag) continue;
      const enemyTeam = p.hasFlag;
      const ownTeam = p.team;
      if (flags[ownTeam].state !== 'home') continue;
      const base = this.map.bases[ownTeam];
      if (dist2D(p.x, p.z, base.x, base.z) > 2.3) continue;
      this.score[ownTeam] += 1;
      p.score += 250;
      p.objectivePoints += 250;
      p.hasFlag = null;
      this.flagHome(enemyTeam);
      this.pushEvent({ type: 'flag', action: 'captured', team: ownTeam, playerId: p.id, playerName: p.name });
      this.pushEvent({ type: 'announce', text: `${TEAM_NAMES[ownTeam]} CAPTURED THE FLAG`, subtitle: p.name, tone: ownTeam === 'alpha' ? 'good' : 'warn' });
      this.recordReplayEvent({ type: 'flag', text: `${p.name} captured the ${TEAM_NAMES[enemyTeam]} flag`, team: ownTeam, x: n1(p.x), z: n1(p.z) });
      this.awardMedal(p, 'flag', 'Flag Captured');
    }
  }

  private resetBallHome(now: number): void {
    if (!this.ball) return;
    this.ball.state = 'home';
    this.ball.carrier = null;
    this.ball.x = this.map.ballSpawn[0];
    this.ball.y = 0.8;
    this.ball.z = this.map.ballSpawn[2];
    this.ball.droppedAt = null;
    this.ball.returnAt = null;
    this.lastBallCarrierId = null;
    this.ballPickupCooldownUntil = 0;
    this.pushEvent({ type: 'ball', action: 'returned' });
    this.pushEvent({ type: 'announce', text: 'SKULL RESET', tone: 'info' });
    this.recordReplayEvent({ type: 'ball', text: 'The skull returned to the center', x: n1(this.ball.x), z: n1(this.ball.z) });
    void now;
  }

  private dropBall(carrier: InternalPlayer, now: number): void {
    if (!this.ball) return;
    this.dropBallAt(now, carrier.x, carrier.z, carrier.id);
  }

  private dropBallAt(now: number, x: number, z: number, carrierId: string | null): void {
    const ball = this.ball;
    if (!ball || ball.state !== 'carried') return;
    const c = ball.carrier ? this.players.get(ball.carrier) : null;
    if (c) c.hasBall = false;
    const lim = this.map.halfSize - 1;
    ball.state = 'dropped';
    ball.carrier = null;
    ball.x = clamp(x, -lim, lim);
    ball.y = 0.55;
    ball.z = clamp(z, -lim, lim);
    ball.droppedAt = now;
    ball.returnAt = now + BALL_RESET_MS;
    this.lastBallCarrierId = carrierId;
    this.ballPickupCooldownUntil = now + 900;
    this.pushEvent({ type: 'ball', action: 'dropped', ...(carrierId ? { playerId: carrierId } : {}) });
    this.pushEvent({ type: 'announce', text: 'SKULL DROPPED', tone: 'info' });
    this.recordReplayEvent({ type: 'ball', text: c ? `${c.name} dropped the skull` : 'The skull was dropped', x: n1(ball.x), z: n1(ball.z) });
  }

  private updateBall(now: number, dt: number): void {
    const ball = this.ball;
    if (!ball) return;
    if (ball.state === 'carried') {
      const c = ball.carrier ? this.players.get(ball.carrier) : null;
      if (!c || !c.alive || !c.hasBall) {
        const cid = ball.carrier;
        if (c) c.hasBall = false;
        this.dropBallAt(now, c?.x ?? ball.x, c?.z ?? ball.z, cid);
        return;
      }
      ball.x = c.x;
      ball.y = c.y + 1.15;
      ball.z = c.z;
      this.score[c.team] += dt;
      const milestone = Math.floor(this.score[c.team] / 10 + 1e-6);
      if (milestone > this.ballMilestone[c.team]) {
        this.ballMilestone[c.team] = milestone;
        this.pushEvent({ type: 'ball', action: 'scored', playerId: c.id, playerName: c.name });
        this.pushEvent({ type: 'announce', text: `${TEAM_NAMES[c.team]} SCORES`, subtitle: `${Math.floor(this.score[c.team])} / ${this.settings.killGoal}`, tone: c.team === 'alpha' ? 'good' : 'warn' });
        this.recordReplayEvent({ type: 'ball', text: `${TEAM_NAMES[c.team]} scored with the skull`, team: c.team, x: n1(c.x), z: n1(c.z) });
      }
      return;
    }
    if (ball.state === 'dropped' && ball.returnAt !== null && now >= ball.returnAt) {
      this.resetBallHome(now);
      return;
    }
    for (const p of this.players.values()) {
      if (!p.alive || p.vehicleId || p.hasFlag || p.hasBall) continue;
      if (dist2D(p.x, p.z, ball.x, ball.z) > BALL_PICKUP_RADIUS) continue;
      if (p.id === this.lastBallCarrierId && now < this.ballPickupCooldownUntil) continue;
      ball.state = 'carried';
      ball.carrier = p.id;
      ball.droppedAt = null;
      ball.returnAt = null;
      p.hasBall = true;
      p.reloading = false;
      p.reloadEnd = null;
      p.zoomed = false;
      this.lastBallCarrierId = null;
      this.ballPickupCooldownUntil = 0;
      this.pushEvent({ type: 'ball', action: 'taken', playerId: p.id, playerName: p.name });
      this.pushEvent({ type: 'announce', text: `${TEAM_NAMES[p.team]} HAS THE SKULL`, subtitle: p.name, tone: p.team === 'alpha' ? 'good' : 'warn' });
      this.recordReplayEvent({ type: 'ball', text: `${p.name} picked up the skull`, team: p.team, x: n1(p.x), z: n1(p.z) });
      break;
    }
  }

  private updateHill(now: number, dt: number): void {
    const hill = this.hill;
    if (!hill) return;
    if (now >= hill.nextRotateAt) {
      hill.index = (hill.index + 1) % Math.max(1, this.map.hillPoints.length);
      const pt = this.map.hillPoints[hill.index] ?? [0, 0, 0];
      hill.x = pt[0];
      hill.z = pt[2];
      hill.nextRotateAt = now + HILL_ROTATE_MS;
      hill.controllingTeam = null;
      this.pushEvent({ type: 'announce', text: 'THE HILL HAS MOVED', subtitle: 'New hill marked on your HUD', tone: 'info' });
      this.recordReplayEvent({ type: 'announce', text: 'The hill moved', x: n1(hill.x), z: n1(hill.z) });
    }
    let a = 0;
    let b = 0;
    for (const p of this.players.values()) {
      if (!p.alive || p.vehicleId) continue;
      if (dist2D(p.x, p.z, hill.x, hill.z) > hill.radius) continue;
      if (p.team === 'alpha') a++;
      else b++;
    }
    if (a > 0 && b === 0) {
      hill.controllingTeam = 'alpha';
      this.score.alpha += dt;
    } else if (b > 0 && a === 0) {
      hill.controllingTeam = 'bravo';
      this.score.bravo += dt;
    } else {
      hill.controllingTeam = null;
    }
  }

  private updateObjectives(now: number, dt: number): void {
    if (this.mode === 'ctf') this.updateFlags(now);
    else if (this.mode === 'oddball') this.updateBall(now, dt);
    else if (this.mode === 'koth') this.updateHill(now, dt);
  }

  private updateStatus(now: number, dt: number): void {
    let bubbleCount = 0;
    for (let i = 0; i < this.bubbles.length; i++) {
      const bubble = this.bubbles[i];
      if (bubble.expiresAt > now) this.bubbles[bubbleCount++] = bubble;
    }
    if (bubbleCount !== this.bubbles.length) this.bubbles.length = bubbleCount;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.overshieldUntil > 0 && now >= p.overshieldUntil) {
        p.overshieldUntil = 0;
        p.shield = Math.min(p.shield, p.maxShieldBase);
      }
      if (p.bubbleUntil > 0 && now >= p.bubbleUntil) p.bubbleUntil = 0;
      const shieldCfg = TUNING_CONFIG.shields;
      const maxShield = p.maxShieldBase + (p.overshieldUntil > now ? shieldCfg.overshieldExtra : 0);
      // Crisp Halo shield recharge: a fixed quiet delay after the last damage,
      // then a fast refill. Health never regenerates. Read live from tuning.
      if (maxShield > 0 && now - p.lastDamageAt >= shieldCfg.rechargeDelayMs && p.shield < maxShield) {
        p.shield = Math.min(maxShield, p.shield + shieldCfg.rechargeRate * dt);
      }
    }
  }

  private infectionCounts(): { remaining: number; converted: number } {
    let remaining = 0;
    for (const p of this.players.values()) {
      if (p.team === 'alpha' && !p.pendingInfected) remaining++;
    }
    return { remaining, converted: this.players.size - remaining };
  }

  private checkEndConditions(now: number): void {
    if (this.phase !== 'playing') return;
    if (this.mode === 'infection') {
      const { remaining } = this.infectionCounts();
      if (remaining <= 0) {
        this.endMatch(now, 'bravo');
      } else if (this.endsAt !== null && now >= this.endsAt) {
        this.endMatch(now, 'alpha');
      }
      return;
    }
    const target = this.targetScore;
    if (target > 0 && (this.score.alpha >= target - 1e-9 || this.score.bravo >= target - 1e-9)) {
      let w: Team;
      if (this.score.alpha > this.score.bravo + 1e-9) w = 'alpha';
      else if (this.score.bravo > this.score.alpha + 1e-9) w = 'bravo';
      else w = this.score.alpha >= target - 1e-9 ? 'alpha' : 'bravo';
      this.endMatch(now, w);
      return;
    }
    if (this.endsAt !== null && now >= this.endsAt) {
      const a = Math.round(this.score.alpha * 1000);
      const b = Math.round(this.score.bravo * 1000);
      this.endMatch(now, a > b ? 'alpha' : b > a ? 'bravo' : null);
    }
  }

  private effectiveScore(): ScoreState {
    if (this.mode === 'infection') {
      const { remaining, converted } = this.infectionCounts();
      return { alpha: remaining, bravo: converted };
    }
    return { alpha: n1(this.score.alpha), bravo: n1(this.score.bravo) };
  }

  // ---------- Events, replay, summary ----------

  private pushEvent(ev: GameEventInput): GameEvent {
    const full = { ...ev, id: ++this.eventSeq } as GameEvent;
    this.events.push(full);
    return full;
  }

  clearEvents(): void {
    this.events = [];
  }

  private recordReplayEvent(ev: { type: ReplayEvent['type']; text: string; team?: Team | null; x?: number; z?: number }): void {
    if (this.startedAt === null || this.replayEvents.length >= 800) return;
    const t = Math.max(0, (this.now - this.startedAt) / 1000);
    this.replayEvents.push({ t: Math.round(t * 100) / 100, type: ev.type, text: ev.text, team: ev.team ?? null, x: ev.x, z: ev.z });
  }

  private captureReplayFrame(now: number, force = false): void {
    if (this.startedAt === null) return;
    if (this.replayFrames.length >= 2400) return;
    const t = Math.max(0, (now - this.startedAt) / 1000);
    const last = this.replayFrames[this.replayFrames.length - 1];
    if (last && (force ? t - last.t < 0.02 : t - last.t < 0.18)) return;
    const sc = this.effectiveScore();
    const frame: ReplayFrame = {
      t: Math.round(t * 100) / 100,
      scoreAlpha: sc.alpha,
      scoreBravo: sc.bravo,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        x: Math.round(p.x * 100) / 100,
        y: Math.round(p.y * 100) / 100,
        z: Math.round(p.z * 100) / 100,
        yaw: Math.round(p.yaw * 1000) / 1000,
        alive: p.alive,
        team: p.team,
        shield: Math.round(Math.max(0, p.shield)),
        health: Math.round(Math.max(0, p.health)),
        hasBall: p.hasBall,
        hasFlag: p.hasFlag,
        vehicleId: p.vehicleId,
      })),
      ball: this.ball ? { x: Math.round(this.ball.x * 100) / 100, z: Math.round(this.ball.z * 100) / 100, state: this.ball.state } : null,
      flags: this.flags
        ? {
            alpha: { x: Math.round(this.flags.alpha.x * 100) / 100, z: Math.round(this.flags.alpha.z * 100) / 100, state: this.flags.alpha.state },
            bravo: { x: Math.round(this.flags.bravo.x * 100) / 100, z: Math.round(this.flags.bravo.z * 100) / 100, state: this.flags.bravo.state },
          }
        : null,
      hillIndex: this.hill?.index ?? 0,
    };
    this.replayFrames.push(frame);
  }

  private endMatch(now: number, winner: Team | null): void {
    if (this.phase === 'ended') return;
    this.phase = 'ended';
    this.countdownEndsAt = null;
    this.endsAt = now;
    this.winner = winner;
    // Freeze a clean final snapshot: never leave in-flight rounds or domes behind.
    this.projectiles = [];
    this.bubbles = [];
    this.pushEvent({
      type: 'announce',
      text: winner === null ? 'DRAW' : `${TEAM_NAMES[winner]} WINS`,
      subtitle: 'Match complete',
      tone: winner === null ? 'info' : winner === 'alpha' ? 'good' : 'bad',
    });
    this.captureReplayFrame(now, true);
    this.summary = this.buildSummary(now, winner);
  }

  private finalTeamOf(p: InternalPlayer): Team {
    return this.mode === 'infection' && p.pendingInfected ? 'bravo' : p.team;
  }

  private buildSummary(now: number, winner: Team | null): MatchSummary {
    const startedAt = this.startedAt ?? now;
    const durationSec = Math.max(1, Math.round((now - startedAt) / 1000));
    const finalScore = this.effectiveScore();
    const diffXp = BOT_DIFFICULTY[this.settings.botDifficulty]?.xp ?? 1;
    let xpGained = 0;

    const results: MatchPlayerResult[] = [...this.players.values()].map((p) => {
      const finalTeam = this.finalTeamOf(p);
      const winBase = winner === null ? 40 : winner === finalTeam ? 80 : 25;
      const raw = winBase + p.kills * 12 + p.assists * 6 + Math.floor(p.objectivePoints / 20) + p.medals.length * 4;
      const xp = Math.max(0, Math.round(raw * diffXp * (p.isBot ? 0.8 : 1)));
      if (!p.isBot) xpGained += xp;
      return {
        id: p.id,
        name: p.name,
        team: finalTeam,
        color: p.color,
        emblem: p.emblem,
        isBot: p.isBot,
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        score: p.score,
        xp,
        medals: [...p.medals],
      };
    });

    const replay: ReplayData = {
      id: randomId('film-'),
      mode: this.mode,
      mapId: this.map.id,
      mapName: this.map.name,
      date: startedAt,
      duration: durationSec,
      score: [finalScore.alpha, finalScore.bravo],
      winner,
      players: [...this.players.values()].map((p) => ({
        id: p.id,
        name: p.name,
        team: this.finalTeamOf(p),
        color: p.color,
        emblem: p.emblem,
        kills: p.kills,
        deaths: p.deaths,
        assists: p.assists,
        score: p.score,
        isBot: p.isBot,
      })),
      frames: this.replayFrames,
      events: this.replayEvents,
      halfSize: this.map.halfSize,
      theme: this.map.theme,
      colliders: this.map.colliders,
    };

    return {
      roomId: this.roomId,
      mode: this.mode,
      mapName: this.map.name,
      score: finalScore,
      winner,
      duration: durationSec,
      players: results,
      xpGained,
      replay,
    };
  }

  private toPlayerSnapshot(p: InternalPlayer, now: number): PlayerSnapshot {
    const maxShield = p.maxShieldBase + (p.overshieldUntil > now ? TUNING_CONFIG.shields.overshieldExtra : 0);
    const snap: PlayerSnapshot = {
      id: p.id,
      name: p.name,
      team: p.team,
      color: p.color,
      emblem: p.emblem,
      operator: p.operator,
      isBot: p.isBot,
      x: n3(p.x),
      y: n3(p.y),
      z: n3(p.z),
      yaw: n3(p.yaw),
      pitch: n3(p.pitch),
      vx: n3(p.vx),
      vy: n3(p.vy),
      vz: n3(p.vz),
      onGround: p.onGround,
      crouching: p.crouching,
      sliding: p.move.sliding,
      mantling: p.move.mantling,
      sprinting: p.move.sprinting,
      developerMode: hasActiveDeveloperMode(p),
      alive: p.alive,
      health: n1(p.health),
      shield: n1(Math.min(p.shield, maxShield)),
      maxShield,
      respawnAt: p.respawnAt,
      weapon: p.weapon,
      secondary: p.secondary,
      ammo: p.ammo,
      secondaryAmmo: p.secondaryAmmo,
      reloading: p.reloading,
      reloadEnd: p.reloadEnd,
      frags: p.frags,
      plasmas: p.plasmas,
      equipment: p.equipment,
      bubbleUntil: p.bubbleUntil > now ? p.bubbleUntil : 0,
      bubbleCooldownUntil: p.bubbleCooldownUntil > now ? p.bubbleCooldownUntil : 0,
      zoomed: p.zoomed,
      kills: p.kills,
      deaths: p.deaths,
      assists: p.assists,
      score: p.score,
      streak: p.streak,
      hasFlag: p.hasFlag,
      hasBall: p.hasBall,
      infected: p.infected,
      vehicleId: p.vehicleId,
      respawnProtectUntil: p.respawnProtectUntil,
      lastShotAt: p.lastShotAt,
      lastDamageFrom: p.lastDamageFrom,
      ping: p.ping,
      connected: p.connected,
    };
    if (p.botDifficulty) snap.botDifficulty = p.botDifficulty;
    return snap;
  }

  buildSnapshot(youId: string): GameSnapshot {
    const now = this.now;
    let timeLeft = 0;
    if (this.phase === 'countdown') timeLeft = this.settings.timeLimit;
    else if (this.phase === 'playing' && this.endsAt !== null) timeLeft = Math.max(0, (this.endsAt - now) / 1000);

    return {
      tick: this.tick,
      serverTime: now,
      phase: this.phase,
      countdownEndsAt: this.countdownEndsAt,
      startedAt: this.startedAt,
      endsAt: this.endsAt,
      timeLeft: n1(timeLeft),
      mode: this.mode,
      mapId: this.map.id,
      mapName: this.map.name,
      players: [...this.players.values()].map((p) => this.toPlayerSnapshot(p, now)),
      flags: this.flags ? { alpha: { ...this.flags.alpha }, bravo: { ...this.flags.bravo } } : null,
      ball: this.ball ? { ...this.ball } : null,
      hill: this.hill ? { ...this.hill } : null,
      projectiles: this.projectiles.map((pj) => ({
        id: pj.id,
        kind: pj.kind,
        ...(pj.weapon ? { weapon: pj.weapon } : {}),
        ...(pj.kind === 'missile' ? { targetId: pj.targetId ?? null } : {}),
        ownerId: pj.ownerId,
        team: pj.team,
        x: n3(pj.x),
        y: n3(pj.y),
        z: n3(pj.z),
        vx: n3(pj.vx),
        vy: n3(pj.vy),
        vz: n3(pj.vz),
        stickyTarget: pj.stickyTarget,
        createdAt: pj.createdAt,
      })),
      pickups: this.pickups.map((pk) => ({
        id: pk.id,
        kind: pk.kind,
        item: pk.item,
        x: pk.x,
        y: pk.y,
        z: pk.z,
        available: pk.available,
        respawnAt: pk.respawnAt,
      })),
      vehicles: [...this.vehicles.values()].map((v) => ({
        id: v.id,
        kind: v.kind,
        x: n3(v.x),
        y: n3(v.y),
        z: n3(v.z),
        vy: n3(v.vy),
        pitch: n3(v.pitch),
        yaw: n3(v.yaw),
        yawVel: n2(v.yawVel),
        vx: n3(v.vx),
        vz: n3(v.vz),
        speed: n1(v.speed),
        steer: n2(v.steer),
        health: n1(v.health),
        maxHealth: v.maxHealth,
        driverId: v.driverId,
        boost: n2(v.boost),
        wheelSpin: n2(v.wheelSpin),
        lockTargetId: v.lockTargetId,
        turretYaw: n3(v.turretYaw),
        turretPitch: n3(v.turretPitch),
        destroyedAt: v.destroyedAt,
      })),
      bubbles: this.bubbles.map((b) => ({ ...b })),
      events: this.events,
      score: this.effectiveScore(),
      winner: this.winner,
      targetScore: this.targetScore,
      settings: this.settings,
      youId,
    };
  }
}

function n2(v: number): number {
  return Math.round(v * 100) / 100;
}

