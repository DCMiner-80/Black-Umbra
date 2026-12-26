import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  createMoveState,
  resetMoveEvents,
  resetMoveState,
  stepMovement,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
} from '../shared/movement';
import { TUNING_CONFIG, resetTuning, setTuningValue } from '../shared/tuning';
import { WeaponRig, createRigFrameInput, createRigPose } from '../src/game/weaponRig';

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
  return { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false, sprint: false, ...patch };
}

const ctx: MoveContext = { colliders: [], halfSize: 44, speedMultiplier: 1 };

function speed(state: { vx: number; vz: number }): number {
  return Math.hypot(state.vx, state.vz);
}

describe('tactical sprint movement', () => {
  afterEach(() => {
    resetTuning();
  });

  it('winds up before applying sprint speed, then reaches the tuned speed', () => {
    const ev = events();
    const state = createMoveState(0, 0, 10, true);
    const cfg = TUNING_CONFIG.movement;
    const windupSteps = Math.ceil(cfg.sprint.windup / DT);

    // Before windup completes the player holds normal walk speed.
    for (let i = 0; i < windupSteps - 1; i++) {
      stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
      expect(state.sprinting).toBe(false);
    }
    expect(speed(state)).toBeCloseTo(cfg.walkSpeed, 1);

    // The windup step flips sprint on, then ground acceleration reaches sprint.speed.
    stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
    expect(state.sprinting).toBe(true);
    for (let i = 0; i < 40; i++) stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
    expect(speed(state)).toBeCloseTo(cfg.sprint.speed, 1);
    expect(cfg.sprint.speed).toBeGreaterThan(cfg.walkSpeed);
  });

  it('does not boost without a sprint request, when moving backward, or while crouched', () => {
    const ev = events();
    const plain = createMoveState(0, 0, 10, true);
    const back = createMoveState(0, 0, 10, true);
    const crouch = createMoveState(0, 0, 10, true);
    for (let i = 0; i < 60; i++) {
      stepMovement(plain, command({ forward: 1 }), ctx, DT, ev);
      stepMovement(back, command({ forward: -1, sprint: true }), ctx, DT, ev);
      stepMovement(crouch, command({ forward: 1, sprint: true, crouch: true }), ctx, DT, ev);
    }
    expect(plain.sprinting).toBe(false);
    expect(speed(plain)).toBeCloseTo(TUNING_CONFIG.movement.walkSpeed, 1);
    expect(back.sprinting).toBe(false);
    expect(speed(back)).toBeCloseTo(TUNING_CONFIG.movement.walkSpeed, 1);
    expect(crouch.sprinting).toBe(false);
    expect(speed(crouch)).toBeCloseTo(TUNING_CONFIG.movement.crouchSpeed, 1);
  });

  it('cancels sprint on jump, release, slide, and resets cleanly', () => {
    const ev = events();
    const cfg = TUNING_CONFIG.movement;
    const state = createMoveState(0, 0, 10, true);
    for (let i = 0; i < 45; i++) stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
    expect(state.sprinting).toBe(true);

    // Jumping ends sprint immediately and does not apply sprint speed in air.
    stepMovement(state, command({ forward: 1, sprint: true, jump: true }), ctx, DT, ev);
    expect(state.sprinting).toBe(false);
    expect(state.onGround).toBe(false);
    expect(state.sprintTime).toBe(0);

    // Releasing the request resets windup; a fresh request must wind up again.
    resetMoveEvents(ev);
    resetMoveState(state, 0, 0, 10, true, 0);
    for (let i = 0; i < 45; i++) stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
    expect(state.sprinting).toBe(true);
    stepMovement(state, command({ forward: 1, sprint: false }), ctx, DT, ev);
    expect(state.sprinting).toBe(false);
    expect(state.sprintTime).toBe(0);
    stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
    expect(state.sprinting).toBe(false);

    // Crouch-slide cancels the sprint flag while keeping the boosted slide momentum.
    resetMoveState(state, 0, 0, 10, true, 0);
    for (let i = 0; i < 45; i++) stepMovement(state, command({ forward: 1, sprint: true }), ctx, DT, ev);
    const beforeSlide = speed(state);
    stepMovement(state, command({ forward: 1, sprint: true, crouch: true }), ctx, DT, ev);
    expect(ev.slideStarted).toBe(true);
    expect(state.sliding).toBe(true);
    expect(state.sprinting).toBe(false);
    expect(speed(state)).toBeGreaterThan(beforeSlide * 1.08);
    expect(speed(state)).toBeLessThanOrEqual(cfg.walkSpeed * 1.75 + 1.5 + 1e-6);
  });

  it('honours live tuning for enabled and speed and stays deterministic', () => {
    const evA = events();
    const evB = events();
    const a = createMoveState(0, 0, 10, true);
    const b = createMoveState(0, 0, 10, true);

    expect(setTuningValue('movement.sprint.speed', 10.4)).toBe(true);
    for (let i = 0; i < 60; i++) {
      const cmd = command({ forward: 1, sprint: true, strafe: i > 30 ? 0.4 : 0 });
      stepMovement(a, cmd, ctx, DT, evA);
      stepMovement(b, cmd, ctx, DT, evB);
      expect(a.x).toBe(b.x);
      expect(a.z).toBe(b.z);
      expect(a.sprinting).toBe(b.sprinting);
      expect(Number.isFinite(a.vx) && Number.isFinite(a.vz)).toBe(true);
    }
    expect(a.sprinting).toBe(true);
    expect(speed(a)).toBeCloseTo(10.4, 1);

    expect(setTuningValue('movement.sprint.enabled', false)).toBe(true);
    resetMoveState(a, 0, 0, 10, true, 0);
    for (let i = 0; i < 60; i++) stepMovement(a, command({ forward: 1, sprint: true }), ctx, DT, evA);
    expect(a.sprinting).toBe(false);
    expect(speed(a)).toBeCloseTo(TUNING_CONFIG.movement.walkSpeed, 1);
  });
});

