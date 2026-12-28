// Server-side regression swarm for the Goliath and Prowler vehicle kinds.
import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { BUILTIN_MAPS, defaultSettingsForMode, resolveMap } from '../shared/maps';
import {
  COUNTDOWN_MS,
  GOLIATH_BOOST_SPEED,
  GOLIATH_CANNON_DAMAGE,
  GOLIATH_CANNON_FIRE_RATE,
  GOLIATH_MAX_HEALTH,
  GOLIATH_RADIUS,
  GOLIATH_SEAT_HEIGHT,
  GOLIATH_SPEED,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  PROWLER_BOOST_SPEED,
  PROWLER_CANNON_DAMAGE,
  PROWLER_CANNON_FIRE_RATE,
  PROWLER_MAX_HEALTH,
  PROWLER_RADIUS,
  PROWLER_SEAT_HEIGHT,
  PROWLER_SPEED,
  VEHICLE_BOOST_SPEED,
  VEHICLE_COLLISION_HEIGHT,
  VEHICLE_MAX_HEALTH,
  VEHICLE_RADIUS,
  VEHICLE_SEAT_HEIGHT,
  VEHICLE_SPEED,
  VEHICLE_SPECS,
  WEAPONS,
  normalizeVehicleKind,
} from '../shared/weapons';
import { circleFreeAtHeight, resolveCircleVsCollidersAtHeight } from '../shared/collision';
import type { GameEvent, MapCollider, MapDef, PlayerInput, VehicleKind } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;
type ShotEvent = Extract<GameEvent, { type: 'shot' }>;
type HitEvent = Extract<GameEvent, { type: 'hit' }>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, Record<string, any>>;
  destroyVehicle: (v: Record<string, any>, attacker: AnyPlayer | null, now: number) => void;
}

function testMap(
  vehicles: MapDef['vehicles'],
  colliders: MapCollider[] = [],
  halfSize = 80,
): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'vehicle_kinds_test',
    name: 'Vehicle Kinds Test',
    halfSize,
    colliders,
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, 20]] },
    vehicles,
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: 20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0]],
  };
}

function makePlayingMatch(vehicles: MapDef['vehicles'], colliders: MapCollider[] = [], halfSize = 80) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 300, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'vehicle-kinds', settings, map: testMap(vehicles, colliders, halfSize), seeds: SEEDS });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + COUNTDOWN_MS + 10);
  const start = match.startedAt!;
  match.step(start + 1);
  return { match, internals, t0: start + 1 };
}

function placePlayer(internals: MatchInternals, id: string, x: number, z: number, yaw: number) {
  const p = internals.players.get(id)!;
  p.x = x;
  p.y = 0;
  p.z = z;
  p.yaw = yaw;
  p.pitch = 0;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.onGround = true;
  p.move.x = x;
  p.move.y = 0;
  p.move.z = z;
  p.move.vx = 0;
  p.move.vy = 0;
  p.move.vz = 0;
  p.move.onGround = true;
  p.vehicleId = null;
  p.respawnProtectUntil = 0;
  return p;
}

let seq = 0;
function sendInput(match: Match, p: AnyPlayer, patch: Partial<PlayerInput> = {}) {
  match.handleInput(p.id, {
    ...EMPTY_INPUT,
    seq: ++seq,
    yaw: p.vehicleId ? (patch.yaw ?? p.input.yaw ?? p.yaw) : p.yaw,
    pitch: p.pitch,
    ...patch,
  });
}

/** Hold an input for ms while re-sending at 30 Hz like the real client. */
function hold(match: Match, t: { t: number }, p: AnyPlayer, ms: number, patch: Partial<PlayerInput>, step = 50) {
  const end = t.t + ms;
  while (t.t < end) {
    sendInput(match, p, patch);
    t.t += step;
    match.step(t.t);
    if (match.phase !== 'playing') break;
  }
  return t.t;
}

function shotsBy(match: Match, playerId: string): ShotEvent[] {
  return match.events.filter((e): e is ShotEvent => e.type === 'shot' && e.playerId === playerId);
}

