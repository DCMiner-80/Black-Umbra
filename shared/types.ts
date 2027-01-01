// Shared contracts used by both the browser client and the game server.

import type { DailyChallengeBoard } from './challenges';

export type Vec3 = [number, number, number];
export type Team = 'alpha' | 'bravo';
export type GameMode = 'slayer' | 'oddball' | 'ctf' | 'koth' | 'infection';
export type PlaylistId = 'quick' | 'slayer' | 'objective' | 'infection';
export type WeaponId =
  | 'pulse'
  | 'sidearm'
  | 'shotgun'
  | 'sniper'
  | 'rocket'
  | 'voidblade'
  | 'smg'
  | 'dmr'
  | 'lmg'
  | 'gl'
  | 'turret';
export type PickupWeaponId = Exclude<WeaponId, 'turret'>;
export type EquipmentId = 'bubble';
export type PowerupId = 'overshield' | 'grenades';
export type GrenadeId = 'frag' | 'plasma';
export type BotDifficulty = 'recruit' | 'normal' | 'heroic' | 'legendary';
export type MapTheme = 'canyon' | 'citadel' | 'frost' | 'forge' | 'desert' | 'harbor';
export type VehicleKind = 'raider' | 'skybike' | 'goliath' | 'prowler' | 'tank' | 'gunship';
export type OperatorClass = 'assault' | 'recon' | 'heavy' | 'breacher';
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface PlayerProfile {
  name: string;
  color: string;
  emblem: string;
  operator?: OperatorClass;
  primaryWeapon?: PickupWeaponId;
}

export interface KeybindMap {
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
  voice: string;
  scoreboard: string;
}

export const DEFAULT_KEYBINDS: KeybindMap = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  crouch: 'KeyC',
  sprint: 'ShiftLeft',
  reload: 'KeyR',
  melee: 'KeyF',
  interact: 'KeyE',
  shield: 'KeyX',
  drop: 'KeyZ',
  frag: 'KeyQ',
  plasma: 'KeyG',
  voice: 'KeyV',
  scoreboard: 'Tab',
};

export interface GameSettings {
  sensitivity: number;
  fov: number;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  voiceVolume: number;
  invertY: boolean;
  quality: Quality;
  /** Ultra only: internal pixel ratio scale (1.0 device native, 1.25 or 1.5 supersampled). */
  ultraResolutionScale: number;
  /** Ultra only: directional shadow map size in pixels (2048 or 4096). */
  ultraShadowResolution: number;
  /** Ultra only: volumetric light shafts, dust motes and ground fog layers. */
  ultraVolumetrics: boolean;
  showFps: boolean;
  crosshairColor: string;
  subtitles: boolean;
  voiceEnabled: boolean;
  pushToTalk: boolean;
  micGain: number;
  /** Developer-only client key. Verified on the server; never trusted on its own. */
  developerKey: string;
  /** Developer-only Developer Mode request. Effective only when developerKey verifies server-side. */
  developerMode: boolean;
  /** Rebindable keyboard controls. Missing entries fall back to DEFAULT_KEYBINDS. */
  keybinds?: KeybindMap;
  /** Read a connected gamepad in addition to keyboard and mouse. */
  gamepadEnabled?: boolean;
  /** Show on-screen touch controls on phones and tablets. */
  touchControls?: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  sensitivity: 1,
  fov: 92,
  masterVolume: 0.8,
  sfxVolume: 0.8,
  musicVolume: 0.45,
  voiceVolume: 1,
  invertY: false,
  quality: 'high',
  ultraResolutionScale: 1,
  ultraShadowResolution: 4096,
  ultraVolumetrics: true,
  showFps: true,
  crosshairColor: '#7df9ff',
  subtitles: true,
  voiceEnabled: true,
  pushToTalk: false,
  micGain: 1,
  developerKey: '',
  developerMode: false,
  keybinds: { ...DEFAULT_KEYBINDS },
  gamepadEnabled: true,
  touchControls: true,
};

// ---------- Maps ----------

export interface MapCollider {
  id: string;
  /** Center of the box. */
  pos: Vec3;
  /** Width, height, depth. */
  size: Vec3;
  /**
   * Visual style. `platform` is an elevated walkable slab (deck/bridge, arbitrary y);
   * `tunnel` is heavy tunnel architecture (walls/ceiling, arbitrary y).
   */
  style?: 'wall' | 'rock' | 'tower' | 'crate' | 'cover' | 'building' | 'ice' | 'metal' | 'platform' | 'tunnel';
}

