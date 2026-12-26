import type {
  MapCollider,
  MapDef,
  MapRampDef,
  Vec3,
} from './types';

type ColliderStyle = MapCollider['style'];
type RampStyle = MapRampDef['style'];
type RampDir = MapRampDef['dir'];

/** Grounded box: `h` is the full height, base sits on y = 0. */
const box = (
  id: string,
  x: number,
  z: number,
  w: number,
  h: number,
  d: number,
  style: ColliderStyle = 'wall',
): MapCollider => ({ id, pos: [x, h / 2, z], size: [w, h, d], style });

/** Elevated box whose walkable top sits at `topY`. */
const elevatedBox = (
  id: string,
  x: number,
  z: number,
  w: number,
  d: number,
  topY: number,
  thickness = 0.5,
  style: ColliderStyle = 'platform',
): MapCollider => ({ id, pos: [x, topY - thickness / 2, z], size: [w, thickness, d], style });

const ramp = (
  id: string,
  x: number,
  z: number,
  width: number,
  length: number,
  rise: number,
  dir: RampDir,
  style: RampStyle = 'concrete',
  baseY = 0,
): MapRampDef => ({ id, x, z, width, length, rise, dir, style, baseY });

const flipDir = (dir: RampDir): RampDir =>
  dir === '+x' ? '-x' : dir === '-x' ? '+x' : dir === '+z' ? '-z' : '+z';

/** Adds a 180-degree rotated copy of each half-map feature around the origin. */
function symmetricColliders(
  items: [string, number, number, number, number, number, ColliderStyle?][],
): MapCollider[] {
  const out: MapCollider[] = [];
  for (const [id, x, z, w, h, d, style] of items) {
    out.push(box(id, x, z, w, h, d, style));
    if (Math.abs(x) > 0.001 || Math.abs(z) > 0.001) {
      out.push(box(`${id}-m`, -x, -z, w, h, d, style));
    }
  }
  return out;
}

/** Elevated slab/cover pairs rotated 180 degrees around the origin. */
function symmetricElevated(
  items: [string, number, number, number, number, number, number?, ColliderStyle?][],
): MapCollider[] {
  const out: MapCollider[] = [];
  for (const [id, x, z, w, d, topY, thickness, style] of items) {
    out.push(elevatedBox(id, x, z, w, d, topY, thickness, style));
    if (Math.abs(x) > 0.001 || Math.abs(z) > 0.001) {
      out.push(elevatedBox(`${id}-m`, -x, -z, w, d, topY, thickness, style));
    }
  }
  return out;
}

/** Walkable ramp pairs rotated 180 degrees around the origin. */
function symmetricRamps(
  items: [string, number, number, number, number, number, RampDir, RampStyle?][],
): MapRampDef[] {
  const out: MapRampDef[] = [];
  for (const [id, x, z, width, length, rise, dir, style] of items) {
    out.push(ramp(id, x, z, width, length, rise, dir, style));
    if (Math.abs(x) > 0.001 || Math.abs(z) > 0.001) {
      out.push(ramp(`${id}-m`, -x, -z, width, length, rise, flipDir(dir), style));
    }
  }
  return out;
}

type PadItem = MapDef['weaponPads'][number]['item'];

function symmetricPads(
  items: [PadItem, number, number][],
): { id: string; item: PadItem; x: number; z: number }[] {
  const out: { id: string; item: PadItem; x: number; z: number }[] = [];
  items.forEach(([item, x, z], i) => {
    out.push({ id: `pad-${i}a`, item, x, z });
    if (Math.abs(x) > 0.001 || Math.abs(z) > 0.001) {
      out.push({ id: `pad-${i}b`, item, x: -x, z: -z });
    }
  });
  return out;
}

/** Alpha spawns near `z` and 180-degree mirrored bravo spawns. */
function symmetricSpawns(
  z: number,
  offsets: [number, number][],
): { alpha: Vec3[]; bravo: Vec3[] } {
  const alpha: Vec3[] = offsets.map(([dx, dz]) => [dx, 0, z + dz]);
  const bravo: Vec3[] = alpha.map(([x, _y, az]) => [-x, 0, -az]);
  return { alpha, bravo };
}

