// Pure, allocation-free acoustic helpers shared by the spatial audio engine and tests.
// Everything here runs in Node (no DOM / WebAudio dependencies).
import type { MapCollider } from '../../shared/types';
import { TUNING_CONFIG } from '../../shared/tuning';

// ---------------------------------------------------------------------------
// Occlusion
// ---------------------------------------------------------------------------

export interface OcclusionResult {
  /** Number of collider boxes the emitter -> listener segment passes through. */
  blockers: number;
  /** 1 = clear line, shrinks with every blocker. Used as a volume multiplier. */
  transmission: number;
  /** Low-pass filter cutoff in Hz that the spatial voice should use. */
  cutoffHz: number;
  /** Convenience alias of transmission for the audio mixer. */
  volumeScale: number;
  /** True when at least one collider blocks the direct path. */
  occluded: boolean;
}

export function createOcclusionResult(): OcclusionResult {
  return { blockers: 0, transmission: 1, cutoffHz: TUNING_CONFIG.audio.occlusion.openCutoffHz, volumeScale: 1, occluded: false };
}

/**
 * Count how many collider boxes block the 3D segment emitter -> listener.
 * Colliders are axis-aligned boxes. The segment intersects a box only when it
 * crosses the box's XZ footprint at a height at or below the box top (and above
 * its bottom), so elevated shots clear low cover correctly.
 * Zero allocations.
 */
export function segmentBlockers(
  ox: number,
  oy: number,
  oz: number,
  lx: number,
  ly: number,
  lz: number,
  colliders: MapCollider[],
): number {
  const dx = lx - ox;
  const dy = ly - oy;
  const dz = lz - oz;
  let blockers = 0;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const halfW = c.size[0] * 0.5;
    const halfH = c.size[1] * 0.5;
    const halfD = c.size[2] * 0.5;
    const minX = c.pos[0] - halfW;
    const maxX = c.pos[0] + halfW;
    const minY = c.pos[1] - halfH;
    const maxY = c.pos[1] + halfH;
    const minZ = c.pos[2] - halfD;
    const maxZ = c.pos[2] + halfD;

    // Quick reject with the segment's 3D AABB.
    if ((ox < minX && lx < minX) || (ox > maxX && lx > maxX)) continue;
    if ((oy < minY && ly < minY) || (oy > maxY && ly > maxY)) continue;
    if ((oz < minZ && lz < minZ) || (oz > maxZ && lz > maxZ)) continue;

    let tMin = 0;
    let tMax = 1;

    // X slab.
    if (Math.abs(dx) < 1e-9) {
      if (ox < minX || ox > maxX) continue;
    } else {
      const inv = 1 / dx;
      let t1 = (minX - ox) * inv;
      let t2 = (maxX - ox) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }

    // Y slab.
    if (Math.abs(dy) < 1e-9) {
      if (oy < minY || oy > maxY) continue;
    } else {
      const inv = 1 / dy;
      let t1 = (minY - oy) * inv;
      let t2 = (maxY - oy) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }

    // Z slab.
    if (Math.abs(dz) < 1e-9) {
      if (oz < minZ || oz > maxZ) continue;
    } else {
      const inv = 1 / dz;
      let t1 = (minZ - oz) * inv;
      let t2 = (maxZ - oz) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }

    if (tMin <= tMax) blockers++;
  }
  return blockers;
}

export function writeOcclusion(
  blockers: number,
  out: OcclusionResult,
  colliderCount = 0,
): OcclusionResult {
  void colliderCount;
  const tune = TUNING_CONFIG.audio.occlusion;
  const openCutoff = Math.max(tune.minCutoffHz, Math.min(tune.maxCutoffHz, tune.openCutoffHz));
  out.blockers = blockers;
  if (blockers <= 0) {
    out.transmission = 1;
    out.volumeScale = 1;
    out.cutoffHz = openCutoff;
    out.occluded = false;
    return out;
  }
  const occCutoff = Math.max(tune.minCutoffHz, Math.min(openCutoff, tune.occludedCutoffHz));
  const transmission = Math.pow(Math.max(0.05, Math.min(1, tune.occludedVolume)), Math.min(blockers, 4));
  out.occluded = true;
  out.transmission = transmission;
  out.volumeScale = transmission;
  // One wall gives the full muffled cutoff; extra walls darken it a little more.
  out.cutoffHz = blockers === 1 ? occCutoff : Math.max(tune.minCutoffHz, occCutoff * Math.pow(0.82, blockers - 1));
  return out;
}

