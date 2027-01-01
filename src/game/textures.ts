/**
 * Procedural PBR-ish texture kit for BLACK UMBRA.
 *
 * Every surface is generated on a 2D canvas at runtime (no external images, no
 * network) and cached per (kind, theme, variant, repeat, seed). Each surface
 * provides an sRGB colour map, a grayscale bump/height map, a grayscale
 * roughness map and, for metals, a grayscale metalness map.
 *
 * Usage:
 *   const kit = new TextureKit('world');
 *   const rock = kit.surface('rock', 'canyon', { repeat: 1 });
 *   new THREE.MeshStandardMaterial({ map: rock.map, bumpMap: rock.bumpMap, bumpScale: 0.6, roughnessMap: rock.roughnessMap, roughness: 1 });
 *   ...
 *   kit.dispose();
 *
 * Note: Three.js multiplies material.roughness by the roughness map and
 * material.metalness by the metalness map. Set material.roughness = 1 and
 * material.metalness = 1 when you attach those maps.
 */
import * as THREE from 'three';
import type { MapTheme, Quality } from '../../shared/types';

export type SurfaceKind =
  | 'rock'
  | 'ground'
  | 'metal'
  | 'crate'
  | 'stone'
  | 'snow'
  | 'ice'
  | 'grate'
  | 'armor';

export interface SurfaceSet {
  /** sRGB colour map. */
  map: THREE.CanvasTexture;
  /** Grayscale height map for use as bumpMap. */
  bumpMap: THREE.CanvasTexture;
  /** Grayscale roughness map. */
  roughnessMap?: THREE.CanvasTexture;
  /** Grayscale metalness map. */
  metalnessMap?: THREE.CanvasTexture;
  /** Tangent-space normal map derived from the height map with a seamless Sobel filter. */
  normalMap: THREE.CanvasTexture;
  /** Grayscale ambient-occlusion map derived from height cavities. */
  aoMap?: THREE.CanvasTexture;
}

/** Ultra world surfaces default to 1024px colour/normal/roughness maps. */
export const ULTRA_SURFACE_SIZE = 1024;
/** Ultra ambient-occlusion maps are low-frequency, so they are capped at 512px. */
export const ULTRA_AO_MAX = 512;

/** Half-resolution AO (capped at 512px) cuts AO memory by 75% and build work by 4x. */
export function ultraAoResolution(surfaceResolution: number): number {
  const res = Number.isFinite(surfaceResolution) && surfaceResolution > 0 ? surfaceResolution : ULTRA_SURFACE_SIZE;
  return Math.max(128, Math.min(ULTRA_AO_MAX, Math.round(res / 2)));
}

export interface SurfaceOptions {
  /** Tiling repeat baked into the cached textures. Default 1. */
  repeat?: number;
  seed?: number;
  variant?: string;
  /** Explicit pixel resolution (128–2048). Ultra defaults to ULTRA_SURFACE_SIZE when omitted. */
  resolution?: number;
}

/** Target resolution for the surface currently being built. 0 keeps each builder's native size. */
let activeSurfaceTarget = 0;

function layerSize(base: number): number {
  return activeSurfaceTarget > 0 ? activeSurfaceTarget : base;
}

// Normal-map strength per surface kind. Metals and armor get crisp bevels; ground stays subtle.
const NORMAL_STRENGTH: Partial<Record<SurfaceKind, number>> = {
  ground: 1.5,
  rock: 3.1,
  metal: 2.4,
  crate: 2.2,
  stone: 2.0,
  snow: 1.2,
  ice: 1.6,
  grate: 2.8,
  armor: 2.6,
};

/**
 * Converts a seamless grayscale height canvas into an OpenGL-style tangent-space
 * normal map. Runs once per cached surface so materials can attach normalMap
 * instead of relying on screen-space bump derivatives.
 */
function heightToNormalCanvas(height: HTMLCanvasElement, strength: number): HTMLCanvasElement {
  const w = height.width;
  const h = height.height;
  const srcCtx = height.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('2D canvas is not available');
  const src = srcCtx.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d');
  if (!outCtx) throw new Error('2D canvas is not available');
  const img = outCtx.createImageData(w, h);
  const dst = img.data;
  const idx = (x: number, y: number): number => (y * w + x) * 4;
  for (let y = 0; y < h; y++) {
    const yUp = y === 0 ? h - 1 : y - 1;
    const yDn = y === h - 1 ? 0 : y + 1;
    for (let x = 0; x < w; x++) {
      const xL = x === 0 ? w - 1 : x - 1;
      const xR = x === w - 1 ? 0 : x + 1;
      const tl = src[idx(xL, yUp)] / 255;
      const t = src[idx(x, yUp)] / 255;
      const tr = src[idx(xR, yUp)] / 255;
      const l = src[idx(xL, y)] / 255;
      const r = src[idx(xR, y)] / 255;
      const bl = src[idx(xL, yDn)] / 255;
      const b = src[idx(x, yDn)] / 255;
      const br = src[idx(xR, yDn)] / 255;
      // Sobel gradients. Canvas Y grows downward while normal-map green points up,
      // so the vertical slope is negated to keep bevels lit from above.
      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const i = (y * w + x) * 4;
      dst[i] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[i + 3] = 255;
    }
  }
  outCtx.putImageData(img, 0, 0);
  return out;
}

/**
 * Screen-space ambient-occlusion approximation baked from the height map.
 * Darkens pixels that sit below surrounding height samples so crevices read
 * deeper without a runtime AO pass on world geometry.
 */
function heightToAoCanvas(
  height: HTMLCanvasElement,
  radius: number,
  strength: number,
  targetSize = height.width,
): HTMLCanvasElement {
  const srcW = height.width;
  const srcH = height.height;
  // Build AO at targetSize, sampling the full-res height map with wrapped source
  // offsets. This keeps the same cavity radius and seams while skipping pixels.
  const requested = Number.isFinite(targetSize) ? Math.round(targetSize) : srcW;
  const scale = Math.min(1, Math.max(8, requested) / Math.max(srcW, srcH));
  const w = Math.max(8, Math.round(srcW * scale));
  const h = Math.max(8, Math.round(srcH * scale));
  const stepX = srcW / w;
  const stepY = srcH / h;
  const srcCtx = height.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('2D canvas is not available');
  const src = srcCtx.getImageData(0, 0, srcW, srcH).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d');
  if (!outCtx) throw new Error('2D canvas is not available');
  const img = outCtx.createImageData(w, h);
  const dst = img.data;
  const r1 = Math.max(1, Math.round(radius));
  const r2 = r1 * 2;
  const offsets: [number, number][] = [
    [r1, 0], [-r1, 0], [0, r1], [0, -r1],
    [r1, r1], [-r1, r1], [r1, -r1], [-r1, -r1],
    [r2, 0], [-r2, 0], [0, r2], [0, -r2],
  ];
  for (let y = 0; y < h; y++) {
    const sy0 = Math.min(srcH - 1, Math.floor(y * stepY));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.min(srcW - 1, Math.floor(x * stepX));
      const ci = (sy0 * srcW + sx0) * 4;
      const di = (y * w + x) * 4;
      const center = src[ci] / 255;
      let occ = 0;
      for (let o = 0; o < offsets.length; o++) {
        const sx = (sx0 + offsets[o][0] + srcW) % srcW;
        const sy = (sy0 + offsets[o][1] + srcH) % srcH;
        const sample = src[(sy * srcW + sx) * 4] / 255;
        const dh = sample - center;
        if (dh > 0) occ += dh;
      }
      const ao = Math.max(0, Math.min(1, 1 - (occ / offsets.length) * strength));
      const v = Math.round(ao * 255);
      dst[di] = v;
      dst[di + 1] = v;
      dst[di + 2] = v;
      dst[di + 3] = 255;
    }
  }
  outCtx.putImageData(img, 0, 0);
  return out;
}

/**
 * Ultra-only material decorations layered on top of the base procedural build:
 * wet dockyard puddles (citadel/Harbor Zero), crystalline ice veins (frost),
 * and molten smelter seams (canyon/Cinder Reach and forge). All deterministic.
 */
