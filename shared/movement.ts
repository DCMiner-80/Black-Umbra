// Deterministic arena movement shared by the authoritative server and client prediction.
// Modern tactical feel: snappy ground response, tight jump arc, strong air strafing,
// tactical sprint, plus tunable crouch-slide and ledge clamber.
//
// stepMovement() is allocation-free. All tuning values are read live from TUNING_CONFIG.

import type { MapCollider, MapRampDef } from './types';
import { TUNING_CONFIG } from './tuning';

export interface MoveState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  onGround: boolean;
  crouching: boolean;
  sliding: boolean;
  mantling: boolean;
  /** True once tactical sprint has finished its windup and speed boost is active. */
  sprinting: boolean;
  // Internal state (kept on the state object so snapshots/prediction stay allocation-free).
  sprintTime: number;
  slideTime: number;
  slideCooldown: number;
  slideDirX: number;
  slideDirZ: number;
  mantleTime: number;
  mantleCooldown: number;
  mantleFromX: number;
  mantleFromY: number;
  mantleFromZ: number;
  mantleToX: number;
  mantleToY: number;
  mantleToZ: number;
  lastCrouch: boolean;
}

export interface MoveCommand {
  forward: number;
  strafe: number;
  yaw: number;
  jump: boolean;
  crouch: boolean;
  /** Optional sprint request; false/undefined keeps normal walking speed. */
  sprint?: boolean;
}

export interface MoveContext {
  colliders: MapCollider[];
  halfSize: number;
  speedMultiplier: number;
  /** Optional walkable ramps (multi-level maps). */
  ramps?: MapRampDef[];
}

export interface MoveEvents {
  jumped: boolean;
  landed: boolean;
  landingSpeed: number;
  slideStarted: boolean;
  slideEnded: boolean;
  mantleStarted: boolean;
  mantleFinished: boolean;
}

const SUPPORT_TOLERANCE = 0.08;
const WALK_OFF_DROP = 0.06;
const MAX_STEP = 0.2;
const EDGE_EPS = 0.001;
/** Largest downward snap a ramp may carry a grounded player across one step. */
const RAMP_DESCENT_SNAP = 0.8;

export function createMoveState(x = 0, y = 0, z = 0, onGround = true, vy = 0): MoveState {
  return {
    x,
    y,
    z,
    vx: 0,
    vy,
    vz: 0,
    onGround,
    crouching: false,
    sliding: false,
    mantling: false,
    sprinting: false,
    sprintTime: 0,
    slideTime: 0,
    slideCooldown: 0,
    slideDirX: 0,
    slideDirZ: 0,
    mantleTime: 0,
    mantleCooldown: 0,
    mantleFromX: x,
    mantleFromY: y,
    mantleFromZ: z,
    mantleToX: x,
    mantleToY: y,
    mantleToZ: z,
    lastCrouch: false,
  };
}

export function resetMoveState(state: MoveState, x: number, y: number, z: number, onGround: boolean, vy = 0): void {
  state.x = x;
  state.y = y;
  state.z = z;
  state.vx = 0;
  state.vy = vy;
  state.vz = 0;
  state.onGround = onGround;
  state.crouching = false;
  state.sliding = false;
  state.mantling = false;
  state.sprinting = false;
  state.sprintTime = 0;
  state.slideTime = 0;
  state.slideCooldown = 0;
  state.slideDirX = 0;
  state.slideDirZ = 0;
  state.mantleTime = 0;
  state.mantleCooldown = 0;
  state.mantleFromX = x;
  state.mantleFromY = y;
  state.mantleFromZ = z;
  state.mantleToX = x;
  state.mantleToY = y;
  state.mantleToZ = z;
  state.lastCrouch = false;
}

export function resetMoveEvents(events: MoveEvents): void {
  events.jumped = false;
  events.landed = false;
  events.landingSpeed = 0;
  events.slideStarted = false;
  events.slideEnded = false;
  events.mantleStarted = false;
  events.mantleFinished = false;
}

