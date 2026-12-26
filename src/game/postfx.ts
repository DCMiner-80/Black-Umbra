import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import type { MapTheme, Quality } from '../../shared/types';

export interface PostFXOptions {
  quality: Quality;
  theme: MapTheme;
  width: number;
  height: number;
  pixelRatio: number;
}

export interface PostFXFrame {
  /** 0..1 transient boost for lightning / explosion light flashes. */
  flash?: number;
  /** 0..1 low-health damage vignette amount. */
  damage?: number;
  /** 0..1 speed / boost feel. */
  speed?: number;
}

interface GradeTuning {
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  grain: number;
  vignette: number;
  chroma: number;
  contrast: number;
  saturation: number;
  grade: number;
}

const TUNING: Record<Exclude<Quality, 'low'>, GradeTuning> = {
  medium: {
    bloomStrength: 0.3,
    bloomRadius: 0.55,
    bloomThreshold: 0.86,
    grain: 0.026,
    vignette: 0.36,
    chroma: 0.0022,
    contrast: 1.055,
    saturation: 1.07,
    grade: 0.9,
  },
  high: {
    bloomStrength: 0.38,
    bloomRadius: 0.6,
    bloomThreshold: 0.84,
    grain: 0.022,
    vignette: 0.38,
    chroma: 0.0028,
    contrast: 1.065,
    saturation: 1.09,
    grade: 0.95,
  },
};

const THEME_SATURATION: Record<MapTheme, number> = {
  canyon: 1.06,
  citadel: 1.1,
  frost: 0.98,
  forge: 1.08,
};