/**
 * Walkable ramp between ground and an upper level. The footprint is axis-aligned.
 * `dir` points from the low edge to the high edge; height rises from `baseY` to
 * `baseY + rise` along that direction. `width` is across the slope, `length` is
 * the horizontal run along the slope.
 */
export interface MapRampDef {
  id: string;
  /** Footprint center. */
  x: number;
  z: number;
  width: number;
  length: number;
  rise: number;
  dir: '+x' | '-x' | '+z' | '-z';
  baseY?: number;
  style?: 'metal' | 'stone' | 'ice' | 'concrete';
}

export interface WeaponPadDef {
  id: string;
  item: PickupWeaponId | PowerupId | 'bubble';
  x: number;
  z: number;
}

export interface VehicleSpawnDef {
  id: string;
  x: number;
  z: number;
  yaw: number;
  /** Vehicle model and handling type. Defaults to 'raider'. */
  kind?: VehicleKind;
}

export interface MapDef {
  id: string;
  name: string;
  tagline: string;
  description: string;
  theme: MapTheme;
  halfSize: number;
  colliders: MapCollider[];
  /** Optional walkable ramps for multi-level maps. */
  ramps?: MapRampDef[];
  spawns: { alpha: Vec3[]; bravo: Vec3[] };
  weaponPads: WeaponPadDef[];
  vehicles: VehicleSpawnDef[];
  hillPoints: Vec3[];
  bases: { alpha: { x: number; z: number }; bravo: { x: number; z: number } };
  ballSpawn: Vec3;
  nav: [number, number][];
  palette: {
    skyTop: string;
    skyHorizon: string;
    fog: string;
    ground: string;
    groundAlt: string;
    accent: string;
    sun: string;
  };
}

export type ForgeObjectKind = 'wall' | 'crate' | 'rock' | 'tower' | 'weaponPad';

export interface ForgeObject {
  id: string;
  kind: ForgeObjectKind;
  /** Grid cell on the forge floor. */
  x: number;
  z: number;
  /** Quarter turns: 0..3. */
  rot: 0 | 1 | 2 | 3;
  item?: PickupWeaponId | PowerupId | 'bubble';
}

export interface ForgeDesign {
  version: 1;
  name: string;
  objects: ForgeObject[];
}

// ---------- Input ----------

export interface PlayerInput {
  seq: number;
  forward: number;
  strafe: number;
  /** Optional analog vehicle steering (-1 left, +1 right). Falls back to strafe when absent. */
  steer?: number;
  yaw: number;
  pitch: number;
  /** Optional tactical-sprint request (forward + not aiming/firing). */
  sprint?: boolean;
  jump: boolean;
  crouch: boolean;
  fire: boolean;
  zoom: boolean;
  reload: boolean;
  melee: boolean;
  grenade: GrenadeId | null;
  swap: boolean;
  interact: boolean;
  equipment: boolean;
  drop: boolean;
  /** Right-click M.O.A.B. release edge while piloting the Skybike. */
  moab?: boolean;
}

export const EMPTY_INPUT: PlayerInput = {
  seq: 0,
  forward: 0,
  strafe: 0,
  yaw: 0,
  pitch: 0,
  sprint: false,
  jump: false,
  crouch: false,
  fire: false,
  zoom: false,
  reload: false,
  melee: false,
  grenade: null,
  swap: false,
  interact: false,
  equipment: false,
  drop: false,
  moab: false,
};

// ---------- Weapons ----------

export interface WeaponDef {
  id: WeaponId;
  name: string;
  shortName: string;
  role: string;
  description: string;
  damage: number;
  /** Extra damage applied to health when the target has no shields. */
  headshotMultiplier: number;
  pellets: number;
  /** Shots (or bursts) per second. */
  fireRate: number;
  burst: number;
  magazine: number;
  reloadTime: number;
  range: number;
  spreadHip: number;
  spreadZoom: number;
  zoomFov: number;
  projectileSpeed: number;
  explosionRadius: number;
  meleeRange: number;
  color: string;
  tracer: string;
  auto: boolean;
  pickupAmmo: number;
  hudMode: 'auto' | 'burst' | 'shotgun' | 'sniper' | 'rocket' | 'blade' | 'turret';
}

