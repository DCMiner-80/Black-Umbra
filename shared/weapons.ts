import type {
  BotDifficulty,
  EquipmentId,
  GameMode,
  GrenadeId,
  PickupWeaponId,
  PlaylistId,
  RoomSettings,
  WeaponDef,
  WeaponId,
} from './types';

export const PLAYER_RADIUS = 0.42;
export const PLAYER_HEIGHT = 1.8;
export const PLAYER_EYE = 1.62;
export const CROUCH_EYE = 1.05;
export const MAX_SHIELD = 70;
export const MAX_HEALTH = 70;
export const OVERSHIELD_EXTRA = 70;
export const OVERSHIELD_DURATION = 25_000;
export const MOVE_SPEED = 7.0;
export const CROUCH_SPEED = 4.2;
export const GRAVITY = 23;
export const JUMP_SPEED = 8.2;
export const RESPAWN_TIME = 5_000;
export const SPAWN_PROTECTION_MS = 2_200;
export const COUNTDOWN_MS = 4_000;
export const TICK_RATE = 30;
export const SNAPSHOT_RATE = 20;
export const MAX_GRENADES_PER_TYPE = 2;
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
    name: 'VX-9 Pulse Rifle',
    shortName: 'PULSE',
    role: 'Burst rifle',
    description: 'Three-round burst rifle. Accurate at mid range. Land a headshot after the shield breaks.',
    damage: 12,
    headshotMultiplier: 2.25,
    pellets: 1,
    fireRate: 2.7,
    burst: 3,
    magazine: 36,
    reloadTime: 1.9,
    range: 85,
    spreadHip: 0.012,
    spreadZoom: 0.003,
    zoomFov: 52,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#7df9ff',
    tracer: '#9ffcff',
    auto: true,
    pickupAmmo: 36,
    hudMode: 'burst',
  },
  sidearm: {
    id: 'sidearm',
    name: 'K-7 Sidearm',
    shortName: 'SIDEARM',
    role: 'Pistol',
    description: 'Reliable semi-automatic sidearm with a smart-link scope.',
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
    zoomFov: 58,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#ffd166',
    tracer: '#ffe7a3',
    auto: false,
    pickupAmmo: 12,
    hudMode: 'auto',
  },
  shotgun: {
    id: 'shotgun',
    name: 'M90 Breacher',
    shortName: 'BREACHER',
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
    zoomFov: 70,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#ff9f6e',
    tracer: '#ffc49e',
    auto: false,
    pickupAmmo: 6,
    hudMode: 'shotgun',
  },
  sniper: {
    id: 'sniper',
    name: 'SR-4 Longshot',
    shortName: 'LONGSHOT',
    role: 'Sniper rifle',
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
    zoomFov: 22,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 2.7,
    color: '#b388ff',
    tracer: '#e2d4ff',
    auto: false,
    pickupAmmo: 4,
    hudMode: 'sniper',
  },
  rocket: {
    id: 'rocket',
    name: 'HAVOC Launcher',
    shortName: 'HAVOC',
    role: 'Rocket launcher',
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
    zoomFov: 55,
    projectileSpeed: 36,
    explosionRadius: 5.6,
    meleeRange: 2.7,
    color: '#ff5d5d',
    tracer: '#ffb199',
    auto: false,
    pickupAmmo: 2,
    hudMode: 'rocket',
  },
  voidblade: {
    id: 'voidblade',
    name: 'Void Blade',
    shortName: 'VOID BLADE',
    role: 'Energy sword',
    description: 'Close-range energy blade. Lunges at nearby targets and kills in one strike.',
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
    zoomFov: 92,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 4.2,
    color: '#c77dff',
    tracer: '#e6b8ff',
    auto: false,
    pickupAmmo: 100,
    hudMode: 'blade',
  },
  turret: {
    id: 'turret',
    name: 'Raider Twin Cannon',
    shortName: 'RAIDER',
    role: 'Vehicle cannon',
    description: 'Rapid-fire twin cannon mounted on the Raider all-terrain vehicle.',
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
    zoomFov: 60,
    projectileSpeed: 0,
    explosionRadius: 0,
    meleeRange: 0,
    color: '#7df9ff',
    tracer: '#b6fbff',
    auto: true,
    pickupAmmo: 0,
    hudMode: 'turret',
  },
};

export const PICKUP_WEAPONS: PickupWeaponId[] = ['pulse', 'sidearm', 'shotgun', 'sniper', 'rocket', 'voidblade'];
export const LOADOUT_WEAPONS: PickupWeaponId[] = ['pulse', 'sidearm', 'shotgun', 'sniper', 'voidblade'];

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
