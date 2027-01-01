// Reviewer D — automated bot playtests, traversal fuzzing, TTK measurements and load stress.
// Deterministic: no real timers, Math.random is seeded for every simulation.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { Match } from '../server/match';
import {
  BUILTIN_MAPS,
  buildForgeMap,
  createDefaultForgeDesign,
  defaultSettingsForMode,
  resolveMap,
} from '../shared/maps';
import { COUNTDOWN_MS, PLAYER_RADIUS, WEAPONS } from '../shared/weapons';
import { TUNING_CONFIG, resetTuning } from '../shared/tuning';
import {
  createMoveState,
  stepMovement,
  supportHeightAt,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
  type MoveState,
} from '../shared/movement';
import { EMPTY_INPUT, DEFAULT_SETTINGS } from '../shared/types';
import type {
  GameEvent,
  MapCollider,
  MapDef,
  PickupWeaponId,
  PlayerInput,
  Team,
  Vec3,
} from '../shared/types';
import {
  EnvironmentSampler,
  OcclusionCache,
  createEnvironmentResult,
  createOcclusionResult,
  createSpatialVoicePlan,
  createWhizPlan,
  planSpatialVoice,
  planWhiz,
} from '../src/game/acoustics';
import { BallisticSystem } from '../src/game/ballistics';
import { SoundSystem } from '../src/game/audio';

const TICK = 1000 / 30; // authoritative 30 Hz tick
const STEP = 1 / 60;

// ---------------------------------------------------------------------------
// Seeded RNG
// ---------------------------------------------------------------------------