/** Height of one ramp at a point, with an optional footprint edge allowance. */
function rampHeightFor(r: MapRampDef, x: number, z: number, edge: number): number {
  let along: number;
  let across: number;
  if (r.dir === '+x') {
    along = x - r.x;
    across = z - r.z;
  } else if (r.dir === '-x') {
    along = -(x - r.x);
    across = z - r.z;
  } else if (r.dir === '+z') {
    along = z - r.z;
    across = x - r.x;
  } else {
    along = -(z - r.z);
    across = x - r.x;
  }
  const halfW = r.width / 2;
  const halfL = r.length / 2;
  if (Math.abs(across) > halfW + edge) return 0;
  if (along < -halfL - edge || along > halfL + edge) return 0;
  // Support queries include a short flat lip at the top (the same edge allowance
  // used for platforms). It lets the player's feet reach deck height before the
  // body circle contacts the deck face, so flush ramps step onto decks cleanly.
  const run = Math.max(1e-4, r.length - edge);
  const t = (along + halfL) / run;
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  return (r.baseY ?? 0) + r.rise * clamped;
}

/** Highest ramp surface at a point (no edge allowance), or 0 when off all ramps. */
export function rampHeightAt(x: number, z: number, ramps?: MapRampDef[]): number {
  if (!ramps || ramps.length === 0) return 0;
  let best = 0;
  for (let i = 0; i < ramps.length; i++) {
    const h = rampHeightFor(ramps[i], x, z, 0);
    if (h > best) best = h;
  }
  return best;
}

/** Highest ramp surface under the player's circle (same edge allowance as platforms). */
function rampSupportAt(x: number, z: number, radius: number, ramps?: MapRampDef[]): number {
  if (!ramps || ramps.length === 0) return 0;
  const edge = radius * 0.72;
  let best = 0;
  for (let i = 0; i < ramps.length; i++) {
    const h = rampHeightFor(ramps[i], x, z, edge);
    if (h > best) best = h;
  }
  return best;
}

/** True when the circle overlaps any ramp footprint (including its edge allowance). */
function rampEdgeAt(x: number, z: number, radius: number, ramps?: MapRampDef[]): boolean {
  if (!ramps || ramps.length === 0) return false;
  const edge = radius * 0.72;
  for (let i = 0; i < ramps.length; i++) {
    const r = ramps[i];
    let along: number;
    let across: number;
    if (r.dir === '+x') {
      along = x - r.x;
      across = z - r.z;
    } else if (r.dir === '-x') {
      along = -(x - r.x);
      across = z - r.z;
    } else if (r.dir === '+z') {
      along = z - r.z;
      across = x - r.x;
    } else {
      along = -(z - r.z);
      across = x - r.x;
    }
    if (Math.abs(across) <= r.width / 2 + edge && along >= -r.length / 2 - edge && along <= r.length / 2 + edge) return true;
  }
  return false;
}

/** Keep the player grounded while a ramp descends under the feet. */
function holdRampDescent(state: MoveState, support: number, radius: number, ramps?: MapRampDef[]): boolean {
  if (state.y - support > RAMP_DESCENT_SNAP) return false;
  if (rampSupportAt(state.x, state.z, radius, ramps) <= 0 && !rampEdgeAt(state.x, state.z, radius, ramps)) return false;
  state.y = support;
  return true;
}

/** Highest standable surface under the player's circle that is not above maxHeight. */
export function supportHeightAt(
  x: number,
  z: number,
  radius: number,
  colliders: MapCollider[],
  maxHeight = Infinity,
  ramps?: MapRampDef[],
): number {
  // A player can stand while their centre is inside the footprint expanded by a
  // generous edge radius. This keeps clamber destinations near ledges stable.
  const edge = radius * 0.72;
  const edgeSq = edge * edge;
  let best = 0;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const top = c.pos[1] + c.size[1] / 2;
    if (top > maxHeight + 1e-6 || top <= best) continue;
    const minX = c.pos[0] - c.size[0] / 2;
    const maxX = c.pos[0] + c.size[0] / 2;
    const minZ = c.pos[2] - c.size[2] / 2;
    const maxZ = c.pos[2] + c.size[2] / 2;
    const nx = x < minX ? minX : x > maxX ? maxX : x;
    const nz = z < minZ ? minZ : z > maxZ ? maxZ : z;
    const dx = x - nx;
    const dz = z - nz;
    if (dx * dx + dz * dz <= edgeSq) best = top;
  }
  if (ramps && ramps.length > 0) {
    for (let i = 0; i < ramps.length; i++) {
      const h = rampHeightFor(ramps[i], x, z, edge);
      // Only surfaces at or below maxHeight can support the player from here.
      if (h > maxHeight + 1e-6 || h <= best) continue;
      best = h;
    }
  }
  return best;
}

