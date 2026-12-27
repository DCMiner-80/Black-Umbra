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

/** Elevated box sitting on another surface (baseY is the surface under it). */
const blockOn = (
  id: string,
  x: number,
  z: number,
  w: number,
  h: number,
  d: number,
  baseY: number,
  style: ColliderStyle = 'rock',
): MapCollider => ({ id, pos: [x, baseY + h / 2, z], size: [w, h, d], style });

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
    { id: 'v-sky', x: -55, z: 40, yaw: 0, kind: 'skybike' },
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
    { id: 'v-sky', x: -62, z: 0, yaw: 0, kind: 'skybike' },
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
    { id: 'v-sky', x: 60, z: 0, yaw: 0, kind: 'skybike' },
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

// ===========================================================================
// UMBRA DEPTHS — colossal six-tier cavern arena, 144 m half-size (288 m across)
// ===========================================================================
const DEPTH_LEVEL_TOPS = [3.4, 6.8, 10.2, 13.6, 17.0, 20.4];
const DEPTH_RAMP_CENTERS = [-34, -14, 6, 26, 46, 66];
const DEPTH_DECK_CENTERS = [-24, -4, 16, 36, 56, 76];

/** Builds one terraced cavern spire with six ramp-climbable decks and side grottos. */
function buildDepthSpire(side: 'a' | 'b'): { colliders: MapCollider[]; ramps: MapRampDef[] } {
  const mirrored = side === 'b';
  const sx = mirrored ? -1 : 1;
  const zc = mirrored ? -60 : 60;
  const zcCave = mirrored ? -68.8 : 68.8;
  const colliders: MapCollider[] = [];
  const ramps: MapRampDef[] = [];
  for (let i = 0; i < DEPTH_LEVEL_TOPS.length; i++) {
    const top = DEPTH_LEVEL_TOPS[i];
    const deckX = sx * DEPTH_DECK_CENTERS[i];
    colliders.push(elevatedBox(`depth-${side}-deck-${i + 1}`, deckX, zc, 8, 26, top, 0.6, 'platform'));
    const baseY = i === 0 ? 0 : DEPTH_LEVEL_TOPS[i - 1];
    ramps.push(
      ramp(
        `depth-${side}-ramp-${i + 1}`,
        sx * DEPTH_RAMP_CENTERS[i],
        zc,
        7,
        12,
        top - baseY,
        mirrored ? '-x' : '+x',
        'stone',
        baseY,
      ),
    );
    if (i % 2 === 0) {
      // Cave grotto tucked into the outer edge of decks 1, 3 and 5.
      colliders.push({
        id: `depth-${side}-grotto-roof-${i + 1}`,
        pos: [deckX, top + 3.1, zcCave],
        size: [6.2, 0.6, 5.0],
        style: 'rock',
      });
      colliders.push(blockOn(`depth-${side}-grotto-wall-${i + 1}-in`, deckX, zcCave - sx * 2.35, 6.2, 2.8, 0.5, top, 'rock'));
      colliders.push(blockOn(`depth-${side}-grotto-wall-${i + 1}-out`, deckX, zcCave + sx * 2.35, 6.2, 2.8, 0.5, top, 'rock'));
    }
  }
  return { colliders, ramps };
}

/** Four broad ground-level cave tunnels: two east-west, two north-south. */
function buildDepthCaves(): MapCollider[] {
  const out: MapCollider[] = [];
  for (const [tag, zc] of [['s', -30], ['n', 30]] as const) {
    out.push(elevatedBox(`depth-cave-${tag}-roof`, 0, zc, 72, 15, 4.5, 1.2, 'tunnel'));
    out.push(box(`depth-cave-${tag}-wall-low`, 0, zc - 6.2, 72, 4.2, 3, 'tunnel'));
    out.push(box(`depth-cave-${tag}-wall-high`, 0, zc + 6.2, 72, 4.2, 3, 'tunnel'));
  }
  for (const [tag, xc] of [['w', -100], ['e', 100]] as const) {
    out.push(elevatedBox(`depth-cave-${tag}-roof`, xc, 0, 15, 56, 4.5, 1.2, 'tunnel'));
    out.push(box(`depth-cave-${tag}-wall-low`, xc - 6.2, 0, 3, 4.2, 56, 'tunnel'));
    out.push(box(`depth-cave-${tag}-wall-high`, xc + 6.2, 0, 3, 4.2, 56, 'tunnel'));
  }
  return out;
}

