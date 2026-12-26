// Height-aware combat collision helpers.
// Map colliders are true 3D boxes: low crates and cover are walkable platforms,
// so bullets, rockets, melee line-of-sight and lunges must respect collider height.
// All helpers are pure and deterministic so the server can use them directly.

import type { MapCollider } from './types';

const EPS = 1e-9;

/**
 * Nearest intersection of a ray with the 3D map colliders (expanded by `radius`).
 * `dx,dy,dz` must be a unit-length direction. Returns `maxDist` when nothing is hit.
 */
export function raycastColliders3D(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDist: number,
  colliders: MapCollider[],
  radius = 0,
): number {
  let best = maxDist;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const minX = c.pos[0] - c.size[0] / 2 - radius;
    const maxX = c.pos[0] + c.size[0] / 2 + radius;
    const minY = c.pos[1] - c.size[1] / 2 - radius;
    const maxY = c.pos[1] + c.size[1] / 2 + radius;
    const minZ = c.pos[2] - c.size[2] / 2 - radius;
    const maxZ = c.pos[2] + c.size[2] / 2 + radius;
    let tmin = 0;
    let tmax = best;

    if (Math.abs(dx) < EPS) {
      if (ox < minX || ox > maxX) continue;
    } else {
      let t1 = (minX - ox) / dx;
      let t2 = (maxX - ox) / dx;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (Math.abs(dy) < EPS) {
      if (oy < minY || oy > maxY) continue;
    } else {
      let t1 = (minY - oy) / dy;
      let t2 = (maxY - oy) / dy;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < EPS) {
      if (oz < minZ || oz > maxZ) continue;
    } else {
      let t1 = (minZ - oz) / dz;
      let t2 = (maxZ - oz) / dz;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (tmin >= 0 && tmin < best) best = tmin;
  }
  return best;
}

/** True when a 3D segment between two points passes through any map collider. */
export function segmentBlocked3D(
  x1: number,
  y1: number,
  z1: number,
  x2: number,
  y2: number,
  z2: number,
  colliders: MapCollider[],
  radius = 0,
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dz = z2 - z1;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return false;
  const inv = 1 / dist;
  const hit = raycastColliders3D(x1, y1, z1, dx * inv, dy * inv, dz * inv, dist, colliders, radius);
  return hit < dist - 1e-4;
}

export interface CircleHitXZ {
  x: number;
  z: number;
  hit: boolean;
}

/**
 * Push a player circle out of colliders that are solid at the given feet height.
 * Colliders with a top at or below `feetY + tolerance` are walkable platforms and
 * are skipped, matching shared/movement.ts. Used by melee and blade lunges.
 */
export function resolveCircleAtHeight(
  x: number,
  z: number,
  radius: number,
  feetY: number,
  colliders: MapCollider[],
  bodyHeight = 1.8,
  tolerance = 0.08,
): CircleHitXZ {
  let px = x;
  let pz = z;
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const top = c.pos[1] + c.size[1] / 2;
      const bottom = c.pos[1] - c.size[1] / 2;
      if (top <= feetY + tolerance) continue;
      if (bottom >= feetY + bodyHeight) continue;
      const minX = c.pos[0] - c.size[0] / 2;
      const maxX = c.pos[0] + c.size[0] / 2;
      const minZ = c.pos[2] - c.size[2] / 2;
      const maxZ = c.pos[2] + c.size[2] / 2;
      const nearestX = px < minX ? minX : px > maxX ? maxX : px;
      const nearestZ = pz < minZ ? minZ : pz > maxZ ? maxZ : pz;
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
