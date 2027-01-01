import * as THREE from 'three';
import type { MapTheme, Quality } from '../../../shared/types';
import { resolveRenderProfile } from './renderQuality';

/**
 * High-resolution procedural environment lighting for PBR reflections.
 * Every arena theme paints its own sky, terrain horizon and practical light
 * sources into an equirectangular canvas, then PMREMGenerator prefilters it
 * into a mip-chained radiance map for `scene.environment`.
 */
interface EnvPalette {
  top: string;
  upper: string;
  horizon: string;
  horizonGlow: string;
  ground: string;
  groundDeep: string;
  sun: string;
  sunGlow: string;
  bars: string[];
  cloud: string;
  ridge: string;
  ridgeFar: string;
}

const ENV_THEMES: Record<MapTheme, EnvPalette> = {
  canyon: {
    top: '#22313c',
    upper: '#4d5f6b',
    horizon: '#c79d78',
    horizonGlow: '#e6c8a6',
    ground: '#3a3028',
    groundDeep: '#171310',
    sun: '#fff0d8',
    sunGlow: '#e7b27b',
    bars: ['#d9b07a', '#b9c2c7', '#e8d2ae'],
    cloud: '#5c646a',
    ridge: '#4a3a2e',
    ridgeFar: '#7d6857',
  },
  citadel: {
    top: '#161d24',
    upper: '#35414b',
    horizon: '#8c9298',
    horizonGlow: '#c2b29d',
    ground: '#25282b',
    groundDeep: '#101214',
    sun: '#f1e5d6',
    sunGlow: '#c9a47e',
    bars: ['#c6a273', '#9aa6ad', '#dfd2bd'],
    cloud: '#3a4249',
    ridge: '#1d252d',
    ridgeFar: '#3a444d',
  },
  frost: {
    top: '#1f3243',
    upper: '#56717f',
    horizon: '#d4dee4',
    horizonGlow: '#eef2f4',
    ground: '#4c5c67',
    groundDeep: '#1c262e',
    sun: '#fff4e2',
    sunGlow: '#e7d2b8',
    bars: ['#d9c7a8', '#b7c9d3', '#e6edf0'],
    cloud: '#8a9ba7',
    ridge: '#c7d6df',
    ridgeFar: '#94aab8',
  },
  forge: {
    top: '#1b1f23',
    upper: '#3b3c3e',
    horizon: '#b78d68',
    horizonGlow: '#e2c19a',
    ground: '#2c2925',
    groundDeep: '#12100e',
    sun: '#ffe3b9',
    sunGlow: '#d2905a',
    bars: ['#d39a5e', '#c7b18f', '#9d9b93'],
    cloud: '#44464a',
    ridge: '#241f1b',
    ridgeFar: '#463d35',
  },
  desert: {
    top: '#24476e',
    upper: '#5f82a3',
    horizon: '#d8be98',
    horizonGlow: '#f0d8b2',
    ground: '#705e48',
    groundDeep: '#2b2219',
    sun: '#fff4dc',
    sunGlow: '#f0c784',
    bars: ['#e3be84', '#d6c3a5', '#c4a97d'],
    cloud: '#c9bba8',
    ridge: '#b89a76',
    ridgeFar: '#d1b591',
  },
  harbor: {
    top: '#1b2631',
    upper: '#3f5060',
    horizon: '#7a8a97',
    horizonGlow: '#aebcc7',
    ground: '#222a32',
    groundDeep: '#0d1217',
    sun: '#eef4f8',
    sunGlow: '#b8cad6',
    bars: ['#c9a06a', '#9bb0be', '#cfd9e0'],
    cloud: '#566470',
    ridge: '#1d2731',
    ridgeFar: '#3c4a55',
  },
};

