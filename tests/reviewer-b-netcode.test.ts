// Reviewer B — Netcode, Determinism & Collision Guard
// Owned by Reviewer Sub-Agent B. Do not edit production code from this file.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { COUNTDOWN_MS } from '../shared/weapons';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import {
  createMoveState,
  resetMoveEvents,
  resetMoveState,
  stepMovement,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
  type MoveState,
} from '../shared/movement';
import { TUNING_CONFIG } from '../shared/tuning';
import { EMPTY_INPUT, type MapCollider, type MapDef, type PlayerInput, type Vec3 } from '../shared/types';
import {
  computeWallClipBlock,
  createWallClipPose,
  resolveWallClip,
  resolveWallClipTuck,
  wallClipMaxRetract,
  wallClipProbeMax,
  wallClipSafeDistance,
  wallClipWorstOriginZ,
  wallClipZeroReach,
} from '../src/game/weaponRig';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const HZ30 = 1000 / 30;

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
  { id: 'c', name: 'Charlie', team: 'alpha' as const, color: '#52d68a', emblem: '✦', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  bubbles: Array<Record<string, any>>;
  vehicles: Map<string, Record<string, any>>;
  enterVehicle: (p: AnyPlayer, v: Record<string, any>, now: number) => void;
  exitVehicle: (p: AnyPlayer, now: number, silent: boolean) => void;
  doMelee: (p: AnyPlayer, now: number) => void;
  performBladeStrike: (p: AnyPlayer, now: number) => void;
  applyDamage: (
    target: AnyPlayer,
    amount: number,
    attacker: AnyPlayer | null,
    info: { kind: string; headshot: boolean; multiplier: number },
    now: number,
  ) => { dealt: number; killed: boolean; shieldBroken: boolean; protected: boolean; hit: boolean };
  updateBoltProjectile: (proj: Record<string, any>, now: number, dt: number) => void;
  projectiles: Array<Record<string, any>>;
}

function crate(id: string, x: number, z: number, w: number, h: number, d: number): MapCollider {
  return { id, pos: [x, h / 2, z], size: [w, h, d] };
}

function testMap(colliders: MapCollider[] = [], halfSize = 44): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'reviewer_b_test',
    name: 'Reviewer B Test',
    halfSize,
    colliders,
    // Keep pickup pads out of the test lane so stepping the clock cannot swap the test weapon.
    weaponPads: [],
    spawns: { alpha: [[0, 0, 25]], bravo: [[0, 0, -25]] },
  };
}

function makePlayingMatch(colliders: MapCollider[] = [], halfSize = 44) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 120, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'reviewer-b', settings, map: testMap(colliders, halfSize), seeds: SEEDS });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + COUNTDOWN_MS + 10);
  const start = match.startedAt!;
  match.step(start + 1);
  return { match, internals, t: start + 1 };
}

function placePlayer(internals: MatchInternals, id: string, x: number, z: number, yaw: number, y = 0, pitch = 0): AnyPlayer {
  const p = internals.players.get(id)!;
  p.x = x;
  p.y = y;
  p.z = z;
  p.yaw = yaw;
  p.pitch = pitch;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.onGround = true;
  p.crouching = false;
  resetMoveState(p.move as MoveState, x, y, z, true, 0);
  return p;
}

function newEvents(): MoveEvents {
  return {
    jumped: false,
    landed: false,
    landingSpeed: 0,
    slideStarted: false,
    slideEnded: false,
    mantleStarted: false,
    mantleFinished: false,
  };
}

function newCommand(patch: Partial<MoveCommand> = {}): MoveCommand {
  return { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false, ...patch };
}

function sendInput(match: Match, p: AnyPlayer, patch: Partial<PlayerInput>) {
  const seq = Number(p.lastInputSeq) + 1;
  match.handleInput(p.id, {
    ...EMPTY_INPUT,
    seq,
    yaw: p.yaw,
    pitch: p.pitch,
    ...patch,
  });
  return seq;
}

// ---------------------------------------------------------------------------
// 1. Determinism & prediction
// ---------------------------------------------------------------------------

