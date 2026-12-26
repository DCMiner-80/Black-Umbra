import type {
  ForgeDesign,
  ForgeObject,
  ForgeObjectKind,
  GameMode,
  MapCollider,
  MapDef,
  PickupWeaponId,
  PowerupId,
  RoomSettings,
  Vec3,
} from './types';
import { DEFAULT_ROOM_SETTINGS, MODES } from './weapons';
import { circleFree, clamp, randomId } from './collision';

const box = (
  id: string,
  x: number,
  z: number,
  w: number,
  h: number,
  d: number,
  style: MapCollider['style'] = 'wall',
): MapCollider => ({ id, pos: [x, h / 2, z], size: [w, h, d], style });

/** Adds a 180-degree rotated copy of each half-map feature around the origin. */
function symmetricColliders(items: [string, number, number, number, number, number, MapCollider['style']?][]): MapCollider[] {
  const out: MapCollider[] = [];
  for (const [id, x, z, w, h, d, style] of items) {
    out.push(box(id, x, z, w, h, d, style));
    if (Math.abs(x) > 0.001 || Math.abs(z) > 0.001) {
      out.push(box(id + '-m', -x, -z, w, h, d, style));
    }
  }
  return out;
}

function symmetricPads(items: [string, number, number][]): { id: string; item: any; x: number; z: number }[] {
  const out: { id: string; item: any; x: number; z: number }[] = [];
  items.forEach(([item, x, z], i) => {
    out.push({ id: `pad-${i}a`, item, x, z });
    if (Math.abs(x) > 0.001 || Math.abs(z) > 0.001) {
      out.push({ id: `pad-${i}b`, item, x: -x, z: -z });
    }
  });
  return out;
}

const STANDARD_SPAWNS: { alpha: Vec3[]; bravo: Vec3[] } = {
  alpha: [
    [0, 0, -35],
    [-4.5, 0, -34.5],
    [4.5, 0, -34.5],
    [-3, 0, -31],
    [3, 0, -31],
    [0, 0, -30],
  ],
  bravo: [
    [0, 0, 35],
    [-4.5, 0, 34.5],
    [4.5, 0, 34.5],
    [-3, 0, 31],
    [3, 0, 31],
    [0, 0, 30],
  ],
};

const UMBRA_BASIN: MapDef = {
  id: 'umbra_basin',
  name: 'Umbra Basin',
  tagline: 'Twilight canyon · Symmetric arena',
  description: 'A weathered canyon arena built around an ancient ring. Open lanes for vehicles and tight cover for infantry.',
  theme: 'canyon',
  halfSize: 44,
  palette: {
    skyTop: '#06141d',
    skyHorizon: '#dd7b4c',
    fog: '#2a3b40',
    ground: '#3a4a38',
    groundAlt: '#5a6a4e',
    accent: '#68e8ff',
    sun: '#ffd3a1',
  },
  colliders: [
    // Central ring with four diagonal entrances.
    box('ring-n', 0, -9.5, 11, 4.2, 3, 'tower'),
    box('ring-s', 0, 9.5, 11, 4.2, 3, 'tower'),
    box('ring-w', -9.5, 0, 3, 4.2, 11, 'tower'),
    box('ring-e', 9.5, 0, 3, 4.2, 11, 'tower'),
    ...symmetricColliders([
      ['rock-a', -21, -17, 7, 4.5, 8, 'rock'],
      ['rock-b', -22, 10, 6, 4, 6, 'rock'],
      ['rock-c', -33, 3, 6, 5.2, 6, 'rock'],
      ['rock-d', -26, -31, 7, 4.5, 6, 'rock'],
      ['ridge', -28, 19, 7, 3.2, 2.2, 'rock'],
      ['side-rock', -37, -15, 4, 4.8, 8, 'rock'],
      ['base-cover', -9, 27, 5, 3.2, 2.4, 'cover'],
      ['base-cover-2', -9, -27, 5, 3.2, 2.4, 'cover'],
    ]),
    box('ring-cover', 0, -11.5, 5, 2.6, 1.4, 'cover'),
    box('ring-cover-2', 0, 11.5, 5, 2.6, 1.4, 'cover'),
  ],
  spawns: STANDARD_SPAWNS,
  weaponPads: symmetricPads([
    ['sniper', -28, -12],
    ['rocket', 0, -15],
    ['shotgun', -16, 6],
    ['voidblade', -4, 20],
    ['overshield', -17, -36],
    ['bubble', -12, -8],
  ]),
  vehicles: [
    { id: 'v-a', x: -16, z: -5, yaw: Math.PI / 2 },
    { id: 'v-b', x: 16, z: 5, yaw: -Math.PI / 2 },
  ],
  hillPoints: [
    [0, 0, 0],
    [-16, 0, 0],
    [16, 0, 0],
  ],
  bases: { alpha: { x: 0, z: -36 }, bravo: { x: 0, z: 36 } },
  ballSpawn: [0, 0, 0],
  nav: [
    [0, -33], [-14, -30], [14, -30], [-15, -22], [15, -22], [-33, -21], [33, -18],
    [33, 18], [-33, 23], [0, -15], [-16, 0], [16, 0], [-16, 8], [16, -8],
    [0, 15], [-16, -8], [16, 8], [-29, 8], [29, -8], [32, 33], [-32, -33],
    [-4, 22], [4, -22], [0, 24], [0, -24], [-17, 36], [17, -36],
  ],
};

