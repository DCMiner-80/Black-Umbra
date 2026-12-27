import type {
  BotDifficulty,
  EquipmentId,
  GameMode,
  GrenadeId,
  OperatorClass,
  PickupWeaponId,
  PlaylistId,
  RoomSettings,
  WeaponDef,
  WeaponId,
} from './types';
import { TUNING_CONFIG } from './tuning';

// Legacy named exports stay for existing imports. They are seeded from the
// central tuning module, which is the single source of truth for live tuning.
const MOVE = TUNING_CONFIG.movement;
const SHIELD = TUNING_CONFIG.shields;

export const PLAYER_RADIUS = MOVE.playerRadius;
export const PLAYER_HEIGHT = MOVE.playerHeight;
export const PLAYER_EYE = MOVE.playerEye;
export const CROUCH_EYE = MOVE.crouchEye;
export const MAX_SHIELD = SHIELD.maxShield;
export const MAX_HEALTH = SHIELD.maxHealth;
export const OVERSHIELD_EXTRA = SHIELD.overshieldExtra;
export const OVERSHIELD_DURATION = SHIELD.overshieldDurationMs;
export const MOVE_SPEED = MOVE.walkSpeed;
export const CROUCH_SPEED = MOVE.crouchSpeed;
export const GRAVITY = MOVE.gravity;
export const JUMP_SPEED = MOVE.jumpSpeed;
export const RESPAWN_TIME = SHIELD.respawnMs;
export const SPAWN_PROTECTION_MS = SHIELD.spawnProtectionMs;
export const COUNTDOWN_MS = 4_000;
export const TICK_RATE = 30;
export const SNAPSHOT_RATE = 20;
export const INTERACT_RANGE = 3.2;
export const PICKUP_RADIUS = 1.6;
export const FLAG_PICKUP_RADIUS = 1.6;
export const BALL_PICKUP_RADIUS = 1.4;
export const FLAG_RETURN_MS = 15_000;
export const BALL_RESET_MS = 12_000;
export const BUBBLE_RADIUS = 4.6;
export const BUBBLE_DURATION = 10_000;
export const HILL_RADIUS = 5.5;
export const HILL_ROTATE_MS = 40_000;
export const INFECTION_BASE_TIME = 150;
export const VEHICLE_MAX_HEALTH = 280;
export const VEHICLE_SPEED = 15;
export const VEHICLE_BOOST_SPEED = 22;
export const VEHICLE_RADIUS = 1.45;
export const VEHICLE_ENTER_RANGE = 4.2;
export const VEHICLE_ENTER_VERTICAL_TOLERANCE = 1.25;
/** Body height used for height-aware vehicle collision (fits under tunnel ceilings). */
export const VEHICLE_COLLISION_HEIGHT = 2.45;
/** Vehicle handling tuning (arcade feel, shared by server physics and tests). */
export const VEHICLE_ACCEL = 13;
export const VEHICLE_REVERSE_ACCEL = 12;
export const VEHICLE_BOOST_ACCEL = 18;
export const VEHICLE_BRAKE = 28;
export const VEHICLE_COAST_DRAG = 6.5;
export const VEHICLE_STEER_RESPONSE = 9;
export const VEHICLE_STEER_RETURN = 6.5;
export const VEHICLE_MAX_YAW_RATE = 1.85;
export const VEHICLE_YAW_RESPONSE = 10;
export const VEHICLE_YAW_RETURN = 8;
export const VEHICLE_COLLISION_SCRUB = 30;
export const VEHICLE_SEAT_HEIGHT = 0.55;

/** Gravity Skybike: hovering flight bike with seeking dual missiles. */
export const SKYBIKE_MAX_HEALTH = 190;
export const SKYBIKE_SPEED = 18;
export const SKYBIKE_BOOST_SPEED = 27;
export const SKYBIKE_RADIUS = 1.25;
/**
 * Collision circles along the Skybike centerline. Positive offsets reach forward
 * toward the long fork tips; negative offsets cover the rear tail and nozzles.
 */
