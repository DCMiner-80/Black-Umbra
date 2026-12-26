import { describe, expect, it } from 'vitest';
import {
  createMoveState,
  resetMoveEvents,
  resetMoveState,
  stepMovement,
  supportHeightAt,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
} from '../shared/movement';
import { TUNING_CONFIG } from '../shared/tuning';
import type { MapCollider } from '../shared/types';

const DT = 1 / 60;

function events(): MoveEvents {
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

function command(patch: Partial<MoveCommand> = {}): MoveCommand {
  return { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false, ...patch };
}

function context(colliders: MapCollider[] = [], halfSize = 44, speedMultiplier = 1): MoveContext {
  return { colliders, halfSize, speedMultiplier };
}

function crate(id: string, x: number, z: number, w: number, h: number, d: number): MapCollider {
  return { id, pos: [x, h / 2, z], size: [w, h, d] };
}

describe('Halo 3 movement core', () => {
  it('has a floaty Halo jump arc and a clean landing event', () => {
    const ev = events();
    const state = createMoveState(0, 0, 10, true);
    const ctx = context([]);
    const cfg = TUNING_CONFIG.movement;

    // Holding jump only triggers one jump while airborne.
    stepMovement(state, command({ jump: true }), ctx, DT, ev);
    expect(ev.jumped).toBe(true);
    expect(state.onGround).toBe(false);
    expect(ev.landed).toBe(false);

    let apex = 0;
    let airtime = 0;
    let landings = 0;
    let landingSpeed = 0;
    for (let i = 0; i < 300 && !state.onGround; i++) {
      stepMovement(state, command({ jump: true }), ctx, DT, ev);
      airtime += DT;
      apex = Math.max(apex, state.y);
      if (ev.landed) {
        landings++;
        landingSpeed = ev.landingSpeed;
      } else {
        // Events are reset every step.
        expect(ev.landed).toBe(false);
      }
    }
    const expectedApex = (cfg.jumpSpeed * cfg.jumpSpeed) / (2 * cfg.gravity);
    const expectedAirtime = (2 * cfg.jumpSpeed) / cfg.gravity;
    expect(state.onGround).toBe(true);
    expect(landings).toBe(1);
    expect(apex).toBeGreaterThan(2.2);
    expect(apex).toBeCloseTo(expectedApex, 0);
    // Floaty: about a full second of hang time (modern twitch shooters sit near 0.6s).
    expect(airtime).toBeGreaterThan(0.95);
    expect(airtime).toBeCloseTo(expectedAirtime, 1);
    expect(landingSpeed).toBeGreaterThan(8);
    expect(state.y).toBe(0);
    expect(ev.jumped).toBe(false);
  });

  it('keeps momentum and strong mid-air strafe control', () => {
    const ev = events();
    const state = createMoveState(0, 0, 10, true);
    const ctx = context([]);
    const cfg = TUNING_CONFIG.movement;

    // Build full ground speed heading -Z.
    for (let i = 0; i < 12; i++) stepMovement(state, command({ forward: 1 }), ctx, DT, ev);
    expect(Math.hypot(state.vx, state.vz)).toBeCloseTo(cfg.walkSpeed, 1);

    // Jump and immediately strafe right (+X) while holding forward.
    stepMovement(state, command({ forward: 1, jump: true }), ctx, DT, ev);
    expect(ev.jumped).toBe(true);
    const zAtJump = state.z;
    for (let i = 0; i < 24; i++) stepMovement(state, command({ forward: 1, strafe: 1 }), ctx, DT, ev);
    expect(state.onGround).toBe(false);
    expect(state.vx).toBeGreaterThan(4.5);
    // Forward momentum is preserved, never scrubbed by air strafing.
    expect(state.vz).toBeLessThan(-4.2);
    expect(state.z).toBeLessThan(zAtJump - 2.2);
    expect(state.x).toBeGreaterThan(1.2);
    expect(Math.hypot(state.vx, state.vz)).toBeGreaterThan(6.8);

    // Pure sideways strafe still redirects quickly while airborne (no sluggish air control).
    const side = createMoveState(0, 0, 10, true);
    for (let i = 0; i < 12; i++) stepMovement(side, command({ forward: 1 }), ctx, DT, ev);
    stepMovement(side, command({ forward: 1, jump: true }), ctx, DT, ev);
    for (let i = 0; i < 14; i++) stepMovement(side, command({ strafe: 1 }), ctx, DT, ev);
    expect(side.onGround).toBe(false);
    expect(side.vx).toBeGreaterThan(2.8);

    // Even a slow jump with full air input reaches arena air speed (no jump-shoot tax).
    const air = createMoveState(0, 0, 0, false, 0);
    air.y = 5;
    for (let i = 0; i < 20; i++) stepMovement(air, command({ forward: 1 }), ctx, DT, ev);
    expect(Math.hypot(air.vx, air.vz)).toBeGreaterThan(cfg.maxAirSpeed * 0.9);
  });

  it('treats collider tops as platforms and falls cleanly when walking off', () => {
    const ev = events();
    const colliders = [crate('crate', 0, -3, 4, 2.4, 4)];
    const ctx = context(colliders);
    expect(supportHeightAt(0, -3, TUNING_CONFIG.movement.playerRadius, colliders)).toBeCloseTo(2.4, 5);
    expect(supportHeightAt(0, 5, TUNING_CONFIG.movement.playerRadius, colliders)).toBe(0);

    // Drop onto the crate top from above.
    const state = createMoveState(0, 4.2, -3, false, 0);
    let landings = 0;
    let landingSpeed = 0;
    for (let i = 0; i < 120; i++) {
      stepMovement(state, command(), ctx, DT, ev);
      if (ev.landed) {
        landings++;
        landingSpeed = ev.landingSpeed;
      }
      if (landings > 0) break;
    }
    expect(landings).toBe(1);
    expect(state.onGround).toBe(true);
    expect(state.y).toBeCloseTo(2.4, 5);
    expect(landingSpeed).toBeGreaterThan(6);

    // Stand still on the platform: stays supported.
    for (let i = 0; i < 10; i++) stepMovement(state, command(), ctx, DT, ev);
    expect(state.onGround).toBe(true);
    expect(state.y).toBeCloseTo(2.4, 5);

    // Walk off the north edge (-Z) and fall back to the arena floor.
    let fell = false;
    let relanded = false;
    for (let i = 0; i < 240; i++) {
      stepMovement(state, command({ forward: 1 }), ctx, DT, ev);
      if (state.y < 2.3) fell = true;
      if (fell && ev.landed) {
        relanded = true;
        break;
      }
    }
    expect(fell).toBe(true);
    expect(relanded).toBe(true);
    expect(state.onGround).toBe(true);
    expect(state.y).toBe(0);
  });

  it('can jump onto low cover but needs clamber for 2.4m crates', () => {
    const ev = events();
    // Low cover top at 0.9m: a normal floaty jump clears it.
    const low = [crate('low', 0, -2, 3, 0.9, 3)];
    const state = createMoveState(0, 0, 0, true);
    const ctx = context(low);
    let stoodOnCover = false;
    for (let i = 0; i < 120; i++) {
      // Push forward to clear the near edge, then air-brake so the floaty arc
      // lands on top of the cover instead of gliding across it.
      const forward = state.z > -1.3 ? 1 : -1;
      stepMovement(state, command({ forward, jump: i === 0 }), ctx, DT, ev);
      if (state.onGround && Math.abs(state.y - 0.9) < 1e-6) {
        stoodOnCover = true;
        break;
      }
    }
    expect(stoodOnCover).toBe(true);

    // 2.4m crate from the ground: jump apex is below the top, and walking into
    // it starts an automatic clamber instead of getting snagged.
    const ev2 = events();
    const tall = [crate('tall', 0, -3, 4, 2.4, 4)];
    const s2 = createMoveState(0, 0, -0.57, true);
    let mantleStarted = false;
    let mantleFinished = false;
    for (let i = 0; i < 90 && !mantleFinished; i++) {
      stepMovement(s2, command({ forward: 1 }), context(tall), DT, ev2);
      if (ev2.mantleStarted) mantleStarted = true;
      if (ev2.mantleFinished) mantleFinished = true;
    }
    expect(mantleStarted).toBe(true);
    expect(mantleFinished).toBe(true);
    expect(s2.mantling).toBe(false);
    expect(s2.onGround).toBe(true);
    expect(s2.y).toBeCloseTo(2.4, 5);
    expect(s2.z).toBeLessThan(-1);
    expect(s2.z).toBeGreaterThan(-1.5);
    expect(Math.abs(s2.x)).toBeLessThan(1);
  });

  it('lets jump input win over auto-clamber near a ledge', () => {
    const ev = events();
    const tall = [crate('tall', 0, -3, 4, 2.4, 4)];
    const s = createMoveState(0, 0, -0.57, true);
    // Inside clamber reach, pressing forward + jump must jump, not mantle.
    stepMovement(s, command({ forward: 1, jump: true }), context(tall), DT, ev);
    expect(ev.jumped).toBe(true);
    expect(ev.mantleStarted).toBe(false);
    expect(s.mantling).toBe(false);
    expect(s.onGround).toBe(false);
    expect(s.vy).toBeGreaterThan(0);
    // Releasing jump and pressing forward again at the face clabbers cleanly.
    let started = false;
    let finished = false;
    for (let i = 0; i < 160; i++) {
      stepMovement(s, command({ forward: 1 }), context(tall), DT, ev);
      if (ev.mantleStarted) started = true;
      if (ev.mantleFinished) finished = true;
      if (finished) break;
    }
    expect(started).toBe(true);
    expect(finished).toBe(true);
    expect(s.mantling).toBe(false);
    expect(s.onGround).toBe(true);
    expect(s.y).toBeCloseTo(2.4, 5);
  });

  it('lets a crouched player holding jump clamber after a slide ends', () => {
    const ev = events();
    const tall = [crate('tall', 0, -3, 4, 2.4, 4)];
    const ctx = context(tall);
    const s = createMoveState(0, 0, 4, true);
    let slideStarted = false;
    let slideEnded = false;
    let mantleStarted = false;
    let mantleFinished = false;
    let jumped = false;
    let bothAtOnce = false;
    for (let i = 0; i < 150 && !mantleFinished; i++) {
      stepMovement(s, command({ forward: 1, crouch: i >= 12, jump: i >= 12 }), ctx, DT, ev);
      if (ev.slideStarted) slideStarted = true;
      if (ev.slideEnded) slideEnded = true;
      if (ev.mantleStarted) mantleStarted = true;
      if (ev.mantleFinished) mantleFinished = true;
      if (ev.jumped) jumped = true;
      if (s.sliding && s.mantling) bothAtOnce = true;
    }
    expect(slideStarted).toBe(true);
    expect(slideEnded).toBe(true);
    expect(mantleStarted).toBe(true);
    expect(mantleFinished).toBe(true);
    expect(jumped).toBe(false);
    expect(bothAtOnce).toBe(false);
    expect(s.onGround).toBe(true);
    expect(s.y).toBeCloseTo(2.4, 5);
    expect(s.mantling).toBe(false);
  });

  it('does not clamber onto geometry above the mantle height limit', () => {
    const ev = events();
    const walls = [crate('wall', 0, -3, 4, 3.2, 4)];
    const state = createMoveState(0, 0, -0.57, true);
    let started = false;
    for (let i = 0; i < 120; i++) {
      stepMovement(state, command({ forward: 1 }), context(walls), DT, ev);
      if (ev.mantleStarted) started = true;
    }
    expect(started).toBe(false);
    expect(state.mantling).toBe(false);
    expect(state.onGround).toBe(true);
    expect(state.y).toBe(0);
    // The expanded box face for a 0.42 radius player sits at z = -1 + 0.42 = -0.58.
    expect(state.z).toBeGreaterThanOrEqual(-0.581);
    expect(state.z).toBeLessThan(-0.3);
  });

  it('preserves momentum in a crouch-slide, then enforces the cooldown', () => {
    const ev = events();
    const state = createMoveState(0, 0, 10, true);
    const ctx = context([]);
    const cfg = TUNING_CONFIG.movement;
    for (let i = 0; i < 12; i++) stepMovement(state, command({ forward: 1 }), ctx, DT, ev);
    const before = Math.hypot(state.vx, state.vz);
    expect(before).toBeCloseTo(cfg.walkSpeed, 1);

    // Fresh crouch press starts the slide with an immediate momentum boost.
    stepMovement(state, command({ forward: 1, crouch: true }), ctx, DT, ev);
    expect(ev.slideStarted).toBe(true);
    expect(state.sliding).toBe(true);
    expect(state.crouching).toBe(true);
    const boosted = Math.hypot(state.vx, state.vz);
    expect(boosted).toBeGreaterThan(before * 1.08);

    let ended = false;
    let steps = 0;
    for (let i = 0; i < 120 && !ended; i++) {
      stepMovement(state, command({ crouch: true }), ctx, DT, ev);
      steps++;
      if (ev.slideEnded) ended = true;
    }
    expect(ended).toBe(true);
    expect(state.sliding).toBe(false);
    expect(state.crouching).toBe(true);
    expect(Math.hypot(state.vx, state.vz)).toBeLessThan(boosted);
    expect(state.slideCooldown).toBeGreaterThan(0);
    // Slide lasts under the max slide window and does not freeze into a permanent crouch.
    expect(steps * DT).toBeLessThanOrEqual(cfg.slide.maxTime + 0.05);

    // Rebuild speed while the cooldown is still running, then try to slide again.
    stepMovement(state, command({ forward: 1 }), ctx, DT, ev); // release crouch
    for (let i = 0; i < 8; i++) stepMovement(state, command({ forward: 1 }), ctx, DT, ev);
    expect(state.slideCooldown).toBeGreaterThan(0);
    expect(Math.hypot(state.vx, state.vz)).toBeGreaterThan(cfg.slide.minSpeed);
    stepMovement(state, command({ forward: 1, crouch: true }), ctx, DT, ev);
    expect(ev.slideStarted).toBe(false);
    expect(state.sliding).toBe(false);
    // Still crouches normally while the slide is on cooldown.
    expect(state.crouching).toBe(true);
  });

  it('is deterministic for identical inputs and never leaves arena bounds', () => {
    const colliders = [
      crate('crate', 0, -3, 4, 2.4, 4),
      crate('wall', 8, 4, 2, 3.2, 10),
      crate('tower', -9, -6, 4, 5, 4),
    ];
    const ctx = context(colliders, 12);
    const a = createMoveState(0, 0, 8, true);
    const b = createMoveState(0, 0, 8, true);
    const evA = events();
    const evB = events();
    const seq: Partial<MoveCommand>[] = [];
    for (let i = 0; i < 420; i++) {
      seq.push({
        forward: i < 40 ? 1 : i < 120 ? 1 : i < 150 ? -1 : i < 260 ? 1 : 0,
        strafe: i >= 150 && i < 230 ? 1 : i >= 300 && i < 340 ? -1 : 0,
        yaw: i < 150 ? 0 : i < 260 ? 0.4 : i < 350 ? -0.7 : 0,
        jump: i === 20 || i === 140 || i === 240 || i === 300 || i === 360,
        crouch: (i >= 60 && i < 95) || (i >= 180 && i < 220) || (i >= 380 && i < 410),
      });
    }
    // dt varies slightly between ticks, still identical across both runs.
    for (let i = 0; i < seq.length; i++) {
      const dt = i % 3 === 0 ? 0.014 : i % 3 === 1 ? 0.021 : 0.033;
      stepMovement(a, command(seq[i]), ctx, dt, evA);
      stepMovement(b, command(seq[i]), ctx, dt, evB);
      expect(a.x).toBe(b.x);
      expect(a.y).toBe(b.y);
      expect(a.z).toBe(b.z);
      expect(a.vx).toBe(b.vx);
      expect(a.vz).toBe(b.vz);
      expect(a.onGround).toBe(b.onGround);
      expect(a.sliding).toBe(b.sliding);
      expect(a.mantling).toBe(b.mantling);
      expect(Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)).toBe(true);
    }
    // Run straight at the edge to confirm the clamp holds and nothing tunnels.
    const lim = 12 - TUNING_CONFIG.movement.playerRadius - 0.02;
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      const s = createMoveState(0, 0, 0, true);
      const e = events();
      for (let i = 0; i < 360; i++) stepMovement(s, command({ forward: 1, strafe: 1, yaw, jump: i % 40 === 0, crouch: i % 70 === 30 }), ctx, DT, e);
      expect(Math.abs(s.x)).toBeLessThanOrEqual(lim + 1e-6);
      expect(Math.abs(s.z)).toBeLessThanOrEqual(lim + 1e-6);
      expect(Math.abs(s.x)).toBeLessThanOrEqual(12);
      expect(Math.abs(s.z)).toBeLessThanOrEqual(12);
      expect(Number.isFinite(s.x) && Number.isFinite(s.y) && Number.isFinite(s.z)).toBe(true);
    }
  });

  it('resets cleanly for respawns and supports speed multipliers', () => {
    const ev = events();
    const state = createMoveState(0, 0, 0, true);
    stepMovement(state, command({ forward: 1, jump: true }), context([]), DT, ev);
    resetMoveState(state, 5, 0, -6, true, 0);
    expect(state).toMatchObject({ x: 5, y: 0, z: -6, vx: 0, vy: 0, vz: 0, onGround: true, sliding: false, mantling: false });
    resetMoveEvents(ev);
    expect(ev).toMatchObject({ jumped: false, landed: false, landingSpeed: 0, slideStarted: false, mantleFinished: false });

    // Infected speed multiplier scales max speed.
    const fast = createMoveState(0, 0, 0, true);
    for (let i = 0; i < 20; i++) stepMovement(fast, command({ forward: 1 }), context([], 44, 1.12), DT, ev);
    expect(Math.hypot(fast.vx, fast.vz)).toBeCloseTo(TUNING_CONFIG.movement.walkSpeed * 1.12, 1);
    expect(Math.hypot(fast.vx, fast.vz)).toBeGreaterThan(TUNING_CONFIG.movement.walkSpeed * 1.05);
  });
});
