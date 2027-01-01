import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { OperatorClass, Quality, Team, WeaponId } from '../../shared/types';
import { INFECTION_TEAM_COLORS, TEAM_COLORS, WEAPONS } from '../../shared/weapons';
import { TUNING_CONFIG, onTuningChange } from '../../shared/tuning';
import { TextureKit } from './textures';
import { emblemSvg } from '../app/emblemArt';

export type GeoKey =
  | 'box'
  | 'rbox'
  | 'sphere'
  | 'cylinder'
  | 'capsule'
  | 'cone'
  | 'torus'
  | 'blade'
  | 'octa'
  | 'plane';

export type MatKey =
  | 'dark'
  | 'gun'
  | 'light'
  | 'steel'
  | 'rubber'
  | 'glass'
  | 'undersuit'
  | 'nozzle'
  | 'alpha'
  | 'bravo'
  | 'gunAlpha'
  | 'gunBravo'
  | 'apparel'
  | 'camo'
  | 'olive'
  | 'tan'
  | 'urban'
  | 'brass'
  | 'wood'
  | 'armorOlive'
  | 'armorSand'
  | 'visorTint';

export interface PlayerLook {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  infected: boolean;
  operator?: OperatorClass;
}

type V3 = [number, number, number];

/** Small deterministic PRNG so operator cloth patterns are stable across runs. */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generic multi-terrain camo colour map for operator trousers, helmets and packs.
 * Soft brown/olive/tan blotches tile seamlessly; no real-world pattern or logo is copied.
 */
function makeOperatorCamoTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const rand = seededRandom(0x5f0a11);
    ctx.fillStyle = '#74674d';
    ctx.fillRect(0, 0, size, size);
    const palette = ['#48533d', '#374232', '#897555', '#5f4b37', '#9c8866', '#58563f', '#7a6b4f', '#2e3528'];
    // Large soft-edged multi-terrain patches wrapped seamlessly across edges.
    for (let i = 0; i < 84; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 20 + rand() * 44;
      const ry = 10 + rand() * 24;
      const rot = rand() * Math.PI;
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.globalAlpha = 0.48 + rand() * 0.34;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          if (x + ox < -68 || x + ox > size + 68 || y + oy < -48 || y + oy > size + 48) continue;
          ctx.beginPath();
          ctx.ellipse(x + ox, y + oy, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // Secondary organic twigs/micro-blotches for higher visual fidelity up close.
    for (let i = 0; i < 140; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 4 + rand() * 12;
      const ry = 2 + rand() * 5;
      const rot = rand() * Math.PI;
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.globalAlpha = 0.32 + rand() * 0.34;
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          if (x + ox < -20 || x + ox > size + 20 || y + oy < -20 || y + oy > size + 20) continue;
          ctx.beginPath();
          ctx.ellipse(x + ox, y + oy, rx, ry, rot, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // Fine woven cloth grain breaks up flat surfaces under direct sunlight.
    for (let i = 0; i < 1200; i++) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      ctx.fillStyle = palette[Math.floor(rand() * palette.length)];
      ctx.globalAlpha = 0.16 + rand() * 0.22;
      ctx.fillRect(x, y, 1 + rand() * 2.4, 1 + rand() * 1.4);
    }
    ctx.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(canvas);
    tex.name = 'operator-camo';
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

/** Faint ripstop weave map; multiplies the ranger-green shirt colour. */
function makeRipstopTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const rand = seededRandom(0x1c1a7e);
    ctx.fillStyle = '#d2d2d0';
    ctx.fillRect(0, 0, size, size);
    // Crisp 8 px ripstop grid with subtle micro-twill weave.
    ctx.strokeStyle = 'rgba(105, 108, 102, 0.52)';
    ctx.lineWidth = 1;
    for (let p = 4; p < size; p += 8) {
      ctx.beginPath();
      ctx.moveTo(p + 0.5, 0);
      ctx.lineTo(p + 0.5, size);
      ctx.moveTo(0, p + 0.5);
      ctx.lineTo(size, p + 0.5);
      ctx.stroke();
    }
    // Subtle weave grain and seam variation.
    for (let i = 0; i < 1400; i++) {
      const x = Math.floor(rand() * size);
      const y = Math.floor(rand() * size);
      ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(56,60,54,0.15)';
      ctx.fillRect(x, y, 1, 1);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.name = 'operator-ripstop';
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

/** Subtle panel-line normal map for vehicle hulls and armour plates. */
function makePanelNormalTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = 'rgb(128,128,255)';
    ctx.fillRect(0, 0, size, size);
    // Vertical panel seams: a narrow recessed groove with bevel faces on each side.
    for (const x of [64, 192]) {
      ctx.fillStyle = 'rgb(104,128,255)';
      ctx.fillRect(x - 4, 0, 3, size);
      ctx.fillStyle = 'rgb(152,128,255)';
      ctx.fillRect(x + 1, 0, 3, size);
      ctx.fillStyle = 'rgb(98,128,235)';
      ctx.fillRect(x - 1, 0, 2, size);
    }
    // Horizontal plate seams.
    const y = 128;
    ctx.fillStyle = 'rgb(128,104,255)';
    ctx.fillRect(0, y - 4, size, 3);
    ctx.fillStyle = 'rgb(128,152,255)';
    ctx.fillRect(0, y + 1, size, 3);
    ctx.fillStyle = 'rgb(128,98,235)';
    ctx.fillRect(0, y - 1, size, 2);
    // Rivets along seams.
    for (let i = 0; i < 8; i++) {
      const px = 16 + i * 32;
      for (const py of [y - 12, y + 12]) {
        ctx.fillStyle = 'rgba(160,150,255,0.85)';
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.name = 'panel-line-normal';
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  } catch {
    return null;
  }
}

/** Shared geometry + PBR material library for all characters, weapons and vehicles. */
export class ModelFactory {
  geos = new Map<GeoKey, THREE.BufferGeometry>();
  mats = new Map<string, THREE.MeshStandardMaterial>();
  basicMats = new Map<string, THREE.MeshBasicMaterial>();
  extraGeos: THREE.BufferGeometry[] = [];
  extraMats: THREE.Material[] = [];
  /** Procedural operator cloth maps owned by the factory (disposed with it). */
  textures: THREE.Texture[] = [];
  readonly kit: TextureKit;

  private armorBump?: THREE.Texture;
  private armorRough?: THREE.Texture;
  private unsubscribeTuning: (() => void) | null = null;

  constructor(quality: Quality = 'medium') {
    // Clearcoat and panel normal maps are ultra-only upgrades; lower tiers keep standard PBR costs.
    const enhanced = String(quality) === 'ultra';
    this.geos.set('box', new THREE.BoxGeometry(1, 1, 1));
    // Unit rounded box: one-segment bevel keeps plates soft-edged at a low triangle cost.
    this.geos.set('rbox', new RoundedBoxGeometry(1, 1, 1, 1, 0.16));
    this.geos.set('sphere', new THREE.SphereGeometry(1, 20, 14));
    this.geos.set('cylinder', new THREE.CylinderGeometry(1, 1, 1, 16));
    // Normalised capsule: diameter 1, total height 2 along Y.
    this.geos.set('capsule', new THREE.CapsuleGeometry(0.5, 1, 6, 14));
    this.geos.set('cone', new THREE.ConeGeometry(1, 1, 16));
    this.geos.set('torus', new THREE.TorusGeometry(1, 0.14, 8, 24));
    this.geos.set('octa', new THREE.OctahedronGeometry(1, 0));
    this.geos.set('plane', new THREE.PlaneGeometry(1, 1));
    const curveA = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0, -0.12),
      new THREE.Vector3(0.11, 0.06, -0.56),
      new THREE.Vector3(0.03, 0.02, -1.04),
    );
    this.geos.set('blade', new THREE.TubeGeometry(curveA, 18, 0.022, 6, false));

    this.kit = new TextureKit('umbra-models');
    let panelNormal: THREE.Texture | undefined;
    if (enhanced) {
      try {
        const panel = makePanelNormalTexture();
        if (panel) {
          panelNormal = panel;
          this.textures.push(panel);
        }
      } catch {
        // Panel normal detail is optional.
      }
    }
    let armorMap: THREE.Texture | undefined;
    try {
      const armor = this.kit.surface('armor', 'forge', { repeat: 1 });
      armorMap = armor.map;
      this.armorBump = armor.bumpMap;
      this.armorRough = armor.roughnessMap;
    } catch {
      // Generated textures are optional; plain PBR materials still render.
    }
    let camoMap: THREE.Texture | undefined;
    let ripstopMap: THREE.Texture | undefined;
    try {
      const ripstop = makeRipstopTexture();
      if (ripstop) {
        ripstopMap = ripstop;
        this.textures.push(ripstop);
      }
      const camo = makeOperatorCamoTexture();
      if (camo) {
        camoMap = camo;
        this.textures.push(camo);
      }
    } catch {
      // Cloth maps are optional; the matte cloth colours still read correctly without them.
    }

    const detail = (map?: THREE.Texture, bump?: THREE.Texture, rough?: THREE.Texture, bumpScale = 0.02): Partial<THREE.MeshStandardMaterialParameters> => {
      const out: Partial<THREE.MeshStandardMaterialParameters> = {};
      if (map) out.map = map;
      if (bump) {
        out.bumpMap = bump;
        out.bumpScale = bumpScale;
      }
      if (rough) out.roughnessMap = rough;
      return out;
    };

    const panel = (rough?: THREE.Texture, scale = 0.5): Partial<THREE.MeshStandardMaterialParameters> => {
      const out: Partial<THREE.MeshStandardMaterialParameters> = {};
      if (enhanced && panelNormal) {
        out.normalMap = panelNormal;
        out.normalScale = new THREE.Vector2(scale, scale);
      }
      if (rough) out.roughnessMap = rough;
      return out;
    };
    const clearcoatFor = (key: MatKey): number => {
      switch (key) {
        case 'gun': return 0.62;
        case 'dark': return 0.5;
        case 'light': return 0.7;
        case 'steel': return 0.66;
        case 'nozzle': return 0.45;
        case 'gunAlpha':
        case 'gunBravo': return 0.56;
        default: return 0;
      }
    };

    const std = (key: MatKey, color: string, metalness: number, roughness: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
      const coat = enhanced ? clearcoatFor(key) : 0;
      const m: THREE.MeshStandardMaterial = coat > 0
        ? new THREE.MeshPhysicalMaterial({
          color, metalness, roughness, ...extra,
          clearcoat: coat,
          clearcoatRoughness: 0.26,
        })
        : new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
      this.mats.set(key, m);
      return m;
    };

    // Dark gunmetal armour plate.
    std('dark', '#2c3340', 0.6, 0.5, { ...panel(this.armorRough, 0.5), bumpMap: this.armorBump ?? null, bumpScale: 0.018 });
    // Mid gunmetal with worn aluminium detail map and clearcoat highlights.
    std('gun', '#a9b3c1', 0.76, 0.4, { ...detail(armorMap, undefined, undefined, 0), ...panel(this.armorRough, 0.55), bumpMap: this.armorBump ?? null, bumpScale: 0.014 });
    // Machined bright edges / barrel steel.
    std('light', '#eef2f8', 0.82, 0.3, { ...detail(armorMap, undefined, undefined, 0), ...panel(this.armorRough, 0.5), bumpMap: this.armorBump ?? null, bumpScale: 0.01 });
    std('steel', '#bcc5d1', 0.85, 0.32, { ...panel(this.armorRough, 0.5), bumpMap: this.armorBump ?? null, bumpScale: 0.01 });
    std('rubber', '#11141b', 0.04, 0.9);
    std('undersuit', '#1a1f29', 0.2, 0.68, detail(undefined, this.armorBump, this.armorRough, 0.03));
    std('nozzle', '#333945', 0.72, 0.48, { ...detail(armorMap, undefined, undefined, 0), ...panel(this.armorRough, 0.5), bumpMap: this.armorBump ?? null, bumpScale: 0.018 });
    // Muted coated optic glass: a faint reflection, not a glowing energy strip.
    std('glass', '#9fb6bf', 0.22, 0.08, { emissive: '#6d8e99', emissiveIntensity: 0.12 });

    // Modern SOF fabrics and nylon gear: cloth tones stay matte so metal kit reads separately.
    // Ripstop weave tints the ranger-green shirt; the camo map carries its own colours.
    std('apparel', '#6a7a5c', 0.02, 0.92, detail(ripstopMap, this.armorBump, undefined, 0.022));
    std('camo', camoMap ? '#ece6da' : '#7a6a4e', 0.02, 0.9, detail(camoMap, this.armorBump, undefined, 0.02));
    std('olive', '#3f4939', 0.04, 0.84, detail(undefined, this.armorBump, undefined, 0.024));
    std('tan', '#9a7f5b', 0.04, 0.82, detail(undefined, this.armorBump, undefined, 0.022));
    std('urban', '#272c33', 0.03, 0.92, detail(ripstopMap, this.armorBump, undefined, 0.022));
    std('brass', '#caa352', 0.84, 0.32, detail(undefined, this.armorBump, this.armorRough, 0.012));
    std('wood', '#593e28', 0.04, 0.72, detail(undefined, this.armorBump, undefined, 0.024));
    std('armorOlive', '#4a533d', 0.42, 0.56, detail(armorMap, this.armorBump, this.armorRough, 0.024));
    std('armorSand', '#9d8c6d', 0.36, 0.58, detail(armorMap, this.armorBump, this.armorRough, 0.024));
    std('visorTint', '#101920', 0.76, 0.14);

    // Team colour armour panels (painted plates with a soft glow so teams read at range).
    std('alpha', '#1f8db8', 0.55, 0.36, {
      emissive: TEAM_COLORS.alpha,
      emissiveIntensity: 0.36,
      ...detail(undefined, this.armorBump, this.armorRough, 0.018),
    });
    std('bravo', '#c85a30', 0.55, 0.36, {
      emissive: TEAM_COLORS.bravo,
      emissiveIntensity: 0.36,
      ...detail(undefined, this.armorBump, this.armorRough, 0.018),
    });
    std('gunAlpha', '#16506b', 0.7, 0.36, {
      emissive: TEAM_COLORS.alpha,
      emissiveIntensity: 0.28,
      ...panel(this.armorRough, 0.55),
      bumpMap: this.armorBump ?? null,
      bumpScale: 0.016,
    });
    std('gunBravo', '#703620', 0.7, 0.36, {
      emissive: TEAM_COLORS.bravo,
      emissiveIntensity: 0.28,
      ...panel(this.armorRough, 0.55),
      bumpMap: this.armorBump ?? null,
      bumpScale: 0.016,
    });

    // PBR response for metals, armor and visors is live-tunable through TUNING_CONFIG.pbr.
    this.applyPbrTuning();
    this.unsubscribeTuning = onTuningChange((path) => {
      if (path.startsWith('pbr.')) this.applyPbrTuning();
    });
  }

  /** Apply live PBR tuning to every standard material in the factory library. */
  applyPbrTuning(): void {
    const p = TUNING_CONFIG.pbr;
    const metalEnv = Math.max(0, p.metalEnvIntensity);
    const set = (key: MatKey, metalness: number, roughness: number, env: number) => {
      const m = this.mats.get(key);
      if (!m) return;
      m.metalness = Math.max(0, Math.min(1, metalness));
      m.roughness = Math.max(0.04, Math.min(1, roughness));
      m.envMapIntensity = Math.max(0, env);
    };
    set('gun', p.armorMetalness, p.armorRoughness, metalEnv);
    set('dark', Math.max(0.1, p.armorMetalness - 0.12), Math.min(1, p.armorRoughness + 0.18), metalEnv * 0.9);
    set('light', Math.min(1, p.armorMetalness + 0.1), Math.max(0.06, p.armorRoughness - 0.06), metalEnv * 1.1);
    set('steel', Math.min(1, p.armorMetalness + 0.14), Math.max(0.06, p.armorRoughness - 0.08), metalEnv * 1.15);
    set('nozzle', p.armorMetalness, Math.min(1, p.armorRoughness + 0.12), metalEnv);
    set('glass', p.visorMetalness, p.visorRoughness, metalEnv * 1.25);
    set('alpha', Math.max(0.2, p.armorMetalness - 0.18), Math.min(1, p.armorRoughness + 0.04), metalEnv);
    set('bravo', Math.max(0.2, p.armorMetalness - 0.18), Math.min(1, p.armorRoughness + 0.04), metalEnv);
    set('gunAlpha', p.armorMetalness, p.armorRoughness, metalEnv);
    set('gunBravo', p.armorMetalness, p.armorRoughness, metalEnv);
    set('rubber', 0.04, 0.9, 0.35);
    set('undersuit', 0.2, 0.68, 0.5);
    // Matte tactical cloth and nylon webbing do not pick up sharp metal reflections.
    set('apparel', 0.02, 0.94, metalEnv * 0.3);
    set('camo', 0.02, 0.92, metalEnv * 0.28);
    set('olive', 0.04, 0.86, metalEnv * 0.34);
    set('tan', 0.04, 0.84, metalEnv * 0.32);
    set('urban', 0.03, 0.92, metalEnv * 0.28);
    set('brass', 0.84, 0.3, metalEnv * 1.15);
    set('wood', 0.04, 0.72, metalEnv * 0.3);
    set('armorOlive', Math.max(0.18, p.armorMetalness * 0.52), Math.min(0.85, p.armorRoughness + 0.22), metalEnv * 0.72);
    set('armorSand', Math.max(0.14, p.armorMetalness * 0.44), Math.min(0.88, p.armorRoughness + 0.25), metalEnv * 0.66);
    set('visorTint', 0.74, 0.14, metalEnv * 1.35);
    // White-hot energy accents read better with a tiny environment lift.
    for (const [key, m] of this.mats) {
      if (key.startsWith('accent:')) m.envMapIntensity = metalEnv * 0.8;
      else if (key.startsWith('infect:')) m.envMapIntensity = metalEnv * 0.8;
    }
  }

  geo(key: GeoKey): THREE.BufferGeometry {
    return this.geos.get(key)!;
  }

  mat(key: MatKey): THREE.MeshStandardMaterial {
    return this.mats.get(key)!;
  }

  accent(color: string, intensity = 1.7): THREE.MeshStandardMaterial {
    const key = `accent:${color}:${intensity}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: intensity,
        metalness: 0.25,
        roughness: 0.28,
        envMapIntensity: TUNING_CONFIG.pbr.metalEnvIntensity * 0.8,
      });
      this.mats.set(key, m);
    }
    return m;
  }

  glow(color: string, opacity = 1, additive = true): THREE.MeshBasicMaterial {
    const key = `glow:${color}:${opacity}:${additive}`;
    let m = this.basicMats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity,
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
      });
      this.basicMats.set(key, m);
    }
    return m;
  }

  teamMat(team: Team, infected = false, gun = false): THREE.MeshStandardMaterial {
    if (!infected) return this.mat(team === 'alpha' ? (gun ? 'gunAlpha' : 'alpha') : gun ? 'gunBravo' : 'bravo');
    const key = `infect:${team}:${gun}`;
    let m = this.mats.get(key);
    if (!m) {
      const c = INFECTION_TEAM_COLORS[team];
      m = new THREE.MeshStandardMaterial({
        color: c,
        emissive: c,
        emissiveIntensity: gun ? 0.22 : 0.36,
        metalness: TUNING_CONFIG.pbr.armorMetalness * 0.8,
        roughness: gun ? TUNING_CONFIG.pbr.armorRoughness + 0.06 : TUNING_CONFIG.pbr.armorRoughness + 0.11,
        bumpMap: this.armorBump ?? null,
        bumpScale: 0.02,
        envMapIntensity: TUNING_CONFIG.pbr.metalEnvIntensity * 0.8,
      });
      this.mats.set(key, m);
    }
    return m;
  }

  /** Creates a mesh from a shared unit geometry, with translation/scale/rotation. */
  part(
    parent: THREE.Object3D,
    geo: GeoKey,
    mat: THREE.Material,
    pos: [number, number, number],
    scale: [number, number, number],
    rot?: [number, number, number],
    shadows = true,
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(this.geo(geo), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = shadows;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  }

  dispose(): void {
    this.unsubscribeTuning?.();
    this.unsubscribeTuning = null;
    for (const g of this.geos.values()) g.dispose();
    for (const g of this.extraGeos) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    for (const m of this.basicMats.values()) m.dispose();
    for (const m of this.extraMats) m.dispose();
    for (const t of this.textures) t.dispose();
    this.kit.dispose();
    this.geos.clear();
    this.mats.clear();
    this.basicMats.clear();
    this.extraGeos = [];
    this.extraMats = [];
    this.textures = [];
  }
}

// ---------------------------------------------------------------------------
// Static mesh merging (one draw call per material inside an animated group)
// ---------------------------------------------------------------------------

/**
 * Collapses the direct mesh children of an object into one mesh per material.
 * Animated groups (limbs, weapons, wheels) keep their pivots, but cost far fewer draw calls.
 * Meshes flagged `userData.noMerge` (glow meshes the engine toggles) are left alone.
 */
function mergeGroup(group: THREE.Object3D): void {
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const shadows = new Map<THREE.Material, boolean>();
  for (const child of [...group.children]) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || mesh.userData.noMerge || Array.isArray(mesh.material)) continue;
    mesh.updateMatrix();
    const src = mesh.geometry;
    const geo = src.index ? src.toNonIndexed() : src.clone();
    geo.applyMatrix4(mesh.matrix);
    let list = buckets.get(mesh.material);
    if (!list) {
      list = [];
      buckets.set(mesh.material, list);
      shadows.set(mesh.material, false);
    }
    list.push(geo);
    if (mesh.castShadow) shadows.set(mesh.material, true);
    group.remove(child);
  }
  for (const [mat, geos] of buckets) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (!merged) {
      // Attribute mismatch: keep the separate pieces instead of dropping geometry.
      for (const g of geos) {
        g.userData.merged = true;
        const m = new THREE.Mesh(g, mat);
        m.castShadow = shadows.get(mat) ?? false;
        group.add(m);
      }
      continue;
    }
    if (geos.length > 1) for (const g of geos) g.dispose();
    merged.userData.merged = true;
    const out = new THREE.Mesh(merged, mat);
    out.castShadow = shadows.get(mat) ?? false;
    out.receiveShadow = false;
    group.add(out);
  }
}

/** Disposes only the per-model merged geometries (shared factory geometry is untouched). */
export function disposeModelGeometry(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry?.userData?.merged) m.geometry.dispose();
  });
}

// ---------------------------------------------------------------------------
// Small build helpers
// ---------------------------------------------------------------------------

/** Rounded box part. Size is the full width / height / depth in metres. */
function rb(
  f: ModelFactory,
  parent: THREE.Object3D,
  mat: THREE.Material,
  pos: V3,
  size: V3,
  rot?: V3,
  shadows = true,
): THREE.Mesh {
  return f.part(parent, 'rbox', mat, pos, size, rot, shadows);
}

/** Capsule part with spherical-ish ends. `height` is the full length along local Y. */
function cp(
  f: ModelFactory,
  parent: THREE.Object3D,
  mat: THREE.Material,
  pos: V3,
  diameter: number,
  height: number,
  rot?: V3,
  shadows = true,
): THREE.Mesh {
  return f.part(parent, 'capsule', mat, pos, [diameter, height / 2, diameter], rot, shadows);
}

/** Cylinder along local Z. */
function cylX(
  f: ModelFactory,
  parent: THREE.Object3D,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  radius: number,
  length: number,
  shadows = true,
): THREE.Mesh {
  return f.part(parent, 'cylinder', mat, [x, y, z], [radius, length, radius], [Math.PI / 2, 0, 0], shadows);
}

/** Cylinder along local X. */
function cylXAxis(
  f: ModelFactory,
  parent: THREE.Object3D,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  radius: number,
  length: number,
  shadows = true,
): THREE.Mesh {
  return f.part(parent, 'cylinder', mat, [x, y, z], [radius, length, radius], [0, 0, Math.PI / 2], shadows);
}

/** Cylinder along local Y. */
function cylY(
  f: ModelFactory,
  parent: THREE.Object3D,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  radius: number,
  length: number,
  shadows = true,
): THREE.Mesh {
  return f.part(parent, 'cylinder', mat, [x, y, z], [radius, length, radius], undefined, shadows);
}

// ---------------------------------------------------------------------------
// Weapons
// ---------------------------------------------------------------------------

export interface WeaponModelInfo {
  group: THREE.Group;
  muzzle: THREE.Vector3;
}

/** Gloved hands + ripstop tactical combat sleeves for the first-person view variant. */
function addGlovedHands(f: ModelFactory, group: THREE.Group, _accent: THREE.Material, gripZ: number, foreZ: number | null, foreX = -0.012): void {
  const rubber = f.mat('rubber');
  const dark = f.mat('dark');
  const tan = f.mat('tan');
  const olive = f.mat('olive');
  const apparel = f.mat('apparel');
  const steel = f.mat('steel');
  const visorTint = f.mat('visorTint');

  // Right tactical glove (coyote suede back, dark grip palm, molded carbon knuckle bridge).
  rb(f, group, tan, [0.014, -0.114, gripZ + 0.008], [0.084, 0.098, 0.112], [-0.22, 0, 0], false);
  rb(f, group, rubber, [-0.032, -0.09, gripZ - 0.03], [0.032, 0.076, 0.084], [-0.22, 0, 0.28], false);
  rb(f, group, rubber, [0.028, -0.15, gripZ + 0.032], [0.072, 0.048, 0.094], [-0.22, 0, 0], false);
  // Carbon knuckle pad and index trigger finger wrap.
  rb(f, group, dark, [0.048, -0.116, gripZ - 0.018], [0.024, 0.076, 0.072], [-0.22, 0, 0], false);
  rb(f, group, rubber, [0.036, -0.078, gripZ - 0.056], [0.022, 0.024, 0.068], [-0.14, 0.14, 0], false);
  // Velcro wrist cuff and olive ripstop combat shirt sleeve running out of frame.
  rb(f, group, olive, [0.046, -0.17, gripZ + 0.068], [0.096, 0.084, 0.068], [0.46, 0.2, 0.06], false);
  rb(f, group, dark, [0.052, -0.168, gripZ + 0.064], [0.102, 0.022, 0.045], [0.46, 0.2, 0.06], false);
  rb(f, group, apparel, [0.088, -0.235, gripZ + 0.16], [0.116, 0.115, 0.23], [0.58, 0.3, 0.08], false);
  rb(f, group, olive, [0.148, -0.315, gripZ + 0.26], [0.128, 0.145, 0.22], [0.7, 0.42, 0.1], false);

  if (foreZ !== null) {
    // Left tactical glove cradling the handguard or foregrip.
    rb(f, group, tan, [foreX, -0.052, foreZ], [0.09, 0.074, 0.126], [0.1, 0, 0], false);
    rb(f, group, rubber, [foreX - 0.038, -0.016, foreZ - 0.002], [0.04, 0.05, 0.112], [0.1, 0, 0.24], false);
    rb(f, group, rubber, [foreX + 0.026, -0.08, foreZ + 0.018], [0.05, 0.044, 0.088], [0.1, 0, -0.28], false);
    // Molded knuckle armor on outer edge of support hand.
    rb(f, group, dark, [foreX - 0.044, -0.046, foreZ + 0.015], [0.022, 0.058, 0.076], [0.1, 0, 0.12], false);
    // Wrist strap + tactical ballistic GPS watch on left wrist.
    rb(f, group, olive, [foreX - 0.025, -0.082, foreZ + 0.102], [0.098, 0.08, 0.068], [0.42, -0.32, -0.14], false);
    rb(f, group, dark, [foreX - 0.056, -0.062, foreZ + 0.118], [0.036, 0.022, 0.056], [0.42, -0.32, -0.14], false);
    rb(f, group, visorTint, [foreX - 0.062, -0.052, foreZ + 0.118], [0.024, 0.008, 0.04], [0.42, -0.32, -0.14], false);
    rb(f, group, steel, [foreX - 0.072, -0.062, foreZ + 0.122], [0.01, 0.012, 0.012], [0.42, -0.32, -0.14], false);
    // Left ripstop combat sleeve with rolled forearm seam.
    rb(f, group, apparel, [foreX - 0.115, -0.165, foreZ + 0.215], [0.118, 0.114, 0.24], [0.58, -0.46, -0.16], false);
    rb(f, group, olive, [foreX - 0.2, -0.258, foreZ + 0.34], [0.126, 0.142, 0.25], [0.7, -0.6, -0.12], false);
  }
}

/** Builds a procedural weapon pointing along -Z. Origin is near the trigger grip. */
export function createWeaponModel(f: ModelFactory, id: WeaponId, variant: 'view' | 'world' = 'world'): WeaponModelInfo {
  const group = new THREE.Group();
  group.name = `weapon-${id}`;
  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const light = f.mat('light');
  const steel = f.mat('steel');
  const rubber = f.mat('rubber');
  const glass = f.mat('glass');
  const nozzle = f.mat('nozzle');
  const accent = f.accent(WEAPONS[id].color, 0.35);
  const tan = f.mat('tan');
  const olive = f.mat('olive');
  const brass = f.mat('brass');
  const visorTint = f.mat('visorTint');
  const muzzle = new THREE.Vector3(0, 0.06, -0.8);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  switch (id) {
    case 'pulse': {
      // MK-4 Carbine: flat-top receiver, M-LOK handguard, suppressor, holo optic and curved magazine.
      R(gun, [0, 0.055, -0.1], [0.07, 0.098, 0.46]);
      R(dark, [0, 0.0, -0.01], [0.064, 0.082, 0.28]);
      R(tan, [0, 0.05, -0.46], [0.068, 0.088, 0.34]);
      R(olive, [0, 0.012, -0.5], [0.074, 0.03, 0.28], undefined, false);
      // M-LOK slots cut into both sides of the handguard.
      for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) R(dark, [side * 0.036, 0.05, -0.34 - i * 0.07], [0.006, 0.026, 0.04], undefined, false);
      }
      // Flat-top tactical rail with cross slots.
      R(dark, [0, 0.114, -0.22], [0.04, 0.02, 0.7], undefined, false);
      for (let i = 0; i < 9; i++) R(olive, [0, 0.127, -0.5 + i * 0.07], [0.046, 0.008, 0.03], undefined, false);
      // Steel barrel, suppressor and muzzle cap.
      cylX(f, group, steel, 0, 0.055, -0.71, 0.017, 0.22);
      cylX(f, group, dark, 0, 0.055, -0.835, 0.03, 0.19);
      cylX(f, group, nozzle, 0, 0.055, -0.905, 0.026, 0.035, false);
      R(dark, [0, 0.1, -0.66], [0.024, 0.046, 0.04]);
      // Tan angled foregrip.
      R(tan, [0, -0.02, -0.43], [0.04, 0.09, 0.055], [0.32, 0, 0]);
      R(rubber, [0, -0.058, -0.44], [0.046, 0.024, 0.06], [0.32, 0, 0], false);
      // Standard curved magazine.
      R(dark, [0, -0.065, -0.115], [0.06, 0.06, 0.12]);
      R(tan, [0, -0.155, -0.112], [0.05, 0.18, 0.092], [-0.22, 0, 0]);
      R(dark, [0, -0.24, -0.094], [0.056, 0.022, 0.1], [-0.22, 0, 0], false);
      R(olive, [0.028, -0.155, -0.11], [0.006, 0.1, 0.05], [-0.22, 0, 0], false);
      // Trigger group, grip and subdued selector mark.
      R(dark, [0, -0.075, 0.035], [0.03, 0.014, 0.095], undefined, false);
      R(steel, [0, -0.058, 0.04], [0.012, 0.036, 0.014], [0.3, 0, 0], false);
      R(tan, [0, -0.108, 0.125], [0.048, 0.14, 0.066], [-0.28, 0, 0]);
      R(rubber, [0, -0.12, 0.122], [0.052, 0.035, 0.072], [-0.28, 0, 0], false);
      R(rubber, [0, -0.2, 0.146], [0.052, 0.026, 0.07], [-0.28, 0, 0], false);
      R(accent, [0.036, -0.045, 0.035], [0.008, 0.014, 0.02], undefined, false);
      // Adjustable tan stock with rubber buttpad and cheek rest.
      cylX(f, group, dark, 0, 0.06, 0.21, 0.022, 0.17, false);
      R(tan, [0, 0.03, 0.305], [0.06, 0.115, 0.19]);
      R(dark, [0, 0.095, 0.295], [0.05, 0.036, 0.16], undefined, false);
      R(rubber, [0, 0.014, 0.405], [0.066, 0.15, 0.032], undefined, false);
      R(olive, [0, -0.012, 0.35], [0.052, 0.03, 0.1], undefined, false);
      // Holo optic on the rail.
      R(dark, [0, 0.14, -0.1], [0.052, 0.032, 0.12], undefined, false);
      R(gun, [0, 0.172, -0.1], [0.05, 0.06, 0.095]);
      R(dark, [0, 0.207, -0.115], [0.044, 0.018, 0.08], undefined, false);
      R(glass, [0, 0.174, -0.15], [0.036, 0.038, 0.01], undefined, false);
      R(nozzle, [0, 0.174, -0.055], [0.02, 0.02, 0.03], undefined, false);
      // Weapon light and laser module on the right side.
      R(dark, [0.045, 0.08, -0.42], [0.032, 0.036, 0.09], undefined, false);
      R(steel, [0.045, 0.08, -0.47], [0.03, 0.034, 0.02], undefined, false);
      R(steel, [0.043, 0.078, -0.03], [0.018, 0.022, 0.055], undefined, false);
      R(olive, [0.039, 0.075, -0.06], [0.008, 0.03, 0.085], undefined, false);
      R(dark, [0.039, 0.058, -0.25], [0.008, 0.018, 0.11], undefined, false);
      muzzle.set(0, 0.055, -0.915);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.125, -0.43);
      break;
    }
    case 'sidearm': {
      // P9 Sidearm: matte service pistol with tan grip panels, rail light and coated optic lens.
      R(gun, [0, 0.055, -0.1], [0.052, 0.07, 0.26]);
      R(dark, [0, 0.094, -0.1], [0.036, 0.022, 0.24]);
      R(dark, [0, 0.01, -0.07], [0.05, 0.048, 0.22]);
      R(nozzle, [0, 0.02, -0.212], [0.04, 0.034, 0.055], undefined, false);
      cylX(f, group, steel, 0, 0.058, -0.238, 0.017, 0.06);
      cylX(f, group, dark, 0, 0.058, -0.274, 0.021, 0.03, false);
      R(steel, [0, 0.02, -0.245], [0.03, 0.026, 0.012], undefined, false);
      // Grip with tan side panels and rubber backstrap.
      R(dark, [0, -0.072, 0.02], [0.048, 0.14, 0.072], [-0.28, 0, 0]);
      R(tan, [-0.027, -0.078, 0.026], [0.009, 0.1, 0.055], [-0.28, 0, 0], false);
      R(tan, [0.027, -0.078, 0.026], [0.009, 0.1, 0.055], [-0.28, 0, 0], false);
      R(rubber, [0, -0.08, 0.058], [0.04, 0.095, 0.014], [-0.28, 0, 0], false);
      R(gun, [0, -0.146, 0.042], [0.052, 0.022, 0.082], [-0.28, 0, 0], false);
      R(dark, [0, -0.035, -0.018], [0.028, 0.014, 0.085], undefined, false);
      R(light, [0, -0.025, -0.012], [0.01, 0.032, 0.012], [0.3, 0, 0], false);
      // Slide serrations and iron sights (matte, no glowing dots).
      for (const z of [-0.13, -0.16, -0.19]) {
        R(olive, [0.027, 0.06, z], [0.005, 0.032, 0.014], undefined, false);
        R(olive, [-0.027, 0.06, z], [0.005, 0.032, 0.014], undefined, false);
      }
      R(dark, [0, 0.108, -0.207], [0.026, 0.018, 0.022], undefined, false);
      R(steel, [0, 0.12, -0.207], [0.007, 0.009, 0.01], undefined, false);
      R(dark, [0, 0.108, 0.012], [0.044, 0.018, 0.022], undefined, false);
      R(steel, [-0.014, 0.12, 0.011], [0.007, 0.008, 0.01], undefined, false);
      R(steel, [0.014, 0.12, 0.011], [0.007, 0.008, 0.01], undefined, false);
      R(accent, [0.0275, 0.035, -0.02], [0.005, 0.008, 0.014], undefined, false);
      muzzle.set(0, 0.058, -0.29);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.022, 0.01, 0.0);
      break;
    }
    case 'shotgun': {
      // M12 Breacher: matte pump shotgun with heat shield, ghost-ring sights and tan furniture.
      cylX(f, group, dark, 0, 0.085, -0.48, 0.032, 0.72);
      R(gun, [0, 0.118, -0.46], [0.074, 0.022, 0.36]);
      for (let i = 0; i < 5; i++) R(dark, [0, 0.131, -0.32 - i * 0.065], [0.056, 0.012, 0.028], undefined, false);
      cylX(f, group, gun, 0, 0.032, -0.44, 0.026, 0.58);
      cylX(f, group, steel, 0, 0.032, -0.745, 0.032, 0.05);
      R(steel, [0, 0.085, -0.835], [0.036, 0.05, 0.05], undefined, false);
      for (let i = 0; i < 4; i++) R(dark, [0, 0.085, -0.86 - i * 0.018], [0.042, 0.058, 0.008], undefined, false);
      // Tan pump forend with grip ribs and glove-safe side rails.
      R(tan, [0, 0.038, -0.45], [0.086, 0.086, 0.19]);
      for (let i = 0; i < 5; i++) R(dark, [0, 0.038, -0.39 - i * 0.03], [0.092, 0.07, 0.012], undefined, false);
      R(olive, [0.065, 0.058, -0.36], [0.014, 0.02, 0.16], undefined, false);
      R(olive, [-0.065, 0.058, -0.36], [0.014, 0.02, 0.16], undefined, false);
      // Matte receiver with ejection port and top rail slots.
      R(gun, [0, 0.045, -0.02], [0.09, 0.13, 0.34]);
      R(dark, [0, -0.025, 0.02], [0.078, 0.06, 0.24]);
      R(dark, [0.046, 0.06, 0.0], [0.008, 0.032, 0.085], undefined, false);
      R(steel, [0.044, 0.062, 0.03], [0.012, 0.022, 0.04], undefined, false);
      for (let i = 0; i < 5; i++) R(olive, [0, 0.116, 0.04 - i * 0.04], [0.05, 0.008, 0.022], undefined, false);
      // Ghost-ring rear sight and steel front blade.
      R(dark, [0, 0.128, 0.06], [0.056, 0.026, 0.03], undefined, false);
      R(dark, [0, 0.142, 0.06], [0.03, 0.02, 0.02], undefined, false);
      R(steel, [0, 0.142, -0.77], [0.014, 0.026, 0.02], undefined, false);
      // Side-saddle shell carrier: brass bases and tan hulls, no glow.
      for (let i = 0; i < 3; i++) {
        cylX(f, group, tan, -0.054, 0.055, -0.06 + i * 0.052, 0.016, 0.052, false);
        cylX(f, group, steel, -0.054, 0.055, -0.06 + i * 0.052 + 0.03, 0.018, 0.012, false);
      }
      R(dark, [-0.052, 0.055, -0.006], [0.014, 0.05, 0.18], undefined, false);
      // Grip and tan stock with rubber buttpad.
      R(dark, [0, -0.075, 0.09], [0.052, 0.125, 0.064], [-0.3, 0, 0]);
      R(rubber, [0, -0.08, 0.092], [0.056, 0.04, 0.07], [-0.3, 0, 0], false);
      R(dark, [0, -0.038, 0.02], [0.03, 0.014, 0.085], undefined, false);
      R(steel, [0, -0.03, 0.022], [0.01, 0.032, 0.012], [0.3, 0, 0], false);
      R(tan, [0, 0.025, 0.265], [0.074, 0.125, 0.3], [0.1, 0, 0]);
      R(olive, [0, 0.092, 0.25], [0.058, 0.042, 0.22], [0.1, 0, 0], false);
      R(rubber, [0, -0.004, 0.418], [0.08, 0.15, 0.035], [0.1, 0, 0]);
      R(dark, [0.04, 0.035, 0.265], [0.006, 0.03, 0.15], [0.1, 0, 0], false);
      R(dark, [-0.04, 0.035, 0.265], [0.006, 0.03, 0.15], [0.1, 0, 0], false);
      R(accent, [0.041, 0.01, 0.36], [0.005, 0.014, 0.04], [0.1, 0, 0], false);
      muzzle.set(0, 0.085, -0.86);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.09, -0.44);
      break;
    }
    case 'sniper': {
      // SR-7 Longshot: tan chassis precision rifle, steel barrel, muzzle brake and matte scope.
      cylX(f, group, dark, 0, 0.06, -0.72, 0.02, 0.86);
      cylX(f, group, steel, 0, 0.06, -0.5, 0.03, 0.3);
      // Muzzle brake with three ports.
      R(dark, [0, 0.06, -1.13], [0.054, 0.064, 0.12]);
      for (let i = 0; i < 3; i++) R(steel, [0, 0.06, -1.155 - i * 0.026], [0.04, 0.07, 0.012], undefined, false);
      cylX(f, group, dark, 0, 0.06, -1.195, 0.024, 0.03);
      R(gun, [0, 0.035, -0.05], [0.076, 0.106, 0.46]);
      R(dark, [0, -0.015, 0.03], [0.07, 0.072, 0.3]);
      // Top rail with olive cross slots.
      for (let i = 0; i < 7; i++) R(olive, [0, 0.1, 0.09 - i * 0.06], [0.05, 0.008, 0.03], undefined, false);
      // Bolt handle.
      cylXAxis(f, group, steel, 0.062, 0.07, 0.08, 0.012, 0.06, false);
      f.part(group, 'sphere', dark, [0.096, 0.07, 0.08], [0.02, 0.02, 0.02], undefined, false);
      R(dark, [0.04, 0.062, -0.04], [0.008, 0.028, 0.1], undefined, false);
      // Detachable magazine, trigger and grip.
      R(dark, [0, -0.088, -0.05], [0.056, 0.1, 0.1]);
      R(tan, [0.03, -0.088, -0.05], [0.006, 0.06, 0.06], undefined, false);
      R(dark, [0, -0.088, 0.155], [0.05, 0.135, 0.066], [-0.3, 0, 0]);
      R(rubber, [0, -0.097, 0.152], [0.054, 0.032, 0.072], [-0.3, 0, 0], false);
      R(dark, [0, -0.05, 0.075], [0.03, 0.014, 0.09], undefined, false);
      R(steel, [0, -0.04, 0.078], [0.01, 0.034, 0.012], [0.3, 0, 0], false);
      // Tan stock with olive cheek rest, steel adjustment wheel and rubber buttpad.
      R(tan, [0, 0.035, 0.33], [0.076, 0.16, 0.44], [0.06, 0, 0]);
      R(olive, [0, 0.125, 0.31], [0.06, 0.05, 0.24], [0.06, 0, 0], false);
      R(dark, [0, 0.0, 0.145], [0.066, 0.07, 0.08], [0.06, 0, 0], false);
      R(rubber, [0, -0.005, 0.555], [0.082, 0.19, 0.036], [0.06, 0, 0]);
      R(steel, [0, 0.095, 0.42], [0.03, 0.03, 0.03], undefined, false);
      R(dark, [0.04, 0.04, 0.32], [0.006, 0.03, 0.2], [0.06, 0, 0], false);
      R(dark, [-0.04, 0.04, 0.32], [0.006, 0.03, 0.2], [0.06, 0, 0], false);
      // M-LOK slots on both sides of the chassis.
      for (const side of [-1, 1]) {
        for (let i = 0; i < 3; i++) R(dark, [side * 0.039, 0.03, -0.02 - i * 0.08], [0.006, 0.024, 0.042], undefined, false);
      }
      // Folded bipod.
      cylX(f, group, dark, -0.036, -0.02, -0.44, 0.014, 0.27, false);
      cylX(f, group, dark, 0.036, -0.02, -0.44, 0.014, 0.27, false);
      R(steel, [-0.036, -0.022, -0.57], [0.03, 0.03, 0.03], undefined, false);
      R(steel, [0.036, -0.022, -0.57], [0.03, 0.03, 0.03], undefined, false);
      // Coated scope with steel turrets and olive ring clamps.
      cylX(f, group, dark, 0, 0.188, -0.12, 0.046, 0.42);
      cylX(f, group, gun, 0, 0.188, -0.36, 0.06, 0.1);
      cylX(f, group, glass, 0, 0.188, -0.414, 0.052, 0.014, false);
      cylX(f, group, gun, 0, 0.188, 0.11, 0.052, 0.075);
      cylX(f, group, dark, 0, 0.188, 0.15, 0.044, 0.016, false);
      cylY(f, group, steel, 0, 0.242, -0.12, 0.026, 0.05, false);
      cylXAxis(f, group, steel, 0.052, 0.188, -0.12, 0.028, 0.05, false);
      R(gun, [0, 0.132, -0.26], [0.062, 0.075, 0.046]);
      R(gun, [0, 0.132, 0.02], [0.062, 0.075, 0.046]);
      R(olive, [0, 0.188, -0.3], [0.098, 0.098, 0.022], undefined, false);
      R(olive, [0, 0.188, -0.04], [0.098, 0.098, 0.022], undefined, false);
      R(dark, [0, 0.1, -0.08], [0.048, 0.032, 0.44]);
      muzzle.set(0, 0.06, -1.21);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.155, -0.42);
      break;
    }
    case 'rocket': {
      // LAW Launcher: olive reusable tube with tan heat bands, steel venturi and caged warhead.
      cylX(f, group, olive, 0, 0.085, -0.2, 0.08, 0.92);
      cylX(f, group, dark, 0, 0.085, 0.27, 0.096, 0.09);
      cylX(f, group, steel, 0, 0.085, -0.65, 0.094, 0.075);
      cylX(f, group, dark, 0, 0.085, -0.08, 0.088, 0.06);
      cylX(f, group, nozzle, 0, 0.085, 0.22, 0.086, 0.04, false);
      cylX(f, group, tan, 0, 0.085, -0.2, 0.084, 0.07, false);
      cylX(f, group, tan, 0, 0.085, -0.44, 0.084, 0.07, false);
      f.part(group, 'cone', tan, [0, 0.085, -0.735], [0.06, 0.16, 0.06], [-Math.PI / 2, 0, 0], false);
      cylX(f, group, dark, 0, 0.085, -0.66, 0.066, 0.08, false);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        R(steel, [Math.cos(a) * 0.088, 0.085 + Math.sin(a) * 0.088, -0.36], [0.03, 0.018, 0.3], [0, 0, a], false);
      }
      // Sight rail and matte optic.
      R(dark, [0, 0.185, -0.2], [0.05, 0.05, 0.34]);
      R(gun, [0, 0.22, -0.1], [0.058, 0.075, 0.11]);
      R(glass, [0, 0.224, -0.158], [0.038, 0.04, 0.012], undefined, false);
      R(steel, [0, 0.224, -0.166], [0.014, 0.014, 0.008], undefined, false);
      R(gun, [0, 0.212, -0.34], [0.04, 0.046, 0.03], undefined, false);
      R(steel, [0, 0.238, -0.34], [0.014, 0.014, 0.008], undefined, false);
      // Grips and shoulder rest.
      R(dark, [0, -0.02, -0.38], [0.052, 0.14, 0.075], [0.2, 0, 0]);
      R(rubber, [0, -0.028, -0.38], [0.056, 0.05, 0.08], [0.2, 0, 0], false);
      R(dark, [0, -0.045, -0.03], [0.052, 0.14, 0.07], [-0.25, 0, 0]);
      R(rubber, [0, -0.052, -0.028], [0.056, 0.04, 0.075], [-0.25, 0, 0], false);
      R(dark, [0, -0.06, -0.03], [0.03, 0.014, 0.09], undefined, false);
      R(steel, [0, -0.05, -0.026], [0.01, 0.034, 0.012], [0.3, 0, 0], false);
      R(rubber, [0, 0.0, 0.355], [0.1, 0.14, 0.06], [0.12, 0, 0]);
      // Side stencil plates and rail strips.
      R(olive, [0.082, 0.085, -0.14], [0.007, 0.03, 0.2], undefined, false);
      R(olive, [-0.082, 0.085, -0.14], [0.007, 0.03, 0.2], undefined, false);
      cylX(f, group, dark, -0.082, 0.085, -0.36, 0.012, 0.07, false);
      cylX(f, group, dark, 0.082, 0.085, -0.36, 0.012, 0.07, false);
      R(accent, [0.089, 0.085, -0.02], [0.004, 0.014, 0.045], undefined, false);
      muzzle.set(0, 0.085, -0.84);
      if (variant === 'view') addGlovedHands(f, group, accent, -0.03, -0.38);
      break;
    }
    case 'voidblade': {
      // Tactical Knife: matte steel blade, dark crossguard and tan wrapped grip (no energy glow).
      cylX(f, group, rubber, 0, 0, 0.05, 0.028, 0.24);
      for (let i = 0; i < 5; i++) cylX(f, group, tan, 0, 0, -0.02 + i * 0.036, 0.034, 0.014, false);
      f.part(group, 'sphere', steel, [0, 0, 0.185], [0.034, 0.034, 0.034]);
      R(gun, [0, 0, -0.1], [0.17, 0.052, 0.075]);
      R(dark, [0, 0, -0.14], [0.085, 0.064, 0.06]);
      R(steel, [0.062, 0, -0.125], [0.026, 0.04, 0.042], undefined, false);
      R(steel, [-0.062, 0, -0.125], [0.026, 0.04, 0.042], undefined, false);
      R(accent, [0, 0.04, -0.11], [0.018, 0.01, 0.03], undefined, false);
      f.part(group, 'blade', steel, [0, 0, 0], [1, 1, 1], undefined, false);
      // Mirror the blade with a 180-degree roll: a negative scale would bake inverted winding into the merge.
      f.part(group, 'blade', steel, [0, 0, 0], [1, 1, 1], [0, 0, Math.PI], false);
      R(light, [0, 0, -0.56], [0.008, 0.01, 0.82], undefined, false);
      R(dark, [0, 0.042, -0.24], [0.03, 0.02, 0.2], undefined, false);
      R(steel, [0, 0.058, -0.315], [0.018, 0.016, 0.04], undefined, false);
      muzzle.set(0, 0.02, -0.95);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.055, null);
      break;
    }
    case 'turret': {
      // Raider Twin Autocannon: matte steel barrels, olive armor cowl and tan heat shields.
      cylX(f, group, dark, -0.14, 0, -0.35, 0.055, 0.9);
      cylX(f, group, dark, 0.14, 0, -0.35, 0.055, 0.9);
      cylX(f, group, steel, -0.14, 0, -0.62, 0.05, 0.22);
      cylX(f, group, steel, 0.14, 0, -0.62, 0.05, 0.22);
      cylX(f, group, gun, -0.14, 0, -0.12, 0.08, 0.34);
      cylX(f, group, gun, 0.14, 0, -0.12, 0.08, 0.34);
      cylX(f, group, steel, -0.14, 0, -0.79, 0.07, 0.1);
      cylX(f, group, steel, 0.14, 0, -0.79, 0.07, 0.1);
      R(gun, [0, 0, -0.12], [0.36, 0.18, 0.3]);
      R(dark, [0, -0.02, 0.02], [0.3, 0.14, 0.12]);
      R(olive, [0, 0.1, -0.28], [0.1, 0.022, 0.24], undefined, false);
      R(tan, [0, 0.11, -0.12], [0.24, 0.03, 0.16], undefined, false);
      R(dark, [0, -0.15, 0.08], [0.08, 0.22, 0.08], [-0.2, 0, 0]);
      for (let i = 0; i < 3; i++) R(dark, [0.19, 0.06, -0.12 - i * 0.06], [0.03, 0.06, 0.03], undefined, false);
      R(tan, [0.19, 0.06, -0.2], [0.02, 0.08, 0.2], undefined, false);
      muzzle.set(0, 0, -0.86);
      break;
    }
    case 'smg': {
      // MP-7V Viper: compact tactical PDW with integrated suppressor, micro reflex sight, folding grip & 32-rd stick mag.
      R(dark, [0, 0.055, -0.08], [0.064, 0.095, 0.4]);
      R(gun, [0, 0.095, -0.09], [0.056, 0.032, 0.36]);
      R(olive, [0, 0.048, -0.22], [0.07, 0.05, 0.14], undefined, false);
      // Full-length picatinny top rail with cross slots.
      R(dark, [0, 0.116, -0.1], [0.038, 0.016, 0.38], undefined, false);
      for (let i = 0; i < 6; i++) R(steel, [0, 0.126, -0.25 + i * 0.055], [0.04, 0.006, 0.022], undefined, false);
      // Integrated compact suppressor with heat-shroud vents.
      cylX(f, group, steel, 0, 0.062, -0.34, 0.018, 0.14);
      cylX(f, group, nozzle, 0, 0.062, -0.51, 0.028, 0.28);
      cylX(f, group, dark, 0, 0.062, -0.49, 0.031, 0.16, false);
      cylX(f, group, steel, 0, 0.062, -0.655, 0.024, 0.025, false);
      // Compact vertical folding foregrip.
      R(tan, [0, -0.03, -0.27], [0.036, 0.11, 0.042], [0.1, 0, 0]);
      R(rubber, [0, -0.065, -0.272], [0.042, 0.04, 0.048], [0.1, 0, 0], false);
      // Center-fed pistol grip & extended 32-round stick magazine.
      R(dark, [0, -0.075, 0.08], [0.048, 0.145, 0.068], [-0.14, 0, 0]);
      R(rubber, [0, -0.085, 0.082], [0.052, 0.06, 0.072], [-0.14, 0, 0], false);
      R(dark, [0, -0.21, 0.095], [0.038, 0.175, 0.05], [-0.14, 0, 0]);
      R(tan, [0, -0.295, 0.105], [0.044, 0.022, 0.058], [-0.14, 0, 0], false);
      // Trigger guard & selector switch.
      R(dark, [0, -0.04, -0.015], [0.028, 0.014, 0.095], undefined, false);
      R(steel, [0, -0.028, -0.008], [0.01, 0.03, 0.012], [0.25, 0, 0], false);
      // Collapsible twin-rod wire stock with rubber buttpad.
      cylX(f, group, steel, -0.034, 0.055, 0.21, 0.008, 0.26, false);
      cylX(f, group, steel, 0.034, 0.055, 0.21, 0.008, 0.26, false);
      R(dark, [0, 0.05, 0.34], [0.078, 0.125, 0.034]);
      R(rubber, [0, 0.05, 0.36], [0.082, 0.132, 0.022], undefined, false);
      // Micro reflex red-dot optic + side weapon light.
      R(dark, [0, 0.144, -0.06], [0.042, 0.034, 0.072], undefined, false);
      R(gun, [0, 0.172, -0.06], [0.04, 0.038, 0.058]);
      R(glass, [0, 0.172, -0.092], [0.03, 0.028, 0.008], undefined, false);
      R(dark, [0.042, 0.064, -0.21], [0.026, 0.028, 0.08], undefined, false);
      R(steel, [0.042, 0.064, -0.255], [0.024, 0.026, 0.018], undefined, false);
      muzzle.set(0, 0.062, -0.68);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.08, -0.27);
      break;
    }
    case 'dmr': {
      // M14-EBR Marksman: machined aluminum chassis, ventilated handguard, heavy fluted barrel & variable 2.4x scope.
      R(gun, [0, 0.042, -0.06], [0.072, 0.096, 0.5]);
      R(dark, [0, -0.008, 0.01], [0.066, 0.064, 0.32]);
      R(olive, [0, 0.046, -0.45], [0.072, 0.086, 0.36]);
      // Side heat vents and M-LOK rail strips along handguard.
      for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) R(dark, [side * 0.038, 0.05, -0.32 - i * 0.072], [0.007, 0.024, 0.042], undefined, false);
        R(tan, [side * 0.038, 0.018, -0.45], [0.012, 0.022, 0.28], undefined, false);
      }
      // Top monolithic scope rail.
      R(dark, [0, 0.104, -0.24], [0.044, 0.022, 0.72], undefined, false);
      for (let i = 0; i < 8; i++) R(steel, [0, 0.118, -0.54 + i * 0.075], [0.046, 0.008, 0.028], undefined, false);
      // Heavy match-grade steel barrel, under-barrel gas cylinder & ported muzzle brake.
      cylX(f, group, steel, 0, 0.065, -0.78, 0.02, 0.5);
      cylX(f, group, dark, 0, 0.028, -0.68, 0.015, 0.28, false);
      R(dark, [0, 0.065, -1.02], [0.046, 0.046, 0.1]);
      for (let i = 0; i < 3; i++) R(steel, [0, 0.065, -1.04 - i * 0.024], [0.036, 0.052, 0.01], undefined, false);
      // Operating rod charging handle & bolt assembly.
      R(dark, [0.04, 0.062, -0.05], [0.01, 0.03, 0.11], undefined, false);
      cylXAxis(f, group, steel, 0.058, 0.062, -0.02, 0.01, 0.048, false);
      // Straight 20-round 7.62mm steel box magazine.
      R(dark, [0, -0.105, -0.12], [0.054, 0.155, 0.102]);
      R(tan, [0, -0.184, -0.12], [0.06, 0.02, 0.11], undefined, false);
      // Pistol grip, trigger guard & telescoping EBR precision stock with cheek riser.
      R(dark, [0, -0.05, 0.065], [0.03, 0.014, 0.095], undefined, false);
      R(steel, [0, -0.04, 0.07], [0.01, 0.032, 0.012], [0.28, 0, 0], false);
      R(tan, [0, -0.1, 0.14], [0.048, 0.135, 0.066], [-0.28, 0, 0]);
      R(rubber, [0, -0.108, 0.138], [0.052, 0.045, 0.07], [-0.28, 0, 0], false);
      cylX(f, group, gun, -0.028, 0.048, 0.27, 0.011, 0.22, false);
      cylX(f, group, gun, 0.028, 0.048, 0.27, 0.011, 0.22, false);
      R(tan, [0, 0.072, 0.29], [0.066, 0.058, 0.16]);
      R(dark, [0, 0.038, 0.39], [0.074, 0.145, 0.06]);
      R(rubber, [0, 0.038, 0.425], [0.078, 0.156, 0.024], undefined, false);
      // Folded steel bipod under forend.
      cylX(f, group, dark, -0.036, -0.015, -0.52, 0.012, 0.24, false);
      cylX(f, group, dark, 0.036, -0.015, -0.52, 0.012, 0.24, false);
      // Variable 2.4x tactical scope with cantilevered mount and coated lens.
      R(gun, [0, 0.135, -0.18], [0.052, 0.052, 0.04]);
      R(gun, [0, 0.135, 0.02], [0.052, 0.052, 0.04]);
      cylX(f, group, dark, 0, 0.175, -0.09, 0.038, 0.34);
      cylX(f, group, gun, 0, 0.175, -0.28, 0.048, 0.08);
      cylX(f, group, glass, 0, 0.175, -0.324, 0.042, 0.012, false);
      cylX(f, group, visorTint, 0, 0.175, 0.088, 0.038, 0.014, false);
      cylY(f, group, steel, 0, 0.22, -0.09, 0.022, 0.04, false);
      cylXAxis(f, group, steel, 0.044, 0.175, -0.09, 0.022, 0.04, false);
      muzzle.set(0, 0.065, -1.08);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.14, -0.44);
      break;
    }
    case 'lmg': {
      // M249-S Sawtooth: heavy squad automatic weapon with perforated heat shield, box drum & linked brass belt.
      R(dark, [0, 0.055, -0.08], [0.106, 0.138, 0.5]);
      R(gun, [0, 0.134, -0.06], [0.094, 0.04, 0.42]);
      R(olive, [0, 0.015, -0.44], [0.098, 0.082, 0.34]);
      // Heavy ribbed quick-change barrel, perforated heat shield & birdcage flash hider.
      cylX(f, group, steel, 0, 0.078, -0.68, 0.025, 0.68);
      cylX(f, group, dark, 0, 0.025, -0.58, 0.019, 0.42, false);
      R(dark, [0, 0.115, -0.48], [0.072, 0.026, 0.34]);
      for (let i = 0; i < 6; i++) R(steel, [0, 0.13, -0.35 - i * 0.05], [0.056, 0.008, 0.02], undefined, false);
      cylX(f, group, nozzle, 0, 0.078, -1.01, 0.03, 0.08);
      // Folding barrel carry handle offset on right top.
      R(steel, [0.055, 0.145, -0.36], [0.014, 0.045, 0.14], [0, 0, -0.32], false);
      R(tan, [0.072, 0.17, -0.36], [0.024, 0.024, 0.11], undefined, false);
      // 75-round olive/tan polymer belt box drum slung beneath feed tray.
      R(olive, [-0.015, -0.105, -0.14], [0.145, 0.175, 0.14]);
      R(tan, [-0.015, -0.185, -0.14], [0.15, 0.028, 0.145], undefined, false);
      R(dark, [-0.015, -0.105, -0.214], [0.11, 0.12, 0.014], undefined, false);
      // Visible linked brass 5.56mm ammo belt feeding from drum into left receiver feed tray.
      for (let i = 0; i < 6; i++) {
        const t = i / 5;
        const bx = -0.078 - Math.sin(t * Math.PI) * 0.024;
        const by = -0.015 + t * 0.11;
        cylXAxis(f, group, brass, bx, by, -0.145, 0.009, 0.058, false);
        R(dark, [bx - 0.006, by, -0.145], [0.018, 0.014, 0.016], undefined, false);
      }
      // Heavy ELCAN prism optic mounted on top feed cover.
      R(dark, [0, 0.165, -0.02], [0.058, 0.024, 0.18], undefined, false);
      cylX(f, group, olive, 0, 0.205, -0.02, 0.038, 0.17);
      cylX(f, group, dark, 0, 0.205, -0.11, 0.042, 0.032, false);
      cylX(f, group, glass, 0, 0.205, -0.128, 0.034, 0.01, false);
      // Sturdy folded bipod under gas block.
      cylX(f, group, steel, -0.056, -0.025, -0.58, 0.015, 0.3, false);
      cylX(f, group, steel, 0.056, -0.025, -0.58, 0.015, 0.3, false);
      R(dark, [-0.056, -0.028, -0.73], [0.034, 0.036, 0.034], undefined, false);
      R(dark, [0.056, -0.028, -0.73], [0.034, 0.036, 0.034], undefined, false);
      // Pistol grip, trigger guard & heavy matte paratrooper stock.
      R(dark, [0, -0.048, 0.06], [0.036, 0.016, 0.1], undefined, false);
      R(steel, [0, -0.036, 0.065], [0.012, 0.034, 0.014], [0.25, 0, 0], false);
      R(dark, [0, -0.105, 0.14], [0.052, 0.14, 0.068], [-0.26, 0, 0]);
      R(rubber, [0, -0.112, 0.138], [0.056, 0.048, 0.072], [-0.26, 0, 0], false);
      cylX(f, group, gun, -0.032, 0.07, 0.26, 0.013, 0.22, false);
      cylX(f, group, gun, 0.032, 0.07, 0.26, 0.013, 0.22, false);
      R(dark, [0, 0.05, 0.385], [0.092, 0.155, 0.055]);
      R(rubber, [0, 0.05, 0.415], [0.096, 0.162, 0.026], undefined, false);
      muzzle.set(0, 0.078, -1.04);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.14, -0.45);
      break;
    }
    case 'gl': {
      // M32-X Thumper: 6-chamber revolving 40mm grenade launcher with fluted cylinder, stub rail barrel & leaf sight.
      // Central 6-chamber revolving cylinder with visible brass 40mm cartridge rims & olive warheads.
      cylX(f, group, dark, 0, 0.048, -0.12, 0.062, 0.21);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const cx = Math.cos(a) * 0.052;
        const cy = 0.048 + Math.sin(a) * 0.052;
        cylX(f, group, gun, cx, cy, -0.12, 0.028, 0.22);
        cylX(f, group, brass, cx, cy, -0.008, 0.022, 0.018, false);
        cylX(f, group, olive, cx, cy, -0.226, 0.021, 0.024, false);
      }
      // Front & rear receiver yokes framing the revolving drum.
      R(dark, [0, 0.05, -0.255], [0.12, 0.135, 0.06]);
      R(dark, [0, 0.045, 0.035], [0.115, 0.135, 0.09]);
      R(gun, [0, 0.128, -0.11], [0.062, 0.028, 0.34]);
      // Wide-bore 40mm rifled stub barrel & quad picatinny handguard shroud.
      cylX(f, group, dark, 0, 0.075, -0.5, 0.036, 0.46);
      cylX(f, group, steel, 0, 0.075, -0.735, 0.038, 0.045);
      R(olive, [0, 0.065, -0.4], [0.088, 0.095, 0.24]);
      for (const side of [-1, 1]) {
        R(dark, [side * 0.048, 0.065, -0.4], [0.014, 0.032, 0.22], undefined, false);
      }
      // Vertical forward grip under rail.
      R(dark, [0, -0.035, -0.36], [0.042, 0.125, 0.048], [0.08, 0, 0]);
      R(rubber, [0, -0.05, -0.36], [0.048, 0.075, 0.054], [0.08, 0, 0], false);
      // Quadrant reflex 40mm leaf optic mounted on upper frame.
      R(dark, [0, 0.165, -0.11], [0.056, 0.048, 0.12], undefined, false);
      R(gun, [0, 0.205, -0.11], [0.05, 0.056, 0.09]);
      R(glass, [0, 0.205, -0.158], [0.036, 0.036, 0.01], undefined, false);
      // Rear grip, trigger guard & angled buffer-tube collapsible stock.
      R(dark, [0, -0.052, 0.075], [0.034, 0.016, 0.095], undefined, false);
      R(steel, [0, -0.04, 0.08], [0.012, 0.032, 0.014], [0.28, 0, 0], false);
      R(tan, [0, -0.105, 0.155], [0.05, 0.14, 0.068], [-0.26, 0, 0]);
      R(rubber, [0, -0.115, 0.152], [0.054, 0.048, 0.072], [-0.26, 0, 0], false);
      cylX(f, group, steel, 0, 0.045, 0.22, 0.024, 0.26, false);
      R(tan, [0, 0.025, 0.345], [0.068, 0.135, 0.16]);
      R(rubber, [0, 0.015, 0.43], [0.074, 0.155, 0.032], undefined, false);
      muzzle.set(0, 0.075, -0.78);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.16, -0.36);
      break;
    }
  }
  // Collapse parts into one mesh per material: a full rifle becomes ~8 draw calls.
  mergeGroup(group);
  group.userData.weaponId = id;
  group.userData.muzzle = muzzle.clone();
  group.userData.variant = variant;
  if (variant === 'view') {
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = false;
        m.receiveShadow = false;
        m.frustumCulled = false;
      }
    });
  }
  return { group, muzzle };
}

// ---------------------------------------------------------------------------
// Third-person armored soldier
// ---------------------------------------------------------------------------

export interface PoseInput {
  alive: boolean;
  movingSpeed: number;
  firing: number;
  reloading: boolean;
  vehicleId: string | null;
  time: number;
  pitch?: number;
  crouching?: boolean;
  sprinting?: boolean;
}

const SHIELD_BASE: V3 = [0.66, 1.08, 0.6];

export class PlayerModel {
  root = new THREE.Group();
  body = new THREE.Group();
  head = new THREE.Group();
  armL = new THREE.Group();
  armR = new THREE.Group();
  legL = new THREE.Group();
  legR = new THREE.Group();
  weaponMount = new THREE.Group();
  shieldBubble: THREE.Mesh;
  accentMat: THREE.MeshStandardMaterial;
  teamMat: THREE.MeshStandardMaterial;
  teamGunMat: THREE.MeshStandardMaterial;
  team: Team;
  infected: boolean;
  operator: OperatorClass;
  labelEl: HTMLDivElement;
  nameEl: HTMLDivElement;
  nameCrestEl: HTMLSpanElement;
  nameTextEl: HTMLSpanElement;
  private nameEmblemKey = '';
  private nameTextValue = '';
  shieldBarEl: HTMLDivElement;
  healthBarEl: HTMLDivElement;
  private weaponId: WeaponId | null = null;
  private walkPhase = 0;
  private deathLerp = 0;
  private wasAlive = true;
  private flash = 0;
  private lastShieldPct = -1;
  private lastHealthPct = -1;
  private shieldBarTeam: Team | null = null;
  private labelShown = false;
  private labelEnemy: boolean | null = null;
  private labelX = Number.NaN;
  private labelY = Number.NaN;
  private labelScale = Number.NaN;
  private labelOpacity = Number.NaN;
  private shieldMat: THREE.MeshBasicMaterial;
  private readonly armBaseL: V3 = [0.68, 0.2, 0.62];
  private readonly armBaseR: V3 = [0.62, -0.14, -0.36];
  private readonly mountBase = new THREE.Vector3(0.11, 1.15, -0.47);

  constructor(private f: ModelFactory, look: PlayerLook, labelLayer: HTMLElement) {
    this.team = look.team;
    this.infected = look.infected;
    this.operator = look.operator ?? 'assault';
    this.accentMat = f.accent(look.color, 2.2);
    this.teamMat = f.teamMat(look.team, look.infected, false);
    this.teamGunMat = f.teamMat(look.team, look.infected, true);
    this.root.name = `player-${look.id}`;
    this.root.add(this.body);

    const op = this.operator;
    const camo = f.mat('camo');
    const apparel = f.mat('apparel');
    const urban = f.mat('urban');
    const olive = f.mat('olive');
    const tan = f.mat('tan');
    const steel = f.mat('steel');
    const rubber = f.mat('rubber');
    const undersuit = f.mat('undersuit');
    const polymer = f.mat('nozzle');
    const armorOlive = f.mat('armorOlive');
    const visorTint = f.mat('visorTint');
    const brass = f.mat('brass');
    const team = this.teamMat;
    const teamGun = this.teamGunMat;

    // Class-specific BDU fabrics: Ghost wears dark urban charcoal; Recon/Assault/Heavy wear field camo + ranger green.
    const trouserMat = op === 'breacher' ? urban : camo;
    const shirtMat = op === 'breacher' ? urban : op === 'recon' ? camo : apparel;
    const vestMat = op === 'breacher' ? polymer : op === 'heavy' ? armorOlive : olive;

    // ------------------------------------------------------------------
    // Legs (pivot at the hips, y = 0.98)
    // ------------------------------------------------------------------
    this.legL.position.set(-0.148, 0.98, 0);
    this.legR.position.set(0.148, 0.98, 0);
    for (const [leg, side] of [[this.legL, -1], [this.legR, 1]] as [THREE.Group, number][]) {
      // Combat trousers with a cargo pocket and bloused cuff.
      f.part(leg, 'sphere', trouserMat, [0, -0.01, 0], [0.096, 0.09, 0.102], undefined, false);
      cp(f, leg, trouserMat, [0, -0.24, 0.006], 0.18, 0.52);
      rb(f, leg, trouserMat, [side * 0.092, -0.275, 0.012], [0.055, 0.16, 0.135]);
      rb(f, leg, vestMat, [side * 0.118, -0.24, 0.012], [0.016, 0.055, 0.14], undefined, false);
      rb(f, leg, tan, [side * 0.098, -0.335, 0.012], [0.03, 0.022, 0.09], undefined, false);
      rb(f, leg, teamGun, [side * 0.121, -0.37, 0.012], [0.012, 0.045, 0.058], undefined, false);
      // Heavy Juggernaut laminated ballistic thigh armor plates.
      if (op === 'heavy') {
        rb(f, leg, armorOlive, [side * 0.078, -0.22, -0.068], [0.14, 0.24, 0.09], [0, side * 0.25, 0]);
        rb(f, leg, polymer, [side * 0.088, -0.22, -0.115], [0.09, 0.16, 0.025], [0, side * 0.25, 0], false);
      }
      // Coyote knee pad with a suede hard face.
      rb(f, leg, vestMat, [0, -0.455, -0.078], [0.15, 0.17, 0.11], [-0.08, 0, 0]);
      rb(f, leg, tan, [0, -0.45, -0.14], [0.105, 0.105, 0.034], [-0.08, 0, 0], false);
      rb(f, leg, rubber, [0, -0.455, -0.16], [0.075, 0.06, 0.012], [-0.08, 0, 0], false);
      // Lower leg, calf and bloused trouser cuff.
      cp(f, leg, trouserMat, [0, -0.665, 0.005], 0.15, 0.4);
      rb(f, leg, trouserMat, [0, -0.675, 0.05], [0.14, 0.25, 0.08], [0.04, 0, 0]);
      rb(f, leg, trouserMat, [0, -0.795, 0.005], [0.16, 0.085, 0.165], undefined, false);
      rb(f, leg, olive, [0, -0.79, 0.005], [0.168, 0.026, 0.172], undefined, false);
      // Coyote combat boot: suede upper, rubber toe rand and sole, laces.
      rb(f, leg, op === 'breacher' ? rubber : tan, [0, -0.875, -0.015], [0.155, 0.12, 0.235]);
      rb(f, leg, op === 'breacher' ? rubber : tan, [0, -0.895, -0.135], [0.15, 0.09, 0.115]);
      rb(f, leg, rubber, [0, -0.925, -0.14], [0.158, 0.055, 0.12]);
      rb(f, leg, op === 'breacher' ? rubber : tan, [0, -0.9, 0.075], [0.145, 0.12, 0.075]);
      rb(f, leg, rubber, [0, -0.958, -0.045], [0.17, 0.04, 0.30], undefined, false);
      rb(f, leg, olive, [0, -0.832, -0.115], [0.075, 0.012, 0.018], undefined, false);
      rb(f, leg, olive, [0, -0.855, -0.14], [0.075, 0.012, 0.018], undefined, false);
      rb(f, leg, rubber, [0, -0.812, 0.04], [0.15, 0.04, 0.12], undefined, false);
      if (side > 0) {
        // Right-thigh drop-leg holster and pistol grip.
        rb(f, leg, vestMat, [0.136, -0.385, 0.0], [0.045, 0.18, 0.12]);
        rb(f, leg, tan, [0.105, -0.315, 0.0], [0.04, 0.035, 0.15], undefined, false);
        rb(f, leg, polymer, [0.16, -0.36, -0.015], [0.024, 0.075, 0.05]);
        rb(f, leg, polymer, [0.164, -0.425, -0.02], [0.022, 0.11, 0.04], undefined, false);
      } else {
        // Left-calf tourniquet pouch.
        rb(f, leg, tan, [-0.086, -0.70, 0.02], [0.035, 0.09, 0.07]);
        rb(f, leg, olive, [-0.085, -0.66, 0.02], [0.04, 0.022, 0.075], undefined, false);
      }
      this.body.add(leg);
    }

    // ------------------------------------------------------------------
    // Torso: combat shirt, rigger belt, plate carrier, magazines, radio, pack
    // ------------------------------------------------------------------
    // Pelvis, belt, dump pouch and utility pouch.
    rb(f, this.body, trouserMat, [0, 1.0, 0], [0.4, 0.19, 0.26]);
    rb(f, this.body, shirtMat, [0, 1.085, 0.005], [0.405, 0.09, 0.265]);
    rb(f, this.body, vestMat, [0, 1.065, 0], [0.448, 0.06, 0.292]);
    rb(f, this.body, steel, [0, 1.065, -0.158], [0.065, 0.045, 0.025]);
    rb(f, this.body, tan, [-0.155, 1.025, 0.14], [0.115, 0.13, 0.08]);
    rb(f, this.body, olive, [-0.155, 1.075, 0.182], [0.12, 0.028, 0.035], undefined, false);
    rb(f, this.body, olive, [0.155, 1.025, 0.135], [0.105, 0.12, 0.075]);
    rb(f, this.body, tan, [0.155, 1.07, 0.176], [0.11, 0.026, 0.03], undefined, false);
    rb(f, this.body, teamGun, [0, 1.065, 0.15], [0.07, 0.03, 0.02], undefined, false);

    // Ranger-green combat shirt torso and shoulder yoke.
    cp(f, this.body, shirtMat, [0, 1.22, 0.01], 0.34, 0.28, undefined, false);
    rb(f, this.body, shirtMat, [0, 1.38, 0.01], [0.43, 0.35, 0.25]);
    rb(f, this.body, shirtMat, [0, 1.52, 0.01], [0.49, 0.11, 0.22]);

    // Plate carrier cummerbund, MOLLE webbing and front/back plate bags.
    const vestScale = op === 'heavy' ? 1.12 : 1.0;
    rb(f, this.body, vestMat, [-0.205 * vestScale, 1.31, 0.0], [0.078 * vestScale, 0.26, 0.27 * vestScale], [0, 0, 0.02]);
    rb(f, this.body, vestMat, [0.205 * vestScale, 1.31, 0.0], [0.078 * vestScale, 0.26, 0.27 * vestScale], [0, 0, -0.02]);
    for (const yy of [1.225, 1.295, 1.365]) {
      rb(f, this.body, vestMat, [-0.246 * vestScale, yy, 0.0], [0.014, 0.022, 0.235], undefined, false);
      rb(f, this.body, vestMat, [0.246 * vestScale, yy, 0.0], [0.014, 0.022, 0.235], undefined, false);
    }
    rb(f, this.body, vestMat, [0, 1.385, -0.135 * vestScale], [0.335 * vestScale, 0.345, 0.085 * vestScale]);
    rb(f, this.body, vestMat, [0, 1.405, 0.14 * vestScale], [0.34 * vestScale, 0.355, 0.085 * vestScale]);
    // Padded shoulder straps with front yoke tabs.
    for (const side of [-1, 1]) {
      rb(f, this.body, vestMat, [side * 0.135, 1.555, -0.01], [0.075, 0.055, 0.31], [0.02, 0, -side * 0.08]);
      rb(f, this.body, vestMat, [side * 0.14, 1.53, -0.118], [0.07, 0.06, 0.08], [0.35, 0, 0]);
    }
    // Left shoulder PTT with a matte dark switch.
    rb(f, this.body, polymer, [-0.145, 1.585, -0.085], [0.04, 0.026, 0.06]);
    rb(f, this.body, rubber, [-0.145, 1.602, -0.09], [0.013, 0.008, 0.013], undefined, false);

    // Admin pouch, team IR patch and three front magazine pouches.
    rb(f, this.body, tan, [0, 1.455, -0.188 * vestScale], [0.18, 0.095, 0.035]);
    rb(f, this.body, olive, [0, 1.487, -0.201 * vestScale], [0.185, 0.028, 0.025], undefined, false);
    rb(f, this.body, team, [-0.095, 1.455, -0.21 * vestScale], [0.075, 0.045, 0.014], undefined, false);
    rb(f, this.body, team, [-0.095, 1.455, -0.219 * vestScale], [0.014, 0.014, 0.008], undefined, false);
    for (const x of [-0.105, 0, 0.105]) {
      rb(f, this.body, op === 'breacher' ? polymer : tan, [x, 1.245, -0.196 * vestScale], [0.09, 0.165, 0.065]);
      rb(f, this.body, olive, [x, 1.317, -0.224 * vestScale], [0.088, 0.036, 0.026], undefined, false);
      rb(f, this.body, polymer, [x, 1.332, -0.197 * vestScale], [0.06, 0.036, 0.04], undefined, false);
    }

    // Class-specific torso combat rigging.
    if (op === 'heavy') {
      // Ballistic collar/throat guard, groin armor flap & heavy reinforced chest plate.
      rb(f, this.body, armorOlive, [0, 1.59, -0.085], [0.3, 0.11, 0.14], [0.22, 0, 0]);
      rb(f, this.body, armorOlive, [0, 1.59, 0.095], [0.32, 0.12, 0.12], [-0.18, 0, 0]);
      rb(f, this.body, armorOlive, [0, 1.03, -0.165], [0.22, 0.2, 0.055], [-0.08, 0, 0]);
      rb(f, this.body, polymer, [0, 1.03, -0.196], [0.16, 0.12, 0.018], [-0.08, 0, 0], false);
    } else if (op === 'recon') {
      // Draped sniper scrim/ghillie cape layers across upper shoulders and back.
      rb(f, this.body, olive, [0, 1.55, 0.12], [0.54, 0.08, 0.32], [-0.16, 0, 0]);
      rb(f, this.body, camo, [-0.18, 1.48, 0.22], [0.22, 0.24, 0.12], [0.18, 0.2, 0.14]);
      rb(f, this.body, camo, [0.18, 1.48, 0.22], [0.22, 0.24, 0.12], [0.18, -0.2, -0.14]);
      rb(f, this.body, tan, [0, 1.42, 0.26], [0.34, 0.22, 0.09], [0.14, 0, 0], false);
      // Chest laser rangefinder unit.
      rb(f, this.body, polymer, [0.09, 1.46, -0.215], [0.085, 0.055, 0.045], undefined, false);
      cylX(f, this.body, visorTint, 0.072, 1.46, -0.24, 0.014, 0.014, false);
      cylX(f, this.body, visorTint, 0.108, 1.46, -0.24, 0.014, 0.014, false);
    } else if (op === 'breacher') {
      // CQB chest shotgun-shell bandolier (visible brass bases & matte tan hulls).
      for (let i = 0; i < 5; i++) {
        const sx = -0.11 + i * 0.055;
        cylY(f, this.body, tan, sx, 1.455, -0.218, 0.012, 0.052, false);
        cylY(f, this.body, brass, sx, 1.483, -0.218, 0.013, 0.014, false);
      }
      // Breaching crowbar / Halligan entry tool strapped across rear pack.
      rb(f, this.body, steel, [0.02, 1.46, 0.375], [0.032, 0.56, 0.032], [0, 0, 0.42]);
      rb(f, this.body, polymer, [0.15, 1.69, 0.375], [0.085, 0.045, 0.045], [0, 0, 0.42], false);
    }

    // Right-waist tourniquet pouch.
    rb(f, this.body, tan, [0.165, 1.2, -0.158], [0.06, 0.115, 0.05]);
    rb(f, this.body, olive, [0.165, 1.25, -0.175], [0.065, 0.028, 0.035], undefined, false);
    // Left-cummerbund radio with whip antenna.
    rb(f, this.body, polymer, [-0.238 * vestScale, 1.33, 0.02], [0.055, 0.14, 0.095]);
    rb(f, this.body, olive, [-0.241 * vestScale, 1.391, 0.02], [0.062, 0.035, 0.10], undefined, false);
    cylY(f, this.body, polymer, -0.241 * vestScale, 1.54, 0.075, 0.008, 0.24, false);
    rb(f, this.body, rubber, [-0.241 * vestScale, 1.416, -0.03], [0.022, 0.018, 0.012], undefined, false);

    // Assault pack with outer pocket, compression straps, team patch and hydration tube.
    rb(f, this.body, vestMat, [0, 1.37, 0.26], [0.29, 0.36, 0.16]);
    rb(f, this.body, trouserMat, [0, 1.535, 0.26], [0.28, 0.10, 0.17]);
    rb(f, this.body, tan, [0, 1.37, 0.345], [0.23, 0.13, 0.045]);
    rb(f, this.body, olive, [0, 1.452, 0.35], [0.235, 0.03, 0.04], undefined, false);
    rb(f, this.body, polymer, [0, 1.385, 0.372], [0.12, 0.012, 0.012], undefined, false);
    rb(f, this.body, rubber, [-0.09, 1.39, 0.372], [0.02, 0.25, 0.012], undefined, false);
    rb(f, this.body, rubber, [0.09, 1.39, 0.372], [0.02, 0.25, 0.012], undefined, false);
    rb(f, this.body, team, [0, 1.505, 0.348], [0.085, 0.048, 0.012], undefined, false);
    // Over-the-shoulder hydration tube bridge: joins the pack outlet to the chest bite valve.
    rb(f, this.body, polymer, [0.135, 1.588, -0.005], [0.016, 0.016, 0.36], undefined, false);
    rb(f, this.body, polymer, [0.135, 1.56, 0.15], [0.016, 0.11, 0.016], undefined, false);
    rb(f, this.body, polymer, [0.135, 1.48, -0.16], [0.016, 0.21, 0.016], [-0.18, 0, 0], false);

    // Collar and neck gaiter.
    cp(f, this.body, undersuit, [0, 1.615, 0], 0.155, 0.15, undefined, false);
    rb(f, this.body, shirtMat, [0, 1.575, 0.01], [0.235, 0.07, 0.21]);

    // ------------------------------------------------------------------
    // Head / helmet (built at a 0.6 scale for human proportions)
    // ------------------------------------------------------------------
    this.head.position.set(0, 1.72, 0);
    const hg = new THREE.Group();
    hg.scale.setScalar(0.6);
    this.head.add(hg);
    // Balaclava head and neck gaiter.
    f.part(hg, 'sphere', undersuit, [0, 0.035, 0.005], [0.215, 0.235, 0.24]);
    rb(f, hg, undersuit, [0, -0.055, -0.13], [0.15, 0.13, 0.14]);
    rb(f, hg, undersuit, [0, -0.125, 0.0], [0.15, 0.10, 0.15], undefined, false);
    // High-cut ballistic helmet with cover, rails, NVG shroud and team band.
    const helmetMat = op === 'breacher' ? polymer : op === 'heavy' ? armorOlive : camo;
    f.part(hg, 'sphere', helmetMat, [0, 0.105, 0.02], [0.25, 0.185, 0.265]);
    rb(f, hg, helmetMat, [0, 0.17, -0.185], [0.205, 0.072, 0.125], [0.3, 0, 0]);
    rb(f, hg, olive, [-0.225, 0.075, 0.015], [0.042, 0.075, 0.22], [0, 0, -0.06]);
    rb(f, hg, olive, [0.225, 0.075, 0.015], [0.042, 0.075, 0.22], [0, 0, 0.06]);
    rb(f, hg, polymer, [0, 0.18, -0.245], [0.085, 0.08, 0.05], [0.16, 0, 0]);
    rb(f, hg, tan, [0, 0.207, -0.274], [0.055, 0.042, 0.036], [0.3, 0, 0], false);
    rb(f, hg, team, [0, 0.062, 0.278], [0.15, 0.033, 0.022], undefined, false);
    rb(f, hg, team, [-0.237, 0.06, 0.145], [0.02, 0.033, 0.105], undefined, false);
    rb(f, hg, team, [0.237, 0.06, 0.145], [0.02, 0.033, 0.105], undefined, false);
    // Rear counterweight pouch and battery box.
    rb(f, hg, olive, [0, 0.105, 0.272], [0.13, 0.11, 0.045], undefined, false);
    rb(f, hg, polymer, [0, 0.11, 0.30], [0.065, 0.05, 0.018], undefined, false);
    rb(f, hg, rubber, [0.075, 0.105, 0.335], [0.014, 0.014, 0.012], undefined, false);
    // Ballistic goggles: dark wrap lens, polymer brow/nose frame and retention strap.
    rb(f, hg, rubber, [0, 0.047, -0.222], [0.175, 0.05, 0.05], [0.06, 0, 0], false);
    rb(f, hg, rubber, [-0.098, 0.045, -0.185], [0.062, 0.046, 0.072], [0.06, 0, -0.62], false);
    rb(f, hg, rubber, [0.098, 0.045, -0.185], [0.062, 0.046, 0.072], [0.06, 0, 0.62], false);
    rb(f, hg, polymer, [0, 0.079, -0.226], [0.18, 0.016, 0.04], [0.06, 0, 0], false);
    rb(f, hg, polymer, [0, -0.008, -0.228], [0.125, 0.022, 0.036], [0.06, 0, 0], false);
    rb(f, hg, rubber, [-0.2, 0.055, 0.03], [0.022, 0.034, 0.14], undefined, false);
    rb(f, hg, rubber, [0.2, 0.055, 0.03], [0.022, 0.034, 0.14], undefined, false);
    rb(f, hg, rubber, [0, 0.05, 0.22], [0.19, 0.03, 0.022], undefined, false);
    // Electronic ear protection and boom microphone.
    rb(f, hg, olive, [-0.205, -0.035, 0.005], [0.075, 0.115, 0.115]);
    rb(f, hg, olive, [0.205, -0.035, 0.005], [0.075, 0.115, 0.115]);
    rb(f, hg, rubber, [-0.242, -0.035, 0.005], [0.02, 0.078, 0.078], undefined, false);
    rb(f, hg, rubber, [0.242, -0.035, 0.005], [0.02, 0.078, 0.078], undefined, false);
    rb(f, hg, rubber, [0.145, -0.06, -0.11], [0.016, 0.016, 0.15], [0, 0.55, 0.12], false);
    f.part(hg, 'sphere', rubber, [0.085, -0.085, -0.195], [0.024, 0.026, 0.03], undefined, false);

    // Operator-class headgear signatures.
    if (op === 'assault') {
      // Vanguard GPNVG-18 panoramic quad-tube night vision goggles flipped ready on brow.
      rb(f, hg, tan, [0, 0.245, -0.305], [0.28, 0.042, 0.05], [0.22, 0, 0], false);
      for (const nx of [-0.115, -0.042, 0.042, 0.115]) {
        cylX(f, hg, tan, nx, 0.228, -0.355, 0.026, 0.115, false);
        cylX(f, hg, visorTint, nx, 0.228, -0.415, 0.021, 0.016, false);
      }
    } else if (op === 'recon') {
      // Spectre draped sniper hood and camo foliage scrim over helmet crown and sides.
      f.part(hg, 'sphere', olive, [0, 0.14, 0.03], [0.285, 0.205, 0.295]);
      rb(f, hg, camo, [0, 0.24, -0.16], [0.24, 0.06, 0.18], [0.26, 0, 0]);
      rb(f, hg, camo, [-0.25, 0.02, 0.02], [0.07, 0.26, 0.26], [0, 0, -0.14]);
      rb(f, hg, camo, [0.25, 0.02, 0.02], [0.07, 0.26, 0.26], [0, 0, 0.14]);
      rb(f, hg, tan, [0, 0.12, 0.26], [0.3, 0.24, 0.11], [-0.16, 0, 0], false);
    } else if (op === 'heavy') {
      // Juggernaut Altyn-style heavy titanium ballistic face shield with narrow armored slit.
      rb(f, hg, armorOlive, [0, 0.01, -0.248], [0.3, 0.24, 0.085], [0.05, 0, 0]);
      rb(f, hg, armorOlive, [-0.18, 0.02, -0.165], [0.09, 0.23, 0.14], [0, -0.42, 0]);
      rb(f, hg, armorOlive, [0.18, 0.02, -0.165], [0.09, 0.23, 0.14], [0, 0.42, 0]);
      rb(f, hg, visorTint, [0, 0.05, -0.292], [0.21, 0.052, 0.016], [0.05, 0, 0], false);
      rb(f, hg, polymer, [0, 0.088, -0.295], [0.23, 0.022, 0.024], [0.05, 0, 0], false);
    } else if (op === 'breacher') {
      // Ghost twin-canister CBRN tactical gas mask + dual-tube NVG mount.
      rb(f, hg, rubber, [0, -0.05, -0.235], [0.165, 0.13, 0.09], [0.14, 0, 0], false);
      cylX(f, hg, polymer, 0, -0.075, -0.285, 0.036, 0.032, false);
      cylX(f, hg, polymer, -0.11, -0.085, -0.245, 0.048, 0.07, false);
      cylX(f, hg, polymer, 0.11, -0.085, -0.245, 0.048, 0.07, false);
      rb(f, hg, visorTint, [0, 0.045, -0.252], [0.185, 0.068, 0.025], [0.04, 0, 0], false);
      for (const nx of [-0.048, 0.048]) {
        cylX(f, hg, polymer, nx, 0.235, -0.34, 0.026, 0.1, false);
        cylX(f, hg, visorTint, nx, 0.235, -0.392, 0.02, 0.014, false);
      }
    }

    mergeGroup(hg);
    this.body.add(this.head);

    // ------------------------------------------------------------------
    // Shoulders and arms
    // ------------------------------------------------------------------
    for (const [arm, side] of [[this.armL, -1], [this.armR, 1]] as [THREE.Group, number][]) {
      arm.position.set(side * (op === 'heavy' ? 0.39 : 0.355), 1.5, 0);
      // Combat-shirt shoulder and upper sleeve with a team armband.
      f.part(arm, 'sphere', shirtMat, [side * 0.012, 0.005, 0], [0.115, 0.108, 0.128]);
      cp(f, arm, shirtMat, [0, -0.17, 0.0], 0.138, 0.33);
      cylY(f, arm, team, 0, -0.105, 0, 0.072, 0.055, false);
      if (op === 'heavy') {
        // Heavy laminated ballistic shoulder pauldrons.
        rb(f, arm, armorOlive, [side * 0.052, -0.045, 0.0], [0.135, 0.2, 0.22], [0, 0, side * -0.16]);
        rb(f, arm, polymer, [side * 0.112, -0.05, 0.0], [0.032, 0.13, 0.15], [0, 0, side * -0.16], false);
      }
      if (side > 0) {
        // Subdued US flag patch on the right shoulder (stars toward the front).
        rb(f, arm, tan, [0.076, -0.175, 0.0], [0.014, 0.085, 0.065], undefined, false);
        for (const yy of [-0.153, -0.176, -0.199]) {
          rb(f, arm, olive, [0.085, yy, 0.002], [0.006, 0.013, 0.061], undefined, false);
        }
        rb(f, arm, undersuit, [0.09, -0.146, -0.017], [0.005, 0.028, 0.03], undefined, false);
      } else {
        // Team IR patch on the left shoulder with a subdued matte IR tab.
        rb(f, arm, team, [-0.076, -0.175, 0.0], [0.014, 0.07, 0.06], undefined, false);
        rb(f, arm, olive, [-0.085, -0.175, 0.0], [0.006, 0.018, 0.018], undefined, false);
      }
      // Sleeve elbow with a soft elbow pad.
      f.part(arm, 'sphere', shirtMat, [0, -0.325, 0.01], [0.058, 0.055, 0.062]);
      rb(f, arm, vestMat, [0, -0.325, 0.054], [0.10, 0.10, 0.06]);
      // Forearm sleeve and glove cuff.
      cp(f, arm, shirtMat, [0, -0.49, 0.0], 0.132, 0.33);
      rb(f, arm, tan, [0, -0.61, -0.005], [0.108, 0.075, 0.115], undefined, false);
      rb(f, arm, olive, [0, -0.635, -0.005], [0.115, 0.024, 0.12], undefined, false);
      if (side < 0) {
        // Left-wrist watch.
        rb(f, arm, polymer, [-0.068, -0.565, 0.0], [0.022, 0.045, 0.07], undefined, false);
        rb(f, arm, rubber, [-0.08, -0.565, -0.012], [0.01, 0.038, 0.04], undefined, false);
      }
      // Coyote tactical glove with padded back and rubber grip fingers.
      f.part(arm, 'sphere', op === 'breacher' ? rubber : tan, [0, -0.655, -0.012], [0.06, 0.066, 0.076]);
      rb(f, arm, olive, [0, -0.638, -0.055], [0.078, 0.05, 0.05]);
      rb(f, arm, rubber, [0, -0.66, -0.074], [0.072, 0.028, 0.022], undefined, false);
      rb(f, arm, rubber, [side * -0.028, -0.67, -0.04], [0.036, 0.052, 0.055], undefined, false);
      this.body.add(arm);
    }
    this.armL.rotation.set(this.armBaseL[0], this.armBaseL[1], this.armBaseL[2]);
    this.armR.rotation.set(this.armBaseR[0], this.armBaseR[1], this.armBaseR[2]);

    // Weapon mount.
    this.weaponMount.position.copy(this.mountBase);
    this.body.add(this.weaponMount);

    // Shield flare bubble (hidden until hit).
    this.shieldMat = new THREE.MeshBasicMaterial({
      color: TEAM_COLORS[look.team],
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      wireframe: true,
    });
    this.shieldBubble = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), this.shieldMat);
    f.extraGeos.push(this.shieldBubble.geometry as THREE.BufferGeometry);
    f.extraMats.push(this.shieldMat);
    this.shieldBubble.position.set(0, 1.02, 0);
    this.shieldBubble.scale.set(SHIELD_BASE[0], SHIELD_BASE[1], SHIELD_BASE[2]);
    this.shieldBubble.visible = false;
    this.shieldBubble.renderOrder = 6;
    this.root.add(this.shieldBubble);

    // Merge each animated group per material so a soldier costs ~40 draw calls instead of ~150.
    mergeGroup(this.legL);
    mergeGroup(this.legR);
    mergeGroup(this.head);
    mergeGroup(this.armL);
    mergeGroup(this.armR);
    mergeGroup(this.body);

    // Keep shadow-pass draws low: only the bulk cloth and armor pieces cast shadows.
    // Tiny straps, radios, gloves, pouches, optics and the shield bubble stay out.
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow =
        mesh.castShadow &&
        (mesh.material === camo ||
          mesh.material === apparel ||
          mesh.material === olive ||
          mesh.material === tan ||
          mesh.material === urban ||
          mesh.material === armorOlive);
    });

    // Tag accent/team meshes so live look changes (infection, profile edits) recolour them.
    this.bindSlots();

    // DOM nameplate.
    this.labelEl = document.createElement('div');
    this.labelEl.className = 'bu-nameplate';
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'bu-np-name';
    this.nameCrestEl = document.createElement('span');
    this.nameCrestEl.className = 'bu-np-emblem';
    this.nameTextEl = document.createElement('span');
    this.nameTextEl.className = 'bu-np-name-text';
    this.nameEl.append(this.nameCrestEl, this.nameTextEl);
    this.renderName(look);
    const bars = document.createElement('div');
    bars.className = 'bu-np-bars';
    const sbar = document.createElement('div');
    sbar.className = 'bu-np-bar bu-np-shield';
    this.shieldBarEl = document.createElement('div');
    this.shieldBarEl.className = 'bu-np-fill';
    sbar.appendChild(this.shieldBarEl);
    const hbar = document.createElement('div');
    hbar.className = 'bu-np-bar bu-np-health';
    this.healthBarEl = document.createElement('div');
    this.healthBarEl.className = 'bu-np-fill';
    hbar.appendChild(this.healthBarEl);
    bars.appendChild(sbar);
    bars.appendChild(hbar);
    const arrow = document.createElement('div');
    arrow.className = 'bu-np-arrow';
    arrow.textContent = '▼';
    this.labelEl.appendChild(this.nameEl);
    this.labelEl.appendChild(bars);
    this.labelEl.appendChild(arrow);
    this.labelEl.dataset.team = look.team;
    this.shieldBarEl.style.background = TEAM_COLORS[look.team];
    this.shieldBarTeam = look.team;
    labelLayer.appendChild(this.labelEl);
  }

  private bindSlots(): void {
    this.body.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (m.material === this.teamMat) m.userData.matSlot = 'team';
      else if (m.material === this.teamGunMat) m.userData.matSlot = 'teamGun';
      else if (m.material === this.accentMat) m.userData.matSlot = 'accent';
    });
  }

  private refreshSlots(): void {
    this.body.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const slot = m.userData.matSlot as string | undefined;
      if (slot === 'team') m.material = this.teamMat;
      else if (slot === 'teamGun') m.material = this.teamGunMat;
      else if (slot === 'accent') m.material = this.accentMat;
    });
  }

  private renderName(look: PlayerLook): void {
    if (look.emblem !== this.nameEmblemKey) {
      this.nameEmblemKey = look.emblem;
      this.nameCrestEl.innerHTML = look.emblem ? emblemSvg(look.emblem, 'bu-np-emblem-svg') : '';
      this.nameCrestEl.style.display = look.emblem ? '' : 'none';
    }
    if (look.name !== this.nameTextValue) {
      this.nameTextValue = look.name;
      this.nameTextEl.textContent = look.name;
    }
  }

  setLook(look: PlayerLook): void {
    let changed = false;
    const teamChanged = look.team !== this.team;
    if (teamChanged || look.infected !== this.infected) {
      this.team = look.team;
      this.infected = look.infected;
      this.teamMat = this.f.teamMat(look.team, look.infected, false);
      this.teamGunMat = this.f.teamMat(look.team, look.infected, true);
      this.shieldMat.color.set(look.infected ? INFECTION_TEAM_COLORS[look.team] : TEAM_COLORS[look.team]);
      changed = true;
    }
    const next = this.f.accent(look.color, 2.2);
    if (next !== this.accentMat) {
      this.accentMat = next;
      changed = true;
    }
    if (changed) this.refreshSlots();
    if (teamChanged) {
      this.shieldBarTeam = this.team;
      this.shieldBarEl.style.background = TEAM_COLORS[this.team];
    }
    this.renderName(look);
    this.labelEl.dataset.team = look.team;
  }

  setWeapon(id: WeaponId | null): void {
    if (id === this.weaponId) return;
    this.weaponId = id;
    disposeModelGeometry(this.weaponMount);
    this.weaponMount.clear();
    if (!id) return;
    const w = createWeaponModel(this.f, id, 'world').group;
    w.scale.setScalar(0.72);
    w.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
    });
    this.weaponMount.add(w);
  }

  flashShield(): void {
    this.flash = 1;
    this.shieldBubble.visible = true;
  }

  setDeadPoseInstant(dead: boolean): void {
    this.deathLerp = dead ? 1 : 0;
    this.wasAlive = !dead;
    this.root.rotation.x = dead ? -Math.PI / 2 : 0;
    this.body.position.y = dead ? 0.28 : 0;
    this.body.rotation.x = 0;
  }

  update(dt: number, pose: PoseInput, health: number, maxShield: number, shield: number): void {
    if (!pose.alive) {
      this.deathLerp = Math.min(1, this.deathLerp + dt * 4);
      this.wasAlive = false;
      this.root.rotation.x = (-Math.PI / 2) * this.easeOut(this.deathLerp);
      this.body.position.y = 0.24 * this.deathLerp;
      this.body.rotation.x = 0;
      this.shieldBubble.visible = false;
      this.weaponMount.visible = false;
      return;
    }
    if (!this.wasAlive) {
      this.wasAlive = true;
      this.deathLerp = 0;
      this.root.rotation.x = 0;
      this.body.position.y = 0;
      this.body.rotation.x = 0;
      this.weaponMount.visible = true;
    }
    this.deathLerp = 0;
    this.root.rotation.x = 0;
    this.weaponMount.visible = !pose.vehicleId;

    // Articulated walk / sprint / crouch cycle.
    const crouching = Boolean(pose.crouching);
    const sprinting = Boolean(pose.sprinting) && !crouching;
    const moving = Math.min(1, pose.movingSpeed / 5.5);
    const strideScale = sprinting ? 1.24 : crouching ? 0.72 : 1.0;
    this.walkPhase += dt * (5.2 + pose.movingSpeed * 1.15) * strideScale * (moving > 0.05 ? 1 : 0);
    const sw = Math.sin(this.walkPhase) * (sprinting ? 0.76 : 0.6) * moving;
    const crouchHip = crouching ? 0.34 : 0;
    this.legL.rotation.x = sw + crouchHip;
    this.legR.rotation.x = -sw + crouchHip;
    const crouchDrop = crouching ? -0.32 : 0;
    this.body.position.y = crouchDrop + Math.abs(Math.sin(this.walkPhase)) * (sprinting ? 0.055 : 0.042) * moving;
    this.body.rotation.x = crouching ? 0.14 : sprinting && moving > 0.35 ? 0.1 : 0;
    const sprintArm = sprinting && moving > 0.35 ? 0.14 : 0;
    this.armL.rotation.set(
      this.armBaseL[0] + Math.sin(this.walkPhase + Math.PI) * 0.06 * moving + sprintArm * 0.6,
      this.armBaseL[1],
      this.armBaseL[2],
    );
    this.armR.rotation.set(
      this.armBaseR[0] + Math.sin(this.walkPhase) * 0.04 * moving - sprintArm * 0.5,
      this.armBaseR[1],
      this.armBaseR[2],
    );
    const lookPitch = pose.pitch !== undefined ? Math.max(-0.55, Math.min(0.55, pose.pitch * 0.65)) : 0;
    this.head.rotation.x = lookPitch + Math.sin(pose.time * 0.9) * 0.016 - this.body.rotation.x * 0.5;
    this.head.rotation.y = Math.sin(this.walkPhase * 0.5) * 0.03 * moving;

    // Reload dip, sprint cant, and recoil.
    const recoil = pose.firing;
    const sprintCant = sprinting && moving > 0.45 && !pose.reloading ? 1 : 0;
    this.weaponMount.position.set(
      this.mountBase.x - sprintCant * 0.05,
      this.mountBase.y - (pose.reloading ? 0.075 + 0.035 * Math.abs(Math.sin(pose.time * 5)) : sprintCant * 0.045),
      this.mountBase.z + recoil * 0.07,
    );
    this.weaponMount.rotation.set(
      recoil * 0.16 - (pose.reloading ? -0.35 : 0) + lookPitch * 0.55 - sprintCant * 0.14,
      sprintCant * 0.42,
      pose.reloading ? 0.38 : -sprintCant * 0.22,
    );

    // Idle breathing.
    this.body.position.y += Math.sin(pose.time * 1.8) * 0.008 * (1 - moving * 0.5);

    // Shield flare.
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 5.5);
      this.shieldBubble.visible = true;
      this.shieldMat.opacity = this.flash * 0.55;
      const s = 1 + (1 - this.flash) * 0.12;
      this.shieldBubble.scale.set(SHIELD_BASE[0] * s, SHIELD_BASE[1] * s, SHIELD_BASE[2] * s);
    } else if (this.shieldBubble.visible) {
      this.shieldBubble.visible = false;
    }

    // Nameplate bars: skip unchanged width/colour writes so DOM style work stays low.
    const sp = maxShield > 0 ? Math.max(0, Math.min(1, shield / maxShield)) : 0;
    const hp = Math.max(0, Math.min(1, health / 70));
    const spPct = Math.round(sp * 100);
    const hpPct = Math.round(hp * 100);
    if (spPct !== this.lastShieldPct) {
      this.lastShieldPct = spPct;
      this.shieldBarEl.style.width = `${spPct}%`;
    }
    if (hpPct !== this.lastHealthPct) {
      this.lastHealthPct = hpPct;
      this.healthBarEl.style.width = `${hpPct}%`;
    }
    if (this.shieldBarTeam !== this.team) {
      this.shieldBarTeam = this.team;
      this.shieldBarEl.style.background = TEAM_COLORS[this.team];
    }
  }

  updateLabel(
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    x: number,
    y: number,
    z: number,
    alive: boolean,
    localTeam: Team,
    enemy: boolean,
  ): void {
    const el = this.labelEl;
    if (!alive) {
      if (this.labelShown) {
        el.style.display = 'none';
        this.labelShown = false;
      }
      return;
    }
    if (this.labelEnemy !== enemy) {
      this.labelEnemy = enemy;
      el.classList.toggle('enemy', enemy);
      el.classList.toggle('ally', !enemy);
    }
    void localTeam;
    _v.set(x, y + 2.12, z);
    const dx = x - camera.position.x;
    const dy = y + 1.3 - camera.position.y;
    const dz = z - camera.position.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 62) {
      if (this.labelShown) {
        el.style.display = 'none';
        this.labelShown = false;
      }
      return;
    }
    camera.getWorldDirection(_camDir);
    _to.copy(_v).sub(camera.position);
    if (_to.dot(_camDir) <= 0) {
      if (this.labelShown) {
        el.style.display = 'none';
        this.labelShown = false;
      }
      return;
    }
    _v.project(camera);
    if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.08 || Math.abs(_v.y) > 1.12) {
      if (this.labelShown) {
        el.style.display = 'none';
        this.labelShown = false;
      }
      return;
    }
    const sx = (_v.x * 0.5 + 0.5) * width;
    const sy = (-_v.y * 0.5 + 0.5) * height;
    const scale = Math.max(0.72, Math.min(1.05, 1.12 - dist / 140));
    const opacity = dist > 50 ? Math.max(0.35, 1 - (dist - 50) / 16) : 1;
    const tx = Math.round(sx * 10);
    const ty = Math.round(sy * 10);
    const sc = Math.round(scale * 1000);
    const op = Math.round(opacity * 100);
    if (!this.labelShown) {
      el.style.display = 'flex';
      this.labelShown = true;
    }
    if (tx !== this.labelX || ty !== this.labelY || sc !== this.labelScale) {
      this.labelX = tx;
      this.labelY = ty;
      this.labelScale = sc;
      el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
    }
    if (op !== this.labelOpacity) {
      this.labelOpacity = op;
      el.style.opacity = opacity === 1 ? '1' : String(opacity);
    }
  }

  dispose(): void {
    this.labelEl.remove();
    disposeModelGeometry(this.body);
    disposeModelGeometry(this.shieldBubble);
    this.root.removeFromParent();
  }

  private easeOut(t: number): number {
    return 1 - (1 - t) * (1 - t) * (1 - t);
  }
}

const _v = new THREE.Vector3();
const _to = new THREE.Vector3();
const _camDir = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Raider vehicle
// ---------------------------------------------------------------------------

let scorchAlphaTex: THREE.CanvasTexture | null = null;

/** Soft-edged soot blotch alpha map shared by every vehicle scorch overlay. */
function scorchAlphaMap(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (scorchAlphaTex) return scorchAlphaTex;
  try {
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, size, size);
    const rng = seededRandom(0x5c07c4);
    // White soft blotches in the red channel; dark gaps break up the soot edge.
    for (let i = 0; i < 9; i++) {
      const cx = 16 + rng() * 32;
      const cy = 16 + rng() * 32;
      const r = 10 + rng() * 16;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(255,255,255,${0.65 + rng() * 0.3})`);
      g.addColorStop(0.6, 'rgba(255,255,255,0.4)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    scorchAlphaTex = new THREE.CanvasTexture(canvas);
    scorchAlphaTex.colorSpace = THREE.NoColorSpace;
    scorchAlphaTex.wrapS = THREE.ClampToEdgeWrapping;
    scorchAlphaTex.wrapT = THREE.ClampToEdgeWrapping;
    scorchAlphaTex.needsUpdate = true;
    return scorchAlphaTex;
  } catch {
    return null;
  }
}

/**
 * Adds per-vehicle soot and ember decals after static merging. The engine fades
 * opacity in as hull HP drops below 50%, so every vehicle keeps its own scorch state.
 */
function createVehicleScorch(
  f: ModelFactory,
  group: THREE.Group,
  kind: 'raider' | 'goliath' | 'prowler' | 'skybike',
): { group: THREE.Group; mats: { soot: THREE.MeshBasicMaterial; ember: THREE.MeshBasicMaterial } } {
  const overlay = new THREE.Group();
  overlay.name = `scorch-${kind}`;
  overlay.visible = false;
  const alpha = scorchAlphaMap();
  const soot = new THREE.MeshBasicMaterial({
    color: '#0b0907',
    alphaMap: alpha,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const ember = new THREE.MeshBasicMaterial({
    color: '#ff7a2a',
    alphaMap: alpha,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  f.extraMats.push(soot, ember);
  const add = (mat: THREE.MeshBasicMaterial, pos: V3, scale: [number, number], rot: V3): THREE.Mesh => {
    const mesh = new THREE.Mesh(f.geo('plane'), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.scale.set(scale[0], scale[1], 1);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 3;
    overlay.add(mesh);
    return mesh;
  };
  const UP: V3 = [-Math.PI / 2, 0, 0];
  const SIDE_R: V3 = [0, Math.PI / 2, 0];
  const SIDE_L: V3 = [0, -Math.PI / 2, 0];
  if (kind === 'raider') {
    add(soot, [0.25, 1.145, 1.05], [1.15, 0.9], [-Math.PI / 2, 0, 0.2]);
    add(soot, [-0.35, 1.165, -0.85], [0.85, 0.62], [-Math.PI / 2, 0, -0.3]);
    add(soot, [0.77, 0.9, 0.35], [1.5, 0.42], SIDE_R);
    add(soot, [-0.77, 0.92, 0.15], [1.1, 0.36], SIDE_L);
    add(ember, [0.1, 1.16, 0.95], [0.55, 0.45], [-Math.PI / 2, 0, 0.4]);
    add(ember, [-0.15, 1.15, 1.25], [0.32, 0.28], [-Math.PI / 2, 0, -0.2]);
  } else if (kind === 'goliath') {
    add(soot, [0.45, 1.365, 0.65], [1.8, 1.6], [-Math.PI / 2, 0, 0.1]);
    add(soot, [0.2, 1.39, -1.15], [1.1, 0.7], [-Math.PI / 2, 0, -0.2]);
    add(soot, [1.185, 1.05, 0.25], [2.6, 0.62], SIDE_R);
    add(soot, [-1.185, 1.05, 0.1], [1.8, 0.5], SIDE_L);
    add(ember, [0.6, 1.38, 1.35], [0.9, 0.7], [-Math.PI / 2, 0, 0.3]);
    add(ember, [-0.7, 1.38, 0.2], [0.5, 0.6], [-Math.PI / 2, 0, -0.4]);
  } else if (kind === 'prowler') {
    add(soot, [0.2, 0.995, 0.15], [0.9, 1.25], [-Math.PI / 2, 0, 0.15]);
    add(soot, [0.1, 0.985, -1.0], [0.85, 0.62], [-Math.PI / 2, 0, -0.25]);
    add(soot, [0.68, 0.82, 0.05], [1.4, 0.3], SIDE_R);
    add(soot, [-0.68, 0.84, -0.2], [0.9, 0.28], SIDE_L);
    add(ember, [0.2, 1.0, 0.55], [0.44, 0.4], [-Math.PI / 2, 0, 0.2]);
  } else {
    add(soot, [0.08, 1.1, 0.1], [0.62, 1.0], UP);
    add(soot, [0, 1.02, -1.0], [0.5, 0.45], UP);
    add(soot, [0.3, 0.9, 0.05], [1.05, 0.28], SIDE_R);
    add(soot, [-0.3, 0.9, 0.05], [1.05, 0.28], SIDE_L);
    add(ember, [0, 1.12, 0.45], [0.36, 0.5], UP);
  }
  group.add(overlay);
  return { group: overlay, mats: { soot, ember } };
}

export interface RaiderModel {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  boostGlows: THREE.Mesh[];
  /** Independent turret pivot (tank main gun). */
  turret?: THREE.Object3D;
  rotors?: THREE.Object3D[];
  /** Rotating turret groups. Each group pivots at its mount; yaw turns, pitch tilts. */
  turrets?: THREE.Group[];
  /** Per-vehicle hull scorch decals (hidden until hull HP drops below 50%). */
  scorch?: THREE.Group;
  scorchMats?: { soot: THREE.MeshBasicMaterial; ember: THREE.MeshBasicMaterial };
}

export function createRaiderModel(f: ModelFactory): RaiderModel {
  const group = new THREE.Group();
  group.name = 'raider';
  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const light = f.mat('light');
  const steel = f.mat('steel');
  const rubber = f.mat('rubber');
  const nozzle = f.mat('nozzle');
  const armorOlive = f.mat('armorOlive');
  const armorSand = f.mat('armorSand');
  const olive = f.mat('olive');
  const tan = f.mat('tan');
  const visorTint = f.mat('visorTint');
  const amber = f.accent('#e09b3d', 0.9);
  const glowHeadlight = f.glow('#fff2d6', 1, false);
  const glowRed = f.glow('#ff3d2e', 1, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Armored V-hull chassis, desert/olive NATO body plating & heavy skid plates.
  R(armorOlive, [0, 0.88, 0.05], [1.52, 0.46, 3.04]);
  R(dark, [0, 0.62, 0.05], [1.28, 0.28, 2.68]);
  R(armorOlive, [0, 1.07, -0.95], [1.34, 0.22, 1.04], [0.06, 0, 0]);
  R(dark, [0, 1.0, -1.52], [1.52, 0.2, 0.22]);
  R(steel, [0, 0.82, -1.62], [1.68, 0.16, 0.16]);
  R(dark, [0, 0.86, -1.36], [1.28, 0.12, 0.52], [0.2, 0, 0]);
  // Armored hood intake louver, tie-downs and sand tactical stencil plate.
  R(dark, [0, 1.14, -0.95], [0.88, 0.06, 0.74], [0.06, 0, 0], false);
  for (let i = 0; i < 4; i++) R(armorSand, [0, 1.12, -1.26 + i * 0.075], [0.58, 0.032, 0.03], [0.06, 0, 0], false);
  R(armorSand, [0, 1.16, -0.68], [0.46, 0.018, 0.06], [0.06, 0, 0], false);

  // Rear armored cargo deck, spare wheel, jerry cans & recovery gear.
  R(armorOlive, [0, 1.22, 0.74], [1.14, 0.56, 0.94]);
  R(dark, [0, 1.505, 0.74], [0.94, 0.075, 0.8]);
  R(armorSand, [0, 1.47, 0.3], [1.12, 0.09, 0.14]);
  for (let i = 0; i < 3; i++) R(dark, [0.3, 1.44, 0.5 + i * 0.16], [0.36, 0.055, 0.06], undefined, false);
  R(olive, [-0.5, 1.5, 0.72], [0.035, 0.04, 0.62], undefined, false);
  R(olive, [0.5, 1.5, 0.72], [0.035, 0.04, 0.62], undefined, false);
  R(dark, [0, 1.1, 1.56], [1.44, 0.32, 0.14]);
  R(steel, [0, 1.3, 1.58], [1.52, 0.09, 0.12]);
  // Twin fuel jerry cans and stowage crate on rear deck.
  R(tan, [-0.44, 1.26, 1.16], [0.22, 0.36, 0.34]);
  R(tan, [-0.2, 1.26, 1.16], [0.22, 0.36, 0.34]);
  R(olive, [0.4, 1.24, 1.14], [0.44, 0.3, 0.46]);
  // Rear-mounted spare off-road tire on tailgate carrier.
  cylX(f, group, rubber, 0, 1.24, 1.72, 0.42, 0.24);
  cylX(f, group, dark, 0, 1.24, 1.73, 0.24, 0.26, false);

  // Heavy tubular roll cage and armored cab pillars.
  R(dark, [-0.5, 1.42, -0.22], [0.075, 0.62, 0.075], [-0.38, 0, 0]);
  R(dark, [0.5, 1.42, -0.22], [0.075, 0.62, 0.075], [-0.38, 0, 0]);
  R(armorOlive, [0, 1.7, -0.1], [1.14, 0.08, 0.12]);
  R(dark, [-0.5, 1.46, 0.98], [0.075, 0.62, 0.075], [0.28, 0, 0]);
  R(dark, [0.5, 1.46, 0.98], [0.075, 0.62, 0.075], [0.28, 0, 0]);
  R(armorOlive, [0, 1.77, 0.88], [1.14, 0.08, 0.09]);
  R(dark, [0, 1.75, 0.4], [0.075, 0.075, 0.92]);
  R(dark, [-0.5, 1.5, 0.36], [0.06, 0.055, 0.86]);
  R(dark, [0.5, 1.5, 0.36], [0.06, 0.055, 0.86]);
  // Armored split ballistic windshield.
  R(dark, [0, 1.68, -0.1], [1.06, 0.065, 0.095]);
  R(visorTint, [0, 1.42, -0.27], [0.92, 0.46, 0.045], [-0.38, 0, 0], false);
  R(dark, [0, 1.42, -0.29], [0.055, 0.46, 0.05], [-0.38, 0, 0], false);
  R(dark, [0, 1.18, -0.26], [0.98, 0.08, 0.12], [-0.38, 0, 0]);
  // Roof LED floodlight bar + whip comms antenna.
  R(dark, [0, 1.79, -0.08], [0.54, 0.065, 0.12]);
  for (const x of [-0.18, 0, 0.18]) R(glowHeadlight, [x, 1.79, -0.146], [0.12, 0.042, 0.03], undefined, false);
  cylY(f, group, nozzle, 0.44, 2.15, 1.06, 0.012, 0.9, false);
  f.part(group, 'sphere', amber, [0.44, 2.61, 1.06], [0.024, 0.024, 0.024], undefined, false);

  // Side armored rock sliders, fenders & coilover struts.
  for (const side of [-1, 1]) {
    R(dark, [side * 0.8, 0.78, 0.15], [0.14, 0.28, 2.22]);
    R(armorOlive, [side * 0.82, 1.02, 0.12], [0.11, 0.1, 2.22]);
    R(armorSand, [side * 0.878, 0.93, -0.1], [0.022, 0.05, 1.05], undefined, false);
    R(amber, [side * 0.878, 0.93, -1.2], [0.022, 0.035, 0.12], undefined, false);
    R(armorOlive, [side * 0.82, 0.82, 1.3], [0.16, 0.2, 0.42]);
    R(steel, [side * 0.78, 0.88, -0.72], [0.13, 0.09, 0.52]);
    // Heavy angular wheel-arch fenders.
    R(dark, [side * 1.0, 1.05, -1.06], [0.4, 0.12, 1.08]);
    R(dark, [side * 1.0, 1.05, 1.08], [0.4, 0.12, 1.08]);
    R(armorOlive, [side * 1.0, 1.12, -1.06], [0.32, 0.05, 0.68], undefined, false);
    R(armorOlive, [side * 1.0, 1.12, 1.08], [0.32, 0.05, 0.68], undefined, false);
    // Suspension coilover shock struts visible above wheels.
    cylY(f, group, steel, side * 0.74, 0.82, -1.06, 0.045, 0.48, false);
    cylY(f, group, steel, side * 0.74, 0.82, 1.08, 0.045, 0.48, false);
    // Steel step bars.
    R(steel, [side * 0.92, 0.46, 0.08], [0.12, 0.05, 1.06]);
  }

  // Front reinforced bull bar and recovery winch.
  cylY(f, group, steel, -0.56, 0.95, -1.65, 0.05, 0.74);
  cylY(f, group, steel, 0.56, 0.95, -1.65, 0.05, 0.74);
  cylXAxis(f, group, steel, 0, 1.3, -1.67, 0.045, 1.32);
  cylXAxis(f, group, dark, 0, 0.78, -1.67, 0.04, 1.24);
  for (const x of [-0.3, 0.3]) cylY(f, group, dark, x, 1.04, -1.67, 0.032, 0.5);
  cylXAxis(f, group, nozzle, 0, 0.95, -1.5, 0.075, 0.44);
  R(steel, [0, 0.95, -1.42], [0.38, 0.14, 0.1], undefined, false);

  // Turret ring stays bolted to the hull; the twin autocannon turret pivots above it
  // so a parked Raider can aim with the mouse.
  cylY(f, group, gun, 0, 1.42, -0.42, 0.3, 0.22);
  cylY(f, group, nozzle, 0, 1.55, -0.42, 0.22, 0.06, false);
  // Twin cannon turret: its own group pivots on the turret ring so parking lets it aim.
  const turret = new THREE.Group();
  turret.name = 'raider-turret';
  turret.position.set(0, 1.42, -0.42);
  turret.rotation.order = 'YXZ';
  const TR = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, turret, mat, pos, size, rot, shadows);
  // Armored twin autocannon housing with roof cover.
  TR(gun, [0, 0.18, -0.2], [0.58, 0.26, 0.46]);
  TR(dark, [0, 0.3, -0.18], [0.44, 0.06, 0.34]);
  TR(dark, [0, 0.16, -0.44], [0.46, 0.18, 0.1]);
  // Angled frontal ballistic shield plates flanking the barrels.
  TR(armorOlive, [-0.34, 0.24, -0.42], [0.24, 0.44, 0.06], [0, 0.24, 0]);
  TR(armorOlive, [0.34, 0.24, -0.42], [0.24, 0.44, 0.06], [0, -0.24, 0]);
  cylX(f, turret, dark, -0.16, 0.18, -0.93, 0.062, 1.25);
  cylX(f, turret, dark, 0.16, 0.18, -0.93, 0.062, 1.25);
  cylX(f, turret, gun, -0.16, 0.18, -0.56, 0.085, 0.26, false);
  cylX(f, turret, gun, 0.16, 0.18, -0.56, 0.085, 0.26, false);
  cylX(f, turret, steel, -0.16, 0.18, -1.54, 0.078, 0.12);
  cylX(f, turret, steel, 0.16, 0.18, -1.54, 0.078, 0.12);
  TR(amber, [0, 0.36, -0.16], [0.2, 0.035, 0.24], undefined, false);
  TR(amber, [-0.298, 0.18, -0.2], [0.018, 0.08, 0.24], undefined, false);
  TR(amber, [0.298, 0.18, -0.2], [0.018, 0.08, 0.24], undefined, false);
  mergeGroup(turret);
  group.add(turret);
  // Twin armored side ammo boxes on the hull.
  R(olive, [-0.42, 1.38, -0.4], [0.22, 0.24, 0.34]);
  R(olive, [0.42, 1.38, -0.4], [0.22, 0.24, 0.34]);

  // Seats and steering.
  R(rubber, [-0.26, 1.12, 0.38], [0.4, 0.12, 0.4]);
  R(rubber, [-0.26, 1.36, 0.6], [0.4, 0.46, 0.12], [0.14, 0, 0]);
  R(rubber, [0.3, 1.12, 0.38], [0.36, 0.12, 0.4]);
  R(dark, [0.3, 1.34, 0.6], [0.36, 0.44, 0.12], [0.14, 0, 0]);
  f.part(group, 'torus', dark, [-0.26, 1.38, 0.05], [0.15, 0.15, 0.15], [0.5, 0, 0]);
  cylY(f, group, nozzle, -0.26, 1.28, 0.08, 0.025, 0.24);
  // Twin rear diesel exhausts.
  cylX(f, group, steel, -0.42, 0.88, 1.64, 0.085, 0.24);
  cylX(f, group, steel, 0.42, 0.88, 1.64, 0.085, 0.24);
  cylX(f, group, nozzle, -0.42, 0.88, 1.75, 0.065, 0.06, false);
  cylX(f, group, nozzle, 0.42, 0.88, 1.75, 0.065, 0.06, false);

  // Armored halogen headlights and red brake taillights.
  for (const side of [-1, 1]) {
    R(dark, [side * 0.48, 1.06, -1.48], [0.3, 0.16, 0.1]);
    const hl = R(glowHeadlight, [side * 0.48, 1.06, -1.52], [0.24, 0.1, 0.05], undefined, false);
    R(dark, [side * 0.55, 0.98, 1.52], [0.26, 0.13, 0.08]);
    R(glowRed, [side * 0.55, 0.98, 1.56], [0.2, 0.085, 0.04], undefined, false);
    hl.userData.noMerge = true;
  }
  // Rear tactical callsign plate.
  R(steel, [0, 0.86, 1.6], [0.34, 0.12, 0.03], undefined, false);
  R(armorSand, [0, 0.86, 1.62], [0.2, 0.045, 0.012], undefined, false);

  // Warm overdrive exhaust boost flame.
  const boostGlow = f.part(group, 'cone', f.glow('#ff9c48', 0.88), [0, 0.88, 2.04], [0.3, 1.15, 0.3], [Math.PI / 2, 0, 0], false);
  boostGlow.visible = false;
  boostGlow.userData.noMerge = true;

  // Heavy off-road lugged tires with military steel beadlock rims.
  const wheels: THREE.Object3D[] = [];
  const wheelPos: V3[] = [
    [-1.0, 0.5, -1.06],
    [1.0, 0.5, -1.06],
    [-1.0, 0.5, 1.08],
    [1.0, 0.5, 1.08],
  ];
  for (const [wx, wy, wz] of wheelPos) {
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    f.part(wg, 'cylinder', rubber, [0, 0, 0], [0.52, 0.38, 0.52], [0, 0, Math.PI / 2]);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      f.part(wg, 'rbox', dark, [0, Math.cos(a) * 0.51, Math.sin(a) * 0.51], [0.4, 0.075, 0.15], [a, 0, 0], false);
    }
    f.part(wg, 'cylinder', dark, [0, 0, 0], [0.47, 0.41, 0.47], [0, 0, Math.PI / 2], false);
    f.part(wg, 'cylinder', armorOlive, [0, 0, 0], [0.29, 0.42, 0.29], [0, 0, Math.PI / 2]);
    f.part(wg, 'cylinder', nozzle, [0, 0, 0], [0.23, 0.44, 0.23], [0, 0, Math.PI / 2], false);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      f.part(wg, 'rbox', steel, [0, Math.cos(a) * 0.16, Math.sin(a) * 0.16], [0.3, 0.11, 0.055], [a, 0, 0], false);
    }
    f.part(wg, 'cylinder', steel, [0, 0, 0], [0.085, 0.46, 0.085], [0, 0, Math.PI / 2], false);
    // Steel beadlock bolt studs.
    for (const zx of [-0.192, 0.192]) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        f.part(wg, 'box', light, [zx, Math.cos(a) * 0.34, Math.sin(a) * 0.34], [0.022, 0.03, 0.03], [a, 0, 0], false);
      }
    }
    mergeGroup(wg);
    group.add(wg);
    wheels.push(wg);
  }
  mergeGroup(group);
  const scorch = createVehicleScorch(f, group, 'raider');

  return { group, wheels, boostGlows: [boostGlow], turrets: [turret], scorch: scorch.group, scorchMats: scorch.mats };
}

// ---------------------------------------------------------------------------
// Goliath: heavy tracked siege tank
// Original design: wide olive and steel hull on twin track pods, low armored
// turret with a long heavy cannon, twin rear exhaust stacks and warm accents.
// ---------------------------------------------------------------------------

export function createGoliathModel(f: ModelFactory): RaiderModel {
  const group = new THREE.Group();
  group.name = 'goliath';
  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const steel = f.mat('steel');
  const rubber = f.mat('rubber');
  const nozzle = f.mat('nozzle');
  const olive = f.mat('olive');
  const tan = f.mat('tan');
  const accent = f.accent('#d98a3f', 0.35);
  const glowCyan = f.glow('#cfe9f2', 0.9, false);
  const glowRed = f.glow('#ff5a3c', 0.9, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Lower hull belly, upper hull and skirt plates. Forward is -Z.
  R(dark, [0, 0.78, 0.05], [2.1, 0.44, 4.0]);
  R(gun, [0, 1.06, 0.1], [2.34, 0.34, 3.7]);
  R(olive, [0, 1.27, 0.2], [2.0, 0.14, 3.1]);
  // Sloped front glacis and rear engine deck.
  R(gun, [0, 1.12, -1.78], [2.2, 0.36, 0.86], [0.42, 0, 0]);
  R(olive, [0, 1.34, -1.66], [1.86, 0.12, 0.62], [0.42, 0, 0], false);
  R(dark, [0, 0.9, -2.08], [2.34, 0.4, 0.22]);
  R(gun, [0, 1.28, 1.62], [2.16, 0.34, 0.9]);
  R(dark, [0, 1.5, 1.68], [1.9, 0.1, 0.7]);
  for (let i = 0; i < 5; i++) R(steel, [0, 1.56, 1.38 + i * 0.14], [1.5, 0.035, 0.07], undefined, false);
  R(accent, [0, 1.57, 1.32], [1.2, 0.03, 0.04], undefined, false);

  // Side skirt armour, stowage boxes, tow hooks and lights.
  for (const side of [-1, 1]) {
    R(steel, [side * 0.86, 0.86, -2.2], [0.18, 0.16, 0.14]);
    R(dark, [side * 0.99, 1.02, 0.1], [0.28, 0.5, 3.56]);
    R(olive, [side * 1.06, 1.24, 0.1], [0.08, 0.26, 3.24]);
    R(accent, [side * 1.105, 1.29, 0.1], [0.018, 0.055, 1.5], undefined, false);
    R(tan, [side * 1.02, 1.36, 1.44], [0.3, 0.26, 0.78]);
    R(dark, [side * 1.02, 1.5, 1.44], [0.32, 0.05, 0.8], undefined, false);
    R(dark, [side * 0.78, 1.05, -2.16], [0.3, 0.2, 0.1]);
    R(glowCyan, [side * 0.78, 1.05, -2.22], [0.22, 0.12, 0.04], undefined, false);
    R(dark, [side * 0.92, 1.1, 2.08], [0.22, 0.16, 0.08]);
    R(glowRed, [side * 0.92, 1.1, 2.13], [0.16, 0.1, 0.035], undefined, false);
    // Front and rear track guards.
    R(dark, [side * 1.28, 1.12, -1.72], [0.78, 0.1, 0.86]);
    R(dark, [side * 1.28, 1.12, 1.72], [0.78, 0.1, 0.86]);
  }

  // Twin rear vertical exhaust stacks with heat shields.
  for (const side of [-1, 1]) {
    cylY(f, group, steel, side * 0.72, 1.62, 1.98, 0.14, 0.72);
    cylY(f, group, nozzle, side * 0.72, 1.99, 1.98, 0.1, 0.12, false);
    R(dark, [side * 0.72, 1.62, 1.84], [0.36, 0.4, 0.08], undefined, false);
  }

  // Turret ring stays bolted to the hull; the angular armored turret pivots above it.
  cylY(f, group, gun, 0, 1.5, -0.32, 0.92, 0.24);
  cylY(f, group, nozzle, 0, 1.63, -0.32, 0.78, 0.08, false);
  // Angular armored turret in its own group (pivots at the ring).
  const turret = new THREE.Group();
  turret.name = 'goliath-turret';
  turret.position.set(0, 1.5, -0.32);
  turret.rotation.order = 'YXZ';
  const TR = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, turret, mat, pos, size, rot, shadows);
  TR(gun, [0, 0.36, -0.02], [1.34, 0.5, 1.62]);
  TR(olive, [0, 0.65, 0.06], [1.06, 0.12, 1.2]);
  TR(dark, [0, 0.48, -0.84], [1.18, 0.34, 0.34], [0.24, 0, 0]);
  TR(gun, [0, 0.38, 0.84], [1.2, 0.4, 0.36]);
  TR(steel, [0, 0.22, 1.06], [0.9, 0.14, 0.18]);
  TR(accent, [-0.48, 0.55, -0.72], [0.12, 0.07, 0.3], undefined, false);
  TR(accent, [0.48, 0.55, -0.72], [0.12, 0.07, 0.3], undefined, false);
  // Commander cupola, hatch, antenna and gunner sight.
  cylY(f, turret, gun, -0.34, 0.8, 0.34, 0.26, 0.16);
  TR(dark, [-0.34, 0.89, 0.34], [0.38, 0.05, 0.38]);
  cylY(f, turret, steel, 0.4, 1.0, 0.5, 0.025, 0.72);
  f.part(turret, 'sphere', accent, [0.4, 1.37, 0.5], [0.035, 0.035, 0.035], undefined, false);
  TR(dark, [0.42, 0.78, -0.38], [0.3, 0.2, 0.34]);
  TR(glowCyan, [0.42, 0.78, -0.56], [0.2, 0.1, 0.03], undefined, false);

  // Long heavy cannon: mantlet, thermal sleeve, bore evacuator and muzzle brake.
  TR(dark, [0, 0.4, -1.06], [0.62, 0.46, 0.36]);
  cylX(f, turret, gun, 0, 0.4, -1.8, 0.13, 1.3);
  cylX(f, turret, dark, 0, 0.4, -1.66, 0.17, 0.44);
  cylX(f, turret, steel, 0, 0.4, -2.16, 0.15, 0.12);
  cylX(f, turret, dark, 0, 0.4, -2.3, 0.2, 0.28);
  cylX(f, turret, nozzle, 0, 0.4, -2.38, 0.14, 0.12, false);
  for (const side of [-1, 1]) TR(steel, [side * 0.205, 0.4, -2.31], [0.045, 0.3, 0.22], undefined, false);
  // Coaxial machine gun and smoke launchers.
  cylX(f, turret, nozzle, 0.34, 0.36, -1.5, 0.052, 0.56, false);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      cylX(f, turret, nozzle, side * 0.62, 0.52, -0.76 + i * 0.09, 0.045, 0.18, false);
    }
  }
  mergeGroup(turret);
  group.add(turret);

  // Boost glow cones behind the exhaust stacks.
  const boostGlows: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const cone = f.part(group, 'cone', f.glow('#ffad5c', 0.9), [side * 0.72, 2.02, 2.04], [0.44, 1.45, 0.44], [Math.PI / 2, 0, 0], false);
    cone.visible = false;
    cone.userData.noMerge = true;
    boostGlows.push(cone);
  }

  // Track pods with road wheels (wheel groups spin in the engine).
  const wheels: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    R(rubber, [side * 1.28, 0.62, 0.0], [0.68, 0.92, 4.1]);
    R(dark, [side * 1.28, 1.12, 0.0], [0.78, 0.16, 4.24]);
    R(gun, [side * 1.28, 0.28, 0.0], [0.74, 0.18, 4.18]);
    for (let i = 0; i < 6; i++) {
      R(dark, [side * 1.28, 1.22, -1.75 + i * 0.7], [0.8, 0.08, 0.34], undefined, false);
    }
    for (const wz of [-1.48, -0.5, 0.5, 1.48]) {
      const wg = new THREE.Group();
      wg.position.set(side * 1.28, 0.52, wz);
      f.part(wg, 'cylinder', rubber, [0, 0, 0], [0.46, 0.72, 0.46], [0, 0, Math.PI / 2]);
      f.part(wg, 'cylinder', dark, [0, 0, 0], [0.34, 0.76, 0.34], [0, 0, Math.PI / 2], false);
      f.part(wg, 'cylinder', steel, [0, 0, 0], [0.2, 0.8, 0.2], [0, 0, Math.PI / 2]);
      f.part(wg, 'cylinder', nozzle, [0, 0, 0], [0.1, 0.84, 0.1], [0, 0, Math.PI / 2], false);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        f.part(wg, 'rbox', steel, [0, Math.cos(a) * 0.2, Math.sin(a) * 0.2], [0.74, 0.09, 0.05], [a, 0, 0], false);
      }
      mergeGroup(wg);
      group.add(wg);
      wheels.push(wg);
    }
  }

  mergeGroup(group);
  const scorch = createVehicleScorch(f, group, 'goliath');

  return { group, wheels, boostGlows, turrets: [turret], scorch: scorch.group, scorchMats: scorch.mats };
}