export const SKYBIKE_COLLISION_PROBES = [
  { offset: -0.85, radius: 0.8 },
  { offset: 0, radius: SKYBIKE_RADIUS },
  { offset: 1.35, radius: 0.78 },
  { offset: 2.38, radius: 0.64 },
] as const;
/** Forward and rear reach of the Skybike collision footprint from its center, in metres. */
export const SKYBIKE_NOSE_EXTENT = Math.max(...SKYBIKE_COLLISION_PROBES.map((p) => p.offset + p.radius));
export const SKYBIKE_TAIL_EXTENT = Math.max(...SKYBIKE_COLLISION_PROBES.map((p) => p.radius - p.offset));
export const SKYBIKE_COLLISION_HEIGHT = 2.0;
export const SKYBIKE_HOVER_HEIGHT = 1.15;
export const SKYBIKE_MAX_ALTITUDE = 34;
export const SKYBIKE_ASCEND_SPEED = 8.5;
export const SKYBIKE_DESCEND_SPEED = 10;
export const SKYBIKE_VERTICAL_ACCEL = 24;
export const SKYBIKE_ACCEL = 16;
export const SKYBIKE_REVERSE_ACCEL = 13;
export const SKYBIKE_BOOST_ACCEL = 22;
export const SKYBIKE_BRAKE = 26;
export const SKYBIKE_COAST_DRAG = 5.5;
export const SKYBIKE_STEER_RESPONSE = 10;
export const SKYBIKE_STEER_RETURN = 7;
export const SKYBIKE_MAX_YAW_RATE = 2.25;
export const SKYBIKE_YAW_RESPONSE = 11;
export const SKYBIKE_YAW_RETURN = 8.5;
export const SKYBIKE_COLLISION_SCRUB = 24;
export const SKYBIKE_SEAT_HEIGHT = 0.8;
export const SKYBIKE_RIDER_HEIGHT = SKYBIKE_SEAT_HEIGHT + PLAYER_HEIGHT;
export const SKYBIKE_ENTER_VERTICAL_TOLERANCE = 2.2;
export const SKYBIKE_MISSILE_FIRE_INTERVAL = 0.7;
export const SKYBIKE_MISSILE_DAMAGE = 60;
export const SKYBIKE_MISSILE_SPLASH_RADIUS = 3.4;
export const SKYBIKE_MISSILE_SPEED = 42;
export const SKYBIKE_MISSILE_TURN_RATE = 3.2;
export const SKYBIKE_MISSILE_LOCK_RANGE = 80;
/** Close-range fallback lock radius used by the HUD lock and missile reacquisition. */
export const SKYBIKE_MISSILE_CLOSE_LOCK_RANGE = 25;
export const SKYBIKE_MISSILE_LIFETIME_MS = 5000;
export const SKYBIKE_MISSILE_MUZZLE_SPACING = 0.5;
export const SKYBIKE_MISSILE_ORIGIN_HEIGHT = 0.82;

/** M1A-V Vanguard Main Battle Tank: heavy armored ground vehicle with 120mm cannon. */
export const TANK_MAX_HEALTH = 520;
export const TANK_SPEED = 11.5;
export const TANK_BOOST_SPEED = 15.5;
export const TANK_RADIUS = 1.65;
export const TANK_COLLISION_HEIGHT = 2.55;
export const TANK_ACCEL = 9.5;
export const TANK_REVERSE_ACCEL = 8.5;
export const TANK_BOOST_ACCEL = 13;
export const TANK_BRAKE = 24;
export const TANK_COAST_DRAG = 7.5;
export const TANK_MAX_YAW_RATE = 1.25;
export const TANK_SEAT_HEIGHT = 1.05;
export const TANK_SHELL_FIRE_INTERVAL = 1.45;
export const TANK_SHELL_SPEED = 58;
export const TANK_SHELL_DAMAGE = 135;
export const TANK_SHELL_SPLASH_RADIUS = 4.8;
export const TANK_SHELL_LIFETIME_MS = 4000;