const DEPTH_SPIRE_A = buildDepthSpire('a');
const DEPTH_SPIRE_B = buildDepthSpire('b');

const DEPTH_COLLIDERS: MapCollider[] = [
  ...DEPTH_SPIRE_A.colliders,
  ...DEPTH_SPIRE_B.colliders,
  ...buildDepthCaves(),

  // Four corner cliff massifs frame the colossal arena.
  box('depth-cliff-nw', -122, 114, 18, 12, 20, 'rock'),
  box('depth-cliff-ne', 122, 114, 18, 12, 20, 'rock'),
  box('depth-cliff-sw', -122, -114, 18, 12, 20, 'rock'),
  box('depth-cliff-se', 122, -114, 18, 12, 20, 'rock'),

  // Mid-field rock outcrops and canyon cover.
  box('depth-rock-w', -72, -10, 10, 5.5, 10, 'rock'),
  box('depth-rock-e', 72, 10, 10, 5.5, 10, 'rock'),
  box('depth-cover-rock-w', -80, 90, 8, 4.5, 8, 'rock'),
  box('depth-cover-rock-e', 80, -90, 8, 4.5, 8, 'rock'),

  // Central ring pillars leave a wide cross plaza around the hill.
  box('depth-pillar-nw', -16, -16, 4, 5, 4, 'rock'),
  box('depth-pillar-ne', 16, -16, 4, 5, 4, 'rock'),
  box('depth-pillar-sw', -16, 16, 4, 5, 4, 'rock'),
  box('depth-pillar-se', 16, 16, 4, 5, 4, 'rock'),
];

const DEPTH_RAMPS: MapRampDef[] = [...DEPTH_SPIRE_A.ramps, ...DEPTH_SPIRE_B.ramps];

const UMBRA_DEPTHS: MapDef = {
  id: 'umbra_depths',
  name: 'Umbra Depths',
  tagline: 'Colossal cavern arena · Six climbable tiers · Cave tunnels',
  description: 'A 288-metre cavern expanse with twin six-tier terraced spires, floating grotto caves, four broad ground tunnels and wide vehicle ramps climbing to 20 metres.',
  theme: 'canyon',
  halfSize: 144,
  palette: {
    skyTop: '#041018',
    skyHorizon: '#b3684a',
    fog: '#20343a',
    ground: '#34463a',
    groundAlt: '#52664c',
    accent: '#5be7ff',
    sun: '#ffd09a',
  },
  colliders: DEPTH_COLLIDERS,
  ramps: DEPTH_RAMPS,
  spawns: symmetricSpawns(-123, [
    [0, -2], [-16, -1], [16, -1], [-32, 0], [32, 0], [-52, 1], [52, 1], [68, 0],
  ]),
  weaponPads: symmetricPads([
    ['sniper', -80, 116],
    ['rocket', -58, -14],
    ['shotgun', -20, 44],
    ['voidblade', -10, 76],
    ['overshield', -110, -96],
    ['bubble', -36, -12],
    ['pulse', -20, -104],
  ]),
  vehicles: [
    { id: 'raider-s', x: -70, z: -90, yaw: Math.PI },
    { id: 'raider-n', x: 70, z: 90, yaw: 0 },
    { id: 'raider-w', x: -90, z: 20, yaw: -Math.PI / 2 },
    { id: 'raider-e', x: 90, z: -20, yaw: Math.PI / 2 },
    { id: 'sky-w', x: -50, z: 8, yaw: 0, kind: 'skybike' },
    { id: 'sky-e', x: 50, z: -8, yaw: Math.PI, kind: 'skybike' },
    { id: 'sky-s', x: 0, z: -94, yaw: Math.PI, kind: 'skybike' },
    { id: 'sky-n', x: 0, z: 94, yaw: 0, kind: 'skybike' },
  ],
  hillPoints: [
    [0, 0, 0],
    [-60, 0, 0],
    [60, 0, 0],
    [0, 0, -90],
    [0, 0, 90],
  ],
  bases: { alpha: { x: 0, z: -132 }, bravo: { x: 0, z: 132 } },
  ballSpawn: [0, 0, 0],
  nav: [
    // Spawn lanes and outer ring
    [0, -120], [0, -112], [-8, -112], [8, -112], [0, -100], [-30, -100], [30, -100], [-56, -104], [56, -104],
    [-90, -100], [90, -100], [-90, -76], [90, -76], [-90, -56], [90, -56], [-90, -40], [90, -40],
    [-90, -20], [90, -20], [-90, 0], [90, 0], [-90, 20], [90, 20], [-90, 40], [90, 40],
    [-90, 56], [90, 56], [-90, 76], [90, 76], [-90, 100], [90, 100],
    [-56, 104], [56, 104], [-30, 100], [30, 100], [0, 100], [0, 112], [-8, 112], [8, 112], [0, 120],
    // Inner ground routes and under-tier pass-throughs
    [-56, -44], [56, -44], [-56, 0], [56, 0], [-56, 44], [56, 44],
    [-20, -44], [20, -44], [-20, 44], [20, 44],
    [-44, -44], [44, -44], [-44, -16], [44, -16], [-44, 16], [44, 16], [-44, 44], [44, 44],
    [-36, -52], [36, -52], [-36, 52], [36, 52],
    [-20, -12], [20, 12], [-26, -18], [26, 18],
    [-56, -76], [56, -76], [-56, 76], [56, 76],
    // South and north ground cave corridors
    [-40, -30], [-28, -30], [-16, -30], [0, -30], [16, -30], [28, -30], [40, -30],
    [-40, 30], [-28, 30], [-16, 30], [0, 30], [16, 30], [28, 30], [40, 30],
    // East and west ground cave corridors plus mouth connectors
    [100, -34], [100, -24], [100, -12], [100, 0], [100, 12], [100, 24], [100, 34],
    [-100, -34], [-100, -24], [-100, -12], [-100, 0], [-100, 12], [-100, 24], [-100, 34],
    [84, -34], [84, 34], [-84, -34], [-84, 34],
  ],
};

