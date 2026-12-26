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

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * Maps a quality tier plus live tuning to concrete pass and budget decisions.
 * `low` never enables any composer pass or effect that needs a render target.
 */
export function resolveRenderProfile(
  quality: Quality,
  postfx: PostFXTuning = TUNING_CONFIG.postfx,
  pbr: PBRTuning = TUNING_CONFIG.pbr,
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

  const high = quality === 'high';
  const ssrOn = high && Boolean(postfx.ssr.enabledHigh);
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
    volumetricShafts: high ? 4 : 2,
    dustMotes: high ? Math.round(96 * clamp(postfx.volumetricFog.dustMotes, 0, 2)) : 0,
    shadowMapSize: Math.max(256, Math.round(high ? pbr.shadowMapSizeHigh : pbr.shadowMapSizeMedium)),
    maxPixelRatio: high ? 1.75 : 1.35,
    maxDynamicLights: high ? 5 : 4,
    gtaoSamples: high ? Math.max(4, Math.min(24, Math.round(postfx.ssao.samples))) : 0,
    gtaoScale: high ? 0.75 : 0,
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
  return Math.max(180, Math.min(360, 220 + Math.round(dustMotes * 0.5)));
}
