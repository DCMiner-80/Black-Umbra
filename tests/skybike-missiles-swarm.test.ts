// Skybike seeking dual missiles, auto-lock, altitude hold and presentation wiring.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import {
  COUNTDOWN_MS,
  SKYBIKE_HOVER_HEIGHT,
  SKYBIKE_MISSILE_DAMAGE,
  SKYBIKE_MISSILE_FIRE_INTERVAL,
  SKYBIKE_MISSILE_LIFETIME_MS,
  SKYBIKE_MISSILE_LOCK_RANGE,
  SKYBIKE_MISSILE_MUZZLE_SPACING,
  SKYBIKE_MISSILE_ORIGIN_HEIGHT,
  SKYBIKE_MISSILE_SPEED,
  SKYBIKE_MISSILE_SPLASH_RADIUS,
  SKYBIKE_MISSILE_TURN_RATE,
  SKYBIKE_NOSE_EXTENT,
} from '../shared/weapons';
import type { GameEvent, MapDef, PlayerInput, ProjectileSnapshot, VehicleSnapshot } from '../shared/types';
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

type MissileEvent = Extract<GameEvent, { type: 'missile' }>;
type ExplosionEvent = Extract<GameEvent, { type: 'explosion' }>;

function testMap(opts: { vehicles?: MapDef['vehicles']; halfSize?: number; colliders?: MapDef['colliders'] } = {}): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'skybike_missile_swarm_test',
    name: 'Skybike Missile Swarm Test',
    halfSize: opts.halfSize ?? 120,
    colliders: opts.colliders ?? [],
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -20]] },
    vehicles: opts.vehicles ?? [{ id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' }],
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: -20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0], [0, 10]],
  };
}

function makePlayingMatch(map: MapDef) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'skybike-missile-swarm', settings, map, seeds: SEEDS });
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
  p.respawnProtectUntil = 0;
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

