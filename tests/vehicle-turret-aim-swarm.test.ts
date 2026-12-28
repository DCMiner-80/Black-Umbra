// Parked turret aim: fire direction, snapshot pose, model pivots and engine wiring.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Match } from '../server/match';
import { COUNTDOWN_MS, SKYBIKE_MISSILE_SPEED, VEHICLE_SPECS, VEHICLE_TURRET_AIM_MAX_SPEED } from '../shared/weapons';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import type { GameEvent, MapDef, PlayerInput, VehicleKind, VehicleSnapshot } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
  { id: 'c', name: 'Charlie', team: 'bravo' as const, color: '#ffd166', emblem: '●', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;
type ShotEvent = Extract<GameEvent, { type: 'shot' }>;
type HitEvent = Extract<GameEvent, { type: 'hit' }>;
type MissileEvent = Extract<GameEvent, { type: 'missile' }>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, Record<string, any>>;
  destroyVehicle: (v: Record<string, any>, attacker: AnyPlayer | null, now: number) => void;
}

const KINDS: VehicleKind[] = ['raider', 'skybike', 'goliath', 'prowler'];
const GROUND_KINDS: VehicleKind[] = ['raider', 'goliath', 'prowler'];

function testMap(vehicles: MapDef['vehicles'], halfSize = 120): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'turret_aim_test',
    name: 'Turret Aim Test',
    halfSize,
    colliders: [],
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -20]] },
    vehicles,
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: -20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0]],
  };
}

function makePlayingMatch(kind: VehicleKind) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({
    roomId: 'turret-aim',
    settings,
    map: testMap([{ id: 'v-a', x: 0, z: 0, yaw: 0, kind }]),
    seeds: SEEDS,
  });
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

function enterVehicle(match: Match, internals: MatchInternals, t: { t: number }, kind: VehicleKind) {
  const v = internals.vehicles.get('v-a')!;
  const offset = kind === 'skybike' ? 2 : 2.5;
  const a = placePlayer(internals, 'a', v.x + offset, v.z, v.yaw);
  sendInput(match, a, { interact: true, yaw: v.yaw });
  hold(match, t, a, 99, { yaw: v.yaw });
  expect(a.vehicleId, `failed to enter ${kind}`).toBe('v-a');
  expect(v.driverId).toBe('a');
  return { a, v };
}

function vehicleSnapshot(match: Match, id = 'v-a'): VehicleSnapshot {
  const snap = match.buildSnapshot('a');
  const v = snap.vehicles.find((x) => x.id === id);
  expect(v, `vehicle ${id} missing from snapshot`).toBeTruthy();
  return v!;
}

function shotsBy(match: Match, playerId: string): ShotEvent[] {
  return match.events.filter((e): e is ShotEvent => e.type === 'shot' && e.playerId === playerId);
}

function hitsOn(match: Match, targetId: string): HitEvent[] {
  return match.events.filter((e): e is HitEvent => e.type === 'hit' && e.by === 'a' && e.target === targetId);
}