// ---------------------------------------------------------------------------
// Prowler: fast attack buggy
// Original design: low wide 4-wheel chassis, roll cage, twin pulse repeater
// pods, rear engine block with boost pipes, dark steel and tan/ochre accents.
// ---------------------------------------------------------------------------

export function createProwlerModel(f: ModelFactory): RaiderModel {
  const group = new THREE.Group();
  group.name = 'prowler';
  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const light = f.mat('light');
  const steel = f.mat('steel');
  const rubber = f.mat('rubber');
  const nozzle = f.mat('nozzle');
  const tan = f.mat('tan');
  const olive = f.mat('olive');
  const accent = f.accent('#d98a3f', 0.4);
  const glowCyan = f.glow('#cfe9f2', 0.9, false);
  const glowRed = f.glow('#ff5a3c', 0.9, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Low skid chassis and belly plate. Forward is -Z.
  R(dark, [0, 0.62, 0.05], [1.16, 0.28, 2.72]);
  R(gun, [0, 0.82, 0.02], [1.34, 0.26, 2.42]);
  R(tan, [0, 0.96, -0.82], [1.18, 0.14, 1.1], [0.06, 0, 0]);
  // Pointed nose wedge and bumper bar.
  R(tan, [0, 0.86, -1.46], [0.94, 0.22, 0.66], [0.2, 0, 0]);
  R(olive, [0, 1.0, -1.34], [0.76, 0.08, 0.54], [0.2, 0, 0], false);
  R(dark, [0, 0.7, -1.78], [1.24, 0.16, 0.16]);
  cylXAxis(f, group, steel, 0, 0.82, -1.84, 0.055, 1.2);
  for (const side of [-1, 1]) cylY(f, group, steel, side * 0.46, 0.82, -1.84, 0.04, 0.34, false);
  R(accent, [0, 1.04, -1.26], [0.42, 0.02, 0.05], [0.2, 0, 0], false);

  // Cockpit floor, seats, wheel and dashboard.
  R(dark, [0, 1.0, 0.08], [1.02, 0.08, 1.4]);
  R(rubber, [-0.26, 0.86, 0.3], [0.4, 0.12, 0.42]);
  R(rubber, [-0.26, 1.12, 0.5], [0.4, 0.46, 0.12], [0.16, 0, 0]);
  R(rubber, [0.26, 0.86, 0.3], [0.38, 0.12, 0.42]);
  R(dark, [0.26, 1.08, 0.5], [0.36, 0.42, 0.12], [0.16, 0, 0]);
  R(dark, [0, 1.08, -0.38], [0.88, 0.26, 0.16]);
  R(glowCyan, [-0.24, 1.16, -0.47], [0.2, 0.09, 0.02], undefined, false);
  f.part(group, 'torus', dark, [-0.26, 1.12, -0.12], [0.14, 0.14, 0.14], [0.56, 0, 0]);
  cylY(f, group, nozzle, -0.26, 1.02, -0.1, 0.025, 0.24);

  // Roll cage: front hoop, rear hoop, roof rails and windshield.
  for (const side of [-1, 1]) {
    R(dark, [side * 0.56, 1.46, -0.36], [0.07, 0.78, 0.07], [-0.3, 0, 0]);
    R(dark, [side * 0.56, 1.42, 0.74], [0.07, 0.74, 0.07], [0.26, 0, 0]);
    R(gun, [side * 0.56, 1.82, 0.18], [0.08, 0.075, 1.12]);
    R(dark, [side * 0.56, 1.55, 0.18], [0.055, 0.05, 0.98]);
  }
  R(gun, [0, 1.82, -0.24], [1.18, 0.08, 0.09]);
  R(gun, [0, 1.82, 0.66], [1.18, 0.075, 0.09]);
  R(gun, [0, 1.84, 0.2], [0.075, 0.07, 1.0]);
  R(f.mat('glass'), [0, 1.52, -0.4], [0.98, 0.5, 0.04], [-0.32, 0, 0], false);
  // Roof light bar.
  R(dark, [0, 1.88, -0.2], [0.52, 0.06, 0.12]);
  for (const x of [-0.17, 0, 0.17]) R(glowCyan, [x, 1.88, -0.266], [0.11, 0.045, 0.03], undefined, false);

  // Side pods, fenders and vents.
  for (const side of [-1, 1]) {
    R(tan, [side * 0.72, 0.86, 0.12], [0.22, 0.3, 1.72]);
    R(olive, [side * 0.84, 0.72, 0.12], [0.08, 0.2, 1.5], undefined, false);
    R(accent, [side * 0.842, 0.9, -0.18], [0.02, 0.045, 0.72], undefined, false);
    for (const wz of [-1.24, 1.26]) {
      R(dark, [side * 0.98, 1.0, wz], [0.42, 0.1, 1.02]);
      R(gun, [side * 0.98, 1.06, wz], [0.3, 0.045, 0.7], undefined, false);
    }
  }

  // Twin front pulse repeater pods beside the cockpit (each pod turns as its own turret).
  const turrets: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pod = new THREE.Group();
    pod.name = side < 0 ? 'prowler-pod-left' : 'prowler-pod-right';
    pod.position.set(side * 0.5, 1.24, -0.92);
    pod.rotation.order = 'YXZ';
    const PR = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, pod, mat, pos, size, rot, shadows);
    PR(gun, [0, 0, 0], [0.3, 0.26, 0.66]);
    PR(dark, [0, 0.15, 0.02], [0.24, 0.06, 0.5], undefined, false);
    PR(accent, [side * 0.155, 0.02, 0.02], [0.02, 0.06, 0.34], undefined, false);
    for (const off of [-0.075, 0.075]) {
      cylX(f, pod, dark, off, 0, -0.6, 0.048, 0.92);
      cylX(f, pod, steel, off, 0, -1.07, 0.058, 0.1);
    }
    PR(steel, [0, -0.14, 0.06], [0.2, 0.08, 0.34]);
    mergeGroup(pod);
    group.add(pod);
    turrets.push(pod);
  }

  // Rear engine block, louvers, twin boost pipes and spoiler.
  R(dark, [0, 1.08, 1.24], [1.06, 0.48, 0.72]);
  R(gun, [0, 1.32, 1.16], [0.9, 0.14, 0.56]);
  R(olive, [0, 1.16, 1.6], [0.86, 0.3, 0.12], undefined, false);
  for (let i = 0; i < 4; i++) R(steel, [0, 1.06 + i * 0.09, 1.65], [0.66, 0.03, 0.04], undefined, false);
  for (const side of [-1, 1]) {
    cylX(f, group, steel, side * 0.34, 1.02, 1.64, 0.105, 0.44);
    cylX(f, group, nozzle, side * 0.34, 1.02, 1.87, 0.085, 0.1, false);
    R(glowRed, [side * 0.66, 1.16, 1.62], [0.16, 0.08, 0.035], undefined, false);
  }
  R(dark, [0, 1.68, 1.34], [1.3, 0.07, 0.36]);
  for (const side of [-1, 1]) {
    R(gun, [side * 0.66, 1.66, 1.34], [0.05, 0.26, 0.42], undefined, false);
    R(steel, [side * 0.52, 1.5, 1.4], [0.055, 0.3, 0.1]);
  }
  // Antenna and headlights.
  cylY(f, group, nozzle, -0.52, 2.1, 0.7, 0.012, 0.9, false);
  f.part(group, 'sphere', accent, [-0.52, 2.56, 0.7], [0.026, 0.026, 0.026], undefined, false);
  for (const side of [-1, 1]) {
    R(dark, [side * 0.38, 0.94, -1.7], [0.26, 0.15, 0.1]);
    R(glowCyan, [side * 0.38, 0.94, -1.76], [0.2, 0.09, 0.04], undefined, false);
  }

  // Twin boost glow cones behind the exhaust pipes.
  const boostGlows: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const cone = f.part(group, 'cone', f.glow('#ffad5c', 0.9), [side * 0.34, 1.02, 2.06], [0.26, 1.1, 0.26], [Math.PI / 2, 0, 0], false);
    cone.visible = false;
    cone.userData.noMerge = true;
    boostGlows.push(cone);
  }

  // Four oversized knobby wheels.
  const wheels: THREE.Object3D[] = [];
  const wheelPos: V3[] = [
    [-0.98, 0.48, -1.24],
    [0.98, 0.48, -1.24],
    [-0.98, 0.48, 1.26],
    [0.98, 0.48, 1.26],
  ];
  for (const [wx, wy, wz] of wheelPos) {
    const wg = new THREE.Group();
    wg.position.set(wx, wy, wz);
    f.part(wg, 'cylinder', rubber, [0, 0, 0], [0.48, 0.4, 0.48], [0, 0, Math.PI / 2]);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      f.part(wg, 'rbox', dark, [0, Math.cos(a) * 0.48, Math.sin(a) * 0.48], [0.42, 0.085, 0.16], [a, 0, 0], false);
    }
    f.part(wg, 'cylinder', dark, [0, 0, 0], [0.43, 0.43, 0.43], [0, 0, Math.PI / 2], false);
    f.part(wg, 'cylinder', steel, [0, 0, 0], [0.25, 0.44, 0.25], [0, 0, Math.PI / 2]);
    f.part(wg, 'cylinder', nozzle, [0, 0, 0], [0.19, 0.46, 0.19], [0, 0, Math.PI / 2], false);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      f.part(wg, 'rbox', light, [0, Math.cos(a) * 0.13, Math.sin(a) * 0.13], [0.34, 0.09, 0.05], [a, 0, 0], false);
    }
    for (const zx of [-0.204, 0.204]) {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        f.part(wg, 'box', accent, [zx, Math.cos(a) * 0.3, Math.sin(a) * 0.3], [0.024, 0.035, 0.04], [a, 0, 0], false);
      }
    }
    mergeGroup(wg);
    group.add(wg);
    wheels.push(wg);
  }

  mergeGroup(group);
  const scorch = createVehicleScorch(f, group, 'prowler');

  return { group, wheels, boostGlows, scorch: scorch.group, scorchMats: scorch.mats, turrets };
}

