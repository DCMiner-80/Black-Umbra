import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import {
  COUNTDOWN_MS,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  VEHICLE_BOOST_SPEED,
  VEHICLE_COLLISION_HEIGHT,
  VEHICLE_MAX_HEALTH,
  VEHICLE_RADIUS,
  VEHICLE_SPEED,
} from '../shared/weapons';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import type { MapCollider, MapDef, MapRampDef, PlayerInput } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';
import { circleFreeAtHeight } from '../shared/collision';

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, Record<string, any>>;
  moveCtx: Record<string, any>;
  destroyVehicle: (v: Record<string, any>, attacker: AnyPlayer | null, now: number) => void;
}

function box(id: string, x: number, z: number, w: number, h: number, d: number, y?: number): MapCollider {
  return { id, pos: [x, y ?? h / 2, z], size: [w, h, d] };
}

function testMap(
  colliders: MapCollider[] = [],
  halfSize = 80,
  vehicles: MapDef['vehicles'] = [{ id: 'v-a', x: 0, z: 0, yaw: 0 }],
  ramps: MapRampDef[] = [],
): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'vehicle_drive_test',
    name: 'Vehicle Drive Test',
    halfSize,
    colliders,
    ramps,
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, 20]] },
    vehicles,
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: 20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0]],
  };
}

function makePlayingMatch(colliders: MapCollider[] = [], halfSize = 80, vehicles?: MapDef['vehicles'], ramps: MapRampDef[] = []) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 120, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'vehicle-drive', settings, map: testMap(colliders, halfSize, vehicles, ramps), seeds: SEEDS });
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