// ===========================================================================
// UMBRA BASIN — canyon arena, 86 m half-size (172 m across)
// ===========================================================================
const UMBRA_COLLIDERS: MapCollider[] = [
  // Central ring: four corner towers leave wide cross lanes through the plaza.
  box('ring-nw', -12, -12, 6, 5.2, 6, 'tower'),
  box('ring-ne', 12, -12, 6, 5.2, 6, 'tower'),
  box('ring-sw', -12, 12, 6, 5.2, 6, 'tower'),
  box('ring-se', 12, 12, 6, 5.2, 6, 'tower'),

  // Twin tunnel massifs cut through the east and west flanks.
  // Roof slabs are overhead (3.4 m clearance) and double as walkable decks.
  elevatedBox('tunnel-roof-w', -42, 0, 15, 34, 4.6, 1.2, 'tunnel'),
  elevatedBox('tunnel-roof-e', 42, 0, 15, 34, 4.6, 1.2, 'tunnel'),
  ...symmetricColliders([
    ['tunnel-wall-out', -48, 0, 3, 4.0, 34, 'tunnel'],
    ['tunnel-wall-in', -36, 0, 3, 4.0, 34, 'tunnel'],
  ]),
  ...symmetricElevated([
    ['tunnel-roof-crate', -42, 7, 3, 2, 6.0, 1.4, 'crate'],
  ]),

  // Raised outpost decks on the alpha-left / bravo-right diagonal.
  ...symmetricElevated([
    ['deck-outpost', -26, -44, 14, 10, 4.2, 0.6, 'platform'],
    ['deck-outpost-cover', -23, -47, 3, 2, 5.7, 1.5, 'crate'],
  ]),
  ...symmetricColliders([
    ['deck-pillar-a', -31.5, -47.5, 1.2, 3.6, 1.2, 'metal'],
    ['deck-pillar-b', -20.5, -47.5, 1.2, 3.6, 1.2, 'metal'],
    ['deck-pillar-c', -31.5, -40.5, 1.2, 3.6, 1.2, 'metal'],
    ['deck-pillar-d', -20.5, -40.5, 1.2, 3.6, 1.2, 'metal'],
  ]),

  // Natural cover, low mantlable covers and base walls.
  ...symmetricColliders([
    ['rock-a', -60, -40, 8, 4.5, 8, 'rock'],
    ['rock-b', -64, 8, 6, 4.2, 6, 'rock'],
    ['rock-c', -58, 54, 7, 4.5, 7, 'rock'],
    ['rock-d', -20, 56, 8, 4.8, 7, 'rock'],
    ['rock-e', -16, 40, 6, 4.0, 5, 'rock'],
    ['mid-rock', 34, -30, 7, 4.0, 7, 'rock'],
    ['crate-a', -56, -8, 4, 2.4, 4, 'crate'],
    ['base-cover', -11, -60, 6, 2.6, 2.4, 'cover'],
    ['ring-cover-n', 0, -17, 6, 2.6, 1.6, 'cover'],
    ['ring-cover-w', -17, 0, 1.6, 2.6, 6, 'cover'],
  ]),
];

const UMBRA_RAMPS: MapRampDef[] = symmetricRamps([
  // Tunnel-roof ramps approach from the outer flanks (keeps tunnel mouths clear for vehicles).
  ['ramp-tunnel', -55.5, 0, 4, 12, 4.6, '+x', 'stone'],
  ['ramp-deck', -38.25, -44, 4, 10.5, 4.2, '+x', 'stone'],
]);

