import { describe, expect, it, afterEach } from 'vitest';
import * as THREE from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { TUNING_CONFIG, TUNING_DEFAULTS, getTuningValue, resetTuning, setTuningValue } from '../shared/tuning';
import { ambientParticleBudget, resolveRenderProfile } from '../src/game/pbr/renderQuality';
import { excludeEffectsFromGtaoDepthPass, shouldExcludeFromGtaoDepth } from '../src/game/postfx';

afterEach(() => resetTuning());

const finitePositive = (v: unknown): boolean => typeof v === 'number' && Number.isFinite(v) && v > 0;

describe('render quality profiles', () => {
  it('low quality stays direct with no post-processing passes or effects', () => {
    const p = resolveRenderProfile('low');
    expect(p.direct).toBe(true);
    expect(p.postfx).toBe(false);
    expect(p.bloom).toBe(false);
    expect(p.grade).toBe(false);
    expect(p.fxaa).toBe(false);
    expect(p.gtao).toBe(false);
    expect(p.ssr).toBe(false);
    expect(p.cascadeShadows).toBe(false);
    expect(p.volumetricShafts).toBe(0);
    expect(p.dustMotes).toBe(0);
    expect(p.maxPixelRatio).toBe(1);
    expect(p.maxDynamicLights).toBeLessThanOrEqual(3);
  });

  it('medium quality enables the composer but keeps expensive passes off', () => {
    const p = resolveRenderProfile('medium');
    expect(p.direct).toBe(false);
    expect(p.postfx).toBe(true);
    expect(p.bloom).toBe(true);
    expect(p.grade).toBe(true);
    expect(p.fxaa).toBe(false);
    expect(p.gtao).toBe(false);
    expect(p.ssr).toBe(false);
    expect(p.cascadeShadows).toBe(false);
    expect(p.volumetricShafts).toBeGreaterThan(0);
    expect(p.volumetricShafts).toBeLessThanOrEqual(2);
    expect(p.dustMotes).toBe(0);
    expect(p.maxPixelRatio).toBeLessThanOrEqual(1.35);
    expect(p.shadowMapSize).toBe(TUNING_CONFIG.pbr.shadowMapSizeMedium);
  });

  it('high quality enables GTAO, SSR, FXAA and cascaded shadows by default', () => {
    const p = resolveRenderProfile('high');
    expect(p.direct).toBe(false);
    expect(p.bloom && p.grade && p.fxaa).toBe(true);
    expect(p.gtao).toBe(true);
    expect(p.ssr).toBe(true);
    expect(p.cascadeShadows).toBe(true);
    expect(p.volumetricShafts).toBe(4);
    expect(p.dustMotes).toBeGreaterThan(0);
    expect(p.dustMotes).toBeLessThanOrEqual(160);
    expect(p.gtaoSamples).toBeGreaterThanOrEqual(4);
    expect(p.gtaoSamples).toBeLessThanOrEqual(24);
    expect(p.gtaoScale).toBeGreaterThanOrEqual(0.5);
    expect(p.gtaoScale).toBeLessThanOrEqual(1);
    expect(p.ssrStrength).toBeGreaterThan(0);
    expect(p.ssrStrength).toBeLessThanOrEqual(1);
    expect(p.shadowMapSize).toBe(TUNING_CONFIG.pbr.shadowMapSizeHigh);
    expect(p.maxDynamicLights).toBe(5);
    expect(p.maxPixelRatio).toBeLessThanOrEqual(1.75);
  });

  it('respects live toggles for GTAO, SSR and particle budgets', () => {
    expect(setTuningValue('postfx.ssao.enabledHigh', false)).toBe(true);
    expect(setTuningValue('postfx.ssr.enabledHigh', false)).toBe(true);
    expect(setTuningValue('postfx.volumetricFog.dustMotes', 0.5)).toBe(true);
    const p = resolveRenderProfile('high');
    expect(p.gtao).toBe(false);
    expect(p.ssr).toBe(false);
    expect(p.ssrStrength).toBe(0);
    expect(p.dustMotes).toBeLessThan(96);
    expect(p.dustMotes).toBeGreaterThan(0);
    // Low tier never picks up high-only toggles.
    expect(setTuningValue('postfx.ssao.enabledHigh', true)).toBe(true);
    expect(resolveRenderProfile('low').gtao).toBe(false);
  });

  it('caps ambient particle budgets across quality tiers', () => {
    expect(ambientParticleBudget('low', 0)).toBe(80);
    expect(ambientParticleBudget('medium', 0)).toBe(140);
    const highDefault = ambientParticleBudget('high', 96);
    expect(highDefault).toBeGreaterThanOrEqual(180);
    expect(highDefault).toBeLessThanOrEqual(360);
    const highExtreme = ambientParticleBudget('high', 100000);
    expect(highExtreme).toBeLessThanOrEqual(360);
  });

  it('rejects wrong types and nonexistent tuning paths', () => {
    expect(setTuningValue('postfx.exposure', 'bright')).toBe(false);
    expect(setTuningValue('postfx.exposure', Number.NaN)).toBe(false);
    expect(setTuningValue('postfx.missing.path', 1)).toBe(false);
    expect(setTuningValue('postfx.exposure', 1.4)).toBe(true);
    expect(getTuningValue('postfx.exposure')).toBe(1.4);
    expect(TUNING_CONFIG.postfx.exposure).toBe(1.4);
  });
});