function decorateUltraBuffers(kind: SurfaceKind, theme: MapTheme, buffers: SurfaceBuffers, seed: number): void {
  try {
    const colCtx = buffers.color.getContext('2d');
    const roughCtx = buffers.rough.getContext('2d');
    const size = buffers.color.width;
    if (!colCtx || !roughCtx) return;
    const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    if ((theme === 'citadel' || theme === 'forge') && (kind === 'ground' || kind === 'stone')) {
      // Wet dockyard asphalt: low-roughness puddles catch sky IBL speculars.
      const puddles = Math.round(8 + rng() * 6);
      for (let i = 0; i < puddles; i++) {
        const px = rng() * size;
        const py = rng() * size;
        const pr = size * (0.035 + rng() * 0.05);
        const g = roughCtx.createRadialGradient(px, py, pr * 0.1, px, py, pr);
        g.addColorStop(0, 'rgba(28,28,28,0.95)');
        g.addColorStop(0.65, 'rgba(70,70,70,0.65)');
        g.addColorStop(1, 'rgba(128,128,128,0)');
        roughCtx.fillStyle = g;
        roughCtx.beginPath();
        roughCtx.ellipse(px, py, pr * 1.35, pr * 0.72, rng() * Math.PI, 0, Math.PI * 2);
        roughCtx.fill();
        const sheen = colCtx.createLinearGradient(px - pr, py - pr, px + pr, py + pr);
        sheen.addColorStop(0, 'rgba(190,210,225,0.12)');
        sheen.addColorStop(0.5, 'rgba(90,110,130,0.05)');
        sheen.addColorStop(1, 'rgba(255,255,255,0)');
        colCtx.fillStyle = sheen;
        colCtx.beginPath();
        colCtx.ellipse(px, py, pr * 1.35, pr * 0.72, rng() * Math.PI, 0, Math.PI * 2);
        colCtx.fill();
      }
    }
    if (theme === 'frost' && (kind === 'ice' || kind === 'ground' || kind === 'snow')) {
      // Crystalline ice: bright fracture veins with very low roughness.
      const veins = kind === 'ice' ? 16 : 8;
      for (let i = 0; i < veins; i++) {
        let x = rng() * size;
        let y = rng() * size;
        const len = size * (0.08 + rng() * 0.16);
        const ang = rng() * Math.PI;
        colCtx.strokeStyle = i % 3 === 0 ? 'rgba(235,250,255,0.5)' : 'rgba(170,220,245,0.28)';
        colCtx.lineWidth = size * 0.0016;
        roughCtx.strokeStyle = 'rgba(36,36,36,0.85)';
        roughCtx.lineWidth = size * 0.0026;
        for (const c of [colCtx, roughCtx]) {
          c.beginPath();
          c.moveTo(x, y);
          let px = x;
          let py = y;
          for (let s = 1; s <= 5; s++) {
            px += Math.cos(ang + (rng() - 0.5) * 0.7) * (len / 5);
            py += Math.sin(ang + (rng() - 0.5) * 0.7) * (len / 5);
            c.lineTo(px, py);
          }
          c.stroke();
        }
      }
    }
    if ((theme === 'canyon' || theme === 'forge') && (kind === 'metal' || kind === 'grate' || kind === 'ground')) {
      // Molten smelter seams and scorched heat discoloration on steel.
      const seams = kind === 'metal' ? 10 : 5;
      for (let i = 0; i < seams; i++) {
        const x0 = rng() * size;
        const y0 = rng() * size;
        const len = size * (0.06 + rng() * 0.14);
        const ang = rng() * Math.PI * 2;
        const grad = colCtx.createLinearGradient(x0, y0, x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
        grad.addColorStop(0, 'rgba(255,160,70,0)');
        grad.addColorStop(0.35, 'rgba(255,150,55,0.55)');
        grad.addColorStop(0.6, 'rgba(255,220,140,0.7)');
        grad.addColorStop(1, 'rgba(120,45,12,0)');
        colCtx.strokeStyle = grad;
        colCtx.lineWidth = size * (kind === 'metal' ? 0.0022 : 0.0014);
        colCtx.beginPath();
        colCtx.moveTo(x0, y0);
        const mx = x0 + Math.cos(ang) * len * 0.5 + (rng() - 0.5) * len * 0.2;
        const my = y0 + Math.sin(ang) * len * 0.5 + (rng() - 0.5) * len * 0.2;
        colCtx.quadraticCurveTo(mx, my, x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
        colCtx.stroke();
      }
    }
  } catch {
    // Decorative layers are optional; base maps remain valid.
  }
}

export class TextureKit {
  private readonly baseSeed: number;
  private readonly quality: Quality;
  private readonly cache = new Map<string, SurfaceSet>();
  private readonly textures: THREE.CanvasTexture[] = [];

  constructor(seed: number | string = 'black-umbra', quality: Quality = 'medium') {
    this.baseSeed = typeof seed === 'number' ? seed >>> 0 : hashStr(seed);
    this.quality = quality;
  }

  /** Returns a cached SurfaceSet for (kind, theme, variant, repeat, resolution). */
  surface(kind: SurfaceKind, theme: MapTheme, opts: SurfaceOptions = {}): SurfaceSet {
    const repeat = Number.isFinite(opts.repeat) && (opts.repeat as number) > 0 ? (opts.repeat as number) : 1;
    const variant = opts.variant ?? '';
    const ultra = String(this.quality) === 'ultra';
    const resolution = Number.isFinite(opts.resolution)
      ? Math.max(128, Math.min(2048, Math.round(opts.resolution as number)))
      : ultra
        ? ULTRA_SURFACE_SIZE
        : 0;
    const key = `${kind}|${theme}|${variant}|${repeat}|${opts.seed ?? ''}|${resolution}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const seed = (hashStr(`${key}|${this.baseSeed}`) ^ (opts.seed ?? 0)) >>> 0;
    activeSurfaceTarget = resolution;
    let buffers: SurfaceBuffers;
    try {
      buffers = buildSurface(kind, theme, seed);
      if (ultra) decorateUltraBuffers(kind, theme, buffers, seed);
    } finally {
      activeSurfaceTarget = 0;
    }

    let normalCanvas: HTMLCanvasElement | null = null;
    let aoCanvas: HTMLCanvasElement | null = null;
    try {
      const strength = (NORMAL_STRENGTH[kind] ?? 2.2) * (ultra ? 1.18 : 1);
      normalCanvas = heightToNormalCanvas(buffers.height, strength);
    } catch {
      normalCanvas = null;
    }
    // Authored AO is an ultra-only upgrade; lower tiers keep their original material cost.
    if (ultra) {
      try {
        aoCanvas = heightToAoCanvas(buffers.height, 3.2, 1, ultraAoResolution(resolution));
      } catch {
        aoCanvas = null;
      }
    }

    const set: SurfaceSet = {
      map: this.track(buffers.color, true, repeat),
      bumpMap: this.track(buffers.height, false, repeat),
      roughnessMap: this.track(buffers.rough, false, repeat),
      normalMap: normalCanvas ? this.track(normalCanvas, false, repeat) : this.track(buffers.height, false, repeat),
    };
    if (buffers.metal) set.metalnessMap = this.track(buffers.metal, false, repeat);
    if (aoCanvas) set.aoMap = this.track(aoCanvas, false, repeat);

    this.cache.set(key, set);
    return set;
  }

  private track(canvas: HTMLCanvasElement, srgb: boolean, repeat: number): THREE.CanvasTexture {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 8;
    tex.repeat.set(repeat, repeat);
    tex.needsUpdate = true;
    this.textures.push(tex);
    return tex;
  }

  dispose(): void {
    for (const tex of this.textures) tex.dispose();
    this.textures.length = 0;
    this.cache.clear();
  }
}

// ---------------------------------------------------------------------------
// Soft sprites (for particles, glows, flashes)
// ---------------------------------------------------------------------------

export type SoftSpriteKind = 'glow' | 'spark' | 'smoke' | 'ember' | 'flare' | 'muzzle';

let spriteCache: Map<string, THREE.CanvasTexture> | null = null;

/** Soft round sprite: white RGB with a smooth radial alpha falloff. Caller tints the colour. */
export function makeSoftSprite(kind: SoftSpriteKind, size = 64): THREE.CanvasTexture {
  const s = Math.max(8, Math.min(512, Math.round(size)));
  if (!spriteCache) spriteCache = new Map();
  const key = `${kind}:${s}`;
  const existing = spriteCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  const img = ctx.createImageData(s, s);
  const d = img.data;

  for (let y = 0; y < s; y++) {
    const ny = ((y + 0.5) / s) * 2 - 1;
    for (let x = 0; x < s; x++) {
      const nx = ((x + 0.5) / s) * 2 - 1;
      const r = Math.hypot(nx, ny);
      let a = 0;
      switch (kind) {
        case 'glow': {
          a = Math.pow(Math.max(0, 1 - r), 2.2);
          break;
        }
        case 'spark': {
          const core = Math.pow(Math.max(0, 1 - r * 2.4), 2);
          const halo = Math.pow(Math.max(0, 1 - r), 3.2) * 0.38;
          a = Math.min(1, core + halo);
          break;
        }
        case 'ember': {
          a = Math.pow(Math.max(0, 1 - r * 1.25), 1.7);
          break;
        }
        case 'flare': {
          const disc = Math.pow(Math.max(0, 1 - r * 2.6), 2.2);
          const streakH = Math.exp(-Math.abs(ny) * 26) * Math.pow(Math.max(0, 1 - Math.abs(nx)), 1.4) * 0.8;
          const streakV = Math.exp(-Math.abs(nx) * 26) * Math.pow(Math.max(0, 1 - Math.abs(ny)), 1.4) * 0.55;
          a = Math.min(1, disc + streakH + streakV);
          break;
        }
        case 'muzzle': {
          const ang = Math.atan2(ny, nx);
          const spikes = 0.35 + 0.65 * Math.pow(Math.abs(Math.cos(ang * 2.5)), 6);
          a = Math.min(1, Math.pow(Math.max(0, 1 - r), 1.6) * (0.5 + spikes * 1.0));
          break;
        }
        case 'smoke': {
          const ang = Math.atan2(ny, nx);
          const puff = 0.74 + 0.14 * Math.sin(ang * 3 + 0.7) + 0.1 * Math.sin(ang * 5 + 2.1 + r * 4);
          a = 0.58 * Math.pow(Math.max(0, 1 - r), 1.5) * puff;
          break;
        }
        default:
          a = 0;
      }
      const i = (y * s + x) * 4;
      d[i] = 255;
      d[i + 1] = 255;
      d[i + 2] = 255;
      d[i + 3] = Math.round(clamp01(a) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  spriteCache.set(key, tex);
  return tex;
}

// ---------------------------------------------------------------------------
// Math / noise helpers
// ---------------------------------------------------------------------------

type RGB = readonly [number, number, number];

const TAU = Math.PI * 2;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const span = e1 - e0;
  if (span === 0) return x >= e1 ? 1 : 0;
  const t = clamp01((x - e0) / span);
  return t * t * (3 - 2 * t);
}

function rgbOf(hex: string): RGB {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h;
  const n = parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbCss(c: RGB, alpha = 1): string {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${alpha})`;
}

/** Piecewise dark → mid → light ramp. Writes into out. */
function ramp3(a: RGB, b: RGB, c: RGB, t: number, out: number[]): void {
  const x = clamp01(t);
  if (x < 0.5) {
    const k = x * 2;
    out[0] = a[0] + (b[0] - a[0]) * k;
    out[1] = a[1] + (b[1] - a[1]) * k;
    out[2] = a[2] + (b[2] - a[2]) * k;
  } else {
    const k = (x - 0.5) * 2;
    out[0] = b[0] + (c[0] - b[0]) * k;
    out[1] = b[1] + (c[1] - b[1]) * k;
    out[2] = b[2] + (c[2] - b[2]) * k;
  }
}

function tint(rgb: number[], c: RGB, t: number): void {
  if (t <= 0) return;
  const k = t > 1 ? 1 : t;
  rgb[0] += (c[0] - rgb[0]) * k;
  rgb[1] += (c[1] - rgb[1]) * k;
  rgb[2] += (c[2] - rgb[2]) * k;
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashCell(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ (seed | 0);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Fast tileable value noise with a permutation table per seed. */
class Noise {
  private readonly perm = new Uint8Array(512);
  private readonly vals = new Float32Array(256);

  constructor(seed: number) {
    const rnd = mulberry32(seed >>> 0);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
    for (let i = 0; i < 256; i++) this.vals[i] = rnd();
  }

  /** Periodic value noise, period is an integer lattice size (<= 256). */
  value(x: number, y: number, period: number): number {
    const per = period > 256 ? 256 : period < 1 ? 1 : period | 0;
    const px = x * per;
    const py = y * per;
    const ix = Math.floor(px);
    const iy = Math.floor(py);
    const fx = px - ix;
    const fy = py - iy;
    let x0 = ix % per;
    let y0 = iy % per;
    if (x0 < 0) x0 += per;
    if (y0 < 0) y0 += per;
    const x1 = x0 + 1 >= per ? 0 : x0 + 1;
    const y1 = y0 + 1 >= per ? 0 : y0 + 1;
    const perm = this.perm;
    const vals = this.vals;
    const a = vals[perm[(perm[x0 & 255] + y0) & 255]];
    const b = vals[perm[(perm[x1 & 255] + y0) & 255]];
    const c = vals[perm[(perm[x0 & 255] + y1) & 255]];
    const d = vals[perm[(perm[x1 & 255] + y1) & 255]];
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const top = a + (b - a) * ux;
    const bot = c + (d - c) * ux;
    return top + (bot - top) * uy;
  }

  /** Tileable fractal noise in 0..1. */
  fbm(x: number, y: number, basePeriod: number, octaves: number, gain = 0.5): number {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let period = basePeriod;
    for (let o = 0; o < octaves; o++) {
      if (period > 256) break;
      sum += this.value(x, y, period) * amp;
      norm += amp;
      amp *= gain;
      period *= 2;
    }
    return norm > 0 ? sum / norm : 0;
  }

  /** Tileable ridged noise in 0..1 (bright along contour ridges). */
  ridged(x: number, y: number, basePeriod: number, octaves: number): number {
    let amp = 1;
    let sum = 0;
    let norm = 0;
    let period = basePeriod;
    for (let o = 0; o < octaves; o++) {
      if (period > 256) break;
      const n = 1 - Math.abs(this.value(x, y, period) * 2 - 1);
      sum += n * n * amp;
      norm += amp;
      amp *= 0.5;
      period *= 2;
    }
    return norm > 0 ? sum / norm : 0;
  }
}

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

interface Layer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  img: ImageData;
  data: Uint8ClampedArray;
}

interface SurfaceBuffers {
  color: HTMLCanvasElement;
  height: HTMLCanvasElement;
  rough: HTMLCanvasElement;
  metal: HTMLCanvasElement | null;
}

function makeLayer(size: number): Layer {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  const img = ctx.createImageData(size, size);
  return { canvas, ctx, img, data: img.data };
}

function writeRgb(layer: Layer, x: number, y: number, size: number, rgb: number[]): void {
  const ci = (y * size + x) * 4;
  layer.data[ci] = rgb[0];
  layer.data[ci + 1] = rgb[1];
  layer.data[ci + 2] = rgb[2];
  layer.data[ci + 3] = 255;
}

function writeGray(layer: Layer, x: number, y: number, size: number, value: number): void {
  const ci = (y * size + x) * 4;
  const v = value * 255;
  layer.data[ci] = v;
  layer.data[ci + 1] = v;
  layer.data[ci + 2] = v;
  layer.data[ci + 3] = 255;
}

function commit(layer: Layer): void {
  layer.ctx.putImageData(layer.img, 0, 0);
}

// ---------------------------------------------------------------------------
// 2D overlay helpers (seamless: each primitive is drawn wrapped at ±size)
// ---------------------------------------------------------------------------

function drawScratches(
  ctx: CanvasRenderingContext2D,
  size: number,
  rnd: () => number,
  count: number,
  color: string,
  alphaMin: number,
  alphaMax: number,
  lenMin: number,
  lenMax: number,
  width: number,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const ang = rnd() * TAU;
    const len = lenMin + rnd() * (lenMax - lenMin);
    const x2 = x + Math.cos(ang) * len;
    const y2 = y + Math.sin(ang) * len;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alphaMin + rnd() * (alphaMax - alphaMin);
    ctx.lineWidth = width * (0.6 + rnd() * 0.9);
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        const ax = x + ox;
        const ay = y + oy;
        const bx = x2 + ox;
        const by = y2 + oy;
        if (Math.max(ax, bx) < -4 || Math.min(ax, bx) > size + 4 || Math.max(ay, by) < -4 || Math.min(ay, by) > size + 4) continue;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawFractures(
  ctx: CanvasRenderingContext2D,
  size: number,
  rnd: () => number,
  count: number,
  stroke: string,
  width: number,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke;
  ctx.lineWidth = width;
  for (let i = 0; i < count; i++) {
    let x = rnd() * size;
    let y = rnd() * size;
    let ang = rnd() * TAU;
    const steps = 4 + Math.floor(rnd() * 5);
    const pts: [number, number][] = [[x, y]];
    for (let s = 0; s < steps; s++) {
      ang += (rnd() - 0.5) * 1.3;
      const len = 8 + rnd() * 26;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      pts.push([x, y]);
    }
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const p of pts) {
          const px = p[0] + ox;
          const py = p[1] + oy;
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
        }
        if (maxX < -2 || minX > size + 2 || maxY < -2 || minY > size + 2) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0] + ox, pts[0][1] + oy);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0] + ox, pts[k][1] + oy);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

function drawRivet(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  radius: number,
  highlight: string,
  shadow: string,
): void {
  ctx.save();
  for (let ox = -size; ox <= size; ox += size) {
    for (let oy = -size; oy <= size; oy += size) {
      const px = x + ox;
      const py = y + oy;
      if (px < -radius || px > size + radius || py < -radius || py > size + radius) continue;
      const g = ctx.createRadialGradient(px - radius * 0.35, py - radius * 0.35, radius * 0.1, px, py, radius);
      g.addColorStop(0, highlight);
      g.addColorStop(0.6, shadow);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.38)';
      ctx.lineWidth = Math.max(0.6, radius * 0.22);
      ctx.beginPath();
      ctx.arc(px, py, radius * 0.92, 0, TAU);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** Engraved rune-like glyph made of a few strokes. Deterministic from rnd. */
function drawGlyph(
  ctx: CanvasRenderingContext2D,
  size: number,
  cx: number,
  cy: number,
  half: number,
  rnd: () => number,
  color: string,
  width: number,
): void {
  const style = Math.floor(rnd() * 4);
  const jx = (rnd() - 0.5) * half * 0.5;
  const jy = (rnd() - 0.5) * half * 0.3;
  const x0 = cx + jx;
  const y0 = cy + jy;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let ox = -size; ox <= size; ox += size) {
    for (let oy = -size; oy <= size; oy += size) {
      const px = x0 + ox;
      const py = y0 + oy;
      if (px < -half * 2 || px > size + half * 2 || py < -half * 2 || py > size + half * 2) continue;
      ctx.beginPath();
      if (style === 0) {
        ctx.moveTo(px, py - half);
        ctx.lineTo(px, py + half);
        ctx.moveTo(px, py - half * 0.4);
        ctx.lineTo(px + half * 0.7, py - half * 0.9);
        ctx.moveTo(px, py + half * 0.2);
        ctx.lineTo(px - half * 0.7, py + half * 0.7);
      } else if (style === 1) {
        ctx.moveTo(px - half * 0.7, py - half);
        ctx.lineTo(px + half * 0.6, py);
        ctx.lineTo(px - half * 0.6, py + half);
        ctx.moveTo(px - half * 0.6, py);
        ctx.lineTo(px + half * 0.8, py);
      } else if (style === 2) {
        ctx.moveTo(px - half * 0.7, py - half * 0.8);
        ctx.lineTo(px + half * 0.7, py - half * 0.8);
        ctx.moveTo(px, py - half * 0.9);
        ctx.lineTo(px, py + half * 0.9);
        ctx.moveTo(px - half * 0.5, py + half * 0.8);
        ctx.lineTo(px + half * 0.5, py + half * 0.8);
        ctx.moveTo(px - half * 0.5, py + half * 0.8);
        ctx.lineTo(px - half * 0.85, py + half * 0.15);
      } else {
        ctx.arc(px, py, half * 0.52, 0, TAU);
        ctx.moveTo(px - half * 0.8, py + half);
        ctx.lineTo(px + half * 0.8, py + half);
        ctx.moveTo(px, py - half);
        ctx.lineTo(px, py - half * 0.55);
      }
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

// Grounded surface palettes: weathered earth, concrete, parkerized steel and olive/tan crates.
const ROCK_PAL: Record<MapTheme, { dark: RGB; mid: RGB; light: RGB; moss: RGB; crack: RGB }> = {
  canyon: { dark: rgbOf('#3a332b'), mid: rgbOf('#776b5a'), light: rgbOf('#a89a82'), moss: rgbOf('#5c6448'), crack: rgbOf('#1c1712') },
  citadel: { dark: rgbOf('#272a2e'), mid: rgbOf('#565c62'), light: rgbOf('#8c9399'), moss: rgbOf('#5a6062'), crack: rgbOf('#15171a') },
  frost: { dark: rgbOf('#405363'), mid: rgbOf('#748694'), light: rgbOf('#b6c4ce'), moss: rgbOf('#e0e9ef'), crack: rgbOf('#24313d') },
  forge: { dark: rgbOf('#2c2a28'), mid: rgbOf('#59554e'), light: rgbOf('#8d877c'), moss: rgbOf('#6e5a40'), crack: rgbOf('#171513') },
  desert: { dark: rgbOf('#524030'), mid: rgbOf('#9a7e5c'), light: rgbOf('#cbb089'), moss: rgbOf('#7c7352'), crack: rgbOf('#2b2016') },
  harbor: { dark: rgbOf('#252a2f'), mid: rgbOf('#4c545b'), light: rgbOf('#7d8790'), moss: rgbOf('#45554a'), crack: rgbOf('#13171b') },
};

const METAL_PAL: Record<MapTheme, { dark: RGB; base: RGB; light: RGB; paint: RGB; grime: RGB; rivet: string }> = {
  canyon: { dark: rgbOf('#262a2b'), base: rgbOf('#4f5657'), light: rgbOf('#8e9798'), paint: rgbOf('#5b6048'), grime: rgbOf('#3b2f26'), rivet: '#b7c0bf' },
  citadel: { dark: rgbOf('#1d2023'), base: rgbOf('#474c51'), light: rgbOf('#868d93'), paint: rgbOf('#5b4e3d'), grime: rgbOf('#242629'), rivet: '#b5bcc2' },
  frost: { dark: rgbOf('#2a343c'), base: rgbOf('#596771'), light: rgbOf('#b3c0c8'), paint: rgbOf('#4a5a65'), grime: rgbOf('#d2dde3'), rivet: '#dbe4e9' },
  forge: { dark: rgbOf('#25231f'), base: rgbOf('#4f4b43'), light: rgbOf('#8e887c'), paint: rgbOf('#7a5f3f'), grime: rgbOf('#2a2621'), rivet: '#c2b9a9' },
  desert: { dark: rgbOf('#36322b'), base: rgbOf('#6c6455'), light: rgbOf('#a89d8a'), paint: rgbOf('#8b7a5e'), grime: rgbOf('#4c3d2d'), rivet: '#cfc4b0' },
  harbor: { dark: rgbOf('#1d242b'), base: rgbOf('#43505c'), light: rgbOf('#7e8e9b'), paint: rgbOf('#374b5a'), grime: rgbOf('#3d2b1f'), rivet: '#b5c2cc' },
};

const CRATE_PAL: Record<MapTheme, { dark: RGB; base: RGB; light: RGB; band: RGB; bandDark: RGB; mark: RGB; grime: RGB }> = {
  canyon: { dark: rgbOf('#1f2019'), base: rgbOf('#59543f'), light: rgbOf('#88826b'), band: rgbOf('#b07a3c'), bandDark: rgbOf('#1b1a14'), mark: rgbOf('#d4cdb9'), grime: rgbOf('#2c251c') },
  citadel: { dark: rgbOf('#242629'), base: rgbOf('#4c4f4b'), light: rgbOf('#7d8078'), band: rgbOf('#b8874f'), bandDark: rgbOf('#1d1e1e'), mark: rgbOf('#d6d1c1'), grime: rgbOf('#2c2b28') },
  frost: { dark: rgbOf('#3a2b22'), base: rgbOf('#8a5a3a'), light: rgbOf('#c99a70'), band: rgbOf('#e0e7ea'), bandDark: rgbOf('#2c353c'), mark: rgbOf('#eee6d8'), grime: rgbOf('#c6d2d6') },
  forge: { dark: rgbOf('#24211d'), base: rgbOf('#555047'), light: rgbOf('#8e8679'), band: rgbOf('#c7954f'), bandDark: rgbOf('#1f1c18'), mark: rgbOf('#ded3bc'), grime: rgbOf('#302a22') },
  desert: { dark: rgbOf('#332c22'), base: rgbOf('#7d6f56'), light: rgbOf('#b0a186'), band: rgbOf('#c2893e'), bandDark: rgbOf('#241f18'), mark: rgbOf('#ebe1cc'), grime: rgbOf('#4b3d2c') },
  harbor: { dark: rgbOf('#241b17'), base: rgbOf('#7b3d2c'), light: rgbOf('#aa6048'), band: rgbOf('#d19c3e'), bandDark: rgbOf('#1c1e22'), mark: rgbOf('#e4dfd4'), grime: rgbOf('#2c2824') },
};

const STONE_PAL: Record<MapTheme, { dark: RGB; base: RGB; light: RGB; seam: RGB; moss: RGB; glyph: string; glow: string }> = {
  canyon: { dark: rgbOf('#4b463e'), base: rgbOf('#7c7568'), light: rgbOf('#a79f8e'), seam: rgbOf('#27231e'), moss: rgbOf('#5c6448'), glyph: '#2a251f', glow: '#d1a96c' },
  citadel: { dark: rgbOf('#282c30'), base: rgbOf('#4d5257'), light: rgbOf('#7b8287'), seam: rgbOf('#17191c'), moss: rgbOf('#545a5d'), glyph: '#14171a', glow: '#c49a62' },
  frost: { dark: rgbOf('#41515e'), base: rgbOf('#71818d'), light: rgbOf('#a8b6c0'), seam: rgbOf('#1c2731'), moss: rgbOf('#d5e0e7'), glyph: '#1c2832', glow: '#b7cbd6' },
  forge: { dark: rgbOf('#2d2b27'), base: rgbOf('#565149'), light: rgbOf('#868074'), seam: rgbOf('#191714'), moss: rgbOf('#705b40'), glyph: '#171512', glow: '#c99c5a' },
  desert: { dark: rgbOf('#5c5243'), base: rgbOf('#918571'), light: rgbOf('#beb19b'), seam: rgbOf('#332c22'), moss: rgbOf('#7e7257'), glyph: '#362e23', glow: '#d4ae72' },
  harbor: { dark: rgbOf('#31373d'), base: rgbOf('#5a626a'), light: rgbOf('#8a939c'), seam: rgbOf('#1a1f24'), moss: rgbOf('#4a5c51'), glyph: '#1a2026', glow: '#bfa06e' },
};

// ---------------------------------------------------------------------------
// Builders: rock
// ---------------------------------------------------------------------------

function buildRock(theme: MapTheme, seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const P = ROCK_PAL[theme];
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const nWarp = new Noise(seed ^ 0x9e3779b9);
  const nCr = new Noise(seed ^ 0x51ed270b);
  const rgb = [0, 0, 0];

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 4, 0.52);
      const fine = noise.value(u, v, 48) * 0.55 + noise.value(u, v, 24) * 0.45;
      const warp = nWarp.fbm(u, v, 2, 3, 0.5) - 0.5;
      const sy = v + warp * 0.22 + 0.012 * Math.sin(u * TAU * 2);
      const strata = clamp01(0.5 + 0.3 * Math.sin(sy * TAU * 9) + 0.2 * Math.sin(sy * TAU * 4 + 1.3) + 0.12 * Math.sin(sy * TAU * 17 + 0.5));
      let h = big * 0.52 + strata * 0.3 + fine * 0.18;
      const ridge = nCr.ridged(u, v, 5, 3);
      const crack = smoothstep(0.8, 0.975, ridge) * (0.5 + 0.5 * fine);
      const moss = smoothstep(0.54, 0.7, noise.fbm(u, v, 6, 3, 0.55)) * (1 - crack);

      ramp3(P.dark, P.mid, P.light, clamp01((h - 0.18) * 1.5), rgb);
      tint(rgb, P.moss, moss * 0.72);
      tint(rgb, P.crack, crack * 0.85);
      const speck = fine > 0.74 ? (fine - 0.74) * 1.4 : 0;
      tint(rgb, P.light, speck * 0.35 * (1 - moss));
      const ao = 0.8 + 0.2 * big + strata * 0.06;
      rgb[0] *= ao;
      rgb[1] *= ao;
      rgb[2] *= ao;

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(h - crack * 0.5 + moss * 0.04));
      writeGray(rgh, x, y, size, clamp01(0.92 - moss * 0.14 - (1 - h) * 0.1 + (fine - 0.5) * 0.14 - crack * 0.1));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  // Deep fracture lines (same pattern on colour and height).
  drawFractures(col.ctx, size, mulberry32(seed ^ 0xa53c9e1), 8, 'rgba(16,11,8,0.5)', 1.3);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0xa53c9e1), 8, 'rgba(0,0,0,0.8)', 1.6);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x4f1bbcdc), 26, 'rgba(230,214,184,1)', 0.05, 0.16, 10, 44, 0.8);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

// ---------------------------------------------------------------------------
// Builders: ground (per theme, 512)
// ---------------------------------------------------------------------------

function buildGround(theme: MapTheme, seed: number): SurfaceBuffers {
  switch (theme) {
    case 'canyon':
      return buildCanyonGround(seed);
    case 'citadel':
      return buildCitadelGround(seed);
    case 'frost':
      return buildFrostGround(seed);
    case 'forge':
      return buildForgeGround(seed);
    case 'desert':
      return buildDesertGround(seed);
    case 'harbor':
      return buildHarborGround(seed);
  }
}

function buildCanyonGround(seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const nCr = new Noise(seed ^ 0x51ed270b);
  const rgb = [0, 0, 0];
  const earthDark = rgbOf('#2a2822');
  const earth = rgbOf('#4a4335');
  const earthLight = rgbOf('#6b5e48');
  const moss = rgbOf('#4e5a3f');
  const mossLight = rgbOf('#6c7650');
  const pebble = rgbOf('#8d887a');
  const crack = rgbOf('#14120e');
  const wet = rgbOf('#1c2a28');

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 4, 0.55);
      const med = noise.fbm(u, v, 12, 3, 0.5);
      const fine = noise.fbm(u, v, 40, 2, 0.5);
      const ridge = nCr.ridged(u, v, 6, 3);
      const crackM = smoothstep(0.82, 0.98, ridge) * (0.4 + 0.6 * med);
      const mossM = smoothstep(0.5, 0.68, noise.fbm(u, v, 5, 3, 0.55));
      const wetM = smoothstep(0.58, 0.72, noise.fbm(u, v, 3, 2, 0.5)) * (1 - mossM);
      const pebCell = noise.value(u, v, 64);
      const pebM = smoothstep(0.76, 0.9, pebCell) * smoothstep(0.45, 0.65, med);

      ramp3(earthDark, earth, earthLight, clamp01(big * 0.9 + med * 0.25 - 0.08), rgb);
      tint(rgb, moss, mossM * (0.55 + 0.25 * med));
      tint(rgb, mossLight, mossM * smoothstep(0.55, 0.8, med) * 0.4);
      tint(rgb, pebble, pebM * 0.85);
      tint(rgb, crack, crackM * 0.8);
      tint(rgb, wet, wetM * 0.5);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(big * 0.45 + med * 0.25 + fine * 0.18 + pebM * 0.2 - crackM * 0.4));
      writeGray(rgh, x, y, size, clamp01(0.9 - wetM * 0.48 - mossM * 0.06 + (fine - 0.5) * 0.12));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  drawFractures(col.ctx, size, mulberry32(seed ^ 0x1e3f5a7b), 6, 'rgba(10,8,6,0.45)', 1.1);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x1e3f5a7b), 6, 'rgba(0,0,0,0.7)', 1.3);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x2b7c1f43), 20, 'rgba(190,170,130,1)', 0.05, 0.14, 8, 30, 0.9);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