// ===========================================================================
// KESTREL AIRBASE — desert military airfield, 96 m half-size (192 m across)
// ===========================================================================
const KESTREL_COLLIDERS: MapCollider[] = [
  // Central airfield watchtowers flanking the cross-runway intersection.
  box('atc-nw', -14, -14, 6, 6.2, 6, 'tower'),
  box('atc-ne', 14, -14, 6, 6.2, 6, 'tower'),
  box('atc-sw', -14, 14, 6, 6.2, 6, 'tower'),
  box('atc-se', 14, 14, 6, 6.2, 6, 'tower'),

  // Twin reinforced aircraft blast tunnels cutting north-south along east/west flanks.
  elevatedBox('bunker-roof-w', -46, 0, 15, 40, 4.6, 1.2, 'tunnel'),
  elevatedBox('bunker-roof-e', 46, 0, 15, 40, 4.6, 1.2, 'tunnel'),
  ...symmetricColliders([
    ['bunker-wall-out', -52, 0, 3, 4.0, 40, 'tunnel'],
    ['bunker-wall-in', -40, 0, 3, 4.0, 40, 'tunnel'],
  ]),
  ...symmetricElevated([
    ['bunker-roof-crate', -46, 10, 3.2, 2.2, 6.0, 1.4, 'crate'],
  ]),

  // Elevated radar and hangar overwatch decks on the alpha-west / bravo-east diagonal.
  ...symmetricElevated([
    ['deck-radar', -26, -48, 16, 12, 4.2, 0.6, 'platform'],
    ['deck-radar-cover', -23, -51.5, 3.6, 1.8, 5.7, 1.5, 'crate'],
  ]),
  ...symmetricColliders([
    ['radar-pillar-a', -33, -53, 1.2, 3.6, 1.2, 'metal'],
    ['radar-pillar-b', -19, -53, 1.2, 3.6, 1.2, 'metal'],
    ['radar-pillar-c', -33, -43, 1.2, 3.6, 1.2, 'metal'],
    ['radar-pillar-d', -19, -43, 1.2, 3.6, 1.2, 'metal'],
  ]),

  // Airfield hangars, comms buildings, ISO containers, concrete blast walls & desert boulders.
  ...symmetricColliders([
    ['hangar-nw', -68, -44, 12, 7.5, 14, 'building'],
    ['comms-ne', 30, -34, 8, 6.4, 8, 'building'],
    ['container-a', -64, -12, 4.5, 2.8, 9, 'crate'],
    ['container-b', -64, 14, 4.5, 2.8, 9, 'crate'],
    ['container-c', 58, -56, 9, 2.8, 4.2, 'crate'],
    ['blast-wall-base', -12, -64, 7, 2.8, 2.0, 'wall'],
    ['blast-wall-base-e', 12, -64, 7, 2.8, 2.0, 'wall'],
    ['blast-wall-flank', 22, -52, 7, 2.8, 2.0, 'wall'],
    ['desert-rock-a', -74, 48, 8, 4.6, 8, 'rock'],
    ['desert-rock-b', -24, 62, 7, 4.2, 6, 'rock'],
    ['runway-cover-n', 0, -20, 8, 2.4, 1.8, 'cover'],
    ['runway-cover-w', -20, 0, 1.8, 2.4, 8, 'cover'],
  ]),
];