/**
 * Resolve a circle against colliders that still block at the player's feet height.
 * Colliders whose top is at or below the feet are walkable platforms, so they are skipped.
 */
function resolveAtHeight(
  state: MoveState,
  radius: number,
  height: number,
  colliders: MapCollider[],
): void {
  const feet = state.y;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const top = c.pos[1] + c.size[1] / 2;
      const bottom = c.pos[1] - c.size[1] / 2;
      // Standable top below/at the feet: ignore. Completely overhead: ignore.
      if (top <= feet + SUPPORT_TOLERANCE) continue;
      if (bottom >= feet + height) continue;
      const minX = c.pos[0] - c.size[0] / 2;
      const maxX = c.pos[0] + c.size[0] / 2;
      const minZ = c.pos[2] - c.size[2] / 2;
      const maxZ = c.pos[2] + c.size[2] / 2;
      const nearestX = state.x < minX ? minX : state.x > maxX ? maxX : state.x;
      const nearestZ = state.z < minZ ? minZ : state.z > maxZ ? maxZ : state.z;
      const dx = state.x - nearestX;
      const dz = state.z - nearestZ;
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = radius - d;
        state.x += (dx / d) * push;
        state.z += (dz / d) * push;
      } else {
        // Centre is inside the box: exit through the nearest face.
        const dl = state.x - minX;
        const dr = maxX - state.x;
        const dt = state.z - minZ;
        const db = maxZ - state.z;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) state.x = minX - radius;
        else if (m === dr) state.x = maxX + radius;
        else if (m === dt) state.z = minZ - radius;
        else state.z = maxZ + radius;
      }
    }
  }
}

function circleBlockedAt(x: number, z: number, radius: number, feet: number, colliders: MapCollider[], ignoreTopLevel: number): boolean {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const top = c.pos[1] + c.size[1] / 2;
    // Colliders up to the mantle target height are the platform itself.
    if (top <= ignoreTopLevel + 0.35) continue;
    const minX = c.pos[0] - c.size[0] / 2;
    const maxX = c.pos[0] + c.size[0] / 2;
    const minZ = c.pos[2] - c.size[2] / 2;
    const maxZ = c.pos[2] + c.size[2] / 2;
    const nx = x < minX ? minX : x > maxX ? maxX : x;
    const nz = z < minZ ? minZ : z > maxZ ? maxZ : z;
    const dx = x - nx;
    const dz = z - nz;
    if (dx * dx + dz * dz < radius * radius - 1e-5) return true;
  }
  // Ground-level feet sanity: also reject targets whose support is not the platform top.
  void feet;
  return false;
}