function buildCitadelGround(seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const met = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const dark = rgbOf('#23262a');
  const mid = rgbOf('#41464b');
  const light = rgbOf('#666c72');
  const seamC = rgbOf('#15171a');
  const rivetC = rgbOf('#9aa1a7');
  const accent = rgbOf('#b5854f');
  const cells = 4;
  const cellPx = size / cells;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 6, 3, 0.5);
      const fine = noise.fbm(u, v, 48, 2, 0.5);
      const cxi = Math.floor(x / cellPx);
      const cyi = Math.floor(y / cellPx);
      const fx = x - cxi * cellPx;
      const fy = y - cyi * cellPx;
      const edge = Math.min(fx, cellPx - fx, fy, cellPx - fy);
      const seam = 1 - smoothstep(0.9, 3.4, edge);
      const cellRnd = hashCell(cxi, cyi, seed);
      const rvx = Math.abs(Math.min(fx, cellPx - fx) - 16);
      const rvy = Math.abs(Math.min(fy, cellPx - fy) - 16);
      const rivet = 1 - smoothstep(2.0, 4.0, Math.hypot(rvx, rvy));
      const inlay = 1 - smoothstep(0.35, 1.25, edge);

      ramp3(dark, mid, light, clamp01(0.32 + (cellRnd - 0.5) * 0.42 + big * 0.42 + (fine - 0.5) * 0.12), rgb);
      tint(rgb, seamC, seam * 0.92);
      tint(rgb, accent, inlay * 0.32);
      tint(rgb, rivetC, rivet * 0.85);
      const wear = smoothstep(0.66, 0.84, fine) * 0.18;
      tint(rgb, light, wear);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.56 + (big - 0.5) * 0.2 + fine * 0.1 - seam * 0.55 + rivet * 0.35 - inlay * 0.2));
      writeGray(rgh, x, y, size, clamp01(0.48 - seam * 0.08 + (fine - 0.5) * 0.26 - rivet * 0.14 + (1 - cellRnd) * 0.1));
      writeGray(met, x, y, size, clamp01(0.88 - seam * 0.32 + (fine - 0.5) * 0.12 - wear * 0.2));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);
  commit(met);

  drawScratches(col.ctx, size, mulberry32(seed ^ 0x3ac1f00d), 34, 'rgba(205,202,192,1)', 0.05, 0.2, 10, 46, 0.8);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x77bc2211), 12, 'rgba(5,6,14,1)', 0.15, 0.35, 12, 40, 1.1);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: met.canvas };
}