function hexA(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${alpha})`;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function environmentResolution(quality: Quality): number {
  if (quality === 'ultra') return 2048;
  if (quality === 'low') return 512;
  return Math.max(512, Math.min(2048, resolveRenderProfile(quality).environmentResolution));
}

function drawRidge(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  color: string,
  baseY: number,
  height: number,
  seed: number,
  peaks: number,
): void {
  const rng = mulberry(seed);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, h);
  const step = w / peaks;
  let x = 0;
  let y = baseY;
  ctx.lineTo(0, baseY);
  while (x < w) {
    x += step * (0.55 + rng() * 0.9);
    y = baseY - rng() * height - Math.sin((x / w) * Math.PI) * height * 0.35;
    ctx.lineTo(Math.min(w, x), y);
    x += step * (0.45 + rng() * 0.6);
    ctx.lineTo(Math.min(w, x), baseY - rng() * height * 0.32);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
}

function paintEnvironment(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, t: EnvPalette, quality: Quality): void {
  const w = canvas.width;
  const h = canvas.height;
  const ultra = quality === 'ultra';

  // Vertical sky + ground gradient.
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, t.top);
  sky.addColorStop(0.3, t.upper);
  sky.addColorStop(0.46, t.horizon);
  sky.addColorStop(0.5, t.horizonGlow);
  sky.addColorStop(0.53, t.ground);
  sky.addColorStop(1, t.groundDeep);
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Multi-layer cloud bands above the horizon. Higher tiers paint more layers.
  ctx.save();
  const cloudRng = mulberry(1337);
  const bands = ultra ? 52 : 26;
  for (let i = 0; i < bands; i++) {
    const cx = cloudRng() * w;
    const cy = h * (0.14 + cloudRng() * 0.28);
    const rw = (50 + cloudRng() * 150) * (w / 1024);
    const rh = (8 + cloudRng() * 22) * (h / 512);
    const layerAlpha = i % 3 === 0 ? 0.4 : 0.28;
    ctx.globalAlpha = layerAlpha;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rw);
    g.addColorStop(0, i % 4 === 0 ? t.horizonGlow : t.cloud);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, rh / rw);
    ctx.beginPath();
    ctx.arc(0, 0, rw, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // Horizon glow band.
  const band = ctx.createLinearGradient(0, h * 0.36, 0, h * 0.6);
  band.addColorStop(0, 'rgba(0,0,0,0)');
  band.addColorStop(0.5, hexA(t.horizonGlow, 0.55));
  band.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = band;
  ctx.fillRect(0, h * 0.36, w, h * 0.24);

  // Low sun with a wide warm halo plus a tight specular core for glossy reflections.
  const sunX = w * 0.5;
  const sunY = h * 0.445;
  const halo = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.38);
  halo.addColorStop(0, hexA(t.sunGlow, 0.88));
  halo.addColorStop(0.35, hexA(t.sunGlow, 0.42));
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  const core = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * (ultra ? 0.05 : 0.055));
  core.addColorStop(0, hexA(t.sun, 1));
  core.addColorStop(0.45, hexA(t.sun, 0.9));
  core.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = core;
  ctx.fillRect(sunX - h * 0.2, sunY - h * 0.2, h * 0.4, h * 0.4);

  // Distant terrain ridges on the horizon line: metallic surfaces pick up a
  // darker band below the sky, which reads as grounded outdoor lighting.
  drawRidge(ctx, w, h, t.ridgeFar, h * 0.505, h * 0.045, 9001, ultra ? 24 : 12);
  drawRidge(ctx, w, h, t.ridge, h * 0.52, h * 0.03, 4217, ultra ? 18 : 9);

  // Practical light streaks and local light pools around the horizon.
  const barRng = mulberry(4242);
  const bars = ultra ? 28 : 14;
  for (let i = 0; i < bars; i++) {
    const bx = barRng() * w;
    const bw = (3 + barRng() * 10) * (ultra ? 1.3 : 1);
    const bh = (14 + barRng() * 46) * (ultra ? 1.25 : 1);
    const by = h * 0.47 + barRng() * h * 0.06;
    const color = t.bars[i % t.bars.length];
    const g = ctx.createLinearGradient(0, by - bh, 0, by + bh);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, hexA(color, 0.46));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(bx - bw / 2, by - bh, bw, bh * 2);
    const bloom = ctx.createRadialGradient(bx, by, 0, bx, by, bw * 4.5);
    bloom.addColorStop(0, hexA(color, 0.24));
    bloom.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bloom;
    ctx.fillRect(bx - bw * 4.5, by - bh * 2, bw * 9, bh * 4);
  }
  ctx.restore();

  // Faint ground bounce from the horizon glow.
  const bounce = ctx.createLinearGradient(0, h * 0.5, 0, h * 0.78);
  bounce.addColorStop(0, hexA(t.horizonGlow, 0.3));
  bounce.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bounce;
  ctx.fillRect(0, h * 0.5, w, h * 0.3);

  // Darken the nadir slightly so undersides of metal stay grounded.
  const nadir = ctx.createLinearGradient(0, h * 0.66, 0, h);
  nadir.addColorStop(0, 'rgba(0,0,0,0)');
  nadir.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = nadir;
  ctx.fillRect(0, h * 0.66, w, h * 0.34);
}

/**
 * Builds a procedural equirectangular environment for the theme and prefilters
 * it with PMREMGenerator for `scene.environment` reflections. Returns null on
 * failure; the renderer works fine without it.
 */
export function createEnvironmentMap(
  renderer: THREE.WebGLRenderer,
  theme: MapTheme,
  quality: Quality = 'high',
): { texture: THREE.Texture; dispose(): void } | null {
  let source: THREE.CanvasTexture | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  try {
    if (typeof document === 'undefined') return null;
    const width = environmentResolution(quality);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(256, Math.round(width / 2));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    paintEnvironment(canvas, ctx, ENV_THEMES[theme] ?? ENV_THEMES.canyon, quality);

    source = new THREE.CanvasTexture(canvas);
    source.mapping = THREE.EquirectangularReflectionMapping;
    source.colorSpace = THREE.SRGBColorSpace;
    source.needsUpdate = true;

    pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const target = pmrem.fromEquirectangular(source);
    source.dispose();
    source = null;
    pmrem.dispose();
    pmrem = null;

    let disposed = false;
    return {
      texture: target.texture,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        try {
          target.dispose();
        } catch {
          // Ignore.
        }
      },
    };
  } catch {
    try {
      source?.dispose();
    } catch {
      // Ignore.
    }
    try {
      pmrem?.dispose();
    } catch {
      // Ignore.
    }
    return null;
  }
}