function withSeed<T>(seed: number, fn: () => T): T {
  const original = Math.random;
  let s = seed >>> 0;
  Math.random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

// ---------------------------------------------------------------------------
// Arena / Match helpers
// ---------------------------------------------------------------------------

const BASE_MAP = resolveMap('umbra_basin');

function arenaMap(colliders: MapCollider[] = [], spawns?: { alpha: Vec3[]; bravo: Vec3[] }): MapDef {
  return {
    ...BASE_MAP,
    id: 'review_d_arena',
    name: 'Review D Arena',
    colliders,
    weaponPads: [],
    vehicles: [],
    hillPoints: [[0, 0, 0]],
    spawns: spawns ?? { alpha: [[0, 0, 24]], bravo: [[0, 0, -24]] },
  };
}

const DUEL_SEEDS = [
  { id: 'a', name: 'Shooter', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Target', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

interface PlayerLike {
  id: string;
  name: string;
  team: Team;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  alive: boolean;
  health: number;
  shield: number;
  maxShieldBase: number;
  overshieldUntil: number;
  lastDamageAt: number;
  weapon: PickupWeaponId;
  secondary: PickupWeaponId;
  ammo: number;
  secondaryAmmo: number;
  moving: boolean;
  onGround: boolean;
  crouching: boolean;
  move: MoveState;
  kills: number;
  frags: number;
  plasmas: number;
  deaths: number;
  equipment: string | null;
}

interface MatchInternals {
  players: Map<string, PlayerLike>;
  applyDamage: (
    target: PlayerLike,
    amount: number,
    attacker: PlayerLike | null,
    info: { kind: string; headshot: boolean; multiplier: number },
    now: number,
  ) => { dealt: number; killed: boolean; shieldBroken: boolean; protected: boolean; hit: boolean };
}

function internalsOf(match: Match): MatchInternals {
  return match as unknown as MatchInternals;
}

function beginDuel(match: Match, waitProtectionMs = TUNING_CONFIG.shields.spawnProtectionMs + 350): number {
  match.step(match.now + COUNTDOWN_MS + 10);
  const start = match.startedAt!;
  let t = start;
  while (t - start < waitProtectionMs) {
    t += TICK;
    match.step(t);
  }
  match.clearEvents();
  return t;
}

function placePlayer(p: PlayerLike, x: number, z: number, yaw: number): void {
  // Reset only the authoritative position fields the movement state owns.
  const state = p.move;
  state.x = x;
  state.y = 0;
  state.z = z;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.onGround = true;
  state.crouching = false;
  state.sliding = false;
  state.mantling = false;
  state.slideTime = 0;
  state.slideCooldown = 0;
  state.mantleTime = 0;
  state.mantleCooldown = 0;
  state.lastCrouch = false;
  p.x = x;
  p.y = 0;
  p.z = z;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.yaw = yaw;
  p.pitch = 0;
  p.onGround = true;
  p.crouching = false;
}

// ---------------------------------------------------------------------------
// Combat measurement helpers
// ---------------------------------------------------------------------------

interface DuelOptions {
  /** Aim at the head sphere instead of the torso. */
  head?: boolean;
  /** Fire from the ground with no scope zoom. */
  hip?: boolean;
  /** Jump on the first firing tick and aim at the torso every tick. */
  air?: boolean;
  /** Start the target with an overshield (140 shield). */
  overshield?: boolean;
}

interface DuelResult {
  killMs: number | null;
  shieldBreakMs: number | null;
  shots: number;
  hits: number;
  headshots: number;
  damage: number;
  airHits: number;
  peakY: number;
  alive: boolean;
  shield: number;
  health: number;
}

function runDuel(weapon: PickupWeaponId, dist: number, opts: DuelOptions = {}): DuelResult {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 90, killGoal: 20, botCount: 0, maxPlayers: 2 };
  const match = new Match({ roomId: 'r-review-d-duel', settings, map: arenaMap(), seeds: DUEL_SEEDS });
  const I = internalsOf(match);
  let t = beginDuel(match);
  const a = I.players.get('a')!;
  const b = I.players.get('b')!;
  placePlayer(a, 0, dist / 2, 0); // yaw 0 faces -Z
  placePlayer(b, 0, -dist / 2, Math.PI);
  a.weapon = weapon;
  a.ammo = WEAPONS[weapon].magazine;
  a.secondary = weapon === 'sidearm' ? 'pulse' : 'sidearm';
  a.secondaryAmmo = WEAPONS[a.secondary].magazine;
  b.weapon = 'sidearm';
  b.ammo = WEAPONS.sidearm.magazine;
  if (opts.overshield) {
    b.overshieldUntil = t + 60_000;
    b.shield = TUNING_CONFIG.shields.maxShield + TUNING_CONFIG.shields.overshieldExtra;
  }
  const zoom = !opts.hip;
  let seq = 0;
  let scan = 0;
  let firstShotAt: number | null = null;
  let shieldBreakAt: number | null = null;
  let killAt: number | null = null;
  let shots = 0;
  let hits = 0;
  let headshots = 0;
  let damage = 0;
  let airHits = 0;
  let peakY = 0;
  const maxSteps = 300; // 10 s of 30 Hz ticks

  for (let i = 0; i < maxSteps && b.alive; i++) {
    let pitch = 0;
    if (!opts.head) {
      // Torso aim. In the air test, track the torso as the shooter rises and falls.
      const eye = (opts.air ? a.y : 0) + TUNING_CONFIG.movement.playerEye;
      pitch = Math.atan2(0.95 - eye, dist);
    }
    const input: PlayerInput = {
      ...EMPTY_INPUT,
      seq: ++seq,
      yaw: 0,
      pitch,
      zoom,
      fire: true,
      jump: Boolean(opts.air && i === 0),
    };
    match.handleInput('a', input);
    t += TICK;
    match.step(t);
    peakY = Math.max(peakY, a.y);
    const airborneNow = a.y > 0.2;
    while (scan < match.events.length) {
      const ev = match.events[scan++];
      if (ev.type === 'shot' && ev.playerId === 'a') {
        shots++;
        if (firstShotAt === null) firstShotAt = t;
      } else if (ev.type === 'hit' && ev.by === 'a' && ev.target === 'b') {
        hits++;
        damage += ev.damage;
        if (ev.headshot) headshots++;
        if (ev.shieldBroken && shieldBreakAt === null) shieldBreakAt = t;
        if (airborneNow) airHits++;
      }
    }
    if (!b.alive && killAt === null) killAt = t;
  }
  return {
    killMs: killAt !== null && firstShotAt !== null ? killAt - firstShotAt : null,
    shieldBreakMs: shieldBreakAt !== null && firstShotAt !== null ? shieldBreakAt - firstShotAt : null,
    shots,
    hits,
    headshots,
    damage,
    airHits,
    peakY,
    alive: b.alive,
    shield: b.shield,
    health: b.health,
  };
}

// ---------------------------------------------------------------------------
// Movement helpers
// ---------------------------------------------------------------------------

function box(id: string, x: number, y: number, z: number, w: number, h: number, d: number): MapCollider {
  return { id, pos: [x, y, z], size: [w, h, d], style: 'crate' };
}

function crate(id: string, x: number, z: number, w: number, h: number, d: number): MapCollider {
  return box(id, x, h / 2, z, w, h, d);
}

function makeEvents(): MoveEvents {
  return { jumped: false, landed: false, landingSpeed: 0, slideStarted: false, slideEnded: false, mantleStarted: false, mantleFinished: false };
}

function makeCommand(patch: Partial<MoveCommand> = {}): MoveCommand {
  return { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false, ...patch };
}

function makeContext(colliders: MapCollider[], halfSize = 30): MoveContext {
  return { colliders, halfSize, speedMultiplier: 1 };
}

/** Returns the id of a collider the player's body cylinder still intersects. Platform tops at the feet are clear. */
function colliderOverlap(x: number, y: number, z: number, colliders: MapCollider[], radius = PLAYER_RADIUS): string | null {
  const height = TUNING_CONFIG.movement.playerHeight;
  for (const c of colliders) {
    const top = c.pos[1] + c.size[1] / 2;
    const bottom = c.pos[1] - c.size[1] / 2;
    if (top <= y + 0.08) continue; // standing on / already above this top
    if (bottom >= y + height) continue; // overhead, above the head
    const minX = c.pos[0] - c.size[0] / 2;
    const maxX = c.pos[0] + c.size[0] / 2;
    const minZ = c.pos[2] - c.size[2] / 2;
    const maxZ = c.pos[2] + c.size[2] / 2;
    const nx = Math.max(minX, Math.min(x, maxX));
    const nz = Math.max(minZ, Math.min(z, maxZ));
    const d = Math.hypot(x - nx, z - nz);
    if (d < radius - 0.015) return c.id;
  }
  return null;
}

// ===========================================================================
// 1. Movement & traversal stress tests
// ===========================================================================

describe('Reviewer D — movement and traversal stress', () => {
  beforeEach(() => resetTuning());

  it('diagonal corner mantles and seam mantles land cleanly on 2.4 m cover', () => {
    // Diagonal approach toward the centre of a 4x2.4x4 crate from outside its corner.
    {
      const colliders = [crate('crate', 0, 0, 4, 2.4, 4)];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      const yaw = Math.atan2(-2.6, -2.6); // faces (+X, +Z), straight at the crate centre
      const s = createMoveState(-2.6, 0, -2.6, true);
      let started = false;
      let finished = false;
      for (let i = 0; i < 180 && !finished; i++) {
        stepMovement(s, makeCommand({ forward: 1, yaw }), ctx, STEP, ev);
        if (ev.mantleStarted) started = true;
        if (ev.mantleFinished) finished = true;
      }
      expect(started).toBe(true);
      expect(finished).toBe(true);
      expect(s.y).toBeCloseTo(2.4, 5);
      expect(s.onGround).toBe(true);
      expect(s.mantling).toBe(false);
      expect(supportHeightAt(s.x, s.z, PLAYER_RADIUS, colliders)).toBeCloseTo(2.4, 5);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
      expect(Math.abs(s.x)).toBeLessThanOrEqual(30);
      expect(Math.abs(s.z)).toBeLessThanOrEqual(30);
    }

    // Approach the seam between two side-by-side crates.
    {
      const colliders = [crate('c1', -2, 0, 4, 2.4, 4), crate('c2', 2, 0, 4, 2.4, 4)];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      const s = createMoveState(0, 0, 3.5, true);
      let started = false;
      let finished = false;
      for (let i = 0; i < 240 && !finished; i++) {
        stepMovement(s, makeCommand({ forward: 1 }), ctx, STEP, ev);
        if (ev.mantleStarted) started = true;
        if (ev.mantleFinished) finished = true;
      }
      expect(started).toBe(true);
      expect(finished).toBe(true);
      expect(s.y).toBeCloseTo(2.4, 5);
      expect(s.onGround).toBe(true);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
      expect(Math.abs(s.x)).toBeLessThan(0.25);
    }
  });

  it('refuses a mantle when the landing top is blocked by a taller collider or a low ceiling', () => {
    // Platform 2.4 m high, with a tall post standing in the landing zone.
    {
      const colliders = [
        crate('platform', 0, -3, 4, 2.4, 4), // z in [-5, -1], top 2.4
        box('blocker', 0, 3, -1.4, 1, 6, 0.6), // z in [-1.7, -1.1], top 6 m
      ];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      const s = createMoveState(0, 0, -0.57, true);
      let started = false;
      let finished = false;
      for (let i = 0; i < 180; i++) {
        stepMovement(s, makeCommand({ forward: 1 }), ctx, STEP, ev);
        if (ev.mantleStarted) started = true;
        if (ev.mantleFinished) finished = true;
      }
      expect(started).toBe(false);
      expect(finished).toBe(false);
      expect(s.mantling).toBe(false);
      expect(s.y).toBe(0);
      expect(s.onGround).toBe(true);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
      // Still held outside the platform face (z = -1 + radius = -0.58).
      expect(s.z).toBeGreaterThan(-0.6);
      expect(s.z).toBeLessThan(-0.4);
    }

    // 1.2 m platform with a ceiling only 1.2 m above its top (player needs 1.8 m).
    {
      const colliders = [
        crate('platform', 0, -3, 4, 1.2, 4), // top 1.2, z in [-5, -1]
        box('ceiling', 0, 2.6, -3, 4, 0.4, 4), // bottom 2.4, top 2.8
      ];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      const s = createMoveState(0, 0, -0.57, true);
      let started = false;
      let finished = false;
      for (let i = 0; i < 180; i++) {
        stepMovement(s, makeCommand({ forward: 1 }), ctx, STEP, ev);
        if (ev.mantleStarted) started = true;
        if (ev.mantleFinished) finished = true;
      }
      expect(started).toBe(false);
      expect(finished).toBe(false);
      expect(s.mantling).toBe(false);
      expect(s.y).toBe(0);
      expect(s.onGround).toBe(true);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
      expect(s.z).toBeGreaterThan(-0.6);
      expect(s.z).toBeLessThan(-0.4);
    }
  });

  it('slides into walls, corners and the arena edge without embedding, bouncing back or boosting forever', () => {
    // Flat wall at z = -3.
    {
      const colliders = [box('wall', 0, 2, -4, 10, 4, 2)];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      const s = createMoveState(0, 0, 3, true);
      for (let i = 0; i < 20; i++) stepMovement(s, makeCommand({ forward: 1 }), ctx, STEP, ev);
      stepMovement(s, makeCommand({ forward: 1, crouch: true }), ctx, STEP, ev);
      expect(ev.slideStarted).toBe(true);
      const boosted = Math.hypot(s.vx, s.vz);
      let overlaps = 0;
      let ended = false;
      let maxSpeed = boosted;
      for (let i = 0; i < 90; i++) {
        stepMovement(s, makeCommand({ forward: 1, crouch: true }), ctx, STEP, ev);
        if (ev.slideEnded) ended = true;
        maxSpeed = Math.max(maxSpeed, Math.hypot(s.vx, s.vz));
        if (colliderOverlap(s.x, s.y, s.z, colliders)) overlaps++;
      }
      expect(overlaps).toBe(0);
      expect(ended).toBe(true);
      expect(s.sliding).toBe(false);
      expect(s.onGround).toBe(true);
      // Face is at z = -3; the player radius holds the body at z = -2.58.
      expect(s.z).toBeGreaterThan(-2.6);
      expect(s.z).toBeLessThan(-2.5);
      expect(maxSpeed).toBeLessThanOrEqual(TUNING_CONFIG.movement.walkSpeed * 1.75 + 1.5 + 1e-6);
      // Can turn around and leave the wall.
      for (let i = 0; i < 60; i++) stepMovement(s, makeCommand({ forward: -1 }), ctx, STEP, ev);
      expect(s.z).toBeGreaterThan(2);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
    }

    // 90-degree inner corner at (-4, -4).
    {
      const colliders = [box('north', 0, 2, -5, 12, 4, 2), box('west', -5, 2, 0, 2, 4, 12)];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      // Start at (0, 2) facing the corner (-4, -4).
      const dirX = -4;
      const dirZ = -6;
      const len = Math.hypot(dirX, dirZ);
      const yaw = Math.atan2(-(dirX / len), -(dirZ / len));
      const s = createMoveState(0, 0, 2, true);
      let overlaps = 0;
      let ended = false;
      let started = false;
      for (let i = 0; i < 120; i++) {
        const crouch = i >= 16;
        stepMovement(s, makeCommand({ forward: 1, crouch }), ctx, STEP, ev);
        if (ev.slideStarted) started = true;
        if (ev.slideEnded) ended = true;
        if (colliderOverlap(s.x, s.y, s.z, colliders)) overlaps++;
      }
      expect(overlaps).toBe(0);
      expect(started).toBe(true);
      expect(ended).toBe(true);
      expect(s.x).toBeGreaterThan(-3.6);
      expect(s.z).toBeGreaterThan(-3.6);
      // Walk out of the corner toward open floor (+X, +Z).
      const awayYaw = Math.atan2(-(4 / len), -(6 / len));
      for (let i = 0; i < 90; i++) stepMovement(s, makeCommand({ forward: 1, yaw: awayYaw }), ctx, STEP, ev);
      expect(s.x).toBeGreaterThan(-2);
      expect(s.z).toBeGreaterThan(0);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
    }

    // Slide off the arena edge: clamped, never out of bounds.
    {
      const ctx = makeContext([], 12);
      const ev = makeEvents();
      const s = createMoveState(0, 0, 0, true);
      for (let i = 0; i < 20; i++) stepMovement(s, makeCommand({ forward: 1 }), ctx, STEP, ev);
      stepMovement(s, makeCommand({ forward: 1, crouch: true }), ctx, STEP, ev);
      const lim = 12 - PLAYER_RADIUS - 0.02;
      for (let i = 0; i < 90; i++) {
        stepMovement(s, makeCommand({ forward: 1, crouch: true }), ctx, STEP, ev);
        expect(Math.abs(s.x)).toBeLessThanOrEqual(lim + 1e-6);
        expect(Math.abs(s.z)).toBeLessThanOrEqual(lim + 1e-6);
      }
      expect(s.sliding).toBe(false);
      expect(s.onGround).toBe(true);
    }
  });

  it('ends a slide cleanly when sliding off a 2.4 m platform', () => {
    const colliders = [crate('crate', 0, 0, 4, 2.4, 4)];
    const ctx = makeContext(colliders);
    const ev = makeEvents();
    const s = createMoveState(0, 2.4, 0, true);
    for (let i = 0; i < 10; i++) stepMovement(s, makeCommand({ forward: 1 }), ctx, STEP, ev);
    stepMovement(s, makeCommand({ forward: 1, crouch: true }), ctx, STEP, ev);
    let leftTop = false;
    let landed = false;
    let slideEnded = false;
    let overlaps = 0;
    for (let i = 0; i < 180; i++) {
      stepMovement(s, makeCommand({ forward: 1, crouch: true }), ctx, STEP, ev);
      if (s.y < 2.0) leftTop = true;
      if (leftTop && ev.landed) landed = true;
      if (ev.slideEnded) slideEnded = true;
      if (colliderOverlap(s.x, s.y, s.z, colliders)) overlaps++;
    }
    expect(leftTop).toBe(true);
    expect(landed).toBe(true);
    expect(slideEnded).toBe(true);
    expect(s.sliding).toBe(false);
    expect(s.onGround).toBe(true);
    expect(s.y).toBe(0);
    expect(overlaps).toBe(0);
  });

  it('jump spam never double-jumps; crouch holds jumps; jump is blocked during a slide; mantle cannot overlap a slide', () => {
    // Held jump: one jump per landing, floaty apex respected.
    {
      const ctx = makeContext([]);
      const ev = makeEvents();
      const s = createMoveState(0, 0, 0, true);
      const cfg = TUNING_CONFIG.movement;
      const expectedApex = (cfg.jumpSpeed * cfg.jumpSpeed) / (2 * cfg.gravity);
      let jumps = 0;
      let doubleJumps = 0;
      let maxY = 0;
      let wasOnGround = true;
      for (let i = 0; i < 300; i++) {
        stepMovement(s, makeCommand({ jump: true }), ctx, STEP, ev);
        if (ev.jumped) {
          jumps++;
          if (!wasOnGround) doubleJumps++;
        }
        wasOnGround = s.onGround;
        maxY = Math.max(maxY, s.y);
      }
      expect(doubleJumps).toBe(0);
      expect(jumps).toBeGreaterThanOrEqual(3);
      expect(jumps).toBeLessThanOrEqual(5);
      expect(maxY).toBeGreaterThan(expectedApex - 0.12);
      expect(maxY).toBeLessThan(expectedApex + 0.12);
      // Releasing jump lets the final arc land normally at ground level.
      for (let i = 0; i < 120 && !s.onGround; i++) stepMovement(s, makeCommand(), ctx, STEP, ev);
      expect(s.onGround).toBe(true);
      expect(s.y).toBe(0);
    }

    // Holding crouch on the ground prevents jumping entirely.
    {
      const ctx = makeContext([]);
      const ev = makeEvents();
      const s = createMoveState(0, 0, 0, true);
      for (let i = 0; i < 30; i++) {
        stepMovement(s, makeCommand({ jump: true, crouch: true }), ctx, STEP, ev);
        expect(ev.jumped).toBe(false);
        expect(s.y).toBe(0);
      }
      stepMovement(s, makeCommand({ jump: true, crouch: false }), ctx, STEP, ev);
      expect(ev.jumped).toBe(true);
    }

    // Slide into a 2.4 m crate while holding crouch + jump: no jumping or
    // mantling during the slide; clamber starts only after the slide ends.
    {
      const colliders = [crate('crate', 0, -3, 4, 2.4, 4)];
      const ctx = makeContext(colliders);
      const ev = makeEvents();
      const s = createMoveState(0, 0, 4, true);
      let slideStarted = false;
      let slideEnded = false;
      let mantleStarted = false;
      let mantleFinished = false;
      let bothAtOnce = false;
      let jumpedWhileCrouched = false;
      let overlaps = 0;
      for (let i = 0; i < 150 && !mantleFinished; i++) {
        const crouch = i >= 12;
        stepMovement(s, makeCommand({ forward: 1, crouch, jump: i >= 12 }), ctx, STEP, ev);
        if (ev.slideStarted) slideStarted = true;
        if (ev.slideEnded) slideEnded = true;
        if (ev.mantleStarted) mantleStarted = true;
        if (ev.mantleFinished) mantleFinished = true;
        if (ev.jumped) jumpedWhileCrouched = true;
        if (s.sliding && s.mantling) bothAtOnce = true;
        if (!s.mantling && colliderOverlap(s.x, s.y, s.z, colliders)) overlaps++;
      }
      expect(slideStarted).toBe(true);
      expect(slideEnded).toBe(true);
      expect(mantleStarted).toBe(true);
      expect(mantleFinished).toBe(true);
      expect(bothAtOnce).toBe(false);
      expect(jumpedWhileCrouched).toBe(false);
      expect(overlaps).toBe(0);
      expect(s.y).toBeCloseTo(2.4, 5);
      expect(s.onGround).toBe(true);
      expect(colliderOverlap(s.x, s.y, s.z, colliders)).toBeNull();
    }
  });

  it('seeded fuzz traversal across all three built-in arenas never embeds, escapes bounds or produces NaN', { timeout: 20000 }, () => {
    let totalSlides = 0;
    let totalSteps = 0;
    for (let mapIndex = 0; mapIndex < BUILTIN_MAPS.length; mapIndex++) {
      const map = BUILTIN_MAPS[mapIndex];
      const ctx = makeContext(map.colliders, map.halfSize);
      const lim = map.halfSize - PLAYER_RADIUS - 0.02 + 1e-6;
      const spawns = [...map.spawns.alpha, ...map.spawns.bravo];
      // Players can stand on clamber-able tops (<= mantle.maxHeight) and jump from them.
      const moveCfg = TUNING_CONFIG.movement;
      const apex = (moveCfg.jumpSpeed * moveCfg.jumpSpeed) / (2 * moveCfg.gravity);
      // Ledges inside the clamber window can chain (e.g. Umbra 2.6 m cover -> 4.2 m ring tower),
      // so the physical ceiling is the tallest collider top plus one full jump arc.
      const tallestTop = Math.max(0, ...map.colliders.map((c) => c.pos[1] + c.size[1] / 2));
      // Discrete integration adds a small fraction of a tick of apex; keep a tight 0.25 m margin.
      const heightLimit = tallestTop + apex + 0.25;
      withSeed(0x51a7 + mapIndex * 7919, () => {
        for (let run = 0; run < 24; run++) {
          const spawn = spawns[(run * 5) % spawns.length];
          const s = createMoveState(spawn[0], spawn[1], spawn[2], true);
          const ev = makeEvents();
          let forward = 1;
          let strafe = 0;
          let yaw = (run * 1.37) % (Math.PI * 2);
          const crouchStart = 70 + (run % 5) * 17;
          const crouchEnd = crouchStart + 26;
          for (let i = 0; i < 320; i++) {
            if (i % 13 === 0) {
              const r = Math.random();
              forward = r < 0.62 ? 1 : r < 0.82 ? -1 : 0;
              strafe = Math.random() < 0.45 ? (Math.random() < 0.5 ? 1 : -1) : 0;
            }
            if (i % 9 === 0) yaw += (Math.random() - 0.5) * 1.5;
            const jump = Math.random() < 0.04;
            const crouch = (i >= crouchStart && i <= crouchEnd) || (i >= crouchStart + 130 && i <= crouchStart + 152);
            stepMovement(s, makeCommand({ forward, strafe, yaw, jump, crouch }), ctx, 1 / 30, ev);
            totalSteps++;
            if (ev.slideStarted) totalSlides++;
            expect(Number.isFinite(s.x + s.y + s.z + s.vx + s.vy + s.vz)).toBe(true);
            expect(Math.abs(s.x)).toBeLessThanOrEqual(lim);
            expect(Math.abs(s.z)).toBeLessThanOrEqual(lim);
            expect(s.y).toBeGreaterThanOrEqual(-1e-4);
            // Height is bounded by the highest clamber-able top plus one full jump arc.
            expect(s.y, `${map.id} run ${run} step ${i} exceeded reachable height`).toBeLessThanOrEqual(heightLimit);
            expect(Math.hypot(s.vx, s.vz)).toBeLessThanOrEqual(TUNING_CONFIG.movement.walkSpeed * 1.75 + 1.5 + 1e-4);
            if (!s.mantling) {
              // Tolerance is slightly tighter than collision resolution to catch real embedding.
              const overlap = colliderOverlap(s.x, s.y, s.z, map.colliders);
              if (overlap) {
                throw new Error(`${map.id} run ${run} step ${i}: player embedded in ${overlap} at (${s.x.toFixed(2)}, ${s.y.toFixed(2)}, ${s.z.toFixed(2)})`);
              }
            }
          }
        }
      });
    }
    expect(totalSteps).toBeGreaterThan(20_000);
    expect(totalSlides).toBeGreaterThan(0);
  });

  it('mantle is reachable on Forge crates and Umbra ring covers, while Citadel Nine and Frostline stay above the clamber envelope', () => {
    const cfg = TUNING_CONFIG.movement.mantle;
    const forge = buildForgeMap(createDefaultForgeDesign('Review D'));
    const forgeMantlable = forge.colliders.filter((c) => {
      const top = c.pos[1] + c.size[1] / 2;
      return top >= cfg.minHeight && top <= cfg.maxHeight;
    });
    expect(forgeMantlable.length).toBeGreaterThan(0);

    const counts = new Map(
      BUILTIN_MAPS.map((m) => {
        const tops = m.colliders.map((c) => c.pos[1] + c.size[1] / 2);
        return [
          m.id,
          {
            minTop: Math.min(...tops),
            mantlable: tops.filter((top) => top >= cfg.minHeight && top <= cfg.maxHeight).length,
          },
        ] as const;
      }),
    );
    // Umbra Basin's 2.6 m ring covers now sit inside the 2.8 m clamber window.
    expect(counts.get('umbra_basin')!.mantlable).toBeGreaterThanOrEqual(2);
    expect(counts.get('umbra_basin')!.minTop).toBeLessThanOrEqual(cfg.maxHeight);
    // Citadel Nine and Frostline have no low ledge in the clamber window yet.
    for (const id of ['citadel_nine', 'frostline']) {
      const entry = counts.get(id)!;
      expect(entry.minTop, `${id} lowest top`).toBeGreaterThan(cfg.maxHeight);
      expect(entry.mantlable, `${id} mantlable count`).toBe(0);
    }
  });

  it('server Match applies human slide and mantle inputs and exposes movement flags on snapshots', () => {
    const colliders = [crate('crate', 0, -3, 4, 2.4, 4)];
    const map = arenaMap(colliders, { alpha: [[0, 0, 6]], bravo: [[-10, 0, 10]] });
    const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 60, killGoal: 10, botCount: 0, maxPlayers: 2 };
    const match = new Match({ roomId: 'r-review-d-move', settings, map, seeds: DUEL_SEEDS });
    const I = internalsOf(match);
    let t = beginDuel(match, 100);
    const a = I.players.get('a')!;
    let sawSnapshotSliding = false;
    let sawSnapshotMantling = false;
    let overlaps = 0;
    for (let tick = 0; tick < 90; tick++) {
      const crouch = tick >= 8;
      // Run into the crate, then stop pressing forward once clamber starts so the
      // player settles on top instead of walking off the far edge.
      const forward = !sawSnapshotMantling ? 1 : 0;
      const input: PlayerInput = { ...EMPTY_INPUT, seq: tick + 1, forward, yaw: 0, crouch, jump: tick >= 8 && tick < 30 };
      match.handleInput('a', input);
      t += TICK;
      match.step(t);
      const snap = match.buildSnapshot('a').players.find((p) => p.id === 'a')!;
      if (snap.sliding) sawSnapshotSliding = true;
      if (snap.mantling) sawSnapshotMantling = true;
      if (!a.move.mantling && colliderOverlap(a.x, a.y, a.z, colliders)) overlaps++;
    }
    expect(sawSnapshotSliding).toBe(true);
    expect(sawSnapshotMantling).toBe(true);
    expect(overlaps).toBe(0);
    expect(a.alive).toBe(true);
    expect(a.onGround).toBe(true);
    expect(a.y).toBeCloseTo(2.4, 5);
    expect(a.move.mantling).toBe(false);
    expect(colliderOverlap(a.x, a.y, a.z, colliders)).toBeNull();
  });
});

// ===========================================================================
// 2. Halo 3 TTK, jump-shoot accuracy and shield recharge
// ===========================================================================

describe('Reviewer D — Halo 3 TTK, jump-shoot and shield balance', () => {
  beforeEach(() => resetTuning());

  it('pulse rifle body TTK stays inside the Halo band at close, medium and long range', () => {
    const measured: { range: number; killMs: number; shieldBreakMs: number | null; shots: number }[] = [];
    for (const range of [5, 15, 30]) {
      const r = runDuel('pulse', range);
      measured.push({ range, killMs: r.killMs ?? -1, shieldBreakMs: r.shieldBreakMs, shots: r.shots });
      expect(r.alive, `range ${range}`).toBe(false);
      expect(r.headshots, `range ${range} body-only aim must not headshot`).toBe(0);
      expect(r.hits, `range ${range}`).toBeGreaterThanOrEqual(12);
      expect(r.shots, `range ${range}`).toBeGreaterThanOrEqual(4);
      expect(r.shots, `range ${range}`).toBeLessThanOrEqual(6);
      // Shield break lands after two to three bursts; kill needs the full cleanup.
      expect(r.shieldBreakMs, `range ${range}`).not.toBeNull();
      expect(r.shieldBreakMs!).toBeGreaterThanOrEqual(350);
      expect(r.shieldBreakMs!).toBeLessThanOrEqual(1000);
      // 1.2 s lower edge allows the 30 Hz tick quantization (12 ticks = 400 ms per volley).
      expect(r.killMs, `pulse body TTK at ${range} m (measured ${r.killMs} ms)`).not.toBeNull();
      expect(r.killMs!).toBeGreaterThanOrEqual(1190);
      expect(r.killMs!).toBeLessThanOrEqual(2600);
    }
    expect(measured.length).toBe(3);
  });

  it('pulse rifle perfect-headshot TTK stays in the Halo band instead of a twitch-shooter 3-burst', () => {
    // BLOCKER CANDIDATE: at the shipped 12-damage tuning this resolves at 800 ms
    // (shield break at 400 ms, dead on the third burst). Halo 3's ideal kill is
    // 1.2-2.6 s, so this test requires at least ~1.2 s of shield + health cleanup.
    const r = runDuel('pulse', 15, { head: true });
    expect(r.alive).toBe(false);
    expect(r.headshots).toBeGreaterThanOrEqual(9);
    expect(r.shots).toBeGreaterThanOrEqual(3);
    expect(r.killMs, 'pulse perfect-headshot TTK (ms)').not.toBeNull();
    expect(
      r.killMs!,
      `pulse perfect-headshot TTK is ${r.killMs} ms (${r.shots} bursts, shield break ${r.shieldBreakMs} ms); expected >= 1190 ms for Halo 3 pacing`,
    ).toBeGreaterThanOrEqual(1190);
    expect(r.killMs!).toBeLessThanOrEqual(2600);
  });

  it('sidearm, shotgun, sniper and overshield encounters match the intended sandbox pacing', () => {
    // Sidearm: 7 body shots, ~1.8 s.
    {
      const r = runDuel('sidearm', 15);
      expect(r.alive).toBe(false);
      expect(r.shots).toBe(7);
      expect(r.headshots).toBe(0);
      expect(r.killMs!).toBeGreaterThanOrEqual(1600);
      expect(r.killMs!).toBeLessThanOrEqual(2200);
      expect(r.shieldBreakMs!).toBeGreaterThanOrEqual(700);
      expect(r.shieldBreakMs!).toBeLessThanOrEqual(1200);
    }

    // Shotgun: two close-range blasts (~1.07 s).
    {
      const r = runDuel('shotgun', 5);
      expect(r.alive).toBe(false);
      expect(r.shots).toBe(2);
      expect(r.killMs!).toBeGreaterThanOrEqual(950);
      expect(r.killMs!).toBeLessThanOrEqual(1400);
    }

    // Sniper body at 20 m and 60 m: two physical bolts, travel time included.
    {
      const near = runDuel('sniper', 20);
      expect(near.alive).toBe(false);
      expect(near.shots).toBe(2);
      expect(near.headshots).toBe(0);
      expect(near.shieldBreakMs!).toBeGreaterThanOrEqual(0);
      expect(near.shieldBreakMs!).toBeLessThan(120);
      expect(near.killMs!).toBeGreaterThanOrEqual(1300);
      expect(near.killMs!).toBeLessThanOrEqual(1900);

      const far = runDuel('sniper', 60);
      expect(far.alive).toBe(false);
      expect(far.shots).toBe(2);
      expect(far.headshots).toBe(0);
      expect(far.killMs!).toBeGreaterThanOrEqual(1350);
      expect(far.killMs!).toBeLessThanOrEqual(2000);
      // Long-range bolt travel is included in the first hit timing.
      expect(far.shieldBreakMs!).toBeGreaterThan(near.shieldBreakMs!);
      expect(far.shieldBreakMs!).toBeLessThanOrEqual(260);
    }

    // Sniper headshot: one bolt, lethal, travel time visible at 60 m but still crisp.
    {
      const near = runDuel('sniper', 20, { head: true });
      expect(near.alive).toBe(false);
      expect(near.shots).toBe(1);
      expect(near.headshots).toBe(1);
      expect(near.killMs!).toBeLessThanOrEqual(80);

      const far = runDuel('sniper', 60, { head: true });
      expect(far.alive).toBe(false);
      expect(far.shots).toBe(1);
      expect(far.headshots).toBe(1);
      // 480 m/s bolt at 60 m is ~125 ms nominal; 30 Hz tick quantization lands it near 100 ms.
      expect(far.killMs!).toBeGreaterThanOrEqual(50);
      expect(far.killMs!).toBeLessThanOrEqual(260);
    }

    // Overshield (140 shield): a longer fight, never a one-burst wipe.
    {
      const r = runDuel('pulse', 15, { overshield: true });
      expect(r.alive).toBe(false);
      expect(r.shots).toBeGreaterThanOrEqual(5);
      expect(r.shots).toBeLessThanOrEqual(8);
      expect(r.headshots).toBe(0);
      expect(r.shieldBreakMs!).toBeGreaterThanOrEqual(1000);
      expect(r.shieldBreakMs!).toBeLessThanOrEqual(1800);
      expect(r.killMs!).toBeGreaterThanOrEqual(1800);
      expect(r.killMs!).toBeLessThanOrEqual(3200);
    }
  });

  it('jump-shooting has no accuracy tax: mid-air bursts hit and the kill time matches a grounded fight', () => {
    const grounded = runDuel('pulse', 15);
    const airborne = runDuel('pulse', 15, { air: true });
    expect(airborne.alive).toBe(false);
    // The shooter really left the ground on a Halo-sized arc and landed hits while airborne.
    expect(airborne.peakY).toBeGreaterThan(2.2);
    expect(airborne.peakY).toBeLessThanOrEqual((TUNING_CONFIG.movement.jumpSpeed ** 2) / (2 * TUNING_CONFIG.movement.gravity) + 0.12);
    expect(airborne.airHits).toBeGreaterThanOrEqual(3);
    expect(airborne.headshots).toBe(0);
    expect(airborne.hits).toBeGreaterThanOrEqual(12);
    // No extra spread, movement penalty or TTK delay while jumping.
    expect(airborne.killMs!).toBeGreaterThanOrEqual(1190);
    expect(airborne.killMs!).toBeLessThanOrEqual(2600);
    expect(Math.abs(airborne.killMs! - grounded.killMs!)).toBeLessThanOrEqual(TICK + 1);
    // Guard the tuning promise: airSpreadMultiplier is effectively neutral (Halo hip-fire stays crisp).
    for (const id of ['pulse', 'sidearm', 'shotgun'] as const) {
      expect(TUNING_CONFIG.weapons[id].airSpreadMultiplier).toBeGreaterThanOrEqual(0.95);
      expect(TUNING_CONFIG.weapons[id].airSpreadMultiplier).toBeLessThanOrEqual(1.1);
    }
  });

  it('shield recharge waits 4 s, refills in ~2.3 s, restarts after a shield break and never heals health', () => {
    const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 90, killGoal: 20, botCount: 0, maxPlayers: 2 };
    const match = new Match({ roomId: 'r-review-d-shield', settings, map: arenaMap(), seeds: DUEL_SEEDS });
    const I = internalsOf(match);
    let t = beginDuel(match);
    const a = I.players.get('a')!;
    const b = I.players.get('b')!;
    const info = { kind: 'pulse', headshot: false, multiplier: 1 };

    // 35 shield damage, no health damage.
    const firstHit = I.applyDamage(b, 35, a, info, t);
    expect(firstHit).toMatchObject({ hit: true, killed: false, shieldBroken: false });
    expect(b.shield).toBe(TUNING_CONFIG.shields.maxShield - 35);
    expect(b.health).toBe(TUNING_CONFIG.shields.maxHealth);
    const damageAt = t;

    let regenAt: number | null = null;
    let fullAt: number | null = null;
    for (let i = 0; i < 400 && fullAt === null; i++) {
      t += TICK;
      match.step(t);
      if (regenAt === null && b.shield > TUNING_CONFIG.shields.maxShield - 35 + 0.001) regenAt = t;
      if (b.shield >= TUNING_CONFIG.shields.maxShield - 0.001) fullAt = t;
    }
    expect(regenAt).not.toBeNull();
    expect(fullAt).not.toBeNull();
    const delay = regenAt! - damageAt;
    const fullDelay = fullAt! - damageAt;
    const expectedFullDelay = TUNING_CONFIG.shields.rechargeDelayMs + (35 / TUNING_CONFIG.shields.rechargeRate) * 1000;
    expect(delay).toBeGreaterThanOrEqual(TUNING_CONFIG.shields.rechargeDelayMs - 50);
    expect(delay).toBeLessThanOrEqual(TUNING_CONFIG.shields.rechargeDelayMs + 50);
    expect(fullDelay).toBeGreaterThanOrEqual(expectedFullDelay - 80);
    expect(fullDelay).toBeLessThanOrEqual(expectedFullDelay + 80);
    // Tuned 4 s delay + ~1.17 s refill for 35 points = ~5.17 s.
    expect(delay).toBeGreaterThanOrEqual(3950);
    expect(delay).toBeLessThanOrEqual(4050);
    expect(fullDelay).toBeGreaterThanOrEqual(5080);
    expect(fullDelay).toBeLessThanOrEqual(5260);
    expect(b.health).toBe(TUNING_CONFIG.shields.maxHealth);

    // Shield break (80 damage through the full 70 shield + 10 health).
    const breakHit = I.applyDamage(b, 80, a, info, t);
    expect(breakHit).toMatchObject({ hit: true, killed: false, shieldBroken: true });
    expect(b.shield).toBe(0);
    // Shield refill stops within a fraction of a point of max; damage overflow is exact to rounding.
    const hurtHealth = b.health;
    expect(hurtHealth).toBeCloseTo(TUNING_CONFIG.shields.maxHealth - 10, 2);
    const breakAt = t;

    // 3.6 s later shields are still empty (the old pre-damage regen timer must not leak through).
    for (let elapsed = 0; elapsed < 3600; elapsed += TICK) {
      t += TICK;
      match.step(t);
    }
    expect(t - breakAt).toBeGreaterThanOrEqual(3590); // 108 ticks at 30 Hz; floating sum is 3599.99 ms
    expect(b.shield).toBe(0);
    expect(b.health).toBe(hurtHealth);

    // 0.6 s more crosses the 4 s delay and starts refilling shields only.
    for (let elapsed = 0; elapsed < 620; elapsed += TICK) {
      t += TICK;
      match.step(t);
    }
    expect(b.shield).toBeGreaterThan(0);
    expect(b.health).toBe(hurtHealth);

    // Run well past a full shield refill: health still never regenerates.
    for (let elapsed = 0; elapsed < 2600; elapsed += TICK) {
      t += TICK;
      match.step(t);
    }
    expect(b.shield).toBe(TUNING_CONFIG.shields.maxShield);
    expect(b.health).toBe(hurtHealth);
    void a;
  });

  it('normal bots land a sensible share of pulse bursts at close/mid range and fewer at long range', () => {
    // Observation-only bot accuracy sample (normal difficulty, passive human target).
    const results: { range: number; shots: number; hits: number; damage: number }[] = [];
    withSeed(0xb077, () => {
      for (const range of [8, 18, 32]) {
        const map = arenaMap([], { alpha: [[0, 0, range]], bravo: [[0, 0, 0]] });
        const seeds = [
          { id: 'h', name: 'Human', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
          { id: 'b', name: 'Bot', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: true, connected: true, botControlled: false, botDifficulty: 'normal' as const },
        ];
        const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 30, killGoal: 999, botCount: 1, maxPlayers: 2 };
        const match = new Match({ roomId: `r-review-d-bot-${range}`, settings, map, seeds });
        match.step(match.now + COUNTDOWN_MS + 10);
        const start = match.startedAt!;
        let shots = 0;
        let hits = 0;
        let damage = 0;
        for (let ms = TICK; ms <= 12_000; ms += TICK) {
          match.step(start + ms);
          for (const ev of match.events) {
            if (ev.type === 'shot' && ev.playerId === 'b') shots++;
            else if (ev.type === 'hit' && ev.by === 'b') {
              hits++;
              damage += ev.damage;
            }
          }
          match.clearEvents();
        }
        results.push({ range, shots, hits, damage });
      }
    });
    const [close, mid, far] = results;
    for (const r of results) {
      expect(r.shots, `bot fired at ${r.range} m`).toBeGreaterThanOrEqual(5);
      expect(r.damage, `bot dealt damage at ${r.range} m`).toBeGreaterThan(0);
      expect(Number.isFinite(r.damage)).toBe(true);
    }
    // Close/mid bots should connect more reliably than long-range bots (per burst).
    expect(close.hits / close.shots).toBeGreaterThan(0.25);
    expect(mid.hits / mid.shots).toBeGreaterThan(0.25);
    const meanNear = (close.hits / close.shots + mid.hits / mid.shots) / 2;
    expect(meanNear).toBeGreaterThan(far.hits / far.shots);
  });
});