const KESTREL_RAMPS: MapRampDef[] = symmetricRamps([
  ['ramp-bunker', -59.5, 0, 4.5, 12, 4.6, '+x', 'concrete'],
  ['ramp-deck', -39.5, -48, 4.5, 11, 4.2, '+x', 'concrete'],
]);

const KESTREL_AIRFIELD: MapDef = {
  id: 'kestrel_airfield',
  name: 'Kestrel Airbase',
  tagline: 'Desert airbase · Blast tunnels · Armor & gunships',
  description: 'A forward desert military airstrip featuring reinforced aircraft blast tunnels, radar overwatch decks, container aprons, Vanguard tanks, and Kestrel attack gunships.',
  theme: 'desert',
  halfSize: 96,
  palette: {
    skyTop: '#244a75',
    skyHorizon: '#d9bc92',
    fog: '#c4ab8a',
    ground: '#8f7d63',
    groundAlt: '#706556',
    accent: '#c9a46a',
    sun: '#ffe3b3',
  },
  colliders: KESTREL_COLLIDERS,
  ramps: KESTREL_RAMPS,
  spawns: symmetricSpawns(-76, [
    [-38, -2], [-24, -1], [-12, -2], [0, -1], [12, -2], [24, -1], [38, -2], [0, 3],
  ]),
  weaponPads: symmetricPads([
    ['dmr', -52, -32],
    ['lmg', -28, -16],
    ['smg', -26, 14],
    ['gl', -46, -24],
    ['sniper', -76, -64],
    ['rocket', 16, -28],
    ['shotgun', -10, 28],
    ['overshield', -58, 32],
    ['bubble', 26, -12],
  ]),
  vehicles: [
    { id: 'v-tank-a', x: 0, z: -56, yaw: Math.PI, kind: 'tank' },
    { id: 'v-tank-b', x: 0, z: 56, yaw: 0, kind: 'tank' },
    { id: 'v-gun-a', x: 46, z: -64, yaw: Math.PI, kind: 'gunship' },
    { id: 'v-gun-b', x: -46, z: 64, yaw: 0, kind: 'gunship' },
    { id: 'v-raider-a', x: -76, z: -22, yaw: Math.PI, kind: 'raider' },
    { id: 'v-raider-b', x: 76, z: 22, yaw: 0, kind: 'raider' },
    { id: 'v-sky-a', x: -76, z: 26, yaw: 0, kind: 'skybike' },
    { id: 'v-sky-b', x: 76, z: -26, yaw: Math.PI, kind: 'skybike' },
  ],
  hillPoints: [
    [0, 0, 0],
    [-28, 0, 0],
    [28, 0, 0],
    [0, 0, -38],
    [0, 0, 38],
  ],
  bases: { alpha: { x: 0, z: -82 }, bravo: { x: 0, z: 82 } },
  ballSpawn: [0, 0, 0],
  nav: [
    // North / south airfield base aprons
    [0, -76], [-10, -72], [10, -72], [-24, -76], [24, -76], [0, -64], [0, -52], [0, -40], [0, -28],
    [0, 28], [0, 40], [0, 52], [0, 64], [-24, 76], [24, 76], [-10, 72], [10, 72], [0, 76],
    // Central cross-runway & compound lanes
    [-30, 0], [-24, 0], [-10, -4], [10, 4], [24, 0], [30, 0],
    [0, -10], [0, 0], [0, 10],
    [-24, -24], [24, 24], [-24, 24], [24, -24],
    // East / west aircraft blast tunnels (under overhead roof slabs) and mouths
    [-46, -28], [-46, -16], [-46, 0], [-46, 16], [-46, 28],
    [46, 28], [46, 16], [46, 0], [46, -16], [46, -28],
    // Outer runway flanks, hangar lanes & deck bypasses
    [-58, -28], [-58, 28], [58, 28], [58, -28],
    [-76, -62], [-76, -24], [-76, 0], [-76, 24], [-76, 62],
    [76, 62], [76, 24], [76, 0], [76, -24], [76, -62],
    [-46, -62], [46, -62], [-46, 62], [46, 62],
    [-26, -64], [26, 64], [22, -44], [-22, 44],
    [-58, -56], [58, 56], [-30, 44], [30, -44],
  ],
};