/** Evaluate occlusion directly into `out` without caching. Zero allocations. */
export function evaluateOcclusion(
  ox: number,
  oy: number,
  oz: number,
  lx: number,
  ly: number,
  lz: number,
  colliders: MapCollider[],
  out: OcclusionResult,
): OcclusionResult {
  const blockers = segmentBlockers(ox, oy, oz, lx, ly, lz, colliders);
  return writeOcclusion(blockers, out, colliders.length);
}

const CACHE_CELL = 0.5;
const MIN_RAYCODE = 1e-9;

function quantize(v: number): number {
  return Math.round(v / CACHE_CELL);
}

/** Stable numeric key for an emitter/listener cell pair (no string/array allocation). */
export function occlusionKey(
  ox: number,
  oy: number,
  oz: number,
  lx: number,
  ly: number,
  lz: number,
): number {
  let h = 2166136261;
  h ^= quantize(ox) | 0;
  h = Math.imul(h, 16777619);
  h ^= quantize(oy) | 0;
  h = Math.imul(h, 16777619);
  h ^= quantize(oz) | 0;
  h = Math.imul(h, 16777619);
  h ^= quantize(lx) | 0;
  h = Math.imul(h, 16777619);
  h ^= quantize(ly) | 0;
  h = Math.imul(h, 16777619);
  h ^= quantize(lz) | 0;
  h = Math.imul(h, 16777619);
  return h >>> 0;
}

/**
 * Fixed-capacity LRU cache of occlusion results. Entries are keyed by the
 * emitter and listener quantized cells. Hits inside the TTL or inside the
 * per-entry re-ray throttle return cached results with zero raycasts.
 * Bounded memory, zero per-query allocations.
 */
export class OcclusionCache {
  readonly capacity: number;
  /** Number of times the collider set was actually raycast. */
  rayCount = 0;
  /** Queries served from an existing cache entry. */
  cacheHits = 0;
  /** Queries that required a raycast (new entry or expired entry). */
  cacheMisses = 0;
  /** Entries dropped because the fixed table was full. */
  evictions = 0;
  /** Times the per-entry ray throttle reused a stale-but-recent entry. */
  throttleHits = 0;

  private readonly keys: Float64Array;
  private readonly valid: Uint8Array;
  private readonly updatedAt: Float64Array;
  private readonly lastRayAt: Float64Array;
  private readonly lastUsedAt: Float64Array;
  private readonly blockers: Uint16Array;
  private readonly transmission: Float64Array;
  private readonly cutoffHz: Float64Array;
  private readonly volumeScale: Float64Array;
  private readonly occluded: Uint8Array;