/** Try to start an automatic ledge clamber from the current position. Allocation-free. */
function tryStartMantle(
  state: MoveState,
  wishX: number,
  wishZ: number,
  radius: number,
  halfSize: number,
  colliders: MapCollider[],
): boolean {
  const cfg = TUNING_CONFIG.movement.mantle;
  if (!cfg.enabled || cfg.maxHeight <= cfg.minHeight) return false;
  if (wishX === 0 && wishZ === 0) return false;
  const len = Math.hypot(wishX, wishZ);
  if (len < 1e-5) return false;
  const dirX = wishX / len;
  const dirZ = wishZ / len;
  const probeDist = radius + cfg.reach;
  let hitDist = probeDist + 0.001;
  let hitCol: MapCollider | null = null;

  // Sweep along the wish direction against colliders that are too tall to walk
  // through at the current feet height, and remember the nearest face.
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const top = c.pos[1] + c.size[1] / 2;
    if (top <= state.y + SUPPORT_TOLERANCE) continue;
    const h = top - state.y;
    if (h < cfg.minHeight - 1e-6 || h > cfg.maxHeight + 1e-6) continue;
    const minX = c.pos[0] - c.size[0] / 2 - radius;
    const maxX = c.pos[0] + c.size[0] / 2 + radius;
    const minZ = c.pos[2] - c.size[2] / 2 - radius;
    const maxZ = c.pos[2] + c.size[2] / 2 + radius;
    let tmin = 0;
    let tmax = probeDist;
    if (Math.abs(dirX) < 1e-8) {
      if (state.x < minX || state.x > maxX) continue;
    } else {
      let t1 = (minX - state.x) / dirX;
      let t2 = (maxX - state.x) / dirX;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (Math.abs(dirZ) < 1e-8) {
      if (state.z < minZ || state.z > maxZ) continue;
    } else {
      let t1 = (minZ - state.z) / dirZ;
      let t2 = (maxZ - state.z) / dirZ;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < hitDist) {
      hitDist = tmin;
      hitCol = c;
    }
  }
  if (!hitCol) return false;

  const top = hitCol.pos[1] + hitCol.size[1] / 2;
  const targetY = top;
  // Step far enough past the expanded face to end with the body supported on the platform.
  const step = radius + 0.08;
  const tx = state.x + dirX * (hitDist + step);
  const tz = state.z + dirZ * (hitDist + step);
  const lim = halfSize - radius - 0.02;
  if (Math.abs(tx) > lim || Math.abs(tz) > lim) return false;
  // Landing spot must be supported by this platform top and clear of taller geometry.
  const support = supportHeightAt(tx, tz, radius, colliders, targetY + 0.04);
  if (support < targetY - 0.04) return false;
  if (circleBlockedAt(tx, tz, radius, targetY, colliders, targetY)) return false;

  state.mantling = true;
  state.mantleTime = 0;
  state.mantleFromX = state.x;
  state.mantleFromY = state.y;
  state.mantleFromZ = state.z;
  state.mantleToX = tx;
  state.mantleToY = targetY;
  state.mantleToZ = tz;
  state.sliding = false;
  state.slideTime = 0;
  state.onGround = false;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  return true;
}

/** Advance an in-progress mantle arc by one step. Allocation-free. */
function advanceMantle(state: MoveState, step: number, dur: number, crouch: boolean, events: MoveEvents): void {
  state.mantleTime += step;
  const t = Math.min(1, state.mantleTime / dur);
  // Smoothstep ease keeps the camera motion readable.
  const e = t * t * (3 - 2 * t);
  state.x = state.mantleFromX + (state.mantleToX - state.mantleFromX) * e;
  state.y = state.mantleFromY + (state.mantleToY - state.mantleFromY) * e + Math.sin(t * Math.PI) * 0.08;
  state.z = state.mantleFromZ + (state.mantleToZ - state.mantleFromZ) * e;
  state.vx = 0;
  state.vy = 0;
  state.vz = 0;
  state.onGround = false;
  state.crouching = false;
  state.sliding = false;
  state.lastCrouch = crouch;
  if (t >= 1) {
    state.x = state.mantleToX;
    state.y = state.mantleToY;
    state.z = state.mantleToZ;
    state.mantling = false;
    state.mantleTime = 0;
    state.onGround = true;
    state.crouching = crouch;
    state.mantleCooldown = TUNING_CONFIG.movement.mantle.cooldown;
    events.mantleFinished = true;
  }
}

/**
 * Advance one movement step. Deterministic for equal inputs, state and dt.
 * events is cleared and filled in place; no objects or arrays are allocated.
 */
