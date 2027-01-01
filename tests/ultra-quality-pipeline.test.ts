import { describe, expect, it, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { TUNING_CONFIG, resetTuning } from '../shared/tuning';
import { DEFAULT_SETTINGS } from '../shared/types';
import { ambientParticleBudget, resolveRenderProfile, ultraPixelRatio } from '../src/game/pbr/renderQuality';
import { MIB, estimateArenaMemory, mipmappedTextureBytes } from '../src/game/pbr/memoryBudget';
import { ULTRA_AO_MAX, ULTRA_SURFACE_SIZE, ultraAoResolution } from '../src/game/textures';
import { BUILTIN_MAPS } from '../shared/builtinMaps';
import { qualityShadowSize } from '../src/game/world';
import { environmentResolution } from '../src/game/pbr/environment';
import { loadSettings } from '../src/app/storage';

afterEach(() => resetTuning());

const read = (p: string): string => readFileSync(resolve(__dirname, '..', p), 'utf8');

describe('ultra GPU Showcase preset', () => {
  it('unlocks native resolution, per-frame 4096 shadows and the full film stack', () => {
    const p = resolveRenderProfile('ultra');
    expect(p.direct).toBe(false);
    expect(p.postfx).toBe(true);
    expect(p.bloom).toBe(true);
    expect(p.grade).toBe(true);
    expect(p.ultra).toBe(true);
    expect(p.gtao).toBe(true);
    expect(p.ssr).toBe(true);
    expect(p.fxaa).toBe(true);
    expect(p.cascadeShadows).toBe(true);
    expect(p.lensFlare).toBe(true);
    expect(p.shadowCadence).toBe(1);
    expect(p.minRenderScale).toBe(1);
    expect(p.environmentResolution).toBe(2048);
    expect(p.bloomScale).toBe(1);
    expect(p.shadowMapSize).toBe(4096);
    expect(p.maxPixelRatio).toBe(1);
    expect(p.volumetricShafts).toBe(6);
    expect(p.gtaoSamples).toBeLessThanOrEqual(24);
    expect(p.gtaoSamples).toBeGreaterThanOrEqual(12);
    expect(p.maxDynamicLights).toBeLessThanOrEqual(8);
    expect(p.ssrStrength).toBeGreaterThan(0);
    expect(p.ssrStrength).toBeLessThanOrEqual(1);
    expect(ambientParticleBudget('ultra', 192)).toBe(436);
  });

  it('keeps high values unchanged and exposes ultra tuning knobs', () => {
    const high = resolveRenderProfile('high');
    expect(high.ultra).toBe(false);
    expect(high.shadowCadence).toBe(2);
    expect(high.minRenderScale).toBe(0.65);
    expect(high.bloomScale).toBe(0.5);
    expect(high.shadowMapSize).toBe(TUNING_CONFIG.pbr.shadowMapSizeHigh);
    const ultra = TUNING_CONFIG.postfx.ultra;
    expect(ultra.bloomStrength).toBeGreaterThan(1);
    expect(ultra.lensFlare).toBeGreaterThan(0);
    expect(ultra.anamorphic).toBeGreaterThan(0);
    expect(ultra.radialBlur).toBeGreaterThan(0);
    expect(TUNING_CONFIG.pbr.shadowMapSizeUltra).toBe(4096);
  });

  it('persists and selects the ultra tier in Settings and perf tooling', () => {
    const storage = read('src/app/storage.ts');
    expect(storage).toContain("'ultra'");
    const modals = read('src/app/Modals.tsx');
    expect(modals).toContain("{ id: 'ultra', label: 'Ultra' }");
    expect(modals).toContain('GPU Showcase');
    const perf = read('scripts/browser-perf.mjs');
    expect(perf).toContain("'ultra'");
  });

  it('pins engine resolution on ultra and refreshes shadows every frame', () => {
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('return ultraPixelRatio(cap, dpr);');
    expect(ultraPixelRatio(1, 1)).toBe(1);
    expect(ultraPixelRatio(1.25, 1)).toBe(1.25);
    expect(ultraPixelRatio(1.5, 1)).toBe(1.5);
    expect(ultraPixelRatio(1, 2)).toBe(2);
    expect(ultraPixelRatio(1.25, 2)).toBe(2.5);
    expect(ultraPixelRatio(1.5, 2)).toBe(3);
    expect(ultraPixelRatio(1, 3)).toBe(3);
    expect(ultraPixelRatio(1, 0)).toBe(1);
    expect(ultraPixelRatio(9, 1)).toBe(1.5);
    expect(engine).toContain('this.renderScale = 1;');
    expect(engine).toContain('if (this.settings.quality === \'ultra\') {');
    expect(engine).toContain('new World(this.scene, this.map, this.settings.quality, this.renderOverrides())');
    expect(engine).toContain("createEnvironmentMap(this.renderer, this.map.theme, this.settings.quality)");
    expect(engine).toContain('new FxSystem(this.scene, this.factory, this.settings.quality)');
    expect(engine).toContain('this.weaponFx.register(this.factory, id, model.group');
    expect(engine).toContain('pf.blast = clamp(');
    expect(engine).toContain("this.fx.groundDust(");
    expect(engine).toContain('health < r.maxHealth * 0.5');
  });

  it('builds high-resolution environments and procedural PBR upscaling', () => {
    expect(environmentResolution('ultra')).toBe(2048);
    expect(environmentResolution('high')).toBe(1024);
    expect(environmentResolution('low')).toBe(512);
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('{ x: -0.42, y: 0.88, z: 1.77, w: 0.34, l: 2.3 }');
    expect(engine).toContain('{ x: -0.72, y: 2.02, z: 1.99, w: 0.38, l: 2.4 }');
    expect(engine).toContain('private overridesCache: RenderOverrides | null = null;');
    const env = read('src/game/pbr/environment.ts');
    expect(env).toContain('environmentResolution');
    expect(env).toContain('PMREMGenerator');
    const textures = read('src/game/textures.ts');
    expect(textures).toContain('layerSize(512)');
    expect(textures).toContain('heightToAoCanvas');
    expect(textures).toContain('heightToAoCanvas(buffers.height, 3.2, 1, ultraAoResolution(resolution))');
    expect(textures).toContain('decorateUltraBuffers');
    expect(ULTRA_SURFACE_SIZE).toBe(1024);
    expect(ULTRA_AO_MAX).toBe(512);
    expect(ultraAoResolution(1024)).toBe(512);
    expect(ultraAoResolution(2048)).toBe(512);
    expect(ultraAoResolution(256)).toBe(128);
    expect(ultraAoResolution(Number.NaN)).toBe(512);
    expect(ultraAoResolution(Number.POSITIVE_INFINITY)).toBe(512);
    expect(ultraAoResolution(0)).toBe(512);
    const world = read('src/game/world.ts');
    expect(world).toContain('set.aoMap');
    expect(world).toContain('shadowMapSizeUltra');
  });

  it('isolates GTAO from additive FX and keeps the pass count bounded', () => {
    const postfx = read('src/game/postfx.ts');
    expect(postfx).toContain('excludeEffectsFromGtaoDepthPass');
    expect(postfx).toContain('uniform float blast;');
    expect(postfx).toContain('uniform float lensFlare;');
    expect(postfx).toContain('uniform float anamorphic;');
    expect(postfx).toContain('u.blast.value = this.ultra ? this.blast : 0;');
    expect(postfx.match(/new EffectComposer\(/g)?.length).toBe(1);
    expect(postfx.match(/composer\.addPass\(/g)?.length).toBeLessThanOrEqual(7);
    expect(postfx).not.toContain('SSRPass');
    expect(postfx).toContain('u.ssrStrength.value = this.ssrStrength;');
    expect(postfx).toContain('max(hdr.r, max(hdr.g, hdr.b)) > 1.35');
    expect(postfx).not.toContain('uniform float filmic;');
  });

  it('adds multi-layer weapons, shell bounce sparks, visor feedback and vehicle/VFX upgrades', () => {
    expect(existsSync(resolve(__dirname, '../src/game/weaponVisuals.ts'))).toBe(true);
    const weapons = read('src/game/weaponVisuals.ts');
    expect(weapons).toContain('anodizedNormal');
    expect(weapons).toContain('polymerNormal');
    expect(weapons).toContain('tritiumMat');
    expect(weapons).toContain('emissiveIntensity = heat * glow');
    const rig = read('src/game/weaponRig.ts');
    expect(rig).toContain('breathPhase');
    expect(rig).toContain('breathX');
    const ballistics = read('src/game/ballistics.ts');
    expect(ballistics).toContain('spawnShellBounceSparks');
    expect(ballistics).toContain('onImpact?.');
    const shield = read('src/game/shieldFeedback.ts');
    expect(shield).toContain('bu-sfx-visor');
    expect(shield).toContain('bu-sfx-dir');
    expect(shield).toContain('hitAngle = 0');
    const models = read('src/game/models.ts');
    expect(models).toContain('makePanelNormalTexture');
    expect(models).toContain('clearcoatRoughness');
    const effects = read('src/game/effects.ts');
    expect(effects).toContain("export type ImpactMaterial = 'metal' | 'concrete' | 'snow' | 'water';");
    expect(effects).toContain('const moab = radius >= 6;');
    expect(effects).toContain('groundDust(');
    expect(effects).toContain('plasma');
    expect(effects).toContain('addSlots(');
    expect(effects).toContain('onBlast?.');
    expect(effects).toContain('pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.6)');
    expect(effects).toContain('side: THREE.FrontSide');
    expect(models).toContain('const coat = enhanced ? clearcoatFor(key) : 0;');
    expect(read('src/game/weaponVisuals.ts')).toContain("if (this.disposed || variant !== 'view' || this.quality === 'low') return;");
    const volumetrics = read('src/game/pbr/volumetrics.ts');
    expect(volumetrics).toContain('FogLayer');
    expect(volumetrics).toContain('makeHeightFogTexture');
  });

  it('exposes Ultra toggles without changing low, medium or high', () => {
    expect(DEFAULT_SETTINGS.ultraResolutionScale).toBe(1);
    expect(DEFAULT_SETTINGS.ultraShadowResolution).toBe(4096);
    expect(DEFAULT_SETTINGS.ultraVolumetrics).toBe(true);
    const tuned = resolveRenderProfile('ultra', undefined, undefined, {
      shadowMapSize: 2048,
      volumetric: false,
      maxPixelRatio: 1,
    });
    expect(tuned.shadowMapSize).toBe(2048);
    expect(tuned.volumetricShafts).toBe(0);
    expect(tuned.dustMotes).toBe(0);
    expect(tuned.maxPixelRatio).toBe(1);
    expect(tuned.gtao).toBe(true);
    expect(qualityShadowSize('ultra', { shadowMapSize: 2048 })).toBe(2048);
    expect(qualityShadowSize('high', { shadowMapSize: 2048 })).toBe(TUNING_CONFIG.pbr.shadowMapSizeHigh);
    for (const q of ['low', 'medium', 'high'] as const) {
      expect(resolveRenderProfile(q, undefined, undefined, { shadowMapSize: 2048, volumetric: false, maxPixelRatio: 1 }))
        .toEqual(resolveRenderProfile(q));
    }
    const modals = read('src/app/Modals.tsx');
    expect(modals).toContain("settings.quality === 'ultra'");
    expect(modals).toContain('<span className="field-label">Resolution Scale</span>');
    expect(modals).toContain('matches your screen pixel density, including Retina displays');
    expect(modals).toContain('1.0x (default)');
    expect(modals).toContain('half-res ambient occlusion');
    expect(modals).not.toContain('Native Resolution Scale');
    expect(modals).toContain('Shadow Resolution');
    expect(modals).toContain('Volumetric Effects');
    expect(modals).toContain('ULTRA_RESOLUTION_OPTIONS');
    expect(modals).toContain('ULTRA_SHADOW_OPTIONS');
    const storage = read('src/app/storage.ts');
    expect(storage).toContain('ultraResolutionScale');
    expect(storage).toContain('ultraShadowResolution');
    expect(storage).toContain('ultraVolumetrics');
  });

  it('sanitizes saved Ultra toggle values and keeps defaults for bad data', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const store: Record<string, string> = {
      'black-umbra-settings-v1': JSON.stringify({
        quality: 'ultra',
        ultraResolutionScale: 1.26,
        ultraShadowResolution: 5000,
        ultraVolumetrics: false,
      }),
    };
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => store[k] ?? null,
          setItem: (k: string, v: string) => { store[k] = v; },
        },
      },
    });
    try {
      const loaded = loadSettings();
      expect(loaded.quality).toBe('ultra');
      expect(loaded.ultraResolutionScale).toBe(1.25);
      expect(loaded.ultraShadowResolution).toBe(4096);
      expect(loaded.ultraVolumetrics).toBe(false);
      store['black-umbra-settings-v1'] = JSON.stringify({ quality: 'ultra', ultraResolutionScale: 'bad', ultraShadowResolution: 100, ultraVolumetrics: 'no' });
      const fallback = loadSettings();
      expect(fallback.ultraResolutionScale).toBe(1);
      expect(fallback.ultraShadowResolution).toBe(2048);
      expect(fallback.ultraVolumetrics).toBe(true);
    } finally {
      if (original) Object.defineProperty(globalThis, 'window', original);
      else delete (globalThis as unknown as { window?: unknown }).window;
    }
  });

  it('measures ultra texture and shadow memory per arena and stays within budget', () => {
    const reports = BUILTIN_MAPS.map((m) => estimateArenaMemory(m));
    for (const r of reports) {
      expect(r.shadowMapSizes).toEqual([4096, 2048]);
      expect(r.shadowBytes).toBe(160 * MIB);
      expect(r.surfaceKinds.length).toBeGreaterThanOrEqual(4);
      expect(r.surfaceKinds.length).toBeLessThanOrEqual(5);
      expect(r.textureBytes).toBeLessThanOrEqual(98 * MIB);
      expect(r.aoBytes).toBe(r.surfaceKinds.length * mipmappedTextureBytes(512));
      expect(r.aoTexels).toBe(r.surfaceKinds.length * 512 * 512);
    }
    expect(reports.find((r) => r.id === 'umbra_basin')?.surfaceKinds).toEqual(['crate', 'ground', 'metal', 'rock', 'stone']);
    expect(reports.find((r) => r.id === 'frostline')?.surfaceKinds).toEqual(['crate', 'ice', 'metal', 'snow', 'stone']);
    expect(reports.find((r) => r.id === 'umbra_depths')?.surfaceKinds).toEqual(['ground', 'metal', 'rock', 'stone']);
    // Half-res AO saves 4 MiB per surface compared with a full 1024px AO map.
    expect(mipmappedTextureBytes(1024) - mipmappedTextureBytes(512)).toBe(4 * MIB);
    // The 2048 shadow toggle cuts shadow memory to 40 MiB (2048 + 1024 cascade).
    expect(estimateArenaMemory(BUILTIN_MAPS[0], { shadowMapSize: 2048 }).shadowBytes).toBe(40 * MIB);
    // Low overrides keep the World clamps: 256 sun map plus the 512 floor cascade.
    const lowShadow = estimateArenaMemory(BUILTIN_MAPS[0], { shadowMapSize: 256 });
    expect(lowShadow.shadowMapSizes).toEqual([256, 512]);
    expect(lowShadow.shadowBytes).toBe(2.5 * MIB);
    // Forge has no rock texture and its ground has no metalness map.
    const forge = estimateArenaMemory({
      id: 'forge_test',
      name: 'Forge Test',
      theme: 'forge',
      colliders: [],
      ramps: [],
    } as unknown as (typeof BUILTIN_MAPS)[number]);
    expect(forge.surfaceKinds).toEqual(['ground', 'metal', 'stone']);
    expect(forge.textureBytes).toBe(10 * mipmappedTextureBytes(1024) + 3 * mipmappedTextureBytes(512));
  });

  it('adds shell bounce sounds, per-vehicle scorch and wet-dock water splashes', () => {
    const audio = read('src/game/audio.ts');
    expect(audio).toContain('shellBounceAt(x: number, y: number, z: number, nowMs: number)');
    expect(audio).toContain('synthShellBounce');
    expect(audio).toContain('lastShellBounceAt');
    const ballistics = read('src/game/ballistics.ts');
    expect(ballistics).toContain('onShellBounce');
    expect(ballistics).toContain('this.onShellBounce?.(s.x, s.y, s.z);');
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('this.ballistics.onShellBounce = (x, y, z) => {');
    expect(engine).toContain('this.audio.shellBounceAt(x, y, z, performance.now());');
    expect(engine).toContain("const wetDock = mapId === 'harbor_zero'");
    expect(engine).toContain("wetDock && y < 0.75 ? 'water'");
    expect(engine).toContain('r.model.scorch.visible = scorchAmt > 0.02;');
    const models = read('src/game/models.ts');
    expect(models).toContain('function createVehicleScorch(');
    expect(models).toContain('scorchMats');
    expect(models).toContain("createVehicleScorch(f, group, 'raider')");
    expect(models).toContain("createVehicleScorch(f, group, 'goliath')");
    expect(models).toContain("createVehicleScorch(f, group, 'prowler')");
    expect(models).toContain("createVehicleScorch(f, group, 'skybike')");
    const effects = read('src/game/effects.ts');
    expect(effects).toContain('const heavy = this.ultra ? 14 : this.high ? 11 : 7;');
    expect(effects).toContain('expanding ripple ring');
  });

  it('adds animated afterburner heat-shimmer cones on vehicle boost', () => {
    const effects = read('src/game/effects.ts');
    expect(effects).toContain('interface BoostCone {');
    expect(effects).toContain('attachBoostCone(');
    expect(effects).toContain('setBoostCone(vehicleId: string, active: boolean');
    expect(effects).toContain('detachBoostCones(vehicleId: string)');
    expect(effects).toContain('BOOST_HEAT_VERT');
    expect(effects).toContain('BOOST_HEAT_FRAG');
    expect(effects).toContain('transparent: true,');
    expect(effects).toContain('depthWrite: false,');
    expect(effects).toContain('c.mesh.visible = on;');
    expect(effects).toContain('c.mesh.rotation.z = Math.sin(this.time * 21 + c.phase) * 0.045;');
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('const BOOST_CONE_SPECS:');
    expect(engine).toContain('this.fx?.attachBoostCone(`${v.id}:${i}`, v.id, model.group');
    expect(engine).toContain('this.fx?.setBoostCone(r.id, boostingNow, 0.45 + boost * 0.8);');
    expect(engine).toContain('this.fx?.detachBoostCones(id);');
  });
});