  constructor(capacity = 64) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.keys = new Float64Array(this.capacity);
    this.valid = new Uint8Array(this.capacity);
    this.updatedAt = new Float64Array(this.capacity);
    this.lastRayAt = new Float64Array(this.capacity);
    this.lastUsedAt = new Float64Array(this.capacity);
    this.blockers = new Uint16Array(this.capacity);
    this.transmission = new Float64Array(this.capacity);
    this.cutoffHz = new Float64Array(this.capacity);
    this.volumeScale = new Float64Array(this.capacity);
    this.occluded = new Uint8Array(this.capacity);
    this.fillEntryDefaults();
    this.reset();
  }

  private fillEntryDefaults(): void {
    for (let i = 0; i < this.capacity; i++) {
      this.keys[i] = 0;
      this.updatedAt[i] = -Infinity;
      this.lastRayAt[i] = -Infinity;
      this.lastUsedAt[i] = -Infinity;
    }
  }

  reset(): void {
    this.valid.fill(0);
    this.updatedAt.fill(-Infinity);
    this.lastRayAt.fill(-Infinity);
    this.lastUsedAt.fill(-Infinity);
    this.rayCount = 0;
    this.cacheHits = 0;
    this.cacheMisses = 0;
    this.evictions = 0;
    this.throttleHits = 0;
  }

  private writeOut(slot: number, out: OcclusionResult): OcclusionResult {
    out.blockers = this.blockers[slot];
    out.transmission = this.transmission[slot];
    out.cutoffHz = this.cutoffHz[slot];
    out.volumeScale = this.volumeScale[slot];
    out.occluded = this.occluded[slot] === 1;
    return out;
  }

  /**
   * Query cached occlusion. Allocates nothing. `nowMs` must be monotonic.
   * `out` is always filled with the current result.
   */
  query(
    ox: number,
    oy: number,
    oz: number,
    lx: number,
    ly: number,
    lz: number,
    colliders: MapCollider[],
    halfSize: number,
    nowMs: number,
    out: OcclusionResult,
  ): OcclusionResult {
    void halfSize;
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    const tune = TUNING_CONFIG.audio.occlusion;
    const ttl = Math.max(1, tune.cacheTtlMs);
    const minRayGap = Math.max(0, tune.rayIntervalMs);
    const key = occlusionKey(ox, oy, oz, lx, ly, lz);
    const count = this.capacity;

    let slot = -1;
    for (let i = 0; i < count; i++) {
      if (this.valid[i] === 1 && this.keys[i] === key) {
        slot = i;
        break;
      }
    }

    if (slot >= 0) {
      this.lastUsedAt[slot] = now;
      const age = now - this.updatedAt[slot];
      const sinceRay = now - this.lastRayAt[slot];
      if (age <= ttl) {
        this.cacheHits++;
        return this.writeOut(slot, out);
      }
      if (sinceRay < minRayGap) {
        // Entry exists and is older than TTL, but the ray throttle forbids a new ray yet.
        this.cacheHits++;
        this.throttleHits++;
        return this.writeOut(slot, out);
      }
    } else {
      // Find a free slot first, otherwise evict the least recently used entry.
      for (let i = 0; i < count; i++) {
        if (this.valid[i] === 0) {
          slot = i;
          break;
        }
      }
      if (slot < 0) {
        let oldest = Infinity;
        slot = 0;
        for (let i = 0; i < count; i++) {
          if (this.lastUsedAt[i] < oldest) {
            oldest = this.lastUsedAt[i];
            slot = i;
          }
        }
        this.evictions++;
      }
    }

    // Raycast and store.
    const result = evaluateOcclusion(ox, oy, oz, lx, ly, lz, colliders, out);
    this.valid[slot] = 1;
    this.keys[slot] = key;
    this.updatedAt[slot] = now;
    this.lastRayAt[slot] = now;
    this.lastUsedAt[slot] = now;
    this.blockers[slot] = result.blockers;
    this.transmission[slot] = result.transmission;
    this.cutoffHz[slot] = result.cutoffHz;
    this.volumeScale[slot] = result.volumeScale;
    this.occluded[slot] = result.occluded ? 1 : 0;
    this.cacheMisses++;
    this.rayCount++;
    return result;
  }
}

// ---------------------------------------------------------------------------
// Environmental reverb sampling
// ---------------------------------------------------------------------------

export interface EnvironmentResult {
  /** 0 = open sky, 1 = tightly enclosed space. */
  enclosure: number;
  /** Wet send for the open-air slapback convolver. */
  wetOpen: number;
  /** Wet send for the tight metallic corridor convolver. */
  wetCorridor: number;
  /** Total wet amount (wetOpen + wetCorridor), convenience for tests/meters. */
  wet: number;
  /** Reverb decay time in seconds. */
  decay: number;
  /** Reverb tone cutoff in Hz. */
  cutoffHz: number;
  /** Number of enclosure rays cast to produce this sample. */
  raysCast: number;
  /** Distance to overhead obstruction in metres (upLimit when open). */
  upDistance: number;
  /** Share of enclosure rays that hit geometry. */
  hitRatio: number;
}

export function createEnvironmentResult(): EnvironmentResult {
  return {
    enclosure: 0,
    wetOpen: 0,
    wetCorridor: 0,
    wet: 0,
    decay: TUNING_CONFIG.audio.reverb.openDecay,
    cutoffHz: TUNING_CONFIG.audio.reverb.openCutoffHz,
    raysCast: 0,
    upDistance: 10,
    hitRatio: 0,
  };
}

