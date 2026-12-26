import type { MapCollider } from './types';

export interface CircleHit {
  x: number;
  z: number;
  hit: boolean;
}

/**
 * Push a circle out of every static box. Boxes are axis aligned in XZ.
 * All gameplay obstacles are tall enough that players cannot stand on them.
 */
export function resolveCircleVsColliders(
  x: number,
  z: number,
  radius: number,
  colliders: MapCollider[],
): CircleHit {
  let px = x;
  let pz = z;
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      const minX = c.pos[0] - c.size[0] / 2;
      const maxX = c.pos[0] + c.size[0] / 2;
      const minZ = c.pos[2] - c.size[2] / 2;
      const maxZ = c.pos[2] + c.size[2] / 2;
      const nearestX = Math.max(minX, Math.min(px, maxX));
      const nearestZ = Math.max(minZ, Math.min(pz, maxZ));
      let dx = px - nearestX;
      let dz = pz - nearestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq >= radius * radius) continue;
      hit = true;
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        px += (dx / dist) * push;
        pz += (dz / dist) * push;
      } else {
        // Center is inside the box: exit through the nearest face.
        const dl = px - minX;
        const dr = maxX - px;
        const dt = pz - minZ;
        const db = maxZ - pz;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) px = minX - radius;
        else if (m === dr) px = maxX + radius;
        else if (m === dt) pz = minZ - radius;
        else pz = maxZ + radius;
      }
    }
  }
  return { x: px, z: pz, hit };
}

const FEET_TOLERANCE = 0.08;
const OVERHEAD_TOLERANCE = 0.02;

/** True when a box can block a body occupying [feetY, feetY + height]. */
function blocksAtHeight(c: MapCollider, feetY: number, height: number): boolean {
  const top = c.pos[1] + c.size[1] / 2;
  const bottom = c.pos[1] - c.size[1] / 2;
  // Walkable top below/at the feet (platform the body stands on): ignore.
  if (top <= feetY + FEET_TOLERANCE) return false;
  // Completely overhead (deck, tunnel ceiling): ignore.
  if (bottom >= feetY + height - OVERHEAD_TOLERANCE) return false;
  return true;
}

/**
 * Height-aware circle push-out. Skips colliders the body stands on top of or fits
 * completely underneath, so vehicles and players can pass under tunnel ceilings and
 * raised decks while still colliding with walls and low cover.
 */
export function resolveCircleVsCollidersAtHeight(
  x: number,
  z: number,
  radius: number,
  feetY: number,
  height: number,
  colliders: MapCollider[],
  out?: CircleHit,
): CircleHit {
  let px = x;
  let pz = z;
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    for (const c of colliders) {
      if (!blocksAtHeight(c, feetY, height)) continue;
      const minX = c.pos[0] - c.size[0] / 2;
      const maxX = c.pos[0] + c.size[0] / 2;
      const minZ = c.pos[2] - c.size[2] / 2;
      const maxZ = c.pos[2] + c.size[2] / 2;
      const nearestX = Math.max(minX, Math.min(px, maxX));
      const nearestZ = Math.max(minZ, Math.min(pz, maxZ));
      const dx = px - nearestX;
      const dz = pz - nearestZ;
      const distSq = dx * dx + dz * dz;
      if (distSq >= radius * radius) continue;
      hit = true;
      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = radius - dist;
        px += (dx / dist) * push;
        pz += (dz / dist) * push;
      } else {
        // Center is inside the box: exit through the nearest face.
        const dl = px - minX;
        const dr = maxX - px;
        const dt = pz - minZ;
        const db = maxZ - pz;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) px = minX - radius;
        else if (m === dr) px = maxX + radius;
        else if (m === dt) pz = minZ - radius;
        else pz = maxZ + radius;
      }
    }
  }
  if (out) {
    out.x = px;
    out.z = pz;
    out.hit = hit;
    return out;
  }
  return { x: px, z: pz, hit };
}

/** Height-aware free-space test inside the arena bounds. */
export function circleFreeAtHeight(
  x: number,
  z: number,
  radius: number,
  feetY: number,
  height: number,
  halfSize: number,
  colliders: MapCollider[],
): boolean {
  if (Math.abs(x) > halfSize - radius || Math.abs(z) > halfSize - radius) return false;
  for (const c of colliders) {
    if (!blocksAtHeight(c, feetY, height)) continue;
    if (circleHitsCollider(x, z, radius, c)) return false;
  }
  return true;
}

export function circleHitsCollider(x: number, z: number, radius: number, c: MapCollider): boolean {
  const minX = c.pos[0] - c.size[0] / 2;
  const maxX = c.pos[0] + c.size[0] / 2;
  const minZ = c.pos[2] - c.size[2] / 2;
  const maxZ = c.pos[2] + c.size[2] / 2;
  const nx = Math.max(minX, Math.min(x, maxX));
  const nz = Math.max(minZ, Math.min(z, maxZ));
  const dx = x - nx;
  const dz = z - nz;
  return dx * dx + dz * dz < radius * radius;
}