const UMBRA_BASIN: MapDef = {
  id: 'umbra_basin',
  name: 'Umbra Basin',
  tagline: 'Twilight canyon · Twin tunnels · Three levels',
  description: 'A vast canyon arena built around an ancient ring. Twin vehicle tunnels cut the flanks and climb to roof decks above the outpost platforms.',
  theme: 'canyon',
  halfSize: 86,
  palette: {
    skyTop: '#06141d',
    skyHorizon: '#dd7b4c',
    fog: '#2a3b40',
    ground: '#3a4a38',
    groundAlt: '#5a6a4e',
    accent: '#68e8ff',
    sun: '#ffd3a1',
  },
  colliders: UMBRA_COLLIDERS,
  ramps: UMBRA_RAMPS,
  spawns: symmetricSpawns(-64, [
    [0, -3], [-5, -2.5], [5, -2.5], [-3.5, 0], [3.5, 0], [0, 2], [-8, 0], [8, 0],
  ]),
  weaponPads: symmetricPads([
    ['sniper', -64, -30],
    ['rocket', -28, -14],
    ['shotgun', -52, 14],
    ['voidblade', -16, 30],
    ['overshield', -62, -64],
    ['bubble', -20, -20],
    ['pulse', -28, 34],
  ]),
  vehicles: [
    { id: 'v-a', x: -66, z: -20, yaw: Math.PI },
    { id: 'v-b', x: 66, z: 20, yaw: 0 },
    { id: 'v-c', x: 28, z: -64, yaw: Math.PI },
    { id: 'v-d', x: -28, z: 64, yaw: 0 },
  ],
  hillPoints: [
    [0, 0, 0],
    [-28, 0, 0],
    [28, 0, 0],
    [0, 0, -35],
    [0, 0, 35],
  ],
  bases: { alpha: { x: 0, z: -72 }, bravo: { x: 0, z: 72 } },
  ballSpawn: [0, 0, 0],
  nav: [
    // South / north base lanes
    [0, -66], [0, -56], [-10, -50], [10, -50], [0, -46], [0, -38],
    [0, 38], [0, 46], [-10, 50], [10, 50], [0, 56], [0, 66],
    // Central cross lanes and plaza
    [-28, 0], [-22, 0], [-8, -4], [8, 4], [22, 0], [28, 0],
    [0, -26], [0, -10], [0, 10], [0, 26],
    // Ring corners
    [-24, -24], [24, 24], [-24, 24], [24, -24],
    // East / west tunnel corridors (under the roof slabs) and mouths
    [-42, -26], [-42, -12], [-42, 0], [-42, 12], [-42, 26],
    [42, 26], [42, 12], [42, 0], [42, -12], [42, -26],
    // Flanks and outpost platforms
    [-56, -24], [-56, 24], [-66, 32], [-46, 32], [-46, -32], [-66, -32],
    [56, 24], [56, -24], [66, -32], [46, -32], [46, 32], [66, 32],
    [-70, 0], [70, 0], [-36, -54], [36, 54], [-20, -66], [20, 66],
  ],
};

