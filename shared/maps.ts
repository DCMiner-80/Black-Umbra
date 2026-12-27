import type {
  ForgeDesign,
  ForgeObject,
  ForgeObjectKind,
  GameMode,
  MapDef,
  PickupWeaponId,
  PowerupId,
  RoomSettings,
} from './types';
import { DEFAULT_ROOM_SETTINGS, MODES } from './weapons';
import { circleFree, clamp, randomId } from './collision';
import { BUILTIN_MAPS } from './builtinMaps';

export { BUILTIN_MAPS };
export const FORGE_MAP_ID = 'forge_custom';

export function getBuiltinMap(id: string): MapDef | undefined {
  return BUILTIN_MAPS.find((m) => m.id === id);
}

// ---------- Forge ----------

export const FORGE_GRID = 1;
export const FORGE_LIMIT = 30;
export const FORGE_MAX_OBJECTS = 90;

export const FORGE_OBJECT_DIMS: Record<Exclude<ForgeObjectKind, 'weaponPad'>, { w: number; h: number; d: number; label: string }> = {
  wall: { w: 6, h: 2.8, d: 1.2, label: 'Wall' },
  crate: { w: 2.4, h: 2.4, d: 2.4, label: 'Crate' },
  rock: { w: 5, h: 3.6, d: 4, label: 'Rock' },
  tower: { w: 4, h: 6, d: 4, label: 'Tower' },
};

export function forgeObjectSurface(design: ForgeDesign, x: number, z: number, ignoreId?: string): ForgeObjectKind | null {
  for (let i = design.objects.length - 1; i >= 0; i--) {
    const o = design.objects[i];
    if (o.id === ignoreId) continue;
    if (Math.abs(o.x - x) < 0.01 && Math.abs(o.z - z) < 0.01) return o.kind;
  }
  return null;
}

export function clampForgePosition(x: number, z: number): { x: number; z: number } {
  return { x: clamp(Math.round(x), -FORGE_LIMIT, FORGE_LIMIT), z: clamp(Math.round(z), -FORGE_LIMIT, FORGE_LIMIT) };
}

export function isForgeReserved(x: number, z: number): boolean {
  // Keep spawn rooms and the central objective clear.
  if (Math.hypot(x, z) < 2.5) return true;
  if (Math.hypot(x - 0, z + 31) < 6) return true;
  if (Math.hypot(x - 0, z - 31) < 6) return true;
  return false;
}

export function buildForgeMap(design: ForgeDesign): MapDef {
  const halfSize = 38;
  const map: MapDef = {
    id: FORGE_MAP_ID,
    name: design.name?.trim().slice(0, 32) || 'Forge Map',
    tagline: 'Community Forge creation',
    description: 'A custom map built in Forge.',
    theme: 'forge',
    halfSize,
    palette: {
      skyTop: '#090b18',
      skyHorizon: '#7346c7',
      fog: '#191a35',
      ground: '#252744',
      groundAlt: '#33365c',
      accent: '#ffc857',
      sun: '#ffe4b0',
    },
    colliders: [],
    ramps: [],
    spawns: {
      alpha: [
        [0, 0, -33], [-4.5, 0, -32.5], [4.5, 0, -32.5], [-3, 0, -29], [3, 0, -29], [0, 0, -28.5],
      ],
      bravo: [
        [0, 0, 33], [-4.5, 0, 32.5], [4.5, 0, 32.5], [-3, 0, 29], [3, 0, 29], [0, 0, 28.5],
      ],
    },
    weaponPads: [],
    vehicles: [
      { id: 'v-a', x: -15, z: 0, yaw: Math.PI / 2 },
      { id: 'v-b', x: 15, z: 0, yaw: -Math.PI / 2 },
    ],
    hillPoints: [
      [0, 0, 0],
      [-20, 0, 0],
      [20, 0, 0],
    ],
    bases: { alpha: { x: 0, z: -33 }, bravo: { x: 0, z: 33 } },
    ballSpawn: [0, 0, 0],
    nav: [
      [0, -31], [0, -22], [0, -12], [0, -5], [0, 0], [0, 5], [0, 12], [0, 22], [0, 31],
      [-12, 0], [12, 0], [-22, 0], [22, 0], [-12, -12], [12, 12], [12, -12], [-12, 12],
      [-22, -22], [22, 22], [-22, 22], [22, -22], [-28, 0], [28, 0],
      [-10, -28], [10, 28], [10, -28], [-10, 28],
    ],
  };

  if (!design || !Array.isArray(design.objects)) return map;
  const allowedItems = new Set([
    'pulse', 'sidearm', 'smg', 'dmr', 'lmg', 'gl',
    'shotgun', 'sniper', 'rocket', 'voidblade', 'overshield', 'grenades', 'bubble',
  ]);
  const source = design.objects.slice(0, FORGE_MAX_OBJECTS);
  let padIndex = 0;

  for (const obj of source) {
    if (!obj || typeof obj.x !== 'number' || typeof obj.z !== 'number') continue;
    const x = clamp(Math.round(obj.x), -FORGE_LIMIT, FORGE_LIMIT);
    const z = clamp(Math.round(obj.z), -FORGE_LIMIT, FORGE_LIMIT);
    if (isForgeReserved(x, z)) continue;
    if (obj.kind === 'weaponPad') {
      const item = (allowedItems.has(obj.item ?? '') ? obj.item : 'pulse') as PickupWeaponId | PowerupId | 'bubble';
      map.weaponPads.push({ id: `forge-pad-${padIndex++}`, item, x, z });
      continue;
    }
    const dims = FORGE_OBJECT_DIMS[obj.kind as Exclude<ForgeObjectKind, 'weaponPad'>];
    if (!dims) continue;
    const rot = ((obj.rot ?? 0) % 4 + 4) % 4;
    const w = rot % 2 === 1 ? dims.d : dims.w;
    const d = rot % 2 === 1 ? dims.w : dims.d;
    // Do not let a new object bury any spawn point.
    const allSpawns = [...map.spawns.alpha, ...map.spawns.bravo];
    let blocksSpawn = false;
    for (const s of allSpawns) {
      if (Math.abs(s[0] - x) < w / 2 + 0.8 && Math.abs(s[2] - z) < d / 2 + 0.8) {
        blocksSpawn = true;
        break;
      }
    }
    if (blocksSpawn) continue;
    map.colliders.push({
      id: `forge-${map.colliders.length}`,
      pos: [x, dims.h / 2, z],
      size: [w, dims.h, d],
      style: obj.kind === 'wall' ? 'wall' : obj.kind === 'crate' ? 'crate' : obj.kind === 'rock' ? 'rock' : 'tower',
    });
  }
  return map;
}