function enterSkybike(mini?: Partial<MapDef>) {
  const { match, internals, t0 } = makePlayingMatch({
    ...testMap({
      vehicles: [{ id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' }],
      halfSize: mini?.halfSize,
    }),
    ...mini,
  });
  const t = { t: t0 };
  const v = internals.vehicles.get('v-bike')!;
  const a = placePlayer(internals, 'a', v.x + 2, v.z, v.yaw);
  sendInput(match, a, { interact: true, yaw: v.yaw });
  hold(match, t, a, 80, { yaw: v.yaw });
  expect(a.vehicleId, 'failed to enter Skybike').toBe('v-bike');
  expect(v.driverId).toBe('a');
  return { match, internals, t, a, v };
}

function missileLaunches(match: Match): MissileEvent[] {
  return match.events.filter((e): e is MissileEvent => e.type === 'missile' && e.playerId === 'a');
}

function findBike(snapshot: ReturnType<Match['buildSnapshot']>): VehicleSnapshot {
  const bike = snapshot.vehicles.find((v) => v.id === 'v-bike');
  expect(bike, 'Skybike missing from snapshot').toBeTruthy();
  return bike!;
}

function findMissile(snapshot: ReturnType<Match['buildSnapshot']>): ProjectileSnapshot | undefined {
  return snapshot.projectiles.find((p) => p.kind === 'missile' && p.ownerId === 'a');
}

describe('Skybike seeking dual missile contract', () => {
  it('uses the agreed missile tuning values', () => {
    expect(SKYBIKE_MISSILE_FIRE_INTERVAL).toBe(0.7);
    expect(SKYBIKE_MISSILE_DAMAGE).toBe(60);
    expect(SKYBIKE_MISSILE_SPLASH_RADIUS).toBe(3.4);
    expect(SKYBIKE_MISSILE_SPEED).toBe(42);
    expect(SKYBIKE_MISSILE_TURN_RATE).toBe(3.2);
    expect(SKYBIKE_MISSILE_LOCK_RANGE).toBe(80);
    expect(SKYBIKE_MISSILE_LIFETIME_MS).toBe(5000);
    expect(SKYBIKE_MISSILE_MUZZLE_SPACING).toBe(0.5);
    expect(SKYBIKE_MISSILE_ORIGIN_HEIGHT).toBe(0.82);
  });

  it('auto-locks a nearby enemy on the Skybike snapshot and clears the lock out of range', () => {
    const { match, internals, t, a, v } = enterSkybike();
    placePlayer(internals, 'b', 12, -18, Math.PI);
    hold(match, t, a, 140, { yaw: v.yaw });

    const locked = findBike(match.buildSnapshot('a'));
    expect(locked.lockTargetId, 'Skybike should auto-lock the nearest enemy').toBe('b');

    placePlayer(internals, 'b', 0, -112, Math.PI);
    hold(match, t, a, 140, { yaw: v.yaw });
    const cleared = findBike(match.buildSnapshot('a'));
    expect(cleared.lockTargetId ?? null, 'lock must clear beyond lock range').toBeNull();
  });

  it('fires one missile at a time from alternating left and right pods, unlimited', () => {
    const { match, internals, t, a, v } = enterSkybike();
    const b = placePlayer(internals, 'b', 0, -42, Math.PI);
    const ammoBefore = a.ammo;
    const secondaryBefore = a.secondaryAmmo;

    match.clearEvents();
    hold(match, t, a, 1550, { fire: true, yaw: v.yaw, pitch: 0 });
    const firstBurst = missileLaunches(match);
    expect(firstBurst.length, 'several missiles should launch over 1.55 seconds').toBeGreaterThanOrEqual(2);
    expect(firstBurst.length, 'missiles must launch one at a time, not in twin-gun pairs').toBeLessThanOrEqual(3);
    expect(firstBurst[0].targetId, 'missiles should carry the auto-locked enemy id').toBe('b');
    expect(firstBurst[0].origin[1], 'missile origin should use the elevated pod height').toBeGreaterThan(v.y + 0.4);

    const xs = firstBurst.map((ev) => ev.origin[0]);
    expect(Math.sign(xs[0]), 'first missile should come from one pod').not.toBe(Math.sign(xs[1]));
    expect(Math.abs(xs[0] - xs[1]), 'left and right pods should be separated').toBeGreaterThanOrEqual(SKYBIKE_MISSILE_MUZZLE_SPACING * 1.5);

    // Keep holding fire: ammo is unlimited and launches continue.
    const beforeMore = firstBurst.length;
    hold(match, t, a, 2500, { fire: true, yaw: v.yaw, pitch: 0 });
    const allLaunches = missileLaunches(match);
    expect(allLaunches.length, 'holding fire must keep launching missiles').toBeGreaterThanOrEqual(beforeMore + 3);
    expect(a.ammo, 'Skybike missiles must not use the operator ammo').toBe(ammoBefore);
    expect(a.secondaryAmmo, 'Skybike missiles must not use secondary ammo').toBe(secondaryBefore);
    expect(b.alive || b.deaths > 0 || b.shield + b.health < 140).toBe(true);
  });

  it('homes a forward-fired missile into an offset locked enemy and explodes with missile splash', () => {
    const { match, internals, t, a, v } = enterSkybike();
    const b = placePlayer(internals, 'b', 12, -18, Math.PI);
    const before = b.shield + b.health;

    match.clearEvents();
    hold(match, t, a, 40, { fire: true, yaw: v.yaw, pitch: 0 });
    const launches = missileLaunches(match);
    expect(launches.length, 'one trigger tick should launch one missile').toBe(1);
    expect(launches[0].targetId).toBe('b');

    const launched = findMissile(match.buildSnapshot('a'));
    expect(launched, 'missile should exist in the snapshot').toBeTruthy();
    expect(launched!.kind).toBe('missile');
    expect(launched!.targetId, 'missile snapshot should expose its locked target').toBe('b');
    const initialVx = launched!.vx;
    expect(Math.abs(initialVx), 'missile starts forward, not snapped directly at the offset target').toBeLessThan(SKYBIKE_MISSILE_SPEED * 0.4);
    expect(launched!.vz, 'missile should fly forward first').toBeLessThan(-10);

    let curvedTowardTarget = false;
    let maxVx = initialVx;
    for (let i = 0; i < 90; i++) {
      sendInput(match, a, { yaw: v.yaw, pitch: 0 });
      t.t += 33;
      match.step(t.t);
      const live = findMissile(match.buildSnapshot('a'));
      if (live) {
        maxVx = Math.max(maxVx, live.vx);
        if (live.vx > initialVx + 3) curvedTowardTarget = true;
      }
      if (!b.alive) break;
    }

    expect(maxVx, 'missile should gain lateral speed toward the locked target').toBeGreaterThan(initialVx + 4);
    expect(curvedTowardTarget, 'missile must curve toward the locked opponent').toBe(true);
    expect(b.shield + b.health, 'homing missile should damage the locked opponent').toBeLessThan(before);

    const explosions = match.events.filter((e): e is ExplosionEvent => e.type === 'explosion' && e.kind === 'missile');
    expect(explosions.length, 'missile should push a missile explosion event').toBeGreaterThanOrEqual(1);
    expect(explosions[0].radius).toBeCloseTo(SKYBIKE_MISSILE_SPLASH_RADIUS, 2);
    expect(explosions[0].ownerId).toBe('a');
  });

  it('launches forward safely without a lock target', () => {
    const { match, internals, t, a, v } = enterSkybike();
    placePlayer(internals, 'b', 0, -112, Math.PI);
    hold(match, t, a, 140, { yaw: v.yaw });
    expect(findBike(match.buildSnapshot('a')).lockTargetId ?? null).toBeNull();

    match.clearEvents();
    hold(match, t, a, 40, { fire: true, yaw: v.yaw, pitch: 0 });
    const launches = missileLaunches(match);
    expect(launches.length).toBe(1);
    expect(launches[0].targetId ?? null).toBeNull();

    const missile = findMissile(match.buildSnapshot('a'));
    expect(missile, 'unlocked missile should still spawn').toBeTruthy();
    expect(missile!.targetId ?? null).toBeNull();
    expect(Math.abs(missile!.vx)).toBeLessThan(1);
    expect(missile!.vz).toBeLessThan(-5);
    const startZ = missile!.z;

    hold(match, t, a, 500, { yaw: v.yaw });
    const stillFlying = match.buildSnapshot('a').projectiles.find((p) => p.kind === 'missile' && p.id === missile!.id);
    expect(stillFlying, 'unlocked missile should survive a short flight in open air').toBeTruthy();
    expect(stillFlying!.z).toBeLessThan(startZ);
    expect(Math.abs(stillFlying!.x)).toBeLessThan(5);
    expect(match.events.some((e) => e.type === 'explosion' && e.kind === 'missile')).toBe(false);
  });

  it('does not damage the firing rider or Skybike with their own missile splash', () => {
    const { match, internals, t, a, v } = enterSkybike();
    const b = placePlayer(internals, 'b', v.x + 2, v.z, Math.PI);
    const riderBefore = a.shield + a.health;
    const hullBefore = v.hull;
    const enemyBefore = b.shield + b.health;

    (match as any).applyBlast(
      v.x + 1,
      v.y + 1,
      v.z,
      'a',
      'alpha',
      SKYBIKE_MISSILE_SPLASH_RADIUS,
      SKYBIKE_MISSILE_DAMAGE,
      'missile',
      t.t,
      false,
    );

    expect(a.shield + a.health, 'own missile blast must not hurt the rider').toBe(riderBefore);
    expect(v.hull, 'own missile blast must not hurt the Skybike').toBe(hullBefore);
    expect(b.shield + b.health, 'missile blast should still hurt a nearby enemy').toBeLessThan(enemyBefore);
  });

  it('keeps the long fork tips out of walls', () => {
    const wall = { id: 'fork-test-wall', pos: [0, 1.5, -8] as [number, number, number], size: [12, 3, 1] as [number, number, number], style: 'wall' as const };
    const { match, t, a, v } = enterSkybike({ colliders: [wall] });

    hold(match, t, a, 2600, { forward: 1, yaw: v.yaw });

    const wallFaceZ = wall.pos[2] + wall.size[2] / 2; // near face at z = -7.5
    const tipZ = v.z - SKYBIKE_NOSE_EXTENT;
    expect(tipZ, 'fork tips must not pass through the wall face').toBeGreaterThanOrEqual(wallFaceZ - 0.06);
    expect(v.z, 'bike must reach and press against the wall').toBeLessThan(wallFaceZ + SKYBIKE_NOSE_EXTENT + 0.8);
    expect(Number.isFinite(v.z) && Number.isFinite(v.y)).toBe(true);
  });

  it('passes a side wall that a single oversized circle would block', () => {
    const sideWall = { id: 'fork-side-wall', pos: [-2.2, 1.5, 0] as [number, number, number], size: [1, 3, 12] as [number, number, number], style: 'wall' as const };
    const { match, t, a, v } = enterSkybike({ colliders: [sideWall] });

    hold(match, t, a, 2000, { forward: 1, yaw: v.yaw });

    expect(v.z, 'bike should fly past the side wall, not stop as if the body were 3 m wide').toBeLessThan(-12);
    expect(Math.abs(v.x), 'bike should stay beside the wall').toBeLessThan(0.2);
  });

  it('places the rider outside the fork footprint when only a front exit is clear', () => {
    const { match, v } = enterSkybike();
    match.map.colliders.push(
      { id: 'exit-side-right', pos: [2, 1.5, 0], size: [1.4, 3, 2], style: 'wall' },
      { id: 'exit-side-left', pos: [-2, 1.5, 0], size: [1.4, 3, 2], style: 'wall' },
      { id: 'exit-rear', pos: [0, 1.5, 2.35], size: [2, 3, 1], style: 'wall' },
    );

    const spot = (match as any).vehicleExitSpot(v);
    expect(spot.z, 'front exit spot must clear the long forks').toBeLessThanOrEqual(-(SKYBIKE_NOSE_EXTENT + 0.35));
    expect(Math.abs(spot.x), 'front exit should stay on the bike centerline').toBeLessThan(0.5);
  });

  it('turns a missile around toward an enemy directly behind it', () => {
    const { match, internals, t, a, v } = enterSkybike();
    const b = placePlayer(internals, 'b', 0, 14, 0);
    hold(match, t, a, 140, { yaw: v.yaw });
    const proj = { x: 0, y: 0.8, z: 0, vx: 0, vy: 0, vz: -SKYBIKE_MISSILE_SPEED };
    let reversed = false;
    for (let i = 0; i < 45; i++) {
      (match as any).steerMissile(proj, b, 0.033);
      expect(Number.isFinite(proj.vx) && Number.isFinite(proj.vy) && Number.isFinite(proj.vz)).toBe(true);
      expect(Math.hypot(proj.vx, proj.vy, proj.vz)).toBeGreaterThan(10);
      if (proj.vz > 0) reversed = true;
    }
    expect(reversed, '180-degree homing must turn the missile toward the target').toBe(true);
    expect(proj.vz, 'homing should end up pointing back toward the rear target').toBeGreaterThan(10);
  });
});

describe('Skybike altitude hold and missile presentation wiring', () => {
  it('holds its altitude after takeoff until the rider presses crouch', () => {
    const { match, internals, t, a, v } = enterSkybike();
    placePlayer(internals, 'b', 0, -40, Math.PI);

    hold(match, t, a, 450, { yaw: v.yaw });
    const hoverY = v.y;
    expect(hoverY).toBeGreaterThan(0.5);
    expect(hoverY).toBeLessThan(3);

    hold(match, t, a, 1600, { jump: true, yaw: v.yaw });
    const peakY = v.y;
    expect(peakY, 'Skybike must gain real altitude').toBeGreaterThan(hoverY + 2.5);
    expect(peakY).toBeLessThan(45);

    hold(match, t, a, 1200, { yaw: v.yaw });
    const heldY = v.y;
    expect(heldY, 'Skybike should not drop after releasing jump').toBeGreaterThanOrEqual(peakY - 0.2);
    expect(Math.abs(v.vy), 'vertical speed should settle while holding').toBeLessThan(0.8);
    hold(match, t, a, 900, { yaw: v.yaw });
    expect(v.y, 'Skybike must stay at the same altitude with no vertical input').toBeGreaterThan(heldY - 0.5);
    expect(v.y, 'Skybike must stay at the same altitude with no vertical input').toBeLessThan(heldY + 0.5);
    expect(v.y).toBeGreaterThan(hoverY + 2.5);
    expect(Math.abs(v.vy)).toBeLessThan(0.5);

    hold(match, t, a, 1900, { crouch: true, yaw: v.yaw });
    expect(v.y, 'crouch must descend the Skybike').toBeLessThan(heldY - 2.5);
    expect(v.y, 'holding crouch must bring the Skybike down to the ground').toBeGreaterThanOrEqual(-0.01);
    expect(v.y, 'Skybike must land on the ground instead of stopping at hover height').toBeLessThanOrEqual(0.05);
    expect(Math.abs(v.vy), 'landed Skybike vertical speed must be zero').toBeLessThan(0.2);
    expect(Number.isFinite(v.x) && Number.isFinite(v.z) && Number.isFinite(v.y)).toBe(true);
  });

  it('wires the speeder-bike model cues, missile events, HUD hint and docs', () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
    const models = read('src/game/models.ts');
    const modelStart = models.indexOf('export function createSkybikeModel');
    expect(modelStart).toBeGreaterThan(-1);
    const skybikeModel = models.slice(modelStart).toLowerCase();
    expect(
      skybikeModel,
      'Skybike model should include missile / ochre speeder-bike redesign cues',
    ).toMatch(/missile|ochre|\btan\b/i);
    expect(
      skybikeModel,
      'Skybike model should include long-fork / saddle / skirt speeder-bike cues',
    ).toMatch(/fork|prong|prow|mandible|tan|ochre|saddle|skirt|speeder/i);

    const engine = read('src/game/engine.ts');
    const effects = read('src/game/effects.ts');
    const hud = read('src/game/hud.ts');
    const readme = read('README.md');
    const modal = read('src/app/Modals.tsx');

    expect(engine, 'engine should handle missile launch events').toMatch(/case\s+'missile'/);
    expect(effects.toLowerCase(), 'effects should render missile projectiles').toContain('missile');
    expect(hud.toLowerCase(), 'HUD should mention seeking missiles').toContain('missile');
    expect(readme.toLowerCase(), 'README should describe the seeking missile Skybike').toMatch(/seeking|homing/);
    expect(readme.toLowerCase()).toContain('missile');
    expect(modal.toLowerCase(), 'How to Play should mention Skybike missiles').toContain('missile');
  });
});