const DIRS = [
  [1, 0],
  [0.70710678, 0.70710678],
  [0, 1],
  [-0.70710678, 0.70710678],
  [-1, 0],
  [-0.70710678, -0.70710678],
  [0, -1],
  [0.70710678, -0.70710678],
] as const;

const UP_LIMIT = 10;

/** Horizontal ray reach to any collider tall enough to block a ray at height y. */
function horizontalReach(
  x: number,
  y: number,
  z: number,
  dx: number,
  dz: number,
  maxDist: number,
  colliders: MapCollider[],
): number {
  let best = maxDist;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.pos[1] + c.size[1] * 0.5 < y - 0.02) continue;
    const minX = c.pos[0] - c.size[0] * 0.5;
    const maxX = c.pos[0] + c.size[0] * 0.5;
    const minZ = c.pos[2] - c.size[2] * 0.5;
    const maxZ = c.pos[2] + c.size[2] * 0.5;
    let tMin = 0;
    let tMax = best;
    if (Math.abs(dx) < MIN_RAYCODE) {
      if (x < minX || x > maxX) continue;
    } else {
      const inv = 1 / dx;
      let t1 = (minX - x) * inv;
      let t2 = (maxX - x) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }
    if (Math.abs(dz) < MIN_RAYCODE) {
      if (z < minZ || z > maxZ) continue;
    } else {
      const inv = 1 / dz;
      let t1 = (minZ - z) * inv;
      let t2 = (maxZ - z) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) continue;
    }
    if (tMin >= 0 && tMin < best) best = tMin;
  }
  return best;
}

/** Distance to the closest overhead collider surface, or upLimit when open. */
function overheadReach(x: number, y: number, z: number, colliders: MapCollider[], upLimit: number): number {
  let best = upLimit;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const minX = c.pos[0] - c.size[0] * 0.5;
    const maxX = c.pos[0] + c.size[0] * 0.5;
    const minZ = c.pos[2] - c.size[2] * 0.5;
    const maxZ = c.pos[2] + c.size[2] * 0.5;
    if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
    const top = c.pos[1] + c.size[1] * 0.5;
    const bottom = c.pos[1] - c.size[1] * 0.5;
    // If the listener is below the box, the upward ray hits its underside;
    // if it is inside the box's vertical span, it hits the top surface.
    const d = bottom > y + 0.02 ? bottom - y : top - y;
    if (d >= -0.02 && d < best) best = Math.max(0, d);
  }
  return best;
}

/**
 * Sample the listener's acoustic space with a bounded fan of cheap rays:
 * one upward ray (for overhead cover) plus up to maxRays-1 horizontal rays.
 * Writes everything into `out`. Zero allocations.
 */
export function sampleEnvironment(
  lx: number,
  ly: number,
  lz: number,
  colliders: MapCollider[],
  halfSize: number,
  out: EnvironmentResult,
): EnvironmentResult {
  const rev = TUNING_CONFIG.audio.reverb;
  const maxRays = Math.max(5, Math.min(12, Math.round(rev.maxRays)));
  const reach = Math.max(8, Math.min(32, halfSize * 0.8));
  const upLimit = UP_LIMIT;

  let rays = 0;
  const upDist = overheadReach(lx, ly, lz, colliders, upLimit);
  rays++;
  let hits = 0;
  let proxSum = 0;
  const horizontalBudget = Math.min(maxRays - 1, DIRS.length);
  for (let i = 0; i < horizontalBudget; i++) {
    const d = DIRS[i];
    const h = horizontalReach(lx, ly, lz, d[0], d[1], reach, colliders);
    rays++;
    if (h < reach - 0.01) {
      hits++;
      proxSum += 1 - Math.max(0, Math.min(1, h / reach));
    }
  }

  const upClosure = 1 - Math.max(0, Math.min(1, upDist / upLimit));
  const hitRatio = hits / Math.max(1, horizontalBudget);
  const avgProx = hits > 0 ? proxSum / hits : 0;
  const enclosure = Math.max(0, Math.min(1, 0.34 * upClosure + 0.42 * hitRatio + 0.24 * hitRatio * avgProx));

  out.enclosure = enclosure;
  out.wetCorridor = enclosure * rev.corridorWet;
  out.wetOpen = (1 - enclosure) * rev.openWet;
  out.wet = out.wetCorridor + out.wetOpen;
  out.decay = rev.openDecay + (rev.corridorDecay - rev.openDecay) * enclosure;
  out.cutoffHz = rev.openCutoffHz + (rev.corridorCutoffHz - rev.openCutoffHz) * enclosure;
  out.raysCast = rays;
  out.upDistance = upDist;
  out.hitRatio = hitRatio;
  return out;
}

