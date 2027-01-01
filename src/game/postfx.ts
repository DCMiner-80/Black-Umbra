import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { TUNING_CONFIG, onTuningChange } from '../../shared/tuning';
import type { MapTheme, Quality } from '../../shared/types';
import { resolveRenderProfile } from './pbr/renderQuality';

type GtaoDepthMaterial = {
  transparent?: boolean;
  blending?: number;
  depthWrite?: boolean;
};

type GtaoDepthObject = {
  isSprite?: boolean;
  isMesh?: boolean;
  material?: GtaoDepthMaterial | GtaoDepthMaterial[];
};

type GtaoVisibilityHooks = {
  _overrideVisibility?: () => void;
  _visibilityCache?: THREE.Object3D[];
};

/**
 * True for sprites and transparent/blended/depthless meshes. GTAOPass must skip these in
 * its override depth pass, or their billboards show up as solid black boxes at impact.
 */
export function shouldExcludeFromGtaoDepth(obj: GtaoDepthObject): boolean {
  if (obj.isSprite) return true;
  if (!obj.isMesh) return false;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  return mats.some((m) => Boolean(m && (m.transparent || (m.blending !== undefined && m.blending !== THREE.NormalBlending) || m.depthWrite === false)));
}

/**
 * GTAOPass hides Points and Lines for its normal/depth prepass, but not additive glow
 * sprites or transparent FX meshes. Push those onto the pass's own visibility cache so
 * its stock restore step brings them back after the prepass.
 */
export function excludeEffectsFromGtaoDepthPass(pass: GTAOPass, scene: THREE.Scene): void {
  const hooks = pass as unknown as GtaoVisibilityHooks;
  const cache = hooks._visibilityCache;
  if (typeof hooks._overrideVisibility !== 'function' || !Array.isArray(cache)) return;
  const baseOverride = hooks._overrideVisibility.bind(pass);
  hooks._overrideVisibility = () => {
    baseOverride();
    scene.traverse((obj) => {
      if (!obj.visible || !shouldExcludeFromGtaoDepth(obj as unknown as GtaoDepthObject)) return;
      obj.visible = false;
      cache.push(obj);
    });
  };
}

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
  /** 0..1 impulse from energy-shield impacts on the local player. */
  shieldHit?: number;
  /** 0..1 impulse from a shield break on the local player. */
  shieldBreak?: number;
  /** 0..1 EMP / explosion distortion impulse. */
  emp?: number;
  /** 0..1 nearby blast impulse for radial blur and chromatic pulse on ultra. */
  blast?: number;
  /** -1..1 directional camera punch along screen X / Y. */
  hitPunchX?: number;
  hitPunchY?: number;
}

/** Medium quality softens bloom and grain. High reads TUNING_CONFIG.postfx live. */
const MEDIUM_SCALE = { bloom: 0.82, grain: 1.15, vignette: 0.94, grade: 0.94 } as const;

// Tactical grade multipliers keep the live tuning knobs authoritative while
// steering the shipped look toward restrained, modern military contrast.
const TACTICAL_BLOOM = { strength: 0.58, radius: 0.72, threshold: 1.18 } as const;
const TACTICAL_GRADE = { grain: 0.8, vignette: 0.85, chroma: 0.55, contrast: 1.07 } as const;