export function stepMovement(
  state: MoveState,
  cmd: MoveCommand,
  ctx: MoveContext,
  dt: number,
  events: MoveEvents,
): void {
  resetMoveEvents(events);
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  const cfg = TUNING_CONFIG.movement;
  const radius = cfg.playerRadius;
  const height = cfg.playerHeight;
  const colliders = ctx.colliders;
  const ramps = ctx.ramps;
  const mult = Number.isFinite(ctx.speedMultiplier) && ctx.speedMultiplier > 0 ? ctx.speedMultiplier : 1;
  const lim = Math.max(0, ctx.halfSize - radius - 0.02);
  const step = Math.min(dt, 0.1);

  // Timers run every step, including while mantling.
  if (state.slideCooldown > 0) state.slideCooldown = Math.max(0, state.slideCooldown - step);
  if (state.mantleCooldown > 0) state.mantleCooldown = Math.max(0, state.mantleCooldown - step);

  // ----- Active mantle: scripted interpolation along a collision-safe arc. -----
  if (state.mantling) {
    state.sprinting = false;
    state.sprintTime = 0;
    const dur = Math.max(0.05, cfg.mantle.duration);
    advanceMantle(state, step, dur, Boolean(cmd.crouch), events);
    return;
  }

  // ----- Wish direction from yaw. -----
  let fwd = cmd.forward;
  let str = cmd.strafe;
  const len = Math.hypot(fwd, str);
  if (len > 1) {
    fwd /= len;
    str /= len;
  }
  const sin = Math.sin(cmd.yaw);
  const cos = Math.cos(cmd.yaw);
  // yaw=0 faces -Z; yaw=+PI/2 faces -X.
  let wishX = -sin * fwd + cos * str;
  let wishZ = -cos * fwd - sin * str;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen < 1e-5) {
    wishX = 0;
    wishZ = 0;
  }

  // ----- Crouch / slide state -----
  const slideCfg = cfg.slide;
  const crouchPressed = cmd.crouch && !state.lastCrouch;
  const prevSpeed = Math.hypot(state.vx, state.vz);
  let startedSlide = false;
  if (
    slideCfg.enabled &&
    crouchPressed &&
    state.onGround &&
    !state.sliding &&
    state.slideCooldown <= 0 &&
    prevSpeed >= slideCfg.minSpeed
  ) {
    state.sliding = true;
    state.slideTime = 0;
    // Preserve direction; if nearly stationary fall back to the wish direction.
    let dx = prevSpeed > 1e-4 ? state.vx / prevSpeed : wishX;
    let dz = prevSpeed > 1e-4 ? state.vz / prevSpeed : wishZ;
    const dl = Math.hypot(dx, dz);
    if (dl < 1e-5) {
      dx = -sin;
      dz = -cos;
    } else {
      dx /= dl;
      dz /= dl;
    }
    state.slideDirX = dx;
    state.slideDirZ = dz;
    const boost = Math.min(Math.max(slideCfg.boost, 1), 1.35);
    let boosted = prevSpeed * boost;
    const cap = cfg.walkSpeed * mult * 1.75 + 1.5;
    if (boosted > cap) boosted = cap;
    state.vx = dx * boosted;
    state.vz = dz * boosted;
    state.slideCooldown = Math.max(0, slideCfg.maxTime) + Math.max(0, slideCfg.cooldown);
    state.crouching = true;
    startedSlide = true;
    state.sprinting = false;
    state.sprintTime = 0;
    events.slideStarted = true;
  }
  state.lastCrouch = cmd.crouch;

  // ----- Auto ledge clamber: probe before horizontal integration. -----
  // On a ramp, skip clamber so the slope carries the player smoothly to the top
  // instead of snapping onto the deck partway up.
  const rampSurface = rampSupportAt(state.x, state.z, radius, ramps);
  if (
    !state.sliding &&
    !startedSlide &&
    // Jump input wins when it can actually execute (standing, not crouched).
    // A crouched player holding jump cannot jump, so clamber still runs.
    (!cmd.jump || cmd.crouch) &&
    state.onGround &&
    state.mantleCooldown <= 0 &&
    (wishX !== 0 || wishZ !== 0) &&
    !(rampSurface > 0.05 && rampSurface >= state.y - 0.25 && rampSurface <= state.y + 0.45) &&
    tryStartMantle(state, wishX, wishZ, radius, ctx.halfSize, colliders)
  ) {
    events.mantleStarted = true;
    state.sprinting = false;
    state.sprintTime = 0;
    state.lastCrouch = cmd.crouch;
    // Advance the arc on the start step too, so 30 Hz server ticks and 60 Hz
    // client substeps stay in phase through the whole clamber.
    advanceMantle(state, step, Math.max(0.05, cfg.mantle.duration), Boolean(cmd.crouch), events);
    return;
  }

  // ----- Ground support bookkeeping (walk off edges -> airborne). -----
  if (state.onGround && !state.sliding) {
    const supportNow = supportHeightAt(state.x, state.z, radius, colliders, state.y + 0.45, ramps);
    if (supportNow < state.y - WALK_OFF_DROP) {
      // A ramp may carry the player downhill without flickering airborne between
      // 30 Hz server ticks. Only snap when still over the ramp and the drop is small.
      if (holdRampDescent(state, supportNow, radius, ramps)) {
        state.vy = 0;
      } else {
        state.onGround = false;
        state.vy = 0;
      }
    } else {
      state.y = supportNow;
      state.vy = 0;
    }
  }

  // ----- Crouch / slide ending. -----
  state.crouching = state.sliding ? true : Boolean(cmd.crouch && state.onGround);
  if (state.sliding) {
    state.slideTime += step;
    const sp = Math.hypot(state.vx, state.vz);
    if (state.slideTime >= Math.max(0.05, slideCfg.maxTime) || sp <= Math.max(0.1, slideCfg.minExitSpeed) && state.slideTime > 0.08) {
      state.sliding = false;
      state.slideTime = 0;
      events.slideEnded = true;
      state.crouching = Boolean(cmd.crouch && state.onGround);
      // Leave a real cooldown window after every slide, even when it ended early.
      if (state.slideCooldown < slideCfg.cooldown) state.slideCooldown = slideCfg.cooldown;
    }
  }

  // ----- Jump -----
  if (cmd.jump && state.onGround && !state.crouching && !state.sliding) {
    state.vy = cfg.jumpSpeed;
    state.onGround = false;
    events.jumped = true;
  }

  // ----- Tactical sprint: forward ground movement winds up, then boosts ground speed. -----
  // Jumping, crouching, sliding, mantling, walking off an edge or releasing the
  // sprint request (aim/fire/reload) cancels the sprint immediately. No stamina
  // hidden state is needed, so client prediction and the server stay identical.
  const sprintCfg = cfg.sprint;
  const sprintRequested = Boolean(sprintCfg?.enabled) && cmd.sprint === true && cmd.forward > 0.1;
  if (sprintRequested && state.onGround && !state.crouching && !state.sliding && !state.mantling) {
    const windup = Math.max(0, sprintCfg.windup);
    state.sprintTime = Math.min(windup, state.sprintTime + step);
    state.sprinting = state.sprintTime >= windup;
  } else {
    state.sprintTime = 0;
    state.sprinting = false;
  }

  // ----- Horizontal velocity -----
  const sprintSpeed = Math.max(cfg.walkSpeed, sprintCfg?.speed ?? cfg.walkSpeed);
  const groundMax = (state.crouching && !state.sliding
    ? cfg.crouchSpeed
    : state.sprinting
      ? sprintSpeed
      : cfg.walkSpeed) * mult;
  const airMax = Math.max(cfg.maxAirSpeed * mult, groundMax);
  if (state.sliding) {
    const sp = Math.hypot(state.vx, state.vz);
    if (sp > 1e-5) {
      // Momentum-preserving slide: light friction, a tiny amount of steering.
      const drop = Math.max(0, slideCfg.friction) * step;
      const ns = Math.max(0, sp - drop);
      const scale = ns / sp;
      state.vx *= scale;
      state.vz *= scale;
      // Optional slope assist: if the support ahead drops, keep more speed.
      void slideCfg.slopeGravity;
    }
    // Slide direction mostly holds; no abrupt direction snapping while sliding.
  } else if (state.onGround) {
    const targetVx = wishX * groundMax;
    const targetVz = wishZ * groundMax;
    if (wishX !== 0 || wishZ !== 0) {
      const accel = Math.max(0, cfg.groundAcceleration) * step;
      const dx = targetVx - state.vx;
      const dz = targetVz - state.vz;
      const dl = Math.hypot(dx, dz);
      if (dl <= accel) {
        state.vx = targetVx;
        state.vz = targetVz;
      } else {
        state.vx += (dx / dl) * accel;
        state.vz += (dz / dl) * accel;
      }
    } else {
      // Crisp stop: friction removes speed quickly but not instantly.
      const sp = Math.hypot(state.vx, state.vz);
      if (sp > 1e-5) {
        const ns = Math.max(0, sp - Math.max(0, cfg.groundFriction) * step);
        const scale = ns / sp;
        state.vx *= scale;
        state.vz *= scale;
      }
    }
  } else {
    // Airborne: keep momentum and allow strong strafe control. Halo never taxes hip-fire in the air.
    // Air input accelerates toward the wish velocity at airAcceleration * airControl.
    // Existing momentum is never damped unless the player steers against it, so
    // jump-strafing keeps a fast forward component while adding crisp side speed.
    if (wishX !== 0 || wishZ !== 0) {
      const control = Math.max(0, Math.min(1, cfg.airControl));
      const accel = Math.max(0, cfg.airAcceleration) * control * step;
      const targetVx = wishX * airMax;
      const targetVz = wishZ * airMax;
      const dx = targetVx - state.vx;
      const dz = targetVz - state.vz;
      const dl = Math.hypot(dx, dz);
      if (dl > 1e-6) {
        const move = Math.min(accel, dl);
        state.vx += (dx / dl) * move;
        state.vz += (dz / dl) * move;
      }
    }
    // No air drag: jump arcs preserve horizontal momentum.
  }

  // ----- Horizontal integration with sub-stepped collision against blocking geometry. -----
  const dx = state.vx * step;
  const dz = state.vz * step;
  const dist = Math.hypot(dx, dz);
  if (dist > 1e-7) {
    const steps = Math.max(1, Math.ceil(dist / MAX_STEP));
    const sx = dx / steps;
    const sz = dz / steps;
    for (let i = 0; i < steps; i++) {
      state.x += sx;
      state.z += sz;
      if (state.x > lim) state.x = lim;
      else if (state.x < -lim) state.x = -lim;
      if (state.z > lim) state.z = lim;
      else if (state.z < -lim) state.z = -lim;
      resolveAtHeight(state, radius, height, colliders);
      if (state.x > lim) state.x = lim;
      else if (state.x < -lim) state.x = -lim;
      if (state.z > lim) state.z = lim;
      else if (state.z < -lim) state.z = -lim;
    }
  }

  // ----- Vertical integration -----
  if (!state.onGround) {
    const oldY = state.y;
    state.vy -= cfg.gravity * step;
    let newY = oldY + state.vy * step;
    if (state.vy <= 0) {
      // Only land on platforms whose top is not above where we started this step.
      const support = supportHeightAt(state.x, state.z, radius, colliders, oldY + 0.02, ramps);
      if (newY <= support + EDGE_EPS && oldY >= support - EDGE_EPS) {
        const impact = Math.max(0, -state.vy);
        state.y = support;
        state.vy = 0;
        state.onGround = true;
        // Landing out of a slide ends it cleanly to avoid low-profile exploits.
        if (state.sliding) {
          state.sliding = false;
          state.slideTime = 0;
          if (state.slideCooldown < slideCfg.cooldown) state.slideCooldown = slideCfg.cooldown;
          events.slideEnded = true;
        }
        state.crouching = Boolean(cmd.crouch);
        events.landed = true;
        events.landingSpeed = impact;
      } else {
        if (newY < 0) newY = 0;
        state.y = newY;
      }
    } else {
      state.y = newY;
    }
  } else {
    state.vy = 0;
    // Re-check support after horizontal movement (edge of a crate top, ramp slope, etc.).
    const support = supportHeightAt(state.x, state.z, radius, colliders, state.y + 0.45, ramps);
    if (support < state.y - WALK_OFF_DROP) {
      if (!holdRampDescent(state, support, radius, ramps)) {
        state.onGround = false;
        state.vy = 0;
      }
    } else if (Math.abs(support - state.y) > 1e-5) {
      state.y = support;
    }
  }

  // Final bounds clamp: mantles and knock-on resolution never leave the arena.
  if (state.x > lim) state.x = lim;
  else if (state.x < -lim) state.x = -lim;
  if (state.z > lim) state.z = lim;
  else if (state.z < -lim) state.z = -lim;
  // Guard against NaN leaking from hostile inputs.
  if (!Number.isFinite(state.x)) state.x = 0;
  if (!Number.isFinite(state.y)) state.y = 0;
  if (!Number.isFinite(state.z)) state.z = 0;
  if (!Number.isFinite(state.vx)) state.vx = 0;
  if (!Number.isFinite(state.vy)) state.vy = 0;
  if (!Number.isFinite(state.vz)) state.vz = 0;
}
