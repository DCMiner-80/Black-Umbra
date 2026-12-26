import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import {
  COUNTDOWN_MS,
  VEHICLE_BOOST_ACCEL,
  VEHICLE_BOOST_SPEED,
  VEHICLE_BRAKE,
  VEHICLE_COLLISION_SCRUB,
  VEHICLE_RADIUS,
  VEHICLE_SPEED,
} from '../shared/weapons';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import type { MapCollider, MapDef, PlayerInput } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, Record<string, any>>;
}

function box(id: string, x: number, z: number, w: number, h: number, d: number, y?: number): MapCollider {
  return { id, pos: [x, y ?? h / 2, z], size: [w, h, d] };
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function testMap(colliders: MapCollider[] = [], halfSize = 400, vehicles: MapDef['vehicles'] = [{ id: 'v-a', x: 0, z: 0, yaw: 0 }]): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'vehicle_steering_test',
    name: 'Vehicle Steering Test',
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

function makePlayingMatch(colliders: MapCollider[] = [], halfSize = 400, vehicles?: MapDef['vehicles']) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'vehicle-steering', settings, map: testMap(colliders, halfSize, vehicles), seeds: SEEDS });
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

function enterVehicle(match: Match, internals: MatchInternals, t: { t: number }) {
  const a = placePlayer(internals, 'a', 2, 0, 0);
  const v = internals.vehicles.get('v-a')!;
  sendInput(match, a, { interact: true });
  hold(match, t, a, 60, {});
  expect(a.vehicleId).toBe('v-a');
  expect(v.driverId).toBe('a');
  return { a, v };
}

function expectFiniteVehicle(v: Record<string, any>, keys = ['x', 'z', 'yaw', 'vx', 'vz', 'speed', 'steer', 'yawVel', 'boost']): void {
  for (const key of keys) {
    expect(Number.isFinite(v[key]), `${key}=${v[key]}`).toBe(true);
  }
}

