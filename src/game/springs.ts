// Reusable 1D and 3D spring-damper solvers for weapon weight and procedural motion.
// Integration is sub-stepped so the result stays stable from 30 Hz to high refresh rates.
// update() never allocates.

const MAX_SUBSTEP = 1 / 120;
const MAX_SUBSTEPS = 12;
const EPS = 1e-6;

/** A single damped spring: acceleration = -stiffness * (value - target) - damping * velocity. */
export class Spring {
  value = 0;
  target = 0;
  velocity = 0;
  stiffness: number;
  damping: number;

  constructor(stiffness = 140, damping = 18, initial = 0) {
    this.stiffness = Math.max(0, stiffness);
    this.damping = Math.max(0, damping);
    this.value = initial;
    this.target = initial;
  }

  /** Update stiffness/damping live. Values are clamped to safe ranges. */
  setParams(stiffness: number, damping: number): void {
    this.stiffness = Number.isFinite(stiffness) ? Math.max(0, stiffness) : 0;
    this.damping = Number.isFinite(damping) ? Math.max(0, damping) : 0;
  }

  setTarget(target: number): void {
    this.target = Number.isFinite(target) ? target : 0;
  }

  /** Add an instantaneous change in velocity (an impulse divided by unit mass). */
  impulse(dv: number): void {
    if (Number.isFinite(dv)) this.velocity += dv;
  }

  /** Immediately place the spring at a value, optionally clearing velocity. */
  snap(value: number, target = value, clearVelocity = true): void {
    this.value = Number.isFinite(value) ? value : 0;
    this.target = Number.isFinite(target) ? target : this.value;
    if (clearVelocity) this.velocity = 0;
  }

  /** Advance by dt seconds. Sub-steps keep stiff rigs stable at any frame rate. */
  update(dt: number): number {
    if (!(dt > 0) || !Number.isFinite(dt)) return this.value;
    const step = Math.min(dt, 0.25);
    const n = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(step / MAX_SUBSTEP)));
    const h = step / n;
    const k = this.stiffness;
    const c = this.damping;
    let x = this.value;
    let v = this.velocity;
    for (let i = 0; i < n; i++) {
      // Semi-implicit Euler: update velocity first, then position. Stable for our stiffness budget.
      const a = -k * (x - this.target) - c * v;
      v += a * h;
      x += v * h;
    }
    if (!Number.isFinite(x) || !Number.isFinite(v)) {
      x = this.target;
      v = 0;
    }
    // Sleep tiny residual motion so an idle weapon viewmodel holds perfectly still.
    if (Math.abs(x - this.target) < EPS && Math.abs(v) < EPS && k > 0) {
      x = this.target;
      v = 0;
    }
    this.value = x;
    this.velocity = v;
    return x;
  }

  /** Explicitly clear state. */
  reset(): void {
    this.value = 0;
    this.target = 0;
    this.velocity = 0;
  }
}

/** Three coupled-independent springs with allocation-free vector updates. */
export class Spring3 {
  readonly x: Spring;
  readonly y: Spring;
  readonly z: Spring;

  constructor(stiffness = 140, damping = 18) {
    this.x = new Spring(stiffness, damping);
    this.y = new Spring(stiffness, damping);
    this.z = new Spring(stiffness, damping);
  }

  setParams(stiffness: number, damping: number): void {
    this.x.setParams(stiffness, damping);
    this.y.setParams(stiffness, damping);
    this.z.setParams(stiffness, damping);
  }

  setTarget(x: number, y: number, z: number): void {
    this.x.setTarget(x);
    this.y.setTarget(y);
    this.z.setTarget(z);
  }

  impulse(x: number, y: number, z: number): void {
    this.x.impulse(x);
    this.y.impulse(y);
    this.z.impulse(z);
  }

  snap(x: number, y: number, z: number): void {
    this.x.snap(x);
    this.y.snap(y);
    this.z.snap(z);
  }

  update(dt: number): void {
    this.x.update(dt);
    this.y.update(dt);
    this.z.update(dt);
  }

  reset(): void {
    this.x.reset();
    this.y.reset();
    this.z.reset();
  }
}

/** Critical damping coefficient for a unit-mass spring. */
export function criticalDamping(stiffness: number): number {
  return 2 * Math.sqrt(Math.max(0, stiffness));
}

/** Create a spring that reaches its target without overshoot. */
export function makeCriticallyDampedSpring(stiffness: number, initial = 0): Spring {
  const k = Math.max(0, stiffness);
  return new Spring(k, criticalDamping(k), initial);
}

/**
 * Closed-form response peak of a unit-mass spring to a unit velocity impulse.
 * Used to convert a desired visual kick amplitude into an impulse velocity.
 */
export function impulsePeakFactor(stiffness: number, damping: number): number {
  const k = Math.max(1e-6, stiffness);
  const w0 = Math.sqrt(k);
  const zeta = damping / (2 * w0);
  if (zeta >= 1) {
    // Critically/over-damped: peak of v0 * t * exp(-w0 t) is v0 / (w0 * e).
    return 1 / (w0 * Math.E);
  }
  const wd = w0 * Math.sqrt(1 - zeta * zeta);
  const tPeak = Math.atan(wd / (zeta * w0)) / wd;
  return Math.exp(-zeta * w0 * tPeak) * Math.sin(wd * tPeak) / wd;
}