describe('Reviewer B — determinism & client/server prediction', () => {
  it('produces bit-identical movement for identical input sequences (jump, air strafe, slide, mantle)', () => {
    const colliders = [crate('crate', 0, -3, 4, 2.4, 4), crate('wall', 8, 4, 2, 3.2, 10)];
    const ctx: MoveContext = { colliders, halfSize: 20, speedMultiplier: 1 };
    const run = (): { state: MoveState; samples: string[] } => {
      const state = createMoveState(0, 0, 2, true);
      const ev = newEvents();
      const samples: string[] = [];
      for (let i = 0; i < 360; i++) {
        const cmd = newCommand({
          forward: i < 40 || (i > 120 && i < 220) ? 1 : 0,
          strafe: i >= 20 && i < 45 ? 1 : i > 260 && i < 290 ? -1 : 0,
          yaw: 0,
          jump: i === 8 || i === 70 || i === 230,
          crouch: (i >= 50 && i < 58) || (i >= 190 && i < 200),
        });
        const dt = i % 3 === 0 ? 0.016 : i % 3 === 1 ? 0.033 : 0.05;
        stepMovement(state, cmd, ctx, dt, ev);
        samples.push(`${state.x},${state.y},${state.z},${state.vx},${state.vy},${state.vz},${state.onGround},${state.sliding},${state.mantling}`);
      }
      return { state, samples };
    };
    const a = run();
    const b = run();
    expect(a.samples).toEqual(b.samples);
    for (const v of [a.state.x, a.state.y, a.state.z, a.state.vx, a.state.vy, a.state.vz]) expect(Number.isFinite(v)).toBe(true);
  });

  it('keeps client prediction (60 Hz substeps) close to the authoritative 30 Hz server over a jump-strafe run', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    const a = placePlayer(internals, 'a', 0, 20, 0);
    internals.players.get('b')!.alive = false;
    const client = createMoveState(0, 0, 20, true);
    const ctx: MoveContext = { colliders: match.map.colliders, halfSize: match.map.halfSize, speedMultiplier: 1 };
    const ev = newEvents();
    const cmd = newCommand();
    const fixed = 1 / 60;
    let acc = 0;
    let t = t0;
    let maxErr = 0;
    let landedOnClient = 0;
    for (let tick = 0; tick < 90; tick++) {
      const patch = {
        forward: tick < 70 ? 1 : 0,
        strafe: tick >= 12 && tick < 24 ? 1 : 0,
        jump: tick === 6,
        crouch: tick >= 48 && tick < 56,
      };
      Object.assign(cmd, patch);
      sendInput(match, a, { ...patch, yaw: 0, pitch: 0 });
      t += HZ30;
      match.step(t);
      acc += 1 / 30;
      while (acc >= fixed - 1e-9) {
        stepMovement(client, cmd, ctx, fixed, ev);
        if (ev.landed) landedOnClient++;
        acc -= fixed;
      }
      maxErr = Math.max(maxErr, Math.hypot(a.x - client.x, a.y - client.y, a.z - client.z));
      expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
    }
    // Jump/gravity Euler step mismatch between 30 Hz and 60 Hz stays well under half a metre.
    expect(maxErr).toBeLessThan(0.5);
    expect(a.onGround).toBe(true);
    expect(landedOnClient).toBeGreaterThanOrEqual(1);
    expect(a.move.sliding).toBe(client.sliding);
    expect(a.move.mantling).toBe(client.mantling);
    expect(Math.hypot(a.x - client.x, a.z - client.z)).toBeLessThan(0.05);
  });

  it('mirrors speed multipliers (infected / ball / flag) between server and client prediction', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    const a = placePlayer(internals, 'a', 0, 20, 0);
    internals.players.get('b')!.alive = false;
    const cfg = TUNING_CONFIG.movement;
    const combos = [
      { infected: true, hasBall: false, hasFlag: null as null | 'alpha' | 'bravo' },
      { infected: false, hasBall: true, hasFlag: null },
      { infected: false, hasBall: false, hasFlag: 'alpha' as const },
      { infected: true, hasBall: true, hasFlag: 'bravo' as const },
    ];
    let t = t0;
    for (const combo of combos) {
      a.infected = combo.infected;
      a.hasBall = combo.hasBall;
      a.hasFlag = combo.hasFlag;
      placePlayer(internals, 'a', 0, 20, 0);
      a.infected = combo.infected;
      a.hasBall = combo.hasBall;
      a.hasFlag = combo.hasFlag;
      const client = createMoveState(0, 0, 20, true);
      let mult = 1;
      if (combo.infected) mult *= cfg.infectedSpeedMultiplier;
      if (combo.hasBall) mult *= cfg.ballSpeedMultiplier;
      if (combo.hasFlag) mult *= cfg.flagSpeedMultiplier;
      const ctx: MoveContext = { colliders: match.map.colliders, halfSize: match.map.halfSize, speedMultiplier: mult };
      const ev = newEvents();
      const cmd = newCommand({ forward: 1, yaw: 0 });
      let acc = 0;
      for (let tick = 0; tick < 15; tick++) {
        sendInput(match, a, { forward: 1, strafe: 0, yaw: 0, pitch: 0 });
        t += HZ30;
        match.step(t);
        acc += 1 / 30;
        while (acc >= 1 / 60 - 1e-9) {
          stepMovement(client, cmd, ctx, 1 / 60, ev);
          acc -= 1 / 60;
        }
      }
      expect(Math.abs(Math.hypot(a.vx, a.vz) - cfg.walkSpeed * mult), JSON.stringify(combo)).toBeLessThan(0.05);
      expect(Math.abs(a.vx - client.vx)).toBeLessThan(0.05);
      expect(Math.abs(a.vz - client.vz)).toBeLessThan(0.05);
      expect(Math.abs(a.z - client.z)).toBeLessThan(0.1);
    }
  });

  it('keeps server and client states aligned through an auto-mantle onto a 2.4 m crate', () => {
    const { match, internals, t: t0 } = makePlayingMatch([crate('crate', 0, -3, 4, 2.4, 4)]);
    const a = placePlayer(internals, 'a', 0, 0, 0);
    internals.players.get('b')!.alive = false;
    const client = createMoveState(0, 0, 0, true);
    const ctx: MoveContext = { colliders: match.map.colliders, halfSize: match.map.halfSize, speedMultiplier: 1 };
    const ev = newEvents();
    const cmd = newCommand({ forward: 1, yaw: 0 });
    let acc = 0;
    let t = t0;
    let serverMantled = false;
    let clientMantled = false;
    let maxErr = 0;
    let forward = 1;
    let finishedAt = -1;
    for (let tick = 0; tick < 45; tick++) {
      // Keep pushing forward until clamber finishes on both, then release stick.
      sendInput(match, a, { forward, yaw: 0, pitch: 0 });
      cmd.forward = forward;
      t += HZ30;
      match.step(t);
      acc += 1 / 30;
      while (acc >= 1 / 60 - 1e-9) {
        stepMovement(client, cmd, ctx, 1 / 60, ev);
        if (ev.mantleStarted || client.mantling) clientMantled = true;
        acc -= 1 / 60;
      }
      if (a.move.mantling) serverMantled = true;
      maxErr = Math.max(maxErr, Math.hypot(a.x - client.x, a.y - client.y, a.z - client.z));
      if (forward === 1 && serverMantled && clientMantled && !a.move.mantling && !client.mantling) {
        forward = 0;
        finishedAt = tick;
      }
    }
    expect(serverMantled).toBe(true);
    expect(clientMantled).toBe(true);
    expect(finishedAt).toBeGreaterThanOrEqual(0);
    expect(a.y).toBeCloseTo(2.4, 5);
    expect(client.y).toBeCloseTo(2.4, 5);
    expect(a.onGround && client.onGround).toBe(true);
    // The client finishes the 0.3 s clamber slightly inside the same 30 Hz tick and takes one
    // extra 60 Hz step before the release input arrives. That timing offset must stay bounded.
    expect(maxErr).toBeLessThan(0.5);
    expect(Math.hypot(a.x - client.x, a.z - client.z)).toBeLessThan(0.5);
  });

  it('emits sliding/mantling and bolt weapon fields in snapshots', () => {
    const { match, internals } = makePlayingMatch();
    const a = internals.players.get('a')!;
    a.move.sliding = true;
    a.move.mantling = false;
    expect(match.buildSnapshot('a').players.find((p) => p.id === 'a')).toMatchObject({ sliding: true, mantling: false });
    a.move.sliding = false;
    a.move.mantling = true;
    expect(match.buildSnapshot('a').players.find((p) => p.id === 'a')).toMatchObject({ sliding: false, mantling: true });
    a.move.mantling = false;
    internals.projectiles.push({
      id: 'bl-snap', kind: 'bolt', weapon: 'sniper', ownerId: 'a', team: 'alpha',
      x: 0, y: 1.6, z: 0, vx: 0, vy: 0, vz: -300, stickyTarget: null, createdAt: match.now, fuseAt: match.now + 5000, dead: false,
    });
    const pj = match.buildSnapshot('a').projectiles.find((p) => p.id === 'bl-snap');
    expect(pj).toMatchObject({ kind: 'bolt', weapon: 'sniper' });
    internals.projectiles.length = 0;
  });
});