describe('vehicle drivability', () => {
  it('enters a vehicle with E and drives forward, steers, boosts, and exits', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 2, 0, 0);
    const v = internals.vehicles.get('v-a')!;

    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    expect(v.driverId).toBe('a');

    // Forward (yaw 0 => -Z).
    hold(match, t, a, 1500, { forward: 1, yaw: v.yaw });
    expect(Math.abs(v.z)).toBeGreaterThan(8);
    expect(v.speed).toBeGreaterThan(VEHICLE_SPEED * 0.8);

    // Steer right changes yaw.
    const yawBefore = v.yaw;
    hold(match, t, a, 600, { forward: 1, strafe: 1, yaw: v.yaw });
    expect(Math.abs(v.yaw - yawBefore)).toBeGreaterThan(0.2);

    // Boost exceeds normal top speed.
    hold(match, t, a, 1000, { forward: 1, jump: true, yaw: v.yaw });
    expect(Math.abs(v.speed)).toBeGreaterThan(VEHICLE_SPEED + 1);
    expect(Math.abs(v.speed)).toBeLessThanOrEqual(VEHICLE_BOOST_SPEED + 0.5);

    // Exit with single E edge.
    sendInput(match, a, { interact: true, yaw: v.yaw });
    hold(match, t, a, 80, { yaw: v.yaw });
    expect(a.vehicleId).toBeNull();
    expect(v.driverId).toBeNull();
  });

  it('reverses with S and keeps steering at low speed', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 2, 0, 0);
    const v = internals.vehicles.get('v-a')!;
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    const z0 = v.z;
    hold(match, t, a, 1200, { forward: -1, yaw: v.yaw });
    expect(v.z - z0).toBeGreaterThan(5);
    expect(v.speed).toBeLessThan(-VEHICLE_SPEED * 0.7);
  });

  it('wall blocks the vehicle instead of passing through', () => {
    const colliders = [box('wall', 0, -14, 14, 4, 2)];
    const { match, internals, t0 } = makePlayingMatch(colliders);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 2, 0, 0);
    const v = internals.vehicles.get('v-a')!;
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    hold(match, t, a, 2000, { forward: 1, yaw: v.yaw });
    // Wall front face is at z=-13, vehicle radius 1.45 -> z must stay >= -11.55.
    expect(v.z).toBeGreaterThanOrEqual(-14 + 1 + VEHICLE_RADIUS - 0.02);
    expect(v.z).toBeLessThan(-8);
  });

  it('drives under an overhead ceiling slab but is blocked by tunnel walls', () => {
    // Tunnel: ceiling bottom at 3.0 (pos y=3.6, h=1.2), side walls flank corridor at x=+-4.5.
    const colliders = [
      box('ceiling', 0, -8, 6, 1.2, 16, 3.6),
      box('wall-l', -4.5, -8, 3, 5, 16),
      box('wall-r', 4.5, -8, 3, 5, 16),
    ];
    const { match, internals, t0 } = makePlayingMatch(colliders);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 0, 2, 0);
    const v = internals.vehicles.get('v-a')!;
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    hold(match, t, a, 1200, { forward: 1, yaw: v.yaw });
    // Corridor interior spans z in [-16, 0]; vehicle should drive through under the slab.
    expect(v.z).toBeLessThan(-6);
  });

  it('cannot enter a destroyed vehicle', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 2, 0, 0);
    const v = internals.vehicles.get('v-a')!;
    internals.destroyVehicle(v, null, t0);
    sendInput(match, a, { interact: true });
    hold(match, t, a, 100, {});
    expect(a.vehicleId).toBeNull();
    expect(v.driverId).toBeNull();
  });

  it('second player cannot take an occupied vehicle', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 2, 0, 0);
    const b = placePlayer(internals, 'b', -2, 0, 0);
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    sendInput(match, b, { interact: true });
    hold(match, t, b, 60, {});
    expect(b.vehicleId).toBeNull();
    expect(internals.vehicles.get('v-a')!.driverId).toBe('a');
  });

  it('exits to a free spot even beside a wall', () => {
    const colliders = [box('wall', 3.5, 0, 2, 4, 10)];
    const { match, internals, t0 } = makePlayingMatch(colliders);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 1, 0, 0);
    const v = internals.vehicles.get('v-a')!;
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    sendInput(match, a, { interact: true, yaw: v.yaw });
    hold(match, t, a, 80, { yaw: v.yaw });
    expect(a.vehicleId).toBeNull();
    expect(a.x).toBeLessThan(3.5 - 1);
  });

  it('builds vehicle snapshot and uses vehicle max health', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const a = placePlayer(internals, 'a', 2, 0, 0);
    sendInput(match, a, { interact: true });
    const t = { t: t0 };
    hold(match, t, a, 100, {});
    const snap = match.buildSnapshot('a');
    expect(snap.vehicles.length).toBe(1);
    expect(snap.players.find((p) => p.id === 'a')?.vehicleId).toBe('v-a');
    expect(snap.vehicles[0].maxHealth).toBe(VEHICLE_MAX_HEALTH);
  });

  it('tunnel side walls block the vehicle while the corridor stays drivable', () => {
    const colliders = [
      box('ceiling', 0, -8, 6, 1.2, 16, 3.6),
      box('wall-l', -4.5, -8, 3, 5, 16),
      box('wall-r', 4.5, -8, 3, 5, 16),
    ];
    const { match, internals, t0 } = makePlayingMatch(colliders, 80, [{ id: 'v-a', x: 0, z: -6, yaw: -Math.PI / 2 }]);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 2, -6, 0);
    const v = internals.vehicles.get('v-a')!;
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    // Forward now points +X, straight into the right wall (inner face x=3).
    hold(match, t, a, 1200, { forward: 1, yaw: v.yaw });
    expect(v.x).toBeLessThanOrEqual(3 - VEHICLE_RADIUS + 0.03);
    expect(v.x).toBeGreaterThan(0.5);
  });

  it('exits to a free spot under a tunnel ceiling', () => {
    const colliders = [
      box('ceiling', 0, -8, 8, 1.2, 16, 3.6),
      box('wall-l', -5.5, -8, 3, 5, 16),
      box('wall-r', 5.5, -8, 3, 5, 16),
    ];
    const { match, internals, t0 } = makePlayingMatch(colliders, 80, [{ id: 'v-a', x: 0, z: -8, yaw: 0 }]);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 1, -8, 0);
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    sendInput(match, a, { interact: true, yaw: 0 });
    hold(match, t, a, 80, { yaw: 0 });
    expect(a.vehicleId).toBeNull();
    expect(a.y).toBe(0);
    expect(circleFreeAtHeight(a.x, a.z, PLAYER_RADIUS, 0, PLAYER_HEIGHT, 80, colliders)).toBe(true);
    // Still under the tunnel ceiling, not teleported far away.
    expect(Math.abs(a.x)).toBeLessThan(4);
    expect(Math.abs(a.z + 8)).toBeLessThan(4);
  });

  it('destroying a driven vehicle places the driver in free space', () => {
    const colliders = [box('wall', 3.2, -8, 2, 4, 10)];
    const { match, internals, t0 } = makePlayingMatch(colliders, 80, [{ id: 'v-a', x: 0, z: -8, yaw: 0 }]);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 1, -8, 0);
    const v = internals.vehicles.get('v-a')!;
    sendInput(match, a, { interact: true });
    hold(match, t, a, 60, {});
    expect(a.vehicleId).toBe('v-a');
    internals.destroyVehicle(v, null, t.t);
    expect(a.vehicleId).toBeNull();
    expect(Number.isFinite(a.x) && Number.isFinite(a.z)).toBe(true);
    expect(circleFreeAtHeight(a.x, a.z, PLAYER_RADIUS, 0, PLAYER_HEIGHT, 80, colliders)).toBe(true);
    expect(a.x).toBeLessThan(3.2 - 1);
  });

  it('players gain height on a ramp through the match movement context', () => {
    // Low edge at z=5, high edge at z=-3; walk forward (-Z) up the slope.
    const ramp: MapRampDef = { id: 'ramp', x: 0, z: 1, width: 4, length: 8, rise: 4, dir: '-z' };
    const { match, internals, t0 } = makePlayingMatch([], 80, [{ id: 'v-a', x: 30, z: 30, yaw: 0 }], [ramp]);
    const t = { t: t0 };
    const a = placePlayer(internals, 'a', 0, 6, 0);
    hold(match, t, a, 1000, { forward: 1, yaw: 0 });
    expect(a.y).toBeGreaterThan(1.6);
    expect(a.z).toBeLessThan(2.5);
    expect(a.y).toBeLessThan(4.1);
    expect(internals.moveCtx.ramps.length).toBe(1);
  });

  it('built-in maps have open ground around every vehicle spawn', () => {
    for (const id of ['umbra_basin', 'citadel_nine', 'frostline']) {
      const map = resolveMap(id);
      expect(map.vehicles.length).toBeGreaterThanOrEqual(2);
      for (const v of map.vehicles) {
        expect(Number.isFinite(v.x) && Number.isFinite(v.z) && Number.isFinite(v.yaw)).toBe(true);
        expect(Math.abs(v.x)).toBeLessThan(map.halfSize - VEHICLE_RADIUS);
        expect(Math.abs(v.z)).toBeLessThan(map.halfSize - VEHICLE_RADIUS);
        // Spawn point must fit the Raider on the ground (overhead tunnel ceilings/decks are fine).
        expect(circleFreeAtHeight(v.x, v.z, VEHICLE_RADIUS, 0, VEHICLE_COLLISION_HEIGHT, map.halfSize, map.colliders)).toBe(true);
      }
    }
  });
});
