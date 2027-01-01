// Vehicle respawn regression swarm: destroyed vehicles return at their spawn pad after the timer.
import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import {
  COUNTDOWN_MS,
  GUNSHIP_HOVER_HEIGHT,
  SKYBIKE_HOVER_HEIGHT,
  VEHICLE_RESPAWN_MS,
  VEHICLE_SPECS,
} from '../shared/weapons';
import type { MapDef, PlayerInput, VehicleKind } from '../shared/types';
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
  destroyVehicle: (v: AnyVehicle, attacker: AnyPlayer | null, now: number) => void;
}

const SPAWN = { x: 14, z: -9, yaw: 0.65 };

function testMap(vehicles: MapDef['vehicles']): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'vehicle_respawn_test',
    name: 'Vehicle Respawn Test',
    halfSize: 80,
    colliders: [],
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, 22]] },
    vehicles,
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: 22 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0]],
  };
}

function makePlayingMatch(kind: VehicleKind) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 600, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({
    roomId: 'vehicle-respawn-swarm',
    settings,
    map: testMap([{ id: 'v-a', x: SPAWN.x, z: SPAWN.z, yaw: SPAWN.yaw, kind }]),
    seeds: SEEDS,
  });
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

/** Hold an input for ms while re-sending at 20 Hz like the real client. */
function hold(match: Match, t: { t: number }, p: AnyPlayer, ms: number, patch: Partial<PlayerInput>, step = 50) {
  const end = t.t + ms;
  while (t.t < end) {
    sendInput(match, p, patch);
    t.t = Math.min(end, t.t + step);
    match.step(t.t);
    if (match.phase !== 'playing') break;
  }
  return t.t;
}

/** Advance match time with no player input (still ticking the simulation). */
function advance(match: Match, t: { t: number }, ms: number, step = 50) {
  const end = t.t + ms;
  while (t.t < end) {
    t.t = Math.min(end, t.t + step);
    match.step(t.t);
    if (match.phase !== 'playing') break;
  }
  return t.t;
}

function enterVehicle(match: Match, internals: MatchInternals, t: { t: number }, id: string) {
  const v = internals.vehicles.get(id)!;
  const a = placePlayer(internals, 'a', SPAWN.x + 2, SPAWN.z, SPAWN.yaw);
  sendInput(match, a, { interact: true, yaw: SPAWN.yaw });
  hold(match, t, a, 100, {}, 50);
  expect(a.vehicleId, `failed to enter ${id}`).toBe(id);
  expect(v.driverId).toBe('a');
  return { a, v };
}

const AIR_KINDS = ['skybike', 'gunship'] as const;
const HOVER: Record<string, number> = {
  skybike: SKYBIKE_HOVER_HEIGHT,
  gunship: GUNSHIP_HOVER_HEIGHT,
};
const ALL_KINDS: VehicleKind[] = ['raider', 'skybike', 'goliath', 'prowler', 'tank', 'gunship'];