// ---------------------------------------------------------------------------
// Gravity Skybike: hovering long-fork missile speeder bike
// Original military speeder design: weathered tan/ochre armor over dark steel,
// long twin pincer forks, saddle seat, rear turbine nacelle and dual seeker pods.
// ---------------------------------------------------------------------------

export function createSkybikeModel(f: ModelFactory): RaiderModel {
  const group = new THREE.Group();
  group.name = 'skybike';

  const dark = f.mat('dark');
  const steel = f.mat('steel');
  const rubber = f.mat('rubber');
  const nozzle = f.mat('nozzle');
  const tan = f.mat('tan');
  const olive = f.mat('olive');
  const ochre = f.accent('#b98a55', 0.05);
  const warm = f.accent('#d9a46a', 0.25);
  const glowCyan = f.glow('#bfefff', 0.8, false);
  const glowTeal = f.glow('#7fd8de', 0.55, false);
  const glowWarm = f.glow('#ffd29a', 0.9, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Dark keel frame and ribbed belly. Forward is -Z.
  R(dark, [0, 0.78, 0.02], [0.52, 0.34, 2.3]);
  R(nozzle, [0, 0.55, -0.02], [0.4, 0.16, 1.92]);
  R(dark, [0, 0.44, -0.02], [0.16, 0.12, 2.02]);
  for (let i = 0; i < 5; i++) {
    R(nozzle, [0, 0.49, -0.74 + i * 0.36], [0.34, 0.07, 0.14], undefined, false);
    R(steel, [0, 0.46, -0.6 + i * 0.36], [0.2, 0.025, 0.08], undefined, false);
  }

  // Weathered tan/ochre armored wedge body and front cowl.
  R(tan, [0, 0.9, 0.08], [0.56, 0.34, 1.48]);
  R(tan, [0, 0.94, -0.86], [0.54, 0.26, 0.66], [0.08, 0, 0]);
  R(olive, [0, 0.99, -0.88], [0.42, 0.08, 0.56], [0.08, 0, 0], false);
  R(ochre, [0, 0.91, -1.25], [0.44, 0.2, 0.42], [0.1, 0, 0]);
  R(tan, [0, 0.84, -1.54], [0.32, 0.16, 0.26], [0.12, 0, 0]);
  R(dark, [0, 0.965, -1.34], [0.26, 0.055, 0.44], [0.14, 0, 0], false);
  R(ochre, [0, 0.9, -1.66], [0.22, 0.12, 0.2], [0.16, 0, 0]);
  // Angled tan cheek plates taper the square cowl into a faceted nose.
  for (const side of [-1, 1]) {
    R(tan, [side * 0.22, 0.88, -1.48], [0.11, 0.2, 0.44], [0.1, side * 0.28, side * 0.11]);
    R(ochre, [side * 0.27, 0.8, -1.38], [0.05, 0.1, 0.32], [0.06, side * 0.24, side * 0.15], false);
  }
  R(dark, [0, 1.075, -0.62], [0.3, 0.055, 0.86], [0.04, 0, 0], false);
  R(steel, [0, 1.105, -0.98], [0.12, 0.035, 0.34], [0.08, 0, 0], false);
  R(ochre, [0, 1.12, -0.66], [0.2, 0.028, 0.06], [0.04, 0, 0], false);
  R(olive, [0, 0.99, 0.73], [0.46, 0.14, 0.36], [-0.06, 0, 0]);
  R(tan, [0, 1.06, 0.93], [0.38, 0.12, 0.24], [-0.2, 0, 0]);

  // Flared tan side skirts, ochre lower lips, dark seams and vents.
  for (const side of [-1, 1]) {
    R(tan, [side * 0.41, 0.74, 0.02], [0.11, 0.5, 1.46], [0, 0, side * 0.17]);
    R(ochre, [side * 0.46, 0.56, 0.08], [0.06, 0.2, 1.28], [0, 0, side * 0.2]);
    R(olive, [side * 0.51, 0.74, 0.08], [0.035, 0.34, 1.1], [0, 0, side * 0.17], false);
    R(dark, [side * 0.36, 1.035, 0.02], [0.12, 0.055, 1.5]);
    R(tan, [side * 0.31, 0.86, -1.02], [0.08, 0.3, 0.54], [0.05, 0, side * 0.24]);
    R(olive, [side * 0.34, 0.68, -0.58], [0.07, 0.22, 0.42], [0, 0, side * 0.2], false);
    for (const z of [-0.34, 0.22, 0.62]) {
      R(dark, [side * 0.485, 0.66, z], [0.025, 0.42, 0.035], [0, 0, side * 0.17], false);
    }
    for (let i = 0; i < 3; i++) {
      R(steel, [side * 0.515, 0.88 - i * 0.07, 0.52], [0.03, 0.035, 0.32], undefined, false);
    }
    R(ochre, [side * 0.47, 0.92, -0.4], [0.02, 0.16, 0.28], [0, 0, side * 0.17], false);
  }

  // Dark saddle seat with stitched pads and rear bolster.
  R(dark, [0, 1.06, 0.28], [0.44, 0.12, 0.86]);
  R(rubber, [0, 1.145, 0.24], [0.38, 0.11, 0.72]);
  R(rubber, [0, 1.235, 0.66], [0.32, 0.22, 0.18], [0.2, 0, 0]);
  for (let i = 0; i < 3; i++) {
    R(nozzle, [0, 1.205, 0.04 + i * 0.16], [0.34, 0.02, 0.035], undefined, false);
  }

  // Steering head, tall wide handlebars and instrument pod.
  cylY(f, group, dark, 0, 1.15, -0.66, 0.115, 0.24);
  cylY(f, group, steel, 0, 1.36, -0.62, 0.045, 0.5);
  cylY(f, group, nozzle, 0, 1.62, -0.62, 0.07, 0.09);
  cylXAxis(f, group, steel, 0, 1.58, -0.58, 0.034, 1.08);
  for (const side of [-1, 1]) {
    cylY(f, group, steel, side * 0.35, 1.42, -0.58, 0.025, 0.34, false);
    cylXAxis(f, group, rubber, side * 0.5, 1.58, -0.58, 0.052, 0.22);
    cylXAxis(f, group, steel, side * 0.62, 1.58, -0.58, 0.043, 0.035, false);
  }
  R(dark, [0, 1.5, -0.7], [0.24, 0.14, 0.07], [0.3, 0, 0]);
  R(glowWarm, [0, 1.512, -0.742], [0.16, 0.075, 0.014], [0.3, 0, 0], false);

  // Nose clamp and twin long thin forward forks ending in finned pincer tips.
  R(dark, [0, 0.82, -1.38], [0.44, 0.18, 0.26]);
  R(tan, [0, 0.92, -1.42], [0.36, 0.12, 0.22], [0.06, 0, 0]);
  for (const side of [-1, 1]) {
    R(dark, [side * 0.21, 0.82, -1.5], [0.14, 0.16, 0.24]);
    cylX(f, group, dark, side * 0.21, 0.8, -1.88, 0.065, 0.86);
    R(dark, [side * 0.23, 0.79, -2.34], [0.085, 0.11, 0.78], [0.015, 0, 0]);
    R(steel, [side * 0.23, 0.855, -2.34], [0.03, 0.025, 0.72], [0.015, 0, 0], false);
    for (let i = 0; i < 3; i++) {
      R(steel, [side * 0.23, 0.79, -1.92 - i * 0.26], [0.105, 0.125, 0.045], [0.015, 0, 0], false);
    }
    // Compact hinge knuckle and slim outward-angled tan pincer fin.
    R(dark, [side * 0.22, 0.79, -2.56], [0.13, 0.14, 0.34], [0, side * 0.14, 0]);
    R(tan, [side * 0.35, 0.84, -2.62], [0.075, 0.3, 0.42], [0.14, side * 0.28, side * 0.26]);
    R(ochre, [side * 0.39, 0.74, -2.68], [0.05, 0.17, 0.3], [0.12, side * 0.28, side * 0.3], false);
    R(tan, [side * 0.39, 1.0, -2.5], [0.045, 0.23, 0.22], [0.22, 0, side * 0.24], false);
    // Tapered steel claws form the split pincer tips.
    f.part(group, 'cone', steel, [side * 0.17, 0.77, -2.82], [0.05, 0.4, 0.085], [-Math.PI / 2, side * 0.08, 0], false);
    f.part(group, 'cone', steel, [side * 0.28, 0.77, -2.79], [0.045, 0.34, 0.075], [-Math.PI / 2, side * 0.1, 0], false);
    R(dark, [side * 0.2, 0.84, -2.58], [0.15, 0.05, 0.28], [0.04, side * 0.22, 0], false);
  }
  cylXAxis(f, group, steel, 0, 0.8, -1.68, 0.036, 0.46);
  cylXAxis(f, group, dark, 0, 0.79, -2.16, 0.04, 0.56);

  // Under-nose dual seeker missile pods: one launcher tube per side.
  for (const side of [-1, 1]) {
    const px = side * 0.4;
    R(olive, [px, 0.63, -1.1], [0.2, 0.24, 0.68]);
    R(tan, [side * 0.47, 0.66, -1.04], [0.08, 0.32, 0.52]);
    R(dark, [px, 0.78, -1.12], [0.16, 0.05, 0.46], undefined, false);
    cylX(f, group, nozzle, px, 0.64, -1.42, 0.105, 0.18);
    cylX(f, group, dark, px, 0.64, -1.54, 0.085, 0.09);
    cylX(f, group, steel, px, 0.64, -1.585, 0.074, 0.035, false);
    f.part(group, 'cone', warm, [px, 0.64, -1.64], [0.06, 0.17, 0.06], [-Math.PI / 2, 0, 0], false);
    R(steel, [side * 0.33, 0.56, -1.1], [0.07, 0.06, 0.44], undefined, false);
  }

  // Rear engine block and offset cylindrical turbine nacelle.
  R(dark, [0, 0.88, 1.02], [0.54, 0.42, 0.44]);
  R(tan, [0, 1.09, 0.98], [0.46, 0.14, 0.36], [-0.08, 0, 0]);
  R(olive, [0, 0.9, 1.22], [0.4, 0.3, 0.12], undefined, false);
  for (let i = 0; i < 3; i++) R(dark, [0, 1.02 - i * 0.055, 1.29], [0.28, 0.03, 0.04], undefined, false);
  cylX(f, group, tan, -0.34, 1.2, 0.96, 0.215, 0.72);
  cylX(f, group, dark, -0.34, 1.2, 0.55, 0.17, 0.14);
  cylX(f, group, steel, -0.34, 1.2, 0.49, 0.13, 0.1);
  cylX(f, group, nozzle, -0.34, 1.2, 0.45, 0.095, 0.06, false);
  cylX(f, group, steel, -0.34, 1.2, 1.36, 0.18, 0.12);
  cylX(f, group, dark, -0.34, 1.2, 1.44, 0.13, 0.08, false);
  cylX(f, group, glowWarm, -0.34, 1.2, 1.48, 0.085, 0.02, false);
  for (let i = 0; i < 4; i++) {
    f.part(group, 'torus', dark, [-0.34, 1.2, 0.72 + i * 0.16], [0.225, 0.225, 0.09], undefined, false);
  }
  // Right-side auxiliary drive pod with cooling vents.
  R(tan, [0.3, 1.08, 0.92], [0.24, 0.28, 0.64], [-0.06, 0, 0]);
  R(dark, [0.3, 1.22, 0.95], [0.18, 0.05, 0.46], [-0.06, 0, 0], false);
  for (let i = 0; i < 3; i++) {
    R(steel, [0.43, 1.08, 0.76 + i * 0.14], [0.03, 0.16, 0.045], undefined, false);
  }

  // Rear tail vanes, fins and twin boost nozzles.
  for (const side of [-1, 1]) {
    R(tan, [side * 0.4, 0.86, 1.08], [0.08, 0.42, 0.44], [-0.12, 0, side * 0.22]);
    R(ochre, [side * 0.47, 0.96, 1.1], [0.045, 0.24, 0.34], [-0.12, 0, side * 0.22], false);
    R(dark, [side * 0.48, 0.88, 1.3], [0.07, 0.18, 0.26], [-0.25, 0, side * 0.18]);
    R(dark, [side * 0.33, 1.03, 1.28], [0.06, 0.34, 0.08], [-0.3, 0, 0], false);
    R(steel, [side * 0.19, 0.71, 1.3], [0.15, 0.12, 0.24]);
    cylX(f, group, nozzle, side * 0.18, 0.7, 1.46, 0.085, 0.16);
    cylX(f, group, glowWarm, side * 0.18, 0.7, 1.545, 0.058, 0.02, false);
    R(dark, [side * 0.38, 0.95, 1.34], [0.14, 0.07, 0.06], undefined, false);
    R(warm, [side * 0.38, 0.95, 1.375], [0.1, 0.045, 0.018], undefined, false);
  }

  // Flank hover turbines tucked under the tan skirts, with spinning fan groups.
  const wheels: THREE.Object3D[] = [];
  const podZ = [-0.18, 0.62];
  for (const side of [-1, 1]) {
    for (const pz of podZ) {
      const px = side * 0.62;
      R(dark, [side * 0.42, 0.5, pz], [0.3, 0.16, 0.34]);
      f.part(group, 'torus', dark, [px, 0.44, pz], [0.29, 0.29, 0.2], [0, Math.PI / 2, 0]);
      f.part(group, 'torus', steel, [side * 0.635, 0.44, pz], [0.24, 0.24, 0.14], [0, Math.PI / 2, 0], false);
      f.part(group, 'torus', glowTeal, [side * 0.65, 0.44, pz], [0.205, 0.205, 0.07], [0, Math.PI / 2, 0], false);
      R(steel, [side * 0.48, 0.6, pz], [0.26, 0.08, 0.12], undefined, false);
      const wg = new THREE.Group();
      wg.position.set(side * 0.665, 0.44, pz);
      cylXAxis(f, wg, steel, 0, 0, 0, 0.06, 0.12, false);
      cylXAxis(f, wg, nozzle, side * 0.01, 0, 0, 0.1, 0.08, false);
      f.part(wg, 'cylinder', glowCyan, [side * 0.045, 0, 0], [0.07, 0.015, 0.07], [0, 0, Math.PI / 2], false);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        f.part(wg, 'rbox', i % 2 === 0 ? steel : dark, [0, Math.cos(a) * 0.15, Math.sin(a) * 0.15], [0.04, 0.25, 0.075], [a, 0, 0], false);
      }
      mergeGroup(wg);
      group.add(wg);
      wheels.push(wg);
    }
  }

  // Twin rear turbo boost cones aligned with both nozzles (engine toggles visibility and pulses the scale).
  const boostGlows: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const cone = f.part(group, 'cone', f.glow('#ffad5c', 0.95), [side * 0.18, 0.7, 1.64], [0.3, 1.25, 0.3], [Math.PI / 2, 0, 0], false);
    cone.visible = false;
    cone.userData.noMerge = true;
    boostGlows.push(cone);
  }

  mergeGroup(group);
  const scorch = createVehicleScorch(f, group, 'skybike');

  return { group, wheels, boostGlows, scorch: scorch.group, scorchMats: scorch.mats };
}