function buildFrostGround(seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const nCr = new Noise(seed ^ 0x51ed270b);
  const rgb = [0, 0, 0];
  const deep = rgbOf('#b3cde0');
  const base = rgbOf('#dbeaf4');
  const hi = rgbOf('#f8fcff');
  const ice = rgbOf('#9ccfe9');
  const iceDeep = rgbOf('#6aa9d2');
  const crack = rgbOf('#4f7d9c');

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 3, 0.5);
      const fine = noise.fbm(u, v, 40, 2, 0.5);
      const warp = noise.fbm(u, v, 4, 2, 0.5) - 0.5;
      const rip = 0.5 + 0.5 * Math.sin((v * 2 + warp * 0.05 + 0.03 * Math.sin(u * TAU * 2)) * TAU * 12);
      const iceM = smoothstep(0.6, 0.72, noise.fbm(u, v, 4, 3, 0.55));
      const iceCrack = smoothstep(0.84, 0.985, nCr.ridged(u, v, 8, 3)) * iceM;
      const sparkle = fine > 0.86 ? 1 : 0;

      ramp3(deep, base, hi, clamp01(big * 0.6 + rip * 0.3 + fine * 0.1), rgb);
      tint(rgb, ice, iceM * 0.7);
      tint(rgb, iceDeep, iceM * (1 - rip) * 0.35);
      tint(rgb, crack, iceCrack * 0.8);
      tint(rgb, hi, sparkle * 0.8);

      writeRgb(col, x, y, size, rgb);
      const h = clamp01(rip * 0.45 + big * 0.3 + fine * 0.15 + sparkle * 0.06 - iceCrack * 0.3) * (1 - iceM * 0.3);
      writeGray(hgt, x, y, size, h);
      writeGray(rgh, x, y, size, clamp01(0.9 - iceM * 0.6 + (fine - 0.5) * 0.12 - iceCrack * 0.1 - sparkle * 0.2));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  drawScratches(col.ctx, size, mulberry32(seed ^ 0x11aa77cc), 26, 'rgba(255,255,255,1)', 0.08, 0.22, 20, 70, 1.6);
  drawFractures(col.ctx, size, mulberry32(seed ^ 0x41bc2d99), 5, 'rgba(70,120,155,0.35)', 1.0);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x41bc2d99), 5, 'rgba(0,0,0,0.4)', 1.1);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