// ---------------------------------------------------------------------------
// 2. Authoritative MoveState sync on teleports / respawn / lunge / vehicles
// ---------------------------------------------------------------------------

describe('Reviewer B — authoritative MoveState stays synced with player fields', () => {
  it('syncs move state on respawn after death', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    const t = t0 + 2500;
    internals.applyDamage(b, 500, a, { kind: 'pulse', headshot: false, multiplier: 1 }, t);
    expect(b.alive).toBe(false);
    match.step(b.respawnAt! + 10);
    expect(b.alive).toBe(true);
    expect(b.move.x).toBe(b.x);
    expect(b.move.y).toBe(b.y);
    expect(b.move.z).toBe(b.z);
    expect(b.move.onGround).toBe(true);
    expect(b.move.sliding).toBe(false);
    expect(b.move.mantling).toBe(false);
  });

  it('syncs move state after melee and void-blade lunges', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    let t = t0 + 2500;
    const a = placePlayer(internals, 'a', 0, 10, 0);
    const b = placePlayer(internals, 'b', 0, 6, Math.PI);
    const p = placePlayer(internals, 'c', 20, 20, 0);
    void p;
    // Slide state must not survive a lunge reset.
    a.move.sliding = true;
    a.move.slideTime = 0.2;
    internals.performBladeStrike(a, t);
    expect(b.alive).toBe(false); // blade kills in one strike
    expect(a.move.x).toBe(a.x);
    expect(a.move.z).toBe(a.z);
    expect(a.move.sliding).toBe(false);
    expect(a.z).toBeGreaterThan(6); // lunged toward the victim
    expect(Math.abs(a.z - 6)).toBeCloseTo(1.25, 5);

    // Regular melee lunge.
    const { match: m2, internals: i2, t: t20 } = makePlayingMatch();
    t = t20 + 2500;
    const a2 = placePlayer(i2, 'a', 0, 10, 0);
    const b2 = placePlayer(i2, 'b', 0, 7.5, Math.PI);
    i2.doMelee(a2, t);
    expect(b2.shield).toBeLessThan(70);
    expect(a2.move.x).toBe(a2.x);
    expect(a2.move.z).toBe(a2.z);
    expect(a2.move.sliding).toBe(false);
    expect(Math.abs(a2.z - 7.5)).toBeCloseTo(1.15, 5);
    void m2;
  });

  it('syncs move state when entering and exiting a vehicle', () => {
    const { internals, t } = makePlayingMatch();
    const a = placePlayer(internals, 'a', 0, 10, 0);
    a.move.sliding = true;
    const v = [...internals.vehicles.values()][0];
    internals.enterVehicle(a, v, t);
    expect(a.vehicleId).toBe(v.id);
    expect(a.move.x).toBe(a.x);
    expect(a.move.y).toBe(a.y);
    expect(a.move.z).toBe(a.z);
    expect(a.move.onGround).toBe(true);
    expect(a.move.sliding).toBe(false);
    expect(a.move.mantling).toBe(false);

    internals.exitVehicle(a, t + 10, false);
    expect(a.vehicleId).toBeNull();
    expect(a.move.x).toBe(a.x);
    expect(a.move.y).toBe(a.y);
    expect(a.move.z).toBe(a.z);
    expect(a.y).toBe(0);
    expect(a.move.onGround).toBe(true);
    // The exit spot must not overlap a collider.
    const rad = TUNING_CONFIG.movement.playerRadius;
    for (const c of resolveMap('umbra_basin').colliders) {
      const minX = c.pos[0] - c.size[0] / 2 - rad;
      const maxX = c.pos[0] + c.size[0] / 2 + rad;
      const minZ = c.pos[2] - c.size[2] / 2 - rad;
      const maxZ = c.pos[2] + c.size[2] / 2 + rad;
      expect(a.x > minX && a.x < maxX && a.z > minZ && a.z < maxZ).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Hybrid projectile netcode (sniper bolt)
// ---------------------------------------------------------------------------

describe('Reviewer B — sniper bolt netcode and swept collision', () => {
  it('spawns a physical bolt, emits one shot event, and resolves a headshot later without double hits', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    let t = t0 + 2500;
    const a = placePlayer(internals, 'a', 0, 12, 0);
    const b = placePlayer(internals, 'b', 0, -12, Math.PI);
    internals.players.get('c')!.alive = false;
    a.weapon = 'sniper';
    a.ammo = 4;
    match.step(t); // advance clock so input freshness is measured from t
    sendInput(match, a, { yaw: 0, pitch: 0, zoom: true, fire: true });
    t += 33;
    match.step(t);
    let sawBolt = false;
    let weaponField: unknown = null;
    for (let i = 0; i < 8; i++) {
      const snap = match.buildSnapshot('a');
      const bolt = snap.projectiles.find((pj) => pj.kind === 'bolt');
      if (bolt) {
        sawBolt = true;
        weaponField = bolt.weapon;
        expect(Number.isFinite(bolt.x) && Number.isFinite(bolt.y) && Number.isFinite(bolt.z)).toBe(true);
      }
      if (!b.alive) break;
      t += 33;
      match.step(t);
    }
    const snap = match.buildSnapshot('a');
    expect(sawBolt).toBe(true);
    expect(weaponField).toBe('sniper');
    const shots = snap.events.filter((e) => e.type === 'shot' && e.playerId === 'a');
    const hits = snap.events.filter((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
    expect(shots).toHaveLength(1);
    expect(shots[0]).toMatchObject({ weapon: 'sniper', hit: false });
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ headshot: true, killed: true, shieldBroken: true });
    expect(b.alive).toBe(false);
    expect(b.health).toBe(0);
    expect(b.shield).toBe(0);
    expect(snap.projectiles.some((pj) => pj.kind === 'bolt')).toBe(false);
  });

  it('does not tunnel through a player or a wall at the maximum 50 ms tick', () => {
    // Target 12 m away; 300 m/s * 0.05 s = 15 m of travel in a single swept tick.
    {
      const { match, internals, t: t0 } = makePlayingMatch();
      let t = t0 + 2500;
      const a = placePlayer(internals, 'a', 0, 14, 0);
      const b = placePlayer(internals, 'b', 0, 2, Math.PI);
      internals.players.get('c')!.alive = false;
      a.weapon = 'sniper';
      a.ammo = 4;
      match.step(t);
      sendInput(match, a, { yaw: 0, pitch: 0, zoom: true, fire: true });
      t += 50;
      match.step(t);
      expect(match.events.some((e) => e.type === 'hit' && e.target === 'b' && e.killed)).toBe(true);
      expect(b.alive).toBe(false);
    }
    // Wall 5 m ahead must stop the swept bolt.
    {
      const wall = { id: 'wall', pos: [0, 2, 0] as Vec3, size: [8, 4, 0.4] as Vec3 };
      const { match, internals, t: t0 } = makePlayingMatch([wall]);
      let t = t0 + 2500;
      const a = placePlayer(internals, 'a', 0, 5, 0);
      const b = placePlayer(internals, 'b', 0, -15, Math.PI);
      internals.players.get('c')!.alive = false;
      a.weapon = 'sniper';
      a.ammo = 4;
      match.step(t);
      sendInput(match, a, { yaw: 0, pitch: 0, zoom: true, fire: true });
      t += 50;
      match.step(t);
      expect(match.events.some((e) => e.type === 'hit' && e.target === 'b')).toBe(false);
      expect(b.alive).toBe(true);
      expect(b.shield).toBe(70);
      expect(match.buildSnapshot('a').projectiles.some((p) => p.kind === 'bolt')).toBe(false);
    }
  });

  it('is height-aware: flies over low cover and stops at tall cover', () => {
    const run = (wallHeight: number) => {
      const wall: MapCollider = { id: 'cover', pos: [0, wallHeight / 2, -1], size: [8, wallHeight, 1] };
      const { match, internals, t: t0 } = makePlayingMatch([wall]);
      let t = t0 + 2500;
      const a = placePlayer(internals, 'a', 0, 10, 0);
      const b = placePlayer(internals, 'b', 0, -12, Math.PI);
      internals.players.get('c')!.alive = false;
      a.weapon = 'sniper';
      a.ammo = 4;
      match.step(t);
      // Slight downward pitch keeps the eye-height bolt over 1.0 m cover but below 4 m cover.
      sendInput(match, a, { yaw: 0, pitch: -0.04, zoom: true, fire: true });
      for (let i = 0; i < 8; i++) {
        t += 33;
        match.step(t);
      }
      return match.events.some((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
    };
    expect(run(1.0)).toBe(true);
    expect(run(4.0)).toBe(false);
  });

  it('passes through teammates, ignores dead enemies, and is blocked by an outside bubble shield', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    let t = t0 + 2500;
    const a = placePlayer(internals, 'a', 0, 10, 0);
    const mate = placePlayer(internals, 'c', 0, 4, 0);
    const b = placePlayer(internals, 'b', 0, -6, Math.PI);
    a.weapon = 'sniper';
    a.ammo = 4;
    b.alive = false; // dead enemies must be ignored
    b.respawnAt = t + 60_000;
    match.step(t);
    sendInput(match, a, { yaw: 0, pitch: 0, zoom: true, fire: true });
    t += 33;
    match.step(t);
    t += 33;
    match.step(t);
    expect(match.events.some((e) => e.type === 'hit' && e.target === 'b')).toBe(false);
    expect(mate.alive).toBe(true);
    expect(mate.shield).toBe(70);
    expect(match.events.some((e) => e.type === 'hit' && e.target === 'c')).toBe(false);

    // Bubble shield owned by the enemy blocks an outside bolt.
    const m2 = makePlayingMatch();
    t = m2.t + 2500;
    const a2 = placePlayer(m2.internals, 'a', 0, 10, 0);
    const b2 = placePlayer(m2.internals, 'b', 0, -6, Math.PI);
    m2.internals.players.get('c')!.alive = false;
    m2.internals.bubbles.push({ id: 'bub', ownerId: 'b', team: 'bravo', x: 0, y: 1, z: -6, radius: 4.6, expiresAt: t + 10_000 });
    a2.weapon = 'sniper';
    a2.ammo = 4;
    m2.match.step(t);
    sendInput(m2.match, a2, { yaw: 0, pitch: 0, zoom: true, fire: true });
    for (let i = 0; i < 6; i++) {
      t += 33;
      m2.match.step(t);
    }
    expect(b2.alive).toBe(true);
    expect(b2.shield).toBe(70);
    expect(b2.health).toBe(70);
    expect(m2.match.events.some((e) => e.type === 'hit' && e.target === 'b')).toBe(false);
  });

  it('damages vehicles, respects range, and never explodes or damages the owner', () => {
    const { match, internals, t: t0 } = makePlayingMatch();
    let t = t0 + 2500;
    const a = placePlayer(internals, 'a', 0, 20, 0);
    internals.players.get('b')!.alive = false;
    internals.players.get('c')!.alive = false;
    const v = [...internals.vehicles.values()][0];
    v.x = 0;
    v.z = 8;
    v.yaw = 0;
    v.vx = 0;
    v.vz = 0;
    v.driverId = null;
    const before = v.health;
    a.weapon = 'sniper';
    a.ammo = 4;
    match.step(t);
    sendInput(match, a, { yaw: 0, pitch: -0.05, zoom: true, fire: true });
    for (let i = 0; i < 4; i++) {
      t += 33;
      match.step(t);
    }
    expect(v.health).toBeLessThan(before);
    expect(a.alive).toBe(true);
    expect(a.health).toBe(70);
    expect(match.events.some((e) => e.type === 'explosion')).toBe(false);

    // Direct range check: a bolt with only 5 m remaining cannot reach a target 8 m ahead.
    const a2 = internals.players.get('a')!;
    const b2 = placePlayer(internals, 'b', 0, -8, Math.PI);
    b2.alive = true;
    b2.shield = 70;
    b2.health = 70;
    const proj = {
      id: 'bl-range', kind: 'bolt', weapon: 'sniper', ownerId: 'a', team: 'alpha',
      x: 0, y: 1.62, z: 0, vx: 0, vy: 0, vz: -300, stickyTarget: null,
      createdAt: t, fuseAt: t + 5000, dead: false, damage: 115, headshotMultiplier: 4, rangeLeft: 5,
    };
    internals.updateBoltProjectile(proj, t, 0.05);
    expect(proj.dead).toBe(true);
    expect(b2.shield).toBe(70);
    expect(b2.alive).toBe(true);
    expect(a2.alive).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. Geometry, mantling, sliding, collision
// ---------------------------------------------------------------------------

describe('Reviewer B — geometry, mantling and sliding edge cases', () => {
  it('slides into a wall without penetrating or getting stuck', () => {
    const wall = crate('wall', 6, 0, 2, 4, 10); // blocking face at x = 5, expanded x = 4.58
    const ctx: MoveContext = { colliders: [wall], halfSize: 44, speedMultiplier: 1 };
    const state = createMoveState(0, 0, 0, true);
    const ev = newEvents();
    const run = newCommand({ forward: 1, yaw: -Math.PI / 2 }); // +X
    const slide = newCommand({ forward: 1, yaw: -Math.PI / 2, crouch: true });
    for (let i = 0; i < 15; i++) stepMovement(state, run, ctx, 1 / 60, ev);
    expect(ev.slideStarted).toBe(false);
    let started = false;
    let penetrated = false;
    for (let i = 0; i < 80; i++) {
      stepMovement(state, slide, ctx, 1 / 60, ev);
      if (ev.slideStarted) started = true;
      if (state.x > 5 - TUNING_CONFIG.movement.playerRadius + 1e-4) penetrated = true;
      expect(Number.isFinite(state.x) && Number.isFinite(state.z)).toBe(true);
    }
    expect(started).toBe(true);
    expect(penetrated).toBe(false);
    expect(state.x).toBeLessThanOrEqual(5 - TUNING_CONFIG.movement.playerRadius + 1e-4);
    expect(state.onGround).toBe(true);
    // Can leave the wall afterward.
    for (let i = 0; i < 20; i++) stepMovement(state, newCommand({ forward: 1, yaw: Math.PI / 2 }), ctx, 1 / 60, ev);
    expect(state.x).toBeLessThan(4.0);
  });

  it('slides into an arena corner and stays inside bounds and outside wall volumes', () => {
    const walls = [crate('wall-x', 10, 0, 2, 4, 30), crate('wall-z', 0, -10, 30, 4, 2)];
    const ctx: MoveContext = { colliders: walls, halfSize: 12, speedMultiplier: 1 };
    const lim = 12 - TUNING_CONFIG.movement.playerRadius - 0.02;
    for (const yaw of [-Math.PI / 4, Math.PI * 0.75, Math.PI / 4, -Math.PI * 0.75]) {
      const state = createMoveState(0, 0, 0, true);
      const ev = newEvents();
      for (let i = 0; i < 30; i++) stepMovement(state, newCommand({ forward: 1, strafe: 1, yaw, jump: i === 0 }), ctx, 1 / 60, ev);
      for (let i = 0; i < 90; i++) {
        stepMovement(state, newCommand({ forward: 1, strafe: 1, yaw, crouch: i === 0 }), ctx, 1 / 60, ev);
        expect(Math.abs(state.x)).toBeLessThanOrEqual(lim + 1e-6);
        expect(Math.abs(state.z)).toBeLessThanOrEqual(lim + 1e-6);
        expect(Number.isFinite(state.x) && Number.isFinite(state.y) && Number.isFinite(state.z)).toBe(true);
      }
    }
  });

  it('refuses to mantle onto geometry above the clamber limit and never tunnels into it', () => {
    const wall = [crate('wall', 0, -3, 4, 3.2, 4)];
    const ctx: MoveContext = { colliders: wall, halfSize: 44, speedMultiplier: 1 };
    const state = createMoveState(0, 0, -0.57, true);
    const ev = newEvents();
    let started = false;
    for (let i = 0; i < 120; i++) {
      stepMovement(state, newCommand({ forward: 1 }), ctx, 0.05, ev);
      if (ev.mantleStarted) started = true;
    }
    expect(started).toBe(false);
    expect(state.y).toBe(0);
    expect(state.z).toBeGreaterThanOrEqual(-1 + TUNING_CONFIG.movement.playerRadius - 1e-3);
  });

  it('aborts clamber when the landing spot is covered by a taller collider', () => {
    // Crate top 2.4 m in front; a tall pillar sits on its front edge right where the player would land.
    const crateCol = crate('crate', 0, -3, 4, 2.4, 4);
    const pillar = crate('pillar', 0, -1.3, 2, 3.2, 1.0);
    const ctx: MoveContext = { colliders: [crateCol, pillar], halfSize: 44, speedMultiplier: 1 };
    const state = createMoveState(0, 0, -0.5, true);
    const ev = newEvents();
    let started = false;
    for (let i = 0; i < 120; i++) {
      stepMovement(state, newCommand({ forward: 1 }), ctx, 1 / 60, ev);
      if (ev.mantleStarted) started = true;
      // Never enter the tall pillar footprint expanded by the player radius.
      const pMinX = -1 - TUNING_CONFIG.movement.playerRadius + 0.01;
      const pMaxX = 1 + TUNING_CONFIG.movement.playerRadius - 0.01;
      const pMinZ = -1.8 - TUNING_CONFIG.movement.playerRadius + 0.01;
      const pMaxZ = -0.8 + TUNING_CONFIG.movement.playerRadius - 0.01;
      const inside = state.x > pMinX && state.x < pMaxX && state.z > pMinZ && state.z < pMaxZ;
      expect(inside).toBe(false);
    }
    expect(started).toBe(false);
    expect(state.y).toBe(0);
    expect(state.onGround).toBe(true);
  });

  it('keeps clamber inside the arena boundary', () => {
    const half = 12;
    const lim = half - TUNING_CONFIG.movement.playerRadius - 0.02;
    // Crate sits on the edge; clamber target direction pushes toward the boundary.
    const cols = [crate('edge', 0, -half + 1.2, 4, 2.4, 2.2)];
    const ctx: MoveContext = { colliders: cols, halfSize: half, speedMultiplier: 1 };
    const state = createMoveState(0, 0, -half + 3.0, true);
    const ev = newEvents();
    for (let i = 0; i < 120; i++) {
      stepMovement(state, newCommand({ forward: 1 }), ctx, 1 / 60, ev);
      expect(Math.abs(state.x)).toBeLessThanOrEqual(lim + 1e-4);
      expect(Math.abs(state.z)).toBeLessThanOrEqual(lim + 1e-4);
      expect(Number.isFinite(state.y)).toBe(true);
    }
  });

  it('lets a jump at a 2.4 m crate fall back to the floor and then auto-clamber instead of sticking', () => {
    const ctx: MoveContext = { colliders: [crate('crate', 0, -3, 4, 2.4, 4)], halfSize: 44, speedMultiplier: 1 };
    const state = createMoveState(0, 0, 2.5, true);
    const ev = newEvents();
    let jumped = false;
    let mantled = false;
    for (let i = 0; i < 100 && !mantled; i++) {
      stepMovement(state, newCommand({ forward: 1, jump: i === 0 }), ctx, 1 / 60, ev);
      if (ev.jumped) jumped = true;
      if (ev.mantleFinished) mantled = true;
      expect(Number.isFinite(state.x) && Number.isFinite(state.y) && Number.isFinite(state.z)).toBe(true);
    }
    expect(jumped).toBe(true);
    expect(mantled).toBe(true);
    expect(state.onGround).toBe(true);
    expect(state.y).toBeCloseTo(2.4, 5);
    expect(state.mantling).toBe(false);
  });

  it('lets jump input win over auto-clamber at a nearby ledge (N1 regression)', () => {
    // Crate front face sits 1.0 m ahead, inside the auto-clamber probe range (radius + reach),
    // so before the fix the first forward+jump tick started a mantle instead of jumping.
    const ctx: MoveContext = { colliders: [crate('crate', 0, -3, 4, 2.4, 4)], halfSize: 44, speedMultiplier: 1 };
    const state = createMoveState(0, 0, 0, true);
    const ev = newEvents();
    stepMovement(state, newCommand({ forward: 1, yaw: 0, jump: true }), ctx, 1 / 60, ev);
    expect(ev.jumped).toBe(true);
    expect(ev.mantleStarted).toBe(false);
    expect(state.mantling).toBe(false);
    expect(state.onGround).toBe(false);
    expect(state.vy).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 5. BLOCKER B1 — standable tops break 2D hitscan / melee / rocket collision
// ---------------------------------------------------------------------------

describe('Reviewer B — BLOCKER B1: combat collision must respect platform height', () => {
  it('lets pulse-rifle hitscan hit a target on the same 2.4 m crate top', () => {
    const cols = [crate('crate', 0, -3, 4, 2.4, 4)];
    const { match, internals, t: t0 } = makePlayingMatch(cols);
    let t = t0 + 2500;
    const a = placePlayer(internals, 'a', 0, -2, 0, 2.4, -0.05);
    const b = placePlayer(internals, 'b', 0, -4.2, Math.PI, 2.4, 0);
    internals.players.get('c')!.alive = false;
    a.weapon = 'pulse';
    a.ammo = 36;
    match.step(t);
    sendInput(match, a, { yaw: 0, pitch: -0.05, fire: true });
    t += 33;
    match.step(t);
    const hits = match.events.filter((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
    // Three-round pulse burst at 12 damage each should land on the target.
    expect(hits.length).toBeGreaterThan(0);
    expect(b.shield).toBeLessThan(70);
  });

  it('lets ground hitscan hit an enemy standing on a crate top and shoot over low cover', () => {
    const cols = [crate('crate', 0, -4, 4, 2.4, 4), crate('lowwall', 0, 2, 8, 0.9, 1)];
    const { match, internals, t: t0 } = makePlayingMatch(cols);
    let t = t0 + 2500;
    // Ground shooter aims slightly up at the target on the crate.
    const a = placePlayer(internals, 'a', 0, 10, 0, 0, 0.13);
    const b = placePlayer(internals, 'b', 0, -4, Math.PI, 2.4, 0);
    internals.players.get('c')!.alive = false;
    a.weapon = 'pulse';
    a.ammo = 36;
    match.step(t);
    // Low wall at z=2 (top 0.9 m) must not block the eye-height ray (y≈1.62 at z=10 → y≈1.55 at z=2).
    sendInput(match, a, { yaw: 0, pitch: 0.13, fire: true });
    for (let i = 0; i < 45; i++) {
      t += 33;
      match.step(t);
      if (match.events.some((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b')) break;
    }
    expect(match.events.some((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b')).toBe(true);
    expect(b.shield).toBeLessThan(70);
  });

  it('lets void-blade and regular melee hit an enemy on the same crate top', () => {
    const cols = [crate('crate', 0, -3, 4, 2.4, 4)];
    // Void blade.
    {
      const { match, internals, t: t0 } = makePlayingMatch(cols);
      let t = t0 + 2500;
      const a = placePlayer(internals, 'a', 0, -2, 0, 2.4);
      const b = placePlayer(internals, 'b', 0, -3.6, Math.PI, 2.4);
      internals.players.get('c')!.alive = false;
      a.weapon = 'voidblade';
      a.ammo = 100;
      match.step(t);
      sendInput(match, a, { yaw: 0, pitch: 0, fire: true });
      t += 33;
      match.step(t);
      expect(b.alive).toBe(false);
    }
    // Regular melee.
    {
      const { match, internals, t: t0 } = makePlayingMatch(cols);
      let t = t0 + 2500;
      const a = placePlayer(internals, 'a', 0, -2, 0, 2.4);
      const b = placePlayer(internals, 'b', 0, -3.2, Math.PI, 2.4);
      internals.players.get('c')!.alive = false;
      match.step(t);
      sendInput(match, a, { yaw: 0, pitch: 0, melee: true });
      t += 33;
      match.step(t);
      expect(b.shield).toBeLessThan(70);
    }
  });

  it('does not detonate a rocket at the feet of a player standing on a crate top', () => {
    const cols = [crate('crate', 0, -3, 4, 2.4, 4)];
    const { match, internals, t: t0 } = makePlayingMatch(cols);
    let t = t0 + 2500;
    const a = placePlayer(internals, 'a', 0, -2, 0, 2.4, -0.04);
    const b = placePlayer(internals, 'b', 0, -20, Math.PI, 0);
    internals.players.get('c')!.alive = false;
    a.weapon = 'rocket';
    a.ammo = 2;
    match.step(t);
    sendInput(match, a, { yaw: 0, pitch: -0.04, fire: true });
    t += 33;
    match.step(t);
    const boom = match.events.find((e) => e.type === 'explosion');
    // The rocket must actually leave the crate; an immediate self-detonation is a failure.
    if (boom && boom.type === 'explosion') {
      const distFromShooter = Math.hypot(boom.x - a.x, boom.y - (a.y + 1.0), boom.z - a.z);
      expect(distFromShooter).toBeGreaterThan(2.5);
    }
    // Either way the rocket must not damage its owner.
    expect(a.health).toBe(70);
    expect(a.shield).toBe(70);
    void b;
  });
});

// ---------------------------------------------------------------------------
// 6. BLOCKER B2 — first-person viewmodel wall clipping guard
// ---------------------------------------------------------------------------

describe('Reviewer B — BLOCKER B2: viewmodel wall-clip guard', () => {
  it('retracts the viewmodel enough that its muzzle cannot pass through a wall at minimum player clearance', () => {
    const engineSrc = readFileSync(`${process.cwd()}/src/game/engine.ts`, 'utf8');
    const modelsSrc = readFileSync(`${process.cwd()}/src/game/models.ts`, 'utf8');
    const rig = TUNING_CONFIG.weaponRig;
    const radius = TUNING_CONFIG.movement.playerRadius;
    const margin = rig.wallClipMargin;

    // Muzzle reach along -Z from the model origin (view and world share these dimensions).
    const muzzleMatches = [...modelsSrc.matchAll(/muzzle\.set\([^,]+,[^,]+,\s*(-?[0-9.]+)\)/g)];
    expect(muzzleMatches.length).toBeGreaterThan(4);
    const reaches = muzzleMatches.map((m) => Math.abs(Number(m[1]))).filter((r) => r > 0);
    const maxMuzzleReach = Math.max(...reaches);
    expect(maxMuzzleReach).toBeGreaterThan(1.0);

    // Viewmodels are parented directly to viewGroup, unscaled (no viewGroup.scale compensation).
    expect(engineSrc).not.toMatch(/viewGroup\.scale\.set/);
    expect(engineSrc).not.toMatch(/viewModels\.get\([^)]*\)!\.group\.scale/);

    // The solver must use the forward-most (hip) origin and a radius-derived safe distance.
    const worstOriginZ = Math.min(rig.baseZ, rig.adsZ);
    expect(wallClipWorstOriginZ()).toBeCloseTo(worstOriginZ, 10);
    expect(wallClipSafeDistance()).toBeCloseTo(radius - margin, 10);

    const pose = createWallClipPose();
    for (const reach of reaches) {
      const probeMax = wallClipProbeMax(reach);
      const zeroReach = wallClipZeroReach(reach);
      expect(probeMax).toBeGreaterThan(zeroReach);
      expect(zeroReach).toBeCloseTo(reach - worstOriginZ, 10);
      expect(wallClipMaxRetract(reach)).toBeCloseTo(zeroReach - (radius - margin), 10);

      // Open space: no retraction or tilt at or beyond the probe range.
      for (const openDist of [probeMax, probeMax + 0.5, 100]) {
        const open = resolveWallClip(reach, openDist, pose);
        expect(open.block, `reach ${reach} open dist ${openDist}`).toBe(0);
        expect(open.retractZ).toBeCloseTo(0, 10);
        expect(open.tilt).toBeCloseTo(0, 10);
      }

      // At (or inside) the touching-wall clearance the guard is fully engaged and the muzzle
      // stays behind the wall plane with the configured margin.
      for (const closeDist of [radius, radius - 0.02, radius - 0.1, 0]) {
        const close = resolveWallClip(reach, closeDist, pose);
        expect(close.block, `reach ${reach} at close distance ${closeDist} must be fully engaged`).toBe(1);
        expect(
          close.muzzleZ,
          `reach ${reach}: muzzle ${close.muzzleZ.toFixed(3)} crosses safe plane ${-(radius - margin).toFixed(3)}`,
        ).toBeGreaterThanOrEqual(-(radius - margin) - 1e-9);
        expect(close.tilt).toBeCloseTo(Math.max(0, rig.wallClipTilt), 10);
      }

      // Across the whole approach the muzzle must never sit in front of the wall plane, and
      // wall pressure must rise monotonically as the wall gets closer. This also exercises
      // the real touching-wall case, not just an optimistic full-block case.
      let previousBlock = -1;
      const samples = 160;
      for (let i = 0; i <= samples; i++) {
        // Walk from open space (probe max) toward the wall so pressure must rise.
        const dist = probeMax - (probeMax - radius) * (i / samples);
        const solved = resolveWallClip(reach, dist, pose);
        expect(solved.block, `reach ${reach} block bounds at ${dist}`).toBeGreaterThanOrEqual(0);
        expect(solved.block).toBeLessThanOrEqual(1);
        expect(
          solved.muzzleZ,
          `reach ${reach} at wall distance ${dist.toFixed(3)}: muzzle ${solved.muzzleZ.toFixed(3)} is in front of the wall plane`,
        ).toBeGreaterThanOrEqual(-dist - 1e-9);
        expect(solved.block, `reach ${reach} block must be monotonic at ${dist}`).toBeGreaterThanOrEqual(previousBlock - 1e-12);
        previousBlock = solved.block;
      }

      // At exact touching clearance the retract equals the full geometry-derived retract.
      const touching = resolveWallClip(reach, radius, pose);
      expect(touching.retractZ).toBeCloseTo(wallClipMaxRetract(reach), 10);
      expect(wallClipProbeMax(reach) - radius).toBeGreaterThan(0);
      expect(computeWallClipBlock(reach, probeMax + 1)).toBe(0);
      const full = resolveWallClipTuck(reach, 1, pose);
      expect(full.muzzleZ).toBeGreaterThanOrEqual(-(radius - margin) - 1e-9);
    }

    // The engine must actually use this solver and active-weapon muzzle reach, not a fixed tuck.
    expect(engineSrc).toMatch(/resolveWallClipTuck\s*\(/);
    expect(engineSrc).toMatch(/clip\.retractZ/);
    expect(engineSrc).toMatch(/clip\.tilt/);
    expect(engineSrc).toMatch(/Math\.abs\(model\?\.muzzle\.z/);
    expect(engineSrc, 'old fixed 0.34 m tuck must be gone').not.toMatch(/rp\.z\s*\+\s*block\s*\*\s*[0-9.]+/);
  });

  it('keeps the wall probe active at barrel height when the player stands on a crate or platform', () => {
    const engineSrc = readFileSync(`${process.cwd()}/src/game/engine.ts`, 'utf8');
    // Standing on a platform must not disable the wall probe; the probe casts from a height
    // derived from the player's current y and skips colliders below that height.
    const probeSnippet = engineSrc.match(/wallProbeTimer <= 0[\s\S]{0,520}/);
    expect(probeSnippet).not.toBeNull();
    const snippet = probeSnippet![0];
    const disabledOnPlatform = /pred\.y\s*>\s*[0-9.]+\s*\?\s*probeMax\s*:/.test(snippet);
    expect(
      disabledOnPlatform,
      'wall probe is bypassed on platforms, so viewmodels clip into tall walls while standing on crates',
    ).toBe(false);
    // Height-aware probe: barrel height includes pred.y and the ray helper receives probeY.
    expect(snippet).toMatch(/const\s+probeY\s*=\s*this\.pred\.y\s*\+/);
    expect(snippet).toMatch(/raycastColliders\([^;]*probeY\s*\)/);
    expect(engineSrc).toMatch(/top\s*<=\s*probeY\s*\+\s*0\.06/);
    expect(engineSrc).toMatch(/bottom\s*>=\s*probeY\s*\+\s*0\.45/);
    // Throttled probe (bounded raycast rate).
    expect(snippet).toMatch(/wallProbeTimer\s*=\s*0\.08/);
  });
});
