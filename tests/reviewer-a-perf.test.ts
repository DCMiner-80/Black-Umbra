import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { BallisticSystem } from '../src/game/ballistics';
import { WeaponRig, createRigFrameInput, createRigPose } from '../src/game/weaponRig';
import {
  EnvironmentSampler,
  OcclusionCache,
  createEnvironmentResult,
  createOcclusionResult,
} from '../src/game/acoustics';
import { ambientParticleBudget, resolveRenderProfile } from '../src/game/pbr/renderQuality';
import {
  createMoveState,
  resetMoveEvents,
  stepMovement,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
} from '../shared/movement';
import { resolveMap } from '../shared/maps';
import { TUNING_CONFIG, resetTuning, setTuningValue } from '../shared/tuning';

const ROOT = process.cwd();
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/** Extract a function/method body by matching braces from its first `{`. */
function bodyOf(rel: string, marker: string): string {
  const src = read(rel).replace(/\r\n/g, '\n');
  const start = src.indexOf(marker);
  if (start < 0) throw new Error(`${rel}: marker not found: ${marker}`);
  const open = src.indexOf('{', start);
  if (open < 0) throw new Error(`${rel}: no body for ${marker}`);
  let depth = 0;
  let inStr: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  throw new Error(`${rel}: unbalanced body for ${marker}`);
}

/** Remove comments so keyword scans do not trip on prose (e.g. "new ray"). */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  let inStr: string | null = null;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === inStr) inStr = null;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inStr = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

