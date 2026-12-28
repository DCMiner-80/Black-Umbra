// Flying vehicle landing, lift-off and parked behavior for the Skybike and Gunship.
import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import { COUNTDOWN_MS, GUNSHIP_HOVER_HEIGHT, SKYBIKE_HOVER_HEIGHT } from '../shared/weapons';
import type { MapCollider, MapDef, PlayerInput, VehicleKind } from '../shared/types';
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

const FLYERS: { kind: VehicleKind; hover: number }[] = [
  { kind: 'skybike', hover: SKYBIKE_HOVER_HEIGHT },
  { kind: 'gunship', hover: GUNSHIP_HOVER_HEIGHT },
];

function testMap(opts: {
  kind: VehicleKind;
  colliders?: MapCollider[];
  halfSize?: number;
}): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'vehicle_landing_swarm_test',
    name: 'Vehicle Landing Swarm Test',
    halfSize: opts.halfSize ?? 120,
    colliders: opts.colliders ?? [],
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -20]] },
    vehicles: [{ id: 'v-a', x: 0, z: 0, yaw: 0, kind: opts.kind }],
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: -20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0], [0, 10]],
  };
}

function makePlayingMatch(map: MapDef) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'vehicle-landing-swarm', settings, map, seeds: SEEDS });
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

function enterFlyer(kind: VehicleKind) {
  const { match, internals, t0 } = makePlayingMatch(testMap({ kind }));
  const t = { t: t0 };
  const v = internals.vehicles.get('v-a')!;
  const a = placePlayer(internals, 'a', v.x + 2, v.z, v.yaw);
  sendInput(match, a, { interact: true, yaw: v.yaw });
  hold(match, t, a, 80, { yaw: v.yaw });
  expect(a.vehicleId, `failed to enter ${kind}`).toBe('v-a');
  expect(v.driverId).toBe('a');
  return { match, internals, t, a, v };
}

function exitFlyer(match: Match, t: { t: number }, a: AnyPlayer) {
  sendInput(match, a, { interact: true, yaw: a.yaw });
  hold(match, t, a, 80, { yaw: a.yaw });
}

function expectLanded(v: AnyVehicle, label: string, support = 0) {
  expect(v.y, `${label} must touch down on the support surface`).toBeGreaterThanOrEqual(support - 0.01);
  expect(v.y, `${label} must land on the support surface, not hover above it`).toBeLessThanOrEqual(support + 0.05);
  expect(Math.abs(v.vy), `${label} vertical speed must be zero on touchdown`).toBeLessThan(0.2);
  expect(Number.isFinite(v.y) && Number.isFinite(v.x) && Number.isFinite(v.z)).toBe(true);
}