/**
 * Throttled environment sampler. Re-samples only when reverb.rayIntervalMs has
 * elapsed since the previous sample. `update` returns true when a new sample
 * was produced (so callers can re-target AudioParams), and always writes the
 * latest cached values into `out`.
 */
export class EnvironmentSampler {
  rayCount = 0;
  sampleCount = 0;
  private lastAt = -Infinity;
  private lastX = NaN;
  private lastY = NaN;
  private lastZ = NaN;
  private readonly cached = createEnvironmentResult();

  reset(): void {
    this.lastAt = -Infinity;
    this.rayCount = 0;
    this.sampleCount = 0;
    this.lastX = NaN;
    this.lastY = NaN;
    this.lastZ = NaN;
    const d = createEnvironmentResult();
    Object.assign(this.cached, d);
  }

  update(
    lx: number,
    ly: number,
    lz: number,
    colliders: MapCollider[],
    halfSize: number,
    nowMs: number,
    out: EnvironmentResult,
  ): boolean {
    const interval = Math.max(0, TUNING_CONFIG.audio.reverb.rayIntervalMs);
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    if (now - this.lastAt >= interval) {
      sampleEnvironment(lx, ly, lz, colliders, halfSize, this.cached);
      this.lastAt = now;
      this.lastX = lx;
      this.lastY = ly;
      this.lastZ = lz;
      this.rayCount += this.cached.raysCast;
      this.sampleCount++;
      copyEnvironment(this.cached, out);
      return true;
    }
    copyEnvironment(this.cached, out);
    return false;
  }

  /** Last sampled listener position; used by tests/diagnostics. */
  get samplePosition(): { x: number; y: number; z: number } {
    return { x: this.lastX, y: this.lastY, z: this.lastZ };
  }
}

export function copyEnvironment(src: EnvironmentResult, dst: EnvironmentResult): void {
  dst.enclosure = src.enclosure;
  dst.wetOpen = src.wetOpen;
  dst.wetCorridor = src.wetCorridor;
  dst.wet = src.wet;
  dst.decay = src.decay;
  dst.cutoffHz = src.cutoffHz;
  dst.raysCast = src.raysCast;
  dst.upDistance = src.upDistance;
  dst.hitRatio = src.hitRatio;
}

// ---------------------------------------------------------------------------
// Pan / gain / voice plan
// ---------------------------------------------------------------------------

/** Stereo pan (-1 left .. +1 right) for an emitter relative to the listener. */
export function computePan(
  lx: number,
  lz: number,
  yaw: number,
  ex: number,
  ez: number,
): number {
  const dx = ex - lx;
  const dz = ez - lz;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.35) return 0;
  // Engine yaw convention: forward = (-sin yaw, -cos yaw), right = (cos yaw, -sin yaw).
  const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
  return Math.max(-1, Math.min(1, (right / dist) * 0.9));
}

/** Inverse-rolloff style distance attenuation, clamped to an audible floor. */
export function distanceGain(distance: number, rolloff?: number, maxDistance?: number): number {
  const a = TUNING_CONFIG.audio;
  const r = rolloff ?? a.spatialRolloff;
  const maxD = maxDistance ?? a.occlusion.maxDistance;
  const d = Math.max(0, Math.min(maxD * 1.5, distance));
  const near = 1.5;
  const raw = 1 / (1 + Math.max(0, r) * Math.max(0, d - near) * 0.085);
  return Math.max(0.07, Math.min(1, raw));
}

export interface SpatialVoicePlan {
  distance: number;
  distanceGain: number;
  gain: number;
  pan: number;
  cutoffHz: number;
  occluded: boolean;
}

