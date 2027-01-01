import type { MapDef } from '../../../shared/types';
import { resolveRenderProfile, type RenderOverrides } from './renderQuality';
import { ULTRA_SURFACE_SIZE, ultraAoResolution, type SurfaceKind } from '../textures';

/**
 * Ultra GPU memory estimator for world textures and shadow maps. Values are
 * estimates: drivers may pad row alignment, and transient canvas/upload buffers
 * are not included.
 */
export const MIB = 1024 * 1024;

/** RGBA8 texture with a full mip chain (4/3x base). */
const RGBA_BYTES = 4;
const MIP_FACTOR = 4 / 3;
/** Shadow map colour target (RGBA8) plus a 24-bit depth buffer. */
const SHADOW_BYTES_PER_PIXEL = 8;

export function mipmappedTextureBytes(size: number): number {
  return Math.round(size * size * RGBA_BYTES * MIP_FACTOR);
}

/**
 * World binds metalnessMap only when the material metalness is at least 0.4.
 * That is true for metal materials (0.78+) and crates (0.45). Citadel ground
 * (0.3), ice ramps (0.04) and tunnel ribs (0.1) never bind it, so skip it.
 */
function hasBoundMetalnessMap(kind: SurfaceKind): boolean {
  return kind === 'metal' || kind === 'crate';
}

/** Surface kinds that World requests from TextureKit for an arena. */
function arenaSurfaceKinds(map: Pick<MapDef, 'theme' | 'colliders' | 'ramps'>): SurfaceKind[] {
  const theme = map.theme;
  const kinds = new Set<SurfaceKind>();
  // Ground, exterior, tunnel and structure materials per theme.
  if (theme === 'frost') kinds.add('snow');
  else kinds.add('ground');
  kinds.add('stone');
  kinds.add('metal');
  // Only canyon exteriors (and rock colliders) use the rock texture.
  if (theme === 'canyon') kinds.add('rock');
  for (const c of map.colliders) {
    if (c.style === 'crate') kinds.add('crate');
    else if (c.style === 'rock') kinds.add('rock');
  }
  for (const r of map.ramps ?? []) {
    // Ice colliders use a plain physical material, but ice ramps use the ice texture.
    const style = r.style ?? (theme === 'frost' ? 'ice' : theme === 'canyon' ? 'stone' : 'metal');
    if (style === 'ice') kinds.add('ice');
  }
  return Array.from(kinds).sort();
}

export interface ArenaMemoryReport {
  id: string;
  surfaceKinds: SurfaceKind[];
  /** World material textures, including AO and mips. */
  textureBytes: number;
  /** AO subset of textureBytes. */
  aoBytes: number;
  /** Number of AO pixels baked at startup. */
  aoTexels: number;
  /** Sun map plus near cascade map. */
  shadowBytes: number;
  shadowMapSizes: number[];
}

/** Estimates steady-state ultra VRAM per arena (1024px surface maps, 512px AO, 4096 shadows). */
export function estimateArenaMemory(map: MapDef, overrides?: RenderOverrides): ArenaMemoryReport {
  const surfaceResolution = ULTRA_SURFACE_SIZE;
  const aoResolution = ultraAoResolution(surfaceResolution);
  const surfaceBytes = mipmappedTextureBytes(surfaceResolution);
  const aoBytesEach = mipmappedTextureBytes(aoResolution);
  const kinds = arenaSurfaceKinds(map);

  let textureBytes = 0;
  let aoBytes = 0;
  let aoTexels = 0;
  for (const kind of kinds) {
    // colour + normal + roughness, plus AO and optional metalness.
    let bytes = surfaceBytes * 3 + aoBytesEach;
    if (hasBoundMetalnessMap(kind)) bytes += surfaceBytes;
    textureBytes += bytes;
    aoBytes += aoBytesEach;
    aoTexels += aoResolution * aoResolution;
  }

  const profile = resolveRenderProfile('ultra', undefined, undefined, overrides);
  // Match World's qualityShadowSize clamp for valid numeric overrides.
  const requested = overrides?.shadowMapSize;
  const shadowSize = requested !== undefined && Number.isFinite(requested)
    ? Math.max(256, Math.min(8192, Math.round(requested)))
    : profile.shadowMapSize;
  const shadowMapSizes: number[] = [shadowSize];
  if (profile.cascadeShadows) {
    // Matches World's near-cascade clamp.
    shadowMapSizes.push(Math.max(512, Math.min(2048, Math.round(shadowSize * 0.5))));
  }
  let shadowBytes = 0;
  for (const size of shadowMapSizes) shadowBytes += size * size * SHADOW_BYTES_PER_PIXEL;

  return {
    id: map.id,
    surfaceKinds: kinds,
    textureBytes,
    aoBytes,
    aoTexels,
    shadowBytes,
    shadowMapSizes,
  };
}