function buildForgeGround(seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const dark = rgbOf('#27231f');
  const mid = rgbOf('#46413a');
  const light = rgbOf('#6e675c');
  const seamC = rgbOf('#151310');
  const accent = rgbOf('#c08a4b');
  const cells = 4;
  const cellPx = size / cells;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 5, 4, 0.52);
      const fine = noise.fbm(u, v, 44, 2, 0.5);
      const cxi = Math.floor(x / cellPx);
      const cyi = Math.floor(y / cellPx);
      const fx = x - cxi * cellPx;
      const fy = y - cyi * cellPx;
      const edge = Math.min(fx, cellPx - fx, fy, cellPx - fy);
      const seam = 1 - smoothstep(1.0, 4.0, edge);
      const cellRnd = hashCell(cxi, cyi, seed);
      const inlay = 1 - smoothstep(0.4, 1.4, edge);

      ramp3(dark, mid, light, clamp01(0.28 + big * 0.46 + (cellRnd - 0.5) * 0.26 + fine * 0.14), rgb);
      tint(rgb, seamC, seam * 0.92);
      tint(rgb, accent, inlay * 0.42);
      const wear = smoothstep(0.68, 0.86, fine) * 0.2;
      tint(rgb, light, wear);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.52 + (big - 0.5) * 0.3 + fine * 0.14 - seam * 0.5 - inlay * 0.16));
      writeGray(rgh, x, y, size, clamp01(0.82 + (fine - 0.5) * 0.18 - seam * 0.08 - inlay * 0.2));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  // Engraved inner frame around each panel.
  const inset = 22;
  const rrect = (ctx: CanvasRenderingContext2D, stroke: string, lw: number) => {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    for (let cy = 0; cy < cells; cy++) {
      for (let cx = 0; cx < cells; cx++) {
        const x0 = cx * cellPx + inset;
        const y0 = cy * cellPx + inset;
        const s = cellPx - inset * 2;
        ctx.strokeRect(x0, y0, s, s);
        ctx.beginPath();
        ctx.moveTo(x0 + s / 2, y0 + 6);
        ctx.lineTo(x0 + s - 6, y0 + s / 2);
        ctx.lineTo(x0 + s / 2, y0 + s - 6);
        ctx.lineTo(x0 + 6, y0 + s / 2);
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
  };
  rrect(col.ctx, 'rgba(255,200,87,0.34)', 1.6);
  rrect(hgt.ctx, 'rgba(0,0,0,0.7)', 2.0);
  drawFractures(col.ctx, size, mulberry32(seed ^ 0x5e0c1234), 5, 'rgba(6,4,16,0.5)', 1.2);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x5e0c1234), 5, 'rgba(0,0,0,0.7)', 1.3);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x3f9c2277), 22, 'rgba(210,190,255,1)', 0.05, 0.16, 8, 34, 0.9);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

