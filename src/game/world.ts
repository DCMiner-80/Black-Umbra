import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapCollider, MapDef, MapRampDef, MapTheme, Quality } from '../../shared/types';
import { TextureKit } from './textures';
import type { SurfaceKind } from './textures';
import { TUNING_CONFIG, onTuningChange } from '../../shared/tuning';
import { Volumetrics } from './pbr/volumetrics';
import { ambientParticleBudget, resolveRenderProfile, type RenderOverrides } from './pbr/renderQuality';
import {
  buildRampWedge,
  rampPlacement,
  tunnelLightAnchors,
  type TunnelLightAnchor,
} from './worldStructures';
import {
  SkyDome,
  angularDistance,
  boxWithWorldUV,
  cablePoint,
  fbm2,
  makeCableGeometry,
  makeMesaGeometry,
  makePeakGeometry,
  makeRockGeometry,
  makeSmokeTexture,
  makeSoftCircleTexture,
  mulberry,
  smoothstep,
  strSeed,
} from './worldKit';

export function qualityShadowSize(q: Quality, overrides?: RenderOverrides): number {
  const pbr = TUNING_CONFIG.pbr;
  const override = q === 'ultra' ? overrides?.shadowMapSize : undefined;
  const size = override !== undefined
    ? override
    : q === 'ultra'
      ? pbr.shadowMapSizeUltra
      : q === 'high'
        ? pbr.shadowMapSizeHigh
        : q === 'medium'
          ? pbr.shadowMapSizeMedium
          : pbr.shadowMapSizeLow;
  return Math.max(256, Math.min(8192, Math.round(size)));
}

// ---------------------------------------------------------------------------
// Theme look configuration
// ---------------------------------------------------------------------------

interface ThemeConfig {
  fogColor: string;
  fogDensity: number;
  skyTop: string;
  skyHorizon: string;
  sunColor: string;
  cloudColor: string;
  cloudLit: string;
  cloudAmount: number;
  storminess: number;
  starAmount: number;
  auroraAmount: number;
  sunDir: [number, number, number];
  sunLight: { color: string; intensity: number; pos: [number, number, number] };
  hemi: { sky: string; ground: string; intensity: number };
  fill: { color: string; intensity: number; pos: [number, number, number] };
  metal: { dark: string; mid: string; light: string; warm: string };
  farRockTint: string;
  /** Muted practical amber used for hazard lamps and markers instead of neon map colors. */
  accent: string;
}

// Grounded modern-military lighting: dusty daylight, overcast urban steel, cold dawn and industrial dusk.
const THEME_CONFIG: Record<MapTheme, ThemeConfig> = {
  canyon: {
    fogColor: '#8a7b69',
    fogDensity: 0.0036,
    skyTop: '#3b4c5b',
    skyHorizon: '#d6b18a',
    sunColor: '#ffe0b8',
    cloudColor: '#55565a',
    cloudLit: '#e2c19c',
    cloudAmount: 0.62,
    storminess: 0.22,
    starAmount: 0.08,
    auroraAmount: 0,
    sunDir: [0.04, 0.1, -0.99],
    sunLight: { color: '#ffd6a4', intensity: 3.1, pos: [-30, 36, -78] },
    hemi: { sky: '#a9bcc9', ground: '#5a4a3e', intensity: 0.86 },
    fill: { color: '#7c9bb0', intensity: 0.55, pos: [42, 28, 46] },
    metal: { dark: '#6a6f73', mid: '#a8adb0', light: '#dfe2e3', warm: '#e0b37a' },
    farRockTint: '#d8c7b3',
    accent: '#c9a46a',
  },
  citadel: {
    fogColor: '#343a41',
    fogDensity: 0.0036,
    skyTop: '#1b232c',
    skyHorizon: '#8a8f93',
    sunColor: '#ecd9c2',
    cloudColor: '#343a40',
    cloudLit: '#b39a82',
    cloudAmount: 0.7,
    storminess: 0.32,
    starAmount: 0.06,
    auroraAmount: 0,
    sunDir: [0.42, 0.46, -0.78],
    sunLight: { color: '#e6d2bd', intensity: 2.1, pos: [32, 52, 24] },
    hemi: { sky: '#8d9ca8', ground: '#333538', intensity: 0.82 },
    fill: { color: '#c99a68', intensity: 0.5, pos: [-32, 26, -30] },
    metal: { dark: '#565b61', mid: '#969ca2', light: '#d4d7da', warm: '#e0b37a' },
    farRockTint: '#aeb4bb',
    accent: '#b58c58',
  },
  frost: {
    fogColor: '#8d9eac',
    fogDensity: 0.0038,
    skyTop: '#2c4052',
    skyHorizon: '#c6d2da',
    sunColor: '#f5e2c4',
    cloudColor: '#8b9aa6',
    cloudLit: '#ead5bd',
    cloudAmount: 0.78,
    storminess: 0.2,
    starAmount: 0.04,
    auroraAmount: 0,
    sunDir: [0.42, 0.34, -0.84],
    sunLight: { color: '#f2dfc6', intensity: 2.1, pos: [34, 46, -24] },
    hemi: { sky: '#b6c7d6', ground: '#667888', intensity: 0.8 },
    fill: { color: '#88a9bd', intensity: 0.4, pos: [-30, 22, 30] },
    metal: { dark: '#66737e', mid: '#a3b1bc', light: '#dbe4ea', warm: '#d9b384' },
    farRockTint: '#d7e1e8',
    accent: '#c2a06f',
  },
  forge: {
    fogColor: '#3b3c3e',
    fogDensity: 0.004,
    skyTop: '#242a30',
    skyHorizon: '#b28d6d',
    sunColor: '#ffd7ac',
    cloudColor: '#3c4044',
    cloudLit: '#c79870',
    cloudAmount: 0.65,
    storminess: 0.3,
    starAmount: 0.05,
    auroraAmount: 0,
    sunDir: [0.22, 0.3, -0.93],
    sunLight: { color: '#ffcf9c', intensity: 2.6, pos: [24, 42, -46] },
    hemi: { sky: '#9aa4ab', ground: '#383532', intensity: 0.84 },
    fill: { color: '#d98f55', intensity: 0.65, pos: [-32, 22, 26] },
    metal: { dark: '#5e6062', mid: '#9b9d9e', light: '#d8d8d5', warm: '#e3b171' },
    farRockTint: '#c1bcb4',
    accent: '#c79c5e',
  },
  desert: {
    fogColor: '#c7ae8b',
    fogDensity: 0.0026,
    skyTop: '#254c77',
    skyHorizon: '#dcc095',
    sunColor: '#ffe7be',
    cloudColor: '#b5a48e',
    cloudLit: '#f7e5c6',
    cloudAmount: 0.44,
    storminess: 0.08,
    starAmount: 0,
    auroraAmount: 0,
    sunDir: [-0.36, 0.42, -0.83],
    sunLight: { color: '#ffe1b0', intensity: 3.35, pos: [-38, 52, -72] },
    hemi: { sky: '#9ec0db', ground: '#806a4e', intensity: 0.92 },
    fill: { color: '#b59976', intensity: 0.48, pos: [44, 24, 48] },
    metal: { dark: '#6d6558', mid: '#a89f8d', light: '#ddd5c5', warm: '#dfb272' },
    farRockTint: '#ccb494',
    accent: '#c9a05d',
  },
  harbor: {
    fogColor: '#566470',
    fogDensity: 0.0033,
    skyTop: '#22303d',
    skyHorizon: '#7c8e9c',
    sunColor: '#e2ecf5',
    cloudColor: '#485662',
    cloudLit: '#b6c5d1',
    cloudAmount: 0.82,
    storminess: 0.34,
    starAmount: 0,
    auroraAmount: 0,
    sunDir: [0.38, 0.36, -0.85],
    sunLight: { color: '#dce8f2', intensity: 2.4, pos: [36, 44, -58] },
    hemi: { sky: '#94a9b8', ground: '#2a333c', intensity: 0.9 },
    fill: { color: '#c49866', intensity: 0.46, pos: [-38, 22, 34] },
    metal: { dark: '#485460', mid: '#808f9c', light: '#c3ced6', warm: '#d8a666' },
    farRockTint: '#7a8a96',
    accent: '#c4985a',
  },
};

interface TexMatOpts {
  color?: string;
  roughness?: number;
  metalness?: number;
  bumpScale?: number;
  envMapIntensity?: number;
  flatShading?: boolean;
  vertexColors?: boolean;
}

interface StaticBoxRecord {
  mesh: THREE.Mesh;
  material: THREE.Material;
  ownsGeometry: boolean;
}

/** Stable key for geometries that can be merged without changing attributes. */
function geometryBatchKey(geo: THREE.BufferGeometry): string {
  const parts: string[] = [geo.index ? `i:${geo.index.array.constructor.name}` : 'i:none'];
  for (const name of Object.keys(geo.attributes).sort()) {
    const attr = geo.attributes[name] as THREE.BufferAttribute;
    parts.push(`${name}:${attr.array.constructor.name}:${attr.itemSize}:${attr.normalized ? 1 : 0}`);
  }
  return parts.join('|');
}

/** Layout signature for moving-unit instancing so variants never copy another unit's geometry. */
function groupLayoutSignature(meshes: THREE.Mesh[], inverse: THREE.Matrix4, scratch: THREE.Matrix4): string {
  const parts: string[] = [`n:${meshes.length}`];
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    scratch.multiplyMatrices(inverse, mesh.matrixWorld);
    const elements = scratch.elements;
    const matrix: string[] = [];
    for (let i = 0; i < 16; i++) matrix.push(String(Math.round(elements[i] * 1000) / 1000));
    const position = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
    const index = mesh.geometry.index;
    parts.push(`${position?.count ?? 0}:${index?.count ?? 0}:${matrix.join(',')}`);
  }
  return parts.join(';');
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------

export class World {
  root = new THREE.Group();
  map: MapDef;
  /** 0..1 transient lightning brightness for post-processing flashes. */
  lightningFlash = 0;

  private cfg: ThemeConfig;
  private kit: TextureKit;
  private rng: () => number;
  private quality: Quality;
  private renderOverrides: RenderOverrides | undefined;
  private theme: MapTheme;
  private palette: MapDef['palette'];
  private isLow: boolean;

  private matCache = new Map<string, THREE.Material>();
  private sky: SkyDome;
  private hemi!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  private cascadeLight: THREE.DirectionalLight | null = null;
  private cascadeOffsetX = 0;
  private cascadeOffsetY = 40;
  private cascadeOffsetZ = 0;
  private cascadeSnap = 0.5;
  private bounceLight!: THREE.DirectionalLight;
  private fill!: THREE.DirectionalLight;
  private scene: THREE.Scene;
  private volumetrics: Volumetrics | null = null;
  private unsubscribeTuning: (() => void) | null = null;
  private baseSunIntensity = 1;
  private baseCascadeIntensity = 0;
  private baseBounceIntensity = 0;
  private pointLights: { light: THREE.PointLight; base: number; speed: number; phase: number }[] = [];
  private staticBoxes: StaticBoxRecord[] = [];

  private spins: { obj: THREE.Object3D; axis: 'x' | 'y' | 'z'; speed: number }[] = [];
  private pulses: { mats: THREE.MeshStandardMaterial[]; base: number; amp: number; speed: number; phase: number }[] = [];
  private swayers: { pivot: THREE.Object3D; amp: number; speed: number; phase: number; axis: 'x' | 'z' }[] = [];
  private bobbing: { obj: THREE.Object3D; baseY: number; amp: number; speed: number; phase: number }[] = [];
  private mists: {
    sprite: THREE.Sprite;
    base: THREE.Vector3;
    drift: number;
    speed: number;
    phase: number;
    baseRot: number;
    bob: number;
  }[] = [];
  private ships: { obj: THREE.Object3D; radius: number; y: number; speed: number; phase: number; bob: number }[] = [];
  private ambient?: {
    points: THREE.Points;
    pos: Float32Array;
    vel: Float32Array;
    kind: 'embers' | 'snow' | 'dust';
    halfSize: number;
  };

  private portalMat: THREE.ShaderMaterial | null = null;
  private energyMat: THREE.ShaderMaterial | null = null;

  private softGlow: THREE.CanvasTexture;
  private softMist: THREE.CanvasTexture;
  private softEmber: THREE.CanvasTexture;
  private softAo: THREE.CanvasTexture;
  private aoMat: THREE.MeshBasicMaterial;
  private unitPlane: THREE.PlaneGeometry;
  private unitBox: THREE.BoxGeometry;
  private sphereGeo: THREE.SphereGeometry | null = null;
  private octaGeo: THREE.OctahedronGeometry | null = null;
  private chipGeo: THREE.BufferGeometry | null = null;
  private tunnelLightPulse: { light: THREE.PointLight; base: number; speed: number; phase: number } | null = null;

  private _shipTarget = new THREE.Vector3();
  private _instanceMatrix = new THREE.Matrix4();
  private podInstanceBatches: { mesh: THREE.InstancedMesh; pivots: THREE.Object3D[]; bases: THREE.Matrix4[] }[] = [];
  private shipInstanceBatches: { mesh: THREE.InstancedMesh; ships: THREE.Object3D[] }[] = [];