describe('vehicle respawn after destruction', () => {
  it('uses a 15 second respawn timer', () => {
    expect(VEHICLE_RESPAWN_MS).toBe(15_000);
  });

  it.each(ALL_KINDS)('%s: stays destroyed until the timer ends, then respawns at its spawn pad with full health and can be entered again', (kind) => {
    const { match, internals, t0 } = makePlayingMatch(kind);
    const spec = VEHICLE_SPECS[kind];
    const air = kind === 'skybike' || kind === 'gunship';
    const v = internals.vehicles.get('v-a')!;
    const spawnY = v.y;
    const t = { t: t0 };

    if (air) {
      expect(spawnY, `${kind} spawns at hover height`).toBeCloseTo(HOVER[kind], 2);
    } else {
      expect(spawnY, `${kind} spawns on the ground`).toBeCloseTo(0, 2);
    }

    const { a } = enterVehicle(match, internals, t, 'v-a');
    expect(v.health).toBe(spec.maxHealth);

    // Move the vehicle away from its spawn pad and turn its hull (air craft also climb).
    hold(match, t, a, 900, { forward: 1, steer: 1, jump: air, yaw: SPAWN.yaw }, 50);
    expect(Math.hypot(v.x - SPAWN.x, v.z - SPAWN.z), `${kind} should leave its spawn pad`).toBeGreaterThan(0.5);
    expect(Math.abs(v.yaw - SPAWN.yaw), `${kind} should turn away from its spawn yaw`).toBeGreaterThan(0.05);
    if (air) expect(v.y, `${kind} should climb before it is destroyed`).toBeGreaterThan(spawnY + 1);

    const destroyedAt = t.t;
    internals.destroyVehicle(v, null, destroyedAt);
    expect(v.destroyedAt).toBe(destroyedAt);
    expect(v.health).toBe(0);
    expect(v.driverId, `${kind} drops its driver when destroyed`).toBeNull();
    expect(a.vehicleId, 'driver is ejected from the wreck').toBeNull();

    // Move the ejected driver clear of the spawn pad while the wreck waits to respawn.
    placePlayer(internals, 'a', -25, 25, 0);

    advance(match, t, VEHICLE_RESPAWN_MS - 1000);
    expect(v.destroyedAt, `${kind} must stay destroyed before the timer ends`).not.toBeNull();
    expect(v.health).toBe(0);
    expect(v.driverId).toBeNull();

    advance(match, t, 1300);
    expect(v.destroyedAt, `${kind} must respawn after the timer ends`).toBeNull();
    expect(v.health).toBe(spec.maxHealth);
    expect(v.maxHealth).toBe(spec.maxHealth);
    expect(v.x).toBeCloseTo(SPAWN.x, 2);
    expect(v.z).toBeCloseTo(SPAWN.z, 2);
    expect(v.yaw).toBeCloseTo(SPAWN.yaw, 2);
    expect(v.y).toBeCloseTo(spawnY, 2);
    expect(v.speed).toBe(0);
    expect(v.vx).toBe(0);
    expect(v.vz).toBe(0);
    expect(v.vy).toBeCloseTo(0, 5);
    expect(v.boost).toBe(0);
    expect(v.driverId).toBeNull();
    expect(v.turretYaw).toBe(0);
    expect(v.turretPitch).toBe(0);

    const snap = match.buildSnapshot('a').vehicles.find((sv) => sv.id === 'v-a')!;
    expect(snap.destroyedAt, 'snapshot clears destroyedAt after respawn').toBeNull();
    expect(snap.health).toBe(spec.maxHealth);
    expect(snap.y).toBeCloseTo(spawnY, 2);

    // The respawned vehicle can be entered and driven or flown again.
    const again = enterVehicle(match, internals, t, 'v-a');
    hold(match, t, again.a, 700, { forward: 1, jump: air, yaw: SPAWN.yaw }, 50);
    expect(again.v.speed, `${kind} drives again after respawn`).toBeGreaterThan(1);
    expect(Math.hypot(again.v.x - SPAWN.x, again.v.z - SPAWN.z), `${kind} moves again after respawn`).toBeGreaterThan(0.5);
  });

  it('waits for a living player on the spawn pad to move before rebuilding the vehicle', () => {
    const { match, internals, t0 } = makePlayingMatch('raider');
    const v = internals.vehicles.get('v-a')!;
    const t = { t: t0 };
    internals.destroyVehicle(v, null, t.t);

    placePlayer(internals, 'a', SPAWN.x, SPAWN.z, 0);
    advance(match, t, VEHICLE_RESPAWN_MS + 1000);
    expect(v.destroyedAt, 'vehicle must wait while a player stands on the spawn pad').not.toBeNull();
    expect(v.health).toBe(0);

    placePlayer(internals, 'a', -25, 25, 0);
    advance(match, t, 200);
    expect(v.destroyedAt, 'vehicle must respawn once the pad is clear').toBeNull();
    expect(v.health).toBe(VEHICLE_SPECS.raider.maxHealth);
    expect(v.x).toBeCloseTo(SPAWN.x, 2);
    expect(v.z).toBeCloseTo(SPAWN.z, 2);
  });

  it.each(AIR_KINDS)('%s: a destroyed wreck falls to the ground while the timer runs, then respawns hovering at its spawn pad', (kind) => {
    const { match, internals, t0 } = makePlayingMatch(kind);
    const spec = VEHICLE_SPECS[kind];
    const v = internals.vehicles.get('v-a')!;
    const spawnY = v.y;
    const t = { t: t0 };
    expect(spawnY).toBeCloseTo(HOVER[kind], 2);

    // Destroy the parked flyer high above the pad.
    v.y = 14;
    v.vy = 0;
    const destroyedAt = t.t;
    internals.destroyVehicle(v, null, destroyedAt);
    expect(v.destroyedAt).toBe(destroyedAt);
    expect(v.health).toBe(0);

    advance(match, t, 700);
    expect(v.destroyedAt, `${kind} wreck is still destroyed during the timer`).not.toBeNull();
    expect(v.y, `${kind} wreck must fall`).toBeLessThan(13);
    expect(v.vy, `${kind} wreck falls with the ground`).toBeLessThan(0);

    advance(match, t, 2000);
    expect(v.destroyedAt, `${kind} wreck is still wrecked before respawn`).not.toBeNull();
    expect(v.y, `${kind} wreck should reach the ground`).toBeLessThan(0.25);

    // Stop just before the timer ends: the wreck still waits.
    advance(match, t, destroyedAt + VEHICLE_RESPAWN_MS - 500 - t.t);
    expect(v.destroyedAt).not.toBeNull();
    expect(v.y).toBeLessThan(0.25);

    advance(match, t, destroyedAt + VEHICLE_RESPAWN_MS + 200 - t.t);
    expect(v.destroyedAt, `${kind} must respawn after the timer ends`).toBeNull();
    expect(v.health).toBe(spec.maxHealth);
    expect(v.y, `${kind} respawns hovering at its spawn height`).toBeCloseTo(spawnY, 2);
    expect(v.vy).toBeCloseTo(0, 5);
    expect(v.x).toBeCloseTo(SPAWN.x, 2);
    expect(v.z).toBeCloseTo(SPAWN.z, 2);
    expect(v.yaw).toBeCloseTo(SPAWN.yaw, 2);
    expect(v.driverId).toBeNull();
  });
});