/** AH-9 Kestrel Attack Gunship: VTOL helicopter with 30mm chain gun and rocket pods. */
export const GUNSHIP_MAX_HEALTH = 310;
export const GUNSHIP_SPEED = 17;
export const GUNSHIP_BOOST_SPEED = 24;
export const GUNSHIP_RADIUS = 1.4;
export const GUNSHIP_COLLISION_HEIGHT = 2.35;
export const GUNSHIP_HOVER_HEIGHT = 1.35;
export const GUNSHIP_MAX_ALTITUDE = 38;
export const GUNSHIP_ASCEND_SPEED = 9.0;
export const GUNSHIP_DESCEND_SPEED = 9.5;
export const GUNSHIP_VERTICAL_ACCEL = 20;
export const GUNSHIP_ACCEL = 14;
export const GUNSHIP_REVERSE_ACCEL = 11;
export const GUNSHIP_BOOST_ACCEL = 20;
export const GUNSHIP_BRAKE = 22;
export const GUNSHIP_COAST_DRAG = 5.0;
export const GUNSHIP_MAX_YAW_RATE = 1.9;
export const GUNSHIP_SEAT_HEIGHT = 0.7;
export const GUNSHIP_ENTER_VERTICAL_TOLERANCE = 2.4;
export const GUNSHIP_CANNON_FIRE_INTERVAL = 0.145;
export const GUNSHIP_CANNON_DAMAGE = 16;
export const GUNSHIP_ROCKET_INTERVAL = 1.15;
export const GUNSHIP_ROCKET_DAMAGE = 68;
export const GUNSHIP_ROCKET_SPEED = 48;
export const GUNSHIP_ROCKET_SPLASH_RADIUS = 3.8;

export const TEAM_NAMES = {
  alpha: 'ALPHA',
  bravo: 'BRAVO',
} as const;

export const TEAM_COLORS = {
  alpha: '#4cc9f0',
  bravo: '#ff7b54',
} as const;