export function createDefaultForgeDesign(name = 'My Forge Map'): ForgeDesign {
  const objects: ForgeObject[] = [
    { id: 'f-1', kind: 'wall', x: -8, z: -8, rot: 0 },
    { id: 'f-2', kind: 'wall', x: 8, z: 8, rot: 0 },
    { id: 'f-3', kind: 'wall', x: -8, z: 8, rot: 1 },
    { id: 'f-4', kind: 'wall', x: 8, z: -8, rot: 1 },
    { id: 'f-5', kind: 'crate', x: -14, z: 0, rot: 0 },
    { id: 'f-6', kind: 'crate', x: 14, z: 0, rot: 0 },
    { id: 'f-7', kind: 'rock', x: 0, z: -18, rot: 0 },
    { id: 'f-8', kind: 'rock', x: 0, z: 18, rot: 0 },
    { id: 'f-9', kind: 'tower', x: -22, z: -22, rot: 0 },
    { id: 'f-10', kind: 'tower', x: 22, z: 22, rot: 0 },
    { id: 'f-11', kind: 'crate', x: -20, z: 14, rot: 0 },
    { id: 'f-12', kind: 'crate', x: 20, z: -14, rot: 0 },
    { id: 'f-13', kind: 'weaponPad', x: -16, z: -14, rot: 0, item: 'sniper' },
    { id: 'f-14', kind: 'weaponPad', x: 16, z: 14, rot: 0, item: 'rocket' },
    { id: 'f-15', kind: 'weaponPad', x: -10, z: 20, rot: 0, item: 'shotgun' },
    { id: 'f-16', kind: 'weaponPad', x: 10, z: -20, rot: 0, item: 'voidblade' },
    { id: 'f-17', kind: 'weaponPad', x: -26, z: 0, rot: 0, item: 'overshield' },
    { id: 'f-18', kind: 'weaponPad', x: 26, z: 0, rot: 0, item: 'bubble' },
  ];
  return { version: 1, name, objects };
}

export function createEmptyForgeDesign(name = 'My Forge Map'): ForgeDesign {
  return { version: 1, name, objects: [] };
}

export function newForgeObject(kind: ForgeObjectKind, x: number, z: number, rot: 0 | 1 | 2 | 3 = 0, item?: ForgeObject['item']): ForgeObject {
  return { id: randomId('fo-'), kind, x, z, rot, ...(item ? { item } : {}) };
}