export interface WeaponState {
  id: PickupWeaponId;
  ammo: number;
}

// ---------- Gameplay state ----------

export interface PlayerSnapshot {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  /** Visual tactical operator archetype (defaults to 'assault'). */
  operator?: OperatorClass;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  /** Optional movement-polish state, present on authoritative snapshots. */
  sliding?: boolean;
  mantling?: boolean;
  sprinting?: boolean;
  crouching?: boolean;
  /** True only while this player has server-verified Developer Mode. */
  developerMode?: boolean;
  alive: boolean;
  health: number;
  shield: number;
  maxShield: number;
  respawnAt: number | null;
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
  streak: number;
  hasFlag: Team | null;
  hasBall: boolean;
  infected: boolean;
  vehicleId: string | null;
  respawnProtectUntil: number;
  lastShotAt: number;
  lastDamageFrom: string | null;
  ping: number;
  connected: boolean;
}

export type FlagCarrier = string | null;

export interface FlagState {
  team: Team;
  state: 'home' | 'carried' | 'dropped';
  x: number;
  y: number;
  z: number;
  carrier: FlagCarrier;
  droppedAt: number | null;
  returnAt: number | null;
}

export interface BallState {
  state: 'home' | 'carried' | 'dropped';
  x: number;
  y: number;
  z: number;
  carrier: FlagCarrier;
  droppedAt: number | null;
  returnAt: number | null;
}

export interface HillState {
  index: number;
  x: number;
  z: number;
  radius: number;
  nextRotateAt: number;
  controllingTeam: Team | null;
}

export interface ProjectileSnapshot {
  id: string;
  /** 'bolt' is a high-velocity sniper round; 'missile' is seeking; 'shell' is a 120mm tank shell; 'grenade40' is an arcing 40mm GL round; 'moab' is the Skybike's falling mega-bomb. */
  kind: 'rocket' | 'frag' | 'plasma' | 'bolt' | 'missile' | 'shell' | 'grenade40' | 'moab';
  /** Weapon that fired a 'bolt' or 'grenade40' projectile. */
  weapon?: WeaponId;
  /** Locked enemy player id for a seeking missile; null when flying straight. */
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
}

export interface PickupSnapshot {
  id: string;
  kind: 'weapon' | 'powerup';
  item: PickupWeaponId | PowerupId | 'bubble';
  x: number;
  y: number;
  z: number;
  available: boolean;
  respawnAt: number | null;
}

export interface VehicleSnapshot {
  id: string;
  kind: VehicleKind;
  x: number;
  /** Vertical position of the vehicle chassis base (ground, ramp, deck, or air). */
  y: number;
  z: number;
  /** Vertical speed in m/s. Non-zero for airborne drop, hover, and flight. */
  vy: number;
  /** Nose pitch in radians (positive is nose up) from ramps or flight. */
  pitch: number;
  yaw: number;
  /** Yaw rate in rad/s for smooth client extrapolation between snapshots. */
  yawVel: number;
  vx: number;
  vz: number;
  speed: number;
  steer: number;
  health: number;
  maxHealth: number;
  driverId: string | null;
  boost: number;
  wheelSpin: number;
  destroyedAt: number | null;
  /** Enemy player id currently auto-locked by a Skybike's or Gunship's seeking missiles. */
  lockTargetId?: string | null;
  /** Parked turret aim yaw offset from hull forward in radians (optional; old servers omit it). */
  turretYaw?: number;
  /** Barrel elevation in radians, positive up (optional; old servers omit it). */
  turretPitch?: number;
}

export interface BubbleSnapshot {
  id: string;
  ownerId: string;
  team: Team;
  x: number;
  y: number;
  z: number;
  radius: number;
  expiresAt: number;
}

export interface ChatMessage {
  id: string;
  from: string;
  name: string;
  team: Team | null;
  text: string;
  ts: number;
  channel: 'lobby' | 'all' | 'team' | 'system';
}