describe.each(FLYERS)('$kind landing and lift-off', ({ kind, hover }) => {
  it('spawns hovering, lands with crouch, stays landed after release, and lifts off with jump', () => {
    const map = testMap({ kind });
    const { match, internals, t0 } = makePlayingMatch(map);
    const t = { t: t0 };
    const v = internals.vehicles.get('v-a')!;
    const spawn = match.buildSnapshot('a').vehicles.find((sv) => sv.id === 'v-a')!;
    expect(spawn.kind).toBe(kind);
    expect(spawn.y, `${kind} spawns at hover height`).toBeCloseTo(hover, 2);
    expect(spawn.y).toBeGreaterThan(0.5);
    expect(spawn.y).toBeLessThan(3);

    const a = placePlayer(internals, 'a', v.x + 2, v.z, v.yaw);
    sendInput(match, a, { interact: true, yaw: v.yaw });
    hold(match, t, a, 80, { yaw: v.yaw });
    expect(a.vehicleId).toBe('v-a');

    // Parked with no vertical input: stays at hover height.
    hold(match, t, a, 500, { yaw: v.yaw });
    expect(v.y, `${kind} holds hover height while idle`).toBeCloseTo(hover, 1);
    expect(Math.abs(v.vy)).toBeLessThan(0.2);

    // Climb well above the ground, then hold crouch until touchdown.
    hold(match, t, a, 900, { jump: true, yaw: v.yaw });
    const peakY = v.y;
    expect(peakY, `${kind} must gain real altitude`).toBeGreaterThan(hover + 2);
    hold(match, t, a, 600, { yaw: v.yaw });
    hold(match, t, a, 3000, { crouch: true, yaw: v.yaw });
    expectLanded(v, kind);

    // Releasing crouch keeps it on the ground.
    hold(match, t, a, 1200, { yaw: v.yaw });
    expectLanded(v, kind);

    // Jump lifts off again and keeps climbing while held.
    hold(match, t, a, 800, { jump: true, yaw: v.yaw });
    const liftY = v.y;
    expect(liftY, `${kind} must lift off from the ground with jump`).toBeGreaterThan(0.8);
    expect(v.vy, `${kind} must climb while jump is held`).toBeGreaterThan(0.5);
    hold(match, t, a, 500, { jump: true, yaw: v.yaw });
    expect(v.y, `${kind} must keep climbing while jump is held`).toBeGreaterThan(liftY + 0.5);
  });

  it('stays landed after the pilot exits, with the pilot placed safely on the ground', () => {
    const { match, internals, t } = enterFlyer(kind);
    const v = internals.vehicles.get('v-a')!;
    const a = internals.players.get('a')!;

    hold(match, t, a, 3000, { crouch: true, yaw: v.yaw });
    expectLanded(v, kind);

    exitFlyer(match, t, a);
    expect(a.vehicleId, `${kind} pilot must exit`).toBeNull();
    expect(v.driverId, `${kind} driver seat must clear on exit`).toBeNull();
    expect(a.alive, `${kind} pilot must be alive after exit`).toBe(true);
    expect(a.onGround, `${kind} pilot must stand on the ground`).toBe(true);
    expect(Math.abs(a.y), `${kind} pilot exit height`).toBeLessThan(0.1);

    hold(match, t, a, 1200, {});
    expectLanded(v, `${kind} without pilot`);
    expect(a.alive).toBe(true);
  });

  it('keeps a parked aircraft at its altitude when the pilot exits in mid-air', () => {
    const { match, internals, t } = enterFlyer(kind);
    const v = internals.vehicles.get('v-a')!;
    const a = internals.players.get('a')!;

    hold(match, t, a, 800, { jump: true, yaw: v.yaw });
    hold(match, t, a, 900, { yaw: v.yaw });
    const parkedY = v.y;
    expect(parkedY, `${kind} must be well above the ground before exit`).toBeGreaterThan(hover + 2);
    expect(Math.abs(v.vy)).toBeLessThan(0.5);

    exitFlyer(match, t, a);
    expect(v.driverId).toBeNull();
    hold(match, t, a, 1000, {});
    expect(v.y, `${kind} parked in mid-air must hold its altitude`).toBeGreaterThan(parkedY - 0.4);
    expect(v.y, `${kind} parked in mid-air must not climb away`).toBeLessThan(parkedY + 0.4);
    expect(Math.abs(v.vy)).toBeLessThan(0.5);
  });

  it('drops a destroyed aircraft wreck to the ground before respawn', () => {
    const { match, internals, t } = enterFlyer(kind);
    const v = internals.vehicles.get('v-a')!;
    const a = internals.players.get('a')!;

    v.y = 12;
    v.vy = 0;
    internals.destroyVehicle(v, null, t.t);
    expect(v.destroyedAt, `${kind} must be marked destroyed`).not.toBeNull();
    expect(a.vehicleId, `${kind} pilot must be ejected on destruction`).toBeNull();

    hold(match, t, a, 1600, {});
    expect(v.destroyedAt, `${kind} stays destroyed until its respawn timer`).not.toBeNull();
    expect(v.y, `${kind} wreck must fall to the ground`).toBeLessThan(1.0);
    expect(v.y, `${kind} wreck must not fall through the ground`).toBeGreaterThanOrEqual(-0.01);
  });
});