describe('vehicle mouse steering and handling stability', () => {
  it('uses analog steer as the steering command and overrides strafe when present', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 300, { forward: 1 });

    const yaw0 = v.yaw;
    hold(match, t, a, 600, { forward: 1, strafe: -1, steer: 1 });
    const rightTurn = wrap(v.yaw - yaw0);
    expect(v.steer).toBeGreaterThan(0.75);
    expect(rightTurn).toBeLessThan(-0.2);
    expectFiniteVehicle(v);

    const yaw1 = v.yaw;
    hold(match, t, a, 600, { forward: 1, strafe: 1, steer: -1 });
    const leftTurn = wrap(v.yaw - yaw1);
    expect(v.steer).toBeLessThan(-0.5);
    expect(leftTurn).toBeGreaterThan(0.15);
    expectFiniteVehicle(v);
  });

  it('falls back to strafe when steer is omitted and clamps out-of-range steer', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 300, { forward: 1 });

    const yaw0 = v.yaw;
    hold(match, t, a, 600, { forward: 1, strafe: 1 });
    expect('steer' in a.input).toBe(false);
    expect(v.steer).toBeGreaterThan(0.75);
    expect(wrap(v.yaw - yaw0)).toBeLessThan(-0.2);

    hold(match, t, a, 300, { forward: 1, steer: 9 });
    expect(v.steer).toBeLessThanOrEqual(1);
    expect(v.steer).toBeGreaterThan(0.9);
    expectFiniteVehicle(v);
  });

  it('smooths steering into turns and self-centers cleanly', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 300, { forward: 1 });

    const yaw0 = v.yaw;
    sendInput(match, a, { forward: 1, steer: 1 });
    t.t += 50;
    match.step(t.t);
    // Steering ramps in instead of snapping to full lock in one tick.
    expect(v.steer).toBeGreaterThan(0.2);
    expect(v.steer).toBeLessThan(0.7);
    expect(Math.abs(wrap(v.yaw - yaw0))).toBeLessThan(0.08);

    hold(match, t, a, 700, { forward: 1, steer: 1 });
    expect(v.steer).toBeGreaterThan(0.85);
    expect(wrap(v.yaw - yaw0)).toBeLessThan(-0.15);

    hold(match, t, a, 700, { forward: 1, steer: 0 });
    expect(Math.abs(v.steer)).toBeLessThan(0.05);
    const settledYaw = v.yaw;
    hold(match, t, a, 400, { forward: 1, steer: 0 });
    expect(Math.abs(wrap(v.yaw - settledYaw))).toBeLessThan(0.04);
    expectFiniteVehicle(v);
  });

  it('resets steering on stale input timeout', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 600, { forward: 1, steer: 1 });
    const steerBefore = v.steer;
    expect(steerBefore).toBeGreaterThan(0.7);

    // Stop sending input beyond the 300 ms server timeout.
    t.t += 350;
    match.step(t.t);
    expect(a.input.steer).toBe(0);
    expect(a.input.forward).toBe(0);
    expect(v.steer).toBeLessThan(steerBefore);
    expect(v.steer).toBeGreaterThanOrEqual(0);

    for (let i = 0; i < 20; i++) {
      t.t += 50;
      match.step(t.t);
    }
    expect(Math.abs(v.steer)).toBeLessThan(0.05);
    expectFiniteVehicle(v);
  });

  it('brakes smoothly before reversing from forward throttle', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 1200, { forward: 1 });
    const forwardSpeed = v.speed;
    expect(forwardSpeed).toBeGreaterThan(5);

    sendInput(match, a, { forward: -1 });
    t.t += 50;
    match.step(t.t);
    // One tick of reverse throttle brakes first; it must not snap to reverse speed.
    expect(v.speed).toBeGreaterThan(0);
    const drop = forwardSpeed - v.speed;
    expect(drop).toBeGreaterThan(0.4);
    expect(drop).toBeLessThan(VEHICLE_BRAKE * 0.05 + 0.05);

    hold(match, t, a, 2500, { forward: -1 });
    expect(v.speed).toBeLessThan(-3);
    expect(v.speed).toBeGreaterThanOrEqual(-VEHICLE_SPEED - 0.1);
    expectFiniteVehicle(v);
  });

  it('accelerates smoothly to the boost cap and tapers boost after release', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    let maxSpeed = 0;
    let maxDelta = 0;
    let prevSpeed = 0;
    for (let i = 0; i < 44; i++) {
      sendInput(match, a, { forward: 1, jump: true });
      t.t += 50;
      match.step(t.t);
      const delta = Math.abs(v.speed - prevSpeed);
      maxDelta = Math.max(maxDelta, delta);
      prevSpeed = v.speed;
      maxSpeed = Math.max(maxSpeed, v.speed);
      expectFiniteVehicle(v);
    }
    expect(maxSpeed).toBeGreaterThan(VEHICLE_SPEED + 2);
    expect(maxSpeed).toBeLessThanOrEqual(VEHICLE_BOOST_SPEED + 0.05);
    expect(maxDelta).toBeLessThanOrEqual(VEHICLE_BOOST_ACCEL * 0.05 + 0.05);
    const peakBoost = v.boost;
    expect(peakBoost).toBeGreaterThan(0.5);

    hold(match, t, a, 700, { forward: 1 });
    expect(v.boost).toBeLessThan(peakBoost);
    expect(v.speed).toBeLessThanOrEqual(VEHICLE_SPEED + 0.05);
    expectFiniteVehicle(v);
  });

  it('slides along a wall under steering without passing through or spinning out', () => {
    const colliders = [box('wall', 0, -5, 40, 4, 2)];
    const { match, internals, t0 } = makePlayingMatch(colliders);
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    let minZ = Infinity;
    let maxX = -Infinity;
    let prevSpeed = 0;
    let maxDelta = 0;
    for (let i = 0; i < 60; i++) {
      sendInput(match, a, { forward: 1, steer: 1 });
      t.t += 50;
      match.step(t.t);
      expectFiniteVehicle(v);
      expect(Math.abs(v.yaw)).toBeLessThanOrEqual(Math.PI + 1e-6);
      expect(v.speed).toBeLessThanOrEqual(VEHICLE_BOOST_SPEED + 0.05);
      expect(v.speed).toBeGreaterThanOrEqual(-VEHICLE_SPEED - 0.1);
      maxDelta = Math.max(maxDelta, Math.abs(v.speed - prevSpeed));
      prevSpeed = v.speed;
      minZ = Math.min(minZ, v.z);
      maxX = Math.max(maxX, v.x);
    }
    // Wall near face is z=-4; radius keeps the center at z >= -2.55.
    expect(minZ).toBeGreaterThanOrEqual(-4 + VEHICLE_RADIUS - 0.06);
    expect(maxX).toBeGreaterThan(1);
    expect(maxDelta).toBeLessThanOrEqual(VEHICLE_COLLISION_SCRUB * 0.05 + 0.01);
    expectFiniteVehicle(v);
  });

  it('scrubs speed gradually on a head-on wall hit without bouncing or passing through', () => {
    // Wall near face is z=-20; the Raider center must stop at z >= -18.55.
    const stopZ = -20 + VEHICLE_RADIUS;
    const colliders = [box('wall', 0, -21, 30, 4, 2)];
    const { match, internals, t0 } = makePlayingMatch(colliders);
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    let contactTicks = 0;
    let maxDelta = 0;
    let prevSpeed = 0;
    let maxSpeedBeforeContact = 0;
    for (let i = 0; i < 80; i++) {
      sendInput(match, a, { forward: 1 });
      t.t += 50;
      match.step(t.t);
      expectFiniteVehicle(v);
      const gap = v.z - stopZ;
      if (gap < 0.12) {
        contactTicks++;
        expect(gap).toBeGreaterThanOrEqual(-0.06);
        // No bounce backwards while holding throttle into the wall.
        expect(v.speed).toBeGreaterThanOrEqual(-0.05);
      } else {
        maxSpeedBeforeContact = Math.max(maxSpeedBeforeContact, v.speed);
      }
      maxDelta = Math.max(maxDelta, Math.abs(v.speed - prevSpeed));
      prevSpeed = v.speed;
    }
    expect(maxSpeedBeforeContact).toBeGreaterThan(10);
    expect(contactTicks).toBeGreaterThan(8);
    expect(v.z).toBeGreaterThanOrEqual(stopZ - 0.06);
    expect(Math.abs(v.speed)).toBeLessThan(2);
    expect(maxDelta).toBeLessThanOrEqual(VEHICLE_COLLISION_SCRUB * 0.05 + 0.01);
    expectFiniteVehicle(v);
  });

  it('flips steering direction while reversing', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 1600, { forward: -1 });
    expect(v.speed).toBeLessThan(-3);
    expect(v.yawVel).toBeCloseTo(0, 1);

    const yaw0 = v.yaw;
    hold(match, t, a, 700, { forward: -1, steer: 1 });
    // Forward steer +1 turns right (negative yaw); in reverse the nose must turn left.
    expect(wrap(v.yaw - yaw0)).toBeGreaterThan(0.1);
    expect(v.yawVel).toBeGreaterThan(0.05);
    expectFiniteVehicle(v);
  });

  it('keeps hull steering separate from validated driver aim input and reports yaw rate', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    const hullYaw0 = v.yaw;
    hold(match, t, a, 700, { forward: 1, steer: 0.6, yaw: 2.4, pitch: 0.35 });
    // Hull turns from steer alone; aim input drives the driver row, not the hull.
    expect(wrap(v.yaw - hullYaw0)).toBeLessThan(-0.15);
    expect(a.yaw).toBeCloseTo(2.4, 6);
    expect(a.pitch).toBeCloseTo(0.35, 6);
    const snap = match.buildSnapshot('a');
    expect(snap.vehicles[0].steer).toBeCloseTo(Math.round(v.steer * 100) / 100, 6);
    expect(snap.vehicles[0].steer).toBeGreaterThan(0.4);
    expect(snap.vehicles[0].yawVel).toBeCloseTo(Math.round(v.yawVel * 100) / 100, 6);
    expect(Math.abs(snap.vehicles[0].yawVel)).toBeGreaterThan(0.05);
    expectFiniteVehicle(snap.vehicles[0]);

    // Let steering and yaw rate settle, then change aim only: the hull must not yaw.
    hold(match, t, a, 600, { forward: 1, steer: 0, yaw: 2.4, pitch: 0.35 });
    const settledHullYaw = v.yaw;
    hold(match, t, a, 400, { forward: 1, steer: 0, yaw: -1.1, pitch: -0.2 });
    expect(Math.abs(wrap(v.yaw - settledHullYaw))).toBeLessThan(0.03);
    expect(a.yaw).toBeCloseTo(-1.1, 6);
    expect(a.pitch).toBeCloseTo(-0.2, 6);
    expectFiniteVehicle(v);
  });

  it('exiting stops the driverless vehicle immediately and clears steering', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    hold(match, t, a, 1000, { forward: 1, steer: 0.5 });
    expect(Math.abs(v.speed)).toBeGreaterThan(4);
    expect(a.vehicleId).toBe('v-a');

    sendInput(match, a, { interact: true });
    hold(match, t, a, 100, {});
    expect(a.vehicleId).toBeNull();
    expect(v.driverId).toBeNull();
    expect(v.speed).toBe(0);
    expect(v.vx).toBe(0);
    expect(v.vz).toBe(0);
    expect(v.steer).toBe(0);
    expect(v.yawVel).toBe(0);
  });

  it('stays finite and bounded through a long mixed throttle, boost, brake and weave run', () => {
    const { match, internals, t0 } = makePlayingMatch();
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t);
    const phases: Array<{ patch: Partial<PlayerInput>; ms: number }> = [
      { patch: { forward: 1 }, ms: 1200 },
      { patch: { forward: 1, steer: 1, jump: true }, ms: 2000 },
      { patch: { forward: 1, steer: -0.5 }, ms: 1000 },
      { patch: { forward: -1 }, ms: 1600 },
      { patch: { forward: -1, steer: 0.8 }, ms: 1000 },
      { patch: { forward: 1, steer: -1, jump: true }, ms: 1800 },
      { patch: { steer: 0.4 }, ms: 800 },
      { patch: { forward: 1, jump: true }, ms: 1500 },
    ];
    for (const phase of phases) {
      const end = t.t + phase.ms;
      while (t.t < end) {
        sendInput(match, a, phase.patch);
        t.t += 50;
        match.step(t.t);
        expect(match.phase).toBe('playing');
        expect(a.vehicleId).toBe('v-a');
        expectFiniteVehicle(v);
        expect(v.speed).toBeGreaterThanOrEqual(-VEHICLE_SPEED - 0.1);
        expect(v.speed).toBeLessThanOrEqual(VEHICLE_BOOST_SPEED + 0.05);
        expect(Math.abs(v.steer)).toBeLessThanOrEqual(1);
        expect(v.boost).toBeGreaterThanOrEqual(0);
        expect(v.boost).toBeLessThanOrEqual(1);
        expect(Math.abs(v.x)).toBeLessThan(400);
        expect(Math.abs(v.z)).toBeLessThan(400);
      }
    }
  });
});