// ===========================================================================
// CITADEL NINE — neon transit hub, 80 m half-size (160 m across)
// ===========================================================================
const CITADEL_COLLIDERS: MapCollider[] = [
  // Central courtyard blocks (wide cross streets between them).
  box('b-nw', -14, -14, 9, 8, 9, 'building'),
  box('b-ne', 14, -14, 9, 8, 9, 'building'),
  box('b-sw', -14, 14, 9, 8, 9, 'building'),
  box('b-se', 14, 14, 9, 8, 9, 'building'),

  // Twin metro tunnels under transit roofs on the east and west flanks.
  elevatedBox('metro-roof-w', -42, 0, 15, 44, 4.8, 1.2, 'tunnel'),
  elevatedBox('metro-roof-e', 42, 0, 15, 44, 4.8, 1.2, 'tunnel'),
  ...symmetricColliders([
    ['metro-wall-out', -48, 0, 3, 4.2, 44, 'tunnel'],
    ['metro-wall-in', -36, 0, 3, 4.2, 44, 'tunnel'],
  ]),
  ...symmetricElevated([
    ['metro-roof-cover-a', -42, 10, 4, 2, 6.4, 1.6, 'cover'],
    ['metro-roof-cover-b', -42, -10, 4, 2, 6.4, 1.6, 'cover'],
  ]),

  // Raised plaza decks on the alpha-left / bravo-right diagonal.
  ...symmetricElevated([
    ['plaza-deck', -25, -47, 14, 10, 4.4, 0.6, 'platform'],
    ['plaza-deck-cover', -22, -50, 3, 2, 5.9, 1.5, 'cover'],
  ]),
  ...symmetricColliders([
    ['plaza-pillar-a', -30.5, -50.5, 1.2, 3.8, 1.2, 'metal'],
    ['plaza-pillar-b', -19.5, -50.5, 1.2, 3.8, 1.2, 'metal'],
    ['plaza-pillar-c', -30.5, -43.5, 1.2, 3.8, 1.2, 'metal'],
    ['plaza-pillar-d', -19.5, -43.5, 1.2, 3.8, 1.2, 'metal'],
  ]),

  // City blocks and street furniture.
  ...symmetricColliders([
    ['block-a', -22, -27, 10, 6.5, 8, 'building'],
    ['block-b', 26, -34, 8, 7, 12, 'building'],
    ['block-c', -57, -32, 12, 7, 12, 'building'],
    ['tower-c', -64, 44, 8, 9, 8, 'tower'],
    ['plaza-cover', -27, 14, 3, 3.0, 5, 'cover'],
    ['plaza-cover-2', -6, 30, 6, 3.0, 2.4, 'cover'],
    ['base-cover', -9, -54, 6, 3.0, 2.4, 'cover'],
    ['container-d', 52, -52, 5, 3.2, 8, 'crate'],
  ]),
];

const CITADEL_RAMPS: MapRampDef[] = symmetricRamps([
  // Metro roof access ramps from the outer flanks at mid-map.
  ['ramp-metro', -55.5, 0, 4, 12, 4.8, '+x', 'concrete'],
  // Plaza deck ramps from the outer side.
  ['ramp-plaza', -37.5, -47, 4, 11, 4.4, '+x', 'concrete'],
]);

const CITADEL_NINE: MapDef = {
  id: 'citadel_nine',
  name: 'Citadel Nine',
  tagline: 'Neon transit hub · Metro tunnels · Rooftop decks',
  description: 'A sprawling neon city sector of plazas, alleys and transit blocks. Twin metro tunnels carry vehicles under the avenues, with rooftop decks above.',
  theme: 'citadel',
  halfSize: 80,
  palette: {
    skyTop: '#070916',
    skyHorizon: '#3f3a8f',
    fog: '#12142b',
    ground: '#1a1e35',
    groundAlt: '#272c4c',
    accent: '#8b7dff',
    sun: '#9fd8ff',
  },
  colliders: CITADEL_COLLIDERS,
  ramps: CITADEL_RAMPS,
  spawns: symmetricSpawns(-61, [
    [0, -3], [-5, -2.5], [5, -2.5], [-3, 0], [3, 0], [0, 2.5], [-8, 0], [8, 0],
  ]),
  weaponPads: symmetricPads([
    ['sniper', -70, -42],
    ['rocket', -32, -14],
    ['shotgun', -56, 54],
    ['voidblade', -8, 46],
    ['overshield', -64, -62],
    ['bubble', -48, 34],
    ['pulse', -26, 54],
  ]),
  vehicles: [
    { id: 'v-a', x: -42, z: -36, yaw: Math.PI },
    { id: 'v-b', x: 42, z: 36, yaw: 0 },
    { id: 'v-c', x: -66, z: 14, yaw: Math.PI },
    { id: 'v-d', x: 66, z: -14, yaw: 0 },
  ],
  hillPoints: [
    [0, 0, 0],
    [-28, 0, 0],
    [28, 0, 0],
    [0, 0, -34],
    [0, 0, 34],
  ],
  bases: { alpha: { x: 0, z: -68 }, bravo: { x: 0, z: 68 } },
  ballSpawn: [0, 0, 0],
  nav: [
    // Main avenues
    [0, -62], [0, -52], [0, -44], [0, -36], [0, -26], [0, -12], [0, 0], [0, 12], [0, 26],
    [0, 36], [0, 44], [0, 52], [0, 62],
    [-32, 0], [-24, 0], [-8, 0], [8, 0], [24, 0], [32, 0],
    // Courtyard corners
    [-24, 24], [24, -24], [-30, -20], [30, 20],
    // Metro corridors (under roof slabs) and mouths
    [-42, -30], [-42, -14], [-42, 0], [-42, 14], [-42, 30],
    [42, 30], [42, 14], [42, 0], [42, -14], [42, -30],
    // Outer streets and stops
    [-58, -58], [-58, -14], [-58, 26], [-68, 30], [-68, 0], [-68, -16],
    [58, 58], [58, 14], [58, -26], [68, -30], [68, 0], [68, 16],
    [-46, -50], [46, 50], [-16, -54], [16, 54], [-46, 46], [46, -46],
  ],
};