describe('vehicle roster specs (Goliath and Prowler)', () => {
  it('defines six distinct kinds and keeps Raider and Skybike legacy values', () => {
    const kinds: VehicleKind[] = ['raider', 'skybike', 'goliath', 'prowler', 'tank', 'gunship'];
    expect(Object.keys(VEHICLE_SPECS).sort()).toEqual([...kinds].sort());
    const names = new Set<string>();
    for (const kind of kinds) {
      const spec = VEHICLE_SPECS[kind];
      expect(spec.kind).toBe(kind);
      expect(spec.name.length).toBeGreaterThan(2);
      expect(spec.className.length).toBeGreaterThan(4);
      names.add(spec.name);
      expect(spec.maxHealth).toBeGreaterThan(0);
      expect(spec.collisionHeight).toBeGreaterThan(1);
      expect(spec.speed).toBeGreaterThan(0);
      expect(spec.boostSpeed).toBeGreaterThan(spec.speed);
      expect(spec.radius).toBeGreaterThan(0.5);
      expect(spec.camera.distance).toBeGreaterThan(3);
      expect(spec.camera.height).toBeGreaterThan(1);
      if (spec.flying && spec.kind === 'skybike') {
        expect(spec.cannon).toBeNull();
      } else {
        expect(spec.cannon).not.toBeNull();
        expect(spec.cannon!.damage).toBeGreaterThan(0);
        expect(spec.cannon!.fireRate).toBeGreaterThan(0);
        expect(spec.camera.bank).toBeGreaterThanOrEqual(0);
      }
    }
    expect(names.size).toBe(6);

    const raider = VEHICLE_SPECS.raider;
    expect(raider.flying).toBe(false);
    expect(raider.maxHealth).toBe(VEHICLE_MAX_HEALTH);
    expect(raider.speed).toBe(VEHICLE_SPEED);
    expect(raider.boostSpeed).toBe(VEHICLE_BOOST_SPEED);
    expect(raider.radius).toBe(VEHICLE_RADIUS);
    expect(raider.collisionHeight).toBe(VEHICLE_COLLISION_HEIGHT);
    expect(raider.seatHeight).toBe(VEHICLE_SEAT_HEIGHT);
    expect(raider.cannon).toMatchObject({
      fireRate: WEAPONS.turret.fireRate,
      damage: WEAPONS.turret.damage,
      spreadHip: WEAPONS.turret.spreadHip,
      spreadZoom: WEAPONS.turret.spreadZoom,
      range: WEAPONS.turret.range,
    });
    expect(VEHICLE_SPECS.skybike.flying).toBe(true);
    expect(VEHICLE_SPECS.skybike.cannon).toBeNull();
  });

  it('makes Goliath a slow, heavy hitter and Prowler a fast, light raider', () => {
    const raider = VEHICLE_SPECS.raider;
    const goliath = VEHICLE_SPECS.goliath;
    const prowler = VEHICLE_SPECS.prowler;

    expect(goliath.flying).toBe(false);
    expect(goliath.name).toBe('GOLIATH');
    expect(goliath.maxHealth).toBe(GOLIATH_MAX_HEALTH);
    expect(goliath.maxHealth).toBeGreaterThan(raider.maxHealth);
    expect(goliath.speed).toBe(GOLIATH_SPEED);
    expect(goliath.speed).toBeLessThan(raider.speed);
    expect(goliath.boostSpeed).toBe(GOLIATH_BOOST_SPEED);
    expect(goliath.boostSpeed).toBeLessThan(raider.boostSpeed);
    expect(goliath.radius).toBe(GOLIATH_RADIUS);
    expect(goliath.radius).toBeGreaterThan(raider.radius);
    expect(goliath.seatHeight).toBe(GOLIATH_SEAT_HEIGHT);
    expect(goliath.hitHalfExtent).toBeGreaterThan(raider.hitHalfExtent);
    expect(goliath.hitHeight).toBeGreaterThan(raider.hitHeight);
    expect(goliath.ramMultiplier).toBeGreaterThan(1);
    expect(goliath.cannon!.damage).toBe(GOLIATH_CANNON_DAMAGE);
    expect(goliath.cannon!.damage).toBeGreaterThan(raider.cannon!.damage * 4);
    expect(goliath.cannon!.fireRate).toBe(GOLIATH_CANNON_FIRE_RATE);
    expect(goliath.cannon!.fireRate).toBeLessThan(raider.cannon!.fireRate);

    expect(prowler.flying).toBe(false);
    expect(prowler.name).toBe('PROWLER');
    expect(prowler.maxHealth).toBe(PROWLER_MAX_HEALTH);
    expect(prowler.maxHealth).toBeLessThan(raider.maxHealth);
    expect(prowler.speed).toBe(PROWLER_SPEED);
    expect(prowler.speed).toBeGreaterThan(raider.speed);
    expect(prowler.boostSpeed).toBe(PROWLER_BOOST_SPEED);
    expect(prowler.boostSpeed).toBeGreaterThan(raider.boostSpeed);
    expect(prowler.radius).toBe(PROWLER_RADIUS);
    expect(prowler.radius).toBeLessThan(raider.radius);
    expect(prowler.seatHeight).toBe(PROWLER_SEAT_HEIGHT);
    expect(prowler.ramMultiplier).toBeLessThan(1);
    expect(prowler.cannon!.fireRate).toBeCloseTo(PROWLER_CANNON_FIRE_RATE, 5);
    expect(prowler.cannon!.damage).toBe(PROWLER_CANNON_DAMAGE);

    // Ground hulls must fit the same tunnel ceilings as the Raider.
    expect(VEHICLE_SPECS.goliath.collisionHeight).toBeLessThanOrEqual(VEHICLE_COLLISION_HEIGHT);
    expect(VEHICLE_SPECS.prowler.collisionHeight).toBeLessThanOrEqual(VEHICLE_COLLISION_HEIGHT);
  });

  it('normalizes unknown or missing kinds to raider', () => {
    expect(normalizeVehicleKind('raider')).toBe('raider');
    expect(normalizeVehicleKind('skybike')).toBe('skybike');
    expect(normalizeVehicleKind('goliath')).toBe('goliath');
    expect(normalizeVehicleKind('prowler')).toBe('prowler');
    expect(normalizeVehicleKind('tank')).toBe('tank');
    expect(normalizeVehicleKind('gunship')).toBe('gunship');
    expect(normalizeVehicleKind('helicopter')).toBe('raider');
    expect(normalizeVehicleKind(undefined)).toBe('raider');
    expect(normalizeVehicleKind(null)).toBe('raider');
    expect(normalizeVehicleKind(42)).toBe('raider');
  });
});

