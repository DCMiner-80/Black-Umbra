import { describe, expect, it } from 'vitest';
import {
  buildRampWedge,
  rampPlacement,
  tunnelLightAnchors,
} from '../src/game/worldStructures';
import type { MapCollider, MapRampDef } from '../shared/types';

const ramp = (dir: MapRampDef['dir'], extra: Partial<MapRampDef> = {}): MapRampDef => ({
  id: 'ramp',
  x: 10,
  z: -4,
  width: 4,
  length: 8,
  rise: 3.2,
  dir,
  baseY: 0.4,
  ...extra,
});

describe('world ramp structures', () => {
  it('places and rotates ramps so local +Z follows the ascent direction', () => {
    expect(rampPlacement(ramp('+z'))).toMatchObject({ x: 10, y: 0.4, z: -4, yaw: 0 });
    expect(rampPlacement(ramp('+x')).yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(rampPlacement(ramp('-z')).yaw).toBeCloseTo(Math.PI, 6);
    expect(rampPlacement(ramp('-x')).yaw).toBeCloseTo(-Math.PI / 2, 6);
    const p = rampPlacement(ramp('+z'));
    expect(p.slopeLength).toBeCloseTo(Math.hypot(8, 3.2), 6);
    expect(p.slopeAngle).toBeCloseTo(Math.atan2(3.2, 8), 6);
  });

  it('builds a closed wedge whose top surface rises from 0 to rise', () => {
    for (const dir of ['+x', '-x', '+z', '-z'] as const) {
      const w = buildRampWedge(ramp(dir));
      expect(w.positions.every(Number.isFinite)).toBe(true);
      expect(w.uvs.every(Number.isFinite)).toBe(true);
      expect(w.positions.length).toBe(18);
      expect(w.indices.length).toBe(24);
      for (const i of w.indices) {
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThan(6);
      }
      const tris = w.indices.length / 3;
      expect(tris).toBe(8);
      // Low edge sits on the base plane, high edge at exactly `rise`.
      expect(w.positions[1]).toBe(0);
      expect(w.positions[7]).toBeCloseTo(3.2, 6);
      expect(w.positions[10]).toBeCloseTo(3.2, 6);
      expect(w.positions[13]).toBe(0);
      expect(w.positions[16]).toBe(0);
      // Triangle areas are non-zero (including the top slope).
      let topArea = 0;
      const t = w.indices.slice(0, 6);
      const [a, b, c] = [t[0], t[1], t[2]].map((i) => [w.positions[i * 3], w.positions[i * 3 + 1], w.positions[i * 3 + 2]]);
      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cx = ab[1] * ac[2] - ab[2] * ac[1];
      const cy = ab[2] * ac[0] - ab[0] * ac[2];
      const cz = ab[0] * ac[1] - ab[1] * ac[0];
      topArea = 0.5 * Math.hypot(cx, cy, cz);
      expect(topArea).toBeGreaterThan(1);
      // Top normal must point upward (not into the ground).
      expect(cy).toBeGreaterThan(0);
    }
  });

  it('handles degenerate/hostile ramp dimensions without NaN', () => {
    const w = buildRampWedge(ramp('+z', { width: -3, length: 0, rise: 0 }));
    expect(w.positions.every(Number.isFinite)).toBe(true);
    expect(w.positions.length).toBe(18);
  });
});

describe('tunnel light anchors', () => {
  const collider = (id: string, x: number, y: number, z: number, w: number, h: number, d: number, style: MapCollider['style']): MapCollider => ({
    id,
    pos: [x, y, z],
    size: [w, h, d],
    style,
  });

  it('places rows of bars under elevated tunnel ceilings only', () => {
    const ceilingX = collider('ceil-x', 0, 4.0, 0, 24, 1.2, 6, 'tunnel'); // bottom 3.4, long X
    const ceilingZ = collider('ceil-z', 30, 3.8, 0, 5, 1.2, 18, 'tunnel'); // bottom 3.2, long Z
    const lowTunnel = collider('low', 0, 1.2, 20, 10, 2.4, 4, 'tunnel'); // grounded mass
    const wall = collider('wall', 0, 4, 30, 20, 1, 4, 'wall'); // wrong style
    const tiny = collider('tiny', 0, 4, 40, 2, 1, 2, 'tunnel'); // too small
    const anchors = tunnelLightAnchors([ceilingX, ceilingZ, lowTunnel, wall, tiny], 'high');
    const xs = anchors.filter((a) => a.sx > a.sz);
    const zs = anchors.filter((a) => a.sz > a.sx);
    expect(xs.length).toBeGreaterThanOrEqual(4);
    expect(zs.length).toBeGreaterThanOrEqual(3);
    for (const a of xs) {
      expect(a.x).toBeGreaterThan(-12 + 0.8);
      expect(a.x).toBeLessThan(12 - 0.8);
      expect(a.z).toBe(0);
      expect(a.y).toBeCloseTo(3.26, 5);
      expect(a.sx).toBeGreaterThan(1);
    }
    for (const a of zs) {
      expect(a.x).toBe(30);
      expect(a.z).toBeGreaterThan(-9);
      expect(a.z).toBeLessThan(9);
      expect(a.sz).toBeGreaterThan(1);
    }
  });

  it('uses fewer/shorter bars on low quality', () => {
    const c = [collider('ceil', 0, 4.0, 0, 24, 1.2, 6, 'tunnel')];
    const high = tunnelLightAnchors(c, 'high');
    const low = tunnelLightAnchors(c, 'low');
    expect(low.length).toBeLessThan(high.length);
    expect(low[0].sx).toBeLessThan(high[0].sx);
  });
});