const THEME_SATURATION: Record<MapTheme, number> = {
  canyon: 0.86,
  citadel: 0.8,
  frost: 0.84,
  forge: 0.84,
  desert: 0.85,
  harbor: 0.82,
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
    grain: { value: 0.018 },
    vignette: { value: 0.32 },
    chroma: { value: 0.0014 },
    contrast: { value: 1.11 },
    saturation: { value: 0.92 },
    gradeAmount: { value: 1 },
    shieldHit: { value: 0 },
    shieldBreak: { value: 0 },
    emp: { value: 0 },
    hitPunch: { value: new THREE.Vector2(0, 0) },
    ssrStrength: { value: 0 },
    empDistortion: { value: 0.018 },
    empChroma: { value: 0.014 },
    empContrast: { value: 0.22 },
    shieldIntensity: { value: 0.85 },
    shieldBreakFlash: { value: 1 },
    punchMax: { value: 1.25 },
    blast: { value: 0 },
    lensFlare: { value: 0 },
    anamorphic: { value: 0 },
    radialBlur: { value: 0 },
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
    uniform float shieldHit;
    uniform float shieldBreak;
    uniform float emp;
    uniform vec2 hitPunch;
    uniform float ssrStrength;
    uniform float empDistortion;
    uniform float empChroma;
    uniform float empContrast;
    uniform float shieldIntensity;
    uniform float shieldBreakFlash;
    uniform float punchMax;
    uniform float blast;
    uniform float lensFlare;
    uniform float anamorphic;
    uniform float radialBlur;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    // Hexagonal cell distance for the energy-shield flare pattern.
    float hexEdge(vec2 p) {
      p.x *= 1.1547;
      p.y += mod(floor(p.x), 2.0) * 0.5;
      vec2 f = abs(fract(p) - 0.5);
      float d = max(f.x * 0.866 + f.y * 0.5, f.y);
      return smoothstep(0.43, 0.5, d);
    }

    vec3 toDisplay(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
    }

    vec3 toLinear(vec3 c) {
      return pow(max(c, vec3(0.0)), vec3(2.2));
    }

    void main() {
      vec2 baseUv = vUv;
      vec2 center = baseUv - 0.5;
      float r = length(center);

      // Directional camera punch (shifts the scene opposite to the incoming hit).
      float punchMag = min(1.0, length(hitPunch));
      vec2 punch = -hitPunch * 0.014 * punchMax;

      // EMP / blast radial shock: ringed UV refraction, strongest mid-frame.
      float empWave = sin(r * 34.0 - time * 30.0) * exp(-r * 2.2);
      vec2 radial = center / max(r, 0.0001);
      vec2 empOffset = radial * empWave * empDistortion * emp;
      vec2 uv = baseUv + punch * (0.55 + r * 1.4) + empOffset;

      // Very light lateral chromatic aberration toward the frame edges, widened by hits.
      float chromaBoost = 1.0 + emp * empChroma * 90.0 + punchMag * 0.9;
      vec2 ca = center * (0.06 + r * 0.9) * chroma * chromaBoost;
      vec3 hdr;
      hdr.r = texture2D(tDiffuse, uv + ca).r;
      hdr.g = texture2D(tDiffuse, uv).g;
      hdr.b = texture2D(tDiffuse, uv - ca).b;

      // Subtle contrast-adaptive micro-sharpening to crisp up concrete, fabric and weapon detail.
      vec2 texel = 1.0 / max(resolution, vec2(320.0));
      vec3 nAvg = (
        texture2D(tDiffuse, uv + vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, uv - vec2(texel.x, 0.0)).rgb +
        texture2D(tDiffuse, uv + vec2(0.0, texel.y)).rgb +
        texture2D(tDiffuse, uv - vec2(0.0, texel.y)).rgb
      ) * 0.25;
      vec3 sharpDelta = clamp(hdr - nAvg, vec3(-0.18), vec3(0.18));
      hdr = max(vec3(0.0), hdr + sharpDelta * (0.18 * gradeAmount));

      // Blast pulse: radial blur with chromatic separation when a nearby explosion hits.
      if (blast > 0.001 && radialBlur > 0.0001) {
        vec3 acc = hdr;
        float blurAmt = blast * radialBlur * 0.04;
        for (int i = 1; i <= 4; i++) {
          float fi = float(i) / 4.0;
          vec2 buv = clamp(uv - radial * blurAmt * fi * (0.35 + r), vec2(0.001), vec2(0.999));
          acc.r += texture2D(tDiffuse, clamp(buv + ca * fi * 1.4, vec2(0.001), vec2(0.999))).r;
          acc.g += texture2D(tDiffuse, buv).g;
          acc.b += texture2D(tDiffuse, clamp(buv - ca * fi * 1.4, vec2(0.001), vec2(0.999))).b;
        }
        hdr = acc / 5.0;
      }

      // Ultra film stack: soft anamorphic streaks and veiling glare on HDR highlights.
      // Gate on a high HDR threshold so sky and ordinary bright surfaces skip the 7 extra taps.
      if ((lensFlare > 0.001 || anamorphic > 0.001) && max(hdr.r, max(hdr.g, hdr.b)) > 1.35) {
        float hl = max(hdr.r, max(hdr.g, hdr.b));
        float bright = smoothstep(1.35, 3.4, hl);
        vec3 streak = vec3(0.0);
        for (int i = -3; i <= 3; i++) {
          float fi = float(i);
          vec2 suv = clamp(uv + vec2(fi * 0.016, 0.0), vec2(0.001), vec2(0.999));
          vec3 s = texture2D(tDiffuse, suv).rgb;
          float sl = max(s.r, max(s.g, s.b));
          streak += s * smoothstep(1.3, 3.2, sl) * (1.0 - abs(fi) / 4.2);
        }
        hdr += vec3(0.72, 0.84, 1.0) * streak * (anamorphic * 0.085 + blast * 0.12);
        hdr += vec3(1.0, 0.85, 0.66) * bright * lensFlare * 0.075 * (0.65 + 0.35 * flash);
      }

      // Lightning / explosion exposure lift.
      hdr *= 1.0 + flash * 0.6;

      // Grade in a display-like space so the look is predictable, then convert
      // back to linear HDR for the ACES tone-mapping OutputPass.
      vec3 c = toDisplay(hdr);
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));

      // Lightweight screen-space glossy reflections: mirror the upper frame into
      // the darker, rougher lower frame with a soft horizontal blur and ripple.
      // This is composited before grading so bloom/contrast keep it grounded.
      // floorMask is zero above this line, so skip the five reflection taps and pow calls there.
      if (ssrStrength > 0.001 && baseUv.y > 0.5) {
        float ripple = sin(baseUv.x * 19.0 + time * 0.7) * 0.004 + sin(baseUv.y * 27.0 - time * 0.5) * 0.003;
        vec2 mUv = vec2(baseUv.x + ripple + center.x * 0.035, clamp(0.97 - baseUv.y * 0.86, 0.02, 0.98));
        vec3 refl = vec3(0.0);
        float wsum = 0.0;
        for (int i = -2; i <= 2; i++) {
          float fi = float(i);
          float w = 1.0 - abs(fi) * 0.32;
          vec2 suv = clamp(mUv + vec2(fi * 0.0045, 0.0), vec2(0.001), vec2(0.999));
          refl += toDisplay(texture2D(tDiffuse, suv).rgb) * w;
          wsum += w;
        }
        refl /= max(wsum, 0.001);
        float reflLuma = dot(refl, vec3(0.2126, 0.7152, 0.0722));
        float floorMask = smoothstep(0.52, 0.94, baseUv.y) * (1.0 - smoothstep(0.22, 0.6, luma));
        float mirrorMask = smoothstep(0.06, 0.36, reflLuma);
        c += refl * floorMask * mirrorMask * ssrStrength * 0.75;
      }

      // Tactical split tone: cool steel/teal shadows, warm sand highlights.
      float shadowW = 1.0 - smoothstep(0.02, 0.44, luma);
      float highW = smoothstep(0.42, 1.0, luma);
      c += vec3(-0.016, 0.002, 0.02) * shadowW * gradeAmount;
      c *= mix(vec3(1.0), vec3(1.05, 1.0, 0.935), highW * gradeAmount);

      // Contrast around perceptual mid grey, then saturation. EMP briefly flattens contrast.
      float liveContrast = mix(contrast, 1.0, clamp(emp * empContrast, 0.0, 0.85));
      c = (c - 0.42) * liveContrast + 0.42;
      float graded = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(graded), c, saturation);

      // Soft cinematic vignette.
      float vig = smoothstep(0.16, 0.82, r * r * 1.9);
      c *= 1.0 - vig * vignette;

      // Low-health damage pulse hugging the frame edges.
      float edge = smoothstep(0.6, 1.0, r * 1.42);
      float pulse = 0.82 + 0.18 * sin(time * 7.0);
      c.r += edge * damage * 0.34 * pulse;
      c.g *= 1.0 - edge * damage * 0.18;
      c.b *= 1.0 - edge * damage * 0.18;

      // Subtle speed/boost edge tint.
      c += edge * speed * vec3(0.03, 0.06, 0.075);

      // Energy shield impact flare: cyan/white edge energy with a scrolling hex lattice.
      if (shieldHit > 0.001) {
        float lattice = hexEdge(baseUv * vec2(resolution.x / max(resolution.y, 1.0), 1.0) * 22.0 + vec2(0.0, time * 0.35));
        float rim = smoothstep(0.18, 0.7, r) * (0.55 + 0.45 * smoothstep(0.35, 0.9, r));
        float hitCore = exp(-r * r * 5.0) * 0.3;
        vec3 shieldCol = vec3(0.34, 0.82, 1.0);
        float flare = (rim * 0.55 + lattice * (0.3 + rim * 0.85) + hitCore) * shieldHit * shieldIntensity;
        c += shieldCol * flare;
        c += vec3(0.55, 0.92, 1.0) * lattice * rim * shieldHit * 0.35;
      }

      // Shield break pop: bright white-cyan burst and radial shard streaks.
      if (shieldBreak > 0.001) {
        float ang = atan(center.y, center.x);
        float shards = smoothstep(0.5, 0.95, abs(sin(ang * 9.0 + 0.6))) * smoothstep(0.08, 0.3, r) * (1.0 - smoothstep(0.35, 0.72, r));
        float ring = exp(-pow((r - 0.42) * 6.5, 2.0));
        float burst = (edge * 0.9 + shards * 0.95 + ring * 0.7 + exp(-r * r * 9.0) * 0.8) * shieldBreak * shieldBreakFlash;
        c += vec3(0.62, 0.94, 1.0) * burst;
        c.r += edge * shieldBreak * 0.2;
        c.b += ring * shieldBreak * 0.25;
      }

      // EMP scanline + cool pulse at peak distortion.
      if (emp > 0.001) {
        float scan = sin(baseUv.y * resolution.y * 1.35 + time * 48.0) * 0.5 + 0.5;
        c *= 1.0 - emp * 0.08 * scan;
        c += vec3(0.2, 0.45, 0.65) * emp * 0.06 * edge;
      }

      // Subtle directional hit punch edge stretch (after punch impulse).
      if (punchMag > 0.001) {
        float along = dot(center, normalize(hitPunch + vec2(0.0001))) * 0.5 + 0.5;
        c *= 1.0 - punchMag * 0.12 * smoothstep(0.55, 1.0, along);
      }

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

