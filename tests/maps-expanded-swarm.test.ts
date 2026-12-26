import { describe, expect, it } from 'vitest';
import { BUILTIN_MAPS } from '../shared/maps';
import {
  circleFreeAtHeight,
  resolveCircleVsCollidersAtHeight,
} from '../shared/collision';
import {
  createMoveState,
  rampHeightAt,
  stepMovement,
  supportHeightAt,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
} from '../shared/movement';
import { TUNING_CONFIG } from '../shared/tuning';
import type { MapCollider, MapDef, MapRampDef } from '../shared/types';
import { VEHICLE_COLLISION_HEIGHT, VEHICLE_RADIUS } from '../shared/weapons';

const DT30 = 1 / 30;
const VEHICLE_HEIGHT = VEHICLE_COLLISION_HEIGHT;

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

function ctxFor(map: MapDef): MoveContext {
  return {
    colliders: map.colliders,
    halfSize: map.halfSize,
    speedMultiplier: 1,
    ramps: map.ramps ?? [],
  };
}

function dirVec(dir: MapRampDef['dir']): { x: number; z: number } {
  if (dir === '+x') return { x: 1, z: 0 };
  if (dir === '-x') return { x: -1, z: 0 };
  if (dir === '+z') return { x: 0, z: 1 };
  return { x: 0, z: -1 };
}

/** Yaw that makes forward input move along `dir` (yaw=0 faces -Z). */
function yawForDir(dir: MapRampDef['dir']): number {
  if (dir === '+x') return -Math.PI / 2;
  if (dir === '-x') return Math.PI / 2;
  if (dir === '+z') return Math.PI;
  return 0;
}

function topOf(c: MapCollider): number {
  return c.pos[1] + c.size[1] / 2;
}

function bottomOf(c: MapCollider): number {
  return c.pos[1] - c.size[1] / 2;
}

function footprintHas(c: MapCollider, x: number, z: number, tol = 0.05): boolean {
  return Math.abs(x - c.pos[0]) <= c.size[0] / 2 + tol && Math.abs(z - c.pos[2]) <= c.size[2] / 2 + tol;
}

function findDeckForRamp(map: MapDef, r: MapRampDef): MapCollider {
  const d = dirVec(r.dir);
  const along = r.length / 2 + 0.25;
  const px = r.x + d.x * along;
  const pz = r.z + d.z * along;
  const top = (r.baseY ?? 0) + r.rise;
  const deck = map.colliders.find(
    (c) =>
      (c.style === 'platform' || c.style === 'tunnel' || c.style === 'crate' || c.style === 'cover') &&
      Math.abs(topOf(c) - top) <= 0.08 &&
      footprintHas(c, px, pz),
  );
  expect(deck, `${map.id} ramp ${r.id} must meet a deck at top ${top}`).toBeTruthy();
  return deck!;
}

interface Corridor {
  roof: MapCollider;
  axis: 'x' | 'z';
  alongCenter: number;
  alongMin: number;
  alongMax: number;
  crossCenter: number;
  corridorMin: number;
  corridorMax: number;
  walls: MapCollider[];
}

function pointOn(axis: 'x' | 'z', along: number, cross: number): { x: number; z: number } {
  return axis === 'x' ? { x: along, z: cross } : { x: cross, z: along };
}

/** Derive the driveable corridor under an overhead tunnel-roof collider from map geometry. */
function corridorFor(map: MapDef, roof: MapCollider): Corridor {
  const axis: 'x' | 'z' = roof.size[0] >= roof.size[2] ? 'x' : 'z';
  const alongCenter = axis === 'x' ? roof.pos[0] : roof.pos[2];
  const crossCenterRoof = axis === 'x' ? roof.pos[2] : roof.pos[0];
  const halfAlong = (axis === 'x' ? roof.size[0] : roof.size[2]) / 2;
  const halfCross = (axis === 'x' ? roof.size[2] : roof.size[0]) / 2;
  // Solid walls under the roof: ground-based colliders overlapping the roof footprint.
  const walls = map.colliders.filter((c) => {
    if (c.id === roof.id) return false;
    if (bottomOf(c) > 0.2) return false;
    if (topOf(c) <= bottomOf(roof) + 0.1) return false;
    // Overlap of footprints on both axes.
    const overlapX = Math.abs(c.pos[0] - roof.pos[0]) <= c.size[0] / 2 + roof.size[0] / 2 + 0.05;
    const overlapZ = Math.abs(c.pos[2] - roof.pos[2]) <= c.size[2] / 2 + roof.size[2] / 2 + 0.05;
    const cross = axis === 'x' ? c.pos[2] : c.pos[0];
    return overlapX && overlapZ && Math.abs(cross - crossCenterRoof) <= halfCross + 0.05;
  });
  expect(walls.length, `${map.id} roof ${roof.id} walls`).toBeGreaterThanOrEqual(2);
  const intervals = walls.map((c) => {
    const cross = axis === 'x' ? c.pos[2] : c.pos[0];
    const size = axis === 'x' ? c.size[2] : c.size[0];
    return { c, min: cross - size / 2, max: cross + size / 2 };
  });
  const lowWalls = intervals.filter((w) => w.max <= crossCenterRoof + 0.01).sort((a, b) => b.max - a.max);
  const highWalls = intervals.filter((w) => w.min >= crossCenterRoof - 0.01).sort((a, b) => a.min - b.min);
  expect(lowWalls.length, `${map.id} roof ${roof.id} low wall`).toBeGreaterThan(0);
  expect(highWalls.length, `${map.id} roof ${roof.id} high wall`).toBeGreaterThan(0);
  const corridorMin = lowWalls[0].max;
  const corridorMax = highWalls[0].min;
  return {
    roof,
    axis,
    alongCenter,
    alongMin: alongCenter - halfAlong,
    alongMax: alongCenter + halfAlong,
    crossCenter: (corridorMin + corridorMax) / 2,
    corridorMin,
    corridorMax,
    walls,
  };
}