export type GameEvent =
  | { id: number; type: 'shot'; playerId: string; weapon: WeaponId; origin: Vec3; dir: Vec3; hit: boolean; targetId?: string }
  | { id: number; type: 'missile'; playerId: string; origin: Vec3; targetId: string | null }
  | { id: number; type: 'moab'; playerId: string; origin: Vec3 }
  | { id: number; type: 'hit'; by: string; target: string; damage: number; shieldBroken: boolean; headshot: boolean; killed: boolean }
  | {
      id: number;
      type: 'kill';
      killerId: string | null;
      killerName: string;
      killerTeam: Team | null;
      victimId: string;
      victimName: string;
      victimTeam: Team;
      weapon: WeaponId | 'grenade' | 'melee' | 'fall' | 'infection' | 'vehicle' | 'bubble' | 'missile' | 'shell' | 'grenade40' | 'moab';
      headshot: boolean;
      teamKill: boolean;
      infected: boolean;
    }
  | { id: number; type: 'explosion'; kind: 'rocket' | 'frag' | 'plasma' | 'missile' | 'shell' | 'grenade40' | 'moab'; x: number; y: number; z: number; radius: number; ownerId: string; team: Team }
  | { id: number; type: 'pickup'; playerId: string; item: string; x: number; y: number; z: number }
  | { id: number; type: 'flag'; action: 'taken' | 'dropped' | 'returned' | 'captured'; team: Team; playerId?: string; playerName?: string; x?: number; z?: number }
  | { id: number; type: 'ball'; action: 'taken' | 'dropped' | 'returned' | 'scored'; playerId?: string; playerName?: string }
  | { id: number; type: 'announce'; text: string; subtitle?: string; tone?: 'info' | 'good' | 'warn' | 'bad' }
  | { id: number; type: 'spawn'; playerId: string; x: number; y: number; z: number }
  | { id: number; type: 'bubble'; ownerId: string; x: number; y: number; z: number; radius: number }
  | { id: number; type: 'vehicle'; action: 'enter' | 'exit' | 'destroyed'; playerId?: string; vehicleId: string }
  | { id: number; type: 'melee'; playerId: string; hit: boolean; lunge: boolean }
  | { id: number; type: 'medal'; playerId: string; medal: string; label: string }
  | { id: number; type: 'chat'; playerId: string; name: string; team: Team; channel: 'all' | 'team'; text: string };

export interface ScoreState {
  alpha: number;
  bravo: number;
}

export interface GameSnapshot {
  tick: number;
  serverTime: number;
  phase: 'countdown' | 'playing' | 'ended';
  countdownEndsAt: number | null;
  startedAt: number | null;
  endsAt: number | null;
  timeLeft: number;
  mode: GameMode;
  mapId: string;
  mapName: string;
  players: PlayerSnapshot[];
  flags: Record<Team, FlagState> | null;
  ball: BallState | null;
  hill: HillState | null;
  projectiles: ProjectileSnapshot[];
  pickups: PickupSnapshot[];
  vehicles: VehicleSnapshot[];
  bubbles: BubbleSnapshot[];
  events: GameEvent[];
  score: ScoreState;
  winner: Team | null;
  targetScore: number;
  settings: RoomSettings;
  youId: string;
}

// ---------- Replays ----------

export interface ReplayPlayerFrame {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  alive: boolean;
  team: Team;
  shield: number;
  health: number;
  hasBall: boolean;
  hasFlag: Team | null;
  vehicleId: string | null;
}

export interface ReplayFrame {
  t: number;
  scoreAlpha: number;
  scoreBravo: number;
  players: ReplayPlayerFrame[];
  ball: { x: number; z: number; state: string } | null;
  flags: Record<Team, { x: number; z: number; state: string }> | null;
  hillIndex: number;
}

export interface ReplayEvent {
  t: number;
  type: 'kill' | 'flag' | 'ball' | 'medal' | 'announce' | 'moab' | 'explosion' | 'vehicle';
  text: string;
  team?: Team | null;
  x?: number;
  z?: number;
}

export interface ReplayData {
  id: string;
  mode: GameMode;
  mapId: string;
  mapName: string;
  date: number;
  duration: number;
  score: [number, number];
  winner: Team | null;
  players: {
    id: string;
    name: string;
    team: Team;
    color: string;
    emblem: string;
    kills: number;
    deaths: number;
    assists: number;
    score: number;
    isBot: boolean;
  }[];
  frames: ReplayFrame[];
  events: ReplayEvent[];
  halfSize: number;
  theme: MapTheme;
  colliders: MapCollider[];
}

export interface MatchPlayerResult {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  isBot: boolean;
  kills: number;
  deaths: number;
  assists: number;
  score: number;
  xp: number;
  medals: string[];
}

