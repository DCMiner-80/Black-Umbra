import { beforeEach, describe, expect, it } from 'vitest';
import {
  EnvironmentSampler,
  OcclusionCache,
  computePan,
  createEnvironmentResult,
  createOcclusionResult,
  createSpatialVoicePlan,
  createWhizPlan,
  distanceGain,
  evaluateOcclusion,
  isEnergyWeapon,
  occlusionKey,
  planSpatialVoice,
  planWhiz,
  sampleEnvironment,
  segmentBlockers,
} from '../src/game/acoustics';
import { TUNING_CONFIG, resetTuning, setTuningValue } from '../shared/tuning';
import type { MapCollider } from '../shared/types';

function box(id: string, x: number, y: number, z: number, w: number, h: number, d: number): MapCollider {
  return { id, pos: [x, y, z], size: [w, h, d], style: 'wall' };
}

const WALL = box('wall', 0, 2, 0, 2, 4, 8);
const LOW_COVER = box('cover', 0, 1.2, 0, 2, 2.4, 8);
const TWO_WALLS = [box('w1', -1.5, 2, 0, 1, 4, 8), box('w2', 1.5, 2, 0, 1, 4, 8)];

describe('audio spatial occlusion', () => {
  beforeEach(() => {
    resetTuning();
  });

  it('reports a clear line when no collider blocks the segment', () => {
    expect(segmentBlockers(-5, 1.6, 0, 5, 1.5, 0, [])).toBe(0);
    expect(segmentBlockers(-5, 1.6, 0, 5, 1.5, 0, [WALL])).toBe(1);
    const out = evaluateOcclusion(-5, 1.6, 0, 5, 1.5, 0, [], createOcclusionResult());
    expect(out).toMatchObject({ blockers: 0, transmission: 1, volumeScale: 1, occluded: false });
    expect(out.cutoffHz).toBe(TUNING_CONFIG.audio.occlusion.openCutoffHz);
  });

  it('muffles and attenuates through a wall, and more through two walls', () => {
    const one = evaluateOcclusion(-5, 1.6, 0, 5, 1.5, 0, [WALL], createOcclusionResult());
    expect(one.blockers).toBe(1);
    expect(one.occluded).toBe(true);
    expect(one.transmission).toBeLessThan(0.5);
    expect(one.volumeScale).toBe(one.transmission);
    expect(one.cutoffHz).toBeLessThanOrEqual(TUNING_CONFIG.audio.occlusion.occludedCutoffHz);
    expect(one.cutoffHz).toBeGreaterThanOrEqual(TUNING_CONFIG.audio.occlusion.minCutoffHz);

    const two = evaluateOcclusion(-5, 1.6, 0, 5, 1.5, 0, TWO_WALLS, createOcclusionResult());
    expect(two.blockers).toBe(2);
    expect(two.transmission).toBeLessThan(one.transmission);
    expect(two.cutoffHz).toBeLessThan(one.cutoffHz);
  });

  it('lets elevated shots clear low cover but blocks ground-level shots', () => {
    expect(segmentBlockers(-5, 1.6, 0, 5, 1.6, 0, [LOW_COVER])).toBe(1);
    // Segment crosses the cover footprint at y ~ 3.85 to 3.5, above its 2.4 m top.
    const high = evaluateOcclusion(-5, 4, 0, 5, 3.6, 0, [LOW_COVER], createOcclusionResult());
    expect(high.blockers).toBe(0);
    expect(high.occluded).toBe(false);
    expect(high.transmission).toBe(1);
  });

  it('ignores colliders that do not cross the segment path', () => {
    const side = box('side', 0, 2, 12, 3, 4, 3);
    expect(segmentBlockers(-5, 1.6, 0, 5, 1.6, 0, [side])).toBe(0);
  });

  it('uses a stable cell key and no NaN values', () => {
    const a = occlusionKey(1.01, 1.62, 2.49, 5.02, 1.6, 3.0);
    const b = occlusionKey(1.2, 1.7, 2.55, 4.98, 1.55, 2.9);
    const c = occlusionKey(9.0, 1.62, 2.49, 5.02, 1.6, 3.0);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(Number.isFinite(a)).toBe(true);
  });
});