describe('expanded maps — multi-level traversal and tunnel physics', () => {
  for (const map of BUILTIN_MAPS) {
    it(`${map.name} exposes ramp-connected upper decks and open tunnels`, () => {
      const ramps = map.ramps ?? [];
      expect(ramps.length).toBeGreaterThanOrEqual(2);
      for (const r of ramps) findDeckForRamp(map, r);

      // Tunnel roofs: overhead, player- and vehicle-height clear below, with two walls and a wide corridor.
      const roofs = map.colliders.filter((c) => c.style === 'tunnel' && bottomOf(c) >= 2.8 && topOf(c) >= 3.2);
      expect(roofs.length).toBeGreaterThanOrEqual(2);
      const playerHeight = TUNING_CONFIG.movement.playerHeight;
      for (const roof of roofs) {
        expect(bottomOf(roof)).toBeGreaterThanOrEqual(playerHeight + 0.8);
        expect(bottomOf(roof)).toBeGreaterThanOrEqual(VEHICLE_HEIGHT + 0.4);
        const cor = corridorFor(map, roof);
        expect(cor.corridorMax - cor.corridorMin, `${map.id} ${roof.id} corridor width`).toBeGreaterThanOrEqual(5.5);
      }
    });

    it(`${map.name}: ramps walk smoothly up to decks and back down at 30 Hz`, () => {
      const ctx = ctxFor(map);
      const ramps = map.ramps ?? [];
      const cfg = TUNING_CONFIG.movement;
      for (const r of ramps) {
        const deck = findDeckForRamp(map, r);
        const top = topOf(deck);
        const baseY = r.baseY ?? 0;
        const d = dirVec(r.dir);
        const yaw = yawForDir(r.dir);
        const lowEdge = { x: r.x - d.x * (r.length / 2), z: r.z - d.z * (r.length / 2) };
        const highEdge = { x: r.x + d.x * (r.length / 2), z: r.z + d.z * (r.length / 2) };

        // Ramp height math agrees at low edge, middle and high edge.
        expect(rampHeightAt(lowEdge.x, lowEdge.z, [r])).toBeCloseTo(baseY, 3);
        expect(rampHeightAt(r.x, r.z, [r])).toBeCloseTo(baseY + r.rise / 2, 3);
        expect(rampHeightAt(highEdge.x, highEdge.z, [r])).toBeCloseTo(baseY + r.rise, 3);
        expect(supportHeightAt(highEdge.x + d.x * 0.3, highEdge.z + d.z * 0.3, cfg.playerRadius, map.colliders, top + 0.05, ramps)).toBeCloseTo(top, 2);

        // --- Walk up from just outside the low edge and stop 1.2 m onto the deck. ---
        const startDist = 0.9;
        const s = createMoveState(lowEdge.x - d.x * startDist, baseY, lowEdge.z - d.z * startDist, true, 0);
        const ev = events();
        let mantled = false;
        let wentAirborne = false;
        let reachedDeck = false;
        let maxStepY = 0;
        let prevY = s.y;
        const maxSteps = 300;
        for (let i = 0; i < maxSteps; i++) {
          stepMovement(s, command({ forward: 1, yaw }), ctx, DT30, ev);
          if (ev.mantleStarted) mantled = true;
          if (!s.onGround && !s.mantling) wentAirborne = true;
          maxStepY = Math.max(maxStepY, Math.abs(s.y - prevY));
          prevY = s.y;
          const past = (s.x - highEdge.x) * d.x + (s.z - highEdge.z) * d.z;
          if (past >= 1.2) {
            reachedDeck = true;
            break;
          }
        }
        expect(reachedDeck, `${map.id} ramp ${r.id} reached deck`).toBe(true);
        expect(s.onGround, `${map.id} ramp ${r.id} grounded on deck`).toBe(true);
        expect(s.mantling, `${map.id} ramp ${r.id} did not mantle`).toBe(false);
        expect(mantled, `${map.id} ramp ${r.id} skipped clamber while on ramp`).toBe(false);
        expect(wentAirborne, `${map.id} ramp ${r.id} never went airborne while climbing`).toBe(false);
        expect(s.y, `${map.id} ramp ${r.id} deck height`).toBeCloseTo(top, 1);
        expect(maxStepY, `${map.id} ramp ${r.id} smooth vertical step`).toBeLessThan(0.5);

        // --- Walk back down from the deck edge to the ground. ---
        const downOffset = 0.6;
        const down = createMoveState(
          highEdge.x + d.x * downOffset,
          top,
          highEdge.z + d.z * downOffset,
          true,
          0,
        );
        expect(supportHeightAt(down.x, down.z, cfg.playerRadius, map.colliders, top + 0.05, ramps)).toBeCloseTo(top, 2);
        const evDown = events();
        let downAirborne = false;
        let reachedGround = false;
        for (let i = 0; i < maxSteps; i++) {
          stepMovement(down, command({ forward: -1, yaw }), ctx, DT30, evDown);
          if (!down.onGround && !down.mantling) downAirborne = true;
          const past = (down.x - highEdge.x) * d.x + (down.z - highEdge.z) * d.z;
          if (past <= -(r.length + 0.8)) {
            reachedGround = true;
            break;
          }
        }
        expect(reachedGround, `${map.id} ramp ${r.id} descended to ground`).toBe(true);
        expect(downAirborne, `${map.id} ramp ${r.id} stayed grounded while descending`).toBe(false);
        expect(down.onGround).toBe(true);
        expect(Math.abs(down.y - baseY), `${map.id} ramp ${r.id} lower surface height`).toBeLessThan(0.03);
      }
    });

    it(`${map.name}: players and vehicles pass through every tunnel corridor`, () => {
      const ctx = ctxFor(map);
      const roofs = map.colliders.filter((c) => c.style === 'tunnel' && bottomOf(c) >= 2.8 && topOf(c) >= 3.2);
      const cfg = TUNING_CONFIG.movement;
      const approach = 5;
      for (const roof of roofs) {
        const cor = corridorFor(map, roof);
        const label = `${map.id} ${roof.id}`;

        // --- Vehicle-sized body clears the full corridor centerline at ground level. ---
        let vehicleHits = 0;
        let insideHits = 0;
        for (let along = cor.alongMin - approach; along <= cor.alongMax + approach; along += 0.35) {
          const p = pointOn(cor.axis, along, cor.crossCenter);
          const res = resolveCircleVsCollidersAtHeight(p.x, p.z, VEHICLE_RADIUS, 0, VEHICLE_HEIGHT, map.colliders);
          if (res.hit) {
            vehicleHits++;
            if (along >= cor.alongMin && along <= cor.alongMax) insideHits++;
          }
          expect(res.x, `${label} vehicle x unchanged at ${along.toFixed(1)}`).toBeCloseTo(p.x, 6);
          expect(res.z, `${label} vehicle z unchanged at ${along.toFixed(1)}`).toBeCloseTo(p.z, 6);
        }
        expect(vehicleHits, `${label} vehicle collision on tunnel centerline`).toBe(0);
        expect(insideHits).toBe(0);
        // Spot-check height-aware free space helper along the same lane.
        const mid = pointOn(cor.axis, cor.alongCenter, cor.crossCenter);
        expect(circleFreeAtHeight(mid.x, mid.z, VEHICLE_RADIUS, 0, VEHICLE_HEIGHT, map.halfSize, map.colliders)).toBe(true);
        // The interior is wider than the vehicle plus clearance on both sides.
        expect(cor.crossCenter - cor.corridorMin).toBeGreaterThan(VEHICLE_RADIUS * 2);

        // --- Tunnel walls block the vehicle. ---
        for (const w of cor.walls) {
          const cross = cor.axis === 'x' ? w.pos[2] : w.pos[0];
          const p = pointOn(cor.axis, cor.alongCenter, cross);
          const res = resolveCircleVsCollidersAtHeight(p.x, p.z, VEHICLE_RADIUS, 0, VEHICLE_HEIGHT, map.colliders);
          expect(res.hit, `${label} wall ${w.id} blocks vehicle`).toBe(true);
        }

        // --- Player walking the centerline passes under the ceiling at ground height. ---
        const start = pointOn(cor.axis, cor.alongMin - approach, cor.crossCenter);
        const s = createMoveState(start.x, 0, start.z, true, 0);
        const yaw = cor.axis === 'x' ? -Math.PI / 2 : Math.PI;
        const ev = events();
        let maxY = 0;
        let airborne = false;
        let passed = false;
        const endAlong = cor.alongMax + approach;
        for (let i = 0; i < 700; i++) {
          stepMovement(s, command({ forward: 1, yaw }), ctx, DT30, ev);
          const along = cor.axis === 'x' ? s.x : s.z;
          maxY = Math.max(maxY, s.y);
          if (!s.onGround && !s.mantling) airborne = true;
          if (along >= endAlong) {
            passed = true;
            break;
          }
        }
        expect(passed, `${label} player walked through tunnel`).toBe(true);
        expect(maxY, `${label} player stayed at floor level under ceiling`).toBeLessThan(0.05);
        expect(airborne, `${label} player stayed grounded in tunnel`).toBe(false);
        expect(s.mantling).toBe(false);
        expect(s.y).toBeLessThan(0.03);
        expect(cfg.playerHeight).toBeLessThan(bottomOf(roof));
      }
    });
  }
});