// ===========================================================================
// FROSTLINE — arctic outpost, 82 m half-size (164 m across)
// ===========================================================================
const FROSTLINE_COLLIDERS: MapCollider[] = [
  // Central ice core: four monoliths around the open cross lanes.
  box('core-nw', -12, -12, 10, 6.5, 10, 'ice'),
  box('core-ne', 12, -12, 10, 6.5, 10, 'ice'),
  box('core-sw', -12, 12, 10, 6.5, 10, 'ice'),
  box('core-se', 12, 12, 10, 6.5, 10, 'ice'),

  // Twin east-west glacier tunnels (north and south of the core).
  elevatedBox('glacier-roof-s', 0, -36, 44, 15, 4.8, 1.2, 'tunnel'),
  elevatedBox('glacier-roof-n', 0, 36, 44, 15, 4.8, 1.2, 'tunnel'),
  box('glacier-wall-s-out', 0, -42, 44, 4.2, 3, 'tunnel'),
  box('glacier-wall-s-in', 0, -30, 44, 4.2, 3, 'tunnel'),
  box('glacier-wall-n-out', 0, 42, 44, 4.2, 3, 'tunnel'),
  box('glacier-wall-n-in', 0, 30, 44, 4.2, 3, 'tunnel'),
  ...symmetricElevated([
    ['glacier-roof-crate', 8, -36, 3, 2, 6.2, 1.4, 'crate'],
  ]),

  // Raised watch decks on the alpha-left / bravo-right diagonal.
  ...symmetricElevated([
    ['watch-deck', -48, -24, 12, 10, 4.2, 0.6, 'platform'],
    ['watch-deck-cover', -46, -26, 3, 2, 5.6, 1.4, 'cover'],
  ]),
  ...symmetricColliders([
    ['watch-pillar-a', -52.5, -27.5, 1.2, 3.6, 1.2, 'metal'],
    ['watch-pillar-b', -43.5, -27.5, 1.2, 3.6, 1.2, 'metal'],
    ['watch-pillar-c', -52.5, -20.5, 1.2, 3.6, 1.2, 'metal'],
    ['watch-pillar-d', -43.5, -20.5, 1.2, 3.6, 1.2, 'metal'],
  ]),

  // Ice shelves, containers and snow walls.
  ...symmetricColliders([
    ['ice-a', -54, -58, 10, 5.2, 8, 'ice'],
    ['ice-b', 36, -12, 8, 4.8, 10, 'ice'],
    ['ice-c', -66, 40, 7, 5.5, 7, 'ice'],
    ['ice-d', -28, 22, 7, 4.4, 6, 'ice'],
    ['ice-e', 14, -62, 6, 4.6, 5, 'ice'],
    ['shelf-a', -68, 8, 6, 6, 8, 'ice'],
    ['container-a', -34, -54, 9, 3.2, 4, 'crate'],
    ['container-b', -24, -58, 4, 3.2, 9, 'crate'],
    ['container-c', -66, -36, 4, 3.2, 12, 'crate'],
    ['container-d', 52, -52, 8, 3.2, 4, 'crate'],
    ['snow-cover', -11, -52, 6, 3.0, 2.4, 'cover'],
  ]),
];