const CITADEL_NINE: MapDef = {
  id: 'citadel_nine',
  name: 'Citadel Nine',
  tagline: 'Neon transit hub · Close quarters',
  description: 'A dense city grid of plazas, alleys and rooftops. Control the lanes around the central courtyard.',
  theme: 'citadel',
  halfSize: 40,
  palette: {
    skyTop: '#070916',
    skyHorizon: '#3f3a8f',
    fog: '#12142b',
    ground: '#1a1e35',
    groundAlt: '#272c4c',
    accent: '#8b7dff',
    sun: '#9fd8ff',
  },
  colliders: [
    box('b-nw', -11, -11, 9, 8, 9, 'building'),
    box('b-ne', 11, -11, 9, 8, 9, 'building'),
    box('b-sw', -11, 11, 9, 8, 9, 'building'),
    box('b-se', 11, 11, 9, 8, 9, 'building'),
    ...symmetricColliders([
      ['block-a', -7, -25, 9, 4, 4, 'building'],
      ['block-b', 24, -8, 4, 5, 9, 'building'],
      ['tower-c', -27, -21, 7, 7, 7, 'tower'],
      ['container-d', 26, -18, 4, 3.2, 6, 'crate'],
      ['base-cover', -8, 27, 4, 3, 2.4, 'cover'],
      ['base-cover-2', -8, -27, 4, 3, 2.4, 'cover'],
      ['plaza-cover', -25, 1, 3, 3, 5, 'cover'],
    ]),
    box('spine-n', 0, -10, 2.2, 3, 5, 'cover'),
    box('spine-s', 0, 10, 2.2, 3, 5, 'cover'),
  ],
  spawns: {
    alpha: [
      [0, 0, -34], [-4.5, 0, -33.5], [4.5, 0, -33.5], [-2.5, 0, -30.5], [2.5, 0, -30.5], [0, 0, -29],
    ],
    bravo: [
      [0, 0, 34], [-4.5, 0, 33.5], [4.5, 0, 33.5], [-2.5, 0, 30.5], [2.5, 0, 30.5], [0, 0, 29],
    ],
  },
  weaponPads: symmetricPads([
    ['sniper', -20, -20],
    ['rocket', 0, -17],
    ['shotgun', -22, 16],
    ['voidblade', -4, 20],
    ['overshield', -18, -35],
    ['bubble', -20, 22],
  ]),
  vehicles: [
    { id: 'v-a', x: -31, z: 0, yaw: Math.PI / 2 },
    { id: 'v-b', x: 31, z: 0, yaw: -Math.PI / 2 },
  ],
  hillPoints: [
    [0, 0, 0],
    [-19, 0, 0],
    [19, 0, 0],
  ],
  bases: { alpha: { x: 0, z: -36 }, bravo: { x: 0, z: 36 } },
  ballSpawn: [0, 0, 0],
  nav: [
    [0, -33], [0, -22], [0, -14], [0, 0], [-19, 0], [19, 0],
    [-20, -20], [20, 20], [-20, 20], [20, -20], [-33, 2], [33, -2],
    [-18, -34], [18, 34], [-9, -17], [9, 17], [9, -17], [-9, 17],
    [-32, 30], [32, -30], [-33, -30], [33, 30], [0, 20], [0, -20],
    [-14, 28], [14, -28], [-14, -28], [14, 28], [-23, 22], [23, -22],
  ],
};