function buildDesertGround(seed: number): SurfaceBuffers {
  const size = 512;
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const nCr = new Noise(seed ^ 0x62ed371b);
  const rgb = [0, 0, 0];
  const sandDark = rgbOf('#6c5a44');
  const sandMid = rgbOf('#998262');
  const sandLight = rgbOf('#c2aa84');
  const tarmac = rgbOf('#575249');
  const seamC = rgbOf('#2c261f');
  const paintLine = rgbOf('#d9bc7a');
  const cells = 4;
  const cellPx = size / cells;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 4, 0.54);
      const med = noise.fbm(u, v, 14, 3, 0.5);
      const fine = noise.fbm(u, v, 48, 2, 0.5);
      const cxi = Math.floor(x / cellPx);
      const cyi = Math.floor(y / cellPx);
      const fx = x - cxi * cellPx;
      const fy = y - cyi * cellPx;
      const edge = Math.min(fx, cellPx - fx, fy, cellPx - fy);
      const seam = 1 - smoothstep(0.8, 3.2, edge);
      const slabRnd = hashCell(cxi, cyi, seed);
      const ridge = nCr.ridged(u, v, 6, 3);
      const crackM = smoothstep(0.84, 0.98, ridge) * (0.45 + 0.55 * med);
      const driftSand = smoothstep(0.42, 0.7, noise.fbm(u, v, 3, 3, 0.55));
      const windRip = 0.5 + 0.5 * Math.sin((u * 14 + big * 1.4) * TAU);

      // Sun-baked concrete airfield apron slabs partially covered by windblown desert sand.
      ramp3(sandDark, tarmac, sandLight, clamp01(0.28 + big * 0.36 + (slabRnd - 0.5) * 0.2 + fine * 0.14), rgb);
      tint(rgb, sandMid, driftSand * (0.58 + 0.22 * windRip));
      tint(rgb, sandLight, driftSand * windRip * 0.25);
      tint(rgb, seamC, seam * (1 - driftSand * 0.65) * 0.85);
      tint(rgb, seamC, crackM * 0.72);
      // Faded taxiway edge markings along one slab line.
      const stripe = cxi === 1 && fx > 8 && fx < 16 && (y % 48) < 28 ? (1 - driftSand * 0.65) * 0.55 : 0;
      tint(rgb, paintLine, stripe);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.5 + (big - 0.5) * 0.24 + fine * 0.16 + driftSand * windRip * 0.12 - seam * 0.45 - crackM * 0.35));
      writeGray(rgh, x, y, size, clamp01(0.88 + driftSand * 0.08 + (fine - 0.5) * 0.12 - seam * 0.08));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  drawFractures(col.ctx, size, mulberry32(seed ^ 0x1a3f5a7b), 7, 'rgba(30,24,18,0.45)', 1.1);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x1a3f5a7b), 7, 'rgba(0,0,0,0.68)', 1.3);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x4b7c1f43), 26, 'rgba(218,195,155,1)', 0.05, 0.14, 10, 40, 0.9);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

function buildHarborGround(seed: number): SurfaceBuffers {
  const size = 512;
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const nCr = new Noise(seed ^ 0x33ed550b);
  const rgb = [0, 0, 0];
  const wetDark = rgbOf('#181d22');
  const asphalt = rgbOf('#31373e');
  const concrete = rgbOf('#525a63');
  const seamC = rgbOf('#111519');
  const safetyLine = rgbOf('#c99a45');
  const cells = 4;
  const cellPx = size / cells;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 4, 0.52);
      const med = noise.fbm(u, v, 14, 3, 0.5);
      const fine = noise.fbm(u, v, 56, 2, 0.5);
      const cxi = Math.floor(x / cellPx);
      const cyi = Math.floor(y / cellPx);
      const fx = x - cxi * cellPx;
      const fy = y - cyi * cellPx;
      const edge = Math.min(fx, cellPx - fx, fy, cellPx - fy);
      const seam = 1 - smoothstep(0.9, 3.2, edge);
      const slabRnd = hashCell(cxi, cyi, seed);
      // Rain-slicked dockyard puddles create crisp glossy specular variation on the tarmac!
      const puddle = smoothstep(0.56, 0.7, noise.fbm(u, v, 3, 3, 0.52));
      const ridge = nCr.ridged(u, v, 6, 3);
      const crackM = smoothstep(0.84, 0.985, ridge) * (1 - puddle * 0.7);

      ramp3(wetDark, asphalt, concrete, clamp01(0.32 + big * 0.36 + (slabRnd - 0.5) * 0.18 + fine * 0.18), rgb);
      tint(rgb, wetDark, puddle * 0.52);
      tint(rgb, seamC, seam * 0.88);
      tint(rgb, seamC, crackM * 0.75);
      const lineMask = cyi === 2 && fy > 10 && fy < 17 ? (1 - puddle * 0.45) * 0.62 : 0;
      tint(rgb, safetyLine, lineMask);

      writeRgb(col, x, y, size, rgb);
      // Puddles flatten micro-height for mirror-like reflections.
      const baseH = clamp01(0.52 + (big - 0.5) * 0.22 + (fine - 0.5) * 0.24 - seam * 0.48 - crackM * 0.32);
      writeGray(hgt, x, y, size, baseH * (1 - puddle * 0.82) + 0.46 * (puddle * 0.82));
      writeGray(rgh, x, y, size, clamp01(0.82 - puddle * 0.68 + (fine - 0.5) * 0.16 - seam * 0.1));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  drawFractures(col.ctx, size, mulberry32(seed ^ 0x5c3f1a7b), 6, 'rgba(10,13,18,0.5)', 1.1);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x5c3f1a7b), 6, 'rgba(0,0,0,0.65)', 1.2);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x7b2c1f43), 24, 'rgba(180,192,205,1)', 0.04, 0.14, 12, 42, 0.8);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

// ---------------------------------------------------------------------------
// Builders: metal (512)
// ---------------------------------------------------------------------------

function buildMetal(theme: MapTheme, seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const P = METAL_PAL[theme];
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const met = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const panels = 2;
  const cellPx = size / panels;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 3, 4, 0.5);
      const med = noise.fbm(u, v, 12, 3, 0.5);
      const fine = noise.fbm(u, v, 44, 2, 0.5);
      const brushed = noise.value(u * 0.25, v, 64) * 0.6 + fine * 0.4;
      const cxi = Math.floor(x / cellPx);
      const cyi = Math.floor(y / cellPx);
      const fx = x - cxi * cellPx;
      const fy = y - cyi * cellPx;
      const edge = Math.min(fx, cellPx - fx, fy, cellPx - fy);
      const seam = 1 - smoothstep(1.2, 4.4, edge);
      const edgeWear = (1 - smoothstep(3.5, 11.0, edge)) * smoothstep(0.45, 0.8, med) * 0.45;
      const panelRnd = hashCell(cxi, cyi, seed);
      const paintAmt = clamp01(smoothstep(0.32, 0.62, big) * 0.8 + (panelRnd > 0.55 ? 0.35 : 0));
      const t = clamp01(0.28 + big * 0.42 + brushed * 0.18 + (panelRnd - 0.5) * 0.2);

      ramp3(P.dark, P.base, P.light, t, rgb);
      tint(rgb, P.paint, smoothstep(0.35, 0.95, paintAmt) * 0.72);
      tint(rgb, P.light, smoothstep(0.66, 0.82, med) * 0.5 + edgeWear);
      tint(rgb, P.grime, smoothstep(0.58, 0.85, fine) * 0.28);
      tint(rgb, P.dark, seam * 0.9);
      const ao = 0.88 + 0.12 * big;
      rgb[0] *= ao;
      rgb[1] *= ao;
      rgb[2] *= ao;

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.52 + (big - 0.5) * 0.24 + brushed * 0.12 - seam * 0.55));
      writeGray(rgh, x, y, size, clamp01(0.48 + (med - 0.5) * 0.34 - seam * 0.08 - paintAmt * 0.06 - edgeWear * 0.25));
      writeGray(met, x, y, size, clamp01(0.88 - paintAmt * 0.34 - seam * 0.3 + edgeWear * 0.25));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);
  commit(met);

  // Rivets along the panel seams.
  for (let i = 0; i < panels; i++) {
    for (let k = 0; k < 5; k++) {
      const off = 16 + k * ((cellPx - 32) / 4);
      const pts: [number, number][] = [
        [i * cellPx + 18, off],
        [i * cellPx + cellPx - 18, off],
        [off, i * cellPx + 18],
        [off, i * cellPx + cellPx - 18],
      ];
      for (const [px, py] of pts) {
        drawRivet(col.ctx, size, px, py, 5.2, P.rivet, 'rgba(15,18,22,0.95)');
        drawRivet(hgt.ctx, size, px, py, 5.6, '#ffffff', '#8a8a8a');
      }
    }
  }

  // Grime drips.
  const dripRnd = mulberry32(seed ^ 0x2f9be6b1);
  col.ctx.save();
  for (let i = 0; i < 22; i++) {
    const px = dripRnd() * size;
    const py = dripRnd() * size;
    const len = 32 + dripRnd() * 88;
    const g = col.ctx.createLinearGradient(px, py, px, py + len);
    g.addColorStop(0, rgbCss(P.grime, 0.34));
    g.addColorStop(1, rgbCss(P.grime, 0));
    col.ctx.fillStyle = g;
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        const x0 = px + ox;
        const y0 = py + oy;
        if (x0 < -14 || x0 > size + 14 || y0 < -len || y0 > size) continue;
        col.ctx.fillRect(x0 - 2.2, y0, 4.4, len);
      }
    }
  }
  col.ctx.restore();

  drawScratches(col.ctx, size, mulberry32(seed ^ 0x5d1f3a21), 40, 'rgba(230,240,245,1)', 0.06, 0.28, 10, 44, 1.1);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x77aa1100), 20, 'rgba(5,8,12,1)', 0.12, 0.3, 12, 48, 1.3);
  drawScratches(hgt.ctx, size, mulberry32(seed ^ 0x77aa1100), 20, 'rgba(0,0,0,1)', 0.3, 0.5, 12, 48, 1.3);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: met.canvas };
}