// ===========================================================================
// IRONCLAD DOCKYARD — coastal container port, 90 m half-size (180 m across)
// ===========================================================================
const HARBOR_COLLIDERS: MapCollider[] = [
  // Central customs warehouse blocks framing the cross-pier avenues.
  box('cust-nw', -14, -14, 8, 7.5, 8, 'building'),
  box('cust-ne', 14, -14, 8, 7.5, 8, 'building'),
  box('cust-sw', -14, 14, 8, 7.5, 8, 'building'),
  box('cust-se', 14, 14, 8, 7.5, 8, 'building'),

  // Twin east-west freight underpasses crossing the north and south cargo yards.
  elevatedBox('freight-roof-n', 0, -38, 44, 15, 4.8, 1.2, 'tunnel'),
  elevatedBox('freight-roof-s', 0, 38, 44, 15, 4.8, 1.2, 'tunnel'),
  ...symmetricColliders([
    ['freight-wall-out', 0, -44, 44, 4.0, 3, 'tunnel'],
    ['freight-wall-in', 0, -32, 44, 4.0, 3, 'tunnel'],
  ]),
  ...symmetricElevated([
    ['freight-roof-crate', -8, -38, 3.5, 2.2, 6.2, 1.4, 'crate'],
  ]),

  // Elevated gantry crane loading platforms on the west and east quays.
  ...symmetricElevated([
    ['deck-gantry', -44, 0, 12, 18, 4.2, 0.6, 'platform'],
    ['deck-gantry-cover', -46.5, -5.8, 2.0, 3.2, 5.7, 1.5, 'crate'],
  ]),
  ...symmetricColliders([
    ['gantry-pillar-a', -49, -8, 1.2, 3.6, 1.2, 'metal'],
    ['gantry-pillar-b', -39, -8, 1.2, 3.6, 1.2, 'metal'],
    ['gantry-pillar-c', -49, 8, 1.2, 3.6, 1.2, 'metal'],
    ['gantry-pillar-d', -39, 8, 1.2, 3.6, 1.2, 'metal'],
  ]),

  // Port watchtowers, sea-wall warehouses, ISO shipping container rows & quay barriers.
  ...symmetricColliders([
    ['port-tower-nw', -38, -24, 6, 7.2, 6, 'tower'],
    ['warehouse-w', -66, -34, 12, 7.5, 16, 'building'],
    ['container-row-a', -54, -54, 10, 3.0, 4.2, 'crate'],
    ['container-row-b', -32, -56, 4.2, 3.0, 10, 'crate'],
    ['container-row-c', 56, -18, 4.2, 3.0, 10, 'crate'],
    ['container-row-d', 36, -54, 10, 3.0, 4.2, 'crate'],
    ['dock-wall-a', -14, -56, 8, 3.2, 2.0, 'wall'],
    ['dock-wall-b', 14, -56, 8, 3.2, 2.0, 'wall'],
    ['dock-crate-mid', -26, 18, 4.2, 3.0, 8.5, 'crate'],
    ['quay-cover-n', 0, -19, 6, 2.4, 1.8, 'cover'],
    ['quay-cover-w', -19, 0, 1.8, 2.4, 6, 'cover'],
  ]),
];