describe('sprint weapon carry and input wiring', () => {
  afterEach(() => {
    resetTuning();
  });

  it('WeaponRig lowers and cants the weapon while sprinting, then recovers', () => {
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.weapon = 'pulse';

    for (let i = 0; i < 60; i++) rig.update(1 / 60, input, pose);
    const restY = pose.y;
    const restRotX = pose.rotX;
    const restRotY = pose.rotY;
    expect(pose.sprint).toBeLessThan(0.01);

    input.sprinting = true;
    for (let i = 0; i < 40; i++) rig.update(1 / 60, input, pose);
    expect(pose.sprint).toBeGreaterThan(0.85);
    expect(pose.y).toBeLessThan(restY - 0.05);
    expect(pose.rotX).toBeLessThan(restRotX - 0.2);
    expect(pose.rotY).toBeGreaterThan(restRotY + 0.08);
    expect(Number.isFinite(pose.x) && Number.isFinite(pose.z)).toBe(true);

    // Aiming cancels the carry pose; the spring settles back to the rest pose.
    input.sprinting = false;
    input.zoomed = true;
    for (let i = 0; i < 60; i++) rig.update(1 / 60, input, pose);
    expect(pose.sprint).toBeLessThan(0.02);
    input.zoomed = false;
    for (let i = 0; i < 90; i++) rig.update(1 / 60, input, pose);
    expect(pose.y).toBeCloseTo(restY, 2);
    expect(pose.rotX).toBeCloseTo(restRotX, 2);

    rig.reset();
    rig.update(1 / 60, input, pose);
    expect(pose.sprint).toBe(0);
  });

  it('wires sprint into client input, local prediction, FOV and bots', () => {
    const engine = readFileSync(`${process.cwd()}/src/game/engine.ts`, 'utf8');
    const bots = readFileSync(`${process.cwd()}/server/bots.ts`, 'utf8');
    const match = readFileSync(`${process.cwd()}/server/match.ts`, 'utf8');
    expect(engine).toMatch(/wantsSprint\(forward: number\): boolean \{[\s\S]*?forward > 0 && !this\.isZoomActive\(\) && !this\.fireHeld && !this\.keys\.has\('KeyR'\) && !this\.local\?\.reloading && this\.local\?\.alive !== false/);
    expect(engine).toMatch(/sprint: this\.wantsSprint\(forward\),/);
    expect(engine).toMatch(/this\.moveCmd\.sprint = this\.wantsSprint\(forward\);/);
    expect(engine).toMatch(/ri\.sprinting = active && this\.pred\.sprinting && !zoomed && !this\.fireHeld && !local\.reloading;/);
    expect(engine).toMatch(/const sprintFov = rp\.sprint \* Math\.max\(0, moveCfg\.sprint\.fovKick\);/);
    expect(engine).toMatch(/this\.fovSpring\.setTarget\(zoomed \? zoomFov : this\.baseFov\(\) \+ sprintFov\);/);
    expect(engine).toMatch(/sprint: false,/);
    expect(bots).toMatch(/input\.sprint = input\.forward > 0\.55 && !input\.zoom && !input\.fire && !input\.crouch && !input\.reload && !self\.reloading;/);
    // The server must not trust a modified client: sprint is gated on incoming and live state.
    expect(match).toMatch(/const sprint = Boolean\(raw\.sprint\) && !fire && !zoom && !reload && !crouch && !p\.reloading;/);
    expect(match).toMatch(/cmd\.sprint = Boolean\(inp\.sprint\) && !inp\.fire && !inp\.zoom && !inp\.reload && !p\.reloading[\s\S]{0,80}!inp\.crouch && inp\.forward > 0\.1;/);
  });
});