describe.each(FLYERS)('$kind deck landing', ({ kind }) => {
  it('lands on the top of an elevated deck instead of dropping to the ground', () => {
    const deck: MapCollider = { id: 'landing-deck', pos: [10, 3.75, 0], size: [8, 0.5, 10], style: 'platform' };
    const { match, internals, t0 } = makePlayingMatch(testMap({ kind, colliders: [deck] }));
    const t = { t: t0 };
    const v = internals.vehicles.get('v-a')!;
    const a = placePlayer(internals, 'a', v.x + 2, v.z, v.yaw);
    sendInput(match, a, { interact: true, yaw: v.yaw });
    hold(match, t, a, 80, { yaw: v.yaw });
    expect(a.vehicleId).toBe('v-a');

    // Position the flyer in the air above the deck (top at y = 4).
    v.x = 10;
    v.z = 0;
    v.y = 9;
    v.vy = 0;
    v.speed = 0;

    hold(match, t, a, 2500, { crouch: true, yaw: v.yaw });
    expectLanded(v, `${kind} on the deck`, 4);
    expect(Math.abs(v.x - 10), `${kind} stays above the deck`).toBeLessThan(1.0);
    expect(Math.abs(v.z), `${kind} stays above the deck`).toBeLessThan(1.0);

    // Release crouch: stays on the deck, not on the ground or back at hover height.
    hold(match, t, a, 1000, { yaw: v.yaw });
    expectLanded(v, `${kind} parked on the deck`, 4);

    // Lift off from the deck.
    hold(match, t, a, 700, { jump: true, yaw: v.yaw });
    expect(v.y, `${kind} lifts off from the deck`).toBeGreaterThan(4.6);
  });

  it('keeps the pilot on the deck when exiting near a deck edge', () => {
    const deck: MapCollider = { id: 'landing-deck', pos: [10, 3.75, 0], size: [8, 0.5, 10], style: 'platform' };
    const { match, internals, t0 } = makePlayingMatch(testMap({ kind, colliders: [deck] }));
    const t = { t: t0 };
    const v = internals.vehicles.get('v-a')!;
    const a = placePlayer(internals, 'a', v.x + 2, v.z, v.yaw);
    sendInput(match, a, { interact: true, yaw: v.yaw });
    hold(match, t, a, 80, { yaw: v.yaw });
    expect(a.vehicleId).toBe('v-a');

    // Land close to the +X edge of the deck; the nearest side exit spot hangs off the edge.
    v.x = 12.8;
    v.z = 0;
    v.y = 9;
    v.vy = 0;
    v.speed = 0;
    hold(match, t, a, 2500, { crouch: true, yaw: v.yaw });
    expectLanded(v, `${kind} on the deck edge`, 4);

    exitFlyer(match, t, a);
    expect(a.vehicleId, `${kind} pilot must exit`).toBeNull();
    expect(a.onGround, `${kind} pilot must stand on the deck`).toBe(true);
    expect(a.y, `${kind} pilot must stay on the deck instead of dropping off the edge`).toBeGreaterThan(3.8);
    hold(match, t, a, 600, {});
    expectLanded(v, `${kind} parked on the deck edge`, 4);
  });
});

describe.each(FLYERS)('$kind grounded pose', ({ kind }) => {
  it('keeps a level pitch while rolling on the ground', () => {
    const { match, internals, t } = enterFlyer(kind);
    const v = internals.vehicles.get('v-a')!;
    const a = internals.players.get('a')!;

    hold(match, t, a, 3000, { crouch: true, yaw: v.yaw });
    expectLanded(v, kind);
    hold(match, t, a, 700, { forward: 1, yaw: v.yaw });
    expect(v.speed, `${kind} rolls along the ground`).toBeGreaterThan(2);
    expect(Math.abs(v.pitch), `${kind} keeps a level grounded pitch while rolling`).toBeLessThan(0.06);
  });
});