const HARBOR_RAMPS: MapRampDef[] = symmetricRamps([
  ['ramp-freight', 0, -51.5, 4.5, 12, 4.8, '+z', 'concrete'],
  ['ramp-gantry', -55.5, 0, 4.5, 11, 4.2, '+x', 'concrete'],
]);

const IRON_HARBOR: MapDef = {
  id: 'iron_harbor',
  name: 'Ironclad Dockyard',
  tagline: 'Coastal container port · Freight tunnels · Combined arms',
  description: 'A rain-slicked deep-water container terminal with twin east-west freight underpasses, elevated gantry decks, shipping container alleys, tanks, and gunships.',
  theme: 'harbor',
  halfSize: 90,
  palette: {
    skyTop: '#24303c',
    skyHorizon: '#68798a',
    fog: '#556574',
    ground: '#333940',
    groundAlt: '#464d56',
    accent: '#c49b63',
    sun: '#d8e3ed',
  },
  colliders: HARBOR_COLLIDERS,
  ramps: HARBOR_RAMPS,
  spawns: symmetricSpawns(-72, [
    [0, -3], [-6, -2.5], [6, -2.5], [-4, 0], [4, 0], [0, 2.5], [-10, 0], [10, 0],
  ]),
  weaponPads: symmetricPads([
    ['smg', -26, -12],
    ['dmr', -52, -38],
    ['lmg', 28, -26],
    ['gl', -16, -26],
    ['sniper', -68, -62],
    ['rocket', 32, 10],
    ['shotgun', -10, 26],
    ['voidblade', -26, 38],
    ['overshield', -70, 26],
    ['bubble', 24, -46],
  ]),
  vehicles: [
    { id: 'v-tank-a', x: -74, z: -8, yaw: Math.PI, kind: 'tank' },
    { id: 'v-tank-b', x: 74, z: 8, yaw: 0, kind: 'tank' },
    { id: 'v-raider-a', x: 48, z: -66, yaw: Math.PI / 2, kind: 'raider' },
    { id: 'v-raider-b', x: -48, z: 66, yaw: -Math.PI / 2, kind: 'raider' },
    { id: 'v-gun-a', x: -66, z: 46, yaw: 0, kind: 'gunship' },
    { id: 'v-sky-a', x: 66, z: -46, yaw: Math.PI, kind: 'skybike' },
  ],
  hillPoints: [
    [0, 0, 0],
    [-26, 0, 0],
    [26, 0, 0],
    [0, 0, -25],
    [0, 0, 25],
  ],
  bases: { alpha: { x: 0, z: -78 }, bravo: { x: 0, z: 78 } },
  ballSpawn: [0, 0, 0],
  nav: [
    // North / south pier aprons
    [0, -72], [-12, -66], [12, -66], [-24, -66], [24, -66], [0, -64],
    [0, 64], [-24, 66], [24, 66], [-12, 66], [12, 66], [0, 72],
    // Central cross-pier avenues
    [-28, 0], [-24, 0], [-10, -4], [10, 4], [24, 0], [28, 0],
    [0, -24], [0, -10], [0, 0], [0, 10], [0, 24],
    [-24, -24], [24, 24], [-24, 24], [24, -24],
    // Twin east-west freight underpasses (under overhead tunnel roofs) and mouths
    [-28, -38], [-16, -38], [0, -38], [16, -38], [28, -38],
    [-28, 38], [-16, 38], [0, 38], [16, 38], [28, 38],
    // Quay roads, gantry connectors & outer seawall lanes
    [-46, -66], [46, -66], [-46, 66], [46, 66],
    [-68, -62], [68, -62], [-68, 62], [68, 62],
    [-74, -18], [-74, 0], [-74, 18], [74, -18], [74, 0], [74, 18],
    [-46, -38], [46, -38], [-46, 38], [46, 38],
    [-34, -12], [34, 12], [-34, 12], [34, -12],
    [-66, 38], [66, -38],
  ],
};

export const BUILTIN_MAPS: MapDef[] = [
  UMBRA_BASIN,
  CITADEL_NINE,
  FROSTLINE,
  UMBRA_DEPTHS,
  KESTREL_AIRFIELD,
  IRON_HARBOR,
];
