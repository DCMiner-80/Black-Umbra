import * as THREE from 'three';
import type { GameSnapshot, ProjectileSnapshot, Quality, Team } from '../../shared/types';
import { TEAM_COLORS, WEAPONS } from '../../shared/weapons';
import type { ModelFactory } from './models';
import { TUNING_CONFIG } from '../../shared/tuning';

// ===========================================================================
// Temp objects (module-scoped to keep hot paths allocation free)
// ===========================================================================

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _md = new THREE.Vector3();
const _sdir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3(0, 0, -1);
const _color = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smooth(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// ===========================================================================
// Procedural soft sprite textures (white RGB + alpha mask; tinted per particle)
// ===========================================================================

interface FxTextures {
  glow: THREE.CanvasTexture;
  spark: THREE.CanvasTexture;
  flare: THREE.CanvasTexture;
  smoke: THREE.CanvasTexture;
  ring: THREE.CanvasTexture;
  beam: THREE.CanvasTexture;
  dispose(): void;
}

function spriteCanvas(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) draw(ctx, size);
  return c;
}

function toTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

function makeGlowTexture(): THREE.CanvasTexture {
  return toTexture(
    spriteCanvas(64, (ctx, s) => {
      const h = s / 2;
      const g = ctx.createRadialGradient(h, h, 0, h, h, h);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.16, 'rgba(255,255,255,0.9)');
      g.addColorStop(0.36, 'rgba(255,255,255,0.38)');
      g.addColorStop(0.64, 'rgba(255,255,255,0.09)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }),
  );
}

function makeSparkTexture(): THREE.CanvasTexture {
  return toTexture(
    spriteCanvas(64, (ctx, s) => {
      const h = s / 2;
      const g = ctx.createRadialGradient(h, h, 0, h, h, h);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.24, 'rgba(255,255,255,1)');
      g.addColorStop(0.44, 'rgba(255,255,255,0.48)');
      g.addColorStop(0.72, 'rgba(255,255,255,0.08)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }),
  );
}

function makeFlareTexture(): THREE.CanvasTexture {
  return toTexture(
    spriteCanvas(128, (ctx, s) => {
      const h = s / 2;
      ctx.save();
      ctx.translate(h, h);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 8; i++) {
        const major = i % 2 === 0;
        const ang = (i / 8) * Math.PI * 2 + (major ? 0 : Math.PI / 8);
        const len = major ? h * 0.97 : h * 0.56;
        const w = major ? h * 0.05 : h * 0.034;
        ctx.save();
        ctx.rotate(ang);
        const lg = ctx.createLinearGradient(0, 0, len, 0);
        lg.addColorStop(0, 'rgba(255,255,255,0.95)');
        lg.addColorStop(0.3, 'rgba(255,255,255,0.48)');
        lg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = lg;
        ctx.beginPath();
        ctx.moveTo(0, -w);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, w);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      const g = ctx.createRadialGradient(h, h, 0, h, h, h * 0.62);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.28, 'rgba(255,255,255,0.8)');
      g.addColorStop(0.62, 'rgba(255,255,255,0.24)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      ctx.globalCompositeOperation = 'source-over';
    }),
  );
}

function makeSmokeTexture(): THREE.CanvasTexture {
  return toTexture(
    spriteCanvas(128, (ctx, s) => {
      const h = s / 2;
      ctx.clearRect(0, 0, s, s);
      let seed = 91;
      const rnd = (): number => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      for (let i = 0; i < 24; i++) {
        const a = rnd() * Math.PI * 2;
        const d = Math.pow(rnd(), 0.7) * h * 0.5;
        const x = h + Math.cos(a) * d;
        const y = h + Math.sin(a) * d;
        const rr = h * (0.2 + rnd() * 0.3);
        const al = 0.06 + rnd() * 0.1;
        const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
        g.addColorStop(0, `rgba(255,255,255,${al})`);
        g.addColorStop(0.55, `rgba(255,255,255,${al * 0.55})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
      }
      ctx.globalCompositeOperation = 'destination-in';
      const mask = ctx.createRadialGradient(h, h, h * 0.12, h, h, h * 0.98);
      mask.addColorStop(0, 'rgba(0,0,0,1)');
      mask.addColorStop(0.58, 'rgba(0,0,0,0.9)');
      mask.addColorStop(0.82, 'rgba(0,0,0,0.42)');
      mask.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = mask;
      ctx.fillRect(0, 0, s, s);
      ctx.globalCompositeOperation = 'source-over';
    }),
  );
}

function makeRingTexture(): THREE.CanvasTexture {
  return toTexture(
    spriteCanvas(128, (ctx, s) => {
      const h = s / 2;
      const g = ctx.createRadialGradient(h, h, 0, h, h, h);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.54, 'rgba(255,255,255,0)');
      g.addColorStop(0.7, 'rgba(255,255,255,0.35)');
      g.addColorStop(0.83, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.92, 'rgba(255,255,255,0.3)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }),
  );
}

/** Cylinder beam texture: bright along the facing centre line, fading toward the silhouette and the tips. */
function makeBeamTexture(): THREE.CanvasTexture {
  const s = 64;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++) {
      const v = (y + 0.5) / s;
      const av = smooth(0, 0.16, v) * (1 - smooth(0.84, 1, v));
      for (let x = 0; x < s; x++) {
        const u = (x + 0.5) / s;
        const au = Math.pow(Math.abs(Math.cos(u * Math.PI * 2)), 1.8);
        const i = (y * s + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(255 * au * av);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return toTexture(c);
}

function createFxTextures(): FxTextures {
  const glow = makeGlowTexture();
  const spark = makeSparkTexture();
  const flare = makeFlareTexture();
  const smoke = makeSmokeTexture();
  const ring = makeRingTexture();
  const beam = makeBeamTexture();
  return {
    glow,
    spark,
    flare,
    smoke,
    ring,
    beam,
    dispose(): void {
      glow.dispose();
      spark.dispose();
      flare.dispose();
      smoke.dispose();
      ring.dispose();
      beam.dispose();
    },
  };
}

// ===========================================================================
// GPU point-sprite particle pool (per-particle size, HDR tint, alpha, rotation)
// ===========================================================================

const POINT_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aRot;
  attribute vec3 aTint;
  uniform float uScale;
  varying vec3 vTint;
  varying float vAlpha;
  varying float vRot;
  void main() {
    vTint = aTint;
    vAlpha = aAlpha;
    vRot = aRot;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float dist = max(0.35, -mv.z);
    gl_PointSize = clamp(aSize * uScale / dist, 1.0, 380.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const POINT_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vTint;
  varying float vAlpha;
  varying float vRot;
  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float c = cos(vRot);
    float s = sin(vRot);
    uv = mat2(c, -s, s, c) * uv + 0.5;
    vec4 tex = texture2D(uMap, uv);
    float a = tex.a * vAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vTint * tex.rgb, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Particle {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size0: number;
  size1: number;
  r: number;
  g: number;
  b: number;
  alpha: number;
  gravity: number;
  drag: number;
  rot: number;
  rotVel: number;
  fadeIn: number;
  fadePow: number;
  bounce: boolean;
}

interface SpawnOpts {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size: number;
  sizeEnd?: number;
  color: string;
  /** HDR multiplier applied to the linear tint (values > 1 feed the bloom pass). */
  brightness?: number;
  alpha?: number;
  /** Positive pulls down, negative floats up. */
  gravity?: number;
  drag?: number;
  rot?: number;
  rotVel?: number;
  /** Fraction of life spent fading in. */
  fadeIn?: number;
  fadePow?: number;
  bounce?: boolean;
}

class SpritePool {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly parts: Particle[] = [];
  private readonly pos: Float32Array;
  private readonly sizeA: Float32Array;
  private readonly alphaA: Float32Array;
  private readonly rotA: Float32Array;
  private readonly tint: Float32Array;
  private readonly bufSize = new THREE.Vector2();
  private cursor = 0;
  private dirty = false;

  constructor(
    parent: THREE.Object3D,
    map: THREE.Texture,
    private readonly count: number,
    blending: THREE.Blending,
    renderOrder: number,
    name: string,
  ) {
    this.pos = new Float32Array(count * 3);
    this.sizeA = new Float32Array(count);
    this.alphaA = new Float32Array(count);
    this.rotA = new Float32Array(count);
    this.tint = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.pos[i * 3 + 1] = -9999;
      this.parts.push({
        active: false,
        age: 0,
        life: 1,
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        size0: 0,
        size1: 0,
        r: 1,
        g: 1,
        b: 1,
        alpha: 0,
        gravity: 0,
        drag: 0,
        rot: 0,
        rotVel: 0,
        fadeIn: 0,
        fadePow: 1,
        bounce: false,
      });
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizeA, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphaA, 1));
    this.geometry.setAttribute('aRot', new THREE.BufferAttribute(this.rotA, 1));
    this.geometry.setAttribute('aTint', new THREE.BufferAttribute(this.tint, 3));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: map },
        uScale: { value: 420 },
      },
      vertexShader: POINT_VERT,
      fragmentShader: POINT_FRAG,
      transparent: true,
      depthWrite: false,
      blending,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = name;
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
    this.points.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getDrawingBufferSize(this.bufSize);
      const persp = camera as THREE.PerspectiveCamera;
      const fov = typeof persp.fov === 'number' && persp.fov > 1 ? persp.fov : 90;
      const scale = this.bufSize.y / (2 * Math.tan(THREE.MathUtils.degToRad(fov) * 0.5));
      this.material.uniforms.uScale.value = Math.max(100, scale);
    };
    parent.add(this.points);
  }

  spawn(o: SpawnOpts): void {
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;
    const p = this.parts[idx];
    p.active = true;
    p.age = 0;
    p.life = Math.max(0.02, o.life);
    p.x = o.x;
    p.y = o.y;
    p.z = o.z;
    p.vx = o.vx ?? 0;
    p.vy = o.vy ?? 0;
    p.vz = o.vz ?? 0;
    p.size0 = o.size;
    p.size1 = o.sizeEnd ?? o.size;
    _color.set(o.color);
    const b = o.brightness ?? 1;
    p.r = _color.r * b;
    p.g = _color.g * b;
    p.b = _color.b * b;
    p.alpha = o.alpha ?? 1;
    p.gravity = o.gravity ?? 0;
    p.drag = o.drag ?? 0;
    p.rot = o.rot ?? Math.random() * Math.PI * 2;
    p.rotVel = o.rotVel ?? 0;
    p.fadeIn = o.fadeIn ?? 0;
    p.fadePow = o.fadePow ?? 1.5;
    p.bounce = o.bounce ?? false;
    this.dirty = true;
  }

  update(dt: number): void {
    let any = false;
    const { pos, sizeA, alphaA, rotA, tint, parts } = this;
    for (let i = 0; i < this.count; i++) {
      const p = parts[i];
      if (!p.active) continue;
      any = true;
      const ix = i * 3;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        sizeA[i] = 0;
        alphaA[i] = 0;
        pos[ix + 1] = -9999;
        continue;
      }
      if (p.drag > 0) {
        const damp = Math.max(0, 1 - p.drag * dt);
        p.vx *= damp;
        p.vz *= damp;
        p.vy *= damp;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.bounce && p.y < 0.04) {
        p.y = 0.04;
        p.vy *= -0.38;
        p.vx *= 0.68;
        p.vz *= 0.68;
      }
      const k = p.age / p.life;
      const grow = 1 - Math.pow(1 - k, 2.2);
      const s = p.size0 + (p.size1 - p.size0) * grow;
      let fade: number;
      if (p.fadeIn > 0 && k < p.fadeIn) fade = k / p.fadeIn;
      else if (p.fadeIn <= 0 && k < 0.07) fade = k / 0.07;
      else fade = Math.pow(1 - k, p.fadePow);
      p.rot += p.rotVel * dt;
      pos[ix] = p.x;
      pos[ix + 1] = p.y;
      pos[ix + 2] = p.z;
      sizeA[i] = s;
      alphaA[i] = p.alpha * fade;
      rotA[i] = p.rot;
      tint[ix] = p.r;
      tint[ix + 1] = p.g;
      tint[ix + 2] = p.b;
    }
    if (any || this.dirty) {
      this.flush();
      this.dirty = false;
    }
  }

  clear(): void {
    for (let i = 0; i < this.count; i++) {
      const p = this.parts[i];
      if (!p.active) continue;
      p.active = false;
      this.sizeA[i] = 0;
      this.alphaA[i] = 0;
      this.pos[i * 3 + 1] = -9999;
    }
    this.flush();
  }

  private flush(): void {
    const a = this.geometry.attributes;
    (a.position as THREE.BufferAttribute).needsUpdate = true;
    (a.aSize as THREE.BufferAttribute).needsUpdate = true;
    (a.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (a.aRot as THREE.BufferAttribute).needsUpdate = true;
    (a.aTint as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }
}

// ===========================================================================
// Pooled point lights (bounded count so shaders never recompile mid-match)
// ===========================================================================

interface LightSlot {
  light: THREE.PointLight;
  base: number;
  until: number;
  dur: number;
}

class LightPool {
  private readonly slots: LightSlot[] = [];
  private cursor = 0;

  constructor(private readonly parent: THREE.Object3D, count = 2) {
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight('#ffffff', 0, 9, 2);
      light.position.set(0, -50, 0);
      parent.add(light);
      this.slots.push({ light, base: 0, until: 0, dur: 0.1 });
    }
  }

  addSlots(count: number): void {
    const extra = Math.max(0, Math.min(4, Math.round(count)));
    for (let i = 0; i < extra; i++) {
      const light = new THREE.PointLight('#ffffff', 0, 9, 2);
      light.position.set(0, -50, 0);
      this.parent.add(light);
      this.slots.push({ light, base: 0, until: 0, dur: 0.1 });
    }
  }

  flash(x: number, y: number, z: number, color: string, intensity: number, distance: number, dur: number): void {
    if (this.slots.length === 0) return;
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.slots.length;
    slot.light.position.set(x, y, z);
    slot.light.color.set(color);
    const scale = Math.max(0, TUNING_CONFIG.pbr.dynamicLightScale);
    slot.light.distance = distance;
    slot.light.intensity = intensity * scale;
    slot.base = intensity * scale;
    slot.until = performance.now() + dur * 1000;
    slot.dur = Math.max(0.01, dur);
  }

  update(): void {
    const now = performance.now();
    for (const slot of this.slots) {
      if (slot.light.intensity <= 0) continue;
      const remain = (slot.until - now) / 1000;
      if (remain <= 0) {
        slot.light.intensity = 0;
        continue;
      }
      const f = remain / slot.dur;
      slot.light.intensity = slot.base * f * f;
    }
  }

  reset(): void {
    for (const slot of this.slots) {
      slot.light.intensity = 0;
      slot.until = 0;
    }
  }

  dispose(): void {
    for (const slot of this.slots) {
      slot.light.removeFromParent();
      slot.light.dispose();
    }
    this.slots.length = 0;
  }
}

// ===========================================================================
// Effects structures
// ===========================================================================

interface Tracer {
  core: THREE.Mesh;
  glow: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  active: boolean;
  delay: number;
  life: number;
  maxLife: number;
  width: number;
  len: number;
  mid: THREE.Vector3;
  quat: THREE.Quaternion;
}

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  dur: number;
  radius: number;
}

interface Explosion {
  group: THREE.Group;
  core: THREE.Sprite;
  coreMat: THREE.SpriteMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  age: number;
  dur: number;
  radius: number;
  nearScale: number;
}

interface BubbleView {
  group: THREE.Group;
  mat: THREE.ShaderMaterial;
  wireMat: THREE.MeshBasicMaterial;
  wire: THREE.Mesh;
  geo: THREE.SphereGeometry;
  wireGeo: THREE.IcosahedronGeometry;
        expiresAt: number;
      born: number;
      radius: number;
      fade: number;
      lastSeen: number;
  target: THREE.Vector3;
}

interface ProjectileView {
  group: THREE.Group;
  kind: ProjectileSnapshot['kind'];
  /** True for high-velocity sniper rounds: elongated slug, no gravity. */
  isBolt: boolean;
  serverX: number;
  serverY: number;
  serverZ: number;
  vx: number;
  vy: number;
  vz: number;
  recvPerf: number;
  sprite: THREE.Sprite | null;
  spriteMat: THREE.SpriteMaterial | null;
  fireTimer: number;
  smokeTimer: number;
  lightTimer: number;
  smooth: THREE.Vector3;
  spin: number;
}

interface MoabLayerSprite {
  sprite: THREE.Sprite;
  angle: number;
  radial: number;
  yJitter: number;
  size: number;
  frac: number;
  speed: number;
  spin: number;
}

interface MoabCloud {
  group: THREE.Group;
  x: number;
  y: number;
  z: number;
  age: number;
  life: number;
  radius: number;
  height: number;
  capRadius: number;
  stemRadius: number;
  nearScale: number;
  mats: THREE.SpriteMaterial[];
  flash: THREE.Sprite;
  flashMat: THREE.SpriteMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  capFireMat: THREE.SpriteMaterial;
  capSmokeMat: THREE.SpriteMaterial;
  stemFireMat: THREE.SpriteMaterial;
  stemSmokeMat: THREE.SpriteMaterial;
  skirtMat: THREE.SpriteMaterial;
  capFire: MoabLayerSprite[];
  capSmoke: MoabLayerSprite[];
  stemFire: MoabLayerSprite[];
  stemSmoke: MoabLayerSprite[];
  skirt: MoabLayerSprite[];
  burstIndex: number;
  lightIndex: number;
  fireTimer: number;
  smokeTimer: number;
}

const MOAB_LIFE = 12.5;
const MOAB_LIGHT_AGES = [0.35, 1.15, 2.6];
const MOAB_BURST_AGES = [0.45, 1.15, 2.1, 3.3, 5.0];
const _moabSmokeWarm = new THREE.Color('#a07e5e');
const _moabSmokeCool = new THREE.Color('#38373d');
const _moabSkirtWarm = new THREE.Color('#9b8872');

const BUBBLE_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    vLocal = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const BUBBLE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uAlpha;
  uniform float uTime;
  uniform float uOpacity;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec3 vLocal;
  void main() {
    vec3 n = normalize(vNormalW);
    float fres = pow(clamp(1.0 - abs(dot(n, normalize(vViewDir))), 0.0, 1.0), 2.4);
    float lat = abs(sin(vLocal.y * 19.0 + uTime * 0.4));
    float lon = abs(sin(atan(vLocal.z, vLocal.x) * 14.0 - uTime * 0.25));
    float grid = smoothstep(0.93, 1.0, lat) + smoothstep(0.92, 1.0, lon) * (1.0 - abs(vLocal.y));
    // Slow energy sweep climbing the dome.
    float sweepY = mod(uTime * 0.45, 2.6) - 1.3;
    float sweep = exp(-pow((vLocal.y - sweepY) * 6.0, 2.0));
    vec3 col = mix(uColor, uAlpha, clamp(fres * 1.3 + grid * 0.35 + sweep * 0.25, 0.0, 1.0));
    float a = (0.055 + fres * 0.62 + grid * 0.11 + sweep * 0.06) * uOpacity;
    gl_FragColor = vec4(col * (0.7 + fres * 0.95 + grid * 0.4 + sweep * 0.3), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LINK_BEAM = 2.38; // plane scale per unit of visible ring radius (ring texture peaks at 0.42 width)

export type ImpactMaterial = 'metal' | 'concrete' | 'snow' | 'water';

interface BoostCone {
  vehicleId: string;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  baseW: number;
  baseL: number;
  target: number;
  level: number;
  phase: number;
}

const BOOST_HEAT_VERT = /* glsl */ `
  uniform float uTime;
  varying vec3 vLocal;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    vec3 p = position;
    float t = clamp(p.z, 0.0, 1.0);
    // Wobble the exhaust silhouette as hot air pulses out of the nozzle.
    float wob = sin(p.z * 11.0 - uTime * 16.0) * 0.06 * smoothstep(0.04, 0.9, t);
    p.xy *= 1.0 + wob;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vLocal = position;
    vN = normalize(normalMatrix * normal);
    vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const BOOST_HEAT_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uCore;
  uniform vec3 uEdge;
  varying vec3 vLocal;
  varying vec3 vN;
  varying vec3 vV;
  void main() {
    float t = clamp(vLocal.z, 0.0, 1.0);
    float ang = atan(vLocal.y, vLocal.x);
    // Scrolling refractive-looking bands with a twisting wave.
    float ripple = sin(t * 24.0 - uTime * 22.0 + sin(ang * 3.0 + uTime * 9.0) * 1.8);
    float shimmer = 0.5 + 0.5 * ripple;
    float bands = smoothstep(0.15, 0.9, shimmer);
    float rim = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), 1.6);
    float fade = smoothstep(0.0, 0.07, t) * pow(1.0 - t, 1.45);
    float a = fade * (0.22 + bands * 0.4 + rim * 0.28) * uIntensity;
    vec3 col = mix(uCore, uEdge, smoothstep(0.08, 0.78, t));
    col += vec3(0.28, 0.18, 0.08) * bands * fade;
    gl_FragColor = vec4(col * (0.72 + bands * 0.55 + rim * 0.35) * a * 1.25, a * 0.55);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class FxSystem {
  root = new THREE.Group();
  /** Optional engine hook: fires when an explosion should pulse camera post-processing. */
  onBlast: ((strength: number, x: number, y: number, z: number) => void) | null = null;
  private readonly ultra: boolean;
  private readonly high: boolean;
  private tex: FxTextures;
  private sparkPool: SpritePool;
  private firePool: SpritePool;
  private smokePool: SpritePool;
  private lightPool: LightPool;
  private tracers: Tracer[] = [];
  private tracerCursor = 0;
  private tracerGeo: THREE.CylinderGeometry;
  private rings: ShockRing[] = [];
  private ringCursor = 0;
  private ringGeo: THREE.PlaneGeometry;
  private explosions: Explosion[] = [];
  private moabClouds: MoabCloud[] = [];
  private bubbles = new Map<string, BubbleView>();
  private projectiles = new Map<string, ProjectileView>();
  private projSeen = new Set<string>();
  private bubbleSeen = new Set<string>();
  private time = 0;
  private serverOffset = 0;
  private cam: THREE.Camera | null = null;
  private boostCones = new Map<string, BoostCone>();
  private boostConeGeo: THREE.ConeGeometry | null = null;

  constructor(parent: THREE.Object3D, private f: ModelFactory, quality: Quality = 'medium') {
    this.root.name = 'fx';
    parent.add(this.root);
    this.ultra = String(quality) === 'ultra';
    this.high = quality === 'high' || this.ultra;
    this.tex = createFxTextures();
    this.smokePool = new SpritePool(this.root, this.tex.smoke, 220, THREE.NormalBlending, 7, 'fx-smoke');
    this.firePool = new SpritePool(this.root, this.tex.glow, 240, THREE.AdditiveBlending, 8, 'fx-fire');
    this.sparkPool = new SpritePool(this.root, this.tex.spark, 340, THREE.AdditiveBlending, 9, 'fx-sparks');
    // Two always-on point lights cover nearby muzzle/explosion flashes while keeping
    // the per-fragment light loop smaller on every PBR material.
    this.lightPool = new LightPool(this.root, 2);
    // High adds one extra light slot; ultra adds two (4 total, bounded).
    if (this.high) this.lightPool.addSlots(this.ultra ? 2 : 1);
    this.tracerGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8, 1, true);
    this.ringGeo = new THREE.PlaneGeometry(1, 1);
  }

  setServerOffset(offset: number): void {
    this.serverOffset = offset;
  }

  /**
   * Adds an animated afterburner heat-shimmer cone to a vehicle exhaust.
   * Multiple exhausts of one vehicle share the same vehicleId.
   */
  attachBoostCone(
    key: string,
    vehicleId: string,
    parent: THREE.Object3D,
    x: number, y: number, z: number,
    width: number,
    length: number,
  ): void {
    if (this.boostCones.has(key)) return;
    try {
      if (!this.boostConeGeo) {
        // Unit cone: apex at z=0 (nozzle), base at z=1 (wide end behind the vehicle).
        const geo = new THREE.ConeGeometry(0.5, 1, 24, 6, true);
        geo.rotateX(-Math.PI / 2);
        geo.translate(0, 0, 0.5);
        this.boostConeGeo = geo;
      }
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uIntensity: { value: 0 },
          uCore: { value: new THREE.Color('#ffd08a') },
          uEdge: { value: new THREE.Color('#8fd6ff') },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        // FrontSide: half the fill cost, and culling hides the cone from inside (chase camera).
        side: THREE.FrontSide,
        fog: false,
        vertexShader: BOOST_HEAT_VERT,
        fragmentShader: BOOST_HEAT_FRAG,
      });
      const mesh = new THREE.Mesh(this.boostConeGeo, mat);
      mesh.position.set(x, y, z);
      mesh.scale.set(width, width, length);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      mesh.name = `boost-heat-${key}`;
      parent.add(mesh);
      this.boostCones.set(key, {
        vehicleId,
        mesh,
        mat,
        baseW: width,
        baseL: length,
        target: 0,
        level: 0,
        phase: Math.random() * Math.PI * 2,
      });
    } catch {
      // The cone is optional visual polish; boost still works without it.
    }
  }

  setBoostCone(vehicleId: string, active: boolean, intensity = 1): void {
    const target = active ? Math.max(0.1, Math.min(1, intensity)) : 0;
    for (const c of this.boostCones.values()) {
      if (c.vehicleId === vehicleId) c.target = target;
    }
  }

  detachBoostCones(vehicleId: string): void {
    for (const [key, c] of this.boostCones) {
      if (c.vehicleId !== vehicleId) continue;
      c.mesh.removeFromParent();
      c.mat.dispose();
      this.boostCones.delete(key);
    }
  }

  private serverNow(): number {
    return Date.now() + this.serverOffset;
  }

  /** The scene camera is only used to tone down muzzle flashes that sit right in front of the local view. */
  private sceneCamera(): THREE.Camera | null {
    if (this.cam) return this.cam;
    const scene = this.root.parent;
    if (!scene) return null;
    scene.traverse((o) => {
      if (!this.cam && (o as THREE.Camera).isCamera) this.cam = o as THREE.Camera;
    });
    return this.cam;
  }

  // -------------------------------------------------------------------------
  // Particles / sparks
  // -------------------------------------------------------------------------

  sparks(pos: { x: number; y: number; z: number }, color: string, count: number, speed = 5, life = 0.4, gravity = 14, upBias = 0.25): void {
    const n = Math.max(1, Math.min(90, Math.round(count)));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.5) * Math.PI;
      const s = speed * (0.35 + Math.random() * 0.8);
      const vx = Math.cos(a) * Math.cos(b) * s;
      const vz = Math.sin(a) * Math.cos(b) * s;
      const vy = Math.sin(b) * s + speed * upBias * (0.4 + Math.random() * 0.6);
      const c = Math.random() > 0.65 ? '#ffffff' : color;
      this.sparkPool.spawn({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx,
        vy,
        vz,
        life: life * (0.6 + Math.random() * 0.7),
        size: 0.07 + Math.min(0.065, speed * 0.009),
        sizeEnd: 0.014,
        color: c,
        brightness: 2.6,
        gravity,
        drag: 1.25,
        fadePow: 1.35,
        bounce: gravity > 4,
      });
    }
    if (count >= 12) {
      this.firePool.spawn({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        life: Math.min(0.32, life * 0.7),
        size: Math.min(1.5, 0.3 + speed * 0.09),
        sizeEnd: 0.22,
        color,
        brightness: 1.9,
        alpha: 0.55,
        fadePow: 1.7,
      });
    }
  }

  shieldHit(pos: { x: number; y: number; z: number }, color: string, broken: boolean): void {
    const count = broken ? 34 : 12;
    const baseSpeed = broken ? 6.5 : 3.8;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = baseSpeed * (0.4 + Math.random() * 0.8);
      this.sparkPool.spawn({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: Math.cos(a) * r * sp,
        vy: u * sp + 0.6,
        vz: Math.sin(a) * r * sp,
        life: (broken ? 0.55 : 0.32) * (0.6 + Math.random() * 0.6),
        size: 0.085,
        sizeEnd: 0.018,
        color: Math.random() > 0.35 ? color : '#ffffff',
        brightness: 2.9,
        gravity: broken ? 7 : 4,
        drag: 1.6,
        fadePow: 1.4,
      });
    }
    this.firePool.spawn({
      x: pos.x,
      y: pos.y,
      z: pos.z,
      life: broken ? 0.2 : 0.14,
      size: broken ? 1.4 : 0.55,
      sizeEnd: broken ? 2.3 : 0.95,
      color,
      brightness: 2.1,
      alpha: broken ? 0.85 : 0.45,
      fadePow: 1.6,
    });
    if (broken) {
      for (let i = 0; i < 12; i++) {
        const a = Math.random() * Math.PI * 2;
        const u = Math.random() * 2 - 1;
        const r = Math.sqrt(Math.max(0, 1 - u * u));
        const sp = 8.5 * (0.45 + Math.random() * 0.7);
        this.sparkPool.spawn({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          vx: Math.cos(a) * r * sp,
          vy: u * sp + 0.8,
          vz: Math.sin(a) * r * sp,
          life: 0.42 * (0.6 + Math.random() * 0.6),
          size: 0.1,
          sizeEnd: 0.02,
          color: '#eaf7ff',
          brightness: 3.4,
          gravity: 4,
          drag: 1.5,
          fadePow: 1.4,
        });
      }
      this.firePool.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.12, size: 1.1, sizeEnd: 0.4, color: '#e6f6ff', brightness: 3.6, alpha: 0.9 });
      this.shockwave(pos, color, 1.9, 0.4);
      this.lightPool.flash(pos.x, pos.y, pos.z, color, 13, 8, 0.16);
    } else {
      this.lightPool.flash(pos.x, pos.y, pos.z, color, 4.5, 5, 0.08);
    }
  }

  impact(pos: { x: number; y: number; z: number }, color = '#ffd9a0', count = 7, material?: ImpactMaterial): void {
    const n = Math.max(1, Math.min(40, Math.round(count)));
    if (material === 'snow') {
      // Soft powder burst: bright blue-white plume and slow drift, no metal sparks.
      for (let i = 0; i < 5; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 0.7 + Math.random() * 1.1;
        this.smokePool.spawn({
          x: pos.x, y: pos.y, z: pos.z,
          vx: Math.cos(a) * sp, vy: 0.8 + Math.random() * 1.0, vz: Math.sin(a) * sp,
          life: 0.55 + Math.random() * 0.35, size: 0.16, sizeEnd: 0.72,
          color: Math.random() > 0.4 ? '#eef7ff' : '#cfe2f0', brightness: 1.15, alpha: 0.5,
          gravity: 2.2, drag: 2.8, rotVel: (Math.random() - 0.5) * 1.2, fadeIn: 0.08, fadePow: 1.7,
        });
      }
      for (let i = 0; i < Math.min(6, n); i++) {
        const a = Math.random() * Math.PI * 2;
        this.sparkPool.spawn({
          x: pos.x, y: pos.y, z: pos.z,
          vx: Math.cos(a) * (1.2 + Math.random()), vy: 1.0 + Math.random() * 1.4, vz: Math.sin(a) * (1.2 + Math.random()),
          life: 0.24 + Math.random() * 0.14, size: 0.045, sizeEnd: 0.01, color: '#e6f5ff', brightness: 1.6,
          gravity: 8, drag: 1.8, fadePow: 1.4, bounce: true,
        });
      }
      return;
    }
    if (material === 'water') {
      // Wet-deck splash: a splash crown, bright droplets, expanding ripple ring and low mist.
      const heavy = this.ultra ? 14 : this.high ? 11 : 7;
      for (let i = 0; i < heavy; i++) {
        const a = (i / heavy) * Math.PI * 2 + Math.random() * 0.5;
        const sp = 1.3 + Math.random() * 2.1;
        this.sparkPool.spawn({
          x: pos.x + Math.cos(a) * 0.04, y: pos.y + 0.02, z: pos.z + Math.sin(a) * 0.04,
          vx: Math.cos(a) * sp, vy: 1.7 + Math.random() * 2.2, vz: Math.sin(a) * sp,
          life: 0.28 + Math.random() * 0.24, size: 0.045 + Math.random() * 0.02, sizeEnd: 0.012,
          color: Math.random() > 0.4 ? '#bfe9ff' : '#eefaff', brightness: 2.0, gravity: 13, drag: 0.85, fadePow: 1.3, bounce: true,
        });
      }
      // Secondary fine spray rising from the crown.
      const spray = this.ultra ? 6 : this.high ? 4 : 2;
      for (let i = 0; i < spray; i++) {
        const a = Math.random() * Math.PI * 2;
        this.firePool.spawn({
          x: pos.x, y: pos.y + 0.05, z: pos.z,
          vx: Math.cos(a) * (0.35 + Math.random() * 0.5), vy: 0.9 + Math.random() * 0.7, vz: Math.sin(a) * (0.35 + Math.random() * 0.5),
          life: 0.2 + Math.random() * 0.12, size: 0.06, sizeEnd: 0.015,
          color: '#d4f1ff', brightness: 1.7, alpha: 0.55, gravity: 7.5, drag: 1.8, fadePow: 1.4,
        });
      }
      this.smokePool.spawn({
        x: pos.x, y: pos.y + 0.05, z: pos.z, life: 0.45, size: 0.2, sizeEnd: 0.85,
        color: '#b9d6e6', brightness: 0.95, alpha: 0.36, gravity: 1.2, drag: 2.4, fadeIn: 0.06, fadePow: 1.8,
      });
      if (this.high) {
        this.smokePool.spawn({
          x: pos.x, y: pos.y + 0.03, z: pos.z, life: 0.62, size: 0.14, sizeEnd: 0.72,
          color: '#8fb6c9', brightness: 0.85, alpha: 0.24, gravity: 0.6, drag: 2.1, rotVel: (Math.random() - 0.5) * 0.7, fadeIn: 0.08, fadePow: 1.9,
        });
      }
      // Thin ripple ring on the wet deck (small so it reads as a splash, not an explosion).
      this.shockwave({ x: pos.x, y: pos.y + 0.08, z: pos.z }, '#bfeaff', this.ultra ? 0.85 : 0.65, 0.42);
      return;
    }
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.random() * Math.PI * 0.5;
      const s = 3.4 * (0.4 + Math.random() * 0.8);
      const c = Math.random() > 0.65 ? '#ffffff' : color;
      this.sparkPool.spawn({
        x: pos.x,
        y: pos.y,
        z: pos.z,
        vx: Math.cos(a) * Math.cos(b) * s,
        vy: Math.sin(b) * s + 0.5,
        vz: Math.sin(a) * Math.cos(b) * s,
        life: 0.32 * (0.6 + Math.random() * 0.7),
        size: 0.07,
        sizeEnd: 0.014,
        color: c,
        brightness: 2.7,
        gravity: 15,
        drag: 1.0,
        fadePow: 1.3,
        bounce: true,
      });
    }
    if (material === 'concrete') {
      // Chipped concrete: dark angular chips plus a pale dust plume.
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 1.5 + Math.random() * 2.2;
        this.smokePool.spawn({
          x: pos.x, y: pos.y, z: pos.z,
          vx: Math.cos(a) * sp, vy: 1.4 + Math.random() * 1.8, vz: Math.sin(a) * sp,
          life: 0.34 + Math.random() * 0.18, size: 0.07, sizeEnd: 0.11,
          color: '#8b847a', brightness: 0.7, alpha: 0.75, gravity: 16, drag: 0.7, fadePow: 1.2,
        });
      }
      this.smokePool.spawn({
        x: pos.x, y: pos.y + 0.04, z: pos.z, vx: (Math.random() - 0.5) * 0.5, vy: 0.5, vz: (Math.random() - 0.5) * 0.5,
        life: 0.8, size: 0.28, sizeEnd: 1.05, color: '#c9bfae', brightness: 0.85, alpha: 0.34,
        gravity: -0.2, drag: 2.2, rotVel: (Math.random() - 0.5) * 0.8, fadeIn: 0.1, fadePow: 1.7,
      });
    } else if (material === 'metal') {
      // Extra hot metallic sparks that ricochet off steel.
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 3.2 + Math.random() * 2.8;
        this.sparkPool.spawn({
          x: pos.x, y: pos.y, z: pos.z,
          vx: Math.cos(a) * sp, vy: 0.7 + Math.random() * 2.0, vz: Math.sin(a) * sp,
          life: 0.34 + Math.random() * 0.2, size: 0.06, sizeEnd: 0.012,
          color: Math.random() > 0.4 ? '#fff0c0' : '#ffb154', brightness: 3.1, gravity: 12, drag: 1.0, fadePow: 1.2, bounce: true,
        });
      }
      this.lightPool.flash(pos.x, pos.y, pos.z, '#ffcf8a', 2.4, 4, 0.06);
    }
    this.firePool.spawn({ x: pos.x, y: pos.y, z: pos.z, life: 0.07, size: 0.38, sizeEnd: 0.16, color: '#fff0cc', brightness: 2.4, alpha: 0.8, fadePow: 1.5 });
    this.smokePool.spawn({
      x: pos.x + (Math.random() - 0.5) * 0.12,
      y: pos.y,
      z: pos.z + (Math.random() - 0.5) * 0.12,
      vx: (Math.random() - 0.5) * 0.8,
      vy: 0.45 + Math.random() * 0.5,
      vz: (Math.random() - 0.5) * 0.8,
      life: 0.5 + Math.random() * 0.2,
      size: 0.16,
      sizeEnd: 0.62,
      color: '#7a7166',
      brightness: 0.6,
      alpha: 0.24,
      gravity: -0.2,
      drag: 2.0,
      rotVel: (Math.random() - 0.5) * 1.6,
      fadeIn: 0.12,
      fadePow: 1.5,
    });
  }

  // -------------------------------------------------------------------------
  // Tracers
  // -------------------------------------------------------------------------

  private createTracer(): Tracer | null {
    if (this.tracers.length >= 72) return null;
    const coreMat = new THREE.MeshBasicMaterial({
      map: this.tex.beam,
      color: '#ffffff',
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.FrontSide,
    });
    const glowMat = coreMat.clone();
    const core = new THREE.Mesh(this.tracerGeo, coreMat);
    const glow = new THREE.Mesh(this.tracerGeo, glowMat);
    core.frustumCulled = false;
    glow.frustumCulled = false;
    core.visible = false;
    glow.visible = false;
    core.renderOrder = 10;
    glow.renderOrder = 9;
    this.root.add(glow, core);
    const tr: Tracer = {
      core,
      glow,
      coreMat,
      glowMat,
      active: false,
      delay: 0,
      life: 0,
      maxLife: 1,
      width: 0.035,
      len: 1,
      mid: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
    };
    this.tracers.push(tr);
    return tr;
  }

  fireTracer(from: THREE.Vector3, to: THREE.Vector3, color: string, opts?: { width?: number; life?: number; delay?: number }): void {
    const dir = _v1.copy(to).sub(from);
    const len = dir.length();
    if (len < 0.2) return;
    dir.divideScalar(len);

    let tr: Tracer | undefined;
    for (const t of this.tracers) {
      if (!t.active) {
        tr = t;
        break;
      }
    }
    if (!tr) tr = this.createTracer() ?? undefined;
    if (!tr) {
      tr = this.tracers[this.tracerCursor];
      this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;
    }

    const width = opts?.width ?? 0.035;
    const life = opts?.life ?? 0.09;
    const delay = opts?.delay ?? 0;

    tr.active = true;
    tr.delay = delay;
    tr.life = life;
    tr.maxLife = life;
    tr.width = width;
    tr.len = len;
    tr.mid.copy(from).addScaledVector(dir, len * 0.5);
    _q.setFromUnitVectors(_up, dir);
    tr.quat.copy(_q);

    tr.coreMat.color.copy(_color.set(color)).lerp(_white, 0.55).multiplyScalar(2.7);
    tr.glowMat.color.set(color).multiplyScalar(1.45);
    this.placeTracer(tr);

    const on = delay <= 0;
    tr.core.visible = on;
    tr.glow.visible = on;
    tr.coreMat.opacity = on ? 1 : 0;
    tr.glowMat.opacity = on ? 0.32 : 0;
  }

  private placeTracer(tr: Tracer): void {
    tr.core.position.copy(tr.mid);
    tr.core.quaternion.copy(tr.quat);
    tr.core.scale.set(tr.width, tr.len, tr.width);
    tr.glow.position.copy(tr.mid);
    tr.glow.quaternion.copy(tr.quat);
    tr.glow.scale.set(tr.width * 4.6, tr.len, tr.width * 4.6);
  }

  private muzzleFlash(from: THREE.Vector3, color: string, power: number, dir?: THREE.Vector3): void {
    _md.copy(dir ?? _fwd);
    if (_md.lengthSq() < 1e-4) _md.copy(_fwd);
    _md.normalize();
    // First-person shots fire from the view model, right in front of the camera. The engine already
    // draws the local view-model flash, so world flashes there are scaled down to avoid a white-out.
    const cam = this.sceneCamera();
    let near = 1;
    if (cam) {
      const d = cam.position.distanceTo(from);
      if (d < 4.5) near = Math.max(0.2, d / 7);
    }
    const p = power * near;
    const fx = from.x + _md.x * 0.12;
    const fy = from.y + _md.y * 0.12;
    const fz = from.z + _md.z * 0.12;

    this.firePool.spawn({
      x: fx,
      y: fy,
      z: fz,
      life: 0.05,
      size: 0.52 * p,
      sizeEnd: 0.34 * p,
      color: '#fff2cf',
      brightness: 3.5,
      alpha: 1,
      fadePow: 1.1,
    });
    this.firePool.spawn({
      x: fx,
      y: fy,
      z: fz,
      life: 0.075,
      size: 0.9 * p,
      sizeEnd: 0.5 * p,
      color,
      brightness: 1.9,
      alpha: 0.6,
      fadePow: 1.4,
      rot: Math.random() * Math.PI * 2,
    });
    for (let i = 0; i < 2; i++) {
      const sp = 5 + Math.random() * 6;
      this.firePool.spawn({
        x: fx,
        y: fy,
        z: fz,
        vx: _md.x * sp + (Math.random() - 0.5) * 2.4,
        vy: _md.y * sp + (Math.random() - 0.5) * 1.8 + 0.6,
        vz: _md.z * sp + (Math.random() - 0.5) * 2.4,
        life: 0.13 + Math.random() * 0.06,
        size: 0.09 * Math.max(0.5, near),
        sizeEnd: 0.02,
        color: '#ffcf8a',
        brightness: 3.0,
        gravity: 6,
        drag: 1.4,
        fadePow: 1.2,
      });
    }
    if (near > 0.5) {
      this.smokePool.spawn({
        x: fx + _md.x * 0.1,
        y: fy,
        z: fz + _md.z * 0.1,
        vx: _md.x * 1.4 + (Math.random() - 0.5) * 0.3,
        vy: 0.5 + Math.random() * 0.3,
        vz: _md.z * 1.4 + (Math.random() - 0.5) * 0.3,
        life: 0.42,
        size: 0.12,
        sizeEnd: 0.5,
        color: '#a39a8f',
        brightness: 0.55,
        alpha: 0.16,
        gravity: -0.4,
        drag: 2.2,
        rotVel: (Math.random() - 0.5) * 1.4,
        fadeIn: 0.15,
        fadePow: 1.6,
      });
    }
    if (this.high) {
      // Multi-card volumetric muzzle flash: sideways petals break up the flat sprite.
      const sideX = -_md.z;
      const sideZ = _md.x;
      const cards = this.ultra ? 3 : 2;
      for (let i = 0; i < cards; i++) {
        const a = (i / cards) * Math.PI * 2 + Math.random() * 0.5;
        const ox = Math.cos(a) * sideX * 0.085 * p;
        const oz = Math.cos(a) * sideZ * 0.085 * p;
        this.firePool.spawn({
          x: fx + ox,
          y: fy + Math.sin(a) * 0.055 * p,
          z: fz + oz,
          vx: _md.x * 2.6 + ox * 6,
          vy: _md.y * 2.6 + Math.sin(a) * 0.5,
          vz: _md.z * 2.6 + oz * 6,
          life: 0.07 + Math.random() * 0.025,
          size: 0.32 * p,
          sizeEnd: 0.62 * p,
          color,
          brightness: 2.1,
          alpha: 0.5,
          gravity: 2.2,
          drag: 2.6,
          fadePow: 1.5,
          rot: a,
        });
      }
    }
    const lightPower = (this.ultra ? 13 : this.high ? 11 : 9) * p;
    this.lightPool.flash(fx, fy, fz, color, lightPower, this.ultra ? 10 : 8, 0.09);
  }

  /** Spawns a weapon tracer volley (the MK-4 carbine shows three staggered beams). */
  shotBeam(from: THREE.Vector3, to: THREE.Vector3, weaponId: keyof typeof WEAPONS, originDir?: THREE.Vector3): void {
    const def = WEAPONS[weaponId];
    if (weaponId === 'voidblade' || weaponId === 'rocket') return;

    _sdir.copy(to).sub(from);
    if (_sdir.lengthSq() < 1e-6) _sdir.copy(originDir ?? _fwd);
    if (_sdir.lengthSq() < 1e-6) _sdir.copy(_fwd);
    _sdir.normalize();

    if (weaponId === 'turret') {
      this.fireTracer(from, to, def.tracer, { width: 0.045, life: 0.075 });
      this.muzzleFlash(from, def.color, 1.15, _sdir);
      return;
    }
    if (weaponId === 'shotgun') {
      for (let i = 0; i < 4; i++) {
        _v2.copy(to);
        _v2.x += (Math.random() - 0.5) * 1.4;
        _v2.y += (Math.random() - 0.5) * 0.9;
        _v2.z += (Math.random() - 0.5) * 1.4;
        this.fireTracer(from, _v2, def.tracer, { width: 0.022, life: 0.08, delay: i * 0.008 });
      }
      this.muzzleFlash(from, def.color, 1.65, _sdir);
      return;
    }
    if (delayedBurst(def.burst)) {
      this.muzzleFlash(from, def.color, 0.9, _sdir);
      for (let i = 0; i < def.burst; i++) {
        _v2.copy(to);
        const spread = i === 0 ? 0 : 0.18;
        _v2.x += (Math.random() - 0.5) * spread * 8;
        _v2.y += (Math.random() - 0.5) * spread * 5;
        _v2.z += (Math.random() - 0.5) * spread * 8;
        this.fireTracer(from, _v2, def.tracer, { width: 0.032, life: i === def.burst - 1 ? 0.11 : 0.075, delay: i * 0.055 });
      }
      return;
    }
    const sniper = def.hudMode === 'sniper';
    this.fireTracer(from, to, def.tracer, { width: sniper ? 0.055 : 0.036, life: sniper ? 0.16 : 0.09 });
    this.muzzleFlash(from, def.color, sniper ? 1.7 : 0.85, _sdir);
    if (sniper) {
      // Long range crack: a thin secondary shock line and drifting smoke.
      this.fireTracer(from, to, '#ffffff', { width: 0.018, life: 0.22 });
      this.smokePool.spawn({
        x: from.x,
        y: from.y,
        z: from.z,
        vx: _sdir.x * 1.2,
        vy: 0.35,
        vz: _sdir.z * 1.2,
        life: 0.6,
        size: 0.16,
        sizeEnd: 0.7,
        color: '#b0a79b',
        brightness: 0.55,
        alpha: 0.18,
        gravity: -0.3,
        drag: 2.0,
        rotVel: 0.5,
        fadeIn: 0.12,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Explosions / shockwaves
  // -------------------------------------------------------------------------

  private acquireRing(): ShockRing {
    let r = this.rings.find((x) => !x.active);
    if (!r) {
      if (this.rings.length < 20) {
        const mat = new THREE.MeshBasicMaterial({
          map: this.tex.ring,
          color: '#ffffff',
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        });
        const mesh = new THREE.Mesh(this.ringGeo, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.visible = false;
        mesh.frustumCulled = false;
        mesh.renderOrder = 6;
        this.root.add(mesh);
        r = { mesh, mat, active: false, age: 0, dur: 0.45, radius: 1 };
        this.rings.push(r);
      } else {
        r = this.rings[this.ringCursor];
        this.ringCursor = (this.ringCursor + 1) % this.rings.length;
      }
    }
    return r;
  }

  shockwave(pos: { x: number; y: number; z: number }, color: string, radius: number, dur = 0.45): void {
    const r = this.acquireRing();
    r.active = true;
    r.age = 0;
    r.dur = Math.max(0.08, dur);
    r.radius = Math.max(0.1, radius);
    r.mat.color.set(color).multiplyScalar(1.9);
    r.mat.opacity = 0;
    const y = Math.max(0.06, pos.y - 0.75);
    r.mesh.position.set(pos.x, y, pos.z);
    const s = r.radius * 0.35 * LINK_BEAM;
    r.mesh.scale.set(s, s, 1);
    r.mesh.visible = true;

    // Low dust ring kicked up along the wave front for larger blasts.
    if (radius >= 1.4) {
      const puffs = 7;
      for (let i = 0; i < puffs; i++) {
        const a = (i / puffs) * Math.PI * 2 + Math.random() * 0.5;
        const sp = radius * (1.1 + Math.random() * 0.6);
        this.smokePool.spawn({
          x: pos.x + Math.cos(a) * radius * 0.3,
          y: y + 0.12,
          z: pos.z + Math.sin(a) * radius * 0.3,
          vx: Math.cos(a) * sp,
          vy: 0.35 + Math.random() * 0.4,
          vz: Math.sin(a) * sp,
          life: 0.55 + Math.random() * 0.3,
          size: 0.3,
          sizeEnd: 0.95,
          color: '#4a4036',
          brightness: 0.65,
          alpha: 0.3,
          gravity: -0.15,
          drag: 2.6,
          rotVel: (Math.random() - 0.5) * 0.8,
          fadeIn: 0.1,
          fadePow: 1.6,
        });
      }
    }
  }

  /** Thruster ground dust kickup for boosting ground vehicles. (dx, dz) points backward. */
  groundDust(x: number, y: number, z: number, dx: number, dz: number): void {
    const jitter = (Math.random() - 0.5) * 0.5;
    const count = this.ultra ? 3 : 2;
    for (let i = 0; i < count; i++) {
      this.smokePool.spawn({
        x: x + jitter + (Math.random() - 0.5) * 0.4,
        y: Math.max(0.08, y),
        z: z + jitter + (Math.random() - 0.5) * 0.4,
        vx: dx * (1.6 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.4,
        vy: 0.3 + Math.random() * 0.5,
        vz: dz * (1.6 + Math.random() * 1.4) + (Math.random() - 0.5) * 1.4,
        life: 0.55 + Math.random() * 0.4,
        size: 0.26,
        sizeEnd: 1.0 + Math.random() * 0.3,
        color: Math.random() > 0.5 ? '#9b8b78' : '#b3a28c',
        brightness: 0.8,
        alpha: 0.22,
        gravity: -0.25,
        drag: 2.2,
        rotVel: (Math.random() - 0.5) * 1.0,
        fadeIn: 0.12,
        fadePow: 1.6,
      });
    }
  }

  /** Short turbo exhaust jet for one Skybike nozzle. (dx, dz) points behind the bike. */
  boostJet(x: number, y: number, z: number, dx: number, dz: number): void {
    const jitter = (): number => (Math.random() - 0.5) * 0.07;
    const speed = 3.2 + Math.random() * 2.4;
    this.firePool.spawn({
      x: x + jitter(),
      y: y + jitter(),
      z: z + jitter(),
      vx: dx * speed + (Math.random() - 0.5) * 0.7,
      vy: (Math.random() - 0.5) * 0.7,
      vz: dz * speed + (Math.random() - 0.5) * 0.7,
      life: 0.16 + Math.random() * 0.08,
      size: 0.16,
      sizeEnd: 0.4,
      color: Math.random() > 0.45 ? '#ffd48a' : '#ff9a3c',
      brightness: 2.8 + Math.random() * 0.8,
      alpha: 0.85,
      gravity: -0.2,
      drag: 2.4,
      fadePow: 1.2,
    });
    if (Math.random() > 0.5) {
      this.smokePool.spawn({
        x: x + jitter(),
        y: y + jitter(),
        z: z + jitter(),
        vx: dx * speed * 0.55 + (Math.random() - 0.5) * 0.5,
        vy: 0.25 + Math.random() * 0.35,
        vz: dz * speed * 0.55 + (Math.random() - 0.5) * 0.5,
        life: 0.34 + Math.random() * 0.2,
        size: 0.14,
        sizeEnd: 0.56,
        color: '#6f6155',
        brightness: 0.9,
        alpha: 0.22,
        gravity: -0.35,
        drag: 2.2,
        rotVel: (Math.random() - 0.5) * 1.2,
        fadeIn: 0.12,
        fadePow: 1.5,
      });
    }
  }

  /** Ground dust and grit ring kicked up when a Skybike or Gunship touches down. */
  landingDust(pos: { x: number; y: number; z: number }, yaw = 0, scale = 1): void {
    const s = Math.max(0.5, Math.min(1.8, Number.isFinite(scale) ? scale : 1));
    const groundY = Math.max(0.05, pos.y + 0.08);
    const puffs = Math.round(11 * s);
    for (let i = 0; i < puffs; i++) {
      const a = (i / puffs) * Math.PI * 2 + yaw * 0.5 + (Math.random() - 0.5) * 0.35;
      const r0 = 0.3 + Math.random() * 0.35;
      const sp = (2.2 + Math.random() * 2.4) * s;
      this.smokePool.spawn({
        x: pos.x + Math.cos(a) * r0,
        y: groundY + Math.random() * 0.12,
        z: pos.z + Math.sin(a) * r0,
        vx: Math.cos(a) * sp,
        vy: 0.35 + Math.random() * 0.55,
        vz: Math.sin(a) * sp,
        life: 0.55 + Math.random() * 0.38,
        size: 0.28 * s,
        sizeEnd: 1.05 * s,
        color: Math.random() > 0.5 ? '#8b7f6f' : '#a2937f',
        brightness: 0.72,
        alpha: 0.3,
        gravity: -0.18,
        drag: 2.5,
        rotVel: (Math.random() - 0.5) * 1.1,
        fadeIn: 0.08,
        fadePow: 1.6,
      });
    }
    // A low, slower skirt of dust that hangs around the pad for a beat.
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + yaw * 0.5 + 0.4;
      const sp = (1.1 + Math.random() * 1.3) * s;
      this.smokePool.spawn({
        x: pos.x + Math.cos(a) * 0.55 * s,
        y: groundY,
        z: pos.z + Math.sin(a) * 0.55 * s,
        vx: Math.cos(a) * sp,
        vy: 0.2 + Math.random() * 0.25,
        vz: Math.sin(a) * sp,
        life: 0.85 + Math.random() * 0.4,
        size: 0.42 * s,
        sizeEnd: 1.45 * s,
        color: '#7d7266',
        brightness: 0.6,
        alpha: 0.22,
        gravity: -0.12,
        drag: 3.0,
        rotVel: (Math.random() - 0.5) * 0.7,
        fadeIn: 0.14,
        fadePow: 1.8,
      });
    }
    this.sparks({ x: pos.x, y: groundY + 0.04, z: pos.z }, '#b7a68c', 4, 1.6 * s, 0.26, 4, 0.18);
  }

  explosion(x: number, y: number, z: number, radius: number, color = '#ffb45e'): void {
    // Large blasts (Skybike M.O.A.B. scale) add staged shockwaves, thermal flash and a mushroom cloud.
    const moab = radius >= 6;
    this.onBlast?.(Math.min(1, 0.28 + radius / 7), x, y, z);
    while (this.explosions.length >= 5) {
      const old = this.explosions.shift()!;
      this.disposeExplosion(old);
    }
    const plasma = color.toLowerCase() === '#67e8ff' || color.toLowerCase() === '#5fe8ff' || color.toLowerCase() === '#54e6ff';
    const g = new THREE.Group();
    g.position.set(x, y, z);

    // Scale the flash sprites down when the blast is very close to the camera so the
    // flare does not cover the whole screen.
    const cam = this.sceneCamera();
    const camDist = cam ? cam.position.distanceTo(_v1.set(x, y, z)) : 999;
    const nearScale = camDist < radius * 2.6 ? Math.max(0.22, camDist / (radius * 2.6)) : 1;

    const coreMat = new THREE.SpriteMaterial({
      map: this.tex.flare,
      color: new THREE.Color(plasma ? '#dcfbff' : '#fff0c8').multiplyScalar(1.8),
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const core = new THREE.Sprite(coreMat);
    core.renderOrder = 12;
    core.scale.setScalar(Math.max(0.4, radius * 1.6 * nearScale));
    core.position.y = 0.15;
    g.add(core);

    const haloMat = new THREE.SpriteMaterial({
      map: this.tex.glow,
      color: new THREE.Color(color).multiplyScalar(1.1),
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.renderOrder = 11;
    halo.scale.setScalar(Math.max(0.6, radius * 2.2 * nearScale));
    halo.position.y = 0.1;
    g.add(halo);

    const ringMat = new THREE.MeshBasicMaterial({
      map: this.tex.ring,
      color: new THREE.Color(color).multiplyScalar(1.9),
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08 - y;
    ring.renderOrder = 10;
    ring.scale.set(Math.max(0.3, radius * 1.4 * LINK_BEAM), Math.max(0.3, radius * 1.4 * LINK_BEAM), 1);
    g.add(ring);

    this.root.add(g);
    this.explosions.push({ group: g, core, coreMat, halo, haloMat, ring, ringMat, age: 0, dur: 0.7, radius: Math.max(0.4, radius), nearScale });

    // Fireball puffs.
    const fireCols = plasma ? ['#7feaff', '#b9f6ff', '#3fd4ff'] : [color, '#ffd08a', '#fff1cf'];
    const puffs = plasma ? 14 : 18;
    for (let i = 0; i < puffs; i++) {
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = radius * (0.8 + Math.random() * 1.3);
      this.firePool.spawn({
        x: x + Math.cos(a) * r * radius * 0.12,
        y: y + Math.max(-0.1, u) * radius * 0.1,
        z: z + Math.sin(a) * r * radius * 0.12,
        vx: Math.cos(a) * r * sp,
        vy: Math.abs(u) * sp * 0.75 + 0.6,
        vz: Math.sin(a) * r * sp,
        life: 0.26 + Math.random() * 0.34,
        size: radius * (0.3 + Math.random() * 0.3),
        sizeEnd: radius * (0.62 + Math.random() * 0.35),
        color: fireCols[Math.floor(Math.random() * fireCols.length)],
        brightness: 1.8 + Math.random() * 1.3,
        alpha: 0.9,
        gravity: -1.1,
        drag: 2.6,
        rotVel: (Math.random() - 0.5) * 2.4,
        fadePow: 1.25,
      });
    }
    // Bright hot core motes.
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = radius * (1.6 + Math.random() * 1.6);
      this.firePool.spawn({
        x,
        y: y + 0.1,
        z,
        vx: Math.cos(a) * sp,
        vy: 1.2 + Math.random() * sp * 0.5,
        vz: Math.sin(a) * sp,
        life: 0.2 + Math.random() * 0.16,
        size: radius * 0.16,
        sizeEnd: radius * 0.05,
        color: plasma ? '#e8fdff' : '#fff3d6',
        brightness: 3.4,
        gravity: 3,
        drag: 2.2,
        fadePow: 1.2,
      });
    }
    // Rising smoke plume.
    const smokeCols = ['#2a2521', '#37312b', '#1f1c19'];
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * radius * 0.35;
      this.smokePool.spawn({
        x: x + Math.cos(a) * r,
        y: y + Math.random() * radius * 0.25,
        z: z + Math.sin(a) * r,
        vx: Math.cos(a) * radius * (0.25 + Math.random() * 0.45),
        vy: radius * (0.28 + Math.random() * 0.4) + 0.4,
        vz: Math.sin(a) * radius * (0.25 + Math.random() * 0.45),
        life: 1.0 + Math.random() * 0.8,
        size: radius * (0.34 + Math.random() * 0.16),
        sizeEnd: radius * (1.0 + Math.random() * 0.45),
        color: smokeCols[Math.floor(Math.random() * smokeCols.length)],
        brightness: 1.0,
        alpha: 0.52,
        gravity: -0.9,
        drag: 1.35,
        rotVel: (Math.random() - 0.5) * 0.7,
        fadeIn: 0.14,
        fadePow: 1.5,
      });
    }
    // Flying sparks.
    const sparkCount = 30;
    for (let i = 0; i < sparkCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = radius * (2.0 + Math.random() * 1.7);
      this.sparkPool.spawn({
        x,
        y: y + 0.1,
        z,
        vx: Math.cos(a) * r * sp,
        vy: Math.abs(u) * sp * 0.8 + 1.5,
        vz: Math.sin(a) * r * sp,
        life: 0.36 + Math.random() * 0.4,
        size: 0.07 + Math.random() * 0.045,
        sizeEnd: 0.014,
        color: Math.random() > 0.45 ? fireCols[0] : '#fff3d6',
        brightness: 3.0,
        gravity: 16,
        drag: 0.6,
        fadePow: 1.3,
        bounce: true,
      });
    }
    const lightNear = camDist < radius * 3 ? Math.max(0.25, camDist / (radius * 3)) : 1;
    this.lightPool.flash(x, y + 0.4, z, color, Math.min(38, 26 + radius * 5) * lightNear, radius * 5.5, 0.36);

    if (moab) {
      // Stage 1: white-hot thermal flash right at the centre.
      this.firePool.spawn({
        x, y: y + 0.3, z, life: 0.22, size: radius * 1.3, sizeEnd: radius * 3.4,
        color: '#fff6dd', brightness: 3.8, alpha: 0.95, fadePow: 1.8,
      });
      // Stage 2: multi-ring ground shockwaves with staggered radii and lifetimes.
      const gy = { x, y: Math.max(y, 0.9), z };
      this.shockwave(gy, color, radius * 1.35, 0.55);
      this.shockwave(gy, '#ffe1b0', radius * 1.95, 0.85);
      this.shockwave(gy, color, radius * 2.55, 1.2);
      // Stage 3: rising mushroom stem.
      for (let i = 0; i < 12; i++) {
        const t = i / 12;
        this.smokePool.spawn({
          x: x + (Math.random() - 0.5) * radius * 0.3,
          y: y + 0.2 + t * radius * 2.2,
          z: z + (Math.random() - 0.5) * radius * 0.3,
          vx: (Math.random() - 0.5) * 0.7,
          vy: radius * (0.35 + Math.random() * 0.25),
          vz: (Math.random() - 0.5) * 0.7,
          life: 2.2 + Math.random() * 1.4,
          size: radius * (0.28 + t * 0.16),
          sizeEnd: radius * (0.7 + t * 0.35),
          color: Math.random() > 0.4 ? '#3b342d' : '#57493c',
          brightness: 0.95, alpha: 0.6, gravity: -0.35, drag: 1.15,
          rotVel: (Math.random() - 0.5) * 0.5, fadeIn: 0.1, fadePow: 1.6,
        });
      }
      // Stage 4: rolling cap spreading outward above the stem.
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + Math.random() * 0.3;
        const rr = radius * (0.7 + Math.random() * 1.3);
        this.smokePool.spawn({
          x: x + Math.cos(a) * radius * 0.35,
          y: y + radius * (1.5 + Math.random() * 0.45),
          z: z + Math.sin(a) * radius * 0.35,
          vx: Math.cos(a) * rr * 0.55,
          vy: 0.5 + Math.random() * 0.5,
          vz: Math.sin(a) * rr * 0.55,
          life: 2.4 + Math.random() * 1.5,
          size: radius * (0.38 + Math.random() * 0.18),
          sizeEnd: radius * (0.95 + Math.random() * 0.5),
          color: Math.random() > 0.5 ? '#2e2924' : '#463d34',
          brightness: 1.0, alpha: 0.56, gravity: -0.18, drag: 1.7,
          rotVel: (Math.random() - 0.5) * 0.6, fadeIn: 0.12, fadePow: 1.7,
        });
      }
      // Glowing embers riding the top of the cloud.
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2;
        const rr = radius * (0.4 + Math.random() * 0.9);
        this.firePool.spawn({
          x: x + Math.cos(a) * radius * 0.3,
          y: y + radius * (1.3 + Math.random() * 0.5),
          z: z + Math.sin(a) * radius * 0.3,
          vx: Math.cos(a) * rr * 0.35, vy: 0.8 + Math.random() * 0.8, vz: Math.sin(a) * rr * 0.35,
          life: 0.65 + Math.random() * 0.5,
          size: radius * 0.24, sizeEnd: radius * 0.06,
          color: i % 2 === 0 ? '#ffbe6a' : '#ff7a2e', brightness: 2.4, alpha: 0.8,
          gravity: -0.5, drag: 1.8, fadePow: 1.5,
        });
      }
      this.lightPool.flash(x, y + 0.8, z, '#ffd9a0', Math.min(48, 34 + radius * 5) * lightNear, radius * 7, 0.7);
    }
  }

  /**
   * M.O.A.B. nuclear mushroom cloud: blinding flash, fireball, thick stem and
   * rolling cap, a ground dust skirt, shockwave rings, embers and a lingering
   * ash cloud. Uses a small bounded set of shared-material sprites per blast
   * and cleans itself up after ~12 seconds. Kept separate from the normal
   * 5-explosion cap so a M.O.A.B. never evicts ordinary blasts.
   */
  moab(x: number, y: number, z: number, radius: number): void {
    const R = Math.max(24, radius);
    while (this.moabClouds.length >= 2) {
      const old = this.moabClouds.shift()!;
      this.disposeMoabCloud(old);
    }
    const baseY = Math.max(0.4, Math.min(y, 1.6));
    const height = Math.min(88, Math.max(38, R * 0.95));
    const capRadius = Math.min(46, Math.max(18, R * 0.52));
    const stemRadius = Math.min(12, Math.max(5.5, R * 0.17));
    const group = new THREE.Group();
    group.name = 'fx-moab';
    group.position.set(x, baseY, z);
    this.root.add(group);

    const mats: THREE.SpriteMaterial[] = [];
    const makeMat = (map: THREE.Texture, color: string, brightness: number, blending: THREE.Blending): THREE.SpriteMaterial => {
      const mat = new THREE.SpriteMaterial({
        map,
        color: new THREE.Color(color).multiplyScalar(brightness),
        transparent: true,
        opacity: 0,
        blending,
        depthWrite: false,
        fog: false,
      });
      mats.push(mat);
      return mat;
    };
    const TAU = Math.PI * 2;
    const rnd = (min: number, max: number): number => min + Math.random() * (max - min);
    const addSprites = (
      mat: THREE.SpriteMaterial,
      count: number,
      order: number,
      seed: () => Omit<MoabLayerSprite, 'sprite'>,
    ): MoabLayerSprite[] => {
      const out: MoabLayerSprite[] = [];
      for (let i = 0; i < count; i++) {
        const sprite = new THREE.Sprite(mat);
        sprite.renderOrder = order;
        sprite.scale.setScalar(0.01);
        group.add(sprite);
        out.push({ sprite, ...seed() });
      }
      return out;
    };

    const cam = this.sceneCamera();
    const camDist = cam ? cam.position.distanceTo(_v1.set(x, baseY + 2, z)) : 999;
    const nearScale = camDist < R * 2.6 ? Math.max(0.12, camDist / (R * 2.6)) : 1;

    const flashMat = makeMat(this.tex.flare, '#fff7dc', 3.4, THREE.AdditiveBlending);
    flashMat.opacity = 1;
    const flash = new THREE.Sprite(flashMat);
    flash.position.set(0, 1.5, 0);
    flash.renderOrder = 14;
    flash.scale.setScalar(R * 2.2 * nearScale);
    group.add(flash);

    const haloMat = makeMat(this.tex.glow, '#ffb14e', 1.6, THREE.AdditiveBlending);
    haloMat.opacity = 0.9;
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(0, R * 0.12, 0);
    halo.renderOrder = 11;
    halo.scale.setScalar(R * 3.4 * nearScale);
    group.add(halo);

    const capFireMat = makeMat(this.tex.glow, '#ffcf80', 2.4, THREE.AdditiveBlending);
    const capSmokeMat = makeMat(this.tex.smoke, '#8a6c52', 1.0, THREE.NormalBlending);
    const stemFireMat = makeMat(this.tex.glow, '#ff9e42', 2.0, THREE.AdditiveBlending);
    const stemSmokeMat = makeMat(this.tex.smoke, '#7c6552', 1.0, THREE.NormalBlending);
    const skirtMat = makeMat(this.tex.smoke, '#8c7b68', 1.0, THREE.NormalBlending);

    const capFire = addSprites(capFireMat, 12, 10, () => ({
      angle: rnd(0, TAU), radial: rnd(0.18, 0.82), yJitter: rnd(-0.12, 0.34),
      size: rnd(0.5, 0.95), frac: 0, speed: rnd(0.14, 0.28), spin: rnd(0, TAU),
    }));
    const capSmoke = addSprites(capSmokeMat, 28, 8, () => ({
      angle: rnd(0, TAU), radial: rnd(0.42, 1.05), yJitter: rnd(-0.34, 0.52),
      size: rnd(0.9, 1.65), frac: 0, speed: rnd(0.06, 0.15), spin: rnd(0, TAU),
    }));
    const stemFire = addSprites(stemFireMat, 8, 9, () => ({
      angle: rnd(0, TAU), radial: rnd(0.15, 0.62), yJitter: 0,
      size: rnd(0.75, 1.25), frac: rnd(0.08, 0.9), speed: rnd(0.3, 0.7), spin: rnd(0, TAU),
    }));
    const stemSmoke = addSprites(stemSmokeMat, 20, 7, () => ({
      angle: rnd(0, TAU), radial: rnd(0.25, 0.95), yJitter: 0,
      size: rnd(0.85, 1.45), frac: rnd(0.03, 0.95), speed: rnd(0.25, 0.6), spin: rnd(0, TAU),
    }));
    const skirt = addSprites(skirtMat, 16, 6, () => ({
      angle: rnd(0, TAU), radial: rnd(0.45, 1.05), yJitter: rnd(0, 1),
      size: rnd(0.16, 0.3), frac: 0, speed: rnd(0.16, 0.34), spin: rnd(0, TAU),
    }));

    this.moabClouds.push({
      group, x, y: baseY, z, age: 0, life: MOAB_LIFE, radius: R, height, capRadius, stemRadius,
      nearScale, mats, flash, flashMat, halo, haloMat,
      capFireMat, capSmokeMat, stemFireMat, stemSmokeMat, skirtMat,
      capFire, capSmoke, stemFire, stemSmoke, skirt,
      burstIndex: 0, lightIndex: 0, fireTimer: 0.08, smokeTimer: 0.05,
    });

    // Ignition: fireball, layered shockwaves, ground dust, fire ring and debris.
    this.explosion(x, Math.max(0.8, baseY + 0.8), z, Math.min(34, R * 0.5), '#ffb659');
    this.shockwave({ x, y: baseY + 0.5, z }, '#fff2d2', R * 1.55, 2.6);
    this.shockwave({ x, y: baseY + 0.5, z }, '#ffd391', R * 1.08, 1.8);
    this.shockwave({ x, y: baseY + 0.5, z }, '#ffb45e', R * 0.66, 1.1);
    this.shockwave({ x, y: baseY + 0.5, z }, '#ffe0a8', R * 0.34, 0.7);
    this.lightPool.flash(x, baseY + 1.5, z, '#fff0cf', Math.min(60, 32 + R * 0.34), R * 6, 1.4);

    for (let i = 0; i < 44; i++) {
      const a = Math.random() * TAU;
      const sp = R * rnd(0.35, 0.9);
      this.smokePool.spawn({
        x: x + Math.cos(a) * R * 0.18, y: baseY + 0.6 + Math.random() * 2.2, z: z + Math.sin(a) * R * 0.18,
        vx: Math.cos(a) * sp, vy: rnd(1.5, 6), vz: Math.sin(a) * sp,
        life: rnd(2.2, 4.2), size: R * rnd(0.07, 0.12), sizeEnd: R * rnd(0.2, 0.34),
        color: Math.random() > 0.5 ? '#8a755d' : '#6f604e', brightness: 1.0, alpha: 0.55,
        gravity: -0.25, drag: 1.15, rotVel: rnd(-0.25, 0.25), fadeIn: 0.06, fadePow: 1.3,
      });
    }
    for (let i = 0; i < 30; i++) {
      const a = Math.random() * TAU;
      const sp = R * rnd(0.25, 0.7);
      this.firePool.spawn({
        x: x + Math.cos(a) * R * 0.14, y: baseY + 0.8 + Math.random() * 2.5, z: z + Math.sin(a) * R * 0.14,
        vx: Math.cos(a) * sp, vy: rnd(1.2, 5.5), vz: Math.sin(a) * sp,
        life: rnd(0.8, 1.7), size: R * rnd(0.09, 0.17), sizeEnd: R * rnd(0.24, 0.4),
        color: Math.random() > 0.45 ? '#ffb04d' : '#ffe2ad', brightness: rnd(1.9, 2.6), alpha: 0.85,
        gravity: -1.1, drag: 1.7, rotVel: rnd(-0.6, 0.6), fadePow: 1.25,
      });
    }
    for (let i = 0; i < 80; i++) {
      const a = Math.random() * TAU;
      const u = Math.random() * 2 - 1;
      const rr = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = R * rnd(0.5, 1.05);
      this.sparkPool.spawn({
        x: x + Math.cos(a) * rr * R * 0.08, y: baseY + 1 + Math.max(0, u) * 3, z: z + Math.sin(a) * rr * R * 0.08,
        vx: Math.cos(a) * rr * sp, vy: Math.abs(u) * sp * 0.75 + rnd(4, 14), vz: Math.sin(a) * rr * sp,
        life: rnd(1.1, 2.8), size: rnd(0.3, 0.75), sizeEnd: 0.08,
        color: Math.random() > 0.4 ? '#ffb347' : '#fff0cf', brightness: 3.1,
        gravity: 9, drag: 0.45, fadePow: 1.2, bounce: true,
      });
    }
  }

  private spawnMoabBurst(c: MoabCloud, index: number, capY: number, capR: number): void {
    const cx = c.x, cy = c.y + capY, cz = c.z;
    if (index === 0 || index === 1) {
      const fireCount = index === 0 ? 18 : 12;
      for (let i = 0; i < fireCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = capR * (0.25 + Math.random() * 0.75);
        this.firePool.spawn({
          x: cx + Math.cos(a) * r, y: cy + (Math.random() - 0.3) * capR * 0.5, z: cz + Math.sin(a) * r,
          vx: Math.cos(a) * (3 + Math.random() * 8), vy: 2 + Math.random() * 6, vz: Math.sin(a) * (3 + Math.random() * 8),
          life: 0.7 + Math.random() * 0.9, size: capR * (0.22 + Math.random() * 0.26), sizeEnd: capR * (0.55 + Math.random() * 0.35),
          color: Math.random() > 0.45 ? '#ffb04a' : '#ffe3b0', brightness: 2.0 + Math.random() * 0.7, alpha: 0.6,
          gravity: -1.2, drag: 1.5, rotVel: (Math.random() - 0.5) * 0.8, fadePow: 1.3,
        });
      }
      const sparkCount = index === 0 ? 46 : 34;
      for (let i = 0; i < sparkCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = capR * (0.5 + Math.random() * 0.6);
        const out = 8 + Math.random() * 18;
        this.sparkPool.spawn({
          x: cx + Math.cos(a) * r, y: cy + (Math.random() - 0.4) * capR * 0.5, z: cz + Math.sin(a) * r,
          vx: Math.cos(a) * out, vy: -4 + Math.random() * 12, vz: Math.sin(a) * out,
          life: 0.8 + Math.random() * 1.2, size: 0.35 + Math.random() * 0.45, sizeEnd: 0.06,
          color: Math.random() > 0.4 ? '#ffb347' : '#fff2d0', brightness: 3.2, gravity: 7, drag: 0.5, fadePow: 1.25,
        });
      }
    } else {
      const smokeCount = index === 2 ? 22 : 14;
      for (let i = 0; i < smokeCount; i++) {
        const a = Math.random() * Math.PI * 2;
        const r = capR * (0.35 + Math.random() * 0.7);
        const sp = capR * (0.03 + Math.random() * 0.09);
        this.smokePool.spawn({
          x: cx + Math.cos(a) * r, y: cy + (Math.random() - 0.35) * capR * 0.7, z: cz + Math.sin(a) * r,
          vx: Math.cos(a) * sp, vy: 0.5 + Math.random() * 1.6, vz: Math.sin(a) * sp,
          life: 3.4 + Math.random() * 2.2, size: capR * (0.3 + Math.random() * 0.32), sizeEnd: capR * (0.8 + Math.random() * 0.45),
          color: Math.random() > 0.45 ? '#4c443f' : '#35343a', brightness: 1.0, alpha: 0.4,
          gravity: -0.5, drag: 0.7, rotVel: (Math.random() - 0.5) * 0.5, fadeIn: 0.14, fadePow: 1.35,
        });
      }
      if (index >= 2) {
        const sparkCount = index === 3 ? 26 : 14;
        for (let i = 0; i < sparkCount; i++) {
          const a = Math.random() * Math.PI * 2;
          const r = capR * (0.25 + Math.random() * 0.7);
          this.sparkPool.spawn({
            x: cx + Math.cos(a) * r, y: cy + (Math.random() - 0.5) * capR * 0.5, z: cz + Math.sin(a) * r,
            vx: (Math.random() - 0.5) * 4, vy: -6 - Math.random() * 8, vz: (Math.random() - 0.5) * 4,
            life: 1.4 + Math.random() * 1.8, size: 0.3 + Math.random() * 0.35, sizeEnd: 0.05,
            color: Math.random() > 0.5 ? '#ff9e42' : '#ffd9a0', brightness: 2.8, gravity: 5, drag: 0.4, fadePow: 1.4,
          });
        }
      }
    }
  }

  private updateMoabClouds(step: number): void {
    for (let i = this.moabClouds.length - 1; i >= 0; i--) {
      const c = this.moabClouds[i];
      c.age += step;
      const t = c.age / c.life;
      if (t >= 1) {
        this.moabClouds.splice(i, 1);
        this.disposeMoabCloud(c);
        continue;
      }
      const R = c.radius;
      const rise = smooth(0.015, 0.34, t);
      const riseEase = 1 - Math.pow(1 - rise, 2.4);
      const settle = smooth(0.35, 1, t);
      const capY = c.height * (0.12 + 0.88 * riseEase) * (1 + 0.04 * settle);
      const capR = c.capRadius * (0.1 + 0.9 * riseEase) * (1 + 0.2 * settle);
      const stemTop = Math.max(0.6, capY - capR * 0.18);

      const flashT = clamp01(c.age / 1.05);
      c.flashMat.opacity = Math.pow(1 - flashT, 2.0);
      c.flash.scale.setScalar(R * (2.0 + 2.6 * (1 - Math.pow(1 - flashT, 3))) * c.nearScale);
      c.flashMat.rotation = c.age * 0.3;
      const haloT = clamp01(c.age / 3.2);
      c.haloMat.opacity = 0.88 * Math.pow(1 - haloT, 2.1);
      c.halo.scale.setScalar(R * (2.4 + 2.8 * (1 - Math.pow(1 - haloT, 3))) * c.nearScale);

      const heat = 1 - smooth(0.1, 0.52, t);
      c.capFireMat.opacity = smooth(0, 0.05, t) * (1 - smooth(0.16, 0.46, t)) * 0.95;
      c.stemFireMat.opacity = smooth(0, 0.04, t) * (1 - smooth(0.1, 0.3, t)) * 0.9;
      c.capSmokeMat.opacity = smooth(0.005, 0.1, t) * (1 - smooth(0.6, 1, t)) * 0.88;
      c.stemSmokeMat.opacity = smooth(0.005, 0.08, t) * (1 - smooth(0.52, 0.84, t)) * 0.78;
      c.skirtMat.opacity = smooth(0, 0.03, t) * (1 - smooth(0.13, 0.42, t)) * 0.6;
      c.capSmokeMat.color.copy(_moabSmokeCool).lerp(_moabSmokeWarm, heat * 0.85);
      c.stemSmokeMat.color.copy(_moabSmokeCool).lerp(_moabSmokeWarm, heat * 0.7);
      c.skirtMat.color.copy(_moabSmokeCool).lerp(_moabSkirtWarm, 0.35 + heat * 0.5);
      c.capSmokeMat.rotation = c.age * 0.035;
      c.stemSmokeMat.rotation = -c.age * 0.02;

      const capGrow = 0.4 + 0.6 * riseEase;
      for (const p of c.capFire) {
        const ang = p.angle + c.age * p.speed;
        const r = capR * p.radial * (0.85 + 0.15 * riseEase);
        const wob = Math.sin(c.age * 1.1 + p.spin) * capR * 0.06;
        p.sprite.position.set(Math.cos(ang) * r, capY + p.yJitter * capR * 0.72 + wob, Math.sin(ang) * r);
        const breathe = 0.92 + 0.14 * Math.sin(c.age * 1.7 + p.spin * 1.3);
        p.sprite.scale.setScalar(Math.max(0.2, p.size * capR * capGrow * breathe));
      }
      for (const p of c.capSmoke) {
        const ang = p.angle + c.age * p.speed;
        const r = capR * p.radial;
        const wob = Math.sin(c.age * 0.9 + p.spin) * capR * 0.055;
        p.sprite.position.set(Math.cos(ang) * r, capY + p.yJitter * capR * 0.66 + wob, Math.sin(ang) * r);
        const breathe = 0.9 + 0.13 * Math.sin(c.age * 0.8 + p.spin * 1.6);
        p.sprite.scale.setScalar(Math.max(0.2, p.size * capR * (0.48 + 0.52 * riseEase) * breathe));
      }
      const stemGrow = 0.7 + 0.4 * riseEase;
      for (const p of c.stemSmoke) {
        const f = Math.min(1, p.frac + c.age * 0.011 * p.speed);
        const rr = c.stemRadius * p.radial * (1.15 - 0.5 * f) * stemGrow;
        const sway = Math.sin(c.age * 0.75 + f * 5.5 + p.spin) * c.stemRadius * 0.32;
        const ang = p.angle + c.age * p.speed * 0.12;
        p.sprite.position.set(Math.cos(ang) * rr + sway, 0.8 + f * Math.max(0.4, stemTop - 0.8), Math.sin(ang) * rr + sway * 0.6);
        p.sprite.scale.setScalar(Math.max(0.3, c.stemRadius * p.size * (1.0 + 0.45 * f) * (0.8 + 0.4 * riseEase)));
      }
      for (const p of c.stemFire) {
        const f = Math.min(1, p.frac + c.age * 0.03);
        const rr = c.stemRadius * p.radial * (1.0 - 0.45 * f);
        const ang = p.angle + c.age * 0.2;
        p.sprite.position.set(Math.cos(ang) * rr, 0.6 + f * Math.max(0.4, stemTop * 0.92), Math.sin(ang) * rr);
        p.sprite.scale.setScalar(Math.max(0.25, c.stemRadius * p.size * (0.85 + 0.4 * f) * riseEase));
      }
      const skirtEase = 1 - Math.pow(1 - clamp01(c.age / 2.8), 2.4);
      for (const p of c.skirt) {
        const ang = p.angle + c.age * p.speed;
        const rr = R * (0.16 + 0.78 * skirtEase) * p.radial;
        p.sprite.position.set(Math.cos(ang) * rr, 0.7 + p.yJitter * (1.6 + 5.5 * skirtEase), Math.sin(ang) * rr);
        p.sprite.scale.setScalar(Math.max(0.3, R * p.size * (0.55 + 0.75 * skirtEase)));
      }

      c.fireTimer -= step;
      if (c.fireTimer <= 0 && c.age < 2.2) {
        c.fireTimer = 0.14;
        for (let k = 0; k < 2; k++) {
          const a = Math.random() * Math.PI * 2;
          const rr = capR * (0.35 + Math.random() * 0.57);
          this.firePool.spawn({
            x: c.x + Math.cos(a) * rr, y: c.y + capY + (-0.25 + Math.random() * 0.6) * capR, z: c.z + Math.sin(a) * rr,
            vx: Math.cos(a) * (2 + Math.random() * 5), vy: 2 + Math.random() * 4, vz: Math.sin(a) * (2 + Math.random() * 5),
            life: 0.7 + Math.random() * 0.6, size: capR * (0.22 + Math.random() * 0.2), sizeEnd: capR * (0.5 + Math.random() * 0.34),
            color: Math.random() > 0.4 ? '#ffb250' : '#ffe0a6', brightness: 1.8 + Math.random() * 0.7, alpha: 0.55,
            gravity: -1.6, drag: 1.4, rotVel: (Math.random() - 0.5) * 0.8, fadePow: 1.35,
          });
        }
      }
      c.smokeTimer -= step;
      if (c.smokeTimer <= 0 && c.age < 7.5) {
        c.smokeTimer = 0.24;
        for (let k = 0; k < 2; k++) {
          const a = Math.random() * Math.PI * 2;
          const rr = capR * (0.5 + Math.random() * 0.58);
          this.smokePool.spawn({
            x: c.x + Math.cos(a) * rr, y: c.y + capY + (-0.3 + Math.random() * 0.72) * capR, z: c.z + Math.sin(a) * rr,
            vx: Math.cos(a) * (1.5 + Math.random() * 3.5), vy: 0.8 + Math.random() * 2, vz: Math.sin(a) * (1.5 + Math.random() * 3.5),
            life: 3.2 + Math.random() * 2, size: capR * (0.28 + Math.random() * 0.22), sizeEnd: capR * (0.7 + Math.random() * 0.45),
            color: Math.random() > 0.5 ? '#5a4f48' : '#39363a', brightness: 1.0, alpha: 0.42,
            gravity: -0.45, drag: 0.75, rotVel: (Math.random() - 0.5) * 0.7, fadeIn: 0.12, fadePow: 1.35,
          });
        }
      }

      while (c.lightIndex < MOAB_LIGHT_AGES.length && c.age >= MOAB_LIGHT_AGES[c.lightIndex]) {
        const stage = c.lightIndex++;
        const ly = c.y + (stage === 0 ? capY * 0.35 : capY * 0.9);
        this.lightPool.flash(c.x, ly, c.z, stage === 0 ? '#ffd08a' : '#ffb45e', stage === 0 ? 30 : 20, R * 4.4, 0.9);
      }
      while (c.burstIndex < MOAB_BURST_AGES.length && c.age >= MOAB_BURST_AGES[c.burstIndex]) {
        this.spawnMoabBurst(c, c.burstIndex++, capY, capR);
      }
    }
  }

  private disposeMoabCloud(c: MoabCloud): void {
    c.group.removeFromParent();
    c.group.clear();
    for (const m of c.mats) m.dispose();
    c.mats.length = 0;
  }

  private disposeExplosion(e: Explosion): void {
    e.group.removeFromParent();
    e.coreMat.dispose();
    e.haloMat.dispose();
    e.ringMat.dispose();
  }

  // -------------------------------------------------------------------------
  // Bubbles (bubble shields)
  // -------------------------------------------------------------------------

  private addBubble(id: string, ownerId: string, team: Team, x: number, y: number, z: number, radius: number, expiresAt: number): void {
    const geo = new THREE.SphereGeometry(radius, 36, 24);
    const teamColor = new THREE.Color(TEAM_COLORS[team]);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color('#38d9ff').lerp(teamColor, 0.32) },
        uAlpha: { value: new THREE.Color('#e6fbff') },
        uTime: { value: 0 },
        uOpacity: { value: 1 },
      },
      vertexShader: BUBBLE_VERT,
      fragmentShader: BUBBLE_FRAG,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    const wireGeo = new THREE.IcosahedronGeometry(radius * 0.985, 2);
    const wireMat = new THREE.MeshBasicMaterial({ color: '#8ef6ff', wireframe: true, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const wire = new THREE.Mesh(wireGeo, wireMat);
    wire.renderOrder = 5;
    const group = new THREE.Group();
    group.add(mesh, wire);
    group.position.set(x, y, z);
    group.name = `bubble-${ownerId}`;
    this.root.add(group);
    this.bubbles.set(id, {
      group,
      mat,
      wireMat,
      wire,
      geo,
      wireGeo,
      expiresAt,
      born: performance.now(),
      radius,
      fade: 1,
      lastSeen: performance.now(),
      target: new THREE.Vector3(x, y, z),
    });
  }

  private removeBubble(id: string): void {
    const b = this.bubbles.get(id);
    if (!b) return;
    b.group.removeFromParent();
    b.geo.dispose();
    b.wireGeo.dispose();
    b.mat.dispose();
    b.wireMat.dispose();
    this.bubbles.delete(id);
  }

  // -------------------------------------------------------------------------
  // Projectiles
  // -------------------------------------------------------------------------

  private createProjectileView(p: ProjectileSnapshot): ProjectileView {
    const group = new THREE.Group();
    const f = this.f;
    let sprite: THREE.Sprite | null = null;
    let spriteMat: THREE.SpriteMaterial | null = null;
    const addGlow = (color: string, brightness: number, scale: number, pos: [number, number, number]): void => {
      spriteMat = new THREE.SpriteMaterial({
        map: this.tex.glow,
        color: new THREE.Color(color).multiplyScalar(brightness),
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      sprite = new THREE.Sprite(spriteMat);
      sprite.position.set(pos[0], pos[1], pos[2]);
      sprite.scale.setScalar(scale);
      sprite.renderOrder = 9;
      group.add(sprite);
    };

    if (p.kind === 'bolt') {
      // High-velocity sniper slug: white-hot steel core with a restrained warm tracer glow.
      f.part(group, 'cylinder', f.accent('#ffe7bd', 1.5), [0, 0, 0.1], [0.024, 1.05, 0.024], [Math.PI / 2, 0, 0], false);
      f.part(group, 'cone', f.accent('#fff3dd', 1.8), [0, 0, -0.62], [0.048, 0.24, 0.048], [-Math.PI / 2, 0, 0], false);
      addGlow('#ffd9a0', 1.7, 0.58, [0, 0, 0.12]);
    } else if (p.kind === 'missile') {
      // Seeking Skybike missile: compact olive body with tan nose cone, dark fins and warm exhaust.
      const dark = f.mat('dark');
      const olive = f.mat('olive');
      f.part(group, 'cylinder', olive, [0, 0, 0], [0.06, 0.48, 0.06], [Math.PI / 2, 0, 0], false);
      f.part(group, 'cone', f.accent('#e8bb7c', 1.1), [0, 0, -0.32], [0.068, 0.17, 0.068], [-Math.PI / 2, 0, 0], false);
      f.part(group, 'box', dark, [0, 0, 0.18], [0.2, 0.02, 0.13], [0, 0, 0], false);
      f.part(group, 'box', dark, [0, 0, 0.18], [0.02, 0.2, 0.13], [0, 0, 0], false);
      f.part(group, 'cylinder', dark, [0, 0, 0.22], [0.042, 0.08, 0.042], [Math.PI / 2, 0, 0], false);
      addGlow('#ffb45e', 2.0, 0.7, [0, 0, 0.44]);
    } else if (p.kind === 'moab') {
      // M.O.A.B. gravity bomb: oversized olive casing with steel band, heavy cross fins and a hot tail glow.
      const dark = f.mat('dark');
      const olive = f.mat('olive');
      const steel = f.mat('steel');
      f.part(group, 'cylinder', olive, [0, 0, 0.08], [0.24, 1.3, 0.24], [Math.PI / 2, 0, 0], false);
      f.part(group, 'cone', f.accent('#ffd696', 1.35), [0, 0, -0.78], [0.25, 0.42, 0.25], [-Math.PI / 2, 0, 0], false);
      f.part(group, 'cylinder', steel, [0, 0, -0.4], [0.265, 0.16, 0.265], [Math.PI / 2, 0, 0], false);
      f.part(group, 'cylinder', f.accent('#d4a763', 1.0), [0, 0, 0.38], [0.255, 0.09, 0.255], [Math.PI / 2, 0, 0], false);
      f.part(group, 'box', dark, [0, 0, 0.56], [0.95, 0.07, 0.46], [0, 0, 0], false);
      f.part(group, 'box', dark, [0, 0, 0.56], [0.07, 0.95, 0.46], [0, 0, 0], false);
      addGlow('#ffb45e', 2.6, 2.6, [0, 0, 0.9]);
    } else if (p.kind === 'rocket') {
      const dark = f.mat('dark');
      const olive = f.mat('olive');
      f.part(group, 'cylinder', olive, [0, 0, 0], [0.07, 0.5, 0.07], [Math.PI / 2, 0, 0], false);
      f.part(group, 'cone', f.accent('#d99a6c', 1.2), [0, 0, -0.34], [0.09, 0.22, 0.09], [-Math.PI / 2, 0, 0], false);
      f.part(group, 'box', dark, [0, 0, 0.22], [0.28, 0.03, 0.16], [0, 0, 0], false);
      f.part(group, 'box', dark, [0, 0, 0.22], [0.03, 0.28, 0.16], [0, 0, 0], false);
      addGlow('#ffc489', 1.7, 0.66, [0, 0, 0.46]);
    } else if (p.kind === 'shell') {
      // 120mm AP-HE tank shell: heavy tungsten penetrator with glowing tracer base.
      const steel = f.mat('steel');
      f.part(group, 'cylinder', steel, [0, 0, 0.05], [0.068, 0.56, 0.068], [Math.PI / 2, 0, 0], false);
      f.part(group, 'cone', f.accent('#ffdca0', 1.6), [0, 0, -0.34], [0.072, 0.24, 0.072], [-Math.PI / 2, 0, 0], false);
      addGlow('#ffc878', 2.4, 0.82, [0, 0, 0.36]);
    } else if (p.kind === 'grenade40') {
      // 40mm rotary launcher shell: olive body with brass rotating band & nose cap.
      f.part(group, 'cylinder', f.mat('olive'), [0, 0, 0.02], [0.055, 0.19, 0.055], [Math.PI / 2, 0, 0], false);
      f.part(group, 'sphere', f.accent('#d4a763', 0.9), [0, 0, -0.09], [0.055, 0.055, 0.07], undefined, false);
      addGlow('#e8be7d', 1.1, 0.34, [0, 0, 0.14]);
    } else if (p.kind === 'plasma') {
      f.part(group, 'sphere', f.accent('#54e6ff', 2.6), [0, 0, 0], [0.12, 0.12, 0.12], undefined, false);
      addGlow('#47e4ff', 2.7, 0.95, [0, 0, 0]);
    } else {
      f.part(group, 'sphere', f.mat('olive'), [0, 0, 0], [0.12, 0.14, 0.12], undefined, false);
      f.part(group, 'octa', f.accent('#c9a46a', 1.0), [0, 0.02, 0], [0.055, 0.055, 0.055], undefined, false);
      addGlow('#d6a25e', 0.7, 0.3, [0, 0, 0]);
    }

    group.position.set(p.x, p.y, p.z);
    this.root.add(group);
    return {
      group,
      kind: p.kind,
      isBolt: p.kind === 'bolt',
      serverX: p.x,
      serverY: p.y,
      serverZ: p.z,
      vx: p.vx,
      vy: p.vy,
      vz: p.vz,
      recvPerf: performance.now(),
      sprite,
      spriteMat,
      fireTimer: 0,
      smokeTimer: 0,
      lightTimer: 0,
      smooth: new THREE.Vector3(p.x, p.y, p.z),
      spin: Math.random() * 6,
    };
  }

  private removeProjectile(id: string): void {
    const v = this.projectiles.get(id);
    if (!v) return;
    v.group.removeFromParent();
    v.spriteMat?.dispose();
    this.projectiles.delete(id);
  }

  // -------------------------------------------------------------------------
  // Snapshot sync
  // -------------------------------------------------------------------------

  syncSnapshot(snapshot: GameSnapshot, serverOffset: number): void {
    this.setServerOffset(serverOffset);
    const perf = performance.now();

    // Bubbles. Reuse a scratch Set and iterate the map directly instead of copying keys.
    this.bubbleSeen.clear();
    for (const b of snapshot.bubbles) {
      this.bubbleSeen.add(b.id);
      const view = this.bubbles.get(b.id);
      if (!view) {
        this.addBubble(b.id, b.ownerId, b.team, b.x, b.y, b.z, b.radius, b.expiresAt);
      } else {
        view.expiresAt = b.expiresAt;
        view.lastSeen = perf;
        view.target.set(b.x, b.y, b.z);
        view.radius = b.radius;
      }
    }
    for (const [id, b] of this.bubbles) {
      if (!this.bubbleSeen.has(id) && perf - b.lastSeen > 280) this.removeBubble(id);
    }

    // Projectiles.
    this.projSeen.clear();
    for (const p of snapshot.projectiles) {
      this.projSeen.add(p.id);
      let v = this.projectiles.get(p.id);
      if (!v) {
        v = this.createProjectileView(p);
        this.projectiles.set(p.id, v);
      } else {
        v.serverX = p.x;
        v.serverY = p.y;
        v.serverZ = p.z;
        v.vx = p.vx;
        v.vy = p.vy;
        v.vz = p.vz;
        v.recvPerf = perf;
      }
    }
    for (const [id] of this.projectiles) {
      if (!this.projSeen.has(id)) this.removeProjectile(id);
    }
  }

  // -------------------------------------------------------------------------
  // Per-frame update
  // -------------------------------------------------------------------------

  update(dt: number): void {
    this.time += dt;
    const step = Math.min(0.05, Math.max(0.001, dt));
    this.smokePool.update(step);
    this.firePool.update(step);
    this.sparkPool.update(step);
    this.lightPool.update();
    // Animated afterburner heat-shimmer cones fade in while boosting and out after.
    for (const c of this.boostCones.values()) {
      const k = 1 - Math.exp(-(c.target > c.level ? 16 : 9) * step);
      c.level += (c.target - c.level) * k;
      const on = c.level > 0.01;
      c.mesh.visible = on;
      if (!on) continue;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 28 + c.phase);
      const u = c.mat.uniforms as Record<string, THREE.IUniform>;
      if (u.uTime) u.uTime.value = this.time + c.phase;
      if (u.uIntensity) u.uIntensity.value = c.level;
      const w = c.baseW * (0.9 + 0.1 * pulse + 0.08 * c.level);
      c.mesh.scale.set(w, w, c.baseL * (0.78 + 0.28 * c.level + 0.06 * pulse));
      c.mesh.rotation.z = Math.sin(this.time * 21 + c.phase) * 0.045;
    }
    const nowPerf = performance.now();
    const nowMs = this.serverNow();

    // Tracers.
    for (const tr of this.tracers) {
      if (!tr.active) continue;
      if (tr.delay > 0) {
        tr.delay -= step;
        if (tr.delay > 0) continue;
        tr.core.visible = true;
        tr.glow.visible = true;
      }
      tr.life -= step;
      if (tr.life <= 0) {
        tr.active = false;
        tr.core.visible = false;
        tr.glow.visible = false;
        tr.coreMat.opacity = 0;
        tr.glowMat.opacity = 0;
        continue;
      }
      const f = clamp01(tr.life / tr.maxLife);
      const env = Math.min(1, f * 1.9);
      tr.coreMat.opacity = env;
      tr.glowMat.opacity = 0.32 * env;
      // Beam narrows a touch as it fades.
      const w = tr.width * (0.75 + 0.25 * env);
      tr.core.scale.set(w, tr.len, w);
      tr.glow.scale.set(w * 4.6, tr.len, w * 4.6);
    }

    // Ground shockwave rings.
    for (const r of this.rings) {
      if (!r.active) continue;
      r.age += step;
      const t = r.age / r.dur;
      if (t >= 1) {
        r.active = false;
        r.mesh.visible = false;
        r.mat.opacity = 0;
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      const s = r.radius * (0.32 + 0.95 * ease) * LINK_BEAM;
      r.mesh.scale.set(s, s, 1);
      r.mat.opacity = 0.86 * (1 - t) * (1 - t);
    }

    // Explosions.
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const e = this.explosions[i];
      e.age += step;
      const t = e.age / e.dur;
      if (t >= 1) {
        this.explosions.splice(i, 1);
        this.disposeExplosion(e);
        continue;
      }
      const ease = 1 - Math.pow(1 - t, 3);
      e.core.scale.setScalar(e.radius * (1.5 + 2.6 * ease) * e.nearScale);
      e.coreMat.opacity = Math.pow(1 - t, 1.5);
      e.halo.scale.setScalar(e.radius * (2.0 + 2.9 * ease) * e.nearScale);
      e.haloMat.opacity = 0.75 * Math.pow(1 - t, 2.0);
      const rs = e.radius * (1.4 + 1.5 * ease) * LINK_BEAM;
      e.ring.scale.set(rs, rs, 1);
      e.ringMat.opacity = 0.86 * (1 - t) * (1 - t);
    }

    // M.O.A.B. mushroom clouds (separate from the normal explosion cap).
    this.updateMoabClouds(step);

    // Bubbles.
    for (const [id, b] of this.bubbles) {
      if (nowPerf - b.lastSeen > 600 || nowMs > b.expiresAt + 150) {
        this.removeBubble(id);
        continue;
      }
      b.group.position.lerp(b.target, 1 - Math.exp(-18 * step));
      const age = (nowPerf - b.born) / 1000;
      const remain = (b.expiresAt - nowMs) / 1000;
      const grow = Math.min(1, age / 0.28);
      const growEase = 1 + 1.70158 * Math.pow(grow - 1, 3) + 0.70158 * Math.pow(grow - 1, 2);
      const shrink = remain < 0.8 ? Math.max(0.2, remain / 0.8) : 1;
      b.group.scale.setScalar(Math.max(0.02, growEase * shrink));
      // Fade the dome and wire grid when the camera is inside the shield so it reads
      // as a faint shimmer instead of filling the whole screen.
      const cam = this.sceneCamera();
      let inside = false;
      if (cam) {
        inside = cam.position.distanceTo(b.group.position) < b.radius * Math.max(0.02, growEase * shrink) * 1.06;
      }
      const targetFade = inside ? 0.16 : 1;
      b.fade += (targetFade - b.fade) * (1 - Math.exp(-9 * step));
      b.mat.uniforms.uTime.value = this.time;
      const baseOp = remain < 0.8 ? Math.max(0.15, shrink) : 1;
      b.mat.uniforms.uOpacity.value = baseOp * b.fade;
      b.wireMat.opacity = (0.09 + 0.04 * Math.sin(this.time * 3.0)) * b.fade;
      b.wire.rotation.y += step * 0.12;
    }

    // Projectiles (dead reckoning from last snapshot + trails).
    for (const v of this.projectiles.values()) {
      const t = Math.min(0.28, (nowPerf - v.recvPerf) / 1000);
      let ty = v.serverY + v.vy * t;
      // Rockets, seeking missiles and sniper bolts fly flat; shells and grenades arc under gravity.
      if (v.kind === 'shell') ty -= 0.5 * 4.5 * t * t;
      else if (v.kind === 'grenade40') ty -= 0.5 * 14 * t * t;
      else if (v.kind === 'moab') ty -= 0.5 * 12 * t * t;
      else if (v.kind !== 'rocket' && v.kind !== 'missile' && !v.isBolt) ty -= 0.5 * 23 * t * t;
      _v1.set(v.serverX + v.vx * t, ty, v.serverZ + v.vz * t);
      v.smooth.lerp(_v1, 1 - Math.exp(-28 * step));
      v.group.position.copy(v.smooth);

      if (v.isBolt) {
        // Orient the slug along its velocity, stretch the glow and pulse dynamic light.
        _v2.set(v.vx, v.vy, v.vz);
        const speedSq = _v2.lengthSq();
        if (speedSq > 1) {
          _v2.multiplyScalar(1 / Math.sqrt(speedSq));
          _q.setFromUnitVectors(_fwd, _v2);
          v.group.quaternion.slerp(_q, 0.62);
          v.group.scale.set(1, 1, Math.min(2.4, 0.75 + Math.sqrt(speedSq) / 420));
        }
        if (v.sprite) {
          const pulse = 1 + 0.14 * Math.sin(this.time * 34 + v.spin);
          v.sprite.scale.set(0.72 * pulse, 0.72 * pulse, 1);
        }
        v.lightTimer -= step;
        if (v.lightTimer <= 0 && this.projectiles.size <= 24) {
          v.lightTimer = 0.055;
          this.lightPool.flash(v.smooth.x, v.smooth.y, v.smooth.z, '#9fefff', 10, 8, 0.09);
        }
      } else if (v.kind === 'missile') {
        _v2.set(v.vx, v.vy, v.vz);
        if (_v2.lengthSq() > 0.01) {
          _v2.normalize();
          _q.setFromUnitVectors(_fwd, _v2);
          v.group.quaternion.slerp(_q, 0.55);
        }
        v.fireTimer -= step;
        if (v.fireTimer <= 0) {
          v.fireTimer = 0.024;
          const jx = (Math.random() - 0.5) * 0.09;
          const jy = (Math.random() - 0.5) * 0.09;
          const jz = (Math.random() - 0.5) * 0.09;
          this.firePool.spawn({
            x: v.smooth.x - v.vx * 0.02 + jx,
            y: v.smooth.y - v.vy * 0.02 + jy,
            z: v.smooth.z - v.vz * 0.02 + jz,
            vx: -v.vx * 0.07 + (Math.random() - 0.5) * 0.55,
            vy: 0.22 + Math.random() * 0.4,
            vz: -v.vz * 0.07 + (Math.random() - 0.5) * 0.55,
            life: 0.17 + Math.random() * 0.09,
            size: 0.12,
            sizeEnd: 0.24,
            color: Math.random() > 0.5 ? '#ffd08a' : '#ff9f43',
            brightness: 2.5 + Math.random() * 0.6,
            alpha: 0.9,
            gravity: -0.6,
            drag: 2.8,
            fadePow: 1.3,
          });
        }
        v.smokeTimer -= step;
        if (v.smokeTimer <= 0 && this.projectiles.size < 24) {
          v.smokeTimer = 0.11;
          this.smokePool.spawn({
            x: v.smooth.x - v.vx * 0.032 + (Math.random() - 0.5) * 0.08,
            y: v.smooth.y + (Math.random() - 0.5) * 0.08,
            z: v.smooth.z - v.vz * 0.032 + (Math.random() - 0.5) * 0.08,
            vx: -v.vx * 0.04 + (Math.random() - 0.5) * 0.35,
            vy: 0.28 + Math.random() * 0.3,
            vz: -v.vz * 0.04 + (Math.random() - 0.5) * 0.35,
            life: 0.55 + Math.random() * 0.25,
            size: 0.14,
            sizeEnd: 0.52,
            color: Math.random() > 0.5 ? '#5c554c' : '#7a7164',
            brightness: 0.9,
            alpha: 0.32,
            gravity: -0.4,
            drag: 1.6,
            rotVel: (Math.random() - 0.5) * 1.0,
            fadeIn: 0.12,
            fadePow: 1.6,
          });
        }
        v.lightTimer -= step;
        if (v.lightTimer <= 0) {
          v.lightTimer = 0.055;
          this.lightPool.flash(v.smooth.x, v.smooth.y, v.smooth.z, '#ffb35c', 13, 9, 0.09);
        }
      } else if (v.kind === 'moab') {
        _v2.set(v.vx, v.vy, v.vz);
        if (_v2.lengthSq() > 0.01) {
          _v2.normalize();
          _q.setFromUnitVectors(_fwd, _v2);
          v.group.quaternion.slerp(_q, 0.4);
        }
        v.fireTimer -= step;
        if (v.fireTimer <= 0) {
          v.fireTimer = 0.028;
          this.firePool.spawn({
            x: v.smooth.x - v.vx * 0.012 + (Math.random() - 0.5) * 0.2,
            y: v.smooth.y - v.vy * 0.012 + (Math.random() - 0.5) * 0.2,
            z: v.smooth.z - v.vz * 0.012 + (Math.random() - 0.5) * 0.2,
            vx: -v.vx * 0.05 + (Math.random() - 0.5) * 1.2,
            vy: 0.6 + Math.random() * 1.6,
            vz: -v.vz * 0.05 + (Math.random() - 0.5) * 1.2,
            life: 0.26 + Math.random() * 0.14,
            size: 0.32,
            sizeEnd: 0.75,
            color: Math.random() > 0.5 ? '#ffd08a' : '#ff9f43',
            brightness: 2.4 + Math.random() * 0.7,
            alpha: 0.9,
            gravity: -0.9,
            drag: 2.2,
            fadePow: 1.3,
          });
        }
        v.smokeTimer -= step;
        if (v.smokeTimer <= 0) {
          v.smokeTimer = 0.065;
          this.smokePool.spawn({
            x: v.smooth.x - v.vx * 0.02 + (Math.random() - 0.5) * 0.18,
            y: v.smooth.y - v.vy * 0.02 + (Math.random() - 0.5) * 0.18,
            z: v.smooth.z - v.vz * 0.02 + (Math.random() - 0.5) * 0.18,
            vx: -v.vx * 0.03 + (Math.random() - 0.5) * 0.8,
            vy: 0.4 + Math.random() * 0.8,
            vz: -v.vz * 0.03 + (Math.random() - 0.5) * 0.8,
            life: 0.9 + Math.random() * 0.5,
            size: 0.34,
            sizeEnd: 1.3,
            color: Math.random() > 0.5 ? '#4a423b' : '#655a50',
            brightness: 1.0,
            alpha: 0.45,
            gravity: -0.5,
            drag: 1.3,
            rotVel: (Math.random() - 0.5) * 0.9,
            fadeIn: 0.1,
            fadePow: 1.5,
          });
        }
        v.lightTimer -= step;
        if (v.lightTimer <= 0) {
          v.lightTimer = 0.055;
          this.lightPool.flash(v.smooth.x, v.smooth.y, v.smooth.z, '#ffb35c', 20, 16, 0.1);
        }
      } else if (v.kind === 'rocket' || v.kind === 'shell') {
        _v2.set(v.vx, v.vy, v.vz);
        if (_v2.lengthSq() > 0.01) {
          _v2.normalize();
          _q.setFromUnitVectors(_fwd, _v2);
          v.group.quaternion.slerp(_q, 0.45);
        }
        v.fireTimer -= step;
        if (v.fireTimer <= 0) {
          v.fireTimer = v.kind === 'shell' ? 0.022 : 0.028;
          const jx = (Math.random() - 0.5) * 0.12;
          const jy = (Math.random() - 0.5) * 0.12;
          const jz = (Math.random() - 0.5) * 0.12;
          this.firePool.spawn({
            x: v.smooth.x - v.vx * 0.022 + jx,
            y: v.smooth.y - v.vy * 0.022 + jy,
            z: v.smooth.z - v.vz * 0.022 + jz,
            vx: -v.vx * 0.08 + (Math.random() - 0.5) * 0.8,
            vy: 0.3 + Math.random() * 0.6,
            vz: -v.vz * 0.08 + (Math.random() - 0.5) * 0.8,
            life: 0.22 + Math.random() * 0.12,
            size: v.kind === 'shell' ? 0.19 : 0.16,
            sizeEnd: 0.34,
            color: Math.random() > 0.5 ? '#ffd38a' : '#ff8a3d',
            brightness: 2.2 + Math.random() * 0.7,
            alpha: 0.9,
            gravity: -1.1,
            drag: 2.4,
            fadePow: 1.3,
          });
        }
        v.smokeTimer -= step;
        if (v.smokeTimer <= 0 && this.projectiles.size < 24) {
          v.smokeTimer = 0.08;
          this.smokePool.spawn({
            x: v.smooth.x - v.vx * 0.035 + (Math.random() - 0.5) * 0.1,
            y: v.smooth.y + (Math.random() - 0.5) * 0.1,
            z: v.smooth.z - v.vz * 0.035 + (Math.random() - 0.5) * 0.1,
            vx: -v.vx * 0.05 + (Math.random() - 0.5) * 0.5,
            vy: 0.35 + Math.random() * 0.45,
            vz: -v.vz * 0.05 + (Math.random() - 0.5) * 0.5,
            life: 0.7 + Math.random() * 0.35,
            size: 0.18,
            sizeEnd: 0.72,
            color: Math.random() > 0.5 ? '#3a342f' : '#55504a',
            brightness: 1.0,
            alpha: 0.42,
            gravity: -0.45,
            drag: 1.3,
            rotVel: (Math.random() - 0.5) * 1.2,
            fadeIn: 0.12,
            fadePow: 1.6,
          });
        }
        v.lightTimer -= step;
        if (v.lightTimer <= 0) {
          v.lightTimer = 0.06;
          this.lightPool.flash(v.smooth.x, v.smooth.y, v.smooth.z, '#ff9f55', 16, 9, 0.1);
        }
      } else if (v.kind === 'grenade40') {
        _v2.set(v.vx, v.vy, v.vz);
        if (_v2.lengthSq() > 0.01) {
          _v2.normalize();
          _q.setFromUnitVectors(_fwd, _v2);
          v.group.quaternion.slerp(_q, 0.45);
        }
        v.smokeTimer -= step;
        if (v.smokeTimer <= 0 && this.projectiles.size < 24) {
          v.smokeTimer = 0.055;
          this.smokePool.spawn({
            x: v.smooth.x,
            y: v.smooth.y,
            z: v.smooth.z,
            vx: (Math.random() - 0.5) * 0.35,
            vy: 0.25 + Math.random() * 0.25,
            vz: (Math.random() - 0.5) * 0.35,
            life: 0.48 + Math.random() * 0.22,
            size: 0.11,
            sizeEnd: 0.36,
            color: '#9b948a',
            brightness: 0.9,
            alpha: 0.28,
            gravity: -0.3,
            drag: 1.8,
            rotVel: (Math.random() - 0.5) * 1.1,
            fadeIn: 0.1,
            fadePow: 1.6,
          });
        }
      } else if (v.kind === 'plasma') {
        v.spin += step * 5;
        v.group.rotation.y = v.spin;
        if (v.sprite) {
          const pulse = 1 + 0.16 * Math.sin(this.time * 22 + v.spin);
          v.sprite.scale.setScalar(0.95 * pulse);
        }
        // Crackling electrical arcs orbit the plasma grenade.
        v.smokeTimer -= step;
        if (v.smokeTimer <= 0) {
          v.smokeTimer = 0.065;
          const arcs = this.ultra ? 3 : 2;
          for (let k = 0; k < arcs; k++) {
            const a = Math.random() * Math.PI * 2;
            const b = Math.random() * Math.PI - Math.PI * 0.5;
            const rad = 0.06 + Math.random() * 0.09;
            this.sparkPool.spawn({
              x: v.smooth.x + Math.cos(a) * rad,
              y: v.smooth.y + Math.sin(b) * rad,
              z: v.smooth.z + Math.sin(a) * rad,
              vx: Math.cos(a + 1.3) * 2.4,
              vy: Math.sin(b + 0.8) * 1.9,
              vz: Math.sin(a + 1.3) * 2.4,
              life: 0.09 + Math.random() * 0.08,
              size: 0.05 + Math.random() * 0.03,
              sizeEnd: 0.012,
              color: Math.random() > 0.45 ? '#7ff0ff' : '#dcfbff',
              brightness: 3.3,
              gravity: 2.0,
              drag: 2.9,
              fadePow: 1.15,
            });
          }
        }
        v.fireTimer -= step;
        if (v.fireTimer <= 0) {
          v.fireTimer = 0.04;
          this.firePool.spawn({
            x: v.smooth.x + (Math.random() - 0.5) * 0.12,
            y: v.smooth.y + (Math.random() - 0.5) * 0.12,
            z: v.smooth.z + (Math.random() - 0.5) * 0.12,
            vx: -v.vx * 0.04 + (Math.random() - 0.5) * 0.5,
            vy: 0.1 + (Math.random() - 0.5) * 0.5,
            vz: -v.vz * 0.04 + (Math.random() - 0.5) * 0.5,
            life: 0.2 + Math.random() * 0.12,
            size: 0.14,
            sizeEnd: 0.3,
            color: Math.random() > 0.4 ? '#5fe8ff' : '#b8f6ff',
            brightness: 2.1 + Math.random() * 0.6,
            alpha: 0.85,
            gravity: 0,
            drag: 2.2,
            fadePow: 1.4,
          });
        }
        v.lightTimer -= step;
        if (v.lightTimer <= 0) {
          v.lightTimer = 0.07;
          this.lightPool.flash(v.smooth.x, v.smooth.y, v.smooth.z, '#5fe8ff', 12, 8, 0.1);
        }
      } else {
        v.spin += step * 6;
        v.group.rotation.set(v.spin, v.spin * 0.7, v.spin * 0.3);
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 16 + v.spin);
        if (v.sprite && v.spriteMat) {
          v.spriteMat.opacity = 0.55 + 0.4 * pulse;
          v.sprite.scale.setScalar(0.34 + 0.16 * pulse);
        }
        v.lightTimer -= step;
        if (v.lightTimer <= 0) {
          v.lightTimer = 0.16;
          this.lightPool.flash(v.smooth.x, v.smooth.y, v.smooth.z, '#ffb703', 5.5, 7, 0.1);
        }
      }
    }
  }

  /** Clears transient world effects between rematches. */
  clear(): void {
    for (const id of [...this.bubbles.keys()]) this.removeBubble(id);
    for (const id of [...this.projectiles.keys()]) this.removeProjectile(id);
    for (const e of this.explosions) this.disposeExplosion(e);
    this.explosions = [];
    for (const c of this.moabClouds) this.disposeMoabCloud(c);
    this.moabClouds = [];
    for (const tr of this.tracers) {
      tr.active = false;
      tr.core.visible = false;
      tr.glow.visible = false;
      tr.coreMat.opacity = 0;
      tr.glowMat.opacity = 0;
    }
    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
      r.mat.opacity = 0;
    }
    this.smokePool.clear();
    this.firePool.clear();
    this.sparkPool.clear();
    this.lightPool.reset();
    for (const c of this.boostCones.values()) {
      c.target = 0;
      c.level = 0;
      c.mesh.visible = false;
    }
  }

  dispose(): void {
    this.clear();
    for (const tr of this.tracers) {
      tr.coreMat.dispose();
      tr.glowMat.dispose();
      tr.core.removeFromParent();
      tr.glow.removeFromParent();
    }
    this.tracers = [];
    this.tracerGeo.dispose();
    for (const r of this.rings) {
      r.mat.dispose();
      r.mesh.removeFromParent();
    }
    this.rings = [];
    this.ringGeo.dispose();
    this.smokePool.dispose();
    this.firePool.dispose();
    this.sparkPool.dispose();
    this.lightPool.dispose();
    for (const c of this.boostCones.values()) {
      c.mesh.removeFromParent();
      c.mat.dispose();
    }
    this.boostCones.clear();
    this.boostConeGeo?.dispose();
    this.boostConeGeo = null;
    this.tex.dispose();
    this.root.removeFromParent();
    this.root.clear();
  }
}

function delayedBurst(n: number): boolean {
  return n > 1;
}