export const INFECTION_TEAM_COLORS = {
  alpha: '#f9c74f',
  bravo: '#c77dff',
} as const;

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pulse: {
    id: 'pulse',
    name: 'MK-4 Carbine',
    shortName: 'MK-4',
    role: 'Assault Rifle',
    description: 'Three-round burst carbine. Flat recoil at mid range. Land a headshot after the shield breaks.',
    damage: 11,
    headshotMultiplier: 2.25,
    pellets: 1,
    fireRate: 2.7,
    burst: 3,
    magazine: 36,
    reloadTime: 1.9,
    range: 85,
    spreadHip: 0.012,
    spreadZoom: 0.003,
    zoomFov: TUNING_CONFIG.weapons.pulse.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#e6c27a',
    tracer: '#ffe1a1',
    auto: true,
    pickupAmmo: 36,
    hudMode: 'burst',
  },
  sidearm: {
    id: 'sidearm',
    name: 'P9 Sidearm',
    shortName: 'P9',
    role: 'Sidearm',
    description: 'Reliable semi-automatic service pistol with an optic mount.',
    damage: 22,
    headshotMultiplier: 2.2,
    pellets: 1,
    fireRate: 3.6,
    burst: 1,
    magazine: 12,
    reloadTime: 1.4,
    range: 60,
    spreadHip: 0.018,
    spreadZoom: 0.006,
    zoomFov: TUNING_CONFIG.weapons.sidearm.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#d8c7a3',
    tracer: '#f4e7c8',
    auto: false,
    pickupAmmo: 12,
    hudMode: 'auto',
  },
  shotgun: {
    id: 'shotgun',
    name: 'M12 Breacher',
    shortName: 'M12',
    role: 'Shotgun',
    description: 'Devastating at close range. Eight-pellet spread with a slow cycle.',
    damage: 11,
    headshotMultiplier: 1.2,
    pellets: 8,
    fireRate: 0.95,
    burst: 1,
    magazine: 6,
    reloadTime: 2.3,
    range: 18,
    spreadHip: 0.07,
    spreadZoom: 0.05,
    zoomFov: TUNING_CONFIG.weapons.shotgun.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#e3a86b',
    tracer: '#ffd2a1',
    auto: false,
    pickupAmmo: 6,
    hudMode: 'shotgun',
  },
  sniper: {
    id: 'sniper',
    name: 'SR-7 Longshot',
    shortName: 'LONGSHOT',
    role: 'Marksman Rifle',
    description: 'High-caliber precision rifle. A headshot on a shielded target is lethal.',
    damage: 115,
    headshotMultiplier: 4,
    pellets: 1,
    fireRate: 0.72,
    burst: 1,
    magazine: 4,
    reloadTime: 2.7,
    range: 160,
    spreadHip: 0.05,
    spreadZoom: 0.0,
    zoomFov: TUNING_CONFIG.weapons.sniper.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#c9d8e0',
    tracer: '#e9f4fb',
    auto: false,
    pickupAmmo: 4,
    hudMode: 'sniper',
  },
  rocket: {
    id: 'rocket',
    name: 'LAW Launcher',
    shortName: 'LAW',
    role: 'Launcher',
    description: 'Two-round rocket launcher with a wide blast radius. Keep your distance.',
    damage: 120,
    headshotMultiplier: 1,
    pellets: 1,
    fireRate: 0.62,
    burst: 1,
    magazine: 2,
    reloadTime: 3.0,
    range: 120,
    spreadHip: 0.005,
    spreadZoom: 0.0,
    zoomFov: TUNING_CONFIG.weapons.rocket.zoomFov,
    projectileSpeed: 36,
    explosionRadius: 5.6,
    meleeRange: 2.7,
    color: '#d99a6c',
    tracer: '#ffc28a',
    auto: false,
    pickupAmmo: 2,
    hudMode: 'rocket',
  },
  voidblade: {
    id: 'voidblade',
    name: 'Tactical Knife',
    shortName: 'KNIFE',
    role: 'Melee',
    description: 'Close-range tactical blade. Lunges at nearby targets and kills in one strike.',
    damage: 150,
    headshotMultiplier: 1,
    pellets: 1,
    fireRate: 1.25,
    burst: 1,
    magazine: 100,
    reloadTime: 0,
    range: 4.2,
    spreadHip: 0,
    spreadZoom: 0,
    zoomFov: TUNING_CONFIG.weapons.voidblade.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 4.2,
    color: '#c8ccd2',
    tracer: '#eef0f4',
    auto: false,
    pickupAmmo: 100,
    hudMode: 'blade',
  },
  turret: {
    id: 'turret',
    name: 'Raider Twin Cannon',
    shortName: 'RAIDER',
    role: 'Vehicle Autocannon',
    description: 'Rapid-fire twin autocannon mounted on the Raider all-terrain vehicle.',
    damage: 10,
    headshotMultiplier: 1,
    pellets: 1,
    fireRate: 7.5,
    burst: 1,
    magazine: 999,
    reloadTime: 0,
    range: 90,
    spreadHip: 0.018,
    spreadZoom: 0.006,
    zoomFov: TUNING_CONFIG.weapons.turret.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 0,
    color: '#e6c27a',
    tracer: '#ffe1a1',
    auto: true,
    pickupAmmo: 0,
    hudMode: 'turret',
  },
  smg: {
    id: 'smg',
    name: 'MP-7V Viper',
    shortName: 'MP-7V',
    role: 'Submachine Gun',
    description: 'High-cadence personal defense weapon with integrated suppressor and fast handling in close quarters.',
    damage: 9,
    headshotMultiplier: 1.85,
    pellets: 1,
    fireRate: 11.5,
    burst: 1,
    magazine: 32,
    reloadTime: 1.5,
    range: 55,
    spreadHip: 0.022,
    spreadZoom: 0.008,
    zoomFov: TUNING_CONFIG.weapons.smg.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#d6b684',
    tracer: '#f2dcb4',
    auto: true,
    pickupAmmo: 32,
    hudMode: 'auto',
  },
  dmr: {
    id: 'dmr',
    name: 'M14-EBR Marksman',
    shortName: 'M14-EBR',
    role: 'Designated Marksman',
    description: '7.62mm semi-automatic battle rifle with 2.4x variable optic for crisp mid-to-long range precision.',
    damage: 38,
    headshotMultiplier: 2.3,
    pellets: 1,
    fireRate: 3.1,
    burst: 1,
    magazine: 16,
    reloadTime: 2.1,
    range: 130,
    spreadHip: 0.024,
    spreadZoom: 0.002,
    zoomFov: TUNING_CONFIG.weapons.dmr.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#c4ced4',
    tracer: '#e6eff5',
    auto: false,
    pickupAmmo: 16,
    hudMode: 'auto',
  },
  lmg: {
    id: 'lmg',
    name: 'M249-S Sawtooth',
    shortName: 'M249-S',
    role: 'Light Machine Gun',
    description: 'Belt-fed squad automatic weapon with a 75-round drum for sustained suppressive fire.',
    damage: 15,
    headshotMultiplier: 1.7,
    pellets: 1,
    fireRate: 8.8,
    burst: 1,
    magazine: 75,
    reloadTime: 3.2,
    range: 82,
    spreadHip: 0.028,
    spreadZoom: 0.009,
    zoomFov: TUNING_CONFIG.weapons.lmg.zoomFov,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#d9b06c',
    tracer: '#f8d89c',
    auto: true,
    pickupAmmo: 75,
    hudMode: 'auto',
  },
  gl: {
    id: 'gl',
    name: 'M32-X Thumper',
    shortName: 'M32-X',
    role: 'Grenade Launcher',
    description: 'Six-chamber rotary 40mm launcher firing arcing high-explosive shells over cover.',
    damage: 82,
    headshotMultiplier: 1,
    pellets: 1,
    fireRate: 1.35,
    burst: 1,
    magazine: 6,
    reloadTime: 2.8,
    range: 90,
    spreadHip: 0.008,
    spreadZoom: 0.002,
    zoomFov: TUNING_CONFIG.weapons.gl.zoomFov,
    projectileSpeed: 31,
    explosionRadius: 4.2,
    meleeRange: 2.7,
    color: '#c79d66',
    tracer: '#f0c48b',
    auto: false,
    pickupAmmo: 6,
    hudMode: 'rocket',
  },
};