export interface MatchSummary {
  roomId: string;
  mode: GameMode;
  mapName: string;
  score: ScoreState;
  winner: Team | null;
  duration: number;
  players: MatchPlayerResult[];
  xpGained: number;
  replay: ReplayData;
}

// ---------- Rooms ----------

export interface RoomSettings {
  mode: GameMode;
  mapId: string;
  killGoal: number;
  timeLimit: number;
  botCount: number;
  botDifficulty: BotDifficulty;
  isPrivate: boolean;
  customMap: ForgeDesign | null;
  maxPlayers: number;
}

export interface LobbyMember {
  id: string;
  name: string;
  color: string;
  emblem: string;
  operator?: OperatorClass;
  isBot: boolean;
  team: Team;
  ready: boolean;
  isHost: boolean;
  level: number;
  rank: string;
  connected: boolean;
}

export type RoomStatus = 'lobby' | 'countdown' | 'playing' | 'ended';

export interface RoomState {
  id: string;
  code: string;
  name: string;
  hostId: string;
  status: RoomStatus;
  settings: RoomSettings;
  mapName: string;
  members: LobbyMember[];
  chat: ChatMessage[];
  createdAt: number;
  summary: MatchSummary | null;
  isMatchmaking: boolean;
}

export interface RoomSummary {
  id: string;
  name: string;
  hostName: string;
  status: RoomStatus;
  mode: GameMode;
  mapId: string;
  mapName: string;
  players: number;
  maxPlayers: number;
  isPrivate: boolean;
  isMatchmaking: boolean;
}

export interface QueueUpdate {
  inQueue: boolean;
  playlist: PlaylistId | null;
  mode: GameMode | null;
  humans: number;
  etaSeconds: number | null;
  /** Number of players in your squad queue group, when queued from a lobby. */
  squad?: number;
}

// ---------- Cloud accounts and leaderboards ----------

/** Career counters stored with an optional cloud account and shown on the leaderboard. */
export interface AccountCareer {
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  captures: number;
  medals: number;
  xp: number;
  winStreak: number;
}

/** Public account view returned to the signed-in player. Never includes the passphrase hash. */
export interface AccountView {
  name: string;
  createdAt: number;
  updatedAt: number;
  cloudCode?: string;
  career: AccountCareer;
  /** Unused one-time recovery codes left on the account. */
  recoveryCodesRemaining?: number;
  /** Today's server-tracked daily challenges with this account's progress. */
  dailyChallenges?: DailyChallengeBoard;
}

/** One row of the public global leaderboard. */
export interface LeaderboardEntry {
  rank: number;
  name: string;
  level: number;
  rankName: string;
  xp: number;
  wins: number;
  kills: number;
  matches: number;
  updatedAt: number;
}

// ---------- Network messages ----------

export interface ClientHello {
  name: string;
  color: string;
  emblem: string;
  operator?: OperatorClass;
  primaryWeapon?: PickupWeaponId;
  settings?: Partial<GameSettings>;
  /** Local career level, used for skill-aware matchmaking. */
  level?: number;
  /** Secret token that resumes an active match after a short disconnect. */
  resumeToken?: string;
}