const FROSTLINE: MapDef = {
  id: 'frostline',
  name: 'Frostline',
  tagline: 'Arctic outpost · Long sightlines',
  description: 'An isolated research outpost on a frozen plateau. Shipping containers create fast flanks around the ice core.',
  theme: 'frost',
  halfSize: 42,
  palette: {
    skyTop: '#0b1c2e',
    skyHorizon: '#9dc8e8',
    fog: '#a8c6db',
    ground: '#c9dbe8',
    groundAlt: '#eef6fb',
    accent: '#53e0ff',
    sun: '#fff4d6',
  },
  colliders: [
    box('core-n', 0, -10, 12, 4.6, 3, 'ice'),
    box('core-s', 0, 10, 12, 4.6, 3, 'ice'),
    box('core-w', -10, 0, 3, 4.6, 12, 'ice'),
    box('core-e', 10, 0, 3, 4.6, 12, 'ice'),
    ...symmetricColliders([
      ['container-a', -22, -18, 8, 3.2, 4, 'crate'],
      ['container-b', -20, 14, 4, 3, 9, 'crate'],
      ['container-c', 19, -23, 7, 3.2, 4, 'crate'],
      ['container-d', 31, 4, 3.2, 4, 12, 'crate'],
      ['container-e', -30, 26, 6, 3.2, 5, 'crate'],
      ['shelf-a', -33, 12, 5, 5, 5, 'ice'],
      ['base-cover', -8, 27, 4, 3, 2.4, 'cover'],
      ['base-cover-2', -8, -27, 4, 3, 2.4, 'cover'],
    ]),
  ],
  spawns: {
    alpha: [
      [0, 0, -35], [-4.5, 0, -34.5], [4.5, 0, -34.5], [-3, 0, -31], [3, 0, -31], [-9.5, 0, -32.5],
    ],
    bravo: [
      [0, 0, 35], [-4.5, 0, 34.5], [4.5, 0, 34.5], [-3, 0, 31], [3, 0, 31], [9.5, 0, 32.5],
    ],
  },
  weaponPads: symmetricPads([
    ['sniper', -34, -24],
    ['rocket', 0, -17],
    ['shotgun', -15, 8],
    ['voidblade', -4, 22],
    ['overshield', -17, -37],
    ['bubble', -21, 2],
  ]),
  vehicles: [
    { id: 'v-a', x: -27, z: 2, yaw: Math.PI / 2 },
    { id: 'v-b', x: 27, z: -2, yaw: -Math.PI / 2 },
  ],
  hillPoints: [
    [0, 0, 0],
    [-17, 0, 0],
    [17, 0, 0],
  ],
  bases: { alpha: { x: 0, z: -36 }, bravo: { x: 0, z: 36 } },
  ballSpawn: [0, 0, 0],
  nav: [
    [0, -34], [0, -24], [0, -16], [0, -6], [0, 0], [0, 6], [0, 16], [0, 24], [0, 34],
    [-17, 0], [17, 0], [-17, -10], [17, 10], [17, -10], [-17, 10],
    [22, 22], [-22, -22], [-30, -14], [30, 14], [-27, 16], [27, -16],
    [-9, -31], [9, 31], [30, -31], [-30, 31], [-14, -34], [14, 34],
    [-10, 22], [10, -22], [-26, -7], [26, 7], [34, -18], [-34, 18],
  ],
};

export const BUILTIN_MAPS: MapDef[] = [UMBRA_BASIN, CITADEL_NINE, FROSTLINE];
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
  const allowedItems = new Set(['pulse', 'sidearm', 'shotgun', 'sniper', 'rocket', 'voidblade', 'overshield', 'grenades', 'bubble']);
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
      const allowed = ['pulse', 'sidearm', 'shotgun', 'sniper', 'rocket', 'voidblade', 'overshield', 'grenades', 'bubble'];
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
  return getBuiltinMap(mapId) ?? UMBRA_BASIN;
}

export function mapNameFor(mapId: string, customMap?: ForgeDesign | null): string {
  if (mapId === FORGE_MAP_ID) return sanitizeForgeDesign(customMap)?.name || 'Forge Map';
  return getBuiltinMap(mapId)?.name ?? 'Umbra Basin';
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