// ---------------------------------------------------------------------------
// M1A-V Vanguard Main Battle Tank
// Sloped composite armor hull, ERA side skirts, dual armored tracks with road
// wheels, and an independent 360-degree rotating turret mounting a 120mm cannon.
// ---------------------------------------------------------------------------

export function createTankModel(f: ModelFactory): RaiderModel {
  const group = new THREE.Group();
  group.name = 'tank';

  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const steel = f.mat('steel');
  const rubber = f.mat('rubber');
  const nozzle = f.mat('nozzle');
  const armorOlive = f.mat('armorOlive');
  const armorSand = f.mat('armorSand');
  const olive = f.mat('olive');
  const tan = f.mat('tan');
  const visorTint = f.mat('visorTint');
  const glowHead = f.glow('#fff2d4', 1, false);
  const glowRed = f.glow('#ff3d2e', 1, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Lower & upper composite hull body (forward is -Z).
  R(armorOlive, [0, 0.96, 0.08], [2.42, 0.66, 4.95]);
  R(dark, [0, 0.56, 0.06], [2.16, 0.28, 4.55]);
  // Sloped upper & lower frontal glacis armor wedge.
  R(armorOlive, [0, 0.96, -2.55], [2.36, 0.26, 0.96], [0.42, 0, 0]);
  R(armorSand, [0, 0.72, -2.72], [2.24, 0.24, 0.52], [-0.46, 0, 0]);
  // Driver's armored vision periscope hood.
  R(dark, [0, 1.32, -1.78], [0.58, 0.16, 0.44]);
  R(visorTint, [0, 1.33, -2.01], [0.44, 0.075, 0.03], undefined, false);
  // Heavy tow shackles & front mudguards.
  for (const side of [-1, 1]) {
    R(steel, [side * 0.78, 0.76, -2.94], [0.16, 0.18, 0.24]);
    R(armorOlive, [side * 1.46, 1.08, -2.52], [0.68, 0.16, 0.72], [0.22, 0, 0]);
    R(dark, [side * 1.32, 1.18, -2.42], [0.24, 0.16, 0.14]);
    const hl = R(glowHead, [side * 1.32, 1.18, -2.5], [0.16, 0.1, 0.04], undefined, false);
    hl.userData.noMerge = true;
  }

  // Rear turbine engine deck louvers, grill panels & twin heat-shielded exhaust vents.
  R(dark, [0, 1.31, 1.56], [1.98, 0.08, 1.72], undefined, false);
  for (let i = 0; i < 6; i++) {
    R(steel, [0, 1.36, 0.88 + i * 0.26], [1.74, 0.035, 0.12], undefined, false);
  }
  R(armorOlive, [0, 1.0, 2.58], [2.42, 0.58, 0.34]);
  R(nozzle, [0, 0.94, 2.74], [1.45, 0.32, 0.14], undefined, false);
  for (const side of [-1, 1]) {
    R(dark, [side * 0.98, 1.12, 2.74], [0.28, 0.14, 0.1]);
    R(glowRed, [side * 0.98, 1.12, 2.8], [0.2, 0.08, 0.03], undefined, false);
    // Rear external fuel stowage drums.
    cylXAxis(f, group, olive, side * 0.62, 1.42, 2.48, 0.2, 0.78);
  }

  // Left & right armored track sponsons, ERA reactive side-skirt blocks & road wheels.
  const wheels: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const tx = side * 1.46;
    // Continuous heavy rubber/steel caterpillar track loop.
    R(rubber, [tx, 0.52, 0.0], [0.64, 0.84, 4.92]);
    R(dark, [tx, 0.12, 0.0], [0.68, 0.12, 4.46], undefined, false);
    R(dark, [tx, 0.96, 0.0], [0.68, 0.12, 4.86], undefined, false);
    // Sloped track ends at front idler and rear drive sprocket.
    R(rubber, [tx, 0.56, -2.56], [0.62, 0.56, 0.58], [0.62, 0, 0]);
    R(rubber, [tx, 0.56, 2.56], [0.62, 0.56, 0.58], [-0.62, 0, 0]);
    // Armored ballistic side skirt + 7 modular ERA reactive armor blocks.
    R(armorOlive, [side * 1.76, 0.98, 0.0], [0.14, 0.54, 5.06]);
    for (let i = 0; i < 7; i++) {
      R(i % 2 === 0 ? armorSand : armorOlive, [side * 1.84, 0.98, -2.04 + i * 0.68], [0.09, 0.44, 0.6], undefined, false);
    }
    // 6 pairs of armored road wheels along each track (rotated as vehicle drives).
    for (let i = 0; i < 6; i++) {
      const wz = -1.9 + i * 0.76;
      const wg = new THREE.Group();
      wg.position.set(tx, 0.42, wz);
      f.part(wg, 'cylinder', dark, [0, 0, 0], [0.34, 0.68, 0.34], [0, 0, Math.PI / 2], false);
      f.part(wg, 'cylinder', armorOlive, [0, 0, 0], [0.24, 0.72, 0.24], [0, 0, Math.PI / 2], false);
      f.part(wg, 'cylinder', steel, [0, 0, 0], [0.1, 0.75, 0.1], [0, 0, Math.PI / 2], false);
      mergeGroup(wg);
      group.add(wg);
      wheels.push(wg);
    }
  }

  // Independent 360-degree rotating composite turret with 120mm smoothbore cannon.
  const turret = new THREE.Group();
  turret.name = 'tank-turret';
  turret.position.set(0, 1.54, -0.05);
  const T = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, turret, mat, pos, size, rot, shadows);

  // Main Abrams-style low-profile angular turret shell & composite cheek wedges.
  T(armorOlive, [0, 0.3, 0.22], [2.18, 0.68, 2.52]);
  T(armorOlive, [-0.74, 0.28, -1.26], [0.84, 0.62, 1.08], [0, 0.34, 0]);
  T(armorOlive, [0.74, 0.28, -1.26], [0.84, 0.62, 1.08], [0, -0.34, 0]);
  T(armorSand, [0, 0.66, 0.14], [1.74, 0.08, 1.88], undefined, false);
  // Heavy armored gun mantlet center block.
  T(dark, [0, 0.3, -1.52], [0.78, 0.5, 0.56]);
  T(armorSand, [0, 0.3, -1.78], [0.68, 0.38, 0.18]);

  // 120mm smoothbore main cannon barrel, bore evacuator (fume extractor), thermal sleeve & muzzle sensor.
  cylX(f, turret, armorOlive, 0, 0.32, -3.52, 0.105, 3.6);
  cylX(f, turret, dark, 0, 0.32, -2.08, 0.145, 0.72);
  // Distinctive cylindrical bore evacuator mid-barrel.
  cylX(f, turret, armorSand, 0, 0.32, -3.28, 0.165, 0.62);
  cylX(f, turret, dark, 0, 0.32, -4.92, 0.115, 0.56);
  cylX(f, turret, nozzle, 0, 0.32, -5.3, 0.125, 0.18, false);
  // Muzzle reference sensor mast at tip.
  T(steel, [0, 0.48, -5.24], [0.05, 0.16, 0.06], undefined, false);

  // Rear turret bustle rack with tactical stowage packs & ammo boxes.
  T(dark, [0, 0.38, 1.84], [1.96, 0.44, 0.78]);
  T(tan, [-0.56, 0.46, 1.88], [0.64, 0.34, 0.56]);
  T(olive, [0.16, 0.44, 1.88], [0.62, 0.3, 0.52]);
  T(armorSand, [0.74, 0.42, 1.86], [0.42, 0.32, 0.48]);

  // Commander cupola, CITV independent thermal sight, loader hatch & pintle .50 cal MG.
  cylY(f, turret, dark, 0.52, 0.74, 0.16, 0.34, 0.2);
  cylY(f, turret, visorTint, 0.52, 0.78, 0.16, 0.3, 0.08, false);
  cylY(f, turret, armorOlive, -0.54, 0.72, 0.2, 0.28, 0.14);
  // Independent thermal viewer (CITV) turret.
  cylY(f, turret, armorSand, -0.58, 0.84, -0.58, 0.18, 0.3);
  T(visorTint, [-0.58, 0.88, -0.74], [0.22, 0.14, 0.06], undefined, false);
  // Pintle-mounted heavy machine gun on commander's ring.
  T(dark, [0.56, 1.02, -0.18], [0.14, 0.16, 0.62]);
  cylX(f, turret, steel, 0.56, 1.04, -0.82, 0.032, 0.76, false);
  T(olive, [0.74, 0.98, -0.18], [0.16, 0.18, 0.22], undefined, false);

  // Dual 4-barrel smoke grenade dischargers + twin whip comms antennas.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      cylX(f, turret, gun, side * (1.1 + i * 0.04), 0.54 + (i % 2) * 0.09, -0.64 - i * 0.07, 0.045, 0.28, false);
    }
    cylY(f, turret, nozzle, side * 0.88, 1.56, 1.38, 0.014, 1.85, false);
  }

  mergeGroup(turret);
  group.add(turret);

  // Rear turbine overdrive exhaust glow cones.
  const boostGlows: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const cone = f.part(group, 'cone', f.glow('#ff9842', 0.85), [side * 0.44, 0.94, 3.04], [0.34, 1.05, 0.34], [Math.PI / 2, 0, 0], false);
    cone.visible = false;
    cone.userData.noMerge = true;
    boostGlows.push(cone);
  }

  mergeGroup(group);

  return { group, wheels, boostGlows, turret };
}