// Bloom is a soft glow; rendering its 5-mip chain at half resolution saves most
// of its fill cost with little visible difference after the final composite.
const BLOOM_RENDER_SCALE = 0.5;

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
  private gtaoPass: GTAOPass | null = null;
  private gradeUniforms: GradeUniforms | null = null;
  private quality: Exclude<Quality, 'low'>;
  private ultra = false;
  private themeSat: number;
  private ssrStrength = 0;
  private ssrEnabledHigh = false;
  private unsubscribeTuning: (() => void) | null = null;

  private width: number;
  private height: number;
  private pixelRatio: number;
  private time = 0;
  private flash = 0;
  private damage = 0;
  private speed = 0;
  private shieldHit = 0;
  private shieldBreak = 0;
  private emp = 0;
  private blast = 0;
  private punchX = 0;
  private punchY = 0;
  private disposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    opts: PostFXOptions,
  ) {
    this.renderer = renderer;
    this.enabled = false;
    this.quality = opts.quality === 'ultra' ? 'ultra' : opts.quality === 'high' ? 'high' : 'medium';
    this.themeSat = THEME_SATURATION[opts.theme] ?? 1;
    this.width = Math.max(1, opts.width);
    this.height = Math.max(1, opts.height);
    this.pixelRatio = Math.max(0.5, opts.pixelRatio);
    this.unsubscribeTuning = onTuningChange((path) => {
      if (path.startsWith('postfx.') || path.startsWith('pbr.')) this.applyTuning();
    });

    // Low quality never builds a composer, bloom target, AO buffers or FXAA.
    const profile = resolveRenderProfile(opts.quality);
    this.ultra = profile.ultra === true || String(opts.quality) === 'ultra';
    if (profile.direct) {
      renderer.toneMappingExposure = TUNING_CONFIG.postfx.exposure;
      return;
    }

    try {
      const effectiveW = Math.max(1, Math.round(this.width * this.pixelRatio));
      const effectiveH = Math.max(1, Math.round(this.height * this.pixelRatio));

      const composer = new EffectComposer(renderer);
      composer.setPixelRatio(this.pixelRatio);
      composer.setSize(this.width, this.height);

      const renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);

      // GTAO runs before bloom so the occlusion darkens direct lighting first.
      let gtaoPass: GTAOPass | null = null;
      if (profile.gtao) {
        try {
          const pass = new GTAOPass(scene, camera, effectiveW, effectiveH);
          excludeEffectsFromGtaoDepthPass(pass, scene);
          pass.output = GTAOPass.OUTPUT.Default;
          pass.blendIntensity = TUNING_CONFIG.postfx.ssao.intensity;
          pass.updateGtaoMaterial({
            radius: TUNING_CONFIG.postfx.ssao.radius,
            thickness: TUNING_CONFIG.postfx.ssao.thickness,
            samples: profile.gtaoSamples,
            scale: 1,
          });
          pass.updatePdMaterial({ samples: Math.max(4, Math.min(16, profile.gtaoSamples)), rings: 2 });
          // Keep AO buffers below full resolution on high to protect frame time.
          const aoScale = Math.max(0.5, Math.min(1, profile.gtaoScale));
          const baseSetSize = pass.setSize.bind(pass);
          pass.setSize = (w: number, h: number) => {
            baseSetSize(Math.max(1, Math.round(w * aoScale)), Math.max(1, Math.round(h * aoScale)));
          };
          composer.addPass(pass);
          gtaoPass = pass;
        } catch {
          gtaoPass = null;
        }
      }

      const bloomPass = new UnrealBloomPass(
        new THREE.Vector2(effectiveW, effectiveH),
        TUNING_CONFIG.postfx.bloom.strength,
        TUNING_CONFIG.postfx.bloom.radius,
        TUNING_CONFIG.postfx.bloom.threshold,
      );
      // Ultra runs the bloom mip chain at full resolution for crisp HDR energy.
      const bloomScale = this.ultra ? Math.max(BLOOM_RENDER_SCALE, Math.min(1, profile.bloomScale || 1)) : BLOOM_RENDER_SCALE;
      const baseBloomSetSize = bloomPass.setSize.bind(bloomPass);
      bloomPass.setSize = (w: number, h: number) => {
        baseBloomSetSize(
          Math.max(1, Math.round(w * bloomScale)),
          Math.max(1, Math.round(h * bloomScale)),
        );
      };
      composer.addPass(bloomPass);

      const gradePass = new ShaderPass(GRADE_SHADER);
      const uniforms = gradePass.uniforms as GradeUniforms;
      uniforms.resolution.value.set(effectiveW, effectiveH);
      composer.addPass(gradePass);

      const outputPass = new OutputPass();
      composer.addPass(outputPass);

      let fxaaPass: FXAAPass | null = null;
      if (profile.fxaa) {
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
      this.gtaoPass = gtaoPass;
      this.bloomPass = bloomPass;
      this.gradePass = gradePass;
      this.gradeUniforms = uniforms;
      this.outputPass = outputPass;
      this.fxaaPass = fxaaPass;
      this.ssrEnabledHigh = Boolean(TUNING_CONFIG.postfx.ssr.enabledHigh);
      this.ssrStrength = profile.ssr ? profile.ssrStrength : 0;
      this.enabled = true;

      this.applyTuning();
      this.setSize(this.width, this.height, this.pixelRatio);
    } catch {
      this.enabled = false;
      this.gradeUniforms = null;
      this.safeDisposeChain();
    }
  }

  /** Push live tuning values onto uniforms, bloom, AO and renderer exposure. */
  private applyTuning(): void {
    const cfg = TUNING_CONFIG.postfx;
    const med = this.quality === 'medium';
    const ultra = this.quality === 'ultra';
    const ub = ultra ? cfg.ultra : null;
    this.renderer.toneMappingExposure = Math.max(0.2, Math.min(3, cfg.exposure * (ultra ? 1.02 : 1)));
    if (this.bloomPass) {
      this.bloomPass.strength = cfg.bloom.strength * TACTICAL_BLOOM.strength * (med ? MEDIUM_SCALE.bloom : 1) * (ub ? ub.bloomStrength : 1);
      this.bloomPass.radius = cfg.bloom.radius * TACTICAL_BLOOM.radius * (ub ? ub.bloomRadius : 1);
      this.bloomPass.threshold = cfg.bloom.threshold * TACTICAL_BLOOM.threshold * (ub ? ub.bloomThreshold : 1);
    }
    if (this.gtaoPass) {
      this.gtaoPass.blendIntensity = cfg.ssao.intensity;
      // Direct uniform writes avoid allocating a parameter object every frame.
      const aoU = this.gtaoPass.gtaoMaterial.uniforms as Record<string, THREE.IUniform>;
      if (aoU.radius) aoU.radius.value = cfg.ssao.radius;
      if (aoU.thickness) aoU.thickness.value = cfg.ssao.thickness;
    }
    this.ssrEnabledHigh = Boolean(cfg.ssr.enabledHigh);
    if (ultra) {
      this.ssrStrength = this.ssrEnabledHigh ? clamp01(resolveRenderProfile('ultra').ssrStrength) : 0;
    } else {
      this.ssrStrength = this.quality === 'high' && this.ssrEnabledHigh ? clamp01(cfg.ssr.opacity) : 0;
    }
    const u = this.gradeUniforms;
    if (!u) return;
    u.grain.value = cfg.grade.grain * TACTICAL_GRADE.grain * (med ? MEDIUM_SCALE.grain : 1);
    u.vignette.value = cfg.grade.vignette * TACTICAL_GRADE.vignette * (med ? MEDIUM_SCALE.vignette : 1);
    u.chroma.value = cfg.grade.chroma * TACTICAL_GRADE.chroma;
    u.contrast.value = cfg.grade.contrast * TACTICAL_GRADE.contrast;
    u.saturation.value = cfg.grade.saturation * this.themeSat;
    u.gradeAmount.value = cfg.grade.gradeAmount * (med ? MEDIUM_SCALE.grade : 1);
    if (ultra) {
      // Filmic ultra trim: controlled vignette, slightly deeper contrast, live ultra gains.
      u.grain.value *= 0.94;
      u.vignette.value *= Math.max(0.85, Math.min(1.25, ub?.vignette ?? 1.06));
      u.chroma.value *= 0.9;
      u.contrast.value *= 1.04;
      u.saturation.value *= 1.03;
    }
    u.lensFlare.value = ultra ? Math.max(0, ub?.lensFlare ?? 0.55) : 0;
    u.anamorphic.value = ultra ? Math.max(0, ub?.anamorphic ?? 0.5) : 0;
    u.radialBlur.value = ultra ? Math.max(0, ub?.radialBlur ?? 0.4) : 0;
    u.ssrStrength.value = this.ssrStrength;
    u.empDistortion.value = cfg.emp.distortion;
    u.empChroma.value = cfg.emp.chroma;
    u.empContrast.value = cfg.emp.contrast;
    u.shieldIntensity.value = cfg.shieldFlare.intensity;
    u.shieldBreakFlash.value = cfg.shieldFlare.breakFlash;
    u.punchMax.value = cfg.cameraPunch.enabled ? cfg.cameraPunch.maxStrength : 0;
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
    const cfg = TUNING_CONFIG.postfx;
    const targetFlash = clamp01(frame?.flash ?? 0);
    const targetDamage = clamp01(frame?.damage ?? 0);
    const targetSpeed = clamp01(frame?.speed ?? 0);
    const targetShieldHit = clamp01(frame?.shieldHit ?? 0);
    const targetShieldBreak = clamp01(frame?.shieldBreak ?? 0);
    const targetEmp = clamp01(frame?.emp ?? 0);
    const targetBlast = clamp01(frame?.blast ?? 0);
    const targetPunchX = cfg.cameraPunch.enabled ? Math.max(-1, Math.min(1, frame?.hitPunchX ?? 0)) : 0;
    const targetPunchY = cfg.cameraPunch.enabled ? Math.max(-1, Math.min(1, frame?.hitPunchY ?? 0)) : 0;
    if (step <= 0) {
      this.flash = targetFlash;
      this.damage = targetDamage;
      this.speed = targetSpeed;
      this.shieldHit = targetShieldHit;
      this.shieldBreak = targetShieldBreak;
      this.emp = targetEmp;
      this.blast = targetBlast;
      this.punchX = targetPunchX;
      this.punchY = targetPunchY;
    } else {
      // Impulses decay smoothly. The engine sends a fresh impulse value; even if it
      // holds a value, this low-pass keeps the screen effect from popping.
      const hitDecay = 1 - Math.exp(-(cfg.cameraPunch.decay || 9) * step);
      this.flash += (targetFlash - this.flash) * Math.min(1, step * 16);
      this.damage += (targetDamage - this.damage) * Math.min(1, step * 10);
      this.speed += (targetSpeed - this.speed) * Math.min(1, step * 6);
      this.shieldHit += (targetShieldHit - this.shieldHit) * Math.min(1, step * 20);
      this.shieldBreak += (targetShieldBreak - this.shieldBreak) * Math.min(1, step * 18);
      this.emp += (targetEmp - this.emp) * Math.min(1, step * 14);
      this.blast += (targetBlast - this.blast) * Math.min(1, step * 16);
      this.punchX += (targetPunchX - this.punchX) * Math.min(1, hitDecay * 2.2);
      this.punchY += (targetPunchY - this.punchY) * Math.min(1, hitDecay * 2.2);
    }
    // Pick up live tuning edits without any subscription bookkeeping here.
    this.applyTuning();
    const u = this.gradeUniforms;
    u.time.value = time;
    u.flash.value = this.flash;
    u.damage.value = this.damage;
    u.speed.value = this.speed;
    u.shieldHit.value = this.shieldHit;
    u.shieldBreak.value = this.shieldBreak;
    u.emp.value = this.emp;
    u.blast.value = this.ultra ? this.blast : 0;
    u.hitPunch.value.set(this.punchX, this.punchY);
    u.ssrStrength.value = this.ssrStrength;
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
    this.unsubscribeTuning?.();
    this.unsubscribeTuning = null;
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
    const passes = [this.fxaaPass, this.outputPass, this.gradePass, this.bloomPass, this.gtaoPass, this.renderPass];
    for (const p of passes) {
      if (!p) continue;
      safe(() => p.dispose());
    }
    this.composer = null;
    this.renderPass = null;
    this.bloomPass = null;
    this.gtaoPass = null;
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
  ctx.globalAlpha = 0.4;
  const cloudRng = mulberry(1337);
  for (let i = 0; i < 34; i++) {
    const cx = cloudRng() * w;
    const cy = h * (0.14 + cloudRng() * 0.28);
    const rw = 55 + cloudRng() * 170;
    const rh = 10 + cloudRng() * 24;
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

  // Distant mountain / industrial silhouette line right along the horizon so reflections have realistic break-up.
  ctx.save();
  ctx.fillStyle = hexA(t.ground, 0.72);
  ctx.beginPath();
  ctx.moveTo(0, h * 0.52);
  for (let x = 0; x <= w; x += 16) {
    const a = (x / w) * Math.PI * 2;
    const ridge = Math.sin(a * 3) * 0.012 + Math.sin(a * 7 + 1.1) * 0.008 + Math.cos(a * 13 + 0.5) * 0.005;
    ctx.lineTo(x, h * (0.495 - Math.abs(ridge)));
  }
  ctx.lineTo(w, h * 0.53);
  ctx.closePath();
  ctx.fill();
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

  // Sun with a wide atmospheric halo and intense specular core for metallic IBL highlights.
  const sunX = w * 0.5;
  const sunY = h * 0.42;
  const halo = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.36);
  halo.addColorStop(0, hexA(t.sunGlow, 0.92));
  halo.addColorStop(0.32, hexA(t.sunGlow, 0.42));
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);
  const core = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, h * 0.065);
  core.addColorStop(0, '#ffffff');
  core.addColorStop(0.35, hexA(t.sun, 0.95));
  core.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = core;
  ctx.fillRect(sunX - h * 0.2, sunY - h * 0.2, h * 0.4, h * 0.4);

  // Warm practical light streaks around the horizon so glossy metal picks up
  // restrained sand or steel reflections instead of neon bands.
  const barRng = mulberry(4242);
  for (let i = 0; i < 14; i++) {
    const bx = barRng() * w;
    const bw = 3 + barRng() * 10;
    const bh = 14 + barRng() * 46;
    const by = h * 0.47 + barRng() * h * 0.06;
    const color = t.bars[i % t.bars.length];
    const g = ctx.createLinearGradient(0, by - bh, 0, by + bh);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, hexA(color, 0.42));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(bx - bw / 2, by - bh, bw, bh * 2);
    const bloom = ctx.createRadialGradient(bx, by, 0, bx, by, bw * 4.5);
    bloom.addColorStop(0, hexA(color, 0.2));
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
