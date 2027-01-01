// AAA multi-layer weapon materials and optics for the first-person viewmodel.
// Everything is built once and cached: anodized aluminum receivers, stippled
// polymer grips, heat-blued barrels, tritium iron sights and a fresnel holographic
// optic lens with a parallax reticle. Barrel heat glows after sustained fire.
import * as THREE from 'three';
import type { Quality, WeaponId } from '../../shared/types';
import type { ModelFactory } from './models';

export interface WeaponVisualState {
  activeWeapon: WeaponId;
  ads: number;
  sprinting: boolean;
  firing: boolean;
  alive: boolean;
}

interface SharedTextures {
  anodizedNormal: THREE.CanvasTexture;
  anodizedRough: THREE.CanvasTexture;
  polymerNormal: THREE.CanvasTexture;
  polymerRough: THREE.CanvasTexture;
  reticle: THREE.CanvasTexture;
}

let sharedTextures: SharedTextures | null = null;

function canvasTexture(canvas: HTMLCanvasElement, srgb = false): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeNoiseCanvas(size: number, fn: (u: number, v: number) => number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = Math.max(0, Math.min(1, fn(x / size, y / size)));
      const i = (y * size + x) * 4;
      const c = Math.round(v * 255);
      img.data[i] = c;
      img.data[i + 1] = c;
      img.data[i + 2] = c;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function makeNormalCanvas(size: number, heightFn: (u: number, v: number) => number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const img = ctx.createImageData(size, size);
  const e = 1.5 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const dx = heightFn(u + e, v) - heightFn(u - e, v);
      const dy = heightFn(u, v + e) - heightFn(u, v - e);
      let nx = -dx * 18;
      let ny = dy * 18;
      let nz = 1;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function getSharedTextures(): SharedTextures | null {
  if (typeof document === 'undefined') return null;
  if (sharedTextures) return sharedTextures;
  try {
    // Anodized aluminum: fine directional brushing with faint machining bands.
    const anodizedHeight = (u: number, v: number): number => {
      const brush = Math.sin(v * Math.PI * 2 * 46 + Math.sin(u * 12.0) * 0.7) * 0.5 + 0.5;
      const band = Math.sin(u * Math.PI * 2 * 7 + v * 9.0) * 0.5 + 0.5;
      return 0.5 + brush * 0.12 + band * 0.05;
    };
    const anodizedNormal = canvasTexture(makeNormalCanvas(256, anodizedHeight));
    const anodizedRough = canvasTexture(makeNoiseCanvas(256, (u, v) => {
      const brush = Math.sin(v * Math.PI * 2 * 46) * 0.5 + 0.5;
      return 0.26 + brush * 0.14 + Math.sin(u * 40 + v * 23) * 0.03;
    }));

    // Stippled polymer grip: small raised pellets across a matte base.
    const polymerHeight = (u: number, v: number): number => {
      const gx = u * 34;
      const gy = v * 34;
      const ix = Math.floor(gx);
      const iy = Math.floor(gy);
      const fx = gx - ix - 0.5;
      const fy = gy - iy - 0.5;
      const offset = (ix + iy) % 2 === 0 ? 0.18 : -0.18;
      const d2 = (fx + offset) * (fx + offset) + fy * fy;
      return 0.5 + Math.exp(-d2 * 16) * 0.34;
    };
    const polymerNormal = canvasTexture(makeNormalCanvas(256, polymerHeight));
    const polymerRough = canvasTexture(makeNoiseCanvas(256, (u, v) => {
      const gx = u * 34;
      const gy = v * 34;
      const fx = gx - Math.floor(gx) - 0.5;
      const fy = gy - Math.floor(gy) - 0.5;
      const pellet = Math.exp(-(fx * fx + fy * fy) * 16);
      return 0.86 - pellet * 0.22;
    }));

    // Holographic reticle: crisp centre dot with a segmented outer ring.
    const rc = document.createElement('canvas');
    rc.width = 128;
    rc.height = 128;
    const rctx = rc.getContext('2d');
    if (rctx) {
      rctx.clearRect(0, 0, 128, 128);
      rctx.strokeStyle = 'rgba(255,120,80,0.95)';
      rctx.lineWidth = 4;
      rctx.beginPath();
      rctx.arc(64, 64, 34, 0.22, Math.PI * 0.78);
      rctx.stroke();
      rctx.beginPath();
      rctx.arc(64, 64, 34, Math.PI + 0.22, Math.PI * 1.78);
      rctx.stroke();
      rctx.fillStyle = 'rgba(255,220,200,1)';
      rctx.beginPath();
      rctx.arc(64, 64, 5, 0, Math.PI * 2);
      rctx.fill();
      rctx.fillStyle = 'rgba(255,120,80,0.85)';
      for (const [x, y] of [[64, 20], [64, 108], [20, 64], [108, 64]]) {
        rctx.fillRect(x - 2, y - 2, 4, 4);
      }
    }
    const reticle = canvasTexture(rc, true);
    reticle.wrapS = THREE.ClampToEdgeWrapping;
    reticle.wrapT = THREE.ClampToEdgeWrapping;
    sharedTextures = { anodizedNormal, anodizedRough, polymerNormal, polymerRough, reticle };
    return sharedTextures;
  } catch {
    return null;
  }
}

const OPTIC_ANCHORS: Partial<Record<WeaponId, { pos: [number, number, number]; size: number }>> = {
  pulse: { pos: [0, 0.178, -0.143], size: 0.034 },
  sidearm: { pos: [0, 0.124, -0.204], size: 0.014 },
  sniper: { pos: [0, 0.188, 0.144], size: 0.078 },
  rocket: { pos: [0, 0.224, -0.15], size: 0.036 },
  shotgun: { pos: [0, 0.146, 0.062], size: 0.02 },
};

interface UpgradedRoot {
  root: THREE.Group;
  weapon: WeaponId;
  materials: THREE.Material[];
  barrelMats: THREE.MeshStandardMaterial[];
  optic?: THREE.Mesh;
  opticMat?: THREE.ShaderMaterial;
  lens?: THREE.Mesh;
  lensMat?: THREE.MeshPhysicalMaterial;
  reticleMat?: THREE.MeshBasicMaterial;
  tritium: THREE.Mesh[];
}

/**
 * Builds and animates the upgraded weapon layer on top of saved weapon models.
 * Shares procedural normal/roughness/reticle maps across every weapon; clones
 * only the small material set per weapon and disposes those on teardown.
 */
export class WeaponVisualFX {
  private readonly quality: Quality;
  private readonly ultra: boolean;
  private readonly high: boolean;
  private readonly roots: UpgradedRoot[] = [];
  private readonly heat = new Map<WeaponId, number>();
  private readonly textures: SharedTextures | null;
  private readonly overlayGeo: THREE.PlaneGeometry | null = null;
  private readonly tritiumGeo: THREE.SphereGeometry | null = null;
  private readonly lensShader: THREE.ShaderMaterial | null = null;
  private readonly tritiumMat: THREE.MeshBasicMaterial | null = null;
  private active: WeaponId = 'pulse';
  private time = 0;
  private disposed = false;

  constructor(quality: Quality) {
    this.quality = quality;
    this.ultra = String(quality) === 'ultra';
    this.high = quality === 'high' || this.ultra;
    // Low tier keeps its original weapon materials: no extra shader, textures or overlays.
    this.textures = quality === 'low' ? null : getSharedTextures();
    if (typeof document !== 'undefined' && quality !== 'low') {
      try {
        this.overlayGeo = new THREE.PlaneGeometry(1, 1);
        this.tritiumGeo = new THREE.SphereGeometry(1, 10, 8);
        this.lensShader = new THREE.ShaderMaterial({
          uniforms: {
            tint: { value: new THREE.Color('#7fd8ff') },
            strength: { value: this.ultra ? 0.85 : 0.55 },
          },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.NormalBlending,
          vertexShader: /* glsl */ `
            varying vec3 vN;
            varying vec3 vV;
            void main() {
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vN = normalize(normalMatrix * normal);
              vV = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }
          `,
          fragmentShader: /* glsl */ `
            uniform vec3 tint;
            uniform float strength;
            varying vec3 vN;
            varying vec3 vV;
            void main() {
              float f = pow(1.0 - clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0), 2.4);
              vec3 c = tint * (0.35 + f * 1.8);
              gl_FragColor = vec4(c, 0.14 + f * strength * 0.5);
            }
          `,
        });
        this.tritiumMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#b8ff7a') });
        this.tritiumMat.toneMapped = false;
      } catch {
        // Overlay shaders are optional.
      }
    }
  }

  /** Upgrade one weapon group. Safe to call once per created weapon model. */
  register(factory: ModelFactory, weapon: WeaponId, root: THREE.Group, variant: 'view' | 'world' = 'view'): void {
    if (this.disposed || variant !== 'view' || this.quality === 'low') return;
    try {
      const tex = this.textures;
      const keyOf = new Map<THREE.Material, string>();
      for (const [k, m] of factory.mats) keyOf.set(m, k);
      const clones = new Map<string, THREE.MeshStandardMaterial>();
      const materials: THREE.Material[] = [];
      const barrelMats: THREE.MeshStandardMaterial[] = [];
      const tritium: THREE.Mesh[] = [];

      const upgradeFor = (key: string, src: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
        const cached = clones.get(key);
        if (cached) return cached;
        const m = src.clone() as THREE.MeshStandardMaterial;
        m.name = `${src.name || 'weapon'}-${key}-${weapon}`;
        if (key === 'glass') {
          m.transparent = true;
          m.opacity = 0.42;
          m.roughness = 0.05;
          m.metalness = 0.1;
          m.envMapIntensity = (src.envMapIntensity ?? 1) * 1.8;
          m.color.set('#8fd0e6');
          m.emissive = new THREE.Color('#314d5a');
          m.emissiveIntensity = 0.15;
        } else if (key === 'rubber' || key === 'tan' || key === 'olive' || key === 'apparel') {
          // Stippled polymer / matte furniture.
          if (tex) {
            m.normalMap = tex.polymerNormal;
            m.roughnessMap = tex.polymerRough;
          }
          m.normalScale.set(0.55, 0.55);
          m.roughness = key === 'rubber' ? 0.8 : 0.72;
          m.metalness = 0.04;
          m.envMapIntensity = 0.45;
        } else {
          // Anodized aluminum receiver or heat-blued barrel.
          if (tex) {
            m.normalMap = tex.anodizedNormal;
            m.roughnessMap = tex.anodizedRough;
          }
          m.normalScale.set(0.45, 0.45);
          const barrel = key === 'steel' || key === 'nozzle' || key === 'light';
          m.roughness = barrel ? 0.24 : 0.33;
          m.metalness = barrel ? 0.94 : 0.86;
          m.envMapIntensity = (src.envMapIntensity ?? 1) * 1.12;
          if (barrel) {
            m.color.multiply(new THREE.Color('#c9d8f0'));
            m.emissive = new THREE.Color('#000000');
            m.emissiveIntensity = 0;
            barrelMats.push(m);
          }
        }
        clones.set(key, m);
        materials.push(m);
        return m;
      };

      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || Array.isArray(mesh.material)) return;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const key = keyOf.get(mat);
        if (!key) return;
        if (key === 'glass' || key === 'dark' || key === 'gun' || key === 'gunAlpha' || key === 'gunBravo'
          || key === 'light' || key === 'steel' || key === 'nozzle' || key === 'rubber' || key === 'tan' || key === 'olive') {
          mesh.material = upgradeFor(key, mat);
        }
      });

      let optic: THREE.Mesh | undefined;
      let opticMat: THREE.ShaderMaterial | undefined;
      let lens: THREE.Mesh | undefined;
      let lensMat: THREE.MeshPhysicalMaterial | undefined;
      let reticleMat: THREE.MeshBasicMaterial | undefined;
      const anchor = OPTIC_ANCHORS[weapon];
      if (anchor && this.overlayGeo) {
        const a = anchor;
        // Fresnel holographic lens over existing scope glass.
        if (this.lensShader) {
          const lm = this.lensShader.clone();
          opticMat = lm;
          optic = new THREE.Mesh(this.overlayGeo, lm);
          optic.position.set(a.pos[0], a.pos[1], a.pos[2]);
          const lensScale = a.size * 1.22;
          optic.scale.set(lensScale, lensScale, 1);
          optic.renderOrder = 15;
          optic.frustumCulled = false;
          optic.userData.noMerge = true;
          root.add(optic);
        }
        // Additive parallax reticle.
        const rm = new THREE.MeshBasicMaterial({
          map: this.textures?.reticle ?? null,
          color: new THREE.Color('#ffd2b0'),
          transparent: true,
          opacity: 0.0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: false,
          side: THREE.DoubleSide,
          fog: false,
        });
        rm.toneMapped = false;
        reticleMat = rm;
        lens = new THREE.Mesh(this.overlayGeo, rm);
        lens.position.set(a.pos[0], a.pos[1], a.pos[2] + 0.002);
        lens.scale.set(a.size * 0.86, a.size * 0.86, 1);
        lens.renderOrder = 16;
        lens.frustumCulled = false;
        lens.userData.noMerge = true;
        root.add(lens);
        // Lens reflection is a physical clearcoat disc behind the reticle.
        try {
          lensMat = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#b5e8ff'),
            transparent: true,
            opacity: 0.16,
            roughness: 0.04,
            metalness: 0,
            clearcoat: 1,
            clearcoatRoughness: 0.03,
            depthWrite: false,
            side: THREE.DoubleSide,
          });
        } catch {
          lensMat = undefined;
        }
        if (lensMat && this.overlayGeo) {
          const glass = new THREE.Mesh(this.overlayGeo, lensMat);
          glass.position.set(a.pos[0], a.pos[1], a.pos[2] - 0.001);
          glass.scale.set(a.size * 1.06, a.size * 1.06, 1);
          glass.renderOrder = 14;
          glass.frustumCulled = false;
          glass.userData.noMerge = true;
          root.add(glass);
        }
      }

      // Emissive tritium iron-sight dots for weapons without a holo lens.
      if ((weapon === 'sidearm' || weapon === 'shotgun' || weapon === 'sniper') && this.tritiumGeo && this.tritiumMat) {
        const dots: [number, number, number][] = weapon === 'sidearm'
          ? [[0, 0.123, -0.207], [-0.014, 0.122, 0.011], [0.014, 0.122, 0.011]]
          : weapon === 'shotgun'
            ? [[0, 0.146, -0.77], [0, 0.145, 0.06]]
            : [[0, 0.188, 0.128]];
        for (const pos of dots) {
          const dot = new THREE.Mesh(this.tritiumGeo, this.tritiumMat);
          dot.position.set(pos[0], pos[1], pos[2]);
          dot.scale.setScalar(weapon === 'sniper' ? 0.0032 : 0.0036);
          dot.renderOrder = 16;
          dot.frustumCulled = false;
          dot.userData.noMerge = true;
          root.add(dot);
          tritium.push(dot);
        }
      }

      this.roots.push({ root, weapon, materials, barrelMats, optic, opticMat, lens, lensMat, reticleMat, tritium });
    } catch {
      // Material upgrades must never prevent the weapon from rendering.
    }
  }

  /** Record a shot so the barrel heats up and glows after sustained fire. */
  onShot(weapon: WeaponId): void {
    if (this.disposed) return;
    const cur = this.heat.get(weapon) ?? 0;
    this.heat.set(weapon, Math.min(1, cur + (weapon === 'sniper' || weapon === 'rocket' ? 0.34 : 0.12)));
  }

  /** Update barrel heat, optic reticle visibility and lens shimmer. Allocation-free. */
  update(dt: number, state: WeaponVisualState): void {
    if (this.disposed) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    this.time += step;
    this.active = state.activeWeapon;
    // Cool all tracked weapons; firing adds heat via onShot.
    for (const [id, h] of this.heat) {
      const next = h * Math.exp(-(state.firing && id === state.activeWeapon ? 0.22 : 0.62) * step);
      this.heat.set(id, next < 0.001 ? 0 : next);
    }
    const ads = Math.max(0, Math.min(1, state.ads));
    const showOptic = state.alive && (this.high || this.quality === 'medium');
    for (let i = 0; i < this.roots.length; i++) {
      const r = this.roots[i];
      const active = r.weapon === this.active;
      const rootVisible = r.root.visible;
      const heat = this.heat.get(r.weapon) ?? 0;
      const glow = this.ultra ? 1.5 : this.high ? 1.05 : 0.6;
      for (let b = 0; b < r.barrelMats.length; b++) {
        const bm = r.barrelMats[b];
        bm.emissiveIntensity = heat * glow;
        if (heat > 0.01 && bm.emissive.r === 0) bm.emissive.set('#ff4a12');
      }
      if (r.reticleMat) {
        const visible = active && rootVisible && showOptic && state.alive && !state.sprinting;
        r.reticleMat.opacity = visible ? Math.min(1, 0.48 + ads * 0.52 + Math.sin(this.time * 2.1) * 0.03) : 0;
      }
      if (r.opticMat) {
        r.opticMat.uniforms.strength.value = (this.ultra ? 0.85 : 0.55) + ads * 0.25;
      }
      if (r.lensMat) {
        r.lensMat.opacity = active && rootVisible ? 0.11 + ads * 0.09 : 0.06;
      }
      if (r.lens) r.lens.rotation.z = Math.sin(this.time * 0.6) * 0.01;
      if (r.optic) r.optic.rotation.z = Math.sin(this.time * 0.4) * 0.006;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const r of this.roots) {
      for (const m of r.materials) m.dispose();
      r.optic?.removeFromParent();
      r.opticMat?.dispose();
      r.lens?.removeFromParent();
      r.reticleMat?.dispose();
      r.lensMat?.dispose();
      for (const t of r.tritium) t.removeFromParent();
    }
    this.roots.length = 0;
    this.heat.clear();
    this.overlayGeo?.dispose();
    this.tritiumGeo?.dispose();
    this.lensShader?.dispose();
    this.tritiumMat?.dispose();
  }
}
