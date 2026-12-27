import * as THREE from 'three';
import type { Quality } from '../../shared/types';

// ---------------------------------------------------------------------------
// Deterministic random + value noise helpers
// ---------------------------------------------------------------------------

export function strSeed(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x: number, y: number, seed = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise2(x: number, y: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm2(x: number, y: number, seed = 0, octaves = 4): number {
  let amp = 0.5;
  let sum = 0;
  let norm = 0;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(px, py, seed + i * 17);
    norm += amp;
    const nx = px * 1.62 - py * 1.18 + 11.3;
    const ny = px * 1.18 + py * 1.62 + 5.7;
    px = nx;
    py = ny;
    amp *= 0.5;
  }
  return sum / norm;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0 || 1)));
  return t * t * (3 - 2 * t);
}

export function angularDistance(a: number, b: number): number {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

// ---------------------------------------------------------------------------
// Geometry builders
// ---------------------------------------------------------------------------

/**
 * Box whose UVs are scaled by real-world size so a tiling texture keeps the
 * same density on every face without cloning the texture.
 */
export function boxWithWorldUV(w: number, h: number, d: number, tile = 2.6): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const t = tile > 0.1 ? tile : 2.6;
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let face = 0; face < 6; face++) {
    const [fu, fv] = dims[face];
    const ru = Math.max(1, Math.round(fu / t));
    const rv = Math.max(1, Math.round(fv / t));
    for (let i = 0; i < 4; i++) {
      const idx = face * 4 + i;
      uv.setXY(idx, uv.getX(idx) * ru, uv.getY(idx) * rv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

function scaleUvForCylinder(geo: THREE.BufferGeometry, radius: number, height: number, tile: number): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) return;
  const uScale = Math.max(1, Math.round((Math.PI * 2 * radius) / tile));
  const vScale = Math.max(1, Math.round(height / tile));
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
  }
  uv.needsUpdate = true;
}

/** Stratified canyon mesa / butte with welded noise displacement. */
export function makeMesaGeometry(
  seed: number,
  radius: number,
  height: number,
  sides: number,
  layers: number,
  rough = 0.24,
): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(radius * 0.74, radius, height, Math.max(5, sides), Math.max(2, layers), false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cache = new Map<string, [number, number, number]>();
  const s = seed % 97;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    let d = cache.get(key);
    if (!d) {
      const yn = (y + height / 2) / Math.max(0.001, height);
      const ang = Math.atan2(z, x);
      const a = ang / (Math.PI * 2) + 0.5;
      const ridge = valueNoise2(a * 5.5 + s, yn * 2.1 + s * 0.31, seed);
      const ridge2 = valueNoise2(a * 12.5 + s * 1.7, yn * 3.4 + s * 0.9, seed + 3);
      const strata = valueNoise2(a * 15 + s * 2.1, yn * 11 + s * 0.7, seed + 5);
      const terraced = strata * 0.45 + (Math.round(strata * 5) / 5) * 0.55;
      const fine = valueNoise2(a * 34 + s, yn * 26 + s * 0.3, seed + 11);
      const radial = 1 + rough * ((ridge - 0.5) * 2.1 + (ridge2 - 0.5) * 0.95 + (terraced - 0.5) * 0.6 + (fine - 0.5) * 0.2);
      const topTaper = 1 - Math.max(0, yn - 0.88) * 0.34;
      const bulge = 1 + Math.sin(Math.min(1, Math.max(0, yn)) * Math.PI) * 0.05;
      const k = Math.max(0.45, radial) * topTaper * bulge;
      d = [x * k, y + (strata - 0.5) * height * 0.03, z * k];
      cache.set(key, d);
    }
    pos.setXYZ(i, d[0], d[1], d[2]);
  }
  geo.computeVertexNormals();
  scaleUvForCylinder(geo, radius, height, 9);
  return geo;
}