export const PICKUP_WEAPONS: PickupWeaponId[] = [
  'pulse',
  'sidearm',
  'smg',
  'dmr',
  'lmg',
  'gl',
  'shotgun',
  'sniper',
  'rocket',
  'voidblade',
];
export const LOADOUT_WEAPONS: PickupWeaponId[] = [
  'pulse',
  'smg',
  'dmr',
  'lmg',
  'shotgun',
  'sniper',
  'sidearm',
  'voidblade',
];

export interface OperatorDef {
  id: OperatorClass;
  name: string;
  callsign: string;
  role: string;
  gearSummary: string;
  accent: string;
}

export const OPERATOR_CLASSES: OperatorClass[] = ['assault', 'recon', 'heavy', 'breacher'];

export const OPERATORS: Record<OperatorClass, OperatorDef> = {
  assault: {
    id: 'assault',
    name: 'Vanguard',
    callsign: 'ASSAULT',
    role: 'Direct Action Rifleman',
    gearSummary: 'FAST helmet, quad-tube panoramic NVGs, SAPI plate carrier & comms.',
    accent: '#c9a46a',
  },
  recon: {
    id: 'recon',
    name: 'Spectre',
    callsign: 'RECON',
    role: 'Sniper / Forward Observer',
    gearSummary: 'Scrim-hooded ghillie shroud, rangefinder rig & low-profile patrol pack.',
    accent: '#7ea67a',
  },
  heavy: {
    id: 'heavy',
    name: 'Juggernaut',
    callsign: 'HEAVY',
    role: 'Armored Assault Gunner',
    gearSummary: 'Altyn ballistic visor helmet, heavy pauldrons, collar armor & ammo rig.',
    accent: '#9aa7b8',
  },
  breacher: {
    id: 'breacher',
    name: 'Ghost',
    callsign: 'BREACHER',
    role: 'CQB / CBRN Specialist',
    gearSummary: 'Night-ops urban kit, twin-filter tactical respirator & breaching bandolier.',
    accent: '#d28e64',
  },
};

export const GRENADES: Record<GrenadeId, { name: string; fuseMs: number; radius: number; damage: number; color: string; speed: number }> = {
  frag: { name: 'Frag Grenade', fuseMs: 2000, radius: 4.8, damage: 105, color: '#ffb703', speed: 17 },
  plasma: { name: 'Plasma Grenade', fuseMs: 1600, radius: 4.2, damage: 130, color: '#6ee7ff', speed: 15 },
};

export const EQUIPMENT: Record<EquipmentId, { name: string; description: string; color: string }> = {
  bubble: {
    name: 'Bubble Shield',
    description: 'Deploys a dome that blocks gunfire and explosions for 10 seconds.',
    color: '#6ee7ff',
  },
};

export interface ModeDef {
  id: GameMode;
  name: string;
  shortName: string;
  teamBased: boolean;
  description: string;
  defaultGoal: number;
  defaultTime: number; // seconds
  goalLabel: string;
  accent: string;
}

