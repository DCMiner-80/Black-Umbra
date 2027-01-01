import type { Quality } from '../../../shared/types';
import { TUNING_CONFIG, type PBRTuning, type PostFXTuning } from '../../../shared/tuning';

/** Resolved render feature set for one quality tier. Pure and Node-testable. */
export interface RenderProfile {
  quality: Quality;
  /** True when the engine draws straight to the canvas with no composer. */
  direct: boolean;
  postfx: boolean;
  bloom: boolean;
  grade: boolean;
  fxaa: boolean;
  gtao: boolean;
  /** Screen-space reflection approximation in the grade pass. */
  ssr: boolean;
  /** Secondary soft shadow map / tighter near shadow cascade. */
  cascadeShadows: boolean;
  /** Frames between shadow map refreshes. Ultra refreshes every frame. */
  shadowCadence: number;
  /** Lowest dynamic resolution scale allowed for this tier. Ultra stays at native 1.0. */
  minRenderScale: number;
  /** Equirectangular PMREM source width in pixels. */
  environmentResolution: number;
  /** Bloom render-target scale relative to the composer size. */
  bloomScale: number;
  /** True on the GPU Showcase tier, which unlocks the full filmic stack. */
  ultra: boolean;
  /** Lens flare / anamorphic streaks in the film grade pass. */
  lensFlare: boolean;
  volumetricShafts: number;
  dustMotes: number;
  shadowMapSize: number;
  maxPixelRatio: number;
  maxDynamicLights: number;
  gtaoSamples: number;
  gtaoScale: number;
  ssrStrength: number;
  fogDensityScale: number;
  envIntensity: number;
  metalEnvIntensity: number;
}

