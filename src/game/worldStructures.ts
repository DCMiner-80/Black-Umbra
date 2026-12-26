import type { MapCollider, MapRampDef, Quality } from '../../shared/types';

/**
 * Pure geometry/layout helpers for multi-level map structures (ramps, tunnel
 * lights). Kept free of THREE so they can be unit tested in Node.
 */

export interface RampPlacement {
  x: number;
  y: number;
  z: number;
  /** Rotation around +Y that maps local +Z onto the ramp's ascent direction. */
  yaw: number;
  slopeAngle: number;
  slopeLength: number;
}

export interface RampWedge {
  /** Local-space vertex positions (across X, up Y, along Z) relative to ramp center at baseY. */
  positions: number[];
  uvs: number[];
  indices: number[];
}

const DIR_YAW: Record<MapRampDef['dir'], number> = {
  '+z': 0,
  '+x': Math.PI / 2,
  '-z': Math.PI,
  '-x': -Math.PI / 2,
};

/** World placement + rotation for a ramp. The mesh sits at its footprint center at baseY. */
export function rampPlacement(r: MapRampDef): RampPlacement {
  const rise = Math.max(0.01, r.rise);
  const length = Math.max(0.5, r.length);
  return {
    x: r.x,
    y: r.baseY ?? 0,
    z: r.z,
    yaw: DIR_YAW[r.dir] ?? 0,
    slopeAngle: Math.atan2(rise, length),
    slopeLength: Math.hypot(length, rise),
  };
}

/**
 * Solid wedge mesh for a ramp in canonical local space: low edge at -Z (height 0),
 * high edge at +Z (height `rise`), width across X. The sloped top face exactly
 * matches the physics preview `baseY + rise * (along / length)`.
 */
export function buildRampWedge(r: MapRampDef): RampWedge {
  const halfW = Math.max(0.1, r.width) / 2;
  const halfL = Math.max(0.5, r.length) / 2;
  const rise = Math.max(0.01, r.rise);
  const slope = Math.hypot(halfL * 2, rise);
  const tile = 2.4;

  // Vertices: low edge top (0,1), high edge top (2,3), high edge bottom (4,5).
  const positions = [
    -halfW, 0, -halfL, // 0 low A
    halfW, 0, -halfL, // 1 low B
    -halfW, rise, halfL, // 2 high A top
    halfW, rise, halfL, // 3 high B top
    -halfW, 0, halfL, // 4 high A bottom
    halfW, 0, halfL, // 5 high B bottom
  ];
  const spanU = (halfW * 2) / tile;
  const spanV = slope / tile;
  const uvs = [
    0, 0,
    spanU, 0,
    0, spanV,
    spanU, spanV,
    0, spanV,
    spanU, spanV,
  ];
  const indices = [
    // Sloped top face.
    0, 2, 3, 0, 3, 1,
    // Side A (-X).
    0, 4, 2,
    // Side B (+X).
    1, 3, 5,
    // Vertical high-end face (+Z).
    4, 5, 3, 4, 3, 2,
    // Underside.
    0, 1, 5, 0, 5, 4,
  ];
  return { positions, uvs, indices };
}

export interface TunnelLightAnchor {
  /** Center of the light bar mesh. */
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
}

/**
 * Emissive light-bar layouts under elevated tunnel ceilings (style 'tunnel',
 * bottom >= 2.5 m). One bar per ~4.4 m of usable ceiling length. Side walls and
 * grounded tunnel masses produce no anchors.
 */
export function tunnelLightAnchors(colliders: MapCollider[], quality: Quality): TunnelLightAnchor[] {
  const out: TunnelLightAnchor[] = [];
  const segLen = quality === 'low' ? 1.8 : 2.4;
  const gap = quality === 'low' ? 4.0 : 2.0;
  for (const c of colliders) {
    if (c.style !== 'tunnel') continue;
    const bottom = c.pos[1] - c.size[1] / 2;
    if (bottom < 2.5) continue;
    const w = c.size[0];
    const d = c.size[2];
    const alongX = w >= d;
    const longLen = alongX ? w : d;
    const usable = longLen - 1.6;
    if (usable < 1.0) continue;
    const count = Math.max(1, Math.floor((usable + gap) / (segLen + gap)));
    const span = usable - segLen;
    const step = count > 1 ? span / (count - 1) : 0;
    for (let i = 0; i < count; i++) {
      const off = count > 1 ? -span / 2 + i * step : 0;
      out.push({
        x: c.pos[0] + (alongX ? off : 0),
        y: bottom - 0.14,
        z: c.pos[2] + (alongX ? 0 : off),
        sx: alongX ? segLen : 0.16,
        sy: 0.06,
        sz: alongX ? 0.16 : segLen,
      });
    }
  }
  return out;
}