const HOT_ALLOC_PATTERNS: [string, RegExp][] = [
  ['new expression', /\bnew\s+[A-Za-z_$]/],
  ['array literal', /(^|[^\w.$)\]])[\s*]\[\s*\]/m],
  ['Array.from', /\bArray\.from\s*\(/],
  ['array .slice()', /\.slice\s*\(/],
  ['array .filter()', /\.filter\s*\(/],
  ['array .map()', /\.map\s*\(/],
  ['spread array literal', /\[\s*\.\.\./],
];

function expectAllocationFree(label: string, rel: string, marker: string): void {
  const body = stripComments(bodyOf(rel, marker));
  for (const [name, re] of HOT_ALLOC_PATTERNS) {
    expect(re.test(body), `${label} (${rel}) must not allocate via ${name}`).toBe(false);
  }
}

afterEach(() => resetTuning());

describe('Reviewer A: zero-allocation hot paths', () => {
  it('shared movement step and mantle probe allocate nothing in their bodies', () => {
    expectAllocationFree('stepMovement', 'shared/movement.ts', 'export function stepMovement(');
    expectAllocationFree('tryStartMantle', 'shared/movement.ts', 'function tryStartMantle(');
    expectAllocationFree('supportHeightAt', 'shared/movement.ts', 'export function supportHeightAt(');
    expectAllocationFree('Spring.update', 'src/game/springs.ts', '  update(dt: number): number {');
  });

  it('weapon rig and ballistic pool updates allocate nothing in their bodies', () => {
    expectAllocationFree('WeaponRig.update', 'src/game/weaponRig.ts', '  update(dt: number, input: RigFrameInput, out: RigPose): RigPose {');
    expectAllocationFree('BallisticSystem.onShot', 'src/game/ballistics.ts', '  onShot(\n');
    expectAllocationFree('BallisticSystem.update', 'src/game/ballistics.ts', '  update(dt: number): void {');
    expectAllocationFree('BallisticSystem.spawnImpact', 'src/game/ballistics.ts', '  private spawnImpact(');
    expectAllocationFree('BallisticSystem.ejectShell', 'src/game/ballistics.ts', '  private ejectShell(');
  });

  it('engine per-frame prediction, camera/viewmodel and render shell add no new allocations', () => {
    expectAllocationFree('GameEngine.frame', 'src/game/engine.ts', '  private frame = (nowMs: number): void => {');
    expectAllocationFree('GameEngine.updatePrediction', 'src/game/engine.ts', '  private updatePrediction(dt: number): void {');
    expectAllocationFree(
      'GameEngine.updateCameraAndViewmodel',
      'src/game/engine.ts',
      '  private updateCameraAndViewmodel(dt: number, serverNow: number, active: boolean): void {',
    );
    expectAllocationFree('GameEngine.updateRemotePlayers', 'src/game/engine.ts', '  private updateRemotePlayers(dt: number, renderTime: number, serverNow: number): void {');
    expectAllocationFree('GameEngine.updateVehicles', 'src/game/engine.ts', '  private updateVehicles(dt: number, renderTime: number, serverNow: number): void {');
    expectAllocationFree('GameEngine.updateLiveSystems', 'src/game/engine.ts', '  private updateLiveSystems(dt: number, serverNow: number): void {');
    // Prediction must reuse the scratch command/context/events rather than building them per frame.
    const pred = bodyOf('src/game/engine.ts', '  private updatePrediction(dt: number): void {');
    expect(pred).toContain('stepMovement(this.pred, this.moveCmd, this.moveCtx, h, this.moveEvents)');
    expect(pred).not.toMatch(/const\s+\w+\s*=\s*\{/);
  });

  it('audio, PBR volumetrics, world and post-processing update loops allocate nothing', () => {
    expectAllocationFree('SoundSystem.updateAcoustics', 'src/game/audio.ts', '  updateAcoustics(dt: number, nowMs: number): void {');
    expectAllocationFree('OcclusionCache.query', 'src/game/acoustics.ts', '  query(\n');
    expectAllocationFree('EnvironmentSampler.update', 'src/game/acoustics.ts', '  update(\n');
    expectAllocationFree('sampleEnvironment', 'src/game/acoustics.ts', 'export function sampleEnvironment(');
    expectAllocationFree('Volumetrics.update', 'src/game/pbr/volumetrics.ts', '  update(dt: number, time: number): void {');
    expectAllocationFree('World.update', 'src/game/world.ts', '  update(dt: number, time: number): void {');
    expectAllocationFree('PostFX.update', 'src/game/postfx.ts', '  update(dt: number, time: number, frame?: PostFXFrame): void {');
  });

  it('shield overlay update does not create DOM nodes or animations; shader pools are prebuilt', () => {
    const shield = stripComments(bodyOf('src/game/shieldFeedback.ts', '  update(dt: number, shield: number, maxShield: number, alive: boolean): void {'));
    for (const banned of ['createElement', '.animate(', '.push(', 'new ', 'Keyframe', 'document.']) {
      expect(shield.includes(banned), `ShieldFeedback.update must not use ${banned}`).toBe(false);
    }
    // Only the non-WAAPI fallback writes String(...) to opacity (minor, non-blocking; see report).
    expect((shield.match(/String\(/g) ?? []).length).toBeLessThanOrEqual(2);
    const ballistics = read('src/game/ballistics.ts');
    expect(ballistics).toContain('All objects are created once at construction; update() allocates nothing.');
    // Runtime pool tests below prove the claim for the ballistic layer.
    const postfx = read('src/game/postfx.ts');
    expect(postfx).toContain('Direct uniform writes avoid allocating a parameter object every frame.');
  });

  it('documents pre-existing event-rate allocations outside update loops', () => {
    // These exist before this change (moved out of an if-block in handleEvent). They run per
    // network shot event, not per rendered frame; tracked as non-blocking in review-audit/A.md.
    const eventBody = bodyOf('src/game/engine.ts', '  private handleEvent(ev: GameEvent, snapshot: GameSnapshot, now: number): void {');
    expect(eventBody).toContain('new THREE.Vector3(ev.dir[0], ev.dir[1], ev.dir[2])');
    // Exactly two vector allocations live in the shot branch of handleEvent; none are in the
    // per-frame functions covered by the zero-allocation checks above.
    expect((eventBody.match(/new THREE\./g) ?? []).length).toBe(2);
  });
});

describe('Reviewer A: raycast and probe budgets', () => {
  it('audio occlusion cache is TTL + interval throttled and caps repeated raycasts', () => {
    const map = resolveMap('umbra_basin');
    const cache = new OcclusionCache(64);
    const out = createOcclusionResult();
    const ox = map.spawns.alpha[0][0];
    const oz = map.spawns.alpha[0][2];
    const lx = map.spawns.bravo[0][0];
    const lz = map.spawns.bravo[0][2];
    const ttl = TUNING_CONFIG.audio.occlusion.cacheTtlMs;
    const frames = 300;
    for (let i = 0; i < frames; i++) {
      cache.query(ox, 1.4, oz, lx, 1.6, lz, map.colliders, map.halfSize, 1000 + i * 16, out);
    }
    const duration = frames * 16;
    expect(cache.rayCount).toBeLessThanOrEqual(Math.ceil(duration / ttl) + 2);
    expect(cache.cacheHits).toBeGreaterThan(frames * 0.85);
    expect(cache.cacheMisses).toBe(cache.rayCount);
    expect(Number.isFinite(out.cutoffHz)).toBe(true);
    expect(Number.isFinite(out.volumeScale)).toBe(true);
  });

  it('occlusion cache enforces the minimum ray interval even after TTL expiry', () => {
    const map = resolveMap('umbra_basin');
    const cache = new OcclusionCache(64);
    const out = createOcclusionResult();
    setTuningValue('audio.occlusion.cacheTtlMs', 20);
    setTuningValue('audio.occlusion.rayIntervalMs', 500);
    for (let i = 0; i < 40; i++) {
      // 0..390ms: TTL (20ms) expires repeatedly but the 500ms ray interval blocks re-raycasts.
      cache.query(10, 1.5, 10, -20, 1.6, -20, map.colliders, map.halfSize, i * 10, out);
    }
    expect(cache.rayCount).toBe(1);
    expect(cache.throttleHits).toBeGreaterThan(10);
    // After the throttle window a fresh ray is allowed.
    cache.query(10, 1.5, 10, -20, 1.6, -20, map.colliders, map.halfSize, 900, out);
    expect(cache.rayCount).toBe(2);
  });

  it('occlusion cache has a fixed capacity and evicts instead of growing', () => {
    const map = resolveMap('umbra_basin');
    const cache = new OcclusionCache(64);
    const out = createOcclusionResult();
    for (let i = 0; i < 200; i++) {
      cache.query(i * 0.5, 1.5, i * 0.25, -10, 1.6, -10, map.colliders, map.halfSize, i * 200, out);
    }
    expect(cache.capacity).toBe(64);
    expect(cache.evictions).toBe(136);
    expect(cache.rayCount).toBe(200);
  });

  it('environment reverb sampler is throttled to reverb.rayIntervalMs and ray count is bounded', () => {
    const map = resolveMap('umbra_basin');
    const sampler = new EnvironmentSampler();
    const out = createEnvironmentResult();
    const interval = TUNING_CONFIG.audio.reverb.rayIntervalMs;
    const maxRays = Math.max(5, Math.min(12, Math.round(TUNING_CONFIG.audio.reverb.maxRays)));
    const frames = 5000;
    for (let i = 0; i < frames; i++) {
      sampler.update(4, 1.6, -8, map.colliders, map.halfSize, i * 16, out);
    }
    const duration = frames * 16;
    expect(sampler.sampleCount).toBeLessThanOrEqual(Math.floor(duration / interval) + 1);
    expect(sampler.sampleCount).toBeGreaterThan(100);
    expect(sampler.rayCount).toBe(sampler.sampleCount * Math.min(maxRays, 8));
    expect(out.enclosure).toBeGreaterThanOrEqual(0);
    expect(out.enclosure).toBeLessThanOrEqual(1);
  });

  it('reverb ray fan stays bounded when maxRays tuning changes', () => {
    setTuningValue('audio.reverb.maxRays', 5);
    const map = resolveMap('umbra_basin');
    const sampler = new EnvironmentSampler();
    const out = createEnvironmentResult();
    sampler.update(0, 1.6, 0, map.colliders, map.halfSize, 0, out);
    expect(out.raysCast).toBeLessThanOrEqual(5);
    setTuningValue('audio.reverb.maxRays', 99);
    sampler.update(0, 1.6, 0, map.colliders, map.halfSize, 1000, out);
    expect(out.raysCast).toBeLessThanOrEqual(12);
  });

  it('viewmodel wall probe is throttled and never raycasts every frame', () => {
    const camera = bodyOf(
      'src/game/engine.ts',
      '  private updateCameraAndViewmodel(dt: number, serverNow: number, active: boolean): void {',
    );
    expect(camera).toMatch(/this\.wallProbeTimer -= dt;\s*if \(this\.wallProbeTimer <= 0 && this\.map\) \{\s*this\.wallProbeTimer = 0\.08;/);
    const probeCalls = camera.match(/raycastColliders\(/g) ?? [];
    expect(probeCalls.length).toBe(1);
    // The probe must sit inside the throttled branch, not before it.
    const throttleAt = camera.indexOf('if (this.wallProbeTimer <= 0 && this.map)');
    const rayAt = camera.indexOf('raycastColliders(');
    expect(throttleAt).toBeGreaterThan(-1);
    expect(rayAt).toBeGreaterThan(throttleAt);
  });

  it('engine frame and prediction contain no raycasts; audio rays are driven only from updateAcoustics', () => {
    expect(bodyOf('src/game/engine.ts', '  private frame = (nowMs: number): void => {')).not.toContain('raycastColliders(');
    expect(bodyOf('src/game/engine.ts', '  private updatePrediction(dt: number): void {')).not.toContain('raycastColliders(');
    const audioSrc = read('src/game/audio.ts');
    const updateBody = bodyOf('src/game/audio.ts', '  updateAcoustics(dt: number, nowMs: number): void {');
    expect(updateBody).not.toContain('shotAt');
    expect(updateBody).not.toContain('occlusionCache.query');
    expect(updateBody.match(/envSampler\.update\(/g)?.length).toBe(1);
    // The occlusion query is only reachable from occlude() (shotAt / explosionAt).
    expect(audioSrc.match(/this\.occlusionCache\.query\(/g)?.length).toBe(1);
  });
});

describe('Reviewer A: shader, pass and shadow budgets', () => {
  it('low quality never builds a composer; medium/high pass sets are bounded', () => {
    const low = resolveRenderProfile('low');
    expect(low).toMatchObject({ direct: true, postfx: false, bloom: false, grade: false, fxaa: false, gtao: false, ssr: false });
    expect(low.volumetricShafts).toBe(0);
    expect(low.dustMotes).toBe(0);
    expect(low.maxDynamicLights).toBeLessThanOrEqual(3);

    const med = resolveRenderProfile('medium');
    expect(med).toMatchObject({ direct: false, postfx: true, gtao: false, ssr: false, fxaa: false, cascadeShadows: false });
    expect(med.volumetricShafts).toBeLessThanOrEqual(2);
    expect(med.dustMotes).toBe(0);
    expect(med.maxPixelRatio).toBeLessThanOrEqual(1.35);

    const high = resolveRenderProfile('high');
    expect(high.gtao).toBe(true);
    expect(high.ssr).toBe(true);
    expect(high.fxaa).toBe(true);
    expect(high.volumetricShafts).toBe(4);
    expect(high.dustMotes).toBeLessThanOrEqual(160);
    expect(high.maxPixelRatio).toBeLessThanOrEqual(1.75);
    expect(high.maxDynamicLights).toBeLessThanOrEqual(5);
    expect(high.gtaoSamples).toBeGreaterThanOrEqual(4);
    expect(high.gtaoSamples).toBeLessThanOrEqual(24);
    expect(high.gtaoScale).toBeGreaterThanOrEqual(0.5);
    expect(high.gtaoScale).toBeLessThanOrEqual(1);
    expect(high.shadowMapSize).toBeLessThanOrEqual(2048);
  });

  it('postfx gates GTAO behind high profile, uses scaled AO buffers, and avoids an extra SSR scene pass', () => {
    const src = read('src/game/postfx.ts');
    expect(src).toContain('if (profile.direct)');
    expect(src).toContain('if (profile.gtao)');
    expect(src).toContain('const aoScale = Math.max(0.5, Math.min(1, profile.gtaoScale));');
    expect(src).toContain('baseSetSize(Math.max(1, Math.round(w * aoScale)), Math.max(1, Math.round(h * aoScale)));');
    // Screen-space reflections are folded into the existing grade pass (no extra full-scene SSRPass).
    expect(src).not.toContain('SSRPass');
    expect(src).toContain('u.ssrStrength.value = this.ssrStrength;');
    // Exactly one composer chain exists in the file.
    expect(src.match(/new EffectComposer\(/g)?.length).toBe(1);
    // The composer only adds five passes at most: render, GTAO, bloom, grade, output (+ FXAA).
    expect(src.match(/composer\.addPass\(/g)?.length).toBeLessThanOrEqual(7);
  });

  it('high quality bounds shadows to two directional casters and keeps ambient budgets capped', () => {
    setTuningValue('pbr.shadowMapSizeHigh', 4096);
    setTuningValue('postfx.ssao.samples', 999);
    setTuningValue('postfx.volumetricFog.dustMotes', 99);
    const high = resolveRenderProfile('high');
    expect(high.shadowMapSize).toBe(4096);
    expect(high.gtaoSamples).toBe(24);
    expect(high.dustMotes).toBeLessThanOrEqual(192);
    const worldSrc = read('src/game/world.ts');
    expect(worldSrc.match(/\.castShadow = true/g)?.length).toBeLessThanOrEqual(2);
    const volSrc = read('src/game/pbr/volumetrics.ts');
    expect(volSrc).toContain('const dustCount = Math.min(160, profile.dustMotes);');
    expect(ambientParticleBudget('low', 192)).toBe(80);
    expect(ambientParticleBudget('medium', 192)).toBe(140);
    expect(ambientParticleBudget('high', 192)).toBeLessThanOrEqual(360);
  });

  it('world update writes cached geometry / material values only (no volumetrics or light rebuilds)', () => {
    const worldUpdate = bodyOf('src/game/world.ts', '  update(dt: number, time: number): void {');
    expect(worldUpdate).not.toContain('buildLights');
    expect(worldUpdate).not.toContain('new Volumetrics');
    expect(worldUpdate).not.toContain('resolveRenderProfile');
    // Volumetric update is a single call into the constructor-built pool.
    expect(worldUpdate.match(/this\.volumetrics\?\.update\(dt, time\)/g)?.length).toBe(1);
  });
});

describe('Reviewer A: pooling and recycling', () => {
  it('ballistic tracers, shells, sparks and decals respect hard caps and recycle without new nodes', () => {
    resetTuning();
    const parent = new THREE.Group();
    const sys = new BallisticSystem(parent);
    const rig = TUNING_CONFIG.weaponRig;
    expect(sys.maxTracers).toBe(Math.max(8, Math.floor(rig.maxTracers)));
    expect(sys.maxShells).toBe(Math.max(4, Math.floor(rig.maxShells)));
    expect(sys.maxDecals).toBe(Math.max(4, Math.floor(rig.maxDecals)));
    expect(sys.maxSparks).toBe(160);
    const nodesAfterInit = parent.children.length;
    const meshesAfterInit = sys.root.children.length;

    const from = new THREE.Vector3(0, 1.6, 0);
    const to = new THREE.Vector3(0, 1.2, -30);
    const dir = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 700; i++) {
      const weapon = i % 3 === 0 ? 'sidearm' : i % 3 === 1 ? 'pulse' : 'shotgun';
      sys.onShot(weapon, '#7df9ff', from, to, dir, false, true);
    }
    let stats = sys.stats;
    expect(stats.activeTracers).toBe(sys.maxTracers);
    expect(stats.activeShells).toBe(sys.maxShells);
    expect(stats.activeSparks).toBeLessThanOrEqual(sys.maxSparks);
    expect(stats.activeDecals).toBeLessThanOrEqual(sys.maxDecals);
    // Pool saturation recycles existing meshes; no scene graph growth.
    expect(parent.children.length).toBe(nodesAfterInit);
    expect(sys.root.children.length).toBe(meshesAfterInit);

    // Advance past tracer travel + linger + shell lifetime. Impacts spawn sparks/decals, all pooled.
    for (let i = 0; i < 320; i++) sys.update(0.01);
    stats = sys.stats;
    expect(stats.activeTracers).toBe(0);
    expect(stats.activeShells).toBe(0);
    expect(stats.activeSparks).toBe(0);
    expect(stats.activeDecals).toBeGreaterThan(0);
    expect(stats.activeDecals).toBeLessThanOrEqual(sys.maxDecals);
    expect(parent.children.length).toBe(nodesAfterInit);
    expect(sys.root.children.length).toBe(meshesAfterInit);

    sys.clear();
    expect(sys.stats.activeTracers + sys.stats.activeShells + sys.stats.activeSparks + sys.stats.activeDecals).toBe(0);
    sys.dispose();
    expect(parent.children.length).toBe(0);
    expect(sys.stats.activeTracers).toBe(0);
  });

  it('pool sizes come from TUNING_CONFIG and entity hits never allocate decals', () => {
    setTuningValue('weaponRig.maxTracers', 12);
    setTuningValue('weaponRig.maxShells', 6);
    setTuningValue('weaponRig.maxDecals', 5);
    const sys = new BallisticSystem(new THREE.Group());
    expect(sys.maxTracers).toBe(12);
    expect(sys.maxShells).toBe(6);
    expect(sys.maxDecals).toBe(5);
    const from = new THREE.Vector3(0, 1.6, 0);
    const to = new THREE.Vector3(0, 1.4, -8);
    const dir = new THREE.Vector3(0, 0, -1);
    for (let i = 0; i < 20; i++) sys.onShot('sidearm', '#7df9ff', from, to, dir, true, true);
    expect(sys.stats.activeDecals).toBe(0);
    for (let i = 0; i < 100; i++) sys.update(0.01);
    expect(sys.stats.activeDecals).toBe(0); // shield hits never create wall decals
    expect(sys.root.children.length).toBe(12 * 2 + 6 + 5 + 160);
    sys.dispose();
  });

  it('FxSystem and SoundSystem pools are bounded and recycled (static contract)', () => {
    const effects = read('src/game/effects.ts');
    expect(effects).toContain('new SpritePool(this.root, this.tex.smoke, 220');
    expect(effects).toContain('new SpritePool(this.root, this.tex.glow, 240');
    expect(effects).toContain('new SpritePool(this.root, this.tex.spark, 340');
    expect(effects).toContain('new LightPool(this.root, 5)');
    expect(effects).toContain('if (this.tracers.length >= 72) return null;');
    expect(effects).toContain('if (this.rings.length < 20)');
    expect(effects).toContain('this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;');
    expect(effects).toContain('this.cursor = (this.cursor + 1) % this.slots.length;');
    expect(effects).toContain('this.projectiles.delete(id);');
    expect(effects).toContain('for (const id of [...this.projectiles.keys()]) this.removeProjectile(id);');

    const audio = read('src/game/audio.ts');
    expect(audio).toContain('const SPATIAL_CHAIN_COUNT = 16;');
    expect(audio).toContain('for (let i = 0; i < SPATIAL_CHAIN_COUNT; i++)');
    expect(audio).toContain('this.spatialCursor = (this.spatialCursor + 1) % this.spatialChains.length;');
    expect(audio).toContain('chain.panner.disconnect();');
    // Reverb impulse buffers are built once in ensure(), never in update/shot paths.
    const updateAcoustics = bodyOf('src/game/audio.ts', '  updateAcoustics(dt: number, nowMs: number): void {');
    expect(updateAcoustics).not.toContain('buildImpulse');
    expect(updateAcoustics).not.toContain('createConvolver');
    expect(audio.match(/this\.buildImpulse\(/g)?.length).toBe(2);
    // Spatial chains are preallocated once in buildSpatialGraph (not per voice).
    expect(audio.match(/createStereoPanner\(\)/g)?.length).toBe(1);
  });
});

describe('Reviewer A: CPU frame-time smoke (generous budgets, deterministic)', () => {
  it('stepMovement stays fast and finite over 20k varied frames with jump/crouch/mantle inputs', () => {
    const map = resolveMap('umbra_basin');
    const state = createMoveState(map.spawns.alpha[0][0], 0, map.spawns.alpha[0][2]);
    const ctx: MoveContext = { colliders: map.colliders, halfSize: map.halfSize, speedMultiplier: 1 };
    const cmd: MoveCommand = { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false };
    const events: MoveEvents = {
      jumped: false, landed: false, landingSpeed: 0, slideStarted: false, slideEnded: false, mantleStarted: false, mantleFinished: false,
    };
    resetMoveEvents(events);
    const t0 = performance.now();
    for (let i = 0; i < 20_000; i++) {
      cmd.forward = 1;
      cmd.strafe = Math.sin(i * 0.013);
      cmd.yaw = i * 0.0031;
      cmd.jump = i % 95 === 0;
      cmd.crouch = i % 260 > 225;
      stepMovement(state, cmd, ctx, 1 / 60, events);
      if (!Number.isFinite(state.x + state.y + state.z + state.vx + state.vy + state.vz)) {
        throw new Error(`movement produced NaN at step ${i}`);
      }
    }
    const elapsed = performance.now() - t0;
    expect(elapsed, `20k movement steps took ${elapsed.toFixed(1)}ms`).toBeLessThan(2500);
    expect(Math.abs(state.x)).toBeLessThanOrEqual(map.halfSize);
    expect(Math.abs(state.z)).toBeLessThanOrEqual(map.halfSize);
  });

  it('WeaponRig spring stack stays fast, finite and settles camera recoil over 20k frames', () => {
    resetTuning();
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.moving = true;
    input.speed = 7;
    input.strafe = 0.7;
    const t0 = performance.now();
    for (let i = 0; i < 20_000; i++) {
      input.crouching = i % 400 > 320;
      input.onGround = i % 120 < 100;
      input.vy = i % 120 < 100 ? 0 : (i % 120 < 110 ? 6 : -8);
      if (i % 9 === 0) rig.addShot(i % 3 === 0 ? 'sniper' : 'pulse', true);
      if (i % 7 === 0) rig.addLook(Math.sin(i) * 8, Math.cos(i) * 5);
      rig.update(1 / 60, input, pose);
      if (!Number.isFinite(pose.x + pose.y + pose.z + pose.rotX + pose.rotY + pose.rotZ + pose.cameraPitch + pose.cameraYaw)) {
        throw new Error(`rig produced NaN at frame ${i}`);
      }
    }
    const elapsed = performance.now() - t0;
    expect(elapsed, `20k rig updates took ${elapsed.toFixed(1)}ms`).toBeLessThan(2500);
    input.moving = false;
    input.onGround = true;
    input.vy = 0;
    for (let i = 0; i < 600; i++) rig.update(1 / 60, input, pose);
    expect(Math.abs(pose.cameraPitch)).toBeLessThan(0.01);
    expect(Math.abs(pose.cameraYaw)).toBeLessThan(0.01);
    rig.dispose();
  });

  it('audio occlusion queries and reverb sampling stay fast over 5k frames', () => {
    const map = resolveMap('umbra_basin');
    const cache = new OcclusionCache(64);
    const out = createOcclusionResult();
    const sampler = new EnvironmentSampler();
    const env = createEnvironmentResult();
    const t0 = performance.now();
    // Eight stationary shooter spots, revisited every 45 frames (the cache serves repeats).
    const spots: [number, number][] = [
      [20, 5], [-20, 5], [15, -18], [-15, -18], [28, 0], [-28, 0], [0, 22], [0, -22],
    ];
    for (let i = 0; i < 5000; i++) {
      const spot = spots[Math.floor(i / 45) % spots.length];
      cache.query(spot[0], 1.5, spot[1], 0, 1.6, -10, map.colliders, map.halfSize, i * 16, out);
      if (i % 4 === 0) sampler.update(0, 1.6, -10, map.colliders, map.halfSize, i * 16, env);
      if (!Number.isFinite(out.cutoffHz + out.volumeScale + env.enclosure)) throw new Error(`acoustics NaN at ${i}`);
    }
    const elapsed = performance.now() - t0;
    expect(elapsed, `5k acoustics frames took ${elapsed.toFixed(1)}ms`).toBeLessThan(2500);
    // Moving emitters still cut raycasts heavily versus one ray per query.
    expect(cache.rayCount).toBeLessThan(5000 * 0.5);
    expect(sampler.rayCount).toBeLessThanOrEqual(sampler.sampleCount * 8);
  });
});