const GRADE_SHADER = {
  name: 'UmbraGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    resolution: { value: new THREE.Vector2(1280, 720) },
    time: { value: 0 },
    flash: { value: 0 },
    damage: { value: 0 },
    speed: { value: 0 },
    grain: { value: 0.024 },
    vignette: { value: 0.36 },
    chroma: { value: 0.0024 },
    contrast: { value: 1.06 },
    saturation: { value: 1.07 },
    gradeAmount: { value: 0.92 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 resolution;
    uniform float time;
    uniform float flash;
    uniform float damage;
    uniform float speed;
    uniform float grain;
    uniform float vignette;
    uniform float chroma;
    uniform float contrast;
    uniform float saturation;
    uniform float gradeAmount;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    vec3 toDisplay(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
    }

    vec3 toLinear(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(2.2));
    }

    void main() {
      vec2 uv = vUv;
      vec2 center = uv - 0.5;
      float r2 = dot(center, center);

      // Very light lateral chromatic aberration toward the frame edges.
      vec2 ca = center * r2 * chroma;
      vec3 hdr;
      hdr.r = texture2D(tDiffuse, uv + ca).r;
      hdr.g = texture2D(tDiffuse, uv).g;
      hdr.b = texture2D(tDiffuse, uv - ca).b;

      // Lightning / explosion exposure lift.
      hdr *= 1.0 + flash * 0.6;

      // Grade in a display-like space so the look is predictable, then convert
      // back to linear HDR for the ACES tone-mapping OutputPass.
      vec3 c = toDisplay(hdr);
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));

      // Split tone: teal shadows, warm highlights.
      float shadowW = 1.0 - smoothstep(0.02, 0.44, luma);
      float highW = smoothstep(0.42, 1.0, luma);
      c += vec3(-0.012, 0.008, 0.032) * shadowW * gradeAmount;
      c *= mix(vec3(1.0), vec3(1.055, 1.0, 0.925), highW * gradeAmount);

      // Contrast around perceptual mid grey, then saturation.
      c = (c - 0.42) * contrast + 0.42;
      float graded = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(graded), c, saturation);

      // Soft cinematic vignette.
      float vig = smoothstep(0.16, 0.82, r2 * 1.9);
      c *= 1.0 - vig * vignette;

      // Low-health damage pulse hugging the frame edges.
      float edge = smoothstep(0.6, 1.0, sqrt(r2) * 1.42);
      float pulse = 0.82 + 0.18 * sin(time * 7.0);
      c.r += edge * damage * 0.34 * pulse;
      c.g *= 1.0 - edge * damage * 0.18;
      c.b *= 1.0 - edge * damage * 0.18;

      // Subtle speed/boost edge tint.
      c += edge * speed * vec3(0.03, 0.06, 0.075);

      // Animated film grain, stronger in the shadows. Grain cells stay a
      // consistent visual size across resolutions.
      float grainScale = max(1.0, resolution.y / 900.0);
      vec2 gcoord = floor(gl_FragCoord.xy / grainScale);
      float frameStep = floor(time * 24.0);
      float n = hash12(gcoord + vec2(frameStep * 17.0, frameStep * 9.0));
      c += (n - 0.5) * grain * (0.45 + 0.55 * (1.0 - smoothstep(0.0, 0.85, graded)));

      c = clamp(c, 0.0, 4.0);
      gl_FragColor = vec4(toLinear(c), 1.0);
    }
  `,
};

interface GradeUniforms {
  [name: string]: THREE.IUniform;
}

/**
 * Cinematic post-processing chain: render -> bloom -> colour grade -> tone map
 * (-> FXAA on high). Falls back to a direct render on low quality or when the
 * composer cannot be created, so the game always draws.
 */
export class PostFX {
  readonly enabled: boolean;

  private readonly renderer: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private outputPass: OutputPass | null = null;
  private fxaaPass: FXAAPass | null = null;
  private gradeUniforms: GradeUniforms | null = null;

  private width: number;
  private height: number;
  private pixelRatio: number;
  private time = 0;
  private flash = 0;
  private damage = 0;
  private speed = 0;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    opts: PostFXOptions,
  ) {
    this.renderer = renderer;
    this.enabled = false;
    this.width = Math.max(1, opts.width);
    this.height = Math.max(1, opts.height);
    this.pixelRatio = Math.max(0.5, opts.pixelRatio);

    if (opts.quality === 'low') return;

    try {
      const quality = opts.quality === 'high' ? 'high' : 'medium';
      const tune = TUNING[quality];
      const effectiveW = Math.max(1, Math.round(this.width * this.pixelRatio));
      const effectiveH = Math.max(1, Math.round(this.height * this.pixelRatio));

      const composer = new EffectComposer(renderer);
      composer.setPixelRatio(this.pixelRatio);
      composer.setSize(this.width, this.height);

      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(effectiveW, effectiveH),
        tune.bloomStrength,
        tune.bloomRadius,
        tune.bloomThreshold,
      );
      composer.addPass(bloomPass);

      const gradePass = new ShaderPass(GRADE_SHADER);
      const uniforms = gradePass.uniforms as GradeUniforms;
      uniforms.grain.value = tune.grain;
      uniforms.vignette.value = tune.vignette;
      uniforms.chroma.value = tune.chroma;
      uniforms.contrast.value = tune.contrast;
      uniforms.saturation.value = tune.saturation * (THEME_SATURATION[opts.theme] ?? 1);
      uniforms.gradeAmount.value = tune.grade;
      uniforms.resolution.value.set(effectiveW, effectiveH);
      composer.addPass(gradePass);

      const outputPass = new OutputPass();
      composer.addPass(outputPass);

      let fxaaPass: FXAAPass | null = null;
      if (quality === 'high') {
        try {
          // FXAA runs after the tone-mapped sRGB output.
          fxaaPass = new FXAAPass();
          composer.addPass(fxaaPass);
        } catch {
          fxaaPass = null;
        }
      }

      this.composer = composer;
      this.renderPass = renderPass;
      this.bloomPass = bloomPass;
      this.gradePass = gradePass;
      this.gradeUniforms = uniforms;
      this.outputPass = outputPass;
      this.fxaaPass = fxaaPass;
      this.enabled = true;

      this.setSize(this.width, this.height, this.pixelRatio);
    } catch {
      this.enabled = false;
      this.gradeUniforms = null;
      this.safeDisposeChain();
    }
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const pr = Math.max(0.5, pixelRatio);
    if (!this.enabled || !this.composer) {
      this.pixelRatio = pr;
      return;
    }
    try {
      const effectiveW = Math.max(1, Math.round(this.width * pr));
      const effectiveH = Math.max(1, Math.round(this.height * pr));
      // Only touch the composer ratio when it changes: setPixelRatio re-sizes the
      // targets with the old CSS size. EffectComposer.setSize then applies the new
      // CSS size and resizes every pass (bloom, grade, FXAA) itself.
      if (Math.abs(pr - this.pixelRatio) > 1e-4) this.composer.setPixelRatio(pr);
      this.pixelRatio = pr;
      this.composer.setSize(this.width, this.height);
      if (this.gradeUniforms) this.gradeUniforms.resolution.value.set(effectiveW, effectiveH);
    } catch {
      // A resize failure must never stop rendering; keep the last valid size.
    }
  }

  update(dt: number, time: number, frame?: PostFXFrame): void {
    if (!this.enabled || !this.gradeUniforms) return;
    this.time = time;
    const step = Math.min(0.1, Math.max(0, dt));
    const targetFlash = clamp01(frame?.flash ?? 0);
    const targetDamage = clamp01(frame?.damage ?? 0);
    const targetSpeed = clamp01(frame?.speed ?? 0);
    if (step <= 0) {
      this.flash = targetFlash;
      this.damage = targetDamage;
      this.speed = targetSpeed;
    } else {
      this.flash += (targetFlash - this.flash) * Math.min(1, step * 16);
      this.damage += (targetDamage - this.damage) * Math.min(1, step * 10);
      this.speed += (targetSpeed - this.speed) * Math.min(1, step * 6);
    }
    const u = this.gradeUniforms;
    u.time.value = time;
    u.flash.value = this.flash;
    u.damage.value = this.damage;
    u.speed.value = this.speed;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (this.enabled && this.composer && this.renderPass && !this.disposed) {
      try {
        this.renderPass.scene = scene;
        this.renderPass.camera = camera;
        this.composer.render();
        return;
      } catch {
        // EffectComposer does not restore the render target when a pass throws;
        // clear it so the direct fallback draws to the screen, not into an HDR target.
        try {
          this.renderer.setRenderTarget(null);
        } catch {
          // Ignore.
        }
      }
    }
    this.renderer.render(scene, camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.safeDisposeChain();
  }

  private safeDisposeChain(): void {
    const safe = (fn: () => void) => {
      try {
        fn();
      } catch {
        // Ignore disposal errors.
      }
    };
    const composer = this.composer;
    if (composer) {
      // Composer.dispose() destroys the render targets and the internal copy pass.
      safe(() => composer.dispose());
    }
    const passes = [this.fxaaPass, this.outputPass, this.gradePass, this.bloomPass, this.renderPass];
    for (const p of passes) {
      if (!p) continue;
      safe(() => p.dispose());
    }
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.gradePass = null;
    this.outputPass = null;
    this.fxaaPass = null;
    this.gradeUniforms = null;
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

// ---------------------------------------------------------------------------
// Procedural environment map (reflections for PBR metals)
// ---------------------------------------------------------------------------

interface EnvTheme {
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
}

const ENV_THEMES: Record<MapTheme, EnvTheme> = {
  canyon: {
    top: '#0a2531',
    upper: '#26505b',
    horizon: '#ff9558',
    horizonGlow: '#ffd79a',
    ground: '#2a211c',
    groundDeep: '#120d0b',
    sun: '#fff0d2',
    sunGlow: '#ff9a4f',
    bars: ['#6ff0ff', '#9ff6ff', '#ffc36b'],
    cloud: '#3d4f58',
  },
  citadel: {
    top: '#070a1c',
    upper: '#231d52',
    horizon: '#b45bff',
    horizonGlow: '#ff6ad5',
    ground: '#0d0e20',
    groundDeep: '#050510',
    sun: '#ffe0ff',
    sunGlow: '#c06bff',
    bars: ['#8b7dff', '#ff4fd8', '#ffd166'],
    cloud: '#2c2a5a',
  },
  frost: {
    top: '#12314a',
    upper: '#5f95bd',
    horizon: '#e8f4ff',
    horizonGlow: '#ffffff',
    ground: '#3d5a70',
    groundDeep: '#16242f',
    sun: '#ffffff',
    sunGlow: '#bfe6ff',
    bars: ['#7fe8ff', '#d4f4ff', '#ffcf8a'],
    cloud: '#8fb1c9',
  },
  forge: {
    top: '#0d0a22',
    upper: '#3a2470',
    horizon: '#ff9d4d',
    horizonGlow: '#ffd166',
    ground: '#1a1428',
    groundDeep: '#090612',
    sun: '#ffe1a8',
    sunGlow: '#ffb14d',
    bars: ['#ffc857', '#b3a2ff', '#7defff'],
    cloud: '#3f3470',
  },
};

function drawEnvironment(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, t: EnvTheme): void {
  const w = canvas.width;
  const h = canvas.height;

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

  // Soft cloud bands above the horizon.
  ctx.save();
  ctx.globalAlpha = 0.35;
  const cloudRng = mulberry(1337);
  for (let i = 0; i < 26; i++) {
    const cx = cloudRng() * w;
    const cy = h * (0.18 + cloudRng() * 0.24);
    const rw = 50 + cloudRng() * 150;
    const rh = 8 + cloudRng() * 22;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rw);
    g.addColorStop(0, t.cloud);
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

  // Low sun with a wide warm halo.
  const sunX = w * 0.5;
  const sunY = h * 0.445;
  const halo = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.34);
  halo.addColorStop(0, hexA(t.sunGlow, 0.85));
  halo.addColorStop(0.35, hexA(t.sunGlow, 0.4));
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  const core = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.055);
  core.addColorStop(0, hexA(t.sun, 1));
  core.addColorStop(0.5, hexA(t.sun, 0.8));
  core.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = core;
  ctx.fillRect(sunX - h * 0.2, sunY - h * 0.2, h * 0.4, h * 0.4);

  // Neon / emissive light bars around the horizon so glossy metal picks up
  // teal or accent streak reflections.
  const barRng = mulberry(4242);
  for (let i = 0; i < 14; i++) {
    const bx = barRng() * w;
    const bw = 3 + barRng() * 10;
    const bh = 14 + barRng() * 46;
    const by = h * 0.47 + barRng() * h * 0.06;
    const color = t.bars[i % t.bars.length];
    const g = ctx.createLinearGradient(0, by - bh, 0, by + bh);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, hexA(color, 0.65));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(bx - bw / 2, by - bh, bw, bh * 2);
    const bloom = ctx.createRadialGradient(bx, by, 0, bx, by, bw * 4.5);
    bloom.addColorStop(0, hexA(color, 0.32));
    bloom.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bloom;
    ctx.fillRect(bx - bw * 4.5, by - bw * 4.5, bw * 9, bw * 9);
  }

  // Faint ground bounce from the horizon glow.
  const bounce = ctx.createLinearGradient(0, h * 0.5, 0, h * 0.78);
  bounce.addColorStop(0, hexA(t.horizonGlow, 0.3));
  bounce.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bounce;
  ctx.fillRect(0, h * 0.5, w, h * 0.3);
  ctx.restore();

  // Darken the nadir slightly so undersides of metal stay grounded.
  const nadir = ctx.createLinearGradient(0, h * 0.66, 0, h);
  nadir.addColorStop(0, 'rgba(0,0,0,0)');
  nadir.addColorStop(1, 'rgba(0,0,0,0.55)');
  ctx.fillStyle = nadir;
  ctx.fillRect(0, h * 0.66, w, h * 0.34);
}

function hexA(hex: string, alpha: number): string {
  // Canvas fills stay in sRGB; parse the hex bytes directly instead of using
  // THREE.Color (which converts to linear working space).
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

/**
 * Builds a procedural equirectangular environment for the theme and prefilters
 * it with PMREMGenerator for `scene.environment` reflections. Returns null on
 * failure; the renderer works fine without it.
 */
export function createEnvironmentMap(
  renderer: THREE.WebGLRenderer,
  theme: MapTheme,
): { texture: THREE.Texture; dispose(): void } | null {
  let source: THREE.CanvasTexture | null = null;
  let pmrem: THREE.PMREMGenerator | null = null;
  try {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    drawEnvironment(canvas, ctx, ENV_THEMES[theme] ?? ENV_THEMES.canyon);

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