describe('OcclusionCache', () => {
  beforeEach(() => {
    resetTuning();
  });

  it('serves repeated queries inside the TTL without new raycasts', () => {
    const cache = new OcclusionCache(8);
    const out = createOcclusionResult();
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 0, out);
    expect(out.occluded).toBe(true);
    expect(cache.rayCount).toBe(1);
    expect(cache.cacheMisses).toBe(1);

    // Small drift inside the same 0.5 m quantized cells still hits the cache.
    cache.query(-5.1, 1.62, 0.05, 5.05, 1.58, -0.04, [WALL], 40, 60, out);
    expect(out.occluded).toBe(true);
    expect(out.blockers).toBe(1);
    expect(cache.rayCount).toBe(1);
    expect(cache.cacheHits).toBe(1);
  });

  it('re-raycasts after the TTL and respects the ray throttle interval', () => {
    setTuningValue('audio.occlusion.cacheTtlMs', 50);
    setTuningValue('audio.occlusion.rayIntervalMs', 200);
    const cache = new OcclusionCache(8);
    const out = createOcclusionResult();
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 0, out);
    expect(cache.rayCount).toBe(1);

    // Expired TTL (60 > 50) but throttle window (60 < 200) forbids a new ray.
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 60, out);
    expect(cache.rayCount).toBe(1);
    expect(cache.throttleHits).toBe(1);
    expect(out.occluded).toBe(true);

    // Past the throttle window: one new raycast, evicting nothing.
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 260, out);
    expect(cache.rayCount).toBe(2);
    expect(cache.evictions).toBe(0);
  });

  it('invalidates by emitter cell so distant shooters do not share results', () => {
    const cache = new OcclusionCache(8);
    const out = createOcclusionResult();
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 0, out);
    expect(out.occluded).toBe(true);
    // Open shot above the low cover from a different cell.
    cache.query(-5, 4.2, 20, 5, 4.0, 20, [LOW_COVER], 40, 10, out);
    expect(out.occluded).toBe(false);
    expect(cache.rayCount).toBe(2);
  });

  it('keeps a bounded table and evicts the least recently used entry', () => {
    const cache = new OcclusionCache(4);
    const out = createOcclusionResult();
    for (let i = 0; i < 6; i++) {
      cache.query(i * 3, 1.6, 30, 5, 1.6, 0, [WALL], 40, i * 20, out);
    }
    expect(cache.rayCount).toBe(6);
    expect(cache.evictions).toBe(2);
    expect(cache.capacity).toBe(4);
    // The first key was evicted; querying it again requires a fresh raycast.
    cache.query(0, 1.6, 30, 5, 1.6, 0, [WALL], 40, 200, out);
    expect(cache.rayCount).toBe(7);
  });

  it('reset clears counters and cached entries', () => {
    const cache = new OcclusionCache(4);
    const out = createOcclusionResult();
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 0, out);
    cache.reset();
    expect(cache.rayCount).toBe(0);
    expect(cache.cacheHits).toBe(0);
    expect(cache.cacheMisses).toBe(0);
    cache.query(-5, 1.6, 0, 5, 1.6, 0, [WALL], 40, 1, out);
    expect(cache.rayCount).toBe(1);
  });
});