export const MODES: Record<GameMode, ModeDef> = {
  slayer: {
    id: 'slayer',
    name: 'Team Slayer',
    shortName: 'SLAYER',
    teamBased: true,
    description: 'Two teams. First team to reach the kill goal wins.',
    defaultGoal: 25,
    defaultTime: 480,
    goalLabel: 'KILLS',
    accent: '#ffb703',
  },
  oddball: {
    id: 'oddball',
    name: 'Oddball',
    shortName: 'ODDBALL',
    teamBased: true,
    description: 'Hold the skull to earn points. The carrier cannot fire.',
    defaultGoal: 60,
    defaultTime: 360,
    goalLabel: 'SECONDS',
    accent: '#c77dff',
  },
  ctf: {
    id: 'ctf',
    name: 'Capture the Flag',
    shortName: 'CTF',
    teamBased: true,
    description: 'Steal the enemy flag and bring it to your base. First to 3 captures wins.',
    defaultGoal: 3,
    defaultTime: 480,
    goalLabel: 'CAPTURES',
    accent: '#4cc9f0',
  },
  koth: {
    id: 'koth',
    name: 'King of the Hill',
    shortName: 'KOTH',
    teamBased: true,
    description: 'Control the hill to earn points. The hill moves every 40 seconds.',
    defaultGoal: 60,
    defaultTime: 360,
    goalLabel: 'SECONDS',
    accent: '#52d68a',
  },
  infection: {
    id: 'infection',
    name: 'Infection',
    shortName: 'INFECTION',
    teamBased: false,
    description: 'One team starts infected. Survivors win if even one remains when time runs out.',
    defaultGoal: 0,
    defaultTime: INFECTION_BASE_TIME,
    goalLabel: 'SURVIVORS',
    accent: '#c77dff',
  },
};

export const PLAYLISTS: Record<PlaylistId, { name: string; modes: GameMode[]; description: string; accent: string }> = {
  quick: { name: 'Quick Play', modes: ['slayer', 'koth', 'ctf', 'oddball'], description: 'Jump into a full match. Bots fill empty slots.', accent: '#4cc9f0' },
  slayer: { name: 'Slayer', modes: ['slayer'], description: 'Pure combat. First team to the kill goal wins.', accent: '#ffb703' },
  objective: { name: 'Objective', modes: ['ctf', 'oddball', 'koth'], description: 'Flags, skulls and hills. Play the objective.', accent: '#52d68a' },
  infection: { name: 'Infection', modes: ['infection'], description: 'Survive the outbreak. One bite turns an ally.', accent: '#c77dff' },
};

export const BOT_DIFFICULTY: Record<BotDifficulty, { name: string; accuracy: number; reactionMs: number; aggression: number; xp: number }> = {
  recruit: { name: 'Recruit', accuracy: 0.35, reactionMs: 620, aggression: 0.55, xp: 0.75 },
  normal: { name: 'Normal', accuracy: 0.5, reactionMs: 430, aggression: 0.75, xp: 1 },
  heroic: { name: 'Heroic', accuracy: 0.64, reactionMs: 300, aggression: 0.9, xp: 1.25 },
  legendary: { name: 'Legendary', accuracy: 0.78, reactionMs: 200, aggression: 1, xp: 1.5 },
};

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  mode: 'slayer',
  mapId: 'umbra_basin',
  killGoal: 25,
  timeLimit: 480,
  botCount: 6,
  botDifficulty: 'normal',
  isPrivate: false,
  customMap: null,
  maxPlayers: 10,
};

export const ARMOR_COLORS = [
  '#4cc9f0',
  '#ff7b54',
  '#52d68a',
  '#ffd166',
  '#c77dff',
  '#ff5d8f',
  '#f8f9fa',
  '#8d99ae',
  '#00f5d4',
  '#ff9f1c',
  '#7b2cbf',
  '#e63946',
];

export const EMBLEMS = ['▲', '◆', '✦', '⬢', '⚡', '☄', '♛', '✹', '❖', '◈', '⌁', '⟁'];

export const RANKS = [
  { name: 'Recruit', minXp: 0 },
  { name: 'Private', minXp: 400 },
  { name: 'Corporal', minXp: 1000 },
  { name: 'Sergeant', minXp: 2000 },
  { name: 'Lieutenant', minXp: 3600 },
  { name: 'Captain', minXp: 5800 },
  { name: 'Major', minXp: 8800 },
  { name: 'Commander', minXp: 12800 },
  { name: 'Umbra Elite', minXp: 18000 },
];

export const XP_PER_LEVEL = 1500;