describe('GTAO effect exclusion', () => {
  it('keeps sprites and transparent or blended FX meshes out of the depth prepass', () => {
    expect(shouldExcludeFromGtaoDepth({ isSprite: true })).toBe(true);
    expect(shouldExcludeFromGtaoDepth({ isMesh: true, material: { transparent: true } })).toBe(true);
    expect(shouldExcludeFromGtaoDepth({ isMesh: true, material: { blending: THREE.AdditiveBlending } })).toBe(true);
    expect(shouldExcludeFromGtaoDepth({ isMesh: true, material: { depthWrite: false } })).toBe(true);
    expect(shouldExcludeFromGtaoDepth({ isMesh: true, material: [{ transparent: false }, { transparent: true }] })).toBe(true);
    expect(shouldExcludeFromGtaoDepth({ isMesh: true, material: { transparent: false, blending: THREE.NormalBlending, depthWrite: true } })).toBe(false);
    expect(shouldExcludeFromGtaoDepth({ isMesh: true, material: [{ transparent: false, blending: THREE.NormalBlending, depthWrite: true }] })).toBe(false);
    expect(shouldExcludeFromGtaoDepth({ isMesh: false })).toBe(false);
  });

  it('hides effect objects from the GTAO depth pass and restores them afterwards', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
    const pass = new GTAOPass(scene, camera, 16, 16);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial());
    const solid = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    scene.add(sprite, solid);
    excludeEffectsFromGtaoDepthPass(pass, scene);
    const internals = pass as unknown as { _overrideVisibility: () => void; _restoreVisibility: () => void };
    internals._overrideVisibility();
    expect(sprite.visible).toBe(false);
    expect(solid.visible).toBe(true);
    internals._restoreVisibility();
    expect(sprite.visible).toBe(true);
    pass.dispose();
  });
});

describe('post-processing and PBR tuning ranges', () => {
  it('has finite, positive values for every render knob', () => {
    const pf = TUNING_CONFIG.postfx;
    expect(pf.toneMapping).toBe('aces');
    expect(pf.exposure).toBeGreaterThan(0.5);
    expect(pf.exposure).toBeLessThan(2);
    for (const v of Object.values(pf.bloom)) expect(finitePositive(v)).toBe(true);
    for (const v of Object.values(pf.grade)) expect(finitePositive(v)).toBe(true);
    expect(finitePositive(pf.ssao.radius)).toBe(true);
    expect(finitePositive(pf.ssao.thickness)).toBe(true);
    expect(finitePositive(pf.ssao.intensity)).toBe(true);
    expect(pf.ssao.samples).toBeGreaterThanOrEqual(4);
    expect(pf.ssr.opacity).toBeGreaterThanOrEqual(0);
    expect(pf.ssr.opacity).toBeLessThanOrEqual(1);
    expect(pf.ssr.resolutionScale).toBeGreaterThan(0);
    expect(pf.ssr.resolutionScale).toBeLessThanOrEqual(1);
    expect(pf.volumetricFog.densityScale).toBeGreaterThan(0);
    expect(pf.volumetricFog.dustMotes).toBeGreaterThan(0);
    expect(finitePositive(pf.emp.distortion)).toBe(true);
    expect(finitePositive(pf.emp.chroma)).toBe(true);
    expect(finitePositive(pf.shieldFlare.intensity)).toBe(true);
    expect(finitePositive(pf.cameraPunch.decay)).toBe(true);

    const pbr = TUNING_CONFIG.pbr;
    expect(finitePositive(pbr.envIntensity)).toBe(true);
    expect(finitePositive(pbr.metalEnvIntensity)).toBe(true);
    expect(pbr.armorMetalness).toBeGreaterThan(0.2);
    expect(pbr.armorMetalness).toBeLessThanOrEqual(1);
    expect(pbr.armorRoughness).toBeGreaterThan(0);
    expect(pbr.armorRoughness).toBeLessThan(1);
    expect(pbr.visorRoughness).toBeLessThan(0.2);
    expect(pbr.concreteRoughness).toBeGreaterThan(0.6);
    expect(pbr.contactShadowOpacity).toBeGreaterThan(0);
    expect(pbr.contactShadowOpacity).toBeLessThanOrEqual(1);
    expect(pbr.shadowMapSizeHigh).toBeGreaterThanOrEqual(pbr.shadowMapSizeMedium);
    expect(pbr.shadowMapSizeMedium).toBeGreaterThanOrEqual(pbr.shadowMapSizeLow);
  });

  it('restores defaults after live edits', () => {
    expect(setTuningValue('postfx.grade.contrast', 1.3)).toBe(true);
    resetTuning();
    expect(TUNING_CONFIG.postfx.grade.contrast).toBe(TUNING_DEFAULTS.postfx.grade.contrast);
  });
});