  constructor(scene: THREE.Scene, map: MapDef, quality: Quality, overrides?: RenderOverrides) {
    this.scene = scene;
    this.map = map;
    this.quality = quality;
    this.renderOverrides = overrides;
    this.theme = map.theme;
    this.palette = map.palette;
    this.cfg = THEME_CONFIG[map.theme];
    this.isLow = quality === 'low';
    this.rng = mulberry(strSeed(map.id + ':' + map.name));
    this.kit = new TextureKit(`world:${map.id}`, quality);

    this.root.name = `world-${map.id}`;
    scene.add(this.root);

    this.softGlow = makeSoftCircleTexture(128, 2.2);
    this.softMist = makeSmokeTexture(128, 7);
    this.softEmber = makeSoftCircleTexture(64, 1.7);
    this.softAo = makeSoftCircleTexture(64, 2.6);
    this.unitPlane = new THREE.PlaneGeometry(1, 1);
    this.unitBox = new THREE.BoxGeometry(1, 1, 1);
    this.aoMat = new THREE.MeshBasicMaterial({
      color: '#000000',
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      alphaMap: this.softAo,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    scene.fog = new THREE.FogExp2(new THREE.Color(this.cfg.fogColor), this.cfg.fogDensity);
    scene.background = new THREE.Color(this.cfg.fogColor);

    this.sky = new SkyDome({
      top: this.cfg.skyTop,
      horizon: this.cfg.skyHorizon,
      accent: this.cfg.accent,
      sunColor: this.cfg.sunColor,
      cloudColor: this.cfg.cloudColor,
      cloudLit: this.cfg.cloudLit,
      sunDir: this.cfg.sunDir,
      cloudAmount: this.cfg.cloudAmount,
      storminess: this.cfg.storminess,
      starAmount: this.cfg.starAmount,
      auroraAmount: this.cfg.auroraAmount,
      quality,
    });
    this.root.add(this.sky.mesh);

    this.initPulses();
    this.buildLights();
    this.buildGround();
    for (const c of map.colliders) this.buildCollider(c);
    for (const r of map.ramps ?? []) this.buildRamp(r);
    this.buildTunnelLighting();
    this.buildFloorDecals();
    this.buildBoundary();
    this.buildExterior();
    if (this.theme === 'canyon') this.buildShrine();
    this.buildAtmosphere();
    if (this.theme === 'citadel') this.buildDropships();
    this.batchStaticBoxes();
    this.volumetrics = new Volumetrics(this.root, this.theme, quality, this.map.halfSize, overrides);
    this.applyPbrTuning();
    this.unsubscribeTuning = onTuningChange((path) => {
      if (path.startsWith('pbr.') || path.startsWith('postfx.volumetricFog') || path.startsWith('postfx.volumetricFog.')) {
        this.applyPbrTuning();
      }
    });
  }

  // -------------------------------------------------------------------------
  // Material library
  // -------------------------------------------------------------------------

  private cached<T extends THREE.Material>(key: string, make: () => T): T {
    const hit = this.matCache.get(key);
    if (hit) return hit as T;
    const m = make();
    this.matCache.set(key, m);
    return m;
  }

  private texMat(key: string, kind: SurfaceKind, o: TexMatOpts = {}): THREE.MeshStandardMaterial {
    return this.cached(key, () => {
      const set = this.kit.surface(kind, this.theme);
      const concrete = kind === 'rock' || kind === 'stone' || kind === 'ground' || kind === 'crate';
      const roughness = concrete && o.roughness === undefined ? TUNING_CONFIG.pbr.concreteRoughness : (o.roughness ?? 0.8);
      const metalness = o.metalness ?? 0.1;
      const pbr = TUNING_CONFIG.pbr;
      const envScale = o.envMapIntensity ?? 0.8;
      const m = new THREE.MeshStandardMaterial({
        map: set.map,
        roughness,
        metalness,
        color: o.color ?? '#ffffff',
        flatShading: o.flatShading ?? false,
        vertexColors: o.vertexColors ?? false,
        envMapIntensity: envScale * (metalness >= 0.4 ? pbr.metalEnvIntensity : pbr.envIntensity),
      });
      // Full PBR signal set: normal + roughness + metalness (when authored) + AO.
      const ultra = String(this.quality) === 'ultra';
      if (set.normalMap) {
        m.normalMap = set.normalMap;
        const ns = Math.max(0.25, Math.min(2.2, (o.bumpScale ?? 0.8) * (ultra ? 0.82 : 0.62)));
        m.normalScale.set(ns, ns);
      } else {
        m.bumpMap = set.bumpMap;
        m.bumpScale = o.bumpScale ?? 0.8;
      }
      if (set.roughnessMap) {
        m.roughnessMap = set.roughnessMap;
        // Wet dockyard surfaces (Harbor Zero / citadel, forge) read glossier on ultra.
        const wet = ultra && (this.theme === 'citadel' || this.theme === 'forge') && kind === 'ground';
        m.roughness = Math.min(1, roughness * 1.12 * (wet ? 0.72 : 1));
      }
      if (set.metalnessMap && metalness >= 0.4) {
        m.metalnessMap = set.metalnessMap;
      }
      // Authored cavity AO is ultra-only; lower tiers keep their original material shader cost.
      if (ultra) {
        if (set.aoMap) m.aoMap = set.aoMap;
        else if (concrete && set.roughnessMap) m.aoMap = set.roughnessMap;
        m.aoMapIntensity = 0.8;
      }
      m.userData.pbrBaseEnv = envScale;
      m.userData.pbrMetal = metalness >= 0.4;
      return m;
    });
  }

  /** Apply live PBR and atmosphere tuning to existing world resources. */
  private applyPbrTuning(): void {
    const pbr = TUNING_CONFIG.pbr;
    const fogCfg = TUNING_CONFIG.postfx.volumetricFog;
    const profile = resolveRenderProfile(this.quality, undefined, undefined, this.renderOverrides);
    for (const mat of this.matCache.values()) {
      const m = mat as THREE.MeshStandardMaterial;
      if (m.isMeshStandardMaterial) {
        const ud = m.userData as { pbrBaseEnv?: number; pbrMetal?: boolean };
        if (ud.pbrBaseEnv === undefined) {
          ud.pbrBaseEnv = m.envMapIntensity ?? 1;
          ud.pbrMetal = (m.metalness ?? 0) >= 0.45;
        }
        m.envMapIntensity = ud.pbrBaseEnv * (ud.pbrMetal ? pbr.metalEnvIntensity : pbr.envIntensity);
      }
    }
    this.aoMat.opacity = Math.max(0, Math.min(1, pbr.contactShadowOpacity));
    const fog = this.scene.fog;
    if (fog && (fog as THREE.FogExp2).isFogExp2) {
      const density = fog as THREE.FogExp2;
      density.density = this.cfg.fogDensity * Math.max(0, fogCfg.densityScale) * (profile.direct ? 0.65 : 1);
    }
    this.fill.intensity = this.cfg.fill.intensity;
    this.hemi.intensity = this.cfg.hemi.intensity;
    this.bounceLight.intensity = this.baseBounceIntensity;
    this.sun.intensity = this.baseSunIntensity;
    if (this.cascadeLight) this.cascadeLight.intensity = this.baseCascadeIntensity;
    if (this.sun.shadow) {
      this.sun.shadow.bias = pbr.shadowBias;
      this.sun.shadow.normalBias = pbr.shadowNormalBias;
    }
    if (this.cascadeLight?.shadow) {
      this.cascadeLight.shadow.bias = pbr.shadowBias * 0.8;
      this.cascadeLight.shadow.normalBias = pbr.shadowNormalBias * 0.8;
    }
  }

  private get groundMat(): THREE.MeshStandardMaterial {
    return this.texMat('ground', this.theme === 'frost' ? 'snow' : 'ground', {
      color: '#ffffff',
      roughness: this.theme === 'harbor' ? 0.78 : 0.93,
      metalness: this.theme === 'citadel' || this.theme === 'forge' ? 0.3 : this.theme === 'harbor' ? 0.14 : 0.04,
      bumpScale: 1.5,
      vertexColors: true,
      envMapIntensity: this.theme === 'harbor' ? 0.85 : 0.45,
    });
  }
  private get rockMat(): THREE.MeshStandardMaterial {
    return this.texMat('rock', 'rock', { roughness: 0.95, metalness: 0.03, bumpScale: 1.7, envMapIntensity: 0.3 });
  }
  private get farRockMat(): THREE.MeshStandardMaterial {
    return this.texMat('rock:far', 'rock', {
      color: this.cfg.farRockTint,
      roughness: 0.97,
      metalness: 0.0,
      bumpScale: 0.9,
      envMapIntensity: 0.16,
    });
  }
  private get snowPeakMat(): THREE.MeshStandardMaterial {
    return this.texMat('snow:peak', 'snow', { roughness: 0.66, metalness: 0.04, bumpScale: 1.1, envMapIntensity: 0.55 });
  }
  private get snowFarMat(): THREE.MeshStandardMaterial {
    return this.texMat('snow:far', 'snow', { color: this.cfg.farRockTint, roughness: 0.82, metalness: 0.0, bumpScale: 0.6, envMapIntensity: 0.3 });
  }
  private get stoneMat(): THREE.MeshStandardMaterial {
    return this.texMat('stone', 'stone', { roughness: 0.86, metalness: 0.12, bumpScale: 1.1, envMapIntensity: 0.45 });
  }
  private get stoneDark(): THREE.MeshStandardMaterial {
    return this.texMat('stone:dark', 'stone', { color: '#b9b3ab', roughness: 0.9, metalness: 0.14, bumpScale: 1.1, envMapIntensity: 0.4 });
  }
  private get gateMat(): THREE.MeshStandardMaterial {
    return this.texMat('gate', 'stone', { color: '#d8cabb', roughness: 0.58, metalness: 0.5, bumpScale: 0.95, envMapIntensity: 0.85 });
  }
  private get metalDark(): THREE.MeshStandardMaterial {
    return this.texMat('metal:dark', 'metal', {
      color: this.cfg.metal.dark,
      roughness: 0.58,
      metalness: 0.78,
      bumpScale: 0.55,
      envMapIntensity: 1.0,
    });
  }
  private get metalMid(): THREE.MeshStandardMaterial {
    return this.texMat('metal:mid', 'metal', {
      color: this.cfg.metal.mid,
      roughness: 0.48,
      metalness: 0.82,
      bumpScale: 0.55,
      envMapIntensity: 1.05,
    });
  }
  private get metalLight(): THREE.MeshStandardMaterial {
    return this.texMat('metal:light', 'metal', {
      color: this.cfg.metal.light,
      roughness: 0.36,
      metalness: 0.88,
      bumpScale: 0.45,
      envMapIntensity: 1.15,
    });
  }
  private get crateMat(): THREE.MeshStandardMaterial {
    return this.texMat('crate', 'crate', { roughness: 0.62, metalness: 0.45, bumpScale: 0.9, envMapIntensity: 0.85 });
  }
  private get darkMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'dark',
      () => new THREE.MeshStandardMaterial({ color: '#0c0f14', roughness: 0.74, metalness: 0.55, envMapIntensity: 0.5 }),
    );
  }
  private get accentMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'accent',
      () =>
        new THREE.MeshStandardMaterial({
          color: this.cfg.accent,
          emissive: this.cfg.accent,
          emissiveIntensity: 0.85,
          roughness: 0.46,
          metalness: 0.35,
        }),
    );
  }
  private get accentSoftMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'accentSoft',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#1c2024',
          emissive: this.cfg.accent,
          emissiveIntensity: 0.34,
          roughness: 0.52,
          metalness: 0.3,
        }),
    );
  }
  private get railMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'rail',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#1d2126',
          emissive: this.cfg.accent,
          emissiveIntensity: 0.14,
          roughness: 0.5,
          metalness: 0.45,
        }),
    );
  }
  private get accentHotMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'accentHot',
      () =>
        new THREE.MeshStandardMaterial({
          color: this.cfg.accent,
          emissive: this.cfg.accent,
          emissiveIntensity: 1.15,
          roughness: 0.42,
          metalness: 0.3,
        }),
    );
  }
  private get warmMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'warm',
      () =>
        new THREE.MeshStandardMaterial({
          color: this.cfg.metal.warm,
          emissive: this.cfg.metal.warm,
          emissiveIntensity: 0.7,
          roughness: 0.46,
          metalness: 0.25,
        }),
    );
  }
  /** Painted amber hazard plates: readable in daylight, faintly glowing. */
  private get hazardMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'hazard',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#c9a05c',
          emissive: this.cfg.metal.warm,
          emissiveIntensity: 0.42,
          roughness: 0.55,
          metalness: 0.3,
        }),
    );
  }
  private get warmSoftMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'warmSoft',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#1c1813',
          emissive: this.cfg.metal.warm,
          emissiveIntensity: 0.65,
          roughness: 0.45,
          metalness: 0.2,
        }),
    );
  }
  private get windowAccentMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'win:accent',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#161c22',
          emissive: this.cfg.accent,
          emissiveIntensity: 0.42,
          roughness: 0.22,
          metalness: 0.35,
        }),
    );
  }
  private get windowWarmMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'win:warm',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#1d1812',
          emissive: this.cfg.metal.warm,
          emissiveIntensity: 0.55,
          roughness: 0.22,
          metalness: 0.3,
        }),
    );
  }
  private get windowFrameMat(): THREE.MeshStandardMaterial {
    return this.cached(
      'win:frame',
      () =>
        new THREE.MeshStandardMaterial({
          color: '#12141c',
          roughness: 0.5,
          metalness: 0.65,
        }),
    );
  }
  private get iceMat(): THREE.MeshPhysicalMaterial {
    return this.cached(
      'ice',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#bfeeff',
          roughness: 0.12,
          metalness: 0.05,
          clearcoat: 1,
          clearcoatRoughness: 0.08,
          emissive: new THREE.Color(this.cfg.accent),
          emissiveIntensity: 0.18,
          transparent: true,
          opacity: 0.9,
          envMapIntensity: 1.5,
          flatShading: true,
        }),
    );
  }
  /** Heavy structural deck material for elevated platforms (theme aware). */
  private get structureDeckMat(): THREE.MeshStandardMaterial {
    if (this.theme === 'canyon' || this.theme === 'desert') {
      return this.texMat('struct:deck', 'stone', {
        color: this.theme === 'desert' ? '#d8ccb6' : '#d4cbbd',
        roughness: 0.84,
        metalness: 0.1,
        bumpScale: 1.05,
        envMapIntensity: 0.5,
      });
    }
    if (this.theme === 'frost') {
      return this.texMat('struct:deck', 'metal', {
        color: '#a9bcc9',
        roughness: 0.46,
        metalness: 0.58,
        bumpScale: 0.6,
        envMapIntensity: 1.0,
      });
    }
    return this.texMat('struct:deck', 'metal', {
      color: this.cfg.metal.mid,
      roughness: 0.5,
      metalness: 0.78,
      bumpScale: 0.55,
      envMapIntensity: 1.05,
    });
  }

  /** Thick concrete/steel mass for tunnel walls and ceilings (theme aware). */
  private get tunnelMassMat(): THREE.MeshStandardMaterial {
    if (this.theme === 'canyon' || this.theme === 'desert') return this.stoneDark;
    if (this.theme === 'harbor') {
      return this.texMat('struct:tunnel', 'stone', {
        color: '#737d87',
        roughness: 0.82,
        metalness: 0.18,
        bumpScale: 1.0,
        envMapIntensity: 0.55,
      });
    }
    if (this.theme === 'frost') {
      return this.texMat('struct:tunnel', 'metal', {
        color: '#66798a',
        roughness: 0.52,
        metalness: 0.46,
        bumpScale: 0.7,
        envMapIntensity: 0.85,
      });
    }
    return this.texMat('struct:tunnel', 'metal', {
      color: this.cfg.metal.dark,
      roughness: 0.6,
      metalness: 0.66,
      bumpScale: 0.7,
      envMapIntensity: 0.9,
    });
  }

  /**
   * Textured matte stone panel facing the tunnel interior. Direct light does not
   * reach the underside of a roof slab, so a warm emissive map carries the panel
   * texture instead of leaving it black or mirroring the sky environment.
   */
  private get tunnelInteriorMat(): THREE.MeshStandardMaterial {
    return this.cached('struct:tunnel:interior', () => {
      const set = this.kit.surface('stone', this.theme);
      return new THREE.MeshStandardMaterial({
        map: set.map,
        normalMap: set.normalMap ?? undefined,
        color: '#807a70',
        roughness: 0.94,
        metalness: 0,
        envMapIntensity: 0.05,
        emissive: new THREE.Color('#b8ad9c'),
        emissiveMap: set.map,
        emissiveIntensity: 0.32,
      });
    });
  }

  /** Pale steel ribs under tunnel ceilings, readable against the dark panel. */
  private get tunnelRibMat(): THREE.MeshStandardMaterial {
    return this.cached('struct:tunnel:rib', () => {
      const set = this.kit.surface('metal', this.theme);
      return new THREE.MeshStandardMaterial({
        map: set.map,
        color: '#d0c8b8',
        roughness: 0.65,
        metalness: 0.1,
        envMapIntensity: 0.12,
        emissive: new THREE.Color('#c8bfae'),
        emissiveMap: set.map,
        emissiveIntensity: 0.55,
      });
    });
  }

  /** Cheap emissive strip light for tunnel ceilings. */
  private get tunnelLightMat(): THREE.MeshBasicMaterial {
    return this.cached(
      'struct:tunnel:light',
      () => new THREE.MeshBasicMaterial({ color: '#ffe1ae', toneMapped: false }),
    );
  }

  private get iceCrystalMat(): THREE.MeshPhysicalMaterial {
    return this.cached(
      'ice:crystal',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#d4e2ea',
          roughness: 0.14,
          metalness: 0.02,
          clearcoat: 1,
          emissive: new THREE.Color(this.cfg.accent),
          emissiveIntensity: 0.3,
          transparent: true,
          opacity: 0.86,
          envMapIntensity: 1.6,
        }),
    );
  }

  private glow(color: string, opacity: number, additive = true): THREE.MeshBasicMaterial {
    return this.cached(`glow:${color}:${opacity}:${additive}`, () =>
      new THREE.MeshBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity: Math.min(1, opacity * 0.65),
        blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
        depthWrite: false,
      }),
    );
  }

  private initPulses(): void {
    this.pulses.push(
      { mats: [this.accentMat], base: 0.82, amp: 0.14, speed: 1.4, phase: 0 },
      { mats: [this.accentSoftMat], base: 0.32, amp: 0.06, speed: 1.2, phase: 0.8 },
      { mats: [this.accentHotMat], base: 1.12, amp: 0.2, speed: 1.6, phase: 0.4 },
      { mats: [this.warmMat], base: 0.68, amp: 0.1, speed: 1.1, phase: 1.7 },
    );
  }

  // -------------------------------------------------------------------------
  // Small builders
  // -------------------------------------------------------------------------

  private addBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    opts: {
      tile?: number;
      cast?: boolean;
      receive?: boolean;
      rx?: number;
      ry?: number;
      rz?: number;
      unit?: boolean;
    } = {},
  ): THREE.Mesh {
    const owned = !opts.unit;
    const geo = opts.unit ? this.unitBox : boxWithWorldUV(w, h, d, opts.tile ?? 2.6);
    const mesh = new THREE.Mesh(geo, material);
    if (opts.unit) mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    if (opts.rx !== undefined) mesh.rotation.x = opts.rx;
    if (opts.ry !== undefined) mesh.rotation.y = opts.ry;
    if (opts.rz !== undefined) mesh.rotation.z = opts.rz;
    mesh.castShadow = opts.cast ?? false;
    mesh.receiveShadow = opts.receive ?? false;
    parent.add(mesh);
    this.staticBoxes.push({ mesh, material, ownsGeometry: owned });
    return mesh;
  }

  /**
   * Collapse completed static geometry into a small number of batches. Static
   * boxes merge per material/shadow bucket, and static instanced meshes that
   * share geometry and material fold into one instanced draw. Descendants of
   * animated groups (spinning rings, swaying cable pods, ships) stay separate
   * so their parent transforms keep animating them.
   */
  private batchStaticBoxes(): void {
    this.root.updateMatrixWorld(true);
    const dynamicRoots = new Set<THREE.Object3D>();
    for (const s of this.spins) dynamicRoots.add(s.obj);
    for (const s of this.swayers) dynamicRoots.add(s.pivot);
    for (const b of this.bobbing) dynamicRoots.add(b.obj);
    for (const s of this.ships) dynamicRoots.add(s.obj);
    const isDynamic = (obj: THREE.Object3D): boolean => {
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== this.root) {
        if (dynamicRoots.has(cur)) return true;
        cur = cur.parent;
      }
      return false;
    };

    interface BoxBucket {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      renderOrder: number;
      sources: THREE.BufferGeometry[];
      owned: THREE.BufferGeometry[];
      meshes: THREE.Mesh[];
    }
    const buckets = new Map<string, BoxBucket>();
    for (const entry of this.staticBoxes) {
      const mesh = entry.mesh;
      if (!mesh.parent || isDynamic(mesh)) continue;
      mesh.updateWorldMatrix(true, false);
      const key = `${entry.material.uuid}:${mesh.castShadow ? 1 : 0}:${mesh.receiveShadow ? 1 : 0}:${mesh.renderOrder}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          material: entry.material,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          renderOrder: mesh.renderOrder,
          sources: [],
          owned: [],
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      const source = mesh.geometry.clone();
      source.applyMatrix4(mesh.matrixWorld);
      bucket.sources.push(source);
      if (entry.ownsGeometry) bucket.owned.push(mesh.geometry);
      bucket.meshes.push(mesh);
    }
    for (const bucket of buckets.values()) {
      let merged: THREE.BufferGeometry | null = null;
      try {
        merged = mergeGeometries(bucket.sources, false);
      } catch {
        merged = null;
      }
      if (!merged) {
        for (const source of bucket.sources) source.dispose();
        continue;
      }
      for (const source of bucket.sources) source.dispose();
      for (const owned of bucket.owned) owned.dispose();
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const batch = new THREE.Mesh(merged, bucket.material);
      batch.name = 'static-world-batch';
      batch.castShadow = bucket.castShadow;
      batch.receiveShadow = bucket.receiveShadow;
      batch.renderOrder = bucket.renderOrder;
      batch.matrixAutoUpdate = false;
      this.root.add(batch);
      for (const mesh of bucket.meshes) mesh.removeFromParent();
    }
    this.staticBoxes.length = 0;

    interface InstanceBucket {
      geometry: THREE.BufferGeometry;
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      renderOrder: number;
      meshes: THREE.InstancedMesh[];
      total: number;
    }
    const instanceBuckets = new Map<string, InstanceBucket>();
    this.root.traverse((obj) => {
      const inst = obj as THREE.InstancedMesh;
      if (!inst.isInstancedMesh || isDynamic(inst)) return;
      if (Array.isArray(inst.material) || inst.count <= 0) return;
      const key = `${inst.geometry.uuid}:${inst.material.uuid}:${inst.castShadow ? 1 : 0}:${inst.receiveShadow ? 1 : 0}:${inst.renderOrder}`;
      let bucket = instanceBuckets.get(key);
      if (!bucket) {
        bucket = {
          geometry: inst.geometry,
          material: inst.material,
          castShadow: inst.castShadow,
          receiveShadow: inst.receiveShadow,
          renderOrder: inst.renderOrder,
          meshes: [],
          total: 0,
        };
        instanceBuckets.set(key, bucket);
      }
      bucket.meshes.push(inst);
      bucket.total += inst.count;
    });
    const local = new THREE.Matrix4();
    for (const bucket of instanceBuckets.values()) {
      if (bucket.meshes.length < 2) continue;
      const combined = new THREE.InstancedMesh(bucket.geometry, bucket.material, bucket.total);
      combined.name = 'static-instance-batch';
      combined.castShadow = bucket.castShadow;
      combined.receiveShadow = bucket.receiveShadow;
      combined.renderOrder = bucket.renderOrder;
      combined.frustumCulled = false;
      let index = 0;
      for (const mesh of bucket.meshes) {
        mesh.updateWorldMatrix(true, false);
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, local);
          local.premultiply(mesh.matrixWorld);
          combined.setMatrixAt(index++, local);
        }
      }
      combined.instanceMatrix.needsUpdate = true;
      this.root.add(combined);
      for (const mesh of bucket.meshes) {
        mesh.removeFromParent();
        mesh.dispose();
      }
    }

    interface MeshBucket {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      renderOrder: number;
      meshes: THREE.Mesh[];
    }
    const meshBuckets = new Map<string, MeshBucket>();
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      if (mesh.name === 'static-world-batch' || Array.isArray(mesh.material)) return;
      const mat = mesh.material;
      if ((mat as THREE.ShaderMaterial).isShaderMaterial || mat.transparent || mat.depthWrite === false) return;
      if (!mesh.geometry || !mesh.geometry.attributes.position || isDynamic(mesh)) return;
      const attrs = Object.keys(mesh.geometry.attributes).sort().join(',');
      const key = `${mat.uuid}:${mesh.castShadow ? 1 : 0}:${mesh.receiveShadow ? 1 : 0}:${mesh.renderOrder}:${mesh.geometry.index ? 1 : 0}:${attrs}`;
      let bucket = meshBuckets.get(key);
      if (!bucket) {
        bucket = {
          material: mat,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          renderOrder: mesh.renderOrder,
          meshes: [],
        };
        meshBuckets.set(key, bucket);
      }
      bucket.meshes.push(mesh);
    });
    const retired = new Set<THREE.BufferGeometry>();
    for (const bucket of meshBuckets.values()) {
      if (bucket.meshes.length < 2) continue;
      const sources: THREE.BufferGeometry[] = [];
      for (const mesh of bucket.meshes) {
        mesh.updateWorldMatrix(true, false);
        const source = mesh.geometry.clone();
        source.applyMatrix4(mesh.matrixWorld);
        sources.push(source);
      }
      let merged: THREE.BufferGeometry | null = null;
      try {
        merged = mergeGeometries(sources, false);
      } catch {
        merged = null;
      }
      if (!merged) {
        for (const source of sources) source.dispose();
        continue;
      }
      for (const source of sources) source.dispose();
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const batch = new THREE.Mesh(merged, bucket.material);
      batch.name = 'static-mesh-batch';
      batch.castShadow = bucket.castShadow;
      batch.receiveShadow = bucket.receiveShadow;
      batch.renderOrder = bucket.renderOrder;
      batch.matrixAutoUpdate = false;
      this.root.add(batch);
      for (const mesh of bucket.meshes) {
        retired.add(mesh.geometry);
        mesh.removeFromParent();
      }
    }
    if (retired.size > 0) {
      const live = new Set<THREE.BufferGeometry>();
      this.root.traverse((obj) => {
        const holder = obj as THREE.Mesh;
        if (holder.isMesh && holder.geometry) live.add(holder.geometry);
      });
      for (const geo of retired) {
        if (live.has(geo)) continue;
        if (geo === this.unitBox || geo === this.unitPlane || geo === this.sphereGeo || geo === this.octaGeo || geo === this.chipGeo) continue;
        geo.dispose();
      }
    }

    this.batchMovingInstances();
    this.batchAnchoredGeometry(dynamicRoots);
  }

  /** Shared instancing for the cable pods and dropships keeps their motion with fewer draws. */
  private batchMovingInstances(): void {
    this.batchPodInstances();
    this.batchShipInstances();
  }

  private batchPodInstances(): void {
    interface PodMeshGroup {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      renderOrder: number;
      meshes: THREE.Mesh[];
    }
    interface PodUnit {
      pivot: THREE.Object3D;
      podG: THREE.Group;
      inverse: THREE.Matrix4;
      groups: Map<string, PodMeshGroup>;
    }
    const units: PodUnit[] = [];
    for (const swayer of this.swayers) {
      const pivot = swayer.pivot;
      pivot.updateWorldMatrix(true, true);
      let podG: THREE.Group | null = null;
      for (const child of pivot.children) {
        const group = child as THREE.Group;
        if (group.isGroup && group.children.length > 0) {
          podG = group;
          break;
        }
      }
      if (!podG) continue;
      const inverse = podG.matrixWorld.clone().invert();
      const groups = new Map<string, PodMeshGroup>();
      podG.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || !mesh.visible) return;
        if (Array.isArray(mesh.material)) return;
        const mat = mesh.material as THREE.Material | undefined;
        if (!mat || (mat as THREE.ShaderMaterial).isShaderMaterial) return;
        const geo = mesh.geometry as THREE.BufferGeometry | undefined;
        if (!geo || !geo.attributes.position) return;
        const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${geometryBatchKey(geo)}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            material: mat,
            castShadow: mesh.castShadow,
            receiveShadow: mesh.receiveShadow,
            renderOrder: mesh.renderOrder,
            meshes: [],
          };
          groups.set(key, group);
        }
        group.meshes.push(mesh);
      });
      if (groups.size > 0) units.push({ pivot, podG, inverse, groups });
    }
    if (units.length < 2) return;
    const layoutScratch = new THREE.Matrix4();
    for (const unit of units) {
      const keyed = new Map<string, PodMeshGroup>();
      for (const [baseKey, group] of unit.groups) {
        const layout = groupLayoutSignature(group.meshes, unit.inverse, layoutScratch);
        keyed.set(`${baseKey}|layout:${layout}`, group);
      }
      unit.groups = keyed;
    }
    const keys = new Set<string>();
    for (const unit of units) for (const key of unit.groups.keys()) keys.add(key);
    const localMatrix = new THREE.Matrix4();
    const retired = new Set<THREE.BufferGeometry>();
    for (const key of keys) {
      const members = units.filter((unit) => unit.groups.has(key));
      if (members.length === 0) continue;
      const first = members[0];
      const firstGroup = first.groups.get(key)!;
      const sources: THREE.BufferGeometry[] = [];
      for (const mesh of firstGroup.meshes) {
        mesh.updateWorldMatrix(true, false);
        localMatrix.multiplyMatrices(first.inverse, mesh.matrixWorld);
        const source = mesh.geometry.clone();
        source.applyMatrix4(localMatrix);
        sources.push(source);
      }
      let merged: THREE.BufferGeometry | null = null;
      try {
        merged = mergeGeometries(sources, false);
      } catch {
        merged = null;
      }
      for (const source of sources) source.dispose();
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const instance = new THREE.InstancedMesh(merged, firstGroup.material, members.length);
      instance.name = 'world-instance-batch';
      instance.castShadow = firstGroup.castShadow;
      instance.receiveShadow = firstGroup.receiveShadow;
      instance.renderOrder = firstGroup.renderOrder;
      instance.frustumCulled = false;
      instance.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const pivots: THREE.Object3D[] = [];
      const bases: THREE.Matrix4[] = [];
      for (let i = 0; i < members.length; i++) {
        const unit = members[i];
        const group = unit.groups.get(key)!;
        pivots.push(unit.pivot);
        unit.podG.updateMatrix();
        bases.push(unit.podG.matrix.clone());
        for (const mesh of group.meshes) {
          retired.add(mesh.geometry);
          mesh.removeFromParent();
        }
      }
      for (let i = 0; i < members.length; i++) {
        pivots[i].updateMatrix();
        this._instanceMatrix.multiplyMatrices(pivots[i].matrix, bases[i]);
        instance.setMatrixAt(i, this._instanceMatrix);
      }
      instance.instanceMatrix.needsUpdate = true;
      this.root.add(instance);
      this.podInstanceBatches.push({ mesh: instance, pivots, bases });
    }
    this.disposeRetiredGeometry(retired);
  }

  private batchShipInstances(): void {
    if (this.ships.length < 2) return;
    interface ShipMeshGroup {
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      renderOrder: number;
      meshes: THREE.Mesh[];
    }
    interface ShipUnit {
      ship: THREE.Object3D;
      inverse: THREE.Matrix4;
      groups: Map<string, ShipMeshGroup>;
    }
    const units: ShipUnit[] = [];
    for (const entry of this.ships) {
      const ship = entry.obj;
      ship.updateWorldMatrix(true, true);
      const inverse = ship.matrixWorld.clone().invert();
      const groups = new Map<string, ShipMeshGroup>();
      ship.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh || !mesh.visible) return;
        if (Array.isArray(mesh.material)) return;
        const mat = mesh.material as THREE.Material | undefined;
        if (!mat || (mat as THREE.ShaderMaterial).isShaderMaterial) return;
        const geo = mesh.geometry as THREE.BufferGeometry | undefined;
        if (!geo || !geo.attributes.position) return;
        const key = `${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${geometryBatchKey(geo)}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            material: mat,
            castShadow: mesh.castShadow,
            receiveShadow: mesh.receiveShadow,
            renderOrder: mesh.renderOrder,
            meshes: [],
          };
          groups.set(key, group);
        }
        group.meshes.push(mesh);
      });
      if (groups.size > 0) units.push({ ship, inverse, groups });
    }
    if (units.length < 2) return;
    const layoutScratch = new THREE.Matrix4();
    for (const unit of units) {
      const keyed = new Map<string, ShipMeshGroup>();
      for (const [baseKey, group] of unit.groups) {
        const layout = groupLayoutSignature(group.meshes, unit.inverse, layoutScratch);
        keyed.set(`${baseKey}|layout:${layout}`, group);
      }
      unit.groups = keyed;
    }
    const keys = new Set<string>();
    for (const unit of units) for (const key of unit.groups.keys()) keys.add(key);
    const localMatrix = new THREE.Matrix4();
    const retired = new Set<THREE.BufferGeometry>();
    for (const key of keys) {
      const members = units.filter((unit) => unit.groups.has(key));
      if (members.length < 2) continue;
      const first = members[0];
      const firstGroup = first.groups.get(key)!;
      const sources: THREE.BufferGeometry[] = [];
      for (const mesh of firstGroup.meshes) {
        mesh.updateWorldMatrix(true, false);
        localMatrix.multiplyMatrices(first.inverse, mesh.matrixWorld);
        const source = mesh.geometry.clone();
        source.applyMatrix4(localMatrix);
        sources.push(source);
      }
      let merged: THREE.BufferGeometry | null = null;
      try {
        merged = mergeGeometries(sources, false);
      } catch {
        merged = null;
      }
      for (const source of sources) source.dispose();
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const instance = new THREE.InstancedMesh(merged, firstGroup.material, members.length);
      instance.name = 'world-instance-batch';
      instance.castShadow = firstGroup.castShadow;
      instance.receiveShadow = firstGroup.receiveShadow;
      instance.renderOrder = firstGroup.renderOrder;
      instance.frustumCulled = false;
      instance.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const ships: THREE.Object3D[] = [];
      for (const unit of members) {
        ships.push(unit.ship);
        const group = unit.groups.get(key)!;
        for (const mesh of group.meshes) {
          retired.add(mesh.geometry);
          mesh.removeFromParent();
        }
      }
      for (let i = 0; i < ships.length; i++) {
        ships[i].updateMatrix();
        instance.setMatrixAt(i, ships[i].matrix);
      }
      instance.instanceMatrix.needsUpdate = true;
      this.root.add(instance);
      this.shipInstanceBatches.push({ mesh: instance, ships });
    }
    this.disposeRetiredGeometry(retired);
  }

  private disposeRetiredGeometry(retired: Set<THREE.BufferGeometry>): void {
    if (retired.size === 0) return;
    const live = new Set<THREE.BufferGeometry>();
    this.root.traverse((obj) => {
      const holder = obj as THREE.Mesh;
      if (holder.isMesh && holder.geometry) live.add(holder.geometry);
    });
    for (const geo of retired) {
      if (live.has(geo)) continue;
      if (geo === this.unitBox || geo === this.unitPlane || geo === this.sphereGeo || geo === this.octaGeo || geo === this.chipGeo) continue;
      geo.dispose();
    }
  }

  /**
   * Batch remaining geometry in the coordinate space of its nearest animated
   * root (or the world root when static). Merged meshes become children of that
   * anchor, so spinning rings, swaying cable pods and moving dropships keep
   * animating as one draw per material instead of dozens of child draws.
   * Order-independent transparent geometry (additive glows and black contact
   * shadows) folds into per-material batches. Normal-blended translucent surfaces
   * such as puddles and ice crystals stay separate so depth sorting remains exact.
   */
  private batchAnchoredGeometry(dynamicRoots: Set<THREE.Object3D>): void {
    this.root.updateMatrixWorld(true);
    const anchorFor = (mesh: THREE.Mesh): THREE.Object3D => {
      let cur = mesh.parent;
      while (cur && cur !== this.root) {
        if (dynamicRoots.has(cur)) return cur;
        cur = cur.parent;
      }
      return this.root;
    };
    interface AnchorBucket {
      anchor: THREE.Object3D;
      material: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      renderOrder: number;
      meshes: THREE.Mesh[];
    }
    const buckets = new Map<string, AnchorBucket>();
    this.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh) return;
      if (!mesh.visible || !mesh.parent || dynamicRoots.has(mesh)) return;
      if (mesh.name === 'static-world-batch' || mesh.name === 'static-mesh-batch' || mesh.name === 'static-instance-batch') return;
      if (Array.isArray(mesh.material)) return;
      const mat = mesh.material as THREE.Material | undefined;
      if (!mat || (mat as THREE.ShaderMaterial).isShaderMaterial) return;
      if (mat.transparent) {
        const orderIndependent = mat.blending === THREE.AdditiveBlending || mat === this.aoMat;
        if (!orderIndependent) return;
      }
      const geo = mesh.geometry as THREE.BufferGeometry | undefined;
      if (!geo || !geo.attributes.position) return;
      if (Object.keys(geo.morphAttributes).length > 0) return;
      const anchor = anchorFor(mesh);
      const dynamicAnchor = anchor !== this.root;
      // Static opaque meshes were already folded by the earlier static pass.
      if (!dynamicAnchor && !mat.transparent && mat.depthWrite !== false) return;
      const key = `${anchor.uuid}|${mat.uuid}|${mesh.castShadow ? 1 : 0}|${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${geometryBatchKey(geo)}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = {
          anchor,
          material: mat,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          renderOrder: mesh.renderOrder,
          meshes: [],
        };
        buckets.set(key, bucket);
      }
      bucket.meshes.push(mesh);
    });
    const localMatrix = new THREE.Matrix4();
    const anchorInverse = new Map<string, THREE.Matrix4>();
    const retired = new Set<THREE.BufferGeometry>();
    for (const bucket of buckets.values()) {
      if (bucket.meshes.length < 2) continue;
      const anchor = bucket.anchor;
      anchor.updateWorldMatrix(true, false);
      let inverse = anchorInverse.get(anchor.uuid);
      if (!inverse) {
        inverse = anchor.matrixWorld.clone().invert();
        anchorInverse.set(anchor.uuid, inverse);
      }
      const sources: THREE.BufferGeometry[] = [];
      for (const mesh of bucket.meshes) {
        mesh.updateWorldMatrix(true, false);
        localMatrix.multiplyMatrices(inverse, mesh.matrixWorld);
        const source = mesh.geometry.clone();
        source.applyMatrix4(localMatrix);
        sources.push(source);
      }
      let merged: THREE.BufferGeometry | null = null;
      try {
        merged = mergeGeometries(sources, false);
      } catch {
        merged = null;
      }
      if (!merged) {
        for (const source of sources) source.dispose();
        continue;
      }
      for (const source of sources) source.dispose();
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const batch = new THREE.Mesh(merged, bucket.material);
      batch.name = 'world-batch';
      batch.castShadow = bucket.castShadow;
      batch.receiveShadow = bucket.receiveShadow;
      batch.renderOrder = bucket.renderOrder;
      batch.matrixAutoUpdate = false;
      anchor.add(batch);
      for (const mesh of bucket.meshes) {
        retired.add(mesh.geometry);
        mesh.removeFromParent();
      }
    }
    if (retired.size === 0) return;
    const live = new Set<THREE.BufferGeometry>();
    this.root.traverse((obj) => {
      const holder = obj as THREE.Mesh;
      if (holder.isMesh && holder.geometry) live.add(holder.geometry);
    });
    for (const geo of retired) {
      if (live.has(geo)) continue;
      if (geo === this.unitBox || geo === this.unitPlane || geo === this.sphereGeo || geo === this.octaGeo || geo === this.chipGeo) continue;
      geo.dispose();
    }
  }

  private addGlowSprite(
    parent: THREE.Object3D,
    color: string,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    opacity: number,
  ): THREE.Sprite {
    const mat = new THREE.SpriteMaterial({
      map: this.softGlow,
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(x, y, z);
    sprite.scale.set(sx, sy, 1);
    parent.add(sprite);
    return sprite;
  }

  private addPoint(
    x: number,
    y: number,
    z: number,
    color: string,
    intensity: number,
    distance: number,
    speed = 0.8,
    phase = 0,
  ): void {
    // Cap world point lights: every fixed light costs per-fragment work in every
    // PBR shader alongside the effects light pool.
    if (this.pointLights.length >= 1) return;
    const light = new THREE.PointLight(new THREE.Color(color), intensity, distance, 2);
    light.position.set(x, y, z);
    this.root.add(light);
    this.pointLights.push({ light, base: intensity, speed, phase });
  }

  private getSphereGeo(): THREE.SphereGeometry {
    if (!this.sphereGeo) this.sphereGeo = new THREE.SphereGeometry(1, 14, 10);
    return this.sphereGeo;
  }

  private getOcta(): THREE.OctahedronGeometry {
    if (!this.octaGeo) this.octaGeo = new THREE.OctahedronGeometry(1, 0);
    return this.octaGeo;
  }

  private getChipGeo(): THREE.BufferGeometry {
    if (!this.chipGeo) this.chipGeo = makeRockGeometry(777, 0);
    return this.chipGeo;
  }

  // -------------------------------------------------------------------------
  // Sky & lights
  // -------------------------------------------------------------------------

  private buildLights(): void {
    const c = this.cfg;
    const pbr = TUNING_CONFIG.pbr;
    const profile = resolveRenderProfile(this.quality, undefined, undefined, this.renderOverrides);
    this.hemi = new THREE.HemisphereLight(new THREE.Color(c.hemi.sky), new THREE.Color(c.hemi.ground), c.hemi.intensity);
    this.root.add(this.hemi);

    // Key sunlight. On high quality a second, tighter soft-shadow light acts as a
    // near-field cascade: both lights share the sun direction, so the near map
    // sharpens contact shadows while the wide cascade keeps long arena shadows.
    const split = profile.cascadeShadows ? 0.6 : 1;
    this.baseSunIntensity = c.sunLight.intensity * split;
    this.baseCascadeIntensity = c.sunLight.intensity * (1 - split);
    this.sun = new THREE.DirectionalLight(new THREE.Color(c.sunLight.color), this.baseSunIntensity);
    this.sun.position.set(c.sunLight.pos[0], c.sunLight.pos[1], c.sunLight.pos[2]);
    this.sun.target.position.set(0, 0, 0);
    if (!this.isLow) {
      this.sun.castShadow = true;
      const size = qualityShadowSize(this.quality, this.renderOverrides);
      this.sun.shadow.mapSize.set(size, size);
      const cam = this.sun.shadow.camera;
      const ext = this.map.halfSize + 16;
      cam.near = 12;
      cam.far = 260;
      cam.left = -ext;
      cam.right = ext;
      cam.top = ext;
      cam.bottom = -ext;
      cam.updateProjectionMatrix();
      this.sun.shadow.bias = pbr.shadowBias;
      this.sun.shadow.normalBias = pbr.shadowNormalBias;
    }
    this.root.add(this.sun, this.sun.target);

    if (profile.cascadeShadows) {
      const near = new THREE.DirectionalLight(new THREE.Color(c.sunLight.color), this.baseCascadeIntensity);
      this.cascadeOffsetX = c.sunLight.pos[0] * 0.72;
      this.cascadeOffsetY = c.sunLight.pos[1] * 0.85;
      this.cascadeOffsetZ = c.sunLight.pos[2] * 0.72;
      near.position.set(this.cascadeOffsetX, this.cascadeOffsetY, this.cascadeOffsetZ);
      near.target.position.set(0, 0, 0);
      near.castShadow = true;
      const nearSize = this.quality === 'ultra'
        ? Math.max(512, Math.min(2048, Math.round(qualityShadowSize('ultra', this.renderOverrides) * 0.5)))
        : Math.max(1024, qualityShadowSize('high'));
      near.shadow.mapSize.set(nearSize, nearSize);
      const ncam = near.shadow.camera;
      const nExt = Math.min(28, this.map.halfSize * 0.65);
      this.cascadeSnap = Math.max(0.25, (nExt * 2) / 64);
      ncam.near = 6;
      ncam.far = 200;
      ncam.left = -nExt;
      ncam.right = nExt;
      ncam.top = nExt;
      ncam.bottom = -nExt;
      ncam.updateProjectionMatrix();
      near.shadow.bias = pbr.shadowBias * 0.8;
      near.shadow.normalBias = pbr.shadowNormalBias * 0.8;
      this.root.add(near, near.target);
      this.cascadeLight = near;
    }

    // Warm/cool bounce fill from the ground palette, tied to hemisphere energy.
    this.baseBounceIntensity = c.hemi.intensity * Math.max(0, pbr.bounceLightIntensity);
    this.bounceLight = new THREE.DirectionalLight(
      new THREE.Color(this.theme === 'frost' ? '#bfe3ff' : this.palette.groundAlt),
      this.baseBounceIntensity,
    );
    this.bounceLight.position.set(-c.sunLight.pos[0] * 0.55, -14, -c.sunLight.pos[2] * 0.45);
    this.bounceLight.target.position.set(0, 2, 0);
    this.root.add(this.bounceLight, this.bounceLight.target);

    this.fill = new THREE.DirectionalLight(new THREE.Color(c.fill.color), c.fill.intensity);
    this.fill.position.set(c.fill.pos[0], c.fill.pos[1], c.fill.pos[2]);
    this.root.add(this.fill);
  }

  /**
   * Keeps the SkyDome centered horizontally on the camera and moves the high-resolution
   * near shadow cascade to follow the active camera, snapping to world texel increments
   * so shadow edges never shimmer. Zero allocations.
   */
  updateCascadeShadow(cx: number, cz: number): void {
    this.sky.mesh.position.set(cx, 0, cz);
    const near = this.cascadeLight;
    if (!near) return;
    const snap = this.cascadeSnap;
    const sx = Math.round(cx / snap) * snap;
    const sz = Math.round(cz / snap) * snap;
    if (near.target.position.x === sx && near.target.position.z === sz) return;
    near.target.position.set(sx, 0, sz);
    near.position.set(sx + this.cascadeOffsetX, this.cascadeOffsetY, sz + this.cascadeOffsetZ);
    near.target.updateMatrixWorld();
  }

  // -------------------------------------------------------------------------
  // Ground
  // -------------------------------------------------------------------------

  private buildGround(): void {
    // Grows with the arena so exterior scenery around +-86 m maps stays on terrain.
    const size = Math.max(320, Math.ceil((this.map.halfSize * 2 + 280) / 20) * 20);
    const segBase = this.isLow ? 28 : this.quality === 'medium' ? 56 : 84;
    const seg = Math.max(28, Math.round(segBase * (size / 320)));
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const flatR = this.map.halfSize + 6;
    const hs = this.map.halfSize;
    const seed = strSeed(this.map.id + ':terrain');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const yLocal = pos.getY(i);
      const r = Math.hypot(x, yLocal);
      let elev = 0;
      if (this.theme === 'harbor') {
        // Concrete dockyard pier stays dead-flat inside the seawall, then drops into deep harbor water.
        const maxAxis = Math.max(Math.abs(x), Math.abs(yLocal));
        if (maxAxis > hs + 5) {
          const drop = smoothstep(hs + 5, hs + 11, maxAxis);
          elev = -4.2 * drop;
        }
      } else if (r > flatR) {
        const d = smoothstep(flatR, flatR + 28, r);
        const n = fbm2(x * 0.036 + 3.1, yLocal * 0.036 - 1.7, seed, 3);
        const n2 = fbm2(x * 0.09 - 4.2, yLocal * 0.09 + 2.6, seed + 7, 2);
        // Keep the canyon approach toward the ring gate (local +Y = world -Z) low and walkable-looking.
        const gateSide = yLocal > flatR ? 1 - smoothstep(10, 24, Math.abs(x)) : 0;
        elev = (((n - 0.5) * 3.8 + (n2 - 0.5) * 1.0) * d + d * 0.8) * (1 - gateSide * 0.82);
      }
      pos.setZ(i, elev);

      const t = fbm2(x * 0.055 + 1.3, yLocal * 0.055 + 4.1, seed + 21, 2);
      const dark = smoothstep(0.34, 0.7, t);
      const v = 1.1 - dark * 0.17;
      const warm = smoothstep(0.45, 0.8, fbm2(x * 0.03 - 2.0, yLocal * 0.03 + 9.0, seed + 31, 2));
      colors[i * 3] = v * (1.0 + warm * 0.08);
      colors[i * 3 + 1] = v * (0.99 + warm * 0.02);
      colors[i * 3 + 2] = v * (0.96 - warm * 0.03);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const rep = 44 * (size / 320);
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rep, uv.getY(i) * rep);
    uv.needsUpdate = true;

    const mesh = new THREE.Mesh(geo, this.groundMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0;
    mesh.receiveShadow = true;
    mesh.name = 'ground';
    this.root.add(mesh);

    this.buildPuddles();
  }

  private buildPuddles(): void {
    if (this.theme === 'forge' || this.theme === 'desert' || this.isLow) return;
    const rng = mulberry(strSeed(this.map.id + ':puddles'));
    const mat = this.cached(
      'puddle',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: this.theme === 'frost' ? '#16283a' : this.theme === 'harbor' ? '#0d151d' : '#0b1117',
          roughness: 0.05,
          metalness: 0.45,
          clearcoat: 1,
          clearcoatRoughness: 0.04,
          transparent: true,
          opacity: this.theme === 'harbor' ? 0.64 : 0.56,
          depthWrite: false,
          envMapIntensity: this.theme === 'harbor' ? 1.9 : 1.6,
        }),
    );
    const geo = new THREE.CircleGeometry(1, 22);
    const hs = this.map.halfSize;
    const budgetScale = Math.max(1, hs / 44);
    const count = Math.round((this.quality === 'high' ? 7 : 5) * Math.min(2.2, budgetScale));
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < 140) {
      guard++;
      const ang = rng() * Math.PI * 2;
      const rad = hs * (0.26 + rng() * 0.58);
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      let blocked = false;
      for (const c of this.map.colliders) {
        const cx = c.pos[0];
        const cz = c.pos[2];
        const w = c.size[0];
        const d = c.size[2];
        const bottom = c.pos[1] - c.size[1] / 2;
        // Only ground-touching masses block puddles; overhead decks/ceilings may drip into them.
        if (bottom > 1.2) continue;
        if (Math.abs(x - cx) < w / 2 + 1.8 && Math.abs(z - cz) < d / 2 + 1.8) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const m = new THREE.Mesh(geo, mat);
      m.rotation.x = -Math.PI / 2;
      m.rotation.z = rng() * Math.PI;
      const s = (1.2 + rng() * 1.9) * Math.max(1, Math.min(1.45, hs / 60));
      m.scale.set(s * (1 + rng() * 0.5), s * (0.7 + rng() * 0.5), 1);
      m.position.set(x, 0.016 + placed * 0.001, z);
      m.renderOrder = 1;
      this.root.add(m);
      placed++;
    }
  }

  // -------------------------------------------------------------------------
  // Colliders
  // -------------------------------------------------------------------------

  private buildCollider(c: MapCollider): void {
    const cy = c.pos[1];
    const g = new THREE.Group();
    g.position.set(c.pos[0], cy, c.pos[2]);
    g.name = c.id;
    this.root.add(g);

    const style = c.style ?? 'wall';
    const bottom = cy - c.size[1] / 2;
    // Soft ground contact shadow only for grounded, non-elevated masses. Elevated
    // decks/tunnel ceilings get their own structural shading instead of a floating blob.
    if (bottom <= 0.45 && style !== 'platform') {
      const ao = new THREE.Mesh(this.unitPlane, this.aoMat);
      ao.rotation.x = -Math.PI / 2;
      ao.scale.set(c.size[0] + 2.6, c.size[2] + 2.6, 1);
      ao.position.y = -cy + 0.022;
      ao.renderOrder = 1;
      g.add(ao);
    }

    if (style === 'platform') this.buildPlatformCollider(g, c);
    else if (style === 'tunnel') this.buildTunnelCollider(g, c);
    else if (style === 'rock') this.buildRockCollider(g, c);
    else if (style === 'ice') this.buildIceCollider(g, c);
    else if (style === 'crate') this.buildCrate(g, c);
    else if (style === 'building') this.buildBuilding(g, c);
    else if (style === 'tower') this.buildTower(g, c);
    else this.buildWall(g, c, style === 'cover');
  }

  /**
   * Elevated walkable deck / bridge slab. Geometry is positioned relative to the
   * collider center, so arbitrary y works (top = +h/2 local, bottom = -h/2 local).
   * The top face stays flush with the physics surface (no raised lip on the walkway).
   */
  private buildPlatformCollider(g: THREE.Group, c: MapCollider): void {
    const w = c.size[0];
    const h = c.size[1];
    const d = c.size[2];
    const low = this.isLow;
    const cast = !low;
    const top = h / 2;
    const bottom = -h / 2;
    const longX = w >= d;

    // Structural slab: its top face is the walkable surface.
    this.addBox(g, w, h, d, this.structureDeckMat, 0, 0, 0, { tile: 3.0, cast, receive: true });

    // Dark recessed soffit underneath so low-angle views read as a built slab.
    this.addBox(g, Math.max(0.4, w - 0.34), 0.12, Math.max(0.4, d - 0.34), this.metalDark, 0, bottom + 0.07, 0, {
      tile: 2.8,
    });

    // Perimeter edge beam wrapping the slab underside.
    const rimMat = this.metalDark;
    this.addBox(g, w + 0.12, 0.3, 0.24, rimMat, 0, bottom + 0.2, d / 2 - 0.12, { tile: 2.6, cast });
    this.addBox(g, w + 0.12, 0.3, 0.24, rimMat, 0, bottom + 0.2, -d / 2 + 0.12, { tile: 2.6, cast });
    this.addBox(g, 0.24, 0.3, d + 0.12, rimMat, w / 2 - 0.12, bottom + 0.2, 0, { tile: 2.6, cast });
    this.addBox(g, 0.24, 0.3, d + 0.12, rimMat, -w / 2 + 0.12, bottom + 0.2, 0, { tile: 2.6, cast });

    // Painted hazard strips on the slab sides, just under the deck surface.
    const stripY = top - 0.26;
    if (longX) {
      for (const sz of [-1, 1]) {
        this.addBox(g, w * 0.82, 0.14, 0.045, this.hazardMat, 0, stripY, sz * (d / 2 + 0.026), { unit: true });
      }
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.045, 0.14, d * 0.56, this.accentSoftMat, sx * (w / 2 + 0.026), stripY, 0, { unit: true });
      }
    } else {
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.045, 0.14, d * 0.82, this.hazardMat, sx * (w / 2 + 0.026), stripY, 0, { unit: true });
      }
      for (const sz of [-1, 1]) {
        this.addBox(g, w * 0.56, 0.14, 0.045, this.accentSoftMat, 0, stripY, sz * (d / 2 + 0.026), { unit: true });
      }
    }

    if (low) return;

    // Corner brackets + underside ribs (kept inside the collider footprint).
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addBox(g, 0.44, 0.42, 0.44, this.metalMid, sx * (w / 2 - 0.22), bottom + 0.34, sz * (d / 2 - 0.22), {
          tile: 2.2,
          cast: true,
        });
      }
    }
    const ribs = this.quality === 'high' ? 4 : 2;
    for (let i = 0; i < ribs; i++) {
      const t = (i + 0.5) / ribs - 0.5;
      if (longX) {
        this.addBox(g, 0.18, 0.16, d - 0.9, this.metalDark, t * (w - 1.0), bottom + 0.18, 0, { unit: true });
      } else {
        this.addBox(g, w - 0.9, 0.16, 0.18, this.metalDark, 0, bottom + 0.18, t * (d - 1.0), { unit: true });
      }
    }

    // Rooftop edge bolts.
    const bolts = this.quality === 'high' ? 6 : 4;
    for (let i = 0; i < bolts; i++) {
      const t = (i + 0.5) / bolts - 0.5;
      for (const s of [-1, 1]) {
        if (longX) {
          this.addBox(g, 0.16, 0.12, 0.16, this.metalLight, t * (w - 1.2), top - 0.5, s * (d / 2 - 0.16), { unit: true });
        } else {
          this.addBox(g, 0.16, 0.12, 0.16, this.metalLight, s * (w / 2 - 0.16), top - 0.5, t * (d - 1.2), { unit: true });
        }
      }
    }
  }

  /**
   * Tunnel architecture: grounded side masses/portal walls and elevated ceiling
   * slabs. Handles arbitrary y via local bottom/top; elevated slabs get a dark
   * interior soffit and panel ribs so the corridor below reads as a tunnel.
   */
  private buildTunnelCollider(g: THREE.Group, c: MapCollider): void {
    const w = c.size[0];
    const h = c.size[1];
    const d = c.size[2];
    const low = this.isLow;
    const cast = !low;
    const top = h / 2;
    const bottom = -h / 2;
    const elevated = c.pos[1] - c.size[1] / 2 > 1.0;
    const longX = w >= d;
    const longLen = longX ? w : d;
    const shortLen = longX ? d : w;

    // Main mass.
    this.addBox(g, w, h, d, this.tunnelMassMat, 0, 0, 0, { tile: 3.4, cast, receive: true });

    if (elevated) {
      // Dark interior ceiling panel facing the corridor, inset from the portal faces.
      this.addBox(g, Math.max(0.6, w - 0.5), 0.06, Math.max(0.6, d - 0.5), this.tunnelInteriorMat, 0, bottom - 0.02, 0, {
        tile: 3.0,
      });
      // Longitudinal steel ribs just inside the corridor edges, outboard of the light bars.
      const ribAcross = Math.max(0.6, shortLen / 2 - 3.5);
      for (const s of [-1, 1]) {
        if (longX) {
          this.addBox(g, longLen - 0.7, 0.24, 0.22, this.tunnelRibMat, 0, bottom - 0.16, s * ribAcross, { tile: 2.6 });
        } else {
          this.addBox(g, 0.22, 0.24, longLen - 0.7, this.tunnelRibMat, s * ribAcross, bottom - 0.16, 0, { tile: 2.6 });
        }
      }
    } else {
      // Grounded mass: heavy plinth + low hazard stripe.
      this.addBox(g, w + 0.16, 0.36, d + 0.16, this.metalDark, 0, -h / 2 + 0.18, 0, { tile: 2.8, receive: true, cast });
      const stripeY = Math.min(h / 2 - 0.35, -h / 2 + 0.78);
      if (longX) {
        for (const sz of [-1, 1]) {
          this.addBox(g, w * 0.78, 0.16, 0.045, this.hazardMat, 0, stripeY, sz * (d / 2 + 0.026), { unit: true });
        }
      } else {
        for (const sx of [-1, 1]) {
          this.addBox(g, 0.045, 0.16, d * 0.78, this.hazardMat, sx * (w / 2 + 0.026), stripeY, 0, { unit: true });
        }
      }
    }

    // Top-edge hazard trims (also mark the walkable tunnel roof / portal cap).
    const trimY = top - 0.2;
    if (longX) {
      for (const sz of [-1, 1]) {
        this.addBox(g, w * 0.86, 0.13, 0.045, this.hazardMat, 0, trimY, sz * (d / 2 + 0.026), { unit: true });
      }
    } else {
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.045, 0.13, d * 0.86, this.hazardMat, sx * (w / 2 + 0.026), trimY, 0, { unit: true });
      }
    }
    if (low) return;

    // Vertical panel seams every ~4.5 m along the long faces.
    const seams = Math.max(2, Math.min(6, Math.floor(longLen / 4.5)));
    for (let i = 0; i < seams; i++) {
      const t = (i + 0.5) / seams - 0.5;
      if (longX) {
        for (const sz of [-1, 1]) {
          this.addBox(g, 0.22, h * 0.84, 0.07, this.metalDark, t * (w - 0.8), 0, sz * (d / 2 + 0.028), { unit: true });
          this.addBox(g, 0.1, 0.1, 0.06, this.metalLight, t * (w - 0.8), top - 0.52, sz * (d / 2 + 0.06), { unit: true });
        }
      } else {
        for (const sx of [-1, 1]) {
          this.addBox(g, 0.07, h * 0.84, 0.22, this.metalDark, sx * (w / 2 + 0.028), 0, t * (d - 0.8), { unit: true });
          this.addBox(g, 0.06, 0.1, 0.1, this.metalLight, sx * (w / 2 + 0.06), top - 0.52, t * (d - 0.8), { unit: true });
        }
      }
    }
  }

  /**
   * Emissive light bars under elevated tunnel ceilings (shared instanced mesh +
   * a single warm point light at the largest tunnel on medium/high quality).
   */
  private buildTunnelLighting(): void {
    const anchors: TunnelLightAnchor[] = tunnelLightAnchors(this.map.colliders, this.quality);
    if (anchors.length === 0) return;
    const inst = new THREE.InstancedMesh(this.unitBox, this.tunnelLightMat, anchors.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      dummy.position.set(a.x, a.y, a.z);
      dummy.scale.set(a.sx, a.sy, a.sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    inst.renderOrder = 2;
    inst.name = 'tunnel-light-bars';
    this.root.add(inst);

    if (this.isLow) return;
    // One shared practical light inside the longest tunnel ceiling.
    let best: MapCollider | null = null;
    let bestLen = 0;
    for (const c of this.map.colliders) {
      if (c.style !== 'tunnel') continue;
      const bottom = c.pos[1] - c.size[1] / 2;
      if (bottom < 2.5) continue;
      const len = Math.max(c.size[0], c.size[2]);
      if (len > bestLen) {
        bestLen = len;
        best = c;
      }
    }
    if (!best) return;
    const bottom = best.pos[1] - best.size[1] / 2;
    const light = new THREE.PointLight(new THREE.Color('#ffcf9a'), 26, 30, 2);
    light.position.set(best.pos[0], bottom - 1.0, best.pos[2]);
    this.root.add(light);
    this.tunnelLightPulse = { light, base: 26, speed: 0.6, phase: 1.1 };
  }

  /** Render a walkable ramp wedge that exactly matches its physics footprint. */
  private buildRamp(r: MapRampDef): void {
    const place = rampPlacement(r);
    const g = new THREE.Group();
    g.name = `ramp:${r.id}`;
    g.position.set(place.x, place.y, place.z);
    g.rotation.y = place.yaw;
    this.root.add(g);

    const wedge = buildRampWedge(r);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(wedge.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(wedge.uvs, 2));
    geo.setIndex(wedge.indices);
    geo.computeVertexNormals();

    const style = r.style ?? (this.theme === 'frost' ? 'ice' : this.theme === 'canyon' ? 'stone' : 'metal');
    // Ice ramps use an opaque frosted surface. The shared translucent iceMat is
    // fine for scenery monoliths, but on a walkable wedge it lets the terrain and
    // tunnel behind show through, which made the Frostline ramp hard to read.
    const mat = style === 'ice'
      ? this.texMat('struct:ramp:ice', 'ice', {
          color: '#dff1fc',
          roughness: 0.3,
          metalness: 0.04,
          bumpScale: 0.85,
          envMapIntensity: 0.95,
        })
      : style === 'stone'
        ? this.stoneMat
        : style === 'concrete'
          ? this.structureDeckMat
          : this.metalMid;
    const low = this.isLow;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `ramp-surface:${r.id}`;
    mesh.castShadow = !low;
    mesh.receiveShadow = true;
    g.add(mesh);

    const width = Math.max(0.4, r.width);
    const length = Math.max(0.5, r.length);
    const rise = Math.max(0.01, r.rise);
    const slope = place.slopeLength;
    const angle = place.slopeAngle;

    // Side hazard strips along the slope (flush with the top edges).
    const stripW = low ? 0.1 : 0.15;
    const stripH = low ? 0.05 : 0.1;
    for (const sx of [-1, 1]) {
      this.addBox(g, stripW, stripH, Math.max(0.4, slope - 0.25), this.hazardMat, sx * (width / 2 - stripW * 0.65), rise / 2 + 0.055, 0, {
        unit: true,
        rx: -angle,
      });
      if (!low) {
        // Outboard steel stringer hugging the wedge side.
        this.addBox(g, 0.14, 0.24, slope * 0.92, this.metalDark, sx * (width / 2 + 0.03), rise / 2 - 0.02, 0, {
          unit: true,
          rx: -angle,
        });
      }
    }

    if (low) return;
    // Centre chevrons on the walking surface.
    const n = Math.max(1, Math.min(5, Math.round(length / 3.2)));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      this.addBox(g, width * 0.44, 0.028, 0.18, this.hazardMat, 0, t * rise + 0.03, -length / 2 + t * length, {
        unit: true,
        rx: -angle,
      });
    }
  }

  private buildRockCollider(g: THREE.Group, c: MapCollider): void {
    const cy = c.pos[1];
    const w = c.size[0];
    const h = c.size[1];
    const d = c.size[2];
    const low = this.isLow;

    const geo = makeRockGeometry(strSeed(c.id + ':' + this.theme), low ? 1 : 2);
    const mesh = new THREE.Mesh(geo, this.rockMat);
    mesh.scale.set(w * 0.43, h * 0.46, d * 0.43);
    mesh.position.y = -cy + h * 0.5;
    mesh.castShadow = !low;
    mesh.receiveShadow = true;
    g.add(mesh);

    const rng = mulberry(strSeed(c.id + ':chips'));
    const chips = low ? 1 : 4;
    const chipGeo = this.getChipGeo();
    const alongX = w >= d;
    for (let i = 0; i < chips; i++) {
      const chip = new THREE.Mesh(chipGeo, this.rockMat);
      const side = rng() > 0.5 ? 1 : -1;
      const ox = alongX ? (rng() - 0.5) * w * 0.74 : side * (w * 0.42 + 0.22);
      const oz = alongX ? side * (d * 0.42 + 0.22) : (rng() - 0.5) * d * 0.74;
      const s = 0.55 + rng() * 0.6;
      chip.scale.set(s * (0.8 + rng() * 0.4), s * (0.6 + rng() * 0.3), s * (0.8 + rng() * 0.4));
      chip.position.set(ox, -cy + s * 0.52, oz);
      chip.rotation.set(rng() * 0.4, rng() * 6.2, rng() * 0.3);
      chip.castShadow = !low;
      chip.receiveShadow = true;
      g.add(chip);
    }
  }

  private buildIceCollider(g: THREE.Group, c: MapCollider): void {
    const cy = c.pos[1];
    const w = c.size[0];
    const h = c.size[1];
    const d = c.size[2];
    const low = this.isLow;

    const geo = makeRockGeometry(strSeed(c.id + ':ice'), low ? 1 : 2);
    const mesh = new THREE.Mesh(geo, this.iceMat);
    mesh.scale.set(w * 0.43, h * 0.46, d * 0.43);
    mesh.position.y = -cy + h * 0.5;
    mesh.castShadow = !low;
    mesh.receiveShadow = true;
    g.add(mesh);

    const rng = mulberry(strSeed(c.id + ':shards'));
    const shards = low ? 2 : 4;
    const octa = this.getOcta();
    for (let i = 0; i < shards; i++) {
      const shard = new THREE.Mesh(octa, this.iceCrystalMat);
      const sx = (rng() > 0.5 ? 1 : -1) * (w * 0.3 + rng() * w * 0.14);
      const sz = (rng() - 0.5) * d * 0.62;
      const s = 0.35 + rng() * 0.45;
      shard.scale.set(s * 0.65, s * (1.5 + rng() * 1.4), s * 0.65);
      shard.position.set(sx, -cy + h * 0.34 + rng() * h * 0.24, sz);
      shard.rotation.set((rng() - 0.5) * 0.9, rng() * 3, (rng() - 0.5) * 0.9);
      shard.castShadow = !low;
      g.add(shard);
    }
  }

  private buildCrate(g: THREE.Group, c: MapCollider): void {
    const h = c.size[1];
    const w = c.size[0];
    const d = c.size[2];
    const low = this.isLow;
    const cast = !low;

    this.addBox(g, w, h, d, this.crateMat, 0, 0, 0, { tile: 3.0, cast, receive: true });
    // Heavy ISO top and bottom steel header rails.
    this.addBox(g, w + 0.1, 0.14, d + 0.1, this.metalMid, 0, h / 2 - 0.04, 0, { tile: 2.6, cast });
    this.addBox(g, w + 0.08, 0.18, d + 0.08, this.metalDark, 0, -h / 2 + 0.09, 0, { tile: 2.6, receive: true });

    const longX = w >= d;
    if (low) {
      if (longX) this.addBox(g, w * 0.42, h * 0.12, 0.06, this.hazardMat, 0, h * 0.06, d / 2 + 0.03, { unit: true });
      else this.addBox(g, 0.06, h * 0.12, d * 0.42, this.hazardMat, w / 2 + 0.03, h * 0.06, 0, { unit: true });
      return;
    }

    // ISO corner posts and twist-lock castings.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addBox(g, 0.19, h * 0.98, 0.19, this.metalLight, sx * (w / 2 - 0.04), 0, sz * (d / 2 - 0.04), {
          tile: 1.6,
        });
        this.addBox(g, 0.24, 0.22, 0.24, this.metalDark, sx * (w / 2 - 0.02), h / 2 - 0.06, sz * (d / 2 - 0.02), {
          unit: true,
        });
      }
    }
    // Structural wrap-around steel stiffeners.
    this.addBox(g, w + 0.05, 0.07, d + 0.05, this.metalDark, 0, h * 0.24, 0, { tile: 2.4 });
    this.addBox(g, w + 0.05, 0.07, d + 0.05, this.metalDark, 0, -h * 0.24, 0, { tile: 2.4 });

    // Subtle cargo hazard placards + steel header bars (no sci-fi glowing strips).
    if (longX) {
      for (const sz of [-1, 1]) {
        this.addBox(g, w * 0.38, h * 0.1, 0.045, this.hazardMat, 0, h * 0.04, sz * (d / 2 + 0.024), { unit: true });
        this.addBox(g, w * 0.26, 0.06, 0.045, this.metalLight, 0, h * 0.32, sz * (d / 2 + 0.024), { unit: true });
      }
      // Twin vertical container door locking rods on short end faces.
      for (const sx of [-1, 1]) {
        for (const rodZ of [-d * 0.18, d * 0.18]) {
          this.addBox(g, 0.05, h * 0.84, 0.05, this.metalLight, sx * (w / 2 + 0.03), 0, rodZ, { unit: true });
        }
      }
    } else {
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.045, h * 0.1, d * 0.38, this.hazardMat, sx * (w / 2 + 0.024), h * 0.04, 0, { unit: true });
        this.addBox(g, 0.045, 0.06, d * 0.26, this.metalLight, sx * (w / 2 + 0.024), h * 0.32, 0, { unit: true });
      }
      for (const sz of [-1, 1]) {
        for (const rodX of [-w * 0.18, w * 0.18]) {
          this.addBox(g, 0.05, h * 0.84, 0.05, this.metalLight, rodX, 0, sz * (d / 2 + 0.03), { unit: true });
        }
      }
    }

    // Forklift pockets along base + rooftop steel ribs.
    const ribs = this.quality === 'high' ? 4 : 2;
    for (let i = 0; i < ribs; i++) {
      const t = (i - (ribs - 1) / 2) / Math.max(1, ribs - 1);
      if (longX) {
        this.addBox(g, 0.18, 0.06, d * 0.84, this.metalDark, t * w * 0.65, h / 2 + 0.09, 0, { unit: true });
      } else {
        this.addBox(g, w * 0.84, 0.06, 0.18, this.metalDark, 0, h / 2 + 0.09, t * d * 0.65, { unit: true });
      }
    }
  }

  private buildWall(g: THREE.Group, c: MapCollider, cover: boolean): void {
    const h = c.size[1];
    const w = c.size[0];
    const d = c.size[2];
    const low = this.isLow;
    const cast = !low;
    const longX = w >= d;
    const concreteTheme = this.theme === 'desert' || this.theme === 'harbor' || this.theme === 'canyon';
    const bodyMat = concreteTheme ? (cover ? this.stoneDark : this.stoneMat) : (cover ? this.metalDark : this.metalMid);
    const baseMat = concreteTheme ? this.stoneDark : this.metalDark;
    const capMat = concreteTheme ? this.stoneMat : this.metalLight;

    // Tapered military blast-wall / Jersey barrier silhouette: heavy base footing, reinforced concrete body, beveled cap.
    this.addBox(g, w, h, d, bodyMat, 0, 0, 0, { tile: 2.6, cast, receive: true });
    this.addBox(g, w + 0.24, Math.min(0.46, h * 0.2), d + 0.24, baseMat, 0, -h / 2 + Math.min(0.23, h * 0.1), 0, {
      tile: 2.6,
      receive: true,
    });
    this.addBox(g, w + 0.12, 0.16, d + 0.12, capMat, 0, h / 2 - 0.04, 0, { tile: 2.4, cast });

    const stripMat = cover ? this.hazardMat : this.metalDark;
    if (low) {
      if (longX) this.addBox(g, w * 0.56, 0.1, 0.05, stripMat, 0, h * 0.16, d / 2 + 0.03, { unit: true });
      else this.addBox(g, 0.05, 0.1, d * 0.56, stripMat, w / 2 + 0.03, h * 0.16, 0, { unit: true });
      return;
    }

    // Shadow-reveal groove beneath coping cap.
    this.addBox(g, w + 0.04, 0.06, d + 0.04, this.darkMat, 0, h / 2 - 0.18, 0, { tile: 2.4 });

    // Concrete buttress pilasters at ends and center seam.
    if (longX) {
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.28, h * 0.92, d + 0.12, this.metalMid, sx * (w / 2 - 0.08), 0, 0, { tile: 2.2, cast: true });
      }
      if (w >= 5) {
        this.addBox(g, 0.14, h * 0.88, d + 0.08, this.metalDark, 0, 0, 0, { unit: true });
      }
    } else {
      for (const sz of [-1, 1]) {
        this.addBox(g, w + 0.12, h * 0.92, 0.28, this.metalMid, 0, 0, sz * (d / 2 - 0.08), { tile: 2.2, cast: true });
      }
      if (d >= 5) {
        this.addBox(g, w + 0.08, h * 0.88, 0.14, this.metalDark, 0, 0, 0, { unit: true });
      }
    }

    // Reflective tactical hazard markers and steel tie-plate brackets.
    const stripY = cover ? h * 0.1 : h * 0.18;
    if (longX) {
      for (const sz of [-1, 1]) {
        this.addBox(g, w * 0.52, 0.1, 0.05, stripMat, 0, stripY, sz * (d / 2 + 0.025), { unit: true });
        this.addBox(g, 0.24, 0.2, 0.05, this.metalLight, -w * 0.28, -h * 0.12, sz * (d / 2 + 0.025), { unit: true });
        this.addBox(g, 0.24, 0.2, 0.05, this.metalLight, w * 0.28, -h * 0.12, sz * (d / 2 + 0.025), { unit: true });
      }
    } else {
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.05, 0.1, d * 0.52, stripMat, sx * (w / 2 + 0.025), stripY, 0, { unit: true });
        this.addBox(g, 0.05, 0.2, 0.24, this.metalLight, sx * (w / 2 + 0.025), -h * 0.12, -d * 0.28, { unit: true });
        this.addBox(g, 0.05, 0.2, 0.24, this.metalLight, sx * (w / 2 + 0.025), -h * 0.12, d * 0.28, { unit: true });
      }
    }

    // Painted warning chevrons on low cover tops.
    if (cover) {
      const n = 3;
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * 0.52;
        this.addBox(g, 0.56, 0.04, 0.15, this.hazardMat, longX ? off : 0, h / 2 + 0.075, longX ? 0 : off, {
          unit: true,
          ry: Math.PI / 4,
        });
      }
    }
  }

  private buildTower(g: THREE.Group, c: MapCollider): void {
    const h = c.size[1];
    const w = c.size[0];
    const d = c.size[2];
    const low = this.isLow;
    const cast = !low;
    const bodyMat = this.theme === 'desert' || this.theme === 'harbor' || this.theme === 'canyon' ? this.stoneMat : this.metalMid;

    // Reinforced military watchtower / ATC observation post.
    this.addBox(g, w + 0.34, 0.9, d + 0.34, this.stoneDark, 0, -h / 2 + 0.45, 0, { tile: 2.6, cast, receive: true });
    this.addBox(g, w * 0.86, h * 0.9, d * 0.86, bodyMat, 0, 0.05, 0, { tile: 2.8, cast, receive: true });
    // Overhanging observation gallery deck & steel roof cap.
    this.addBox(g, w + 0.32, 0.24, d + 0.32, this.metalDark, 0, h / 2 - 0.18, 0, { tile: 2.4, cast });
    this.addBox(g, w * 0.78, 0.86, d * 0.78, this.metalMid, 0, h / 2 + 0.34, 0, { tile: 2.2, cast });
    this.addBox(g, w * 0.92, 0.16, d * 0.92, this.metalLight, 0, h / 2 + 0.82, 0, { tile: 2.2, cast });

    // Armored observation slit windows around the upper cabin.
    this.addBox(g, w * 0.82, 0.32, d * 0.62, this.windowFrameMat, 0, h / 2 + 0.42, 0, { unit: true });
    this.addBox(g, w * 0.62, 0.32, d * 0.82, this.windowFrameMat, 0, h / 2 + 0.42, 0, { unit: true });

    if (!low) {
      // Four steel structural corner I-columns.
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this.addBox(g, 0.24, h * 0.88, 0.24, this.metalDark, sx * w * 0.44, 0, sz * d * 0.44, { tile: 2.2, cast: true });
        }
      }
      // Steel horizontal girder bracing + safety railing around gallery deck.
      this.addBox(g, w * 0.92, 0.12, d * 0.92, this.metalDark, 0, -h * 0.08, 0, { unit: true });
      for (const sz of [-1, 1]) {
        this.addBox(g, w + 0.28, 0.06, 0.06, this.metalLight, 0, h / 2 + 0.26, sz * (d / 2 + 0.12), { unit: true });
      }
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.06, 0.06, d + 0.28, this.metalLight, sx * (w / 2 + 0.12), h / 2 + 0.26, 0, { unit: true });
      }
      // Subtle amber warning lamps on gallery corners.
      for (const sx of [-1, 1]) {
        this.addBox(g, 0.16, 0.12, 0.16, this.warmSoftMat, sx * w * 0.42, h / 2 + 0.88, 0, { unit: true });
      }
      // Rotating radar scanner bar mounted atop the watchtower roof!
      if (h >= 4) {
        const radarPivot = new THREE.Group();
        radarPivot.position.set(0, h / 2 + 1.05, 0);
        const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.34, 8), this.metalDark);
        pedestal.position.y = 0.05;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w, d) * 0.56, 0.16, 0.18), this.metalLight);
        bar.position.y = 0.24;
        const reflector = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w, d) * 0.52, 0.08, 0.05), this.hazardMat);
        reflector.position.set(0, 0.24, 0.1);
        radarPivot.add(pedestal, bar, reflector);
        g.add(radarPivot);
        this.spins.push({ obj: radarPivot, axis: 'y', speed: 0.95 });
      }
    }

    // Tactical comms whip mast + aviation obstruction beacon.
    const mx = w * 0.26;
    const mz = -d * 0.24;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.058, 2.1, 6), this.darkMat);
    mast.position.set(mx, h / 2 + 1.85, mz);
    g.add(mast);
    const beacon = new THREE.Mesh(this.getSphereGeo(), this.accentHotMat);
    beacon.scale.setScalar(0.09);
    beacon.position.set(mx, h / 2 + 2.92, mz);
    g.add(beacon);
  }

  private buildBuilding(g: THREE.Group, c: MapCollider): void {
    const h = c.size[1];
    const w = c.size[0];
    const d = c.size[2];
    const low = this.isLow;
    const cast = !low;
    const wallMat = this.theme === 'desert' ? this.stoneMat : this.theme === 'harbor' ? this.metalMid : this.metalDark;

    // Reinforced concrete base plinth, main architectural façade, intermediate belt course, parapet roofline.
    this.addBox(g, w, h, d, wallMat, 0, 0, 0, { tile: 3.0, cast, receive: true });
    this.addBox(g, w + 0.32, 0.72, d + 0.32, this.stoneDark, 0, -h / 2 + 0.36, 0, { tile: 2.8, receive: true });
    this.addBox(g, w + 0.14, 0.18, d + 0.14, this.metalMid, 0, -h / 2 + 1.02, 0, { tile: 2.8 });
    this.addBox(g, w + 0.3, 0.34, d + 0.3, this.metalDark, 0, h / 2 - 0.04, 0, { tile: 2.8, cast });
    // Rooftop parapet wall + recessed mechanical penthouse.
    this.addBox(g, w - 0.65, 0.36, d - 0.65, this.metalDark, 0, h / 2 + 0.24, 0, { tile: 2.8, cast });

    if (!low) {
      // Corner & mid architectural vertical pilasters for rich silhouette depth & shadow-casting ribs.
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          this.addBox(g, 0.38, h * 0.96, 0.38, this.metalDark, sx * (w / 2 - 0.04), 0, sz * (d / 2 - 0.04), { tile: 2.2 });
        }
      }
      if (w >= 9) {
        for (const sz of [-1, 1]) {
          this.addBox(g, 0.28, h * 0.94, 0.18, this.metalDark, 0, 0, sz * (d / 2 + 0.04), { unit: true });
        }
      }
      // Rooftop HVAC chiller units with exhaust shrouds.
      const ax = w * 0.18;
      this.addBox(g, Math.min(2.2, w * 0.28), 0.68, Math.min(1.6, d * 0.28), this.metalMid, ax, h / 2 + 0.68, -d * 0.12, {
        tile: 2.0,
        cast: true,
      });
      this.addBox(g, Math.min(1.7, w * 0.22), 0.1, Math.min(1.2, d * 0.22), this.darkMat, ax, h / 2 + 1.06, -d * 0.12, {
        unit: true,
      });
      // Secondary HVAC / generator unit + roof access hatch.
      this.addBox(g, Math.min(1.4, w * 0.2), 0.48, Math.min(1.2, d * 0.2), this.metalLight, -w * 0.2, h / 2 + 0.56, -d * 0.18, {
        unit: true,
      });
      // Exterior steel conduit pipe running up the façade.
      this.addBox(g, 0.12, h * 0.9, 0.12, this.metalLight, w / 2 + 0.07, 0, d * 0.28, { unit: true });
      // Rooftop comms antenna & obstruction beacon.
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.055, 2.4, 6), this.darkMat);
      mast.position.set(-w * 0.24, h / 2 + 1.45, d * 0.16);
      g.add(mast);
      const beacon = new THREE.Mesh(this.getSphereGeo(), this.accentHotMat);
      beacon.scale.setScalar(0.09);
      beacon.position.set(-w * 0.24, h / 2 + 2.68, d * 0.16);
      g.add(beacon);
      // Warm industrial doorway floodlight hoods over entrances.
      for (const sz of [-1, 1]) {
        this.addBox(g, w * 0.34, 0.28, 0.14, this.metalDark, 0, -h / 2 + 2.65, sz * (d / 2 + 0.08), { unit: true });
        this.addBox(g, w * 0.26, 0.09, 0.08, this.warmSoftMat, 0, -h / 2 + 2.48, sz * (d / 2 + 0.07), { unit: true });
      }
    }

    this.addWindowGrid(g, w, h, d, c.id);
  }

  private addWindowGrid(g: THREE.Group, w: number, h: number, d: number, id: string): void {
    const floors = Math.max(1, Math.min(this.isLow ? 2 : 4, Math.floor((h - 1.6) / 1.9)));
    const colsZ = Math.max(2, Math.min(this.isLow ? 3 : 5, Math.floor(w / 1.9)));
    const colsX = Math.max(2, Math.min(this.isLow ? 3 : 5, Math.floor(d / 1.9)));
    const rng = mulberry(strSeed(id + ':windows'));
    interface Win {
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      warm: boolean;
      off: boolean;
    }
    interface Bar {
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
    }
    const panes: Win[] = [];
    const bars: Bar[] = [];
    const floorGap = (h - 1.8) / floors;
    const winH = Math.min(0.5, floorGap * 0.42);
    // Each window is two glass panes inside a dark frame with a centre mullion,
    // a sill and a lintel, so it reads as a real window up close.
    const addWindow = (cx: number, cy: number, cz: number, span: number, alongZ: boolean): void => {
      const roll = rng();
      const warm = roll > 0.6;
      const off = roll < 0.26;
      const paneW = Math.max(0.12, span * 0.42);
      const offs = span * 0.5 - paneW * 0.5;
      const outZ = Math.sign(cz);
      const outX = Math.sign(cx);
      if (alongZ) {
        for (const sd of [-1, 1]) panes.push({ x: cx + sd * offs, y: cy, z: cz, sx: paneW, sy: winH, sz: 0.05, warm, off });
        bars.push({ x: cx, y: cy, z: cz + outZ * 0.015, sx: 0.075, sy: winH + 0.06, sz: 0.07 });
        bars.push({ x: cx, y: cy + winH * 0.5 + 0.045, z: cz + outZ * 0.02, sx: span + 0.18, sy: 0.09, sz: 0.09 });
        bars.push({ x: cx, y: cy - winH * 0.5 - 0.045, z: cz + outZ * 0.02, sx: span + 0.18, sy: 0.09, sz: 0.09 });
        for (const sd of [-1, 1]) bars.push({ x: cx + sd * (span * 0.5 + 0.045), y: cy, z: cz + outZ * 0.015, sx: 0.09, sy: winH + 0.06, sz: 0.07 });
      } else {
        for (const sd of [-1, 1]) panes.push({ x: cx, y: cy, z: cz + sd * offs, sx: 0.05, sy: winH, sz: paneW, warm, off });
        bars.push({ x: cx + outX * 0.015, y: cy, z: cz, sx: 0.07, sy: winH + 0.06, sz: 0.075 });
        bars.push({ x: cx + outX * 0.02, y: cy + winH * 0.5 + 0.045, z: cz, sx: 0.09, sy: 0.09, sz: span + 0.18 });
        bars.push({ x: cx + outX * 0.02, y: cy - winH * 0.5 - 0.045, z: cz, sx: 0.09, sy: 0.09, sz: span + 0.18 });
        for (const sd of [-1, 1]) bars.push({ x: cx + outX * 0.015, y: cy, z: cz + sd * (span * 0.5 + 0.045), sx: 0.07, sy: winH + 0.06, sz: 0.09 });
      }
    };
    for (let f = 0; f < floors; f++) {
      const wy = -h / 2 + 1.45 + f * floorGap;
      for (let ci = 0; ci < colsZ; ci++) {
        const wx = -w / 2 + ((ci + 0.5) / colsZ) * w;
        for (const face of [-1, 1]) addWindow(wx, wy, face * (d / 2 + 0.035), (w / colsZ) * 0.6, true);
      }
      for (let ci = 0; ci < colsX; ci++) {
        const wz = -d / 2 + ((ci + 0.5) / colsX) * d;
        for (const face of [-1, 1]) addWindow(face * (w / 2 + 0.035), wy, wz, (d / colsX) * 0.6, false);
      }
    }

    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const m4 = new THREE.Matrix4();
    const addInstances = (mat: THREE.Material, items: Win[] | Bar[], receive: boolean): void => {
      if (items.length === 0) return;
      const inst = new THREE.InstancedMesh(this.unitBox, mat, items.length);
      items.forEach((it, i) => {
        p.set(it.x, it.y, it.z);
        s.set(it.sx, it.sy, it.sz);
        m4.compose(p, q, s);
        inst.setMatrixAt(i, m4);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = false;
      inst.receiveShadow = receive;
      g.add(inst);
    };
    addInstances(this.windowAccentMat, panes.filter((v) => !v.off && !v.warm), false);
    addInstances(this.windowWarmMat, panes.filter((v) => !v.off && v.warm), false);
    addInstances(this.darkMat, panes.filter((v) => v.off), false);
    addInstances(this.windowFrameMat, bars, true);
  }

  // -------------------------------------------------------------------------
  // Floor decals
  // -------------------------------------------------------------------------

  private buildFloorDecals(): void {
    const low = this.isLow;
    const ringMat = this.cached(
      'decal:ring',
      () =>
        new THREE.MeshBasicMaterial({
          color: this.cfg.accent,
          transparent: true,
          opacity: 0.34,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
    );
    const addRing = (r0: number, r1: number, opacity: number, y = 0.028): THREE.Mesh => {
      const mat = ringMat.clone();
      mat.opacity = opacity;
      const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, low ? 48 : 96), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = y;
      m.renderOrder = 2;
      this.root.add(m);
      return m;
    };
    addRing(6.4, 6.62, 0.34);
    addRing(19.8, 20.0, 0.14);
    if (!low) {
      addRing(9.7, 9.82, 0.12, 0.027);
      const tickGeo = new THREE.PlaneGeometry(0.09, 0.62);
      const tickMat = this.glow(this.cfg.accent, 0.3);
      const ticks = new THREE.InstancedMesh(tickGeo, tickMat, 12);
      const tickDummy = new THREE.Object3D();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        tickDummy.rotation.set(-Math.PI / 2, 0, -a + Math.PI / 2);
        tickDummy.position.set(Math.cos(a) * 7.35, 0.03, Math.sin(a) * 7.35);
        tickDummy.updateMatrix();
        ticks.setMatrixAt(i, tickDummy.matrix);
      }
      ticks.instanceMatrix.needsUpdate = true;
      ticks.renderOrder = 2;
      ticks.frustumCulled = false;
      this.root.add(ticks);
    }

    if (this.theme === 'canyon') {
      const dais = new THREE.Mesh(new THREE.RingGeometry(4.5, 6.25, low ? 32 : 56), this.stoneMat);
      dais.rotation.x = -Math.PI / 2;
      dais.position.y = 0.024;
      dais.receiveShadow = true;
      this.root.add(dais);
      const inner = new THREE.Mesh(new THREE.CircleGeometry(4.5, low ? 24 : 40), this.stoneDark);
      inner.rotation.x = -Math.PI / 2;
      inner.position.y = 0.014;
      inner.receiveShadow = true;
      this.root.add(inner);
    }

    if (this.theme === 'canyon' || this.theme === 'forge') {
      const spokeMat = this.glow(this.cfg.accent, 0.13);
      for (let i = 0; i < 4; i++) {
        const spoke = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 13.2), spokeMat);
        spoke.rotation.x = -Math.PI / 2;
        spoke.rotation.z = (i * Math.PI) / 2 + Math.PI / 4;
        const rr = 13.35;
        spoke.position.set(Math.cos(spoke.rotation.z + Math.PI / 2) * rr, 0.027, -Math.sin(spoke.rotation.z + Math.PI / 2) * rr);
        spoke.renderOrder = 2;
        this.root.add(spoke);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Central ring shrine (canyon)
  // -------------------------------------------------------------------------

  private buildShrine(): void {
    const low = this.isLow;
    const shrine = new THREE.Group();
    shrine.name = 'shrine-ring';
    shrine.position.set(0, 11.6, 0);
    shrine.rotation.set(0.06, 0.26, 0);
    this.root.add(shrine);

    const main = new THREE.Mesh(new THREE.TorusGeometry(6.6, 0.46, 10, low ? 32 : 56), this.gateMat);
    shrine.add(main);

    const segCount = low ? 8 : 10;
    const arcGeo = new THREE.TorusGeometry(6.04, 0.16, 6, 5, 0.4);
    for (let i = 0; i < segCount; i++) {
      const arc = new THREE.Mesh(arcGeo, this.accentHotMat);
      arc.rotation.z = (i / segCount) * Math.PI * 2 + 0.1;
      arc.position.z = 0.3;
      shrine.add(arc);
    }
    const rim = new THREE.Mesh(new THREE.TorusGeometry(7.35, 0.07, 6, low ? 32 : 48), this.glow(this.cfg.accent, 0.8));
    shrine.add(rim);

    if (!low) {
      for (let i = 0; i < 4; i++) {
        const pivot = new THREE.Group();
        pivot.rotation.z = (i * Math.PI) / 2;
        this.addBox(pivot, 0.14, 4.6, 0.14, this.metalDark, 0, 3.3, 0, { unit: true });
        const tip = new THREE.Mesh(this.getOcta(), this.accentSoftMat);
        tip.scale.set(0.3, 0.55, 0.3);
        tip.position.set(0, 6.0, 0);
        pivot.add(tip);
        shrine.add(pivot);
      }
    }
    this.spins.push({ obj: shrine, axis: 'z', speed: 0.11 });

    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(8.8, 0.045, 6, low ? 32 : 64),
      this.glow(this.cfg.accent, 0.34),
    );
    haloRing.rotation.x = Math.PI / 2;
    haloRing.position.set(0, 10.7, 0);
    this.root.add(haloRing);
    this.spins.push({ obj: haloRing, axis: 'y', speed: -0.22 });

    const halo = this.addGlowSprite(this.root, this.cfg.accent, 0, 11.6, 0, 11, 11, 0.3);
    halo.renderOrder = 3;
    this.addPoint(0, 11.1, 0, this.cfg.accent, 34, 24, 1.2, 0.3);
  }

  // -------------------------------------------------------------------------
  // Boundary containment fence
  // -------------------------------------------------------------------------

  private buildBoundary(): void {
    const hs = this.map.halfSize;
    const side = hs + 0.6;
    const len = hs * 2 + 2.4;
    const low = this.isLow;
    const p = this.palette;

    this.energyMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        color: { value: new THREE.Color(p.accent) },
        time: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        uniform float time;
        varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {
          float scan = 0.5 + 0.5 * sin(vUv.y * 40.0 - time * 1.6);
          float gridX = smoothstep(0.93, 1.0, abs(sin(vUv.x * 230.0 + sin(vUv.y * 6.0 + time * 0.35) * 0.4)));
          float gridY = smoothstep(0.9, 1.0, abs(sin(vUv.y * 34.0 + time * 0.25)));
          float hex = smoothstep(0.88, 0.98, abs(sin(vUv.x * 92.0 + vUv.y * 50.0) * sin(vUv.y * 62.0 - vUv.x * 30.0)));
          float edge = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
          float flick = 0.86 + 0.14 * sin(time * 9.0 + vUv.x * 60.0);
          float a = (0.035 + scan * 0.055 + gridX * 0.1 + gridY * 0.075 + hex * 0.035) * edge * flick;
          vec3 col = color * (0.75 + scan * 0.55 + gridX * 0.45);
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    const cast = !low;
    // Wall base + trim along all four sides.
    const walls: { x: number; z: number; w: number; d: number }[] = [
      { x: 0, z: -side, w: len, d: 0.9 },
      { x: 0, z: side, w: len, d: 0.9 },
      { x: -side, z: 0, w: 0.9, d: len },
      { x: side, z: 0, w: 0.9, d: len },
    ];
    for (const wl of walls) {
      this.addBox(this.root, wl.w, 2.3, wl.d, this.metalMid, wl.x, 1.15, wl.z, { tile: 3.0, receive: true, cast });
      this.addBox(this.root, wl.w + 0.12, 0.16, wl.d + 0.12, this.metalLight, wl.x, 2.38, wl.z, { tile: 2.6, cast });
    }

    // Inner warning rail strips.
    const railY = 1.35;
    this.addBox(this.root, len * 0.97, 0.085, 0.05, this.railMat, 0, railY, -side + 0.48, { unit: true });
    this.addBox(this.root, len * 0.97, 0.085, 0.05, this.railMat, 0, railY, side - 0.48, { unit: true });
    this.addBox(this.root, 0.05, 0.085, len * 0.97, this.railMat, -side + 0.48, railY, 0, { unit: true });
    this.addBox(this.root, 0.05, 0.085, len * 0.97, this.railMat, side - 0.48, railY, 0, { unit: true });

    // Instanced fence posts + glowing caps.
    const step = 9.8;
    const postMats: THREE.Matrix4[] = [];
    const capMats: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();
    for (let t = -hs + 4.9; t <= hs - 4.0; t += step) {
      for (const s of [-1, 1]) {
        dummy.position.set(t, 1.2, s * side);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.36, 2.4, 1.08);
        dummy.updateMatrix();
        postMats.push(dummy.matrix.clone());
        dummy.position.set(t, 2.46, s * side);
        dummy.scale.set(0.44, 0.1, 1.14);
        dummy.updateMatrix();
        capMats.push(dummy.matrix.clone());

        dummy.position.set(s * side, 1.2, t);
        dummy.scale.set(1.08, 2.4, 0.36);
        dummy.updateMatrix();
        postMats.push(dummy.matrix.clone());
        dummy.position.set(s * side, 2.46, t);
        dummy.scale.set(1.14, 0.1, 0.44);
        dummy.updateMatrix();
        capMats.push(dummy.matrix.clone());
      }
    }
    const posts = new THREE.InstancedMesh(this.unitBox, this.metalDark, postMats.length);
    postMats.forEach((m, i) => posts.setMatrixAt(i, m));
    posts.instanceMatrix.needsUpdate = true;
    posts.castShadow = cast;
    posts.receiveShadow = true;
    this.root.add(posts);
    const caps = new THREE.InstancedMesh(this.unitBox, this.accentSoftMat, capMats.length);
    capMats.forEach((m, i) => caps.setMatrixAt(i, m));
    caps.instanceMatrix.needsUpdate = true;
    this.root.add(caps);

    // Corner pylons.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * side;
        const pz = sz * side;
        this.addBox(this.root, 1.9, 5.4, 1.9, this.metalDark, px, 2.7, pz, { tile: 2.6, cast, receive: true });
        this.addBox(this.root, 1.99, 0.24, 1.99, this.accentMat, px, 3.9, pz, { unit: true });
        this.addBox(this.root, 1.99, 0.12, 1.99, this.accentSoftMat, px, 1.5, pz, { unit: true });
        this.addBox(this.root, 2.24, 0.26, 2.24, this.metalLight, px, 5.5, pz, { tile: 2.4, cast });
        const top = new THREE.Mesh(new THREE.ConeGeometry(0.92, 1.35, 4), this.metalMid);
        top.position.set(px, 6.3, pz);
        top.rotation.y = Math.PI / 4;
        this.root.add(top);
        const beacon = new THREE.Mesh(this.getSphereGeo(), this.accentHotMat);
        beacon.scale.setScalar(0.16);
        beacon.position.set(px, 7.1, pz);
        this.root.add(beacon);
      }
    }

    // Energy planes above the wall.
    const planeH = 5.4;
    const makePlane = (w: number): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, planeH), this.energyMat!);
      m.position.y = 2.5 + planeH / 2;
      m.renderOrder = 4;
      return m;
    };
    const pn = makePlane(len);
    pn.position.z = -side;
    const ps = makePlane(len);
    ps.position.z = side;
    ps.rotation.y = Math.PI;
    const pw = makePlane(len);
    pw.rotation.y = Math.PI / 2;
    pw.position.x = -side;
    const pe = makePlane(len);
    pe.rotation.y = -Math.PI / 2;
    pe.position.x = side;
    this.root.add(pn, ps, pw, pe);

    // Ground warning strips.
    const stripMat = this.glow(p.accent, 0.3);
    for (const s of [-1, 1]) {
      const a = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.16), stripMat);
      a.rotation.x = -Math.PI / 2;
      a.position.set(0, 0.035, s * (hs - 0.4));
      a.renderOrder = 2;
      this.root.add(a);
      const b = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.16), stripMat);
      b.rotation.x = -Math.PI / 2;
      b.rotation.z = Math.PI / 2;
      b.position.set(s * (hs - 0.4), 0.035, 0);
      b.renderOrder = 2;
      this.root.add(b);
    }
  }

  // -------------------------------------------------------------------------
  // Exterior dressing per theme
  // -------------------------------------------------------------------------

  private buildExterior(): void {
    if (this.theme === 'canyon') {
      this.buildCanyon();
      this.buildSceneryTrees('canyon');
    } else if (this.theme === 'citadel') this.buildCitadel();
    else if (this.theme === 'frost') this.buildFrost();
    else if (this.theme === 'desert') {
      this.buildDesert();
      this.buildSceneryTrees('desert');
      this.buildPatrolHelis();
    } else if (this.theme === 'harbor') {
      this.buildHarbor();
      this.buildPatrolHelis();
    } else this.buildForge();
  }

  // ----- Canyon ------------------------------------------------------------

  private buildCanyon(): void {
    const rng = this.rng;
    const q = this.quality;
    const hs = this.map.halfSize;
    const density = Math.min(1.5, Math.max(1, hs / 44));
    const gateAng = -Math.PI / 2;
    const domeAng = Math.atan2(108, 98);

    // Near cliff ring.
    const nearCount = Math.round((q === 'low' ? 13 : q === 'medium' ? 19 : 24) * density);
    const sidesNear = q === 'low' ? 7 : q === 'high' ? 10 : 9;
    const layersNear = q === 'low' ? 3 : q === 'high' ? 5 : 4;
    for (let i = 0; i < nearCount; i++) {
      const ang = (i / nearCount) * Math.PI * 2 + (rng() - 0.5) * 0.16;
      if (angularDistance(ang, gateAng) < 0.4) continue;
      if (angularDistance(ang, domeAng) < 0.34) continue;
      const dist = hs + 28 + rng() * 24;
      const rad = 11 + rng() * 10;
      const h = 22 + rng() * 30;
      const geo = makeMesaGeometry(1000 + i, rad, h, sidesNear, layersNear, 0.32);
      const mesh = new THREE.Mesh(geo, this.rockMat);
      mesh.position.set(Math.cos(ang) * dist, h / 2 - 4, Math.sin(ang) * dist);
      mesh.rotation.y = rng() * Math.PI * 2;
      mesh.receiveShadow = false;
      this.root.add(mesh);
    }

    // Far cliff ring, taller and hazier.
    const farCount = Math.round((q === 'low' ? 9 : q === 'medium' ? 13 : 17) * density);
    for (let i = 0; i < farCount; i++) {
      const ang = (i / farCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
      if (angularDistance(ang, gateAng) < 0.28) continue;
      if (angularDistance(ang, domeAng) < 0.22) continue;
      const dist = hs + 74 + rng() * 46;
      const rad = 18 + rng() * 16;
      const h = 40 + rng() * 48;
      const geo = makeMesaGeometry(2000 + i, rad, h, q === 'low' ? 6 : 8, q === 'low' ? 3 : 4, 0.3);
      const mesh = new THREE.Mesh(geo, this.farRockMat);
      mesh.position.set(Math.cos(ang) * dist, h / 2 - 6, Math.sin(ang) * dist);
      mesh.rotation.y = rng() * Math.PI * 2;
      this.root.add(mesh);
    }

    // Framing spires beside the gate (positioned relative to the arena edge).
    const spires: [number, number, number, number][] = [
      [-(hs + 3), -(hs + 80), 12, 62],
      [hs + 3, -(hs + 80), 12, 60],
      [-(hs + 20), -(hs + 60), 10, 52],
      [hs + 20, -(hs + 60), 10, 50],
    ];
    for (let i = 0; i < spires.length; i++) {
      const [x, z, rad, h] = spires[i];
      const geo = makeMesaGeometry(3000 + i, rad, h, q === 'low' ? 6 : 8, q === 'low' ? 3 : 5, 0.3);
      const mesh = new THREE.Mesh(geo, this.farRockMat);
      mesh.position.set(x, h / 2 - 3, z);
      mesh.rotation.y = i * 1.7;
      this.root.add(mesh);
    }

    this.buildCanyonGate();
    this.buildCanyonCityDome();
    this.buildCanyonCables();
    this.buildDropships();

    // Scattered boulders outside the fence (non-colliding scenery).
    const boulders = Math.round((q === 'low' ? 8 : q === 'medium' ? 18 : 28) * Math.min(1.6, density));
    const rockGeo = this.getChipGeo();
    const rockM = this.rockMat;
    const boulderMesh = new THREE.InstancedMesh(rockGeo, rockM, Math.max(1, boulders));
    const boulderDummy = new THREE.Object3D();
    let boulderCount = 0;
    for (let i = 0; i < boulders; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = hs + 4 + rng() * 22;
      const size = 0.8 + rng() * 2.2;
      boulderDummy.position.set(Math.cos(ang) * dist, size * 0.42 - 0.25, Math.sin(ang) * dist);
      boulderDummy.scale.set(size * (0.9 + rng() * 0.5), size * (0.7 + rng() * 0.4), size * (0.9 + rng() * 0.5));
      boulderDummy.rotation.set(rng() * 0.5, rng() * 6.28, rng() * 0.4);
      boulderDummy.updateMatrix();
      boulderMesh.setMatrixAt(boulderCount++, boulderDummy.matrix);
    }
    if (boulderCount > 0) {
      boulderMesh.count = boulderCount;
      boulderMesh.instanceMatrix.needsUpdate = true;
      boulderMesh.frustumCulled = false;
      this.root.add(boulderMesh);
    }
  }

  private buildCanyonGate(): void {
    const q = this.quality;
    const seg = q === 'low' ? 24 : 40;
    const g = new THREE.Group();
    g.name = 'ring-gate';
    g.position.set(0, 0, -(this.map.halfSize + 112));
    g.scale.setScalar(1.5);
    this.root.add(g);

    // Stepped circular platform.
    const tierA = new THREE.Mesh(new THREE.CylinderGeometry(33, 36.5, 5, seg), this.stoneDark);
    tierA.position.y = 1.5;
    tierA.receiveShadow = true;
    g.add(tierA);
    const tierB = new THREE.Mesh(new THREE.CylinderGeometry(23.5, 26.5, 4, seg), this.stoneMat);
    tierB.position.y = 6;
    tierB.receiveShadow = true;
    g.add(tierB);
    const tierC = new THREE.Mesh(new THREE.CylinderGeometry(16.5, 19.5, 3, seg), this.stoneDark);
    tierC.position.y = 9.5;
    tierC.receiveShadow = true;
    g.add(tierC);

    // Glowing ledges between tiers.
    const moat = new THREE.Mesh(new THREE.TorusGeometry(30.2, 0.3, 6, q === 'low' ? 32 : 64), this.accentMat);
    moat.rotation.x = Math.PI / 2;
    moat.position.y = 4.08;
    g.add(moat);
    const moat2 = new THREE.Mesh(new THREE.TorusGeometry(20.2, 0.22, 6, q === 'low' ? 28 : 56), this.accentSoftMat);
    moat2.rotation.x = Math.PI / 2;
    moat2.position.y = 8.08;
    g.add(moat2);

    // Approach steps toward the arena (+Z).
    for (let k = 0; k < 5; k++) {
      const top = 4 - k * 0.82;
      this.addBox(g, 9.5, top, 3.3, k % 2 === 0 ? this.stoneMat : this.stoneDark, 0, top / 2, 37.6 + k * 3.2, {
        tile: 3.2,
        receive: true,
      });
    }
    // Glowing guide strips down the steps.
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 5; k++) {
        this.addBox(g, 0.3, 0.08, 2.6, this.accentSoftMat, sx * 3.4, 4 - k * 0.82 + 0.05, 37.6 + k * 3.2, { unit: true });
      }
    }

    // Ring assembly.
    const ring = new THREE.Group();
    ring.position.set(0, 27.5, 0);
    g.add(ring);
    const mainRing = new THREE.Mesh(new THREE.TorusGeometry(16, 1.7, 12, q === 'low' ? 40 : 76), this.gateMat);
    ring.add(mainRing);
    const outerTrim = new THREE.Mesh(new THREE.TorusGeometry(18.05, 0.46, 8, q === 'low' ? 36 : 72), this.metalDark);
    outerTrim.position.z = -0.25;
    ring.add(outerTrim);
    const innerRim = new THREE.Mesh(new THREE.TorusGeometry(14.15, 0.5, 8, q === 'low' ? 36 : 72), this.accentMat);
    ring.add(innerRim);

    // Segmented cyan inlays.
    const segCount = q === 'low' ? 8 : 12;
    const arcGeo = new THREE.TorusGeometry(15.2, 0.34, 6, 5, 0.34);
    for (let i = 0; i < segCount; i++) {
      const arc = new THREE.Mesh(arcGeo, this.accentHotMat);
      arc.rotation.z = (i / segCount) * Math.PI * 2 + 0.12;
      arc.position.z = 0.55;
      ring.add(arc);
    }

    // Clamp buttresses.
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      this.addBox(ring, 3.4, 4.6, 4.4, this.metalDark, Math.cos(a) * 16.6, Math.sin(a) * 16.6, 0, {
        tile: 2.6,
        rz: a + Math.PI / 2,
      });
      this.addBox(ring, 1.9, 0.5, 0.3, this.accentMat, Math.cos(a) * 18.9, Math.sin(a) * 18.9, 0.2, {
        unit: true,
        rz: a + Math.PI / 2,
      });
    }

    // Seat under the ring.
    this.addBox(g, 12, 3.6, 8, this.stoneDark, 0, 12.65, 0, { tile: 3.4 });
    this.addBox(g, 7, 1.6, 5, this.metalDark, 0, 10.7, 0.5, { tile: 2.6 });

    // Portal shimmer disc.
    this.portalMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      fog: false,
      uniforms: {
        accent: { value: new THREE.Color(this.cfg.accent) },
        sunColor: { value: new THREE.Color(this.palette.sun) },
        time: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 accent;
        uniform vec3 sunColor;
        uniform float time;
        varying vec2 vUv;
        void main() {
          vec2 q = vUv - 0.5;
          float r = length(q) * 2.0;
          float body = 1.0 - smoothstep(0.2, 1.0, r);
          float rim = smoothstep(0.6, 0.95, r) * (1.0 - smoothstep(0.96, 1.0, r));
          float swirl = 0.5 + 0.5 * sin(atan(q.y, q.x) * 5.0 + time * 0.35 + r * 7.0);
          vec3 warm = mix(vec3(1.0, 0.52, 0.24), sunColor, 0.3 + 0.35 * body);
          vec3 col = warm * body * (0.13 + 0.1 * swirl);
          col += accent * rim * (0.62 + 0.26 * sin(time * 2.0 + r * 9.0));
          float a = body * 0.26 + rim * 0.38;
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const portal = new THREE.Mesh(new THREE.CircleGeometry(14.2, q === 'low' ? 28 : 48), this.portalMat);
    portal.position.set(0, 27.5, -0.7);
    portal.renderOrder = 2;
    g.add(portal);

    // Flanking pylons on the platform.
    for (const sx of [-1, 1]) {
      this.addBox(g, 4.6, 25, 4.6, this.stoneMat, sx * 27.5, 16.5, 8, { tile: 3.4 });
      this.addBox(g, 5.4, 1.4, 5.4, this.metalDark, sx * 27.5, 29.7, 8, { tile: 2.6 });
      this.addBox(g, 1.0, 9, 0.35, this.accentSoftMat, sx * 27.5, 14, 10.36, { unit: true });
      this.addBox(g, 3.0, 0.5, 0.35, this.accentMat, sx * 27.5, 22.5, 10.36, { unit: true });
      const crystal = new THREE.Mesh(this.getOcta(), this.accentHotMat);
      crystal.position.set(sx * 27.5, 32.4, 8);
      crystal.scale.set(0.7, 1.7, 0.7);
      g.add(crystal);
      this.addGlowSprite(g, this.cfg.accent, sx * 27.5, 26, 10.8, 10, 16, 0.25);
    }

    // Atmosphere halos around the gate.
    const halo = this.addGlowSprite(g, '#ffb27a', 0, 27.5, -2.5, 96, 96, 0.3);
    halo.renderOrder = 1;
    const halo2 = this.addGlowSprite(g, this.cfg.accent, 0, 27.5, -1.5, 56, 56, 0.26);
    halo2.renderOrder = 1;

    this.spins.push({ obj: ring, axis: 'z', speed: 0.025 });
  }

  private buildCanyonCityDome(): void {
    const q = this.quality;
    const seg = q === 'low' ? 18 : 36;
    const g = new THREE.Group();
    g.name = 'city-dome';
    const domeAng = Math.atan2(108, 98);
    const domeR = Math.min(this.map.halfSize * 3.3, 214);
    g.position.set(Math.cos(domeAng) * domeR, 0, Math.sin(domeAng) * domeR);
    this.root.add(g);

    const cyl = (rt: number, rb: number, h: number, y: number, mat: THREE.Material): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
      m.position.y = y;
      g.add(m);
      return m;
    };
    const ringAt = (r: number, tube: number, y: number, mat: THREE.Material, rx = Math.PI / 2): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, q === 'low' ? 24 : 48), mat);
      m.position.y = y;
      m.rotation.x = rx;
      g.add(m);
      return m;
    };

    cyl(33, 36, 7, 3.5, this.metalDark);
    ringAt(35.2, 1.0, 7.2, this.accentMat);
    cyl(24, 28, 6, 10, this.metalMid);
    ringAt(26.5, 0.75, 13.1, this.accentMat);
    cyl(15.5, 19, 5, 15.5, this.metalDark);
    ringAt(17.2, 0.55, 18.1, this.accentSoftMat);
    cyl(6.5, 9.5, 4, 20, this.metalMid);
    ringAt(8.4, 0.4, 22.1, this.accentMat);

    // Hub beacon + angled mega rings.
    const hub = new THREE.Mesh(this.getSphereGeo(), this.accentHotMat);
    hub.position.y = 23.2;
    hub.scale.setScalar(1.5);
    g.add(hub);

    const megaRing = new THREE.Mesh(new THREE.TorusGeometry(43, 1.3, 8, seg), this.accentSoftMat);
    megaRing.position.y = 15;
    megaRing.rotation.set(0.34, 0, 0.2);
    g.add(megaRing);
    const megaRing2 = new THREE.Mesh(new THREE.TorusGeometry(31, 0.7, 8, seg), this.accentMat);
    megaRing2.position.y = 19;
    megaRing2.rotation.set(-0.28, 0.4, 0.12);
    g.add(megaRing2);

    // Light strips around the tiers.
    const strips = q === 'low' ? 5 : 9;
    for (let i = 0; i < strips; i++) {
      const a = (i / strips) * Math.PI * 2;
      const strip = this.addBox(g, 1.1, 11, 0.8, this.accentMat, Math.cos(a) * 29.2, 9.5, Math.sin(a) * 29.2, {
        unit: true,
      });
      strip.rotation.y = -a;
    }

    // Beacon beam + haze glow.
    const beamMat = this.glow(this.cfg.accent, 0.1);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 3.2, 48, 14, 1, true), beamMat);
    beam.position.y = 48;
    g.add(beam);
    const glow = this.addGlowSprite(g, this.cfg.accent, 0, 16, 0, 130, 100, 0.22);
    glow.renderOrder = 1;
  }

  private buildCanyonCables(): void {
    const low = this.isLow;
    const lines: {
      a: [number, number, number];
      b: [number, number, number];
      sag: number;
      pods: { t: number; scale: number; light: boolean }[];
    }[] = [
      {
        a: [-86, 47, -70],
        b: [82, 45, -88],
        sag: 11,
        pods: [
          { t: 0.2, scale: 1.15, light: false },
          { t: 0.5, scale: 1.3, light: true },
          { t: 0.8, scale: 1.1, light: false },
        ],
      },
      {
        a: [-82, 43, 58],
        b: [80, 46, 68],
        sag: 10,
        pods: [
          { t: 0.28, scale: 1.25, light: true },
          { t: 0.66, scale: 1.15, light: false },
        ],
      },
      {
        a: [-58, 37, -122],
        b: [62, 39, -128],
        sag: 7,
        pods: [
          { t: 0.3, scale: 0.95, light: false },
          { t: 0.7, scale: 0.9, light: false },
        ],
      },
    ];

    // Scale cable spans with the arena so they stay over the playable bowl on big maps.
    const cableScale = Math.min(1.9, (this.map.halfSize + 40) / 84);
    const cableY = 1 + (cableScale - 1) * 0.45;
    for (let li = 0; li < lines.length; li++) {
      const line = lines[li];
      if (low && li === 2) continue;
      const a = new THREE.Vector3(line.a[0] * cableScale, line.a[1] * cableY, line.a[2] * cableScale);
      const b = new THREE.Vector3(line.b[0] * cableScale, line.b[1] * cableY, line.b[2] * cableScale);
      const sag = line.sag * (0.55 + cableScale * 0.45);
      const cable = new THREE.Mesh(makeCableGeometry(a, b, sag, 0.13, low ? 12 : 26), this.metalDark);
      cable.name = `cable-${li}`;
      this.root.add(cable);

      for (const pod of line.pods) {
        if (low && pod.light) continue;
        const p = cablePoint(a, b, sag, pod.t);
        const pivot = new THREE.Group();
        pivot.position.copy(p);
        this.root.add(pivot);

        const s = pod.scale;
        // Hanger rod from the cable down to the roof.
        this.addBox(pivot, 0.07, 1.4 + 0.7 * s, 0.07, this.darkMat, 0, -(1.4 + 0.7 * s) / 2, 0, { unit: true });

        const podG = new THREE.Group();
        podG.position.y = -1.4 - 1.55 * s;
        podG.scale.setScalar(s);
        pivot.add(podG);

        this.addBox(podG, 1.75, 2.15, 1.75, this.metalDark, 0, 0, 0, { tile: 2.0 });
        const roof = new THREE.Mesh(new THREE.ConeGeometry(1.42, 0.72, 4), this.metalDark);
        roof.position.y = 1.42;
        roof.rotation.y = Math.PI / 4;
        podG.add(roof);
        this.addBox(podG, 1.98, 0.18, 1.98, this.metalMid, 0, -1.14, 0, { tile: 2.0 });
        // Warm lit windows on four sides.
        for (const sz of [-1, 1]) this.addBox(podG, 1.0, 0.95, 0.06, this.windowWarmMat, 0, 0.18, sz * 0.9, { unit: true });
        for (const sx of [-1, 1]) this.addBox(podG, 0.06, 0.95, 1.0, this.windowWarmMat, sx * 0.9, 0.18, 0, { unit: true });
        // Corner frame posts.
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            this.addBox(podG, 0.14, 2.2, 0.14, this.metalMid, sx * 0.84, 0, sz * 0.84, { unit: true });
          }
        }
        this.addBox(podG, 0.9, 0.07, 0.9, this.accentMat, 0, -1.06, 0, { unit: true });
        const glow = this.addGlowSprite(podG, this.cfg.metal.warm, 0, 0.2, 0, 4.8, 4.8, 0.3);
        glow.renderOrder = 3;

        this.swayers.push({
          pivot,
          amp: 0.045 + li * 0.008,
          speed: 0.55 + li * 0.12 + pod.t * 0.4,
          phase: li * 2.1 + pod.t * 5,
          axis: li % 2 === 0 ? 'z' : 'x',
        });

        if (pod.light) {
          this.addPoint(p.x, p.y - 1.4 - 1.6 * s, p.z, this.cfg.metal.warm, 170, 58, 1.7, li + pod.t * 4);
        }
      }
    }
  }

  private buildDropships(): void {
    const low = this.isLow;
    const density = Math.min(1.5, Math.max(1, this.map.halfSize / 44));
    const count = Math.round((low ? 2 : this.quality === 'medium' ? 3 : 4) * density);
    const rng = mulberry(strSeed('dropships:' + this.map.id));
    const bodyMat = this.cached(
      'ship:body',
      () => new THREE.MeshStandardMaterial({ color: '#1b1f27', roughness: 0.5, metalness: 0.72, envMapIntensity: 0.8 }),
    );
    const hullGeo = new THREE.BoxGeometry(2.6, 1.1, 7.6);
    const noseGeo = new THREE.BoxGeometry(1.8, 0.7, 2.0);
    const wingGeo = new THREE.BoxGeometry(9.0, 0.2, 2.0);
    const finGeo = new THREE.BoxGeometry(0.16, 1.5, 1.4);
    const engineGeo = new THREE.SphereGeometry(0.5, 8, 6);
    const warmGlow = this.glow(this.cfg.metal.warm, 0.95);
    const accentGlow = this.glow(this.cfg.accent, 0.9);

    for (let i = 0; i < count; i++) {
      const ship = new THREE.Group();
      ship.add(new THREE.Mesh(hullGeo, bodyMat));
      const nose = new THREE.Mesh(noseGeo, bodyMat);
      nose.position.set(0, -0.12, 4.6);
      ship.add(nose);
      const wings = new THREE.Mesh(wingGeo, bodyMat);
      wings.position.set(0, 0.05, -0.6);
      ship.add(wings);
      for (const sx of [-1, 1]) {
        const fin = new THREE.Mesh(finGeo, bodyMat);
        fin.position.set(sx * 1.0, 0.85, -3.0);
        fin.rotation.z = sx * -0.25;
        ship.add(fin);
        const eng = new THREE.Mesh(engineGeo, warmGlow);
        eng.scale.set(0.9, 0.7, 1.7);
        eng.position.set(sx * 0.85, 0.05, -4.15);
        ship.add(eng);
        const wingLight = new THREE.Mesh(engineGeo, accentGlow);
        wingLight.scale.setScalar(0.3);
        wingLight.position.set(sx * 4.25, 0.14, -0.9);
        ship.add(wingLight);
      }
      ship.scale.setScalar(1.8);
      this.root.add(ship);
      this.ships.push({
        obj: ship,
        radius: this.map.halfSize + 60 + rng() * 54,
        y: 84 + rng() * 26,
        speed: (0.011 + rng() * 0.012) * (i % 2 === 0 ? 1 : -1),
        phase: rng() * Math.PI * 2,
        bob: rng() * 6,
      });
    }
  }

  // ----- Citadel -----------------------------------------------------------

  private buildCitadel(): void {
    const low = this.isLow;
    const rng = mulberry(strSeed('citadel-ext'));
    const hs = this.map.halfSize;
    const count = Math.round((low ? 10 : this.quality === 'medium' ? 18 : 24) * (hs > 60 ? 1.25 : 1));
    const bodyMats = [this.metalDark, this.metalMid];
    const windowStrips: THREE.Material[] = [this.windowAccentMat, this.windowWarmMat, this.accentSoftMat];

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.16;
      const dist = hs + 24 + rng() * 64;
      const w = 7 + rng() * 9;
      const d = 7 + rng() * 9;
      const h = 30 + rng() * 54;
      const g = new THREE.Group();
      g.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
      g.rotation.y = rng() * 1.4;
      this.root.add(g);

      this.addBox(g, w, h, d, bodyMats[i % 2], 0, h / 2, 0, { tile: 6 });
      this.addBox(g, w * 0.68, 2.2, d * 0.68, this.metalDark, 0, h + 1.1, 0, { tile: 5 });

      const rows = low ? 3 : Math.min(8, Math.floor(h / 7));
      for (let k = 0; k < rows; k++) {
        if (rng() < 0.22) continue;
        const y = 3 + k * ((h - 4) / rows);
        this.addBox(g, w * (0.5 + rng() * 0.4), 0.34, 0.2, windowStrips[(i + k) % windowStrips.length], 0, y, d / 2 + 0.12, {
          unit: true,
        });
        if (rng() > 0.4) {
          this.addBox(
            g,
            w * (0.4 + rng() * 0.4),
            0.3,
            0.2,
            windowStrips[(i + k + 1) % windowStrips.length],
            0,
            y,
            -d / 2 - 0.12,
            { unit: true },
          );
        }
      }
      this.addBox(g, 0.22, h * 0.55, 0.22, this.accentMat, w * 0.32, h * 0.5, d * 0.32, { unit: true });

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.16, 6, 6), this.darkMat);
      mast.position.set(0, h + 2.2 + 3, 0);
      g.add(mast);
      const beacon = new THREE.Mesh(this.getSphereGeo(), this.accentHotMat);
      beacon.scale.setScalar(0.32);
      beacon.position.set(0, h + 2.2 + 6.3, 0);
      g.add(beacon);
      if (!low) {
        const halo = new THREE.Mesh(new THREE.TorusGeometry(w * 0.9, 0.12, 6, 32), this.accentMat);
        halo.rotation.x = Math.PI / 2;
        halo.position.set(0, h * 0.72, 0);
        g.add(halo);
      }
    }

    const haloMat = this.glow(this.cfg.accent, 0.38);
    const haloZ = -(hs + 120);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(74, 1.4, 8, low ? 48 : 96), haloMat);
    halo.position.set(8, 70, haloZ);
    halo.rotation.set(0.5, 0, 0.2);
    this.root.add(halo);
    const halo2 = new THREE.Mesh(new THREE.TorusGeometry(86, 0.7, 8, low ? 48 : 96), haloMat);
    halo2.position.set(8, 72, haloZ - 2);
    halo2.rotation.set(0.4, 0.2, -0.12);
    this.root.add(halo2);
    this.addGlowSprite(this.root, this.cfg.accent, 8, 70, haloZ - 2, 170, 170, 0.16);

    // Ground neon strips radiating outside the fence.
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const strip = this.addBox(
        this.root,
        1.4,
        0.08,
        30,
        i % 2 === 0 ? this.accentSoftMat : this.warmSoftMat,
        Math.cos(ang) * (this.map.halfSize + 17),
        0.1,
        Math.sin(ang) * (this.map.halfSize + 17),
        { unit: true },
      );
      strip.rotation.y = -ang + Math.PI / 2;
    }
  }

  // ----- Frost -------------------------------------------------------------

  private buildFrost(): void {
    const low = this.isLow;
    const rng = mulberry(strSeed('frost-ext'));
    const hs = this.map.halfSize;
    const density = hs > 60 ? 1.25 : 1;
    const nearCount = Math.round((low ? 12 : this.quality === 'medium' ? 18 : 24) * density);
    const farCount = Math.round((low ? 8 : 14) * density);

    for (let i = 0; i < nearCount; i++) {
      const ang = (i / nearCount) * Math.PI * 2 + (rng() - 0.5) * 0.2;
      const dist = hs + 22 + rng() * 34;
      const rad = 9 + rng() * 10;
      const h = 26 + rng() * 36;
      const geo = makePeakGeometry(400 + i, rad, h, low ? 6 : 8, low ? 3 : 5);
      const m = new THREE.Mesh(geo, this.snowPeakMat);
      m.position.set(Math.cos(ang) * dist, h / 2 - 3, Math.sin(ang) * dist);
      m.rotation.y = rng() * 6.28;
      this.root.add(m);
    }
    for (let i = 0; i < farCount; i++) {
      const ang = (i / farCount) * Math.PI * 2 + (rng() - 0.5) * 0.2;
      const dist = hs + 68 + rng() * 56;
      const rad = 18 + rng() * 16;
      const h = 52 + rng() * 48;
      const geo = makePeakGeometry(600 + i, rad, h, low ? 6 : 8, 4);
      const m = new THREE.Mesh(geo, this.snowFarMat);
      m.position.set(Math.cos(ang) * dist, h / 2 - 6, Math.sin(ang) * dist);
      m.rotation.y = rng() * 6.28;
      this.root.add(m);
    }

    // Outpost beacon masts around the perimeter.
    const beaconCount = low ? 4 : 8;
    const mastGeo = new THREE.CylinderGeometry(0.12, 0.22, 10, 6);
    for (let i = 0; i < beaconCount; i++) {
      const ang = (i / beaconCount) * Math.PI * 2 + 0.3;
      const dist = hs + 9 + rng() * 10;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      const mast = new THREE.Mesh(mastGeo, this.metalDark);
      mast.position.set(x, 5, z);
      this.root.add(mast);
      const lamp = new THREE.Mesh(this.getSphereGeo(), this.warmMat);
      lamp.scale.setScalar(0.36);
      lamp.position.set(x, 10.2, z);
      this.root.add(lamp);
      this.addGlowSprite(this.root, this.cfg.metal.warm, x, 10.2, z, 4.5, 4.5, 0.35);
    }

    // Moon.
    const moonMat = this.cached(
      'moon',
      () => new THREE.MeshBasicMaterial({ color: '#eaf5ff', transparent: true, opacity: 0.86, fog: false }),
    );
    const moon = new THREE.Mesh(new THREE.CircleGeometry(17, 36), moonMat);
    moon.position.set(86, 118, -230);
    moon.lookAt(0, 10, 0);
    this.root.add(moon);
    this.addGlowSprite(this.root, '#cfe6ff', 86, 118, -230, 116, 116, 0.22);

    this.buildDropships();
  }

  // ----- Forge -------------------------------------------------------------

  private buildForge(): void {
    const low = this.isLow;
    const rng = mulberry(strSeed('forge-ext'));

    // Monolith ring gate in the distance.
    const hs = this.map.halfSize;
    const gate = new THREE.Group();
    gate.position.set(0, 40, -(hs + 112));
    gate.rotation.set(0.2, 0.12, 0.06);
    this.root.add(gate);
    gate.add(new THREE.Mesh(new THREE.TorusGeometry(34, 2.2, 10, low ? 40 : 72), this.gateMat));
    gate.add(new THREE.Mesh(new THREE.TorusGeometry(27.5, 0.55, 8, low ? 36 : 64), this.accentMat));
    const segs = low ? 8 : 12;
    const segGeo = new THREE.TorusGeometry(31, 0.5, 6, 6, 0.42);
    for (let i = 0; i < segs; i++) {
      const arc = new THREE.Mesh(segGeo, this.accentHotMat);
      arc.rotation.z = (i / segs) * Math.PI * 2;
      arc.position.z = 0.6;
      gate.add(arc);
    }
    this.spins.push({ obj: gate, axis: 'z', speed: 0.01 });
    this.addGlowSprite(gate, this.cfg.accent, 0, 0, -2, 112, 112, 0.22);

    // Distant monolith pillars.
    const pillars = low ? 8 : 14;
    for (let i = 0; i < pillars; i++) {
      const ang = (i / pillars) * Math.PI * 2 + (rng() - 0.5) * 0.2;
      const dist = hs + 24 + rng() * 44;
      const h = 12 + rng() * 26;
      const g = new THREE.Group();
      g.position.set(Math.cos(ang) * dist, 0, Math.sin(ang) * dist);
      g.rotation.y = rng() * 2;
      this.root.add(g);
      const pw = 3.4 + rng() * 2.4;
      const pd = 3.4 + rng() * 2.4;
      this.addBox(g, pw, h, pd, this.stoneDark, 0, h / 2 - 1, 0, { tile: 4.5 });
      this.addBox(g, 0.3, h * 0.56, 0.3, this.accentMat, 0, h * 0.56, pd / 2 + 0.16, { unit: true });
    }

    // Floating monolith cubes.
    const cubes = low ? 6 : 14;
    for (let i = 0; i < cubes; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = hs + 16 + rng() * 30;
      const size = 1.6 + rng() * 3.2;
      const cube = new THREE.Mesh(boxWithWorldUV(size, size, size, 2.6), this.stoneMat);
      cube.position.set(Math.cos(ang) * dist, 10 + rng() * 30, Math.sin(ang) * dist);
      cube.rotation.set(rng() * 2, rng() * 2, rng() * 2);
      this.root.add(cube);
      this.spins.push({ obj: cube, axis: rng() > 0.5 ? 'y' : 'x', speed: 0.08 + rng() * 0.22 });
      this.bobbing.push({ obj: cube, baseY: cube.position.y, amp: 0.6 + rng() * 1.4, speed: 0.25 + rng() * 0.35, phase: rng() * 6 });
    }
  }

  // ----- Desert Airbase (Kestrel Airbase) ----------------------------------

  private buildDesert(): void {
    const rng = mulberry(strSeed('desert-airbase'));
    const hs = this.map.halfSize;
    const low = this.isLow;

    // Layered sun-baked sandstone mesas and rocky desert ridges around the airfield perimeter.
    const nearCount = low ? 12 : 20;
    for (let i = 0; i < nearCount; i++) {
      const ang = (i / nearCount) * Math.PI * 2 + (rng() - 0.5) * 0.16;
      const dist = hs + 38 + rng() * 34;
      const rad = 14 + rng() * 14;
      const h = 18 + rng() * 30;
      const geo = makeMesaGeometry(4100 + i, rad, h, low ? 7 : 10, low ? 3 : 5, 0.28);
      const mesh = new THREE.Mesh(geo, this.rockMat);
      mesh.position.set(Math.cos(ang) * dist, h / 2 - 4, Math.sin(ang) * dist);
      mesh.rotation.y = rng() * Math.PI * 2;
      this.root.add(mesh);
    }
    const farCount = low ? 8 : 14;
    for (let i = 0; i < farCount; i++) {
      const ang = (i / farCount) * Math.PI * 2 + (rng() - 0.5) * 0.14;
      const dist = hs + 92 + rng() * 54;
      const rad = 22 + rng() * 20;
      const h = 36 + rng() * 48;
      const geo = makeMesaGeometry(4200 + i, rad, h, low ? 6 : 8, low ? 3 : 4, 0.26);
      const mesh = new THREE.Mesh(geo, this.farRockMat);
      mesh.position.set(Math.cos(ang) * dist, h / 2 - 6, Math.sin(ang) * dist);
      mesh.rotation.y = rng() * Math.PI * 2;
      this.root.add(mesh);
    }

    // Two parked military turboprop cargo transports outside the east & west runway aprons.
    const fuselageMat = this.cached(
      'desert:airframe',
      () => new THREE.MeshStandardMaterial({ color: '#7d837d', roughness: 0.58, metalness: 0.35, envMapIntensity: 0.85 }),
    );
    const cockpitMat = this.cached(
      'desert:canopy',
      () => new THREE.MeshStandardMaterial({ color: '#1b242c', roughness: 0.14, metalness: 0.65, envMapIntensity: 1.3 }),
    );
    const buildCargoPlane = (px: number, pz: number, ry: number): void => {
      const g = new THREE.Group();
      g.position.set(px, 0, pz);
      g.rotation.y = ry;
      this.root.add(g);
      // Main cylindrical fuselage & nose cone.
      const fuse = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 24, 12), fuselageMat);
      fuse.rotation.x = Math.PI / 2;
      fuse.position.set(0, 3.6, 0);
      g.add(fuse);
      const nose = new THREE.Mesh(new THREE.ConeGeometry(2.3, 5.2, 12), fuselageMat);
      nose.rotation.x = -Math.PI / 2;
      nose.position.set(0, 3.3, -14.5);
      g.add(nose);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(2.3, 8.5, 10), fuselageMat);
      tail.rotation.x = Math.PI / 2;
      tail.position.set(0, 4.1, 16.0);
      g.add(tail);
      // Cockpit glass + high swept wings + tailplane + vertical stabilizer.
      this.addBox(g, 2.6, 0.9, 2.2, cockpitMat, 0, 4.4, -12.4, { unit: true });
      this.addBox(g, 34, 0.55, 4.4, fuselageMat, 0, 5.4, -1.5, { unit: true });
      this.addBox(g, 11.5, 0.4, 2.4, fuselageMat, 0, 5.2, 17.5, { unit: true });
      this.addBox(g, 0.55, 7.6, 4.2, fuselageMat, 0, 8.6, 16.8, { unit: true });
      // Four wing-mounted turboprop engine nacelles with prop discs.
      for (const ex of [-11, -5.5, 5.5, 11]) {
        const nac = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.72, 3.4, 8), this.metalDark);
        nac.rotation.x = Math.PI / 2;
        nac.position.set(ex, 4.8, -3.4);
        g.add(nac);
        this.addBox(g, 3.1, 0.16, 0.12, this.darkMat, ex, 4.8, -5.2, { unit: true });
        this.addBox(g, 0.16, 3.1, 0.12, this.darkMat, ex, 4.8, -5.2, { unit: true });
      }
      // Landing gear struts & tires.
      for (const gx of [-2.4, 2.4]) {
        this.addBox(g, 0.45, 2.2, 0.45, this.darkMat, gx, 1.3, 0.5, { unit: true });
        this.addBox(g, 0.8, 1.2, 1.2, this.darkMat, gx, 0.6, 0.5, { unit: true });
      }
      this.addBox(g, 0.35, 2.0, 0.35, this.darkMat, 0, 1.2, -11.0, { unit: true });
    };
    buildCargoPlane(-(hs + 26), -26, 0.25);
    buildCargoPlane(hs + 28, 32, Math.PI + 0.2);

    // Geodesic ATC radar radome on a concrete bunker overlooking the north airfield.
    const radomeGroup = new THREE.Group();
    radomeGroup.position.set(-48, 0, -(hs + 30));
    this.root.add(radomeGroup);
    this.addBox(radomeGroup, 14, 9, 14, this.stoneMat, 0, 4.5, 0, { tile: 3.5 });
    const radomeMat = this.cached(
      'desert:radome',
      () => new THREE.MeshStandardMaterial({ color: '#ddd7cb', roughness: 0.65, metalness: 0.08, flatShading: true }),
    );
    const dome = new THREE.Mesh(new THREE.IcosahedronGeometry(5.6, 2), radomeMat);
    dome.position.set(0, 13.5, 0);
    radomeGroup.add(dome);

    // Cylindrical aviation fuel tank farm outside the south-east corner.
    const tankGeo = new THREE.CylinderGeometry(4.6, 4.6, 8.5, 16);
    for (let i = 0; i < 3; i++) {
      const tank = new THREE.Mesh(tankGeo, this.metalLight);
      tank.position.set(42 + i * 12, 4.25, hs + 24);
      this.root.add(tank);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(4.68, 4.68, 0.6, 16), this.hazardMat);
      band.position.set(42 + i * 12, 6.8, hs + 24);
      this.root.add(band);
    }

    // Perimeter airfield floodlight masts with warm sodium light banks.
    if (!low) {
      const mastCoords: [number, number][] = [
        [-(hs + 8), -(hs * 0.5)],
        [hs + 8, -(hs * 0.5)],
        [-(hs + 8), hs * 0.5],
        [hs + 8, hs * 0.5],
      ];
      for (const [mx, mz] of mastCoords) {
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        this.root.add(g);
        this.addBox(g, 0.45, 18, 0.45, this.metalDark, 0, 9, 0, { unit: true });
        this.addBox(g, 3.2, 0.6, 0.5, this.metalLight, 0, 18.2, 0, { unit: true });
        this.addBox(g, 2.8, 0.35, 0.2, this.warmMat, 0, 17.9, mx < 0 ? 0.3 : -0.3, { unit: true });
      }
    }
  }

  // ----- Coastal Harbor (Ironclad Dockyard) --------------------------------

  private buildHarbor(): void {
    const hs = this.map.halfSize;
    const low = this.isLow;
    const rng = mulberry(strSeed('iron-harbor'));

    // Vast dark Atlantic coastal ocean surrounding the concrete dockyard pier.
    const waterMat = this.cached(
      'harbor:ocean',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: '#132430',
          roughness: 0.14,
          metalness: 0.38,
          clearcoat: 0.9,
          clearcoatRoughness: 0.12,
          envMapIntensity: 1.45,
        }),
    );
    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(1100, 1100, 1, 1), waterMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -1.65;
    ocean.receiveShadow = false;
    this.root.add(ocean);

    // Concrete seawall coping curb & rubber dock fenders around the pier edge.
    const quayEdge = hs + 5.5;
    const quayLen = quayEdge * 2;
    for (const s of [-1, 1]) {
      this.addBox(this.root, quayLen, 2.4, 1.4, this.stoneDark, 0, -0.9, s * quayEdge, { tile: 4 });
      this.addBox(this.root, 1.4, 2.4, quayLen, this.stoneDark, s * quayEdge, -0.9, 0, { tile: 4 });
    }

    // Four iconic Ship-to-Shore gantry container cranes looming over the east & west quays!
    const craneRed = this.cached(
      'harbor:crane-red',
      () => new THREE.MeshStandardMaterial({ color: '#8f3b2b', roughness: 0.56, metalness: 0.42, envMapIntensity: 0.85 }),
    );
    const buildGantryCrane = (cx: number, cz: number, faceSign: number): void => {
      const g = new THREE.Group();
      g.position.set(cx, 0, cz);
      this.root.add(g);
      // Four steel portal legs straddling the dock road.
      for (const lx of [-4.2, 4.2]) {
        for (const lz of [-5.2, 5.2]) {
          this.addBox(g, 1.25, 24, 1.25, craneRed, lx, 12, lz, { unit: true });
        }
      }
      // Cross portal beams & high horizontal boom reaching out over the ships.
      this.addBox(g, 9.6, 1.4, 11.6, craneRed, 0, 11.5, 0, { unit: true });
      this.addBox(g, 9.6, 1.6, 11.6, craneRed, 0, 23.5, 0, { unit: true });
      this.addBox(g, 38, 1.5, 2.8, craneRed, faceSign * 7, 23.8, 0, { unit: true });
      // A-frame apex mast & tension stay rods.
      this.addBox(g, 1.2, 12, 10.4, craneRed, -faceSign * 3.6, 30, 0, { unit: true });
      this.addBox(g, 2.8, 2.6, 3.2, this.metalLight, faceSign * 9, 21.8, 0, { unit: true });
      this.addBox(g, 0.9, 0.35, 0.9, this.warmMat, faceSign * 25, 24.8, 0, { unit: true });
    };
    buildGantryCrane(-(hs + 12), -36, -1);
    buildGantryCrane(-(hs + 12), 34, -1);
    buildGantryCrane(hs + 12, -32, 1);
    buildGantryCrane(hs + 12, 36, 1);

    // Two moored deep-sea container freighters docked outside the east & west seawalls.
    const hullMat = this.cached(
      'harbor:hull',
      () => new THREE.MeshStandardMaterial({ color: '#1f2830', roughness: 0.62, metalness: 0.45, envMapIntensity: 0.7 }),
    );
    const hullRedMat = this.cached(
      'harbor:hull-red',
      () => new THREE.MeshStandardMaterial({ color: '#6b2722', roughness: 0.68, metalness: 0.2 }),
    );
    const bridgeMat = this.cached(
      'harbor:bridge',
      () => new THREE.MeshStandardMaterial({ color: '#cfd6dc', roughness: 0.55, metalness: 0.25 }),
    );
    const boxColors = [
      this.cached('harbor:c1', () => new THREE.MeshStandardMaterial({ color: '#2b4f6e', roughness: 0.62, metalness: 0.35 })),
      this.cached('harbor:c2', () => new THREE.MeshStandardMaterial({ color: '#8a3e2c', roughness: 0.64, metalness: 0.3 })),
      this.cached('harbor:c3', () => new THREE.MeshStandardMaterial({ color: '#3b5842', roughness: 0.64, metalness: 0.3 })),
      this.cached('harbor:c4', () => new THREE.MeshStandardMaterial({ color: '#9c7b3f', roughness: 0.62, metalness: 0.3 })),
    ];
    const buildFreighter = (fx: number, fz: number): void => {
      const g = new THREE.Group();
      g.position.set(fx, -1.5, fz);
      this.root.add(g);
      this.addBox(g, 18, 6.5, 92, hullMat, 0, 3.8, 0, { unit: true });
      this.addBox(g, 18.4, 2.2, 93, hullRedMat, 0, 0.8, 0, { unit: true });
      // White aft bridge superstructure & funnel.
      this.addBox(g, 15.5, 13, 12, bridgeMat, 0, 13.5, 32, { unit: true });
      this.addBox(g, 17.5, 2.2, 4.2, bridgeMat, 0, 18.8, 29, { unit: true });
      this.addBox(g, 16.5, 1.0, 4.5, this.windowFrameMat, 0, 19.0, 28.8, { unit: true });
      this.addBox(g, 3.6, 5.2, 4.6, craneRed, 0, 22.2, 35, { unit: true });
      // Stacked cargo container rows on the main deck.
      for (let row = 0; row < 5; row++) {
        for (let col = 0; col < 3; col++) {
          const tiers = 2 + ((row + col) % 2);
          const mat = boxColors[(row * 3 + col) % boxColors.length];
          this.addBox(g, 4.4, tiers * 2.7, 11.5, mat, (col - 1) * 5.0, 7.1 + (tiers * 2.7) / 2, -32 + row * 13.5, { unit: true });
        }
      }
    };
    buildFreighter(-(hs + 30), -6);
    buildFreighter(hs + 30, 8);

    // Distant rocky coastal headlands across the harbor channel.
    const headlands = low ? 7 : 12;
    for (let i = 0; i < headlands; i++) {
      const ang = (i / headlands) * Math.PI * 2 + 0.35;
      const dist = hs + 125 + rng() * 55;
      const rad = 26 + rng() * 22;
      const h = 24 + rng() * 38;
      const geo = makeMesaGeometry(5300 + i, rad, h, low ? 6 : 8, 3, 0.32);
      const mesh = new THREE.Mesh(geo, this.farRockMat);
      mesh.position.set(Math.cos(ang) * dist, h / 2 - 6, Math.sin(ang) * dist);
      mesh.rotation.y = rng() * Math.PI * 2;
      this.root.add(mesh);
    }

    // Coastal fuel silos near the north-east jetty.
    const siloGeo = new THREE.CylinderGeometry(5.5, 5.5, 11, 16);
    for (let i = 0; i < 3; i++) {
      const silo = new THREE.Mesh(siloGeo, this.metalLight);
      silo.position.set(-48 + i * 14, 4.0, -(hs + 24));
      this.root.add(silo);
    }
  }

  // ----- Instanced realistic perimeter trees & arid scrub ------------------

  private buildSceneryTrees(style: 'canyon' | 'desert'): void {
    if (this.isLow) return;
    const rng = mulberry(strSeed(`${this.map.id}:trees:${style}`));
    const hs = this.map.halfSize;
    const count = this.quality === 'high' ? 64 : 36;

    const trunkMat = this.cached(
      `tree:trunk:${style}`,
      () => new THREE.MeshStandardMaterial({ color: style === 'desert' ? '#5c4d3c' : '#3e3024', roughness: 0.94, metalness: 0.02 }),
    );
    const leafMat = this.cached(
      `tree:leaf:${style}`,
      () =>
        new THREE.MeshStandardMaterial({
          color: style === 'desert' ? '#586342' : '#2e442c',
          roughness: 0.88,
          metalness: 0.02,
          flatShading: true,
        }),
    );

    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 2.8, 6);
    const crownGeo = style === 'desert' ? new THREE.DodecahedronGeometry(1.5, 0) : new THREE.ConeGeometry(1.85, 5.2, 7);
    const crown2Geo = style === 'desert' ? new THREE.DodecahedronGeometry(1.1, 0) : new THREE.ConeGeometry(1.35, 3.8, 7);

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const crowns1 = new THREE.InstancedMesh(crownGeo, leafMat, count);
    const crowns2 = new THREE.InstancedMesh(crown2Geo, leafMat, count);
    trunks.castShadow = false;
    crowns1.castShadow = false;
    crowns2.castShadow = false;

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const euler = new THREE.Euler();
    const scale = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.25;
      const dist = hs + 12 + rng() * 34;
      const x = Math.cos(ang) * dist;
      const z = Math.sin(ang) * dist;
      const s = style === 'desert' ? 0.65 + rng() * 0.7 : 0.85 + rng() * 0.95;
      euler.set(0, rng() * Math.PI * 2, 0);
      quat.setFromEuler(euler);

      pos.set(x, 1.3 * s, z);
      scale.set(s, s, s);
      mat4.compose(pos, quat, scale);
      trunks.setMatrixAt(i, mat4);

      pos.set(x, (style === 'desert' ? 2.4 : 4.2) * s, z);
      scale.set(s * (style === 'desert' ? 1.2 : 1), s * (style === 'desert' ? 0.72 : 1), s * (style === 'desert' ? 1.2 : 1));
      mat4.compose(pos, quat, scale);
      crowns1.setMatrixAt(i, mat4);

      pos.set(x + (style === 'desert' ? 0.6 * s : 0), (style === 'desert' ? 2.0 : 6.4) * s, z);
      scale.set(s * 0.9, s * (style === 'desert' ? 0.65 : 0.95), s * 0.9);
      mat4.compose(pos, quat, scale);
      crowns2.setMatrixAt(i, mat4);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns1.instanceMatrix.needsUpdate = true;
    crowns2.instanceMatrix.needsUpdate = true;
    this.root.add(trunks, crowns1, crowns2);
  }

  // ----- Patrolling military helicopters overhead --------------------------

  private buildPatrolHelis(): void {
    const count = this.isLow ? 1 : 2;
    const hs = this.map.halfSize;
    const bodyMat = this.cached(
      'patrol:heli-body',
      () => new THREE.MeshStandardMaterial({ color: '#3b423c', roughness: 0.62, metalness: 0.36 }),
    );
    const glassMat = this.cached(
      'patrol:heli-glass',
      () => new THREE.MeshStandardMaterial({ color: '#18222c', roughness: 0.16, metalness: 0.65 }),
    );
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      this.addBox(g, 1.5, 1.3, 4.6, bodyMat, 0, 0, 0, { unit: true });
      this.addBox(g, 1.35, 0.85, 1.6, glassMat, 0, 0.12, 2.3, { unit: true });
      this.addBox(g, 0.45, 0.5, 5.2, bodyMat, 0, 0.22, -4.4, { unit: true });
      this.addBox(g, 0.25, 1.8, 1.1, bodyMat, 0, 1.0, -6.7, { unit: true });
      this.addBox(g, 3.6, 0.22, 0.9, bodyMat, 0, -0.1, 0.2, { unit: true });
      // Spinning overhead rotor cross.
      const rotor = new THREE.Group();
      rotor.position.set(0, 0.95, 0.1);
      rotor.add(new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.06, 0.26), this.darkMat));
      rotor.add(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.06, 8.2), this.darkMat));
      g.add(rotor);
      this.spins.push({ obj: rotor, axis: 'y', speed: 14 });
      this.root.add(g);
      this.ships.push({
        obj: g,
        radius: hs + 34 + i * 24,
        y: 34 + i * 10,
        speed: (i % 2 === 0 ? 1 : -1) * (0.042 + i * 0.014),
        phase: i * 2.9 + 0.4,
        bob: i * 1.4,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Atmosphere: mist billboards + ambient particles
  // -------------------------------------------------------------------------

  private buildAtmosphere(): void {
    const theme = this.theme;
    const low = this.isLow;
    const rng = mulberry(strSeed(this.map.id + ':mist'));
    const mistCount = low ? 4 : this.quality === 'medium' ? 6 : 8;
    const mistColor = theme === 'canyon' ? '#d6c4b2' : theme === 'frost' ? '#e8eff4' : theme === 'desert' ? '#dec9a9' : theme === 'harbor' ? '#90a2b0' : theme === 'citadel' ? '#9aa1a8' : '#c2ad98';
    const baseOpacity = theme === 'canyon' ? 0.13 : theme === 'frost' ? 0.11 : theme === 'harbor' ? 0.12 : theme === 'desert' ? 0.09 : 0.065;
    const mapHs = this.map.halfSize;
    const mistScale = 0.75 + 0.25 * Math.min(2, Math.max(1, mapHs / 44));
    for (let i = 0; i < mistCount; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = mapHs + 10 + rng() * 46;
      const x = Math.cos(ang) * rad;
      const z = Math.sin(ang) * rad;
      const y = 2.5 + rng() * 10;
      const rot = rng() * 6.28;
      const mat = new THREE.SpriteMaterial({
        map: this.softMist,
        color: mistColor,
        transparent: true,
        opacity: baseOpacity * (0.7 + rng() * 0.6),
        depthWrite: false,
        rotation: rot,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(x, y, z);
      const sx = (42 + rng() * 44) * mistScale;
      sprite.scale.set(sx, sx * (0.28 + rng() * 0.16), 1);
      sprite.renderOrder = 2;
      this.root.add(sprite);
      this.mists.push({
        sprite,
        base: new THREE.Vector3(x, y, z),
        drift: 2.5 + rng() * 4,
        speed: 0.05 + rng() * 0.06,
        phase: rng() * 6.28,
        baseRot: rot,
        bob: 0.4 + rng() * 0.6,
      });
    }

    // Ambient particles.
    const kind: 'embers' | 'snow' | 'dust' = theme === 'canyon' ? 'embers' : theme === 'frost' ? 'snow' : 'dust';
    const profile = resolveRenderProfile(this.quality, undefined, undefined, this.renderOverrides);
    // Ultra's Volumetric Effects toggle also hides ambient motes/snow/embers.
    if (this.quality === 'ultra' && this.renderOverrides?.volumetric === false) return;
    const density = Math.min(1.6, Math.max(1, mapHs / 44));
    const count = Math.round(ambientParticleBudget(this.quality, profile.dustMotes) * density);
    const hs = this.map.halfSize + 4;
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const prng = mulberry(strSeed(this.map.id + ':particles'));
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (prng() * 2 - 1) * hs;
      pos[i * 3 + 1] = 0.3 + prng() * (kind === 'snow' ? 26 : 16);
      pos[i * 3 + 2] = (prng() * 2 - 1) * hs;
      if (kind === 'embers') {
        vel[i * 3] = (prng() - 0.5) * 0.7;
        vel[i * 3 + 1] = 0.35 + prng() * 0.9;
        vel[i * 3 + 2] = (prng() - 0.5) * 0.7;
      } else if (kind === 'snow') {
        vel[i * 3] = (prng() - 0.5) * 0.9 + 0.3;
        vel[i * 3 + 1] = -(1.1 + prng() * 1.8);
        vel[i * 3 + 2] = (prng() - 0.5) * 0.9 - 0.25;
      } else {
        vel[i * 3] = (prng() - 0.5) * 0.35;
        vel[i * 3 + 1] = 0.05 + prng() * 0.2;
        vel[i * 3 + 2] = (prng() - 0.5) * 0.35;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const color = kind === 'embers' ? '#d9a06a' : kind === 'snow' ? '#f2f6f8' : '#b7ad9d';
    const size = kind === 'snow' ? 0.18 : kind === 'embers' ? 0.17 : 0.13;
    const mat = new THREE.PointsMaterial({
      color,
      size,
      map: kind === 'embers' ? this.softEmber : this.softGlow,
      transparent: true,
      opacity: kind === 'snow' ? 0.9 : 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      fog: false,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 3;
    points.name = 'ambient-particles';
    this.root.add(points);
    this.ambient = { points, pos, vel, kind, halfSize: hs };
  }

  // -------------------------------------------------------------------------
  // Per-frame animation
  // -------------------------------------------------------------------------

  update(dt: number, time: number): void {
    const flash = this.sky.update(dt, time);
    this.lightningFlash = flash;
    this.volumetrics?.update(dt, time);
    if (this.energyMat) this.energyMat.uniforms.time.value = time;
    if (this.portalMat) this.portalMat.uniforms.time.value = time;

    for (const s of this.spins) s.obj.rotation[s.axis] += s.speed * dt;
    for (const p of this.pulses) {
      const v = p.base + Math.sin(time * p.speed + p.phase) * p.amp;
      for (const m of p.mats) m.emissiveIntensity = v;
    }
    for (const s of this.swayers) {
      s.pivot.rotation[s.axis] = Math.sin(time * s.speed + s.phase) * s.amp;
    }
    for (const batch of this.podInstanceBatches) {
      const mesh = batch.mesh;
      for (let i = 0; i < batch.pivots.length; i++) {
        const pivot = batch.pivots[i];
        pivot.updateMatrix();
        this._instanceMatrix.multiplyMatrices(pivot.matrix, batch.bases[i]);
        mesh.setMatrixAt(i, this._instanceMatrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const b of this.bobbing) {
      b.obj.position.y = b.baseY + Math.sin(time * b.speed + b.phase) * b.amp;
    }
    for (const m of this.mists) {
      const x = m.base.x + Math.sin(time * m.speed + m.phase) * m.drift;
      const z = m.base.z + Math.cos(time * m.speed * 0.7 + m.phase) * m.drift * 0.6;
      const y = m.base.y + Math.sin(time * m.speed * 0.5 + m.phase) * m.bob;
      m.sprite.position.set(x, y, z);
      (m.sprite.material as THREE.SpriteMaterial).rotation = m.baseRot + Math.sin(time * 0.05 + m.phase) * 0.14;
    }
    for (const s of this.ships) {
      const a = s.phase + time * s.speed;
      const x = Math.cos(a) * s.radius;
      const z = Math.sin(a) * s.radius;
      const y = s.y + Math.sin(time * 0.25 + s.bob) * 1.8;
      s.obj.position.set(x, y, z);
      const a2 = a + Math.sign(s.speed) * 0.03;
      this._shipTarget.set(Math.cos(a2) * s.radius, y, Math.sin(a2) * s.radius);
      s.obj.lookAt(this._shipTarget);
    }
    for (const batch of this.shipInstanceBatches) {
      const mesh = batch.mesh;
      for (let i = 0; i < batch.ships.length; i++) {
        const ship = batch.ships[i];
        ship.updateMatrix();
        mesh.setMatrixAt(i, ship.matrix);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }

    // Lightning briefly lifts the cool fill and sky bounce.
    this.fill.intensity = this.cfg.fill.intensity + flash * 2.4;
    this.hemi.intensity = this.cfg.hemi.intensity + flash * 0.4;
    this.bounceLight.intensity = this.baseBounceIntensity + flash * 0.25;
    for (const pl of this.pointLights) {
      pl.light.intensity = pl.base * (1 + Math.sin(time * pl.speed + pl.phase) * 0.07);
    }
    if (this.tunnelLightPulse) {
      const tp = this.tunnelLightPulse;
      tp.light.intensity = tp.base * (1 + Math.sin(time * tp.speed + tp.phase) * 0.05);
    }

    const am = this.ambient;
    if (am) {
      const { pos, vel, kind, halfSize } = am;
      const n = pos.length / 3;
      for (let i = 0; i < n; i++) {
        const ix = i * 3;
        pos[ix] += vel[ix] * dt;
        pos[ix + 1] += vel[ix + 1] * dt;
        pos[ix + 2] += vel[ix + 2] * dt;
        if (kind === 'snow') {
          if (pos[ix + 1] < 0.1) {
            pos[ix + 1] = 26 + (i % 5) * 0.3;
            pos[ix] = (((i * 73) % 1000) / 1000) * halfSize * 2 - halfSize;
            pos[ix + 2] = (((i * 37) % 1000) / 1000) * halfSize * 2 - halfSize;
          }
          if (pos[ix] > halfSize) pos[ix] = -halfSize;
          if (pos[ix] < -halfSize) pos[ix] = halfSize;
          if (pos[ix + 2] > halfSize) pos[ix + 2] = -halfSize;
          if (pos[ix + 2] < -halfSize) pos[ix + 2] = halfSize;
        } else {
          if (pos[ix + 1] > (kind === 'embers' ? 17 : 14)) {
            pos[ix + 1] = 0.3;
          }
          if (Math.abs(pos[ix]) > halfSize) vel[ix] *= -1;
          if (Math.abs(pos[ix + 2]) > halfSize) vel[ix + 2] *= -1;
        }
      }
      (am.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  dispose(): void {
    this.unsubscribeTuning?.();
    this.unsubscribeTuning = null;
    this.volumetrics?.dispose();
    this.volumetrics = null;
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    this.root.traverse((o) => {
      const holder = o as unknown as {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
      };
      // THREE.Sprite shares one module-level geometry across all sprites in the app;
      // disposing it here would corrupt sprites owned by effects and later matches.
      if (holder.geometry && !(o as THREE.Sprite).isSprite) geos.add(holder.geometry);
      const mat = holder.material;
      if (mat) {
        const list = Array.isArray(mat) ? mat : [mat];
        for (const m of list) mats.add(m);
      }
    });
    for (const m of this.matCache.values()) mats.add(m);
    for (const m of mats) {
      const rec = m as unknown as Record<string, unknown>;
      for (const key of Object.keys(rec)) {
        const v = rec[key];
        if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture) {
          texs.add(v as THREE.Texture);
        }
      }
      m.dispose();
    }
    for (const g of geos) g.dispose();
    for (const t of texs) t.dispose();
    this.sky.dispose();
    this.energyMat?.dispose();
    this.portalMat?.dispose();
    this.softGlow.dispose();
    this.softMist.dispose();
    this.softEmber.dispose();
    this.softAo.dispose();
    // Shared helpers that may never have been attached to a mesh (for example on an empty map).
    this.aoMat.dispose();
    this.unitPlane.dispose();
    this.unitBox.dispose();
    if (this.sphereGeo) this.sphereGeo.dispose();
    if (this.octaGeo) this.octaGeo.dispose();
    if (this.chipGeo) this.chipGeo.dispose();
    this.kit.dispose();
    this.matCache.clear();
    this.root.removeFromParent();
    this.root.clear();
  }
}