export function circleFree(x: number, z: number, radius: number, halfSize: number, colliders: MapCollider[]): boolean {
  if (Math.abs(x) > halfSize - radius || Math.abs(z) > halfSize - radius) return false;
  for (const c of colliders) {
    if (circleHitsCollider(x, z, radius, c)) return false;
  }
  return true;
}

/** Ray against 2D AABB. Returns distance to the closest hit, or maxDist. */
export function raycastColliders(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  maxDist: number,
  colliders: MapCollider[],
  ignoreId?: string,
): number {
  let best = maxDist;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return 0;
  const rdx = dx / len;
  const rdz = dz / len;
  for (const c of colliders) {
    if (c.id === ignoreId) continue;
    const minX = c.pos[0] - c.size[0] / 2;
    const maxX = c.pos[0] + c.size[0] / 2;
    const minZ = c.pos[2] - c.size[2] / 2;
    const maxZ = c.pos[2] + c.size[2] / 2;
    let tmin = 0;
    let tmax = best;
    if (Math.abs(rdx) < 1e-8) {
      if (ox < minX || ox > maxX) continue;
    } else {
      let t1 = (minX - ox) / rdx;
      let t2 = (maxX - ox) / rdx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (Math.abs(rdz) < 1e-8) {
      if (oz < minZ || oz > maxZ) continue;
    } else {
      let t1 = (minZ - oz) / rdz;
      let t2 = (maxZ - oz) / rdz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < best) best = tmin;
  }
  return best;
}

/** 2D line of sight test: true when a wall blocks the segment. */
export function segmentBlocked(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  colliders: MapCollider[],
): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-6) return false;
  return raycastColliders(x1, z1, dx, dz, dist, colliders) < dist - 1e-4;
}

/**
 * Height-aware ground-segment test. Only colliders that intersect the body
 * slab [feetY, feetY + height] block, and each footprint is inflated by
 * `radius` so a path keeps body clearance from corners. Overhead decks and
 * tunnel ceilings are ignored.
 */
export function segmentBlockedAtHeight(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  feetY: number,
  height: number,
  colliders: MapCollider[],
  radius = 0,
): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-6) return false;
  const rdx = dx / dist;
  const rdz = dz / dist;
  let best = dist;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (!blocksAtHeight(c, feetY, height)) continue;
    const minX = c.pos[0] - c.size[0] / 2 - radius;
    const maxX = c.pos[0] + c.size[0] / 2 + radius;
    const minZ = c.pos[2] - c.size[2] / 2 - radius;
    const maxZ = c.pos[2] + c.size[2] / 2 + radius;
    let tmin = 0;
    let tmax = best;
    if (Math.abs(rdx) < 1e-8) {
      if (x1 < minX || x1 > maxX) continue;
    } else {
      let t1 = (minX - x1) / rdx;
      let t2 = (maxX - x1) / rdx;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (Math.abs(rdz) < 1e-8) {
      if (z1 < minZ || z1 > maxZ) continue;
    } else {
      let t1 = (minZ - z1) / rdz;
      let t2 = (maxZ - z1) / rdz;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (tmin >= 0 && tmin < best) best = tmin;
  }
  return best < dist - 1e-4;
}

/** 3D ray against an axis-aligned box collider (used for hit tests on targets). */
export function rayBoxDistance(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): number | null {
  let tmin = 0;
  let tmax = Infinity;
  const axes: [number, number, number, number][] = [
    [ox, dx, minX, maxX],
    [oy, dy, minY, maxY],
    [oz, dz, minZ, maxZ],
  ];
  for (const [o, d, mn, mx] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < mn || o > mx) return null;
    } else {
      let t1 = (mn - o) / d;
      let t2 = (mx - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin >= 0 ? tmin : null;
}

/** Distance along ray to sphere, or null. */
export function raySphereDistance(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
): number | null {
  const mx = ox - cx;
  const my = oy - cy;
  const mz = oz - cz;
  const a = dx * dx + dy * dy + dz * dz;
  const b = 2 * (mx * dx + my * dy + mz * dz);
  const c = mx * mx + my * my + mz * mz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sq = Math.sqrt(disc);
  let t = (-b - sq) / (2 * a);
  if (t < 0) t = (-b + sq) / (2 * a);
  return t >= 0 ? t : null;
}

export function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function normalizeAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function dist2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function randomId(prefix = ''): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return prefix + c.randomUUID().slice(0, 8);
  return prefix + Math.random().toString(36).slice(2, 10);
}