// ---------------------------------------------------------------------------
// AH-9 Kestrel Attack Helicopter
// Tandem-cockpit armored VTOL gunship with spinning 4-blade main & tail rotors,
// chin 30mm chain gun, stub-wing Hydra rocket pods, and AGM guided missiles.
// ---------------------------------------------------------------------------

export function createGunshipModel(f: ModelFactory): RaiderModel {
  const group = new THREE.Group();
  group.name = 'gunship';

  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const steel = f.mat('steel');
  const nozzle = f.mat('nozzle');
  const armorOlive = f.mat('armorOlive');
  const armorSand = f.mat('armorSand');
  const olive = f.mat('olive');
  const tan = f.mat('tan');
  const visorTint = f.mat('visorTint');
  const glowNavRed = f.glow('#ff3a2d', 1, false);
  const glowNavGreen = f.glow('#44ee88', 1, false);
  const glowSearch = f.glow('#fff3d4', 0.95, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Narrow-profile faceted armored fuselage (forward is -Z, ground clearance via skids).
  R(armorOlive, [0, 1.24, -0.1], [1.26, 0.98, 4.1]);
  R(dark, [0, 0.84, -0.25], [1.06, 0.32, 3.6]);
  // Tapered avionics nose cone + FLIR/TADS optical targeting turret ball.
  R(armorOlive, [0, 1.12, -2.55], [0.96, 0.62, 1.18], [0.16, 0, 0]);
  R(dark, [0, 1.14, -3.22], [0.62, 0.44, 0.48]);
  f.part(group, 'sphere', dark, [0, 1.12, -3.52], [0.24, 0.22, 0.24], undefined, false);
  cylX(f, group, visorTint, -0.09, 1.14, -3.72, 0.085, 0.06, false);
  cylX(f, group, visorTint, 0.09, 1.14, -3.72, 0.065, 0.06, false);
  R(glowSearch, [0, 0.94, -3.44], [0.16, 0.08, 0.05], undefined, false);

  // Stepped tandem armored cockpit canopy (gunner front, pilot elevated rear).
  R(visorTint, [0, 1.66, -1.78], [0.88, 0.52, 1.26], [0.34, 0, 0], false);
  R(visorTint, [0, 1.94, -0.66], [0.98, 0.56, 1.38], [0.06, 0, 0], false);
  // Structural armored canopy bow frames.
  R(dark, [0, 1.88, -1.32], [1.02, 0.1, 0.14]);
  R(dark, [0, 2.22, -0.58], [0.96, 0.12, 1.28]);
  for (const side of [-1, 1]) {
    R(dark, [side * 0.48, 1.72, -1.76], [0.08, 0.56, 0.1], [0.34, 0, 0], false);
    R(dark, [side * 0.51, 1.94, -0.7], [0.08, 0.58, 0.1], undefined, false);
    // Side avionics EFAB sponsons.
    R(armorOlive, [side * 0.78, 1.06, -0.68], [0.36, 0.48, 2.55]);
    R(armorSand, [side * 0.96, 1.06, -0.55], [0.06, 0.24, 1.55], undefined, false);
  }

  // Chin-mounted 30mm M230 chain gun turret beneath nose.
  cylY(f, group, dark, 0, 0.64, -2.35, 0.2, 0.22);
  R(dark, [0, 0.52, -2.42], [0.3, 0.22, 0.52]);
  cylX(f, group, steel, 0, 0.5, -3.26, 0.048, 1.38);
  cylX(f, group, nozzle, 0, 0.5, -3.96, 0.062, 0.14, false);

  // Twin high-mounted turboshaft engine nacelles, intake screens & IR exhausts.
  R(armorOlive, [0, 2.02, 0.44], [1.08, 0.62, 1.85]);
  for (const side of [-1, 1]) {
    cylX(f, group, armorOlive, side * 0.74, 1.84, 0.36, 0.34, 1.95);
    cylX(f, group, dark, side * 0.74, 1.84, -0.65, 0.28, 0.16, false);
    cylX(f, group, nozzle, side * 0.78, 1.84, 1.42, 0.26, 0.34, false);
    R(dark, [side * 0.94, 1.84, 1.32], [0.22, 0.3, 0.52], [0, side * 0.2, 0], false);
  }

  // Swept armored stub wings, 7-tube Hydra rocket pods & 4 under-wing AGM missiles.
  for (const side of [-1, 1]) {
    R(armorOlive, [side * 1.48, 1.38, -0.22], [1.75, 0.18, 0.94], [0.06, side * 0.12, side * -0.14]);
    // Outer wingtip navigation beacons (red port, green starboard).
    R(side < 0 ? glowNavRed : glowNavGreen, [side * 2.38, 1.28, -0.14], [0.1, 0.09, 0.14], undefined, false);
    // Inboard 7-tube 70mm Hydra rocket pod.
    cylX(f, group, olive, side * 1.32, 1.06, -0.24, 0.22, 1.42);
    cylX(f, group, dark, side * 1.32, 1.06, -0.96, 0.2, 0.06, false);
    cylX(f, group, nozzle, side * 1.32, 1.06, 0.48, 0.19, 0.08, false);
    // Outboard twin AGM guided anti-armor missiles on wing pylon.
    R(dark, [side * 1.95, 1.18, -0.22], [0.14, 0.22, 0.76], undefined, false);
    for (const mx of [-0.14, 0.14]) {
      const x = side * 1.95 + mx;
      cylX(f, group, dark, x, 0.98, -0.28, 0.068, 1.36);
      cylX(f, group, tan, x, 0.98, -0.68, 0.072, 0.14, false);
      f.part(group, 'cone', steel, [x, 0.98, -1.04], [0.065, 0.18, 0.065], [-Math.PI / 2, 0, 0], false);
      R(dark, [x, 0.98, 0.28], [0.22, 0.02, 0.22], undefined, false);
      R(dark, [x, 0.98, 0.28], [0.02, 0.22, 0.22], undefined, false);
    }
  }

  // Tapered tail boom, dorsal spine, horizontal stabilator & swept vertical tail fin.
  R(armorOlive, [0, 1.48, 2.74], [0.56, 0.56, 2.75], [-0.04, 0, 0]);
  R(armorOlive, [0, 1.56, 4.42], [0.36, 0.42, 1.4], [-0.02, 0, 0]);
  R(armorSand, [0, 1.82, 2.7], [0.26, 0.12, 2.4], undefined, false);
  // Swept vertical tail fin + horizontal stabilator wings.
  R(armorOlive, [0, 2.18, 4.92], [0.18, 1.38, 0.96], [-0.34, 0, 0]);
  R(armorSand, [0, 2.76, 5.14], [0.2, 0.22, 0.72], [-0.2, 0, 0], false);
  R(armorOlive, [0, 1.62, 4.28], [1.96, 0.1, 0.52]);
  R(glowNavRed, [0, 2.9, 5.2], [0.1, 0.12, 0.1], undefined, false);

  // Armored twin tubular landing skids and struts.
  for (const side of [-1, 1]) {
    cylX(f, group, dark, side * 1.05, 0.16, -0.2, 0.075, 3.35);
    R(steel, [side * 1.05, 0.26, -1.96], [0.13, 0.12, 0.34], [0.5, 0, 0], false);
    R(dark, [side * 0.8, 0.52, -1.0], [0.12, 0.78, 0.14], [0, 0, side * 0.42]);
    R(dark, [side * 0.8, 0.52, 0.66], [0.12, 0.78, 0.14], [0, 0, side * 0.42]);
  }

  // Main 4-blade composite rotor assembly (rotates around Y in engine.ts).
  cylY(f, group, steel, 0, 2.46, 0.0, 0.15, 0.56);
  const mainRotor = new THREE.Group();
  mainRotor.name = 'gunship-main-rotor';
  mainRotor.position.set(0, 2.76, 0.0);
  cylY(f, mainRotor, dark, 0, 0, 0, 0.26, 0.22);
  f.part(mainRotor, 'sphere', armorOlive, [0, 0.16, 0], [0.3, 0.16, 0.3], undefined, false);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const bx = Math.sin(a);
    const bz = Math.cos(a);
    rb(f, mainRotor, dark, [bx * 2.15, 0.02, bz * 2.15], [0.24, 0.036, 4.05], [0, a, 0], false);
    rb(f, mainRotor, armorSand, [bx * 3.95, 0.024, bz * 3.95], [0.25, 0.04, 0.34], [0, a, 0], false);
  }
  // Subtle translucent rotor-wash blur disc.
  const discMat = new THREE.MeshBasicMaterial({
    color: '#222830',
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  f.extraMats.push(discMat);
  const rotorDisc = new THREE.Mesh(new THREE.RingGeometry(0.45, 4.1, 28), discMat);
  f.extraGeos.push(rotorDisc.geometry);
  rotorDisc.rotation.x = -Math.PI / 2;
  rotorDisc.position.y = 0.01;
  rotorDisc.userData.noMerge = true;
  mainRotor.add(rotorDisc);
  mergeGroup(mainRotor);
  group.add(mainRotor);

  // Tail 4-blade X-pattern anti-torque rotor assembly (rotates around X in engine.ts).
  const tailRotor = new THREE.Group();
  tailRotor.name = 'gunship-tail-rotor';
  tailRotor.position.set(0.26, 2.38, 4.96);
  cylXAxis(f, tailRotor, steel, -0.06, 0, 0, 0.08, 0.24, false);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    rb(f, tailRotor, dark, [0.04, Math.cos(a) * 0.44, Math.sin(a) * 0.44], [0.03, 0.82, 0.11], [a, 0, 0], false);
  }
  mergeGroup(tailRotor);
  group.add(tailRotor);

  // Twin side turboshaft exhaust heat plumes (toggled on boost).
  const boostGlows: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const cone = f.part(group, 'cone', f.glow('#ff9c48', 0.8), [side * 0.8, 1.84, 1.82], [0.24, 0.95, 0.24], [Math.PI / 2, 0, 0], false);
    cone.visible = false;
    cone.userData.noMerge = true;
    boostGlows.push(cone);
  }

  mergeGroup(group);

  return { group, wheels: [], boostGlows, rotors: [mainRotor, tailRotor] };
}