describe('Goliath and Prowler spawn, handling and weapons', () => {
  for (const kind of ['goliath', 'prowler'] as const) {
    const spec = VEHICLE_SPECS[kind];

    it(`${spec.name} spawns with spec health, enters, drives, boosts and exits`, () => {
      // A long wall beside the lane forces the driver to step out on the clear side.
      const colliders: MapCollider[] = [{ id: 'side-wall', pos: [3.8, 2, -20], size: [4, 4, 120], style: 'wall' }];
      const { match, internals, t0 } = makePlayingMatch([{ id: 'v-a', x: 0, z: 0, yaw: 0, kind }], colliders);
      const snap = match.buildSnapshot('a');
      expect(snap.vehicles).toHaveLength(1);
      expect(snap.vehicles[0]).toMatchObject({ id: 'v-a', kind, maxHealth: spec.maxHealth, health: spec.maxHealth });

      const t = { t: t0 };
      const a = placePlayer(internals, 'a', -2.5, 0, 0);
      sendInput(match, a, { interact: true });
      hold(match, t, a, 60, {});
      const v = internals.vehicles.get('v-a')!;
      expect(a.vehicleId).toBe('v-a');
      expect(v.driverId).toBe('a');
      expect(a.y).toBeCloseTo(spec.seatHeight, 5);
      expect(v.y).toBeCloseTo(0, 3);

      // Forward drive reaches near top speed and moves along -Z.
      hold(match, t, a, 1400, { forward: 1, yaw: v.yaw });
      expect(v.speed).toBeGreaterThan(spec.speed * 0.8);
      expect(v.speed).toBeLessThanOrEqual(spec.speed + 0.05);
      expect(v.z).toBeLessThan(-4);

      // Ground vehicles boost with Space (jump input), not Shift.
      hold(match, t, a, 1400, { forward: 1, jump: true, yaw: v.yaw });
      expect(v.speed).toBeGreaterThan(spec.speed + 1);
      expect(v.speed).toBeLessThanOrEqual(spec.boostSpeed + 0.15);
      expect(v.boost).toBeGreaterThan(0.1);

      // Exit places the driver in free space, clear of the hull and the side wall.
      match.clearEvents();
      sendInput(match, a, { interact: true, yaw: v.yaw });
      hold(match, t, a, 80, { yaw: v.yaw });
      expect(a.vehicleId).toBeNull();
      expect(v.driverId).toBeNull();
      expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
      expect(Math.abs(a.x), 'exit x in bounds').toBeLessThanOrEqual(80 - PLAYER_RADIUS);
      expect(Math.abs(a.z), 'exit z in bounds').toBeLessThanOrEqual(80 - PLAYER_RADIUS);
      expect(Math.hypot(a.x - v.x, a.z - v.z), 'exit spot clears the hull').toBeGreaterThan(spec.radius + 0.2);
      expect(
        circleFreeAtHeight(a.x, a.z, PLAYER_RADIUS, a.y, PLAYER_HEIGHT, 80, colliders),
        'exit spot is collision-free at ground height',
      ).toBe(true);
    });

    it(`${spec.name} fires its cannon with spec cadence, origin and damage`, () => {
      const { match, internals, t0 } = makePlayingMatch([{ id: 'v-a', x: 0, z: 0, yaw: 0, kind }]);
      const t = { t: t0 };
      const a = placePlayer(internals, 'a', 2.5, 0, 0);
      const enemy = placePlayer(internals, 'b', 0, -6, 0);
      sendInput(match, a, { interact: true });
      hold(match, t, a, 60, {});
      const v = internals.vehicles.get('v-a')!;
      expect(a.vehicleId).toBe('v-a');

      const pitch = kind === 'goliath' ? -0.15 : -0.02;
      match.clearEvents();
      sendInput(match, a, { fire: true, yaw: 0, pitch });
      t.t += 40;
      match.step(t.t);

      const shots = shotsBy(match, 'a');
      expect(shots.length, 'first trigger pull fires one shot').toBe(1);
      expect(shots[0].weapon).toBe('turret');
      expect(shots[0].origin[1]).toBeCloseTo(spec.seatHeight + spec.cannon!.originHeight, 2);
      expect(shots[0].hit).toBe(true);

      const hits = match.events.filter((e): e is HitEvent => e.type === 'hit' && e.by === 'a' && e.target === 'b');
      expect(hits.length, 'shot lands on the target ahead').toBe(1);
      expect(hits[0].damage).toBeCloseTo(spec.cannon!.damage, 1);
      const totalLost = 70 - enemy.shield + (70 - enemy.health);
      expect(totalLost).toBeCloseTo(spec.cannon!.damage, 1);

      // Hold the trigger: Goliath's slow cannon stays quiet, Prowler's repeaters fire again quickly.
      match.clearEvents();
      hold(match, t, a, 350, { fire: true, yaw: 0, pitch });
      const extra = shotsBy(match, 'a').length;
      if (kind === 'goliath') {
        expect(extra, 'Goliath cannon waits for its 1 s cycle').toBe(0);
        hold(match, t, a, 750, { fire: true, yaw: 0, pitch });
        expect(shotsBy(match, 'a').length, 'Goliath fires again after its cycle').toBe(1);
      } else {
        expect(extra, 'Prowler repeaters keep firing while held').toBeGreaterThanOrEqual(1);
        expect(extra).toBeLessThanOrEqual(4);
      }
      expect(v.kind).toBe(kind);
    });

    it(`${spec.name} survives a 3.4 m tunnel clearance drive`, () => {
      const roof: MapCollider = { id: 'roof', pos: [0, 4.0, 0], size: [8, 1.2, 24], style: 'tunnel' };
      expect(circleFreeAtHeight(0, 0, spec.radius, 0, spec.collisionHeight, 80, [roof])).toBe(true);
      const { match, internals, t0 } = makePlayingMatch([{ id: 'v-a', x: 0, z: 16, yaw: 0, kind }], [roof]);
      const t = { t: t0 };
      const a = placePlayer(internals, 'a', 2.5, 16, 0);
      sendInput(match, a, { interact: true });
      hold(match, t, a, 60, {});
      const v = internals.vehicles.get('v-a')!;
      expect(a.vehicleId).toBe('v-a');
      hold(match, t, a, 4200, { forward: 1, yaw: v.yaw });
      expect(v.z, 'drove under the roof and out the far side').toBeLessThan(-12);
      expect(v.y).toBeLessThan(0.05);
      expect(v.speed).toBeGreaterThan(spec.speed * 0.85);
    });
  }

  it('destroying a driven Goliath rescues the driver into free space and resets the wreck', () => {
    const colliders: MapCollider[] = [{ id: 'side-wall', pos: [3.8, 2, -20], size: [4, 4, 120], style: 'wall' }];
    const { match, internals, t0 } = makePlayingMatch([{ id: 'v-a', x: 0, z: 0, yaw: 0, kind: 'goliath' }], colliders);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', -2.5, 0, 0);
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    const v = internals.vehicles.get('v-a')!;
    expect(a.vehicleId).toBe('v-a');
    hold(match, t, a, 900, { forward: 1, yaw: v.yaw });
    expect(v.speed).toBeGreaterThan(2);

    match.clearEvents();
    internals.destroyVehicle(v, null, t.t);

    expect(a.vehicleId).toBeNull();
    expect(v.driverId).toBeNull();
    expect(v.destroyedAt).not.toBeNull();
    expect(v.health).toBe(0);
    expect(v.speed).toBe(0);
    expect(v.vx).toBe(0);
    expect(v.vz).toBe(0);
    expect(v.boost).toBe(0);
    expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
    expect(Math.abs(a.x), 'rescued driver x in bounds').toBeLessThanOrEqual(80 - PLAYER_RADIUS);
    expect(Math.abs(a.z), 'rescued driver z in bounds').toBeLessThanOrEqual(80 - PLAYER_RADIUS);
    expect(Math.hypot(a.x - v.x, a.z - v.z), 'rescued driver clears the wreck hull').toBeGreaterThan(GOLIATH_RADIUS + 0.2);
    expect(
      circleFreeAtHeight(a.x, a.z, PLAYER_RADIUS, a.y, PLAYER_HEIGHT, 80, colliders),
      'rescued driver is collision-free at ground height',
    ).toBe(true);
    expect(a.alive).toBe(true);
    expect(a.onGround).toBe(true);
    // White-box rescue removes the driver from the wreck without leaving it stranded inside.
    expect(a.move.x).toBe(a.x);
    expect(a.move.z).toBe(a.z);
    expect(match.events.some((e) => e.type === 'vehicle' && e.action === 'destroyed' && e.vehicleId === 'v-a')).toBe(true);
  });

  it('Goliath ram hits much harder than a Prowler ram', () => {
    const run = (kind: 'goliath' | 'prowler') => {
      const { match, internals, t0 } = makePlayingMatch([{ id: 'v-a', x: 0, z: 0, yaw: 0, kind }]);
      const t = { t: t0 };
      const a = placePlayer(internals, 'a', 2.5, 0, 0);
      const victim = placePlayer(internals, 'b', 0, -10, 0);
      sendInput(match, a, { interact: true });
      hold(match, t, a, 60, {});
      const v = internals.vehicles.get('v-a')!;
      hold(match, t, a, 1900, { forward: 1, yaw: v.yaw });
      return {
        lost: 70 - victim.shield + (70 - victim.health),
        shield: victim.shield,
        health: victim.health,
        z: v.z,
      };
    };
    const g = run('goliath');
    const p = run('prowler');
    expect(g.z).toBeLessThan(-10);
    expect(p.z).toBeLessThan(-10);
    expect(g.lost).toBeGreaterThan(80);
    expect(g.shield).toBe(0);
    expect(g.health).toBeLessThan(70);
    expect(p.lost).toBeGreaterThan(40);
    expect(p.lost).toBeLessThan(70);
    expect(p.shield).toBeGreaterThan(0);
    expect(p.health).toBe(70);
    expect(g.lost).toBeGreaterThan(p.lost + 20);
  });

  it('spawns legacy or unknown vehicle kinds safely as Raiders', () => {
    const vehicles: MapDef['vehicles'] = [
      { id: 'v-legacy', x: 0, z: 0, yaw: 0, kind: 'helicopter' as unknown as VehicleKind },
      { id: 'v-missing', x: 10, z: 0, yaw: 0 },
      { id: 'v-goliath', x: -10, z: 0, yaw: 0, kind: 'goliath' },
    ];
    const { match, internals } = makePlayingMatch(vehicles);
    const snap = match.buildSnapshot('a');
    const byId = new Map(snap.vehicles.map((v) => [v.id, v]));
    expect(byId.get('v-legacy')).toMatchObject({ kind: 'raider', maxHealth: VEHICLE_MAX_HEALTH });
    expect(byId.get('v-missing')).toMatchObject({ kind: 'raider', maxHealth: VEHICLE_MAX_HEALTH });
    expect(byId.get('v-goliath')).toMatchObject({ kind: 'goliath', maxHealth: GOLIATH_MAX_HEALTH });
    expect(internals.vehicles.get('v-legacy')!.kind).toBe('raider');
    expect(internals.vehicles.get('v-goliath')!.kind).toBe('goliath');
  });
});