/** Sharp jagged peak (frost mountains, distant spires). */
export function makePeakGeometry(seed: number, radius: number, height: number, sides: number, layers: number): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(radius * 0.05, radius, height, Math.max(5, sides), Math.max(2, layers), false);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cache = new Map<string, [number, number, number]>();
  const s = seed % 89;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    let d = cache.get(key);
    if (!d) {
      const yn = (y + height / 2) / Math.max(0.001, height);
      const ang = Math.atan2(z, x);
      const a = ang / (Math.PI * 2) + 0.5;
      const ridge = valueNoise2(a * 6 + s, yn * 2.6 + s * 0.2, seed);
      const strata = valueNoise2(a * 12 + s, yn * 9, seed + 3);
      const radial = 1 + (ridge - 0.5) * 0.55 + (strata - 0.5) * 0.22;
      const skewX = (valueNoise2(yn * 2.5 + s, 1.7, seed + 9) - 0.5) * radius * 0.4 * yn;
      const skewZ = (valueNoise2(yn * 2.5 + s, 7.3, seed + 13) - 0.5) * radius * 0.4 * yn;
      d = [x * radial + skewX, y, z * radial + skewZ];
      cache.set(key, d);
    }
    pos.setXYZ(i, d[0], d[1], d[2]);
  }
  geo.computeVertexNormals();
  scaleUvForCylinder(geo, radius, height, 8);
  return geo;
}

/** Bumpy boulder geometry used for rock colliders, chips and scattered stones. */
export function makeRockGeometry(seed: number, detail: number): THREE.IcosahedronGeometry {
  const geo = new THREE.IcosahedronGeometry(1, Math.max(0, detail));
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const cache = new Map<string, [number, number, number]>();
  const rng = mulberry(seed >>> 0);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let d = cache.get(key);
    if (!d) {
      const n1 = valueNoise2(x * 2.1 + (seed % 53) * 0.1, z * 2.1 + y * 1.6, seed);
      const n2 = valueNoise2(y * 3.3 + 5.1, x * 3.3 - z * 2.0, seed + 3);
      const s = 0.84 + n1 * 0.28 + n2 * 0.1;
      d = [x * s * (0.94 + rng() * 0.1), y * s * (0.86 + rng() * 0.16), z * s * (0.94 + rng() * 0.1)];
      cache.set(key, d);
    }
    pos.setXYZ(i, d[0], d[1], d[2]);
  }
  geo.computeVertexNormals();
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (uv) {
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.2, uv.getY(i) * 2.2);
    uv.needsUpdate = true;
  }
  return geo;
}

/** Flat ribbon along a quadratic curve (for cables and beams). */
export function makeCableGeometry(
  a: THREE.Vector3,
  b: THREE.Vector3,
  sag: number,
  radius: number,
  segments: number,
): THREE.TubeGeometry {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y -= sag;
  const curve = new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
  return new THREE.TubeGeometry(curve, segments, radius, 5, false);
}

export function cablePoint(
  a: THREE.Vector3,
  b: THREE.Vector3,
  sag: number,
  t: number,
  target = new THREE.Vector3(),
): THREE.Vector3 {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y -= sag;
  const q = new THREE.QuadraticBezierCurve3(a, mid, b);
  return q.getPoint(t, target);
}

// ---------------------------------------------------------------------------
// Soft procedural textures (glow, AO, mist, embers)
// ---------------------------------------------------------------------------