function missilesBy(match: Match, playerId: string): MissileEvent[] {
  return match.events.filter((e): e is MissileEvent => e.type === 'missile' && e.playerId === playerId);
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function forwardFrom(yaw: number, pitch: number): [number, number, number] {
  return [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}

describe('parked turret aim: firing direction follows the mouse aim', () => {
  for (const kind of GROUND_KINDS) {
    it(`${kind} parked with fire held shoots along the aim offset, not the hull forward`, () => {
      const { match, internals, t0 } = makePlayingMatch(kind);
      const t = { t: t0 };
      const { a, v } = enterVehicle(match, internals, t, kind);
      expect(Math.abs(v.speed)).toBeLessThan(VEHICLE_TURRET_AIM_MAX_SPEED);
      expect(v.yaw).toBeCloseTo(0, 5);

      // Side target at -X (yaw +PI/2) and a decoy ahead at -Z (hull forward yaw 0).
      placePlayer(internals, 'b', -6, 0, Math.PI / 2);
      placePlayer(internals, 'c', 0, -6, 0);

      const spec = VEHICLE_SPECS[kind];
      const aimYaw = Math.PI / 2;
      const aimPitch = kind === 'goliath' ? -0.15 : -0.02;
      match.clearEvents();
      sendInput(match, a, { fire: true, zoom: true, yaw: aimYaw, pitch: aimPitch });
      t.t += 40;
      match.step(t.t);

      const shots = shotsBy(match, 'a');
      expect(shots.length, 'parked trigger pull fires one cannon shot').toBe(1);
      expect(shots[0].weapon).toBe('turret');
      expect(shots[0].dir[0], 'shot must travel toward the side aim (-X)').toBeLessThan(-0.9);
      expect(Math.abs(shots[0].dir[2]), 'shot must not travel along hull forward (-Z)').toBeLessThan(0.15);
      expect(shots[0].origin[1]).toBeCloseTo(spec.seatHeight + spec.cannon!.originHeight, 2);
      expect(shots[0].hit, 'parked side shot should connect with the side target').toBe(true);

      const sideHits = hitsOn(match, 'b');
      expect(sideHits.length, 'shot lands on the side target').toBe(1);
      expect(sideHits[0].damage).toBeCloseTo(spec.cannon!.damage, 1);
      expect(hitsOn(match, 'c').length, 'forward decoy must not be hit').toBe(0);

      // The hull stays parked and facing forward while aim follows the mouse.
      expect(v.yaw, 'hull yaw must not change while parked').toBeCloseTo(0, 5);
      expect(v.x).toBeCloseTo(0, 3);
      expect(v.z).toBeCloseTo(0, 3);
      expect(Math.abs(v.speed)).toBeLessThan(VEHICLE_TURRET_AIM_MAX_SPEED);
      expect(a.yaw, 'driver aim yaw follows the mouse offset').toBeCloseTo(aimYaw, 3);

      const snap = vehicleSnapshot(match);
      expect(snap.turretYaw ?? 0, 'snapshot mirrors the parked aim offset').toBeCloseTo(aimYaw, 2);
      expect(snap.turretPitch ?? 0, 'snapshot mirrors the parked aim pitch').toBeCloseTo(aimPitch, 2);
    });
  }

  it('parked Skybike lock and missile launch follow the aim offset', () => {
    const { match, internals, t0 } = makePlayingMatch('skybike');
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'skybike');
    expect(Math.abs(v.speed)).toBeLessThan(VEHICLE_TURRET_AIM_MAX_SPEED);

    const aimYaw = Math.PI / 2;
    const aimPitch = 0.2;
    // Far targets outside close-lock range: one along the side aim (-X), one in front of the hull (-Z).
    placePlayer(internals, 'b', -40, 0, aimYaw);
    placePlayer(internals, 'c', 0, -40, 0);

    // Hold the parked aim offset without firing: the lock cone must follow the aim, not the hull.
    hold(match, t, a, 132, { yaw: aimYaw, pitch: aimPitch });
    const locked = vehicleSnapshot(match);
    expect(v.yaw, 'Skybike hull stays parked').toBeCloseTo(0, 5);
    expect(locked.lockTargetId, 'Skybike lock follows the parked aim cone').toBe('b');
    expect(locked.turretYaw ?? 0).toBeCloseTo(aimYaw, 2);
    expect(locked.turretPitch ?? 0).toBeCloseTo(aimPitch, 2);

    match.clearEvents();
    sendInput(match, a, { fire: true, yaw: aimYaw, pitch: aimPitch });
    t.t += 40;
    match.step(t.t);

    const launches = missilesBy(match, 'a');
    expect(launches.length, 'parked trigger pull launches one missile').toBe(1);
    expect(launches[0].targetId, 'missile locks the target inside the parked aim cone').toBe('b');
    expect(launches[0].origin[1], 'missile origin uses the elevated pod height').toBeGreaterThan(v.y + 0.4);

    const missile = match.buildSnapshot('a').projectiles.find((p) => p.kind === 'missile' && p.ownerId === 'a');
    expect(missile, 'missile should exist in the snapshot').toBeTruthy();
    const len = Math.hypot(missile!.vx, missile!.vy, missile!.vz);
    expect(len, 'missile speed stays at the shared tuning value').toBeGreaterThan(SKYBIKE_MISSILE_SPEED * 0.8);
    const expected = forwardFrom(aimYaw, aimPitch);
    const dot = (missile!.vx * expected[0] + missile!.vy * expected[1] + missile!.vz * expected[2]) / Math.max(1e-6, len);
    expect(dot, 'missile launch direction follows parked aim yaw and pitch').toBeGreaterThan(0.95);
    expect(missile!.vx, 'missile launches toward the side aim (-X), not hull forward').toBeLessThan(-SKYBIKE_MISSILE_SPEED * 0.6);
    expect(match.buildSnapshot('a').vehicles.find((x) => x.id === 'v-a')!.lockTargetId).toBe('b');
  });

  it('cancels parked turret aim as soon as throttle is held from rest', () => {
    const { match, internals, t0 } = makePlayingMatch('goliath');
    const t = { t: t0 };
    const { a, v } = enterVehicle(match, internals, t, 'goliath');
    hold(match, t, a, 66, { yaw: Math.PI / 2, pitch: 0 });
    expect(vehicleSnapshot(match).turretYaw ?? 0).toBeCloseTo(Math.PI / 2, 2);

    // One short tick of throttle: still slower than the parked threshold, but driving intent cancels turret aim.
    sendInput(match, a, { forward: 1, yaw: Math.PI / 2, pitch: 0 });
    t.t += 16;
    match.step(t.t);
    expect(Math.abs(v.speed), 'Goliath is still slow after one tick').toBeLessThan(VEHICLE_TURRET_AIM_MAX_SPEED);
    expect(vehicleSnapshot(match).turretYaw ?? 0, 'throttle input cancels parked turret aim').toBe(0);
  });
});

describe('parked turret aim: snapshot pose fields', () => {
  for (const kind of KINDS) {
    const spec = VEHICLE_SPECS[kind];

    it(`${kind} mirrors clamped parked aim, pitch and resets when moving`, () => {
      const { match, internals, t0 } = makePlayingMatch(kind);
      const t = { t: t0 };
      const { a, v } = enterVehicle(match, internals, t, kind);
      const start = vehicleSnapshot(match);
      expect(start.turretYaw ?? 0).toBe(0);
      expect(start.turretPitch ?? 0).toBe(0);

      // Dead-zone: tiny offsets snap to zero.
      hold(match, t, a, 66, { yaw: 0.01, pitch: 0.25 });
      expect(vehicleSnapshot(match).turretYaw ?? 0, 'tiny aim offsets settle to zero').toBe(0);
      expect(vehicleSnapshot(match).turretPitch ?? 0).toBeCloseTo(0.25, 2);

      // Offsets inside and beyond the traverse limit clamp to the per-kind value.
      for (const aim of [0.8, 3.0, -3.0]) {
        hold(match, t, a, 66, { yaw: aim, pitch: 0 });
        const snap = vehicleSnapshot(match);
        const expected = clamp(wrapAngle(aim), -spec.turretTraverse, spec.turretTraverse);
        expect(snap.turretYaw ?? 0, `${kind} turretYaw for aim ${aim}`).toBeCloseTo(expected, 2);
        expect(Math.abs(snap.turretYaw ?? 0), 'turret yaw stays inside the traverse limit').toBeLessThanOrEqual(spec.turretTraverse + 0.002);
        expect(v.yaw, 'hull yaw stays fixed while aiming parked').toBeCloseTo(0, 4);
      }

      // Turret pitch follows driver pitch and clamps to +-0.6.
      hold(match, t, a, 66, { yaw: v.yaw, pitch: 1.2 });
      expect(vehicleSnapshot(match).turretPitch ?? 0).toBeCloseTo(0.6, 2);
      hold(match, t, a, 66, { yaw: v.yaw, pitch: -1.2 });
      expect(vehicleSnapshot(match).turretPitch ?? 0).toBeCloseTo(-0.6, 2);
      hold(match, t, a, 66, { yaw: v.yaw, pitch: 0.3 });
      expect(vehicleSnapshot(match).turretPitch ?? 0).toBeCloseTo(0.3, 2);

      // Parked aim at +PI/2, then drive: snapshot turret yaw must return to zero.
      hold(match, t, a, 66, { yaw: Math.PI / 2, pitch: 0 });
      expect(vehicleSnapshot(match).turretYaw ?? 0).toBeCloseTo(Math.PI / 2, 2);
      hold(match, t, a, 700, { forward: 1, yaw: Math.PI / 2, pitch: 0 }, 50);
      const moving = vehicleSnapshot(match);
      expect(Math.abs(v.speed), 'vehicle must be moving').toBeGreaterThan(VEHICLE_TURRET_AIM_MAX_SPEED);
      expect(moving.turretYaw ?? 0, 'turret yaw returns to hull forward while moving').toBe(0);
    });

    it(`${kind} clears turret pose when unmanned, on re-entry and when destroyed`, () => {
      const { match, internals, t0 } = makePlayingMatch(kind);
      const t = { t: t0 };
      const { a, v } = enterVehicle(match, internals, t, kind);

      hold(match, t, a, 66, { yaw: 0.8, pitch: 0.3 });
      expect(vehicleSnapshot(match).turretYaw ?? 0).toBeCloseTo(0.8, 2);
      expect(vehicleSnapshot(match).turretPitch ?? 0).toBeCloseTo(0.3, 2);

      // Exit: unmanned vehicle clears its turret pose.
      sendInput(match, a, { interact: true, yaw: v.yaw, pitch: 0 });
      hold(match, t, a, 99, { yaw: v.yaw, pitch: 0 });
      expect(a.vehicleId, 'driver exits the vehicle').toBeNull();
      const unmanned = vehicleSnapshot(match);
      expect(unmanned.turretYaw ?? 0, 'unmanned turret yaw is zero').toBe(0);
      expect(unmanned.turretPitch ?? 0, 'unmanned turret pitch is zero').toBe(0);

      // Re-entry starts with the turret forward.
      const offset = kind === 'skybike' ? 2 : 2.5;
      placePlayer(internals, 'a', v.x + offset, v.z, v.yaw);
      sendInput(match, a, { interact: true, yaw: v.yaw, pitch: 0 });
      hold(match, t, a, 99, { yaw: v.yaw, pitch: 0 });
      expect(a.vehicleId, 'driver re-enters the vehicle').toBe('v-a');
      const reentered = vehicleSnapshot(match);
      expect(reentered.turretYaw ?? 0, 're-entry starts at turret yaw zero').toBe(0);
      expect(reentered.turretPitch ?? 0, 're-entry starts at turret pitch zero').toBe(0);

      // Destroyed vehicle clears its turret pose.
      hold(match, t, a, 66, { yaw: 0.8, pitch: 0.3 });
      expect(vehicleSnapshot(match).turretYaw ?? 0).toBeCloseTo(0.8, 2);
      internals.destroyVehicle(v, internals.players.get('b')!, t.t);
      t.t += 40;
      match.step(t.t);
      const wreck = vehicleSnapshot(match);
      expect(wreck.destroyedAt, 'vehicle is destroyed').not.toBeNull();
      expect(wreck.turretYaw ?? 0, 'destroyed turret yaw is zero').toBe(0);
      expect(wreck.turretPitch ?? 0, 'destroyed turret pitch is zero').toBe(0);
    });
  }
});

describe('parked turret aim: specs, model pivots and renderer wiring', () => {
  it('defines a shared parked threshold and sane traverse limits for all four vehicles', () => {
    expect(VEHICLE_TURRET_AIM_MAX_SPEED).toBeGreaterThan(0);
    expect(VEHICLE_TURRET_AIM_MAX_SPEED).toBeLessThanOrEqual(1);
    expect(VEHICLE_TURRET_AIM_MAX_SPEED).toBe(0.5);
    expect(VEHICLE_SPECS.raider.turretTraverse).toBeCloseTo((Math.PI * 3) / 4, 6);
    expect(VEHICLE_SPECS.skybike.turretTraverse).toBeCloseTo(Math.PI, 6);
    expect(VEHICLE_SPECS.goliath.turretTraverse).toBeCloseTo(Math.PI, 6);
    expect(VEHICLE_SPECS.prowler.turretTraverse).toBeCloseTo(Math.PI / 2, 6);
    for (const kind of KINDS) {
      expect(VEHICLE_SPECS[kind].turretTraverse, `${kind} needs a positive traverse`).toBeGreaterThan(0);
      expect(VEHICLE_SPECS[kind].turretTraverse, `${kind} traverse must stay at or below PI`).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
  });

  it('builds separate turret groups at the model pivots and wires them in the engine', () => {
    const root = process.cwd();
    const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
    const models = read('src/game/models.ts');
    const engine = read('src/game/engine.ts');
    const types = read('shared/types.ts');

    const modelBody = (name: string): string => {
      const start = models.indexOf(`export function ${name}(`);
      expect(start, `${name} must exist in models.ts`).toBeGreaterThan(-1);
      const next = models.indexOf('\nexport function ', start + 10);
      return models.slice(start, next === -1 ? undefined : next);
    };

    expect(models).toMatch(/turrets\?:\s*THREE\.Group\[\];/);
    const raider = modelBody('createRaiderModel');
    expect(raider).toContain('turret.position.set(0, 1.42, -0.42);');
    expect(raider).toContain("turret.rotation.order = 'YXZ';");
    expect(raider).toContain('mergeGroup(turret);');
    expect(raider).toMatch(/turrets:\s*\[turret\]/);

    const goliath = modelBody('createGoliathModel');
    expect(goliath).toContain('turret.position.set(0, 1.5, -0.32);');
    expect(goliath).toContain("turret.rotation.order = 'YXZ';");
    expect(goliath).toContain('mergeGroup(turret);');
    expect(goliath).toMatch(/turrets:\s*\[turret\]/);

    const prowler = modelBody('createProwlerModel');
    expect(prowler).toContain('pod.position.set(side * 0.5, 1.24, -0.92);');
    expect(prowler).toContain("pod.rotation.order = 'YXZ';");
    expect(prowler).toContain('mergeGroup(pod);');
    expect(prowler).toMatch(/return\s*\{[^}]*turrets\s*\}/);

    const skybike = modelBody('createSkybikeModel');
    expect(skybike, 'Skybike has no turret mesh groups').not.toContain('turrets');

    // Snapshot fields are optional so a new client still works with an old server.
    expect(types).toMatch(/turretYaw\?:\s*number;/);
    expect(types).toMatch(/turretPitch\?:\s*number;/);

    // Engine: parked mouse aim, camera orbit, turret rotation, and safe snapshot defaults.
    expect(engine).toContain('VEHICLE_TURRET_AIM_MAX_SPEED');
    expect(engine).toMatch(/private vehicleParkedForAim\(/);
    expect(engine).toMatch(/this\.keys\.has\('KeyW'\)[\s\S]{0,120}this\.keys\.has\('KeyS'\)/);
    expect(engine).toMatch(/const parked = this\.vehicleParkedForAim\(veh\);/);
    expect(engine).toMatch(/this\.vehicleTurretAim = clamp\(this\.vehicleTurretAim - dx \* sens, -spec\.turretTraverse, spec\.turretTraverse\);/);
    expect(engine).toMatch(/this\.vehicleTurretAim \*= Math\.exp\(-10 \* rawDt\);/);
    expect(engine).toMatch(/const targetAimYaw = normalizeAngle\(targetYaw \+ aimOffset\);/);
    expect(engine).toMatch(/const orbitAim = parked \|\| Math\.abs\(this\.vehicleTurretAim\) > 0\.003;/);
    expect(engine).toMatch(/this\.vehicleCamYaw = this\.localYaw;/);
    expect(engine).toContain('private parkedCameraBoom(');
    expect(engine).toMatch(/Math\.max\(0\.8, wall - 0\.2\)/);
    expect(engine).toMatch(/for \(const turret of r\.model\.turrets\)\s*\{[\s\S]{0,160}turret\.rotation\.y = r\.turretAimYaw;[\s\S]{0,160}turret\.rotation\.x = r\.turretAimPitch;/);
    expect(engine).toMatch(/typeof v\.turretYaw === 'number' && Number\.isFinite\(v\.turretYaw\) \? normalizeAngle\(v\.turretYaw\) : 0/);
    expect(engine).toMatch(/typeof v\.turretPitch === 'number' && Number\.isFinite\(v\.turretPitch\) \? v\.turretPitch : 0/);
  });
});