describe('built-in maps with Goliath and Prowler spawns', () => {
  it('every built-in map initializes its vehicle snaps with spec kind and full health', () => {
    for (const map of BUILTIN_MAPS) {
      const settings = { ...defaultSettingsForMode('slayer'), mapId: map.id };
      const match = new Match({ roomId: `kinds-${map.id}`, settings, map, seeds: SEEDS });
      const snap = match.buildSnapshot('a');
      expect(snap.vehicles.length, `${map.id} vehicle count`).toBe(map.vehicles.length);
      for (const sv of snap.vehicles) {
        const expected = VEHICLE_SPECS[normalizeVehicleKind(sv.kind)];
        expect(expected.kind, `${map.id} ${sv.id} kind`).toBe(sv.kind);
        expect(sv.maxHealth, `${map.id} ${sv.id} maxHealth`).toBe(expected.maxHealth);
        expect(sv.health, `${map.id} ${sv.id} health`).toBe(expected.maxHealth);
      }
    }
  });

  it('includes at least one Goliath and one Prowler spawn with clear spawn space and lane', () => {
    for (const kind of ['goliath', 'prowler'] as const) {
      const spec = VEHICLE_SPECS[kind];
      const spawns = BUILTIN_MAPS.flatMap((map) =>
        map.vehicles.filter((v) => v.kind === kind).map((v) => ({ map, v })),
      );
      expect(spawns.length, `${kind} spawns across built-in maps`).toBeGreaterThanOrEqual(1);
      for (const { map, v } of spawns) {
        const label = `${map.id} ${v.id} (${kind})`;
        expect(Math.abs(v.x), `${label} x bounds`).toBeLessThanOrEqual(map.halfSize - spec.radius);
        expect(Math.abs(v.z), `${label} z bounds`).toBeLessThanOrEqual(map.halfSize - spec.radius);
        expect(
          circleFreeAtHeight(v.x, v.z, spec.radius, 0, spec.collisionHeight, map.halfSize, map.colliders),
          `${label} spawn clearance`,
        ).toBe(true);
        const fx = -Math.sin(v.yaw);
        const fz = -Math.cos(v.yaw);
        for (let d = 1; d <= 12; d += 0.5) {
          const hit = resolveCircleVsCollidersAtHeight(
            v.x + fx * d,
            v.z + fz * d,
            spec.radius,
            0,
            spec.collisionHeight,
            map.colliders,
          );
          expect(hit.hit, `${label} forward lane blocked at ${d.toFixed(1)} m`).toBe(false);
        }
      }
    }
  });
});