/** Soft radial falloff sprite, white with an alpha gradient. */
export function makeSoftCircleTexture(size = 128, power = 2.2): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const half = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.min(1, Math.hypot(dx, dy));
      const a = Math.pow(1 - r, power);
      const i = (y * size + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Blobby soft mist / smoke puff, white with a noisy alpha gradient. */
export function makeSmokeTexture(size = 128, seed = 7): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const half = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const fall = Math.max(0, 1 - r);
      const n = fbm2(dx * 2.6 + seed, dy * 2.6 - seed, seed, 4);
      const n2 = fbm2(dx * 5.2 + 3.3, dy * 5.2 + 1.1, seed + 9, 3);
      const raw = (n * 0.78 + n2 * 0.34) - 0.4;
      const a = Math.min(1, Math.max(0, raw * 1.9 * Math.pow(fall, 1.25)));
      const i = (y * size + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Procedural sky dome with sun, clouds, stars, aurora and lightning flashes
// ---------------------------------------------------------------------------

export interface SkyConfig {
  top: string;
  horizon: string;
  accent: string;
  sunColor: string;
  cloudColor: string;
  cloudLit: string;
  sunDir: [number, number, number];
  cloudAmount: number;
  storminess: number;
  starAmount: number;
  auroraAmount: number;
  quality: Quality;
  radius?: number;
}

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 topColor;
  uniform vec3 horizonColor;
  uniform vec3 accent;
  uniform vec3 sunColor;
  uniform vec3 cloudColor;
  uniform vec3 cloudLit;
  uniform vec3 sunDir;
  uniform float cloudAmount;
  uniform float storminess;
  uniform float starAmount;
  uniform float auroraAmount;
  uniform float time;
  uniform float flash;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < OCTAVES; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(11.7, 5.3);
      a *= 0.5;
    }
    return s;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    // Physically-inspired Rayleigh zenith gradient + atmospheric horizon scattering.
    float zenithT = pow(clamp(h, 0.0, 1.0), 0.58);
    vec3 col = mix(horizonColor, topColor, zenithT);
    // Warm/cool atmospheric thickness right at the horizon rim.
    float horizonMist = exp(-max(h, 0.0) * 6.5);
    col = mix(col, horizonColor * 1.08, horizonMist * 0.42);
    col = mix(col, horizonColor * 0.36, 1.0 - smoothstep(-0.38, 0.0, h));

    // Mie forward scattering aureole + crisp solar disk.
    float sd = max(dot(d, sunDir), 0.0);
    float band = exp(-abs(h - 0.032) * 9.5);
    float mieBroad = pow(sd, 4.5) * 0.28 + pow(sd, 24.0) * 0.48;
    float mieTight = pow(sd, 160.0) * 0.85;
    col += sunColor * (mieBroad + mieTight);
    col += mix(sunColor, accent, 0.48) * band * (0.1 + 0.48 * pow(sd, 2.0));
    // Sun disc (HDR so bloom catches it cleanly).
    col += sunColor * smoothstep(0.9991, 0.99968, sd) * 3.8;

    float cloudMask = 0.0;
    if (h > -0.035 && cloudAmount > 0.001) {
      vec2 p = d.xz / (max(h, 0.0) + 0.145);
      float t = time * 0.0055;
      // High wispy cirrus layer.
      vec2 cirrusUv = p * 0.72 + vec2(t * 0.6, -t * 0.28) + 3.1;
      float cirrusN = fbm(cirrusUv * vec2(1.9, 0.75) + fbm(cirrusUv * 0.9) * 0.35);
      float cirrusMask = smoothstep(0.56, 0.84, cirrusN) * smoothstep(0.02, 0.22, h) * (1.0 - smoothstep(0.65, 0.98, h) * 0.55);
      vec3 cirrusCol = mix(cloudLit, sunColor, 0.35 + 0.45 * pow(sd, 2.0));
      col = mix(col, cirrusCol, clamp(cirrusMask * cloudAmount * 0.38, 0.0, 0.45));

      // Lower cumulus deck with sunlit silver-lining rims and shadowed undersides.
      vec2 uv = p * 1.12 + vec2(t, t * 0.34);
      #ifdef LOW_Q
        float n = fbm(uv);
      #else
        float n = fbm(uv + fbm(uv * 0.64 + 4.0) * 0.52);
      #endif
      vec2 uv2 = p * 2.85 - vec2(t * 1.45, t * 0.2) + 9.0;
      float n2 = fbm(uv2);
      // Sample slightly toward the sun to approximate directional cloud self-shadowing.
      vec2 sunStep = normalize(sunDir.xz + vec2(0.0001)) * 0.11;
      float nSun = fbm(uv + sunStep);
      float selfLit = clamp((n - nSun) * 2.4 + 0.52, 0.0, 1.0);

      float cover = mix(0.58, 0.41, storminess);
      float density = n * 0.84 + n2 * 0.22;
      float c1 = smoothstep(cover, cover + 0.22, density);
      float fade = smoothstep(-0.028, 0.06, h) * (1.0 - smoothstep(0.7, 1.0, h) * 0.68);
      cloudMask = clamp(c1 * cloudAmount * fade, 0.0, 1.0);
      float rim = smoothstep(cover, cover + 0.14, density) * (1.0 - smoothstep(cover + 0.14, cover + 0.32, density));
      float lit = clamp(selfLit * 0.58 + pow(sd, 1.6) * 0.85 + (1.0 - n) * 0.24 + band * 0.3, 0.0, 1.0);
      vec3 darkBase = cloudColor * mix(0.68, 0.54, storminess);
      vec3 ccol = mix(darkBase, cloudLit, lit);
      // Silver-lining forward scatter around cloud edges facing the sun.
      ccol += sunColor * (pow(sd, 5.0) * 0.48 + rim * pow(sd, 2.2) * 0.65);
      ccol += cloudLit * smoothstep(0.5, 0.78, n2) * band * 0.42;
      ccol += vec3(0.62, 0.76, 1.0) * flash * (0.3 + 0.9 * smoothstep(0.35, 0.75, n));
      // Aerial perspective fades distant horizon clouds softly into horizon color.
      ccol = mix(horizonColor * 1.04, ccol, smoothstep(0.0, 0.18, h));
      col = mix(col, ccol, cloudMask * 0.94);
    }
    col += vec3(0.6, 0.75, 1.0) * flash * 0.07 * (1.0 - cloudMask * 0.5);

    if (starAmount > 0.001) {
      vec2 sc = vec2(atan(d.z, d.x) * 46.0, h * 96.0);
      float star = step(0.998, hash21(floor(sc))) * smoothstep(0.16, 0.62, h) * (1.0 - cloudMask);
      col += vec3(0.82, 0.9, 1.0) * star * (0.55 + 0.35 * sin(time * 1.4 + sc.x * 3.0)) * starAmount;
    }

    if (auroraAmount > 0.001) {
      float az = atan(d.z, d.x);
      float bandA = fbm(vec2(az * 2.6 + time * 0.03, time * 0.05));
      float curtain = smoothstep(0.4, 0.62, bandA + sin(az * 3.0 + time * 0.12) * 0.16);
      float lift = smoothstep(0.06, 0.3, h) * (1.0 - smoothstep(0.36, 0.72, h));
      float rays = 0.6 + 0.4 * sin(az * 46.0 + sin(time * 0.5) * 2.0 + bandA * 9.0);
      vec3 aur = mix(vec3(0.22, 0.98, 0.72), vec3(0.55, 0.42, 1.0), smoothstep(0.22, 0.6, h));
      col += aur * curtain * lift * rays * auroraAmount * (0.75 + 0.25 * sin(time * 0.9 + az * 5.0));
    }

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.ShaderMaterial;
  private rng: () => number;
  private nextStrike: number;
  private pulses = 0;
  private pulseTimer = 0;
  private flash = 0;

  constructor(cfg: SkyConfig) {
    const low = cfg.quality === 'low';
    const octaves = low ? 3 : cfg.quality === 'medium' ? 4 : 5;
    this.rng = mulberry(strSeed(`${cfg.top}:${cfg.horizon}:${cfg.storminess}`));
    this.nextStrike = 4 + this.rng() * 6;

    this.material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        topColor: { value: new THREE.Color(cfg.top) },
        horizonColor: { value: new THREE.Color(cfg.horizon) },
        accent: { value: new THREE.Color(cfg.accent) },
        sunColor: { value: new THREE.Color(cfg.sunColor) },
        cloudColor: { value: new THREE.Color(cfg.cloudColor) },
        cloudLit: { value: new THREE.Color(cfg.cloudLit) },
        sunDir: { value: new THREE.Vector3(cfg.sunDir[0], cfg.sunDir[1], cfg.sunDir[2]).normalize() },
        cloudAmount: { value: cfg.cloudAmount },
        storminess: { value: cfg.storminess },
        starAmount: { value: cfg.starAmount },
        auroraAmount: { value: cfg.auroraAmount },
        time: { value: 0 },
        flash: { value: 0 },
      },
      vertexShader: SKY_VERTEX,
      fragmentShader: `#define OCTAVES ${octaves}\n${low ? '#define LOW_Q\n' : ''}${SKY_FRAGMENT}`,
    });

    const radius = cfg.radius ?? 460;
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, low ? 24 : 40, low ? 14 : 22),
      this.material,
    );
    this.mesh.frustumCulled = false;
    // Draw after opaque world geometry so the depth test rejects covered sky pixels.
    this.mesh.renderOrder = 10;
    this.mesh.name = 'sky';
  }

  /** Advances clouds and lightning. Returns the current 0..1 flash intensity. */
  update(dt: number, time: number): number {
    const u = this.material.uniforms;
    u.time.value = time;
    const storm = u.storminess.value as number;

    this.nextStrike -= dt;
    if (storm > 0.15 && this.nextStrike <= 0) {
      this.nextStrike = 6 + this.rng() * 9;
      this.pulses = this.rng() > 0.45 ? 2 : 1;
      this.pulseTimer = 0;
      this.flash = 0.82 + this.rng() * 0.18;
    }
    if (this.pulses > 0) {
      this.pulseTimer -= dt;
      if (this.pulseTimer <= 0) {
        this.pulses -= 1;
        this.pulseTimer = 0.13 + this.rng() * 0.11;
        this.flash = Math.max(this.flash, 0.62 + this.rng() * 0.38);
      }
    }
    this.flash = Math.max(0, this.flash - dt * (2.4 + this.flash * 1.6));
    const visible = this.flash * Math.min(1, storm * 1.3);
    u.flash.value = visible;
    return visible;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