// ---------------------------------------------------------------------------
// Builders: crate (512 — corrugated military ISO container)
// ---------------------------------------------------------------------------

function buildCrate(theme: MapTheme, seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const P = CRATE_PAL[theme];
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const met = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const frameW = size * 0.085;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 3, 0.5);
      const fine = noise.fbm(u, v, 36, 2, 0.5);
      const edge = Math.min(x, size - 1 - x, y, size - 1 - y);
      const frame = 1 - smoothstep(frameW - 1.5, frameW + 2.5, edge);
      const bevel = (1 - smoothstep(frameW, frameW + 10, edge)) * (1 - frame);
      // Corrugated steel container ribs (10 vertical corrugations across the panel).
      const ribPh = (u * 10) % 1;
      const ribD = Math.min(ribPh, 1 - ribPh) * (size / 10);
      const rib = (1 - smoothstep(4.5, 10.5, ribD)) * (1 - frame);
      const chip = smoothstep(0.68, 0.85, fine) * (frame * 0.4 + rib * 0.25);

      ramp3(P.dark, P.base, P.light, clamp01(0.3 + big * 0.42 + fine * 0.2), rgb);
      tint(rgb, P.grime, smoothstep(0.62, 0.85, fine) * 0.24);
      tint(rgb, P.light, frame * 0.24 + rib * 0.34 + chip * 0.4);
      tint(rgb, P.dark, bevel * 0.48);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.42 + (big - 0.5) * 0.18 + fine * 0.08 + frame * 0.36 + rib * 0.32 - bevel * 0.22));
      writeGray(rgh, x, y, size, clamp01(0.56 + (big - 0.5) * 0.24 - frame * 0.08 + (fine - 0.5) * 0.16 - chip * 0.25));
      writeGray(met, x, y, size, clamp01(0.64 - bevel * 0.1 + (fine - 0.5) * 0.14 + chip * 0.25));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);
  commit(met);

  // Hazard stripe band across the middle.
  const bandTop = size * 0.43;
  const bandBot = size * 0.57;
  const innerX = frameW + 14;
  const innerW = size - innerX * 2;
  col.ctx.save();
  col.ctx.beginPath();
  col.ctx.rect(innerX, bandTop, innerW, bandBot - bandTop);
  col.ctx.clip();
  col.ctx.fillStyle = rgbCss(P.band);
  col.ctx.fillRect(0, bandTop, size, bandBot - bandTop);
  col.ctx.fillStyle = rgbCss(P.bandDark);
  const step = 48;
  const bandH = bandBot - bandTop;
  for (let sx = -size; sx < size * 2; sx += step) {
    col.ctx.beginPath();
    col.ctx.moveTo(sx, bandBot + 4);
    col.ctx.lineTo(sx + 24, bandBot + 4);
    col.ctx.lineTo(sx + 24 + bandH, bandTop - 4);
    col.ctx.lineTo(sx + bandH, bandTop - 4);
    col.ctx.closePath();
    col.ctx.fill();
  }
  col.ctx.restore();

  // Bump the band a touch in the height map.
  hgt.ctx.save();
  hgt.ctx.globalAlpha = 0.16;
  hgt.ctx.fillStyle = '#ffffff';
  hgt.ctx.fillRect(innerX, bandTop, innerW, bandH);
  hgt.ctx.restore();

  // Stencil marks (cargo unit markings, directional arrow, manifest barcode).
  col.ctx.save();
  col.ctx.fillStyle = rgbCss(P.mark);
  col.ctx.globalAlpha = 0.76;
  const mx = frameW + 26;
  const my = frameW + 24;
  col.ctx.fillRect(mx, my, 68, 13);
  col.ctx.fillRect(mx, my + 22, 44, 9);
  col.ctx.fillRect(mx, my + 40, 56, 9);
  const ax = size - frameW - 68;
  const ay = frameW + 24;
  col.ctx.beginPath();
  col.ctx.moveTo(ax, ay);
  col.ctx.lineTo(ax + 34, ay + 24);
  col.ctx.lineTo(ax + 15, ay + 24);
  col.ctx.lineTo(ax + 15, ay + 46);
  col.ctx.lineTo(ax - 15, ay + 46);
  col.ctx.lineTo(ax - 15, ay + 24);
  col.ctx.lineTo(ax - 34, ay + 24);
  col.ctx.closePath();
  col.ctx.fill();
  const bx0 = frameW + 28;
  const by0 = size - frameW - 44;
  for (let i = 0; i < 10; i++) {
    const w = 2 + ((i * 7 + 3) % 5);
    col.ctx.fillRect(bx0 + i * 9, by0, w, 26);
  }
  col.ctx.restore();

  // Corner twist-lock castings and edge bolts.
  const bolts: [number, number][] = [
    [22, 22],
    [size - 22, 22],
    [22, size - 22],
    [size - 22, size - 22],
    [size / 2, 22],
    [size / 2, size - 22],
    [22, size / 2],
    [size - 22, size / 2],
  ];
  for (const [px, py] of bolts) {
    drawRivet(col.ctx, size, px, py, 6.2, rgbCss(P.mark), 'rgba(10,10,8,0.95)');
    drawRivet(hgt.ctx, size, px, py, 6.8, '#ffffff', '#8c8c8c');
  }

  drawScratches(col.ctx, size, mulberry32(seed ^ 0x2d91c3a7), 38, 'rgba(240,236,220,1)', 0.06, 0.24, 10, 44, 1.2);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x6b2f44a1), 24, 'rgba(8,8,6,1)', 0.12, 0.3, 14, 52, 1.4);
  drawScratches(hgt.ctx, size, mulberry32(seed ^ 0x6b2f44a1), 24, 'rgba(0,0,0,1)', 0.25, 0.45, 14, 52, 1.4);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: met.canvas };
}

// ---------------------------------------------------------------------------
// Builders: stone (512)
// ---------------------------------------------------------------------------

function buildStone(theme: MapTheme, seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const P = STONE_PAL[theme];
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const rows = 4;
  const cols = 2;
  const blockH = size / rows;
  const blockW = size / cols;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 5, 4, 0.5);
      const fine = noise.value(u, v, 40) * 0.5 + noise.value(u, v + 0.013, 40) * 0.5;
      const ry = v * rows;
      const row = Math.floor(ry);
      const fy = ry - row;
      const cx = u * cols + (row % 2) * 0.5;
      const colF = cx - Math.floor(cx);
      const dx = Math.min(colF, 1 - colF) * blockW;
      const dy = Math.min(fy, 1 - fy) * blockH;
      const edge = Math.min(dx, dy);
      const seam = 1 - smoothstep(1.4, 5.0, edge);
      const blockRnd = hashCell(Math.floor(cx), row, seed);
      const mossM = smoothstep(0.55, 0.72, noise.fbm(u, v, 5, 3, 0.55)) * seam;

      ramp3(P.dark, P.base, P.light, clamp01(0.28 + big * 0.42 + (blockRnd - 0.5) * 0.25 + fine * 0.12), rgb);
      tint(rgb, P.seam, seam * 0.92);
      tint(rgb, P.moss, mossM * 1.1);
      const ao = 0.86 + 0.14 * big;
      rgb[0] *= ao;
      rgb[1] *= ao;
      rgb[2] *= ao;

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.55 + (big - 0.5) * 0.3 + fine * 0.15 - seam * 0.55 + mossM * 0.05));
      writeGray(rgh, x, y, size, clamp01(0.86 + (fine - 0.5) * 0.12 + mossM * 0.05));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  // Engraved runes on most blocks.
  const glyphSeed = seed ^ 0x7093e1c5;
  const glyphs = (ctx: CanvasRenderingContext2D, color: string, width: number) => {
    const r = mulberry32(glyphSeed);
    for (let row = 0; row < rows; row++) {
      for (let c = 0; c < cols; c++) {
        const cx = (c + 0.5) * blockW + (row % 2) * blockW * 0.5;
        const cy = (row + 0.5) * blockH;
        if (r() < 0.4) continue;
        drawGlyph(ctx, size, cx, cy, 17, r, color, width);
      }
    }
  };
  glyphs(col.ctx, 'rgba(18,16,12,0.6)', 2.4);
  glyphs(hgt.ctx, 'rgba(0,0,0,0.8)', 2.8);
  // Faint theme glow inside the carved runes for citadel/forge.
  if (theme === 'citadel' || theme === 'forge') {
    col.ctx.save();
    col.ctx.globalAlpha = 0.42;
    glyphs(col.ctx, P.glow, 1.2);
    col.ctx.restore();
  }

  drawFractures(col.ctx, size, mulberry32(seed ^ 0x3a5e77b1), 7, 'rgba(12,10,8,0.5)', 1.2);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x3a5e77b1), 7, 'rgba(0,0,0,0.75)', 1.4);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x61d2c9a3), 22, 'rgba(235,228,210,1)', 0.05, 0.15, 8, 30, 0.9);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

