// Skybike flight, seeking missiles, and the six-level cave map regression swarm.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Match } from '../server/match';
import { BUILTIN_MAPS, defaultSettingsForMode, getBuiltinMap, resolveMap } from '../shared/maps';
import { circleFreeAtHeight } from '../shared/collision';
import { supportHeightAt } from '../shared/movement';
import {
  COUNTDOWN_MS,
  SKYBIKE_BOOST_SPEED,
  SKYBIKE_COLLISION_HEIGHT,
  SKYBIKE_COLLISION_PROBES,
  SKYBIKE_HOVER_HEIGHT,
  SKYBIKE_MAX_ALTITUDE,
  SKYBIKE_MAX_HEALTH,
  SKYBIKE_RADIUS,
  SKYBIKE_SPEED,
  VEHICLE_COLLISION_HEIGHT,
  VEHICLE_MAX_HEALTH,
  VEHICLE_RADIUS,
} from '../shared/weapons';
import type { GameEvent, MapCollider, MapDef, MapRampDef, PlayerInput } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;
type AnyVehicle = Record<string, any>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, AnyVehicle>;
}

function platform(id: string, x: number, z: number, w: number, d: number, top: number, thickness = 0.5): MapCollider {
  return { id, pos: [x, top - thickness / 2, z], size: [w, thickness, d], style: 'platform' };
}

function testMap(opts: {
  colliders?: MapCollider[];
  ramps?: MapRampDef[];
  vehicles?: MapDef['vehicles'];
  halfSize?: number;
} = {}): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'skybike_swarm_test',
    name: 'Skybike Swarm Test',
    halfSize: opts.halfSize ?? 120,
    colliders: opts.colliders ?? [],
    ramps: opts.ramps ?? [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -20]] },
    vehicles: opts.vehicles ?? [{ id: 'v-a', x: 0, z: 0, yaw: 0, kind: 'raider' }],
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: -20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0], [0, 10]],
  };
}

function makePlayingMatch(map: MapDef) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'skybike-swarm', settings, map, seeds: SEEDS });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + COUNTDOWN_MS + 10);
  const start = match.startedAt!;
  match.step(start + 1);
  return { match, internals, t0: start + 1 };
}

function placePlayer(internals: MatchInternals, id: string, x: number, z: number, yaw: number, y = 0) {
  const p = internals.players.get(id)!;
  p.x = x;
  p.y = y;
  p.z = z;
  p.yaw = yaw;
  p.pitch = 0;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.onGround = true;
  p.move.x = x;
  p.move.y = y;
  p.move.z = z;
  p.move.vx = 0;
  p.move.vy = 0;
  p.move.vz = 0;
  p.move.onGround = true;
  p.vehicleId = null;
  return p;
}

let inputSeq = 0;
function sendInput(match: Match, p: AnyPlayer, patch: Partial<PlayerInput> = {}) {
  match.handleInput(p.id, {
    ...EMPTY_INPUT,
    seq: ++inputSeq,
    yaw: p.vehicleId ? (patch.yaw ?? p.input.yaw ?? p.yaw) : p.yaw,
    pitch: p.pitch,
    ...patch,
  });
}

/** Hold an input for ms while re-sending at 30 Hz like the real client. */
function hold(match: Match, t: { t: number }, p: AnyPlayer, ms: number, patch: Partial<PlayerInput>, step = 33) {
  const end = t.t + ms;
  while (t.t < end) {
    sendInput(match, p, patch);
    t.t += step;
    match.step(t.t);
    if (match.phase !== 'playing') break;
  }
  return t.t;
}

function enterVehicle(match: Match, internals: MatchInternals, t: { t: number }, id: string) {
  const v = internals.vehicles.get(id)!;
  const a = placePlayer(internals, 'a', v.x + 2, v.z, v.yaw);
  sendInput(match, a, { interact: true, yaw: v.yaw });
  hold(match, t, a, 80, { yaw: v.yaw });
  expect(a.vehicleId, `failed to enter ${id}`).toBe(id);
  expect(v.driverId).toBe('a');
  return { a, v };
}

function topOf(c: MapCollider): number {
  return c.pos[1] + c.size[1] / 2;
}

function bottomOf(c: MapCollider): number {
  return c.pos[1] - c.size[1] / 2;
}