// ===========================================================================
// 3. 8v8 firefight, audio/acoustic load and FX pool stress
// ===========================================================================

describe('Reviewer D — 8v8 stress, audio load and pool recycling', () => {
  beforeEach(() => resetTuning());

  it('8v8 chaotic bot firefight on Umbra Basin (60 s, seeded) stays finite, bounded and leak-free', () => {
    const report = withSeed(0xc0ffee, () => {
      const map = resolveMap('umbra_basin');
      const settings = {
        ...defaultSettingsForMode('slayer'),
        timeLimit: 60,
        killGoal: 999,
        maxPlayers: 16,
        botCount: 16,
        botDifficulty: 'normal' as const,
      };
      const seeds = Array.from({ length: 16 }, (_, i) => ({
        id: `bot-${i}`,
        name: `Bot ${i}`,
        team: (i < 8 ? 'alpha' : 'bravo') as Team,
        color: i % 2 ? '#4cc9f0' : '#ff7b54',
        emblem: i % 2 ? '▲' : '◆',
        isBot: true,
        connected: true,
        botControlled: false,
        botDifficulty: 'normal' as const,
      }));
      const match = new Match({ roomId: 'r-review-d-8v8', settings, map, seeds });
      const I = internalsOf(match);
      match.step(match.now + COUNTDOWN_MS + 10);
      const start = match.startedAt!;

      // Mix all weapons, grenades and bubble shields across both teams so the
      // firefight exercises hitscan, sniper bolts, rockets, plasma/frag blasts and equipment.
      let idx = 0;
      for (const p of match.players.values()) {
        if (idx % 5 === 0) {
          p.weapon = 'sniper';
          p.secondary = 'sidearm';
          p.ammo = 4;
          p.secondaryAmmo = 12;
        } else if (idx % 5 === 1) {
          p.weapon = 'rocket';
          p.secondary = 'pulse';
          p.ammo = 2;
          p.secondaryAmmo = 36;
        } else if (idx % 5 === 2) {
          p.weapon = 'shotgun';
          p.secondary = 'sidearm';
          p.ammo = 6;
          p.secondaryAmmo = 12;
        } else if (idx % 5 === 3) {
          p.weapon = 'voidblade';
          p.secondary = 'pulse';
          p.ammo = 100;
          p.secondaryAmmo = 36;
        } else {
          p.weapon = 'pulse';
          p.secondary = 'sidearm';
          p.ammo = 36;
          p.secondaryAmmo = 12;
        }
        p.frags = 2;
        p.plasmas = 2;
        idx++;
      }

      let exception: string | null = null;
      let steps = 0;
      let eventsTotal = 0;
      let kills = 0;
      let nanCount = 0;
      let outOfBounds = 0;
      let overlaps = 0;
      let mantlingOverlaps = 0;
      const overlapSamples: string[] = [];
      let negativeY = 0;
      let maxY = 0;
      let maxProjectiles = 0;
      let maxEventsPerTick = 0;
      let maxBubbles = 0;
      let minAlive = 99;
      let maxAlive = 0;
      let boltSeen = false;
      const shotsByWeapon: Record<string, number> = {};
      const killsByWeapon: Record<string, number> = {};
      const explosionsByKind: Record<string, number> = {};

      try {
        for (let ms = TICK; ms <= 60_000 + 0.01; ms += TICK) {
          match.step(start + ms);
          steps++;
          for (const ev of match.events) {
            eventsTotal++;
            if (ev.type === 'shot') shotsByWeapon[ev.weapon] = (shotsByWeapon[ev.weapon] ?? 0) + 1;
            else if (ev.type === 'explosion') explosionsByKind[ev.kind] = (explosionsByKind[ev.kind] ?? 0) + 1;
            else if (ev.type === 'kill') {
              kills++;
              killsByWeapon[ev.weapon] = (killsByWeapon[ev.weapon] ?? 0) + 1;
            }
          }
          maxEventsPerTick = Math.max(maxEventsPerTick, match.events.length);
          // Rooms.clearEvents() runs after every broadcast; mirror that here.
          match.clearEvents();
          maxProjectiles = Math.max(maxProjectiles, match.projectiles.length);
          maxBubbles = Math.max(maxBubbles, match.bubbles.length);
          if (match.projectiles.some((pj) => pj.kind === 'bolt')) boltSeen = true;

          let alive = 0;
          for (const p of match.players.values()) {
            if (!Number.isFinite(p.x + p.y + p.z + p.vx + p.vy + p.vz + p.health + p.shield)) nanCount++;
            if (Math.abs(p.x) > map.halfSize || Math.abs(p.z) > map.halfSize) outOfBounds++;
            if (p.y < -0.01) negativeY++;
            maxY = Math.max(maxY, p.y);
            if (p.alive) {
              alive++;
              const overlap = colliderOverlap(p.x, p.y, p.z, map.colliders, PLAYER_RADIUS - 0.05);
              if (overlap) {
                if (p.move.mantling) {
                  // Mid-clamber arcs are allowed to traverse the ledge body.
                  mantlingOverlaps++;
                } else if (p.y < 2.0) {
                  overlaps++;
                  if (overlapSamples.length < 8) {
                    overlapSamples.push(
                      `t=${ms.toFixed(0)}ms ${p.id} vs ${overlap} at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)}) onGround=${p.onGround}`,
                    );
                  }
                }
              }
            }
          }
          minAlive = Math.min(minAlive, alive);
          maxAlive = Math.max(maxAlive, alive);
          if (match.phase === 'ended') break;
        }
      } catch (err) {
        exception = String((err as Error)?.stack ?? err);
      }

      const scoreAtEnd = { ...match.score };
      const killsAtEnd = kills;
      const tickAtEnd = match.tick;
      const projectilesAtEnd = match.projectiles.length;
      const eventsAtEnd = match.events.length;
      // Extra steps past the final horn must be a no-op (no ticking, no new FX/events).
      for (let i = 1; i <= 120; i++) {
        try {
          match.step(start + 60_000 + i * TICK);
        } catch (err) {
          exception = String((err as Error)?.stack ?? err);
        }
      }
      return {
        exception,
        steps,
        phase: match.phase,
        scoreAtEnd,
        eventsTotal,
        kills,
        killsAtEnd,
        tickAtEnd,
        tickAfter: match.tick,
        projectilesAtEnd,
        projectilesAfter: match.projectiles.length,
        eventsAtEnd,
        eventsAfter: match.events.length,
        nanCount,
        outOfBounds,
        overlaps,
        mantlingOverlaps,
        overlapSamples,
        negativeY,
        maxY,
        maxProjectiles,
        maxEventsPerTick,
        maxBubbles,
        minAlive,
        maxAlive,
        boltSeen,
        shotsByWeapon,
        killsByWeapon,
        explosionsByKind,
      };
    });

    expect(report.exception).toBeNull();
    expect(report.phase).toBe('ended');
    expect(report.steps).toBeGreaterThanOrEqual(1790);
    expect(report.eventsTotal).toBeGreaterThan(200);
    expect(report.kills).toBeGreaterThanOrEqual(10);
    expect(report.scoreAtEnd.alpha + report.scoreAtEnd.bravo).toBeGreaterThanOrEqual(10);
    expect(report.nanCount).toBe(0);
    expect(report.outOfBounds).toBe(0);
    expect(report.overlaps, `non-mantling overlaps: ${report.overlapSamples.join(' | ')}`).toBe(0);
    expect(report.negativeY).toBe(0);
    const moveCfg = TUNING_CONFIG.movement;
    const apex = (moveCfg.jumpSpeed * moveCfg.jumpSpeed) / (2 * moveCfg.gravity);
    const boundMap = resolveMap('umbra_basin');
    const maxClamberTop = Math.min(
      moveCfg.mantle.maxHeight,
      Math.max(...boundMap.colliders.map((c) => c.pos[1] + c.size[1] / 2).filter((top) => top <= moveCfg.mantle.maxHeight)),
    );
    expect(report.maxY).toBeLessThanOrEqual(maxClamberTop + apex + 0.25);
    expect(report.minAlive).toBeGreaterThanOrEqual(1);
    expect(report.maxAlive).toBeLessThanOrEqual(16);

    // All five weapon types fired, sniper bolts rendered in snapshots, and all
    // three explosive kinds (frag/plasma/rocket) resolved during the fight.
    for (const weapon of ['pulse', 'sniper', 'rocket', 'shotgun', 'voidblade'] as const) {
      expect(report.shotsByWeapon[weapon] ?? 0, `${weapon} shots`).toBeGreaterThan(0);
    }
    expect(report.boltSeen).toBe(true);
    expect(report.explosionsByKind.frag ?? 0).toBeGreaterThan(0);
    expect(report.explosionsByKind.plasma ?? 0).toBeGreaterThan(0);
    expect(report.explosionsByKind.rocket ?? 0).toBeGreaterThan(0);

    // Bounded transient state: no unbounded event/projectile/bubble accumulation.
    expect(report.maxEventsPerTick).toBeLessThanOrEqual(80);
    expect(report.maxProjectiles).toBeLessThanOrEqual(32);
    expect(report.maxBubbles).toBeLessThanOrEqual(20);
    // endMatch clears in-flight projectiles and bubbles, and extra steps after
    // "ended" must not tick, resurrect events or spawn anything.
    expect(report.projectilesAtEnd).toBe(0);
    expect(report.projectilesAfter).toBe(0);
    expect(report.eventsAtEnd).toBe(0);
    expect(report.eventsAfter).toBe(0);
    expect(report.tickAfter).toBe(report.tickAtEnd);
    expect(report.killsAtEnd).toBe(report.kills);
  }, 20_000);

  it('keeps acoustic planning, occlusion caching, reverb sampling and spatial voice calls bounded under 8v8 load', () => {
    const map = resolveMap('umbra_basin');
    const cache = new OcclusionCache(64);
    const occ = createOcclusionResult();
    const plan = createSpatialVoicePlan();
    const whizPlan = createWhizPlan();
    const envSampler = new EnvironmentSampler();
    const env = createEnvironmentResult();
    const whizCfg = TUNING_CONFIG.audio.whiz;

    // 16 actors on navigation points around the arena; listener stands near the middle.
    const emitters: Vec3[] = [];
    for (let i = 0; i < 16; i++) {
      const node = map.nav[(i * 3 + 1) % map.nav.length];
      emitters.push([node[0], 1.55, node[1]]);
    }
    const lx = 0;
    const ly = 1.62;
    const lz = 3.5;
    let yaw = 0;

    let queries = 0;
    let ticksSimulated = 0;
    let occludedCount = 0;
    let minGain = 1;
    let maxGain = 0;
    let minCutoff = Infinity;
    let maxCutoff = 0;
    let maxPanAbs = 0;
    let whizHits = 0;
    let whizCues = 0;
    let lastWhizAt = -Infinity;
    let envSamples = 0;
    let lastEnvAt = -Infinity;

    for (let tick = 0; tick < 600; tick++) {
      const nowMs = tick * TICK;
      yaw += 0.007; // listener turning while holding the centre lane
      const e = emitters[tick % emitters.length];
      // One 4-event burst per tick from the same emitter (pellets, hit + whiz, etc.).
      // The first query may raycast; the rest must be served from the same cached cell.
      for (let k = 0; k < 4; k++) {
        cache.query(e[0], e[1], e[2], lx, ly, lz, map.colliders, map.halfSize, nowMs, occ);
        planSpatialVoice(e[0], e[1], e[2], lx, ly, lz, yaw, occ, plan);
        queries++;
        expect(Number.isFinite(occ.cutoffHz) && Number.isFinite(occ.transmission) && Number.isFinite(occ.volumeScale)).toBe(true);
        expect(Number.isFinite(plan.gain) && Number.isFinite(plan.pan) && Number.isFinite(plan.cutoffHz)).toBe(true);
        expect(plan.gain).toBeGreaterThanOrEqual(0);
        expect(plan.gain).toBeLessThanOrEqual(1);
        expect(plan.pan).toBeGreaterThanOrEqual(-1);
        expect(plan.pan).toBeLessThanOrEqual(1);
        expect(plan.cutoffHz).toBeGreaterThanOrEqual(TUNING_CONFIG.audio.occlusion.minCutoffHz);
        expect(plan.cutoffHz).toBeLessThanOrEqual(TUNING_CONFIG.audio.occlusion.maxCutoffHz);
        if (occ.occluded) {
          occludedCount++;
          // Muffled path is always darker than the open path and attenuated.
          expect(plan.cutoffHz).toBeLessThanOrEqual(TUNING_CONFIG.audio.occlusion.occludedCutoffHz);
          expect(occ.volumeScale).toBeLessThan(1);
        }
        minGain = Math.min(minGain, plan.gain);
        maxGain = Math.max(maxGain, plan.gain);
        minCutoff = Math.min(minCutoff, plan.cutoffHz);
        maxCutoff = Math.max(maxCutoff, plan.cutoffHz);
        maxPanAbs = Math.max(maxPanAbs, Math.abs(plan.pan));
      }
      ticksSimulated++;

      // Enemy round aimed to pass ~1.2 m beside the listener's head.
      const dx = lx - e[0] + 1.2;
      const dy = 0;
      const dz = lz - e[2];
      planWhiz(e[0], e[1], e[2], dx, dy, dz, lx, ly, lz, yaw, whizCfg.radius, whizPlan);
      if (whizPlan.hit) {
        whizHits++;
        expect(Number.isFinite(whizPlan.pan) && Number.isFinite(whizPlan.missDistance)).toBe(true);
        expect(whizPlan.missDistance).toBeLessThanOrEqual(whizCfg.radius);
        expect(whizPlan.pan).toBeGreaterThanOrEqual(-1);
        expect(whizPlan.pan).toBeLessThanOrEqual(1);
        // Audio layer's cooldown gate: at most one whiz cue per cooldown window.
        if (nowMs - lastWhizAt >= whizCfg.cooldownMs) {
          lastWhizAt = nowMs;
          whizCues++;
        }
      }

      // Environment reverb sampler, throttled to its own interval.
      if (nowMs - lastEnvAt >= TUNING_CONFIG.audio.reverb.rayIntervalMs) {
        lastEnvAt = nowMs;
        envSampler.update(lx, ly, lz, map.colliders, map.halfSize, nowMs, env);
        envSamples++;
        expect(env.enclosure).toBeGreaterThanOrEqual(0);
        expect(env.enclosure).toBeLessThanOrEqual(1);
        expect(env.wetOpen + env.wetCorridor).toBeCloseTo(env.wet, 6);
        expect(env.raysCast).toBeLessThanOrEqual(TUNING_CONFIG.audio.reverb.maxRays);
        expect(env.raysCast).toBeGreaterThanOrEqual(5);
      }
    }

    // Burst caching: at most one raycast per tick across 2,400 occlusion queries.
    expect(ticksSimulated).toBe(600);
    expect(queries).toBe(2400);
    expect(cache.rayCount).toBeLessThanOrEqual(ticksSimulated);
    expect(cache.cacheHits).toBeGreaterThanOrEqual(queries - ticksSimulated);
    expect(cache.cacheHits + cache.cacheMisses).toBe(queries);
    expect(cache.evictions).toBe(0);

    // TTL caching + ray throttle: a stationary shooter queried every 66.7 ms
    // (300 events over 20 s) must reuse one result for several ticks at a time.
    const steadyCache = new OcclusionCache(64);
    const steadyOcc = createOcclusionResult();
    const steadyPlan = createSpatialVoicePlan();
    const steadyEmitter = emitters[3];
    let steadyQueries = 0;
    for (let tick = 0; tick < 600; tick += 2) {
      steadyCache.query(steadyEmitter[0], steadyEmitter[1], steadyEmitter[2], lx, ly, lz, map.colliders, map.halfSize, tick * TICK, steadyOcc);
      planSpatialVoice(steadyEmitter[0], steadyEmitter[1], steadyEmitter[2], lx, ly, lz, yaw, steadyOcc, steadyPlan);
      steadyQueries++;
    }
    expect(steadyQueries).toBe(300);
    const expectedSteadyRays = Math.ceil((steadyQueries * 2 * TICK) / TUNING_CONFIG.audio.occlusion.cacheTtlMs) + 2;
    expect(steadyCache.rayCount).toBeLessThanOrEqual(expectedSteadyRays);
    // TTL 180 ms with a query every 66.7 ms means one raycast per three queries.
    expect(steadyCache.rayCount).toBeLessThanOrEqual(Math.ceil(steadyQueries / 3));
    expect(steadyCache.cacheHits).toBeGreaterThanOrEqual(steadyQueries - expectedSteadyRays);
    expect(steadyCache.cacheMisses + steadyCache.cacheHits).toBe(steadyQueries);

    // Both occluded and open paths occur across the 16 emitter positions.
    expect(occludedCount).toBeGreaterThan(0);
    expect(occludedCount).toBeLessThan(queries);
    expect(minGain).toBeGreaterThanOrEqual(0);
    expect(maxGain).toBeLessThanOrEqual(1);
    expect(minCutoff).toBeGreaterThanOrEqual(TUNING_CONFIG.audio.occlusion.minCutoffHz);
    expect(maxCutoff).toBeLessThanOrEqual(TUNING_CONFIG.audio.occlusion.maxCutoffHz);
    expect(maxPanAbs).toBeLessThanOrEqual(1);

    // Whiz cues: all near misses register, but the 55 ms cooldown caps triggering
    // to roughly one cue per two 30 Hz ticks (600 events -> ~360 cues).
    expect(whizHits).toBeGreaterThan(550);
    expect(whizCues).toBeGreaterThan(0);
    expect(whizCues).toBeLessThanOrEqual(Math.ceil(600 / (whizCfg.cooldownMs / TICK)) + 2);

    // Reverb rays are throttled: 20 s of ticks at a 240 ms interval -> ~84 samples,
    // each with at most maxRays cheap rays.
    const expectedSamples = Math.ceil((600 * TICK) / TUNING_CONFIG.audio.reverb.rayIntervalMs);
    expect(envSamples).toBeLessThanOrEqual(expectedSamples + 2);
    expect(envSamples).toBeLessThanOrEqual(90);
    expect(envSamples * TUNING_CONFIG.audio.reverb.maxRays).toBeLessThanOrEqual(720);

    // Mix/clipping protection settings are conservative and the fixed 16-chain
    // spatial pool (see SPATIAL_CHAIN_COUNT in audio.ts) bounds simultaneous voices.
    const audioCfg = TUNING_CONFIG.audio;
    expect(audioCfg.maxVoices).toBeLessThanOrEqual(36);
    expect(audioCfg.priorityVoiceLimit).toBeGreaterThanOrEqual(audioCfg.maxVoices);
    expect(audioCfg.compressorThresholdDb).toBeLessThanOrEqual(-12);
    expect(audioCfg.compressorRatio).toBeGreaterThanOrEqual(4);
    expect(audioCfg.occlusion.occludedVolume).toBeLessThan(1);
    expect(audioCfg.occlusion.occludedCutoffHz).toBeLessThan(audioCfg.occlusion.openCutoffHz);

    // Headless smoke: the full SoundSystem spatial API must be crash-safe with no
    // AudioContext (Node), even under 1,000 rapid firefight calls. WebAudio output
    // clipping itself cannot be measured without a real browser audio device.
    const audio = new SoundSystem(DEFAULT_SETTINGS);
    audio.setAcousticWorld(map.colliders, map.halfSize);
    audio.setListener(lx, ly, lz, 0);
    for (let i = 0; i < 1000; i++) {
      const now = i * TICK;
      const e = emitters[i % emitters.length];
      audio.setListener(lx + Math.sin(i * 0.05) * 2, ly, lz + Math.cos(i * 0.05) * 2, i * 0.01);
      audio.updateAcoustics(1 / 30, now);
      audio.shotAt((['pulse', 'sidearm', 'shotgun', 'sniper'] as const)[i % 4], false, e, now);
      audio.bulletWhiz(e, [lx - e[0], 0, lz - e[2]], i % 3 === 0 ? 'pulse' : 'sidearm', false, now);
      if (i % 15 === 0) audio.explosionAt(e[0], e[1], e[2], now);
    }
    expect(audio.ready).toBe(false);
    audio.dispose();
    audio.dispose(); // idempotent
  });

  it('pooled visual ballistics stay capped and fully recycle under sustained load', () => {
    withSeed(0xbeef, () => {
      const scene = new THREE.Scene();
      const system = new BallisticSystem(scene);
      const from = new THREE.Vector3(0, 1.6, 0);
      const dir = new THREE.Vector3(0.1, 0, -1).normalize();
      const weapons = ['pulse', 'sidearm', 'shotgun', 'pulse', 'sidearm'] as const;

      for (let tick = 0; tick < 700; tick++) {
        // Up to three shooters firing on the same tick, for an 8v8-like event rate.
        for (let k = 0; k < 3; k++) {
          const w = weapons[(tick + k) % weapons.length];
          const to = new THREE.Vector3((Math.random() - 0.5) * 24, 1.2 + Math.random() * 0.8, -10 - Math.random() * 12);
          system.onShot(w, '#7df9ff', from, to, dir, (tick + k) % 4 === 0, (tick + k) % 3 === 0);
        }
        system.update(1 / 30);
        const s = system.stats;
        expect(s.activeTracers).toBeLessThanOrEqual(s.maxTracers);
        expect(s.activeShells).toBeLessThanOrEqual(s.maxShells);
        expect(s.activeDecals).toBeLessThanOrEqual(s.maxDecals);
        expect(s.activeSparks).toBeLessThanOrEqual(s.maxSparks);
        expect(Number.isFinite(s.activeTracers + s.activeShells + s.activeDecals + s.activeSparks)).toBe(true);
      }
      // Let every transient effect expire; all pool slots must return.
      for (let i = 0; i < 2600; i++) system.update(1 / 60);
      const end = system.stats;
      expect(end.activeTracers).toBe(0);
      expect(end.activeShells).toBe(0);
      expect(end.activeDecals).toBe(0);
      expect(end.activeSparks).toBe(0);
      system.clear();
      expect(scene.children.includes(system.root)).toBe(true);
      system.dispose();
      expect(scene.children.includes(system.root)).toBe(false);
      system.dispose(); // idempotent
    });
  });
});

// Keep the GameEvent import exercised for type checking of future event assertions.
const _eventTypes: GameEvent['type'][] = ['shot', 'hit', 'kill', 'explosion'];
void _eventTypes;