// ---------------------------------------------------------------------------
// Builders: snow / ice (256)
// ---------------------------------------------------------------------------

function buildSnow(seed: number): SurfaceBuffers {
  const size = layerSize(256);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const deep = rgbOf('#b6cfe0');
  const base = rgbOf('#ddebf4');
  const hi = rgbOf('#fbfdff');

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 3, 0.5);
      const fine = noise.fbm(u, v, 36, 2, 0.5);
      const warp = noise.fbm(u, v, 4, 2, 0.5) - 0.5;
      const rip = 0.5 + 0.5 * Math.sin((v * 2 + warp * 0.06 + 0.03 * Math.sin(u * TAU * 2)) * TAU * 10);
      const sparkle = noise.value(u, v, 96) > 0.93 ? 1 : 0;

      ramp3(deep, base, hi, clamp01(rip * 0.45 + big * 0.4 + fine * 0.15), rgb);
      tint(rgb, hi, sparkle * 0.85);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(rip * 0.4 + big * 0.35 + fine * 0.2 + sparkle * 0.08));
      writeGray(rgh, x, y, size, clamp01(0.84 + (fine - 0.5) * 0.16 - sparkle * 0.25));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);

  drawScratches(col.ctx, size, mulberry32(seed ^ 0x2ec8a1f3), 20, 'rgba(255,255,255,1)', 0.08, 0.22, 14, 46, 1.4);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: null };
}

function buildIce(seed: number): SurfaceBuffers {
  const size = layerSize(256);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const met = makeLayer(size);
  const noise = new Noise(seed);
  const nCr = new Noise(seed ^ 0x51ed270b);
  const rgb = [0, 0, 0];
  const deep = rgbOf('#5b9fce');
  const base = rgbOf('#a9d8ef');
  const light = rgbOf('#e9f9ff');
  const crack = rgbOf('#2f6d98');
  const white = rgbOf('#ffffff');

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 4, 3, 0.5);
      const fine = noise.fbm(u, v, 30, 2, 0.5);
      const ridge = nCr.ridged(u, v, 4, 3);
      const crackM = smoothstep(0.84, 0.985, ridge);
      const crackHi = smoothstep(0.9, 0.99, ridge);

      ramp3(deep, base, light, clamp01(big * 0.6 + (1 - crackM) * 0.25 + fine * 0.15), rgb);
      tint(rgb, crack, crackM * 0.75);
      tint(rgb, white, crackHi * 0.5);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.5 + (big - 0.5) * 0.3 - crackM * 0.35 + fine * 0.1));
      writeGray(rgh, x, y, size, clamp01(0.3 - crackM * 0.12 + (big - 0.5) * 0.25 + fine * 0.08));
      writeGray(met, x, y, size, clamp01(0.02 + fine * 0.04));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);
  commit(met);

  drawFractures(col.ctx, size, mulberry32(seed ^ 0x1c4d7e91), 6, 'rgba(235,250,255,0.5)', 1.0);
  drawFractures(hgt.ctx, size, mulberry32(seed ^ 0x1c4d7e91), 6, 'rgba(0,0,0,0.5)', 1.1);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: met.canvas };
}

// ---------------------------------------------------------------------------
// Builders: grate (256)
// ---------------------------------------------------------------------------

function buildGrate(theme: MapTheme, seed: number): SurfaceBuffers {
  const size = layerSize(256);
  const P = METAL_PAL[theme];
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const met = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const hole = rgbOf('#05070a');
  const cell = 32;
  const bar = 7;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const gx = x % cell;
      const gy = y % cell;
      const barX = gx < bar;
      const barY = gy < bar;
      const fine = noise.fbm(u, v, 32, 2, 0.5);
      const big = noise.fbm(u, v, 4, 3, 0.5);

      if (barX || barY) {
        const bumpX = barX ? 1 - Math.abs(gx - (bar - 1) / 2) / ((bar - 1) / 2) : 0;
        const bumpY = barY ? 1 - Math.abs(gy - (bar - 1) / 2) / ((bar - 1) / 2) : 0;
        const bump = Math.max(bumpX, bumpY);
        ramp3(P.dark, P.base, P.light, clamp01(0.2 + bump * 0.5 + (big - 0.5) * 0.3 + (fine - 0.5) * 0.2), rgb);
        // Rivet-like highlight at bar intersections.
        const ix = barX ? gx : 99;
        const iy = barY ? gy : 99;
        const rd = Math.hypot(ix - 3, iy - 3);
        const rivet = barX && barY ? 1 - smoothstep(1.4, 3.2, rd) : 0;
        tint(rgb, P.light, rivet * 0.6);
        writeRgb(col, x, y, size, rgb);
        writeGray(hgt, x, y, size, clamp01(0.5 + bump * 0.36 + rivet * 0.12));
        writeGray(rgh, x, y, size, clamp01(0.44 + (1 - bump) * 0.18 + (fine - 0.5) * 0.16));
        writeGray(met, x, y, size, clamp01(0.9 - (1 - bump) * 0.1));
      } else {
        ramp3(hole, rgbOf('#0a1016'), rgbOf('#141c24'), clamp01(0.3 + fine * 0.6), rgb);
        writeRgb(col, x, y, size, rgb);
        writeGray(hgt, x, y, size, 0.04);
        writeGray(rgh, x, y, size, clamp01(0.92 + (fine - 0.5) * 0.08));
        writeGray(met, x, y, size, 0.12);
      }
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);
  commit(met);

  drawScratches(col.ctx, size, mulberry32(seed ^ 0x4b21e9d7), 18, 'rgba(220,235,240,1)', 0.06, 0.22, 6, 22, 0.8);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: met.canvas };
}

// ---------------------------------------------------------------------------
// Builders: armor (256, theme independent)
// ---------------------------------------------------------------------------

function buildArmor(seed: number): SurfaceBuffers {
  const size = layerSize(512);
  const col = makeLayer(size);
  const hgt = makeLayer(size);
  const rgh = makeLayer(size);
  const met = makeLayer(size);
  const noise = new Noise(seed);
  const rgb = [0, 0, 0];
  const dark = rgbOf('#0c0e13');
  const base = rgbOf('#1d212a');
  const light = rgbOf('#3a4250');
  const dust = rgbOf('#343943');
  const scratch = 'rgba(150,165,185,1)';

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const big = noise.fbm(u, v, 6, 4, 0.5);
      const fine = noise.fbm(u, v, 40, 2, 0.5);
      const sy = Math.abs(v - 0.5) * size;
      const sx = Math.abs(u - 0.5) * size;
      const seam = 1 - smoothstep(1.2, 3.6, Math.min(sy, sx));
      const wear = smoothstep(0.62, 0.8, noise.fbm(u, v, 4, 2, 0.5));

      ramp3(dark, base, light, clamp01(0.25 + big * 0.45 + fine * 0.15), rgb);
      tint(rgb, dust, wear * 0.3);
      tint(rgb, dark, seam * 0.85);

      writeRgb(col, x, y, size, rgb);
      writeGray(hgt, x, y, size, clamp01(0.5 + (big - 0.5) * 0.18 + fine * 0.12 - seam * 0.45));
      writeGray(rgh, x, y, size, clamp01(0.42 + (big - 0.5) * 0.3 + (fine - 0.5) * 0.2 + seam * 0.1 + wear * 0.12));
      writeGray(met, x, y, size, clamp01(0.92 - seam * 0.35 - wear * 0.2));
    }
  }
  commit(col);
  commit(hgt);
  commit(rgh);
  commit(met);

  // Micro-scratches and scuffs.
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x7d3b1c9f), 78, scratch, 0.08, 0.3, 10, 44, 0.9);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x1f9c4a33), 16, 'rgba(190,205,225,1)', 0.08, 0.2, 18, 56, 2.0);
  drawScratches(col.ctx, size, mulberry32(seed ^ 0x52e7b0c1), 18, 'rgba(2,3,5,1)', 0.16, 0.34, 12, 42, 1.2);
  drawScratches(hgt.ctx, size, mulberry32(seed ^ 0x7d3b1c9f), 78, 'rgba(0,0,0,1)', 0.25, 0.5, 10, 44, 1.0);
  drawScratches(hgt.ctx, size, mulberry32(seed ^ 0x52e7b0c1), 18, 'rgba(0,0,0,1)', 0.35, 0.55, 12, 42, 1.3);

  return { color: col.canvas, height: hgt.canvas, rough: rgh.canvas, metal: met.canvas };
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

function buildSurface(kind: SurfaceKind, theme: MapTheme, seed: number): SurfaceBuffers {
  switch (kind) {
    case 'rock':
      return buildRock(theme, seed);
    case 'ground':
      return buildGround(theme, seed);
    case 'metal':
      return buildMetal(theme, seed);
    case 'crate':
      return buildCrate(theme, seed);
    case 'stone':
      return buildStone(theme, seed);
    case 'snow':
      return buildSnow(seed);
    case 'ice':
      return buildIce(seed);
    case 'grate':
      return buildGrate(theme, seed);
    case 'armor':
      return buildArmor(seed);
    default:
      throw new Error(`Unknown surface kind: ${String(kind)}`);
  }
}