/** Validates and clamps a Forge design received from a client. */
export function sanitizeForgeDesign(input: unknown): ForgeDesign | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<ForgeDesign>;
  if (!Array.isArray(raw.objects)) return null;
  const kinds = new Set(['wall', 'crate', 'rock', 'tower', 'weaponPad']);
  const objects: ForgeObject[] = [];
  for (const o of raw.objects.slice(0, FORGE_MAX_OBJECTS)) {
    if (!o || typeof o !== 'object') continue;
    const obj = o as Partial<ForgeObject>;
    if (!obj.kind || !kinds.has(obj.kind)) continue;
    const x = Number(obj.x);
    const z = Number(obj.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const rot = (Number.isFinite(Number(obj.rot)) ? Math.abs(Math.floor(Number(obj.rot))) % 4 : 0) as 0 | 1 | 2 | 3;
    const out: ForgeObject = {
      id: typeof obj.id === 'string' ? obj.id.slice(0, 40) : randomId('fo-'),
      kind: obj.kind,
      x: clamp(Math.round(x), -FORGE_LIMIT, FORGE_LIMIT),
      z: clamp(Math.round(z), -FORGE_LIMIT, FORGE_LIMIT),
      rot,
    };
    if (obj.kind === 'weaponPad') {
      const allowed = [
        'pulse', 'sidearm', 'smg', 'dmr', 'lmg', 'gl',
        'shotgun', 'sniper', 'rocket', 'voidblade', 'overshield', 'grenades', 'bubble',
      ];
      out.item = (allowed.includes(String(obj.item)) ? obj.item : 'pulse') as ForgeObject['item'];
    }
    objects.push(out);
  }
  return {
    version: 1,
    name: String(raw.name ?? 'Forge Map').trim().slice(0, 32) || 'Forge Map',
    objects,
  };
}

// ---------- Map + settings helpers ----------

export function resolveMap(mapId: string, customMap?: ForgeDesign | null): MapDef {
  if (mapId === FORGE_MAP_ID) {
    const clean = sanitizeForgeDesign(customMap);
    return buildForgeMap(clean ?? { version: 1, name: 'Forge Map', objects: [] });
  }
  return getBuiltinMap(mapId) ?? BUILTIN_MAPS[0];
}

export function mapNameFor(mapId: string, customMap?: ForgeDesign | null): string {
  if (mapId === FORGE_MAP_ID) return sanitizeForgeDesign(customMap)?.name || 'Forge Map';
  return getBuiltinMap(mapId)?.name ?? BUILTIN_MAPS[0].name;
}

export function defaultSettingsForMode(mode: GameMode): RoomSettings {
  const m = MODES[mode];
  return {
    ...DEFAULT_ROOM_SETTINGS,
    mode,
    killGoal: m.defaultGoal,
    timeLimit: m.defaultTime,
    mapId: 'umbra_basin',
    customMap: null,
    isPrivate: false,
    botCount: mode === 'infection' ? 7 : 6,
    maxPlayers: 10,
  };
}

export function sanitizeRoomSettings(input: Partial<RoomSettings> | undefined, base?: RoomSettings): RoomSettings {
  const start = base ?? DEFAULT_ROOM_SETTINGS;
  const mode: GameMode = input?.mode && input.mode in MODES ? input.mode : start.mode;
  const modeDef = MODES[mode];
  const modeChanged = mode !== start.mode;
  const mapIdRaw = input?.mapId ?? start.mapId;
  const mapId = mapIdRaw === FORGE_MAP_ID || BUILTIN_MAPS.some((m) => m.id === mapIdRaw) ? mapIdRaw : 'umbra_basin';
  const customMap = mapId === FORGE_MAP_ID ? sanitizeForgeDesign(input?.customMap !== undefined ? input.customMap : start.customMap) : null;
  const defaultTime = modeChanged ? modeDef.defaultTime : start.timeLimit;
  const defaultGoal = modeChanged ? modeDef.defaultGoal : start.killGoal;
  return {
    mode,
    mapId,
    killGoal: mode === 'ctf'
      ? clamp(Math.round(Number(input?.killGoal ?? defaultGoal) || 3), 1, 5)
      : mode === 'slayer'
        ? clamp(Math.round(Number(input?.killGoal ?? defaultGoal) || 25), 10, 100)
        : mode === 'infection'
          ? 0
          : clamp(Math.round(Number(input?.killGoal ?? defaultGoal) || 60), 30, 120),
    timeLimit: clamp(Math.round(Number(input?.timeLimit ?? defaultTime) || modeDef.defaultTime), mode === 'infection' ? 60 : 120, mode === 'infection' ? 300 : 900),
    botCount: clamp(Math.round(Number(input?.botCount ?? start.botCount) || 0), 0, 9),
    botDifficulty: input?.botDifficulty && input.botDifficulty in { recruit: 1, normal: 1, heroic: 1, legendary: 1 } ? input.botDifficulty : start.botDifficulty,
    isPrivate: Boolean(input?.isPrivate ?? start.isPrivate),
    customMap,
    maxPlayers: clamp(Math.round(Number(input?.maxPlayers ?? start.maxPlayers) || 10), 2, 12),
  };
}

export function isMapUsableForMode(map: MapDef, mode: GameMode): boolean {
  void map;
  void mode;
  return true;
}

export { circleFree };