export function createSpatialVoicePlan(): SpatialVoicePlan {
  return { distance: 0, distanceGain: 1, gain: 1, pan: 0, cutoffHz: TUNING_CONFIG.audio.occlusion.openCutoffHz, occluded: false };
}

/**
 * Combine emitter position, listener pose and a cached occlusion result into
 * the final voice parameters. Zero allocations.
 */
export function planSpatialVoice(
  ex: number,
  ey: number,
  ez: number,
  lx: number,
  ly: number,
  lz: number,
  yaw: number,
  occlusion: OcclusionResult,
  out: SpatialVoicePlan,
): SpatialVoicePlan {
  const dx = ex - lx;
  const dy = ey - ly;
  const dz = ez - lz;
  const distance = Math.hypot(dx, dy, dz);
  const dg = distanceGain(distance);
  const gain = Math.max(0, Math.min(1, dg * occlusion.volumeScale));
  out.distance = distance;
  out.distanceGain = dg;
  out.gain = gain;
  out.pan = computePan(lx, lz, yaw, ex, ez);
  out.cutoffHz = occlusion.occluded
    ? occlusion.cutoffHz
    : Math.max(TUNING_CONFIG.audio.occlusion.minCutoffHz, Math.min(TUNING_CONFIG.audio.occlusion.maxCutoffHz, TUNING_CONFIG.audio.occlusion.openCutoffHz));
  out.occluded = occlusion.occluded;
  return out;
}

// ---------------------------------------------------------------------------
// Ballistic / plasma whiz
// ---------------------------------------------------------------------------

export interface WhizPlan {
  hit: boolean;
  pan: number;
  missDistance: number;
  /** Distance along the round's path to closest approach. */
  along: number;
}

export function createWhizPlan(): WhizPlan {
  return { hit: false, pan: 0, missDistance: Infinity, along: 0 };
}

const WHIZ_MIN_ALONG = 0.75;
const WHIZ_MAX_ALONG = 220;

/**
 * Closest-approach test for supersonic near misses. The round is treated as a
 * ray origin + t*dir (t >= 0). Rounds that pass within `radius` of the listener
 * produce a hit plan; rounds starting at/behind the listener or travelling away
 * do not. Zero allocations.
 */
export function planWhiz(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  lx: number,
  ly: number,
  lz: number,
  yaw: number,
  radius: number,
  out: WhizPlan,
): WhizPlan {
  out.hit = false;
  out.pan = 0;
  out.missDistance = Infinity;
  out.along = 0;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (!(lenSq > 1e-8) || !(radius > 0)) return out;
  const inv = 1 / Math.sqrt(lenSq);
  const ux = dx * inv;
  const uy = dy * inv;
  const uz = dz * inv;
  const rx = lx - ox;
  const ry = ly - oy;
  const rz = lz - oz;
  const t = rx * ux + ry * uy + rz * uz;
  out.along = t;
  if (!Number.isFinite(t) || t < WHIZ_MIN_ALONG || t > WHIZ_MAX_ALONG) return out;
  const cx = ox + ux * t - lx;
  const cy = oy + uy * t - ly;
  const cz = oz + uz * t - lz;
  const miss = Math.hypot(cx, cy, cz);
  out.missDistance = miss;
  if (!Number.isFinite(miss) || miss > radius) return out;
  out.hit = true;
  // Pan toward the side of the closest-approach offset relative to the listener's
  // facing. When the pass is nearly parallel to the right axis (the offset sits
  // directly in front of or behind the listener), pan with the round's travel
  // direction along the right axis instead so left-to-right flybys still move.
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const offsetRight = cx * cosY - cz * sinY;
  const travelRight = ux * cosY - uz * sinY;
  const sideNorm = offsetRight / Math.max(0.35, miss);
  const side = Math.abs(sideNorm) >= 0.35 ? sideNorm : travelRight;
  out.pan = Math.max(-1, Math.min(1, side * 0.9));
  return out;
}

/** Weapons whose near-miss cue is a plasma/energy sizzle rather than a bullet crack. */
export function isEnergyWeapon(weapon: string): boolean {
  return weapon === 'pulse' || weapon === 'turret';
}