/** Optional Ultra-only overrides from the Settings toggles. Lower tiers ignore these. */
export interface RenderOverrides {
  /** Ultra directional shadow map size in pixels. */
  shadowMapSize?: number;
  /** Ultra volumetric shafts, dust motes and ground fog toggle. */
  volumetric?: boolean;
  /** Ultra internal pixel ratio scale relative to device pixels (1.0 to 1.5). */
  maxPixelRatio?: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Ultra pixel ratio relative to device pixels. 1.0x equals the screen's native
 * pixel density (sharp on Retina); 1.25x and 1.5x supersample beyond it.
 */
export function ultraPixelRatio(scale: number, dpr: number): number {
  const s = clamp(Number.isFinite(scale) ? scale : 1.5, 1, 1.5);
  const d = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  return Math.max(1, d * s);
}

/**
 * Maps a quality tier plus live tuning to concrete pass and budget decisions.
 * `low` never enables any composer pass or effect that needs a render target.
 * `overrides` only affects the ultra tier; low, medium and high stay fixed.
 */
export function resolveRenderProfile(
  quality: Quality,
  postfx: PostFXTuning = TUNING_CONFIG.postfx,
  pbr: PBRTuning = TUNING_CONFIG.pbr,
  overrides?: RenderOverrides,
): RenderProfile {
  if (quality === 'low') {
    return {
      quality,
      direct: true,
      postfx: false,
      bloom: false,
      grade: false,
      fxaa: false,
      gtao: false,
      ssr: false,
      cascadeShadows: false,
      shadowCadence: 2,
      minRenderScale: 0.65,
      environmentResolution: 512,
      bloomScale: 0.5,
      ultra: false,
      lensFlare: false,
      volumetricShafts: 0,
      dustMotes: 0,
      shadowMapSize: Math.max(256, Math.round(pbr.shadowMapSizeLow)),
      maxPixelRatio: 1,
      maxDynamicLights: 3,
      gtaoSamples: 0,
      gtaoScale: 0,
      ssrStrength: 0,
      fogDensityScale: 0.65,
      envIntensity: Math.min(0.5, pbr.envIntensity),
      metalEnvIntensity: Math.min(0.9, pbr.metalEnvIntensity),
    };
  }

  const ultra = String(quality) === 'ultra';
  const high = quality === 'high' || ultra;
  const ssrOn = high && Boolean(postfx.ssr.enabledHigh);
  if (ultra) {
    const volumetric = overrides?.volumetric !== false;
    const shadowSize = overrides?.shadowMapSize !== undefined
      ? clamp(Math.round(overrides.shadowMapSize), 512, 8192)
      : Math.max(256, Math.round(pbr.shadowMapSizeUltra));
    // Default to 1.0x device pixels: sharp on Retina and far lighter than 1.5x supersampling.
    const pixelCap = overrides?.maxPixelRatio !== undefined
      ? clamp(overrides.maxPixelRatio, 1, 1.5)
      : 1;
    return {
      quality,
      direct: false,
      postfx: true,
      bloom: true,
      grade: true,
      fxaa: true,
      gtao: Boolean(postfx.ssao.enabledHigh),
      ssr: ssrOn,
      cascadeShadows: true,
      shadowCadence: 1,
      minRenderScale: 1.0,
      environmentResolution: 2048,
      bloomScale: 1.0,
      ultra: true,
      lensFlare: true,
      volumetricShafts: volumetric ? 6 : 0,
      dustMotes: volumetric ? Math.round(160 * clamp(postfx.volumetricFog.dustMotes, 0, 2)) : 0,
      shadowMapSize: shadowSize,
      maxPixelRatio: pixelCap,
      maxDynamicLights: 8,
      gtaoSamples: Math.max(12, Math.min(24, Math.round(postfx.ssao.samples * 2.5))),
      gtaoScale: 1.0,
      ssrStrength: ssrOn ? clamp(postfx.ssr.opacity * 1.25, 0, 1) : 0,
      fogDensityScale: clamp(postfx.volumetricFog.densityScale, 0, 3),
      envIntensity: Math.max(0, pbr.envIntensity),
      metalEnvIntensity: Math.max(0, pbr.metalEnvIntensity * 1.08),
    };
  }
  return {
    quality,
    direct: false,
    postfx: true,
    bloom: true,
    grade: true,
    fxaa: high,
    gtao: high && Boolean(postfx.ssao.enabledHigh),
    ssr: ssrOn,
    cascadeShadows: high,
    shadowCadence: 2,
    minRenderScale: 0.65,
    environmentResolution: 1024,
    bloomScale: 0.5,
    ultra: false,
    lensFlare: false,
    volumetricShafts: high ? 4 : 2,
    dustMotes: high ? Math.round(96 * clamp(postfx.volumetricFog.dustMotes, 0, 2)) : 0,
    shadowMapSize: Math.max(256, Math.round(high ? pbr.shadowMapSizeHigh : pbr.shadowMapSizeMedium)),
    maxPixelRatio: high ? 1.25 : 1.0,
    maxDynamicLights: high ? 5 : 4,
    gtaoSamples: high ? Math.max(4, Math.min(24, Math.round(postfx.ssao.samples))) : 0,
    gtaoScale: high ? 0.5 : 0,
    ssrStrength: ssrOn ? clamp(postfx.ssr.opacity, 0, 1) : 0,
    fogDensityScale: clamp(postfx.volumetricFog.densityScale, 0, 3),
    envIntensity: Math.max(0, pbr.envIntensity),
    metalEnvIntensity: Math.max(0, pbr.metalEnvIntensity),
  };
}

/** Bounded particle budget for world atmosphere by quality tier. */
export function ambientParticleBudget(quality: Quality, dustMotes: number): number {
  if (quality === 'low') return 80;
  if (quality === 'medium') return 140;
  if (String(quality) === 'ultra') return Math.max(300, Math.min(480, 340 + Math.round(dustMotes * 0.5)));
  return Math.max(180, Math.min(360, 220 + Math.round(dustMotes * 0.5)));
}