function dirVec(dir: MapRampDef['dir']): { x: number; z: number } {
  if (dir === '+x') return { x: 1, z: 0 };
  if (dir === '-x') return { x: -1, z: 0 };
  if (dir === '+z') return { x: 0, z: 1 };
  return { x: 0, z: -1 };
}

function footprintHas(c: MapCollider, x: number, z: number, tol = 0.1): boolean {
  return Math.abs(x - c.pos[0]) <= c.size[0] / 2 + tol && Math.abs(z - c.pos[2]) <= c.size[2] / 2 + tol;
}

// ---------------------------------------------------------------------------
// 1. Huge multi-level cave map
// ---------------------------------------------------------------------------

describe('Umbra Depths six-level cave map', () => {
  const map = getBuiltinMap('umbra_depths');

  it('is a much bigger map with at least six ramp-climbable elevated decks and cave tunnels', () => {
    expect(map, 'missing built-in map umbra_depths').toBeTruthy();
    const m = map!;
    expect(m.halfSize).toBeGreaterThanOrEqual(140);
    expect(m.spawns.alpha.length).toBeGreaterThanOrEqual(6);
    expect(m.spawns.bravo.length).toBeGreaterThanOrEqual(6);
    expect(m.nav.length).toBeGreaterThanOrEqual(40);
    expect(m.weaponPads.length).toBeGreaterThanOrEqual(6);
    expect(m.vehicles.length).toBeGreaterThanOrEqual(6);
    expect(m.vehicles.filter((v) => v.kind === 'skybike').length).toBeGreaterThanOrEqual(3);

    const ramps = m.ramps ?? [];
    expect(ramps.length).toBeGreaterThanOrEqual(6);
    const elevatedRampTops = new Set<number>();
    for (const r of ramps) {
      const baseY = r.baseY ?? 0;
      const top = baseY + r.rise;
      expect(baseY, `ramp ${r.id} base`).toBeGreaterThanOrEqual(0);
      expect(r.rise, `ramp ${r.id} rise`).toBeGreaterThanOrEqual(2.5);
      expect(r.width, `ramp ${r.id} width`).toBeGreaterThanOrEqual(3.2);
      expect(r.length, `ramp ${r.id} run`).toBeGreaterThanOrEqual(7);
      if (top >= 2.5) elevatedRampTops.add(Math.round(top * 10) / 10);

      // High edge must meet a real walkable deck at the ramp top height.
      const d = dirVec(r.dir);
      const px = r.x + d.x * (r.length / 2 + 0.25);
      const pz = r.z + d.z * (r.length / 2 + 0.25);
      const deck = m.colliders.find((c) => Math.abs(topOf(c) - top) <= 0.1 && footprintHas(c, px, pz));
      expect(deck, `${m.id} ramp ${r.id} must meet a deck at top ${top}`).toBeTruthy();
      expect(
        supportHeightAt(px, pz, 1.0, m.colliders, top + 0.1, ramps),
        `${m.id} ramp ${r.id} deck support`,
      ).toBeCloseTo(top, 1);

      // Low edge must connect to ground or a lower deck at baseY (no floating ramps).
      const lx = r.x - d.x * (r.length / 2 + 0.25);
      const lz = r.z - d.z * (r.length / 2 + 0.25);
      expect(
        supportHeightAt(lx, lz, 1.0, m.colliders, baseY + 0.1, ramps),
        `${m.id} ramp ${r.id} low edge support`,
      ).toBeCloseTo(baseY, 1);
    }
    // Ground plus six distinct elevated climbable levels (at least six ramp tops above y=2.5).
    expect(elevatedRampTops.size, 'distinct elevated ramp-reached levels').toBeGreaterThanOrEqual(6);

    // Caves: at least two tunnel roofs with walkable / vehicle clearance underneath.
    const caveRoofs = m.colliders.filter(
      (c) => c.style === 'tunnel' && topOf(c) >= 3.2 && bottomOf(c) >= 2.4,
    );
    expect(caveRoofs.length, 'cave / tunnel roofs').toBeGreaterThanOrEqual(2);
    for (const roof of caveRoofs) {
      expect(bottomOf(roof), `${roof.id} player clearance`).toBeGreaterThanOrEqual(2.6);
      expect(bottomOf(roof), `${roof.id} vehicle clearance`).toBeGreaterThanOrEqual(VEHICLE_COLLISION_HEIGHT + 0.4);
    }
  });

  it('has clear vehicle spawns for skybikes and raiders on the mega map and every existing map', () => {
    expect(map).toBeTruthy();
    const m = map!;
    for (const v of m.vehicles) {
      const sky = v.kind === 'skybike';
      const radius = sky ? SKYBIKE_RADIUS : VEHICLE_RADIUS;
      const height = sky ? SKYBIKE_COLLISION_HEIGHT : VEHICLE_COLLISION_HEIGHT;
      expect(Math.abs(v.x), `vehicle ${v.id} x bounds`).toBeLessThanOrEqual(m.halfSize - radius);
      expect(Math.abs(v.z), `vehicle ${v.id} z bounds`).toBeLessThanOrEqual(m.halfSize - radius);
      expect(
        circleFreeAtHeight(v.x, v.z, radius, 0, height, m.halfSize, m.colliders),
        `${m.id} vehicle ${v.id} ground clearance`,
      ).toBe(true);
      if (sky) {
        expect(
          circleFreeAtHeight(v.x, v.z, radius, SKYBIKE_HOVER_HEIGHT, height, m.halfSize, m.colliders),
          `${m.id} skybike ${v.id} hover clearance`,
        ).toBe(true);
      }
    }
    for (const id of ['umbra_basin', 'citadel_nine', 'frostline']) {
      const existing = getBuiltinMap(id);
      expect(existing, `missing map ${id}`).toBeTruthy();
      expect(existing!.vehicles.some((v) => v.kind === 'skybike'), `${id} has a skybike spawn`).toBe(true);
    }
    // Every built-in map's Skybike spawn has clear air at hover height.
    for (const anyMap of BUILTIN_MAPS) {
      for (const v of anyMap.vehicles) {
        if (v.kind !== 'skybike') continue;
        expect(
          circleFreeAtHeight(v.x, v.z, SKYBIKE_RADIUS, SKYBIKE_HOVER_HEIGHT, SKYBIKE_COLLISION_HEIGHT, anyMap.halfSize, anyMap.colliders),
          `${anyMap.id} skybike ${v.id} hover airspace`,
        ).toBe(true);
        // Every footprint probe (tail, center and long fork tips) must spawn in clear air.
        const fx = -Math.sin(v.yaw);
        const fz = -Math.cos(v.yaw);
        for (const probe of SKYBIKE_COLLISION_PROBES) {
          const px = v.x + fx * probe.offset;
          const pz = v.z + fz * probe.offset;
          expect(
            Math.abs(px) <= anyMap.halfSize - probe.radius && Math.abs(pz) <= anyMap.halfSize - probe.radius,
            `${anyMap.id} skybike ${v.id} probe ${probe.offset} bounds`,
          ).toBe(true);
          expect(
            circleFreeAtHeight(px, pz, probe.radius, SKYBIKE_HOVER_HEIGHT, SKYBIKE_COLLISION_HEIGHT, anyMap.halfSize, anyMap.colliders),
            `${anyMap.id} skybike ${v.id} probe ${probe.offset} airspace`,
          ).toBe(true);
        }
      }
    }
  });

  it('registers the mega map in BUILTIN_MAPS and all built-in maps have skybike spawns', () => {
    expect(BUILTIN_MAPS.some((m) => m.id === 'umbra_depths')).toBe(true);
    for (const m of BUILTIN_MAPS) {
      expect(m.vehicles.length).toBeGreaterThanOrEqual(4);
      expect(m.vehicles.some((v) => v.kind === 'skybike'), `${m.id} skybike spawn`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// 2. Raider climbs ramps and decks
// ---------------------------------------------------------------------------

describe('Raider elevation traversal', () => {
  it('drives up a broad ramp onto a high deck with pitch, rests on the deck, and reverses back down', () => {
    // Low edge at z=+6, high edge at z=-6. Deck top 4 spans z in [-26, -6].
    const ramp: MapRampDef = { id: 'climb', x: 0, z: 0, width: 8, length: 12, rise: 4, dir: '-z', baseY: 0, style: 'concrete' };
    const deck = platform('high-deck', 0, -16, 12, 20, 4);
    const map = testMap({
      colliders: [deck],
      ramps: [ramp],
      vehicles: [{ id: 'v-raider', x: 0, z: 8, yaw: 0, kind: 'raider' }],
      halfSize: 80,
    });
    const { match, internals, t0 } = makePlayingMatch(map);
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'v-raider');

    let maxPitch = 0;
    let reached = false;
    for (let i = 0; i < 160; i++) {
      sendInput(match, a, { forward: 1, yaw: v.yaw });
      t.t += 33;
      match.step(t.t);
      if (Number.isFinite(v.pitch)) maxPitch = Math.max(maxPitch, Math.abs(v.pitch));
      if (v.z <= -9.5 || !a.vehicleId) {
        reached = true;
        break;
      }
    }
    expect(reached, 'Raider did not reach the upper deck').toBe(true);
    expect(a.vehicleId).toBe('v-raider');
    expect(v.z, 'should be past the deck high edge').toBeLessThan(-8);
    expect(v.y, 'deck height').toBeGreaterThan(3.55);
    expect(v.y, 'deck height').toBeLessThan(4.45);
    expect(maxPitch, 'Raider should pitch on the ramp').toBeGreaterThan(0.06);
    expect(Number.isFinite(v.y) && Number.isFinite(v.vy)).toBe(true);

    const snap = match.buildSnapshot('a');
    const vs = snap.vehicles.find((sv) => sv.id === 'v-raider');
    expect(vs).toBeTruthy();
    expect(vs!.kind).toBe('raider');
    expect(vs!.y).toBeCloseTo(v.y, 2);
    expect(Number.isFinite(vs!.vy) && Number.isFinite(vs!.pitch)).toBe(true);
    expect(vs!.maxHealth).toBe(VEHICLE_MAX_HEALTH);

    // Rest on the deck without falling through.
    hold(match, t, a, 250, { yaw: v.yaw });
    expect(v.y).toBeGreaterThan(3.55);
    expect(v.y).toBeLessThan(4.45);

    // Reverse back down the ramp to the ground.
    let descended = false;
    for (let i = 0; i < 140; i++) {
      sendInput(match, a, { forward: -1, yaw: v.yaw });
      t.t += 33;
      match.step(t.t);
      if (v.z > 4.5 && v.y < 1.0) {
        descended = true;
        break;
      }
    }
    expect(descended, 'Raider did not descend the ramp').toBe(true);
    expect(v.y).toBeGreaterThan(-0.05);
    expect(v.y).toBeLessThan(1.0);
    expect(Number.isFinite(v.x) && Number.isFinite(v.z)).toBe(true);
  });

  it('does not stall at the ramp lip at low throttle or when restarting near the top', () => {
    const ramp: MapRampDef = { id: 'climb', x: 0, z: 0, width: 8, length: 12, rise: 4, dir: '-z', baseY: 0, style: 'concrete' };
    const deck = platform('high-deck', 0, -16, 12, 20, 4);
    const map = testMap({
      colliders: [deck],
      ramps: [ramp],
      vehicles: [{ id: 'v-raider', x: 0, z: 8, yaw: 0, kind: 'raider' }],
      halfSize: 80,
    });
    const { match, internals, t0 } = makePlayingMatch(map);
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'v-raider');

    // Slow, partial throttle reaches the deck without getting caught on the lip.
    let slowReached = false;
    for (let i = 0; i < 420; i++) {
      sendInput(match, a, { forward: 0.28, yaw: v.yaw });
      t.t += 33;
      match.step(t.t);
      if (v.z <= -8.5) {
        slowReached = true;
        break;
      }
    }
    expect(slowReached, 'Raider at low throttle stuck at ramp/deck lip').toBe(true);
    expect(v.y, 'low-throttle deck height').toBeGreaterThan(3.55);

    // Stop near the top of the ramp, then restart at full throttle.
    let backOnRamp = false;
    for (let i = 0; i < 240; i++) {
      sendInput(match, a, { forward: -1, yaw: v.yaw });
      t.t += 33;
      match.step(t.t);
      if (v.z >= -5.5 && v.z <= -3.4) {
        backOnRamp = true;
        break;
      }
    }
    expect(backOnRamp, 'Raider did not return onto the upper ramp').toBe(true);
    hold(match, t, a, 700, { yaw: v.yaw });
    let restarted = false;
    for (let i = 0; i < 200; i++) {
      sendInput(match, a, { forward: 1, yaw: v.yaw });
      t.t += 33;
      match.step(t.t);
      if (v.z <= -9.0) {
        restarted = true;
        break;
      }
    }
    expect(restarted, 'Raider stalled at the lip after stopping near the ramp top').toBe(true);
    expect(v.y).toBeGreaterThan(3.55);
  });

  it('climbs the first Umbra Depths ramp at low throttle without lip stall', () => {
    const base = getBuiltinMap('umbra_depths')!;
    const map: MapDef = {
      ...base,
      vehicles: [{ id: 'v-probe', x: -43, z: 60, yaw: -Math.PI / 2, kind: 'raider' }],
    };
    const { match, internals, t0 } = makePlayingMatch(map);
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'v-probe');
    let reached = false;
    for (let i = 0; i < 520; i++) {
      sendInput(match, a, { forward: 0.28, yaw: v.yaw });
      t.t += 33;
      match.step(t.t);
      if (v.x >= -26) {
        reached = true;
        break;
      }
    }
    expect(reached, 'Raider at low throttle stuck on the first mega-map lip').toBe(true);
    expect(v.y).toBeGreaterThan(3.0);
    expect(v.y).toBeLessThan(4.0);
  });
});

// ---------------------------------------------------------------------------
// 3. Skybike hover, climb, descent, flight
// ---------------------------------------------------------------------------

describe('Skybike hover and flight', () => {
  it('spawns hovering, climbs with jump, holds altitude, descends with crouch, and flies forward', () => {
    const map = testMap({
      vehicles: [
        { id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' },
        { id: 'v-tank', x: 35, z: 0, yaw: 0 },
      ],
      halfSize: 120,
    });
    const { match, internals, t0 } = makePlayingMatch(map);

    const initial = match.buildSnapshot('a');
    const bikeSnap = initial.vehicles.find((v) => v.id === 'v-bike');
    const tankSnap = initial.vehicles.find((v) => v.id === 'v-tank');
    expect(bikeSnap).toBeTruthy();
    expect(tankSnap).toBeTruthy();
    expect(bikeSnap!.kind).toBe('skybike');
    expect(tankSnap!.kind).toBe('raider');
    expect(bikeSnap!.maxHealth).toBe(SKYBIKE_MAX_HEALTH);
    expect(tankSnap!.maxHealth).toBe(VEHICLE_MAX_HEALTH);
    expect(bikeSnap!.y).toBeGreaterThan(0.5);
    expect(bikeSnap!.y).toBeLessThan(3);
    expect(Math.abs(tankSnap!.y)).toBeLessThan(0.2);
    expect(Number.isFinite(bikeSnap!.vy) && Number.isFinite(bikeSnap!.pitch)).toBe(true);

    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'v-bike');

    // Hover stays above ground when idle.
    hold(match, t, a, 450, { yaw: v.yaw });
    expect(v.y).toBeGreaterThan(0.5);
    expect(v.y).toBeLessThan(3);
    const hoverY = v.y;

    // Jump input ascends steadily.
    hold(match, t, a, 1600, { jump: true, yaw: v.yaw });
    const peakY = v.y;
    expect(peakY, 'Skybike must gain real altitude').toBeGreaterThan(hoverY + 2.5);
    expect(peakY).toBeLessThan(SKYBIKE_MAX_ALTITUDE + 2);
    expect(Number.isFinite(v.vy)).toBe(true);

    const airSnap = match.buildSnapshot('a').vehicles.find((sv) => sv.id === 'v-bike');
    expect(airSnap).toBeTruthy();
    expect(airSnap!.kind).toBe('skybike');
    expect(airSnap!.y).toBeCloseTo(v.y, 2);
    expect(Number.isFinite(airSnap!.vy) && Number.isFinite(airSnap!.pitch)).toBe(true);

    // Releasing jump must hold altitude after a short coast, not sink back to hover.
    hold(match, t, a, 1200, { yaw: v.yaw });
    const heldY = v.y;
    expect(heldY, 'Skybike should coast up, not drop, after releasing jump').toBeGreaterThanOrEqual(peakY - 0.2);
    expect(Math.abs(v.vy), 'vertical speed should settle toward zero').toBeLessThan(0.8);
    hold(match, t, a, 1200, { yaw: v.yaw });
    expect(v.y, 'Skybike must hold altitude after releasing jump').toBeGreaterThan(heldY - 0.5);
    expect(v.y, 'Skybike must hold altitude after releasing jump').toBeLessThan(heldY + 0.5);
    expect(v.y, 'Skybike must stay well above hover height').toBeGreaterThan(hoverY + 2.5);
    expect(Math.abs(v.vy), 'vertical speed should stay near zero while holding altitude').toBeLessThan(0.5);

    // Holding crouch descends all the way to the ground and lands.
    hold(match, t, a, 1900, { crouch: true, yaw: v.yaw });
    expect(v.y, 'Skybike must descend with crouch').toBeLessThan(heldY - 2.5);
    expect(v.y, 'Holding crouch must bring the Skybike down to the ground').toBeGreaterThanOrEqual(-0.01);
    expect(v.y, 'Skybike must land on the ground instead of stopping at hover height').toBeLessThanOrEqual(0.05);
    expect(Math.abs(v.vy), 'Landed Skybike vertical speed must be zero').toBeLessThan(0.2);

    // Forward flight covers ground while staying airborne.
    const z0 = v.z;
    hold(match, t, a, 700, { jump: true, yaw: v.yaw });
    hold(match, t, a, 1200, { forward: 1, jump: true, yaw: v.yaw });
    expect(v.z, 'Skybike flight should move forward (-Z)').toBeLessThan(z0 - 4);
    expect(v.y, 'Skybike should fly while moving').toBeGreaterThan(2.5);
    expect(Number.isFinite(v.x) && Number.isFinite(v.z) && Number.isFinite(v.y)).toBe(true);
  });

  it('turbo-boosts with Shift (zoom) and forward throttle, then returns to normal speed', () => {
    const map = testMap({
      vehicles: [{ id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' }],
      halfSize: 200,
    });
    const { match, internals, t0 } = makePlayingMatch(map);
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'v-bike');

    // Shift alone (no forward throttle) must not boost or creep.
    hold(match, t, a, 500, { zoom: true, yaw: v.yaw });
    expect(v.speed).toBeLessThan(1);
    expect(v.boost).toBe(0);

    // Normal forward speed stays under the boost cap.
    hold(match, t, a, 2600, { forward: 1, yaw: v.yaw });
    expect(v.speed).toBeGreaterThan(SKYBIKE_SPEED - 1);
    expect(v.speed).toBeLessThanOrEqual(SKYBIKE_SPEED + 0.6);
    expect(v.boost).toBe(0);

    // Shift + W boosts to the turbo cap and fills the boost meter.
    hold(match, t, a, 2200, { forward: 1, zoom: true, yaw: v.yaw });
    expect(v.speed).toBeGreaterThan(SKYBIKE_SPEED + 3);
    expect(v.speed).toBeLessThanOrEqual(SKYBIKE_BOOST_SPEED + 0.6);
    expect(v.boost).toBeGreaterThan(0.85);
    expect(v.pitch).toBeGreaterThan(0.03);

    // Releasing Shift drops the boost meter and speed back to normal.
    hold(match, t, a, 1500, { forward: 1, yaw: v.yaw });
    expect(v.boost).toBeLessThan(0.2);
    expect(v.speed).toBeLessThanOrEqual(SKYBIKE_SPEED + 1);
    expect(Number.isFinite(v.x) && Number.isFinite(v.z) && Number.isFinite(v.y)).toBe(true);

    // Space ascends; it must not act as the Skybike boost.
    hold(match, t, a, 600, { forward: 1, jump: true, zoom: false, yaw: v.yaw });
    expect(v.boost).toBe(0);
    expect(v.vy).toBeGreaterThan(1);
  });

  it('includes the seated rider in the Skybike hit box and drops wrecked bikes', () => {
    const map = testMap({
      vehicles: [{ id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' }],
      halfSize: 120,
    });
    const { match, internals, t0 } = makePlayingMatch(map);
    const a = internals.players.get('a')!;
    const v = internals.vehicles.get('v-bike')!;
    // Aim above the bike hull at rider chest height (v.y + 2.45).
    const riderHit = (internals as any).traceHitscan(
      a, [0, v.y + 2.45, 8], [0, 0, -1], 30, t0, 10, 1, 'pulse',
    );
    expect(riderHit.connected, 'shots at the seated rider must hit the Skybike').toBe(true);
    expect(riderHit.targetId).toBe('v-bike');

    // A bike destroyed high in the air must fall instead of hanging frozen.
    v.y = 12;
    v.vy = 0;
    (internals as any).destroyVehicle(v, null, t0);
    const t = { t: t0 };
    hold(match, t, a, 1600, { yaw: 0 });
    expect(v.y, 'destroyed airborne Skybike should fall').toBeLessThan(1.0);
    expect(Number.isFinite(v.y)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. Skybike seeking missiles and Raider cannon regression
// ---------------------------------------------------------------------------

function combatMap(vehicle: MapDef['vehicles'][number]): MapDef {
  return testMap({ vehicles: [vehicle], halfSize: 120 });
}

function shotEvents(match: Match): Extract<GameEvent, { type: 'shot' }>[] {
  return match.events.filter((e): e is Extract<GameEvent, { type: 'shot' }> => e.type === 'shot' && e.playerId === 'a');
}

describe('Skybike missile lock and Raider cannon regression', () => {
  it('keeps the Raider single-barrel cannon and does not double its shot events', () => {
    const raider = makePlayingMatch(combatMap({ id: 'v-raider', x: 0, z: 0, yaw: 0, kind: 'raider' }));
    const t = { t: raider.t0 };
    const { a, v } = enterVehicle(raider.match, raider.internals, t, 'v-raider');
    const b = placePlayer(raider.internals, 'b', 0, -10, Math.PI);
    b.respawnProtectUntil = 0;

    raider.match.clearEvents();
    for (let i = 0; i < 9; i++) {
      sendInput(raider.match, a, { fire: true, yaw: v.yaw, pitch: -0.07 });
      t.t += 33;
      raider.match.step(t.t);
    }
    const shots = shotEvents(raider.match);
    expect(shots.length, 'Raider should still fire its single cannon').toBeGreaterThanOrEqual(1);
    expect(new Set(shots.map((s) => `${s.origin[0].toFixed(2)}:${s.origin[1].toFixed(2)}:${s.origin[2].toFixed(2)}`)).size).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 5. Presentation wiring
// ---------------------------------------------------------------------------

describe('Skybike presentation wiring', () => {
  it('adds a Skybike model and wires it into the renderer and HUD', () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
    const models = read('src/game/models.ts');
    const engine = read('src/game/engine.ts');
    const hud = read('src/game/hud.ts');
    expect(models).toMatch(/export function createSkybikeModel\s*\(/);
    expect(engine).toContain('createSkybikeModel');
    expect(engine.toLowerCase()).toContain('skybike');
    expect(hud.toUpperCase()).toContain('SKYBIKE');
    expect(hud).toContain('data-ref="vehAlt"');
    expect(hud).toContain('data-ref="vehFlight"');
    expect(hud).toContain('vehicleAltitude');
    expect(hud).toContain('vehicleVerticalSpeed');
    expect(engine).toContain('info.vehicleAltitude = veh?.y ?? 0;');
    expect(engine).toContain('info.vehicleVerticalSpeed = veh?.vy ?? 0;');
    const readme = read('README.md');
    expect(readme).toContain('Skybike flight controls');
    expect(readme).toContain('`Shift` boosts only the Skybike; the Raider boosts with `Space`.');
    expect(readme).toContain('six climbable levels');
    const modal = read('src/app/Modals.tsx');
    expect(modal).toContain("['SHIFT (SKYBIKE)', 'Boost · ground vehicles boost with SPACE']");
    expect(modal).toContain('ascend in Skybike');
    const css = read('src/game/game.css');
    expect(css).toContain('.bu-hud.skybike .bu-veh-flight { display: flex; }');
    expect(models).toContain('boostGlows');
    expect(engine).toContain('boostJet');
    expect(hud).toContain("'TURBO'");
    expect(css).toContain('.bu-hud.turbo');
    const effects = read('src/game/effects.ts');
    expect(hud.toLowerCase()).toContain('missile');
    expect(engine.toLowerCase()).toContain('missile');
    expect(effects.toLowerCase()).toContain('missile');
    expect(readme.toLowerCase()).toContain('missile');
    expect(modal.toLowerCase()).toContain('missile');
  });
});