export type ClientMessage =
  | ({ type: 'hello' } & ClientHello)
  | { type: 'listRooms' }
  | { type: 'queue'; playlist: PlaylistId }
  | { type: 'roomQueue'; playlist: PlaylistId }
  | { type: 'cancelQueue' }
  | { type: 'createRoom'; name: string; playlist?: PlaylistId; settings?: Partial<RoomSettings> }
  | { type: 'joinRoom'; roomId?: string; code?: string }
  | { type: 'leaveRoom' }
  | { type: 'updateProfile'; profile: Partial<PlayerProfile> }
  | { type: 'roomReady'; ready: boolean }
  | { type: 'roomSwitchTeam' }
  | { type: 'roomUpdate'; patch: Partial<RoomSettings>; name?: string }
  | { type: 'roomAddBot' }
  | { type: 'roomRemoveBot'; playerId: string }
  | { type: 'roomKick'; playerId: string }
  | { type: 'reportPlayer'; playerId: string; reason: string }
  | { type: 'cloudSave'; requestId: string; code?: string; data: string }
  | { type: 'cloudLoad'; requestId: string; code: string }
  | {
      type: 'accountRegister';
      requestId: string;
      name: string;
      passphrase: string;
      career: AccountCareer;
      cloudCode?: string;
      saveData?: string;
    }
  | { type: 'accountLogin'; requestId: string; name: string; passphrase: string }
  | {
      type: 'accountSync';
      requestId: string;
      token: string;
      career: AccountCareer;
      cloudCode?: string;
      saveData?: string;
    }
  | { type: 'accountLogout'; requestId: string; token: string }
  | { type: 'accountMe'; requestId: string; token: string }
  | {
      type: 'accountChangePassphrase';
      requestId: string;
      token: string;
      currentPassphrase: string;
      newPassphrase: string;
    }
  | { type: 'accountGenerateRecoveryCodes'; requestId: string; token: string; currentPassphrase: string }
  | {
      type: 'accountRecover';
      requestId: string;
      name: string;
      recoveryCode: string;
      newPassphrase: string;
    }
  | { type: 'leaderboardGet'; requestId: string }
  | { type: 'roomStart' }
  | { type: 'roomRematch' }
  | { type: 'roomReturn' }
  | { type: 'roomChat'; text: string; channel?: 'lobby' | 'team' | 'all' }
  | { type: 'gameInput'; input: PlayerInput }
  | { type: 'setDevMode'; enabled: boolean; key: string }
  | { type: 'voiceSignal'; to: string; data: unknown }
  | { type: 'voicePresence'; muted: boolean; speaking: boolean }
  | { type: 'ping'; t: number };

export interface VoicePresence {
  playerId: string;
  muted: boolean;
  speaking: boolean;
}

/** One ICE server entry for WebRTC speech (STUN discovery or TURN relay). */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Reply from GET /api/voice-config on the game server. */
export interface VoiceConfigResponse {
  ok: boolean;
  /** True when at least one TURN relay entry is included. */
  relay: boolean;
  iceServers: IceServerConfig[];
}

export type ServerMessage =
  | { type: 'welcome'; id: string; profile: PlayerProfile; serverTime: number; resumeToken?: string; resumed?: boolean }
  | { type: 'rooms'; rooms: RoomSummary[] }
  | { type: 'room'; room: RoomState | null }
  | { type: 'roomList'; rooms: RoomSummary[] }
  | { type: 'queueUpdate'; update: QueueUpdate }
  | { type: 'matchStart'; room: RoomState; snapshot: GameSnapshot }
  | { type: 'snapshot'; snapshot: GameSnapshot }
  | { type: 'matchSummary'; summary: MatchSummary }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'voiceSignal'; from: string; data: unknown }
  | { type: 'voicePresence'; presence: VoicePresence; members: string[] }
  | { type: 'error'; message: string; code?: string; requestId?: string }
  | { type: 'devMode'; unlocked: boolean; enabled: boolean }
  | { type: 'pong'; t: number; serverTime: number }
  | { type: 'kicked'; reason: string }
  | {
      type: 'cloudResult';
      requestId: string;
      ok: boolean;
      action: 'save' | 'load';
      code?: string;
      data?: string;
      updatedAt?: number;
      message?: string;
    }
  | {
      type: 'accountState';
      requestId: string;
      ok: boolean;
      action?: 'register' | 'login' | 'sync' | 'logout' | 'me' | 'changePassphrase' | 'recoveryCodes' | 'recover';
      message?: string;
      token?: string;
      account?: AccountView;
      leaderboard?: LeaderboardEntry[];
      /** Plain one-time recovery codes, sent only once in the generate reply. */
      recoveryCodes?: string[];
    }
  | { type: 'leaderboard'; requestId?: string; entries: LeaderboardEntry[]; updatedAt?: number };

// ---------- Misc ----------

export interface SavedFilmSummary {
  id: string;
  mode: GameMode;
  mapName: string;
  date: number;
  duration: number;
  score: [number, number];
  winner: Team | null;
  players: { id: string; name: string; team: Team; color: string; kills: number; deaths: number; score: number }[];
}

export interface PlayerStats {
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  captures: number;
  medals: number;
  xp: number;
  level: number;
  rank: string;
  xpInLevel: number;
  xpForNext: number;
  winStreak: number;
}

export interface LobbyChatRequest {
  text: string;
  channel?: 'lobby' | 'team' | 'all';
}