const FROSTLINE_RAMPS: MapRampDef[] = symmetricRamps([
  // South glacier roof ramp climbs from the alpha approach; mirrored on the north roof.
  ['ramp-glacier', 0, -49.5, 4, 12, 4.8, '+z', 'ice'],
  // Watch deck ramp from the west flank.
  ['ramp-watch', -59.5, -24, 4, 11, 4.2, '+x', 'ice'],
]);

const FROSTLINE: MapDef = {
  id: 'frostline',
  name: 'Frostline',
  tagline: 'Arctic outpost · Glacier tunnels · Ice decks',
  description: 'A remote research outpost on a frozen plateau. Twin glacier tunnels carry vehicles across the field, while ramps lead to watch decks and tunnel roofs above.',
  theme: 'frost',
  halfSize: 82,
  palette: {
    skyTop: '#0b1c2e',
    skyHorizon: '#9dc8e8',
    fog: '#a8c6db',
    ground: '#c9dbe8',
    groundAlt: '#eef6fb',
    accent: '#53e0ff',
    sun: '#fff4d6',
  },
  colliders: FROSTLINE_COLLIDERS,
  ramps: FROSTLINE_RAMPS,
  spawns: symmetricSpawns(-61, [
    [0, -3], [-5, -2.5], [5, -2.5], [-3, 0], [3, 0], [0, 2.5], [-8, 0], [8, 0],
  ]),
  weaponPads: symmetricPads([
    ['sniper', -70, -64],
    ['rocket', -14, -48],
    ['shotgun', -22, -16],
    ['voidblade', -4, 24],
    ['overshield', -62, -64],
    ['bubble', -26, 26],
    ['pulse', 66, 0],
  ]),
  vehicles: [
    { id: 'v-a', x: -36, z: -36, yaw: -Math.PI / 2 },
    { id: 'v-b', x: 36, z: 36, yaw: Math.PI / 2 },
    { id: 'v-c', x: -54, z: -8, yaw: -Math.PI / 2 },
    { id: 'v-d', x: 54, z: 8, yaw: Math.PI / 2 },
  ],
  hillPoints: [
    [0, 0, 0],
    [-28, 0, 0],
    [28, 0, 0],
    [0, 0, -20],
    [0, 0, 20],
  ],
  bases: { alpha: { x: 0, z: -68 }, bravo: { x: 0, z: 68 } },
  ballSpawn: [0, 0, 0],
  nav: [
    // Long central sightlines
    [0, -62], [-10, -58], [10, -58], [-6, -48], [0, -38], [0, -22], [0, -10], [0, 0],
    [0, 10], [0, 22], [0, 38], [6, 48], [-10, 58], [10, 58], [0, 62],
    // Core cross lanes
    [-24, 0], [-12, 0], [12, 0], [24, 0],
    [-26, -12], [26, 12], [-26, 12], [26, -12],
    // South / north glacier tunnel corridors and mouths
    [-32, -36], [-24, -36], [-16, -36], [-6, -36], [6, -36], [16, -36], [24, -36], [32, -36],
    [32, 36], [24, 36], [16, 36], [6, 36], [-6, 36], [-16, 36], [-24, 36], [-32, 36],
    // Flanks, watch decks and outer lanes
    [-44, -12], [-44, 12], [-62, 0], [-60, -44], [60, 44],
    [44, 12], [44, -12], [62, 0], [-60, 44], [60, -44],
    [-18, -62], [18, 62], [-46, -50], [46, 50], [-46, 50], [46, -50],
  ],
};

export const BUILTIN_MAPS: MapDef[] = [UMBRA_BASIN, CITADEL_NINE, FROSTLINE];