describe('environmental reverb sampling', () => {
  beforeEach(() => {
    resetTuning();
  });

  const corridor: MapCollider[] = [
    box('w-left', -2.2, 3, 0, 0.4, 6, 6),
    box('w-right', 2.2, 3, 0, 0.4, 6, 6),
    box('w-front', 0, 3, 2.2, 5, 6, 0.4),
    box('w-back', 0, 3, -2.2, 5, 6, 0.4),
    box('ceiling', 0, 3.6, 0, 5, 0.4, 5),
  ];

  it('reads as open air with no nearby geometry', () => {
    const out = sampleEnvironment(0, 1.6, 0, [], 40, createEnvironmentResult());
    expect(out.enclosure).toBe(0);
    expect(out.wetOpen).toBe(TUNING_CONFIG.audio.reverb.openWet);
    expect(out.wetCorridor).toBe(0);
    expect(out.cutoffHz).toBe(TUNING_CONFIG.audio.reverb.openCutoffHz);
    expect(out.raysCast).toBeGreaterThanOrEqual(5);
    expect(out.raysCast).toBeLessThanOrEqual(TUNING_CONFIG.audio.reverb.maxRays);
  });

  it('reads as an enclosed corridor with tight walls and overhead cover', () => {
    const out = sampleEnvironment(0, 1.6, 0, corridor, 40, createEnvironmentResult());
    expect(out.enclosure).toBeGreaterThan(0.65);
    expect(out.wetCorridor).toBeGreaterThan(out.wetOpen);
    expect(out.cutoffHz).toBeLessThan((TUNING_CONFIG.audio.reverb.openCutoffHz + TUNING_CONFIG.audio.reverb.corridorCutoffHz) / 2);
    expect(out.upDistance).toBeLessThan(3);
    expect(out.hitRatio).toBeGreaterThan(0.75);
    expect(out.wetCorridor).toBeCloseTo(out.enclosure * TUNING_CONFIG.audio.reverb.corridorWet, 5);
  });

  it('stays continuous between open ground and cover', () => {
    const open = sampleEnvironment(0, 1.6, 0, [box('far', 12, 2, 0, 2, 4, 6)], 40, createEnvironmentResult());
    const mid = sampleEnvironment(0, 1.6, 0, [box('near', 3, 2, 0, 1, 4, 12), box('near2', -3, 2, 0, 1, 4, 12)], 40, createEnvironmentResult());
    const sealed = sampleEnvironment(0, 1.6, 0, corridor, 40, createEnvironmentResult());
    expect(open.enclosure).toBeLessThan(mid.enclosure);
    expect(mid.enclosure).toBeLessThan(sealed.enclosure);
    for (const v of [open.enclosure, mid.enclosure, sealed.enclosure]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('throttles EnvironmentSampler raycasts to reverb.rayIntervalMs', () => {
    const sampler = new EnvironmentSampler();
    const out = createEnvironmentResult();
    expect(sampler.update(0, 1.6, 0, corridor, 40, 0, out)).toBe(true);
    expect(sampler.sampleCount).toBe(1);
    const firstRays = sampler.rayCount;
    expect(firstRays).toBe(out.raysCast);
    expect(sampler.update(0, 1.6, 0, corridor, 40, 50, out)).toBe(false);
    expect(sampler.sampleCount).toBe(1);
    expect(sampler.rayCount).toBe(firstRays);
    expect(out.enclosure).toBeGreaterThan(0.65);
    expect(sampler.update(0, 1.6, 0, corridor, 40, TUNING_CONFIG.audio.reverb.rayIntervalMs + 1, out)).toBe(true);
    expect(sampler.sampleCount).toBe(2);
    expect(sampler.rayCount).toBe(firstRays * 2);
    sampler.reset();
    expect(sampler.rayCount).toBe(0);
    expect(sampler.update(0, 1.6, 0, corridor, 40, 1, out)).toBe(true);
  });

  it('caps the ray fan to reverb.maxRays', () => {
    setTuningValue('audio.reverb.maxRays', 5);
    const out = sampleEnvironment(0, 1.6, 0, corridor, 40, createEnvironmentResult());
    expect(out.raysCast).toBe(5);
    setTuningValue('audio.reverb.maxRays', 50);
    const capped = sampleEnvironment(0, 1.6, 0, corridor, 40, createEnvironmentResult());
    expect(capped.raysCast).toBeLessThanOrEqual(12);
  });
});

describe('pan, distance gain and voice plans', () => {
  beforeEach(() => {
    resetTuning();
  });

  it('pans emitters to the listener right/left and respects yaw', () => {
    // Yaw 0 looks toward -Z, so +X is to the right.
    expect(computePan(0, 0, 0, 10, 0)).toBeGreaterThan(0.8);
    expect(computePan(0, 0, 0, -10, 0)).toBeLessThan(-0.8);
    // Turning 180 degrees swaps left and right.
    expect(computePan(0, 0, Math.PI, 10, 0)).toBeLessThan(-0.8);
    // Emitter on top of the listener is centered.
    expect(computePan(0, 0, 0, 0.1, 0.1)).toBe(0);
    // Emitter straight ahead is centered.
    expect(computePan(0, 0, 0, 0, -10)).toBeCloseTo(0, 6);
  });

  it('attenuates with distance and keeps an audible positive floor', () => {
    const near = distanceGain(2);
    const mid = distanceGain(20);
    const far = distanceGain(45);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(distanceGain(1000)).toBeGreaterThan(0);
    expect(distanceGain(0)).toBe(1);
  });

  it('lowers gain and cutoff for occluded paths while keeping pan', () => {
    const occ = createOcclusionResult();
    const clearPlan = planSpatialVoice(8, 1.6, 0, 0, 1.6, 0, 0, evaluateOcclusion(8, 1.6, 0, 0, 1.6, 0, [], occ), createSpatialVoicePlan());
    const wallOcc = createOcclusionResult();
    const blockedPlan = planSpatialVoice(
      8, 1.6, 0, 0, 1.6, 0, 0,
      evaluateOcclusion(8, 1.6, 0, 0, 1.6, 0, [box('w', 4, 2, 0, 1, 4, 10)], wallOcc),
      createSpatialVoicePlan(),
    );
    expect(clearPlan.occluded).toBe(false);
    expect(blockedPlan.occluded).toBe(true);
    expect(blockedPlan.gain).toBeLessThan(clearPlan.gain);
    expect(blockedPlan.cutoffHz).toBeLessThan(clearPlan.cutoffHz);
    expect(blockedPlan.pan).toBeGreaterThan(0.8);
    expect(clearPlan.pan).toBeCloseTo(blockedPlan.pan, 5);
    expect(clearPlan.distance).toBeCloseTo(8, 5);
  });
});

describe('ballistic and plasma whiz geometry', () => {
  it('triggers on a near miss and pans with the left-to-right travel direction', () => {
    // Facing -Z: a round crossing from -X to +X in front of the listener pans right.
    const out = planWhiz(-12, 1.6, 0.6, 1, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(out.hit).toBe(true);
    expect(out.missDistance).toBeCloseTo(0.6, 5);
    expect(out.along).toBeCloseTo(12, 5);
    expect(out.pan).toBeGreaterThan(0);
  });

  it('pans the opposite way for a round crossing right-to-left and for an offset pass', () => {
    const crossing = planWhiz(12, 1.6, -0.5, -1, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(crossing.hit).toBe(true);
    expect(crossing.along).toBeCloseTo(12, 5);
    expect(crossing.missDistance).toBeCloseTo(0.5, 5);
    expect(crossing.pan).toBeLessThan(0);

    // Head-on round that passes 0.8 m on the listener's right (+X) side pans right
    // from the closest-approach offset itself.
    const offset = planWhiz(0.8, 1.6, -10, 0, 0, 1, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(offset.hit).toBe(true);
    expect(offset.pan).toBeGreaterThan(0.5);
  });

  it('ignores far misses, rounds travelling away, and zero-length directions', () => {
    const far = planWhiz(-12, 1.6, 5, 1, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(far.hit).toBe(false);
    expect(far.missDistance).toBeCloseTo(5, 5);

    // Origin is ahead of the listener and the round flies further away: closest approach is behind origin.
    const away = planWhiz(5, 1.6, 0.2, 1, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(away.hit).toBe(false);
    expect(away.along).toBeLessThan(0);

    const zero = planWhiz(0, 1.6, 0, 0, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(zero.hit).toBe(false);

    const originAtListener = planWhiz(0, 1.6, 0, 1, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(originAtListener.hit).toBe(false);
    expect(originAtListener.along).toBeLessThan(0.75);
  });

  it('expands radius for energy weapons and clamps pan to [-1, 1]', () => {
    const energyRadius = TUNING_CONFIG.audio.whiz.radius * TUNING_CONFIG.audio.whiz.plasmaRadiusMultiplier;
    const miss = TUNING_CONFIG.audio.whiz.radius + 0.6;
    const bullet = planWhiz(-10, 1.6, miss, 1, 0, 0, 0, 1.6, 0, 0, TUNING_CONFIG.audio.whiz.radius, createWhizPlan());
    const plasma = planWhiz(-10, 1.6, miss, 1, 0, 0, 0, 1.6, 0, 0, energyRadius, createWhizPlan());
    expect(bullet.hit).toBe(false);
    expect(plasma.hit).toBe(true);
    expect(plasma.missDistance).toBeCloseTo(miss, 5);

    const wide = planWhiz(-10, 1.6, 2.9, 1, 0, 0, 0, 1.6, 0, 0, 3, createWhizPlan());
    expect(wide.hit).toBe(true);
    expect(wide.pan).toBeGreaterThanOrEqual(-1);
    expect(wide.pan).toBeLessThanOrEqual(1);

    expect(isEnergyWeapon('pulse')).toBe(true);
    expect(isEnergyWeapon('turret')).toBe(true);
    expect(isEnergyWeapon('sniper')).toBe(false);
    expect(isEnergyWeapon('sidearm')).toBe(false);
  });

  it('never returns NaN for degenerate inputs', () => {
    const out = planWhiz(NaN, 1.6, 0, 1, 0, 0, 0, 1.6, 0, 0, 1.5, createWhizPlan());
    expect(out.hit).toBe(false);
    expect(Number.isNaN(out.pan)).toBe(false);
    const env = sampleEnvironment(0, 1.6, 0, [], 0, createEnvironmentResult());
    expect(Number.isFinite(env.enclosure)).toBe(true);
  });
});
