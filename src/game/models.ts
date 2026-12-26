import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Team, WeaponId } from '../../shared/types';
import { INFECTION_TEAM_COLORS, TEAM_COLORS, WEAPONS } from '../../shared/weapons';
import { TextureKit } from './textures';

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
  | 'gunBravo';

export interface PlayerLook {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  infected: boolean;
}

type V3 = [number, number, number];

/** Shared geometry + PBR material library for all characters, weapons and vehicles. */
export class ModelFactory {
  geos = new Map<GeoKey, THREE.BufferGeometry>();
  mats = new Map<string, THREE.MeshStandardMaterial>();
  basicMats = new Map<string, THREE.MeshBasicMaterial>();
  extraGeos: THREE.BufferGeometry[] = [];
  extraMats: THREE.Material[] = [];
  readonly kit: TextureKit;

  private armorBump?: THREE.Texture;
  private armorRough?: THREE.Texture;

  constructor() {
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
    let armorMap: THREE.Texture | undefined;
    try {
      const armor = this.kit.surface('armor', 'forge', { repeat: 1 });
      armorMap = armor.map;
      this.armorBump = armor.bumpMap;
      this.armorRough = armor.roughnessMap;
    } catch {
      // Generated textures are optional; plain PBR materials still render.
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

    const std = (key: MatKey, color: string, metalness: number, roughness: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) => {
      const m = new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
      this.mats.set(key, m);
      return m;
    };

    // Dark gunmetal armour plate.
    std('dark', '#2c3340', 0.6, 0.5, detail(undefined, this.armorBump, this.armorRough, 0.022));
    // Mid gunmetal with worn aluminium detail map.
    std('gun', '#a9b3c1', 0.76, 0.4, detail(armorMap, this.armorBump, this.armorRough, 0.016));
    // Machined bright edges / barrel steel.
    std('light', '#eef2f8', 0.82, 0.3, detail(armorMap, this.armorBump, this.armorRough, 0.012));
    std('steel', '#bcc5d1', 0.85, 0.32, detail(undefined, this.armorBump, this.armorRough, 0.012));
    std('rubber', '#11141b', 0.04, 0.9);
    std('undersuit', '#1a1f29', 0.2, 0.68, detail(undefined, this.armorBump, this.armorRough, 0.03));
    std('nozzle', '#333945', 0.72, 0.48, detail(armorMap, this.armorBump, this.armorRough, 0.02));
    std('glass', '#8fd8ff', 0.16, 0.05, { emissive: '#5bd7ff', emissiveIntensity: 0.6 });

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
      ...detail(undefined, this.armorBump, this.armorRough, 0.018),
    });
    std('gunBravo', '#703620', 0.7, 0.36, {
      emissive: TEAM_COLORS.bravo,
      emissiveIntensity: 0.28,
      ...detail(undefined, this.armorBump, this.armorRough, 0.018),
    });
  }

  /** Theme-neutral vehicle/armour detail surface (lazy, optional). */
  vehicleSurface(kind: 'metal' | 'grate' | 'crate' = 'metal') {
    try {
      return this.kit.surface(kind, 'forge', { repeat: 1 });
    } catch {
      return null;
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
        metalness: 0.45,
        roughness: gun ? 0.4 : 0.45,
        bumpMap: this.armorBump ?? null,
        bumpScale: 0.02,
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
    for (const g of this.geos.values()) g.dispose();
    for (const g of this.extraGeos) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    for (const m of this.basicMats.values()) m.dispose();
    for (const m of this.extraMats) m.dispose();
    this.kit.dispose();
    this.geos.clear();
    this.mats.clear();
    this.basicMats.clear();
    this.extraGeos = [];
    this.extraMats = [];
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

/** Gloved hands + armoured sleeves for the first-person view variant. */
function addGlovedHands(f: ModelFactory, group: THREE.Group, accent: THREE.Material, gripZ: number, foreZ: number | null, foreX = -0.012): void {
  const rubber = f.mat('rubber');
  const dark = f.mat('dark');
  const gun = f.mat('gun');
  const undersuit = f.mat('undersuit');

  // Right hand wrapped around the pistol grip.
  rb(f, group, rubber, [0.012, -0.115, gripZ + 0.004], [0.085, 0.1, 0.115], [-0.22, 0, 0], false);
  rb(f, group, rubber, [-0.033, -0.09, gripZ - 0.03], [0.034, 0.078, 0.085], [-0.22, 0, 0.3], false);
  rb(f, group, rubber, [0.03, -0.15, gripZ + 0.03], [0.072, 0.05, 0.095], [-0.22, 0, 0], false);
  rb(f, group, gun, [0.048, -0.12, gripZ - 0.018], [0.03, 0.08, 0.08], [-0.22, 0, 0], false);
  // Right gauntlet and sleeve running down-right out of frame.
  rb(f, group, dark, [0.058, -0.2, gripZ + 0.105], [0.11, 0.1, 0.2], [0.52, 0.22, 0.08], false);
  rb(f, group, gun, [0.07, -0.172, gripZ + 0.1], [0.078, 0.04, 0.155], [0.52, 0.22, 0.08], false);
  rb(f, group, accent, [0.1, -0.185, gripZ + 0.08], [0.014, 0.024, 0.095], [0.52, 0.22, 0.08], false);
  rb(f, group, undersuit, [0.15, -0.305, gripZ + 0.245], [0.125, 0.15, 0.27], [0.7, 0.42, 0.1], false);

  if (foreZ !== null) {
    // Left hand cradles the handguard or fore-end.
    rb(f, group, rubber, [foreX, -0.052, foreZ], [0.092, 0.075, 0.13], [0.1, 0, 0], false);
    rb(f, group, rubber, [foreX - 0.036, -0.016, foreZ], [0.042, 0.052, 0.115], [0.1, 0, 0.25], false);
    rb(f, group, rubber, [foreX + 0.026, -0.082, foreZ + 0.02], [0.052, 0.046, 0.09], [0.1, 0, -0.3], false);
    rb(f, group, gun, [foreX + 0.008, -0.05, foreZ + 0.088], [0.1, 0.07, 0.07], [0.1, 0, 0], false);
    rb(f, group, dark, [foreX - 0.088, -0.138, foreZ + 0.185], [0.115, 0.11, 0.22], [0.56, -0.42, -0.18], false);
    rb(f, group, gun, [foreX - 0.085, -0.108, foreZ + 0.178], [0.08, 0.04, 0.155], [0.56, -0.42, -0.18], false);
    rb(f, group, accent, [foreX - 0.115, -0.126, foreZ + 0.16], [0.014, 0.024, 0.095], [0.56, -0.42, -0.18], false);
    rb(f, group, undersuit, [foreX - 0.2, -0.25, foreZ + 0.34], [0.125, 0.145, 0.28], [0.7, -0.6, -0.12], false);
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
  const accent = f.accent(WEAPONS[id].color, 2.0);
  const muzzle = new THREE.Vector3(0, 0.06, -0.8);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  switch (id) {
    case 'pulse': {
      // VX-9 Pulse Rifle: layered receiver, vented handguard, optic and curved magazine.
      R(gun, [0, 0.055, -0.12], [0.072, 0.1, 0.5]);
      R(dark, [0, -0.005, -0.02], [0.066, 0.085, 0.3]);
      R(dark, [0, 0.118, -0.16], [0.042, 0.024, 0.58]);
      R(gun, [0, 0.134, -0.3], [0.03, 0.014, 0.2], undefined, false);
      R(gun, [0, 0.134, -0.55], [0.03, 0.014, 0.1], undefined, false);
      R(gun, [0, 0.045, -0.5], [0.07, 0.09, 0.34]);
      R(dark, [0, -0.004, -0.5], [0.06, 0.04, 0.3], undefined, false);
      for (const side of [-1, 1]) {
        R(dark, [side * 0.038, 0.05, -0.5], [0.008, 0.05, 0.22], undefined, false);
      }
      cylX(f, group, dark, 0, 0.055, -0.74, 0.017, 0.28);
      cylX(f, group, gun, 0, 0.055, -0.675, 0.028, 0.1);
      cylX(f, group, light, 0, 0.055, -0.86, 0.026, 0.09);
      cylX(f, group, dark, 0, 0.055, -0.9, 0.03, 0.022, false);
      R(dark, [0, 0.1, -0.64], [0.024, 0.048, 0.036]);
      R(accent, [0, 0.128, -0.64], [0.008, 0.018, 0.018], undefined, false);
      // Magazine.
      R(dark, [0, -0.065, -0.115], [0.06, 0.06, 0.12]);
      R(gun, [0, -0.155, -0.112], [0.05, 0.18, 0.092], [-0.22, 0, 0]);
      R(dark, [0, -0.24, -0.094], [0.056, 0.022, 0.1], [-0.22, 0, 0], false);
      R(accent, [0.028, -0.155, -0.11], [0.006, 0.1, 0.05], [-0.22, 0, 0], false);
      // Trigger group and grip.
      R(dark, [0, -0.075, 0.035], [0.03, 0.014, 0.095], undefined, false);
      R(light, [0, -0.058, 0.04], [0.012, 0.036, 0.014], [0.3, 0, 0], false);
      R(dark, [0, -0.108, 0.125], [0.048, 0.14, 0.066], [-0.28, 0, 0]);
      R(rubber, [0, -0.12, 0.122], [0.052, 0.035, 0.072], [-0.28, 0, 0], false);
      R(rubber, [0, -0.2, 0.146], [0.052, 0.026, 0.07], [-0.28, 0, 0], false);
      // Stock.
      cylX(f, group, dark, 0, 0.06, 0.21, 0.022, 0.17, false);
      R(gun, [0, 0.03, 0.305], [0.06, 0.115, 0.19]);
      R(dark, [0, 0.095, 0.295], [0.05, 0.036, 0.16], undefined, false);
      R(rubber, [0, 0.014, 0.405], [0.066, 0.15, 0.032], undefined, false);
      R(accent, [0.031, 0.03, 0.305], [0.006, 0.028, 0.13], undefined, false);
      R(accent, [-0.031, 0.03, 0.305], [0.006, 0.028, 0.13], undefined, false);
      // Holo optic.
      R(dark, [0, 0.138, -0.1], [0.05, 0.03, 0.11], undefined, false);
      R(gun, [0, 0.172, -0.1], [0.05, 0.06, 0.095]);
      R(dark, [0, 0.207, -0.115], [0.044, 0.018, 0.08], undefined, false);
      R(glass, [0, 0.174, -0.15], [0.036, 0.038, 0.01], undefined, false);
      R(accent, [0, 0.174, -0.156], [0.012, 0.012, 0.006], undefined, false);
      R(accent, [0, 0.176, -0.055], [0.016, 0.014, 0.01], undefined, false);
      // Controls and side accents.
      R(light, [0.043, 0.08, -0.03], [0.02, 0.022, 0.06], undefined, false);
      R(dark, [0.038, 0.075, -0.06], [0.008, 0.03, 0.09], undefined, false);
      R(accent, [0.038, 0.062, -0.2], [0.007, 0.022, 0.16], undefined, false);
      R(accent, [-0.038, 0.062, -0.2], [0.007, 0.022, 0.16], undefined, false);
      R(accent, [0.037, 0.02, -0.52], [0.006, 0.014, 0.14], undefined, false);
      R(accent, [-0.037, 0.02, -0.52], [0.006, 0.014, 0.14], undefined, false);
      muzzle.set(0, 0.055, -0.915);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.125, -0.47);
      break;
    }
    case 'sidearm': {
      R(gun, [0, 0.055, -0.1], [0.052, 0.07, 0.26]);
      R(dark, [0, 0.094, -0.1], [0.036, 0.022, 0.24]);
      R(dark, [0, 0.01, -0.07], [0.05, 0.048, 0.22]);
      cylX(f, group, light, 0, 0.058, -0.246, 0.017, 0.05);
      cylX(f, group, dark, 0, 0.03, -0.232, 0.011, 0.035, false);
      R(dark, [0, 0.02, -0.212], [0.034, 0.02, 0.05], undefined, false);
      // Grip.
      R(dark, [0, -0.072, 0.02], [0.048, 0.14, 0.072], [-0.28, 0, 0]);
      R(rubber, [-0.026, -0.078, 0.026], [0.008, 0.1, 0.055], [-0.28, 0, 0], false);
      R(rubber, [0.026, -0.078, 0.026], [0.008, 0.1, 0.055], [-0.28, 0, 0], false);
      R(gun, [0, -0.146, 0.042], [0.052, 0.022, 0.082], [-0.28, 0, 0], false);
      R(dark, [0, -0.035, -0.018], [0.028, 0.014, 0.085], undefined, false);
      R(light, [0, -0.025, -0.012], [0.01, 0.032, 0.012], [0.3, 0, 0], false);
      // Sights.
      R(dark, [0, 0.108, -0.207], [0.026, 0.018, 0.022], undefined, false);
      R(accent, [0, 0.118, -0.207], [0.007, 0.008, 0.012], undefined, false);
      R(dark, [0, 0.108, 0.012], [0.044, 0.018, 0.022], undefined, false);
      R(accent, [-0.013, 0.118, 0.011], [0.007, 0.008, 0.01], undefined, false);
      R(accent, [0.013, 0.118, 0.011], [0.007, 0.008, 0.01], undefined, false);
      // Slide cuts and accent strips.
      for (const z of [-0.14, -0.17, -0.2]) {
        R(dark, [0.027, 0.06, z], [0.005, 0.032, 0.014], undefined, false);
        R(dark, [-0.027, 0.06, z], [0.005, 0.032, 0.014], undefined, false);
      }
      R(accent, [0.0275, 0.055, -0.07], [0.005, 0.018, 0.1], undefined, false);
      R(accent, [-0.0275, 0.055, -0.07], [0.005, 0.018, 0.1], undefined, false);
      muzzle.set(0, 0.058, -0.29);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.022, 0.01, 0.0);
      break;
    }
    case 'shotgun': {
      cylX(f, group, dark, 0, 0.085, -0.48, 0.032, 0.72);
      R(gun, [0, 0.118, -0.46], [0.074, 0.022, 0.36]);
      for (let i = 0; i < 5; i++) R(dark, [0, 0.131, -0.32 - i * 0.065], [0.056, 0.012, 0.028], undefined, false);
      cylX(f, group, gun, 0, 0.032, -0.44, 0.026, 0.58);
      cylX(f, group, light, 0, 0.032, -0.745, 0.032, 0.05);
      // Pump forend.
      R(gun, [0, 0.038, -0.45], [0.086, 0.086, 0.19]);
      for (let i = 0; i < 5; i++) R(dark, [0, 0.038, -0.39 - i * 0.03], [0.092, 0.07, 0.012], undefined, false);
      R(light, [0.065, 0.058, -0.36], [0.014, 0.02, 0.16], undefined, false);
      R(light, [-0.065, 0.058, -0.36], [0.014, 0.02, 0.16], undefined, false);
      // Receiver.
      R(gun, [0, 0.045, -0.02], [0.09, 0.13, 0.34]);
      R(dark, [0, -0.025, 0.02], [0.078, 0.06, 0.24]);
      R(dark, [0.046, 0.06, 0.0], [0.008, 0.032, 0.085], undefined, false);
      R(light, [0.044, 0.062, 0.03], [0.012, 0.022, 0.04], undefined, false);
      // Side-saddle shells.
      for (let i = 0; i < 3; i++) {
        cylX(f, group, accent, -0.054, 0.055, -0.06 + i * 0.052, 0.016, 0.052, false);
        cylX(f, group, light, -0.054, 0.055, -0.06 + i * 0.052 + 0.03, 0.018, 0.012, false);
      }
      R(dark, [-0.052, 0.055, -0.006], [0.014, 0.05, 0.18], undefined, false);
      // Grip, stock.
      R(dark, [0, -0.075, 0.09], [0.052, 0.125, 0.064], [-0.3, 0, 0]);
      R(dark, [0, -0.038, 0.02], [0.03, 0.014, 0.085], undefined, false);
      R(light, [0, -0.03, 0.022], [0.01, 0.032, 0.012], [0.3, 0, 0], false);
      R(gun, [0, 0.025, 0.265], [0.074, 0.125, 0.3], [0.1, 0, 0]);
      R(dark, [0, 0.088, 0.25], [0.058, 0.05, 0.22], [0.1, 0, 0], false);
      R(rubber, [0, -0.004, 0.418], [0.08, 0.15, 0.035], [0.1, 0, 0]);
      R(accent, [0.04, 0.035, 0.265], [0.006, 0.03, 0.15], [0.1, 0, 0], false);
      R(accent, [-0.04, 0.035, 0.265], [0.006, 0.03, 0.15], [0.1, 0, 0], false);
      f.part(group, 'sphere', accent, [0, 0.132, -0.8], [0.012, 0.012, 0.012], undefined, false);
      muzzle.set(0, 0.085, -0.86);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.09, -0.44);
      break;
    }
    case 'sniper': {
      cylX(f, group, dark, 0, 0.06, -0.72, 0.02, 0.86);
      cylX(f, group, gun, 0, 0.06, -0.5, 0.03, 0.3);
      R(light, [0, 0.06, -1.13], [0.052, 0.062, 0.12]);
      for (let i = 0; i < 3; i++) R(dark, [0, 0.092, -1.095 - i * 0.03], [0.03, 0.01, 0.016], undefined, false);
      cylX(f, group, dark, 0, 0.06, -1.195, 0.024, 0.03);
      R(gun, [0, 0.035, -0.05], [0.076, 0.106, 0.46]);
      R(dark, [0, -0.015, 0.03], [0.07, 0.072, 0.3]);
      // Bolt handle.
      cylXAxis(f, group, light, 0.062, 0.07, 0.08, 0.012, 0.06, false);
      f.part(group, 'sphere', dark, [0.096, 0.07, 0.08], [0.02, 0.02, 0.02], undefined, false);
      R(dark, [0.04, 0.062, -0.04], [0.008, 0.028, 0.1], undefined, false);
      // Magazine, trigger, grip.
      R(dark, [0, -0.088, -0.05], [0.056, 0.1, 0.1]);
      R(accent, [0.03, -0.088, -0.05], [0.006, 0.06, 0.06], undefined, false);
      R(dark, [0, -0.088, 0.155], [0.05, 0.135, 0.066], [-0.3, 0, 0]);
      R(rubber, [0, -0.097, 0.152], [0.054, 0.032, 0.072], [-0.3, 0, 0], false);
      R(dark, [0, -0.05, 0.075], [0.03, 0.014, 0.09], undefined, false);
      R(light, [0, -0.04, 0.078], [0.01, 0.034, 0.012], [0.3, 0, 0], false);
      // Stock.
      R(gun, [0, 0.035, 0.33], [0.076, 0.16, 0.44], [0.06, 0, 0]);
      R(dark, [0, 0.125, 0.31], [0.06, 0.05, 0.24], [0.06, 0, 0], false);
      R(dark, [0, 0.0, 0.145], [0.066, 0.07, 0.08], [0.06, 0, 0], false);
      R(rubber, [0, -0.005, 0.555], [0.082, 0.19, 0.036], [0.06, 0, 0]);
      R(light, [0, 0.095, 0.42], [0.03, 0.03, 0.03], undefined, false);
      R(accent, [0.04, 0.04, 0.32], [0.006, 0.03, 0.2], [0.06, 0, 0], false);
      R(accent, [-0.04, 0.04, 0.32], [0.006, 0.03, 0.2], [0.06, 0, 0], false);
      // Folded bipod.
      cylX(f, group, dark, -0.036, -0.02, -0.44, 0.014, 0.27, false);
      cylX(f, group, dark, 0.036, -0.02, -0.44, 0.014, 0.27, false);
      R(light, [-0.036, -0.022, -0.57], [0.03, 0.03, 0.03], undefined, false);
      R(light, [0.036, -0.022, -0.57], [0.03, 0.03, 0.03], undefined, false);
      // Scope.
      cylX(f, group, dark, 0, 0.188, -0.12, 0.046, 0.42);
      cylX(f, group, gun, 0, 0.188, -0.36, 0.06, 0.1);
      cylX(f, group, glass, 0, 0.188, -0.414, 0.052, 0.014, false);
      cylX(f, group, gun, 0, 0.188, 0.11, 0.052, 0.075);
      cylX(f, group, dark, 0, 0.188, 0.15, 0.044, 0.016, false);
      cylY(f, group, light, 0, 0.242, -0.12, 0.026, 0.05, false);
      cylXAxis(f, group, light, 0.052, 0.188, -0.12, 0.028, 0.05, false);
      R(gun, [0, 0.132, -0.26], [0.062, 0.075, 0.046]);
      R(gun, [0, 0.132, 0.02], [0.062, 0.075, 0.046]);
      cylX(f, group, accent, 0, 0.188, -0.3, 0.048, 0.012, false);
      R(dark, [0, 0.1, -0.08], [0.048, 0.032, 0.44]);
      R(accent, [0.039, 0.04, -0.06], [0.006, 0.022, 0.2], undefined, false);
      R(accent, [-0.039, 0.04, -0.06], [0.006, 0.022, 0.2], undefined, false);
      muzzle.set(0, 0.06, -1.21);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.155, -0.42);
      break;
    }
    case 'rocket': {
      cylX(f, group, gun, 0, 0.085, -0.2, 0.08, 0.92);
      cylX(f, group, dark, 0, 0.085, 0.27, 0.096, 0.09);
      cylX(f, group, light, 0, 0.085, -0.65, 0.094, 0.075);
      cylX(f, group, dark, 0, 0.085, -0.08, 0.088, 0.06);
      cylX(f, group, nozzle, 0, 0.085, 0.22, 0.086, 0.04, false);
      f.part(group, 'cone', accent, [0, 0.085, -0.735], [0.06, 0.16, 0.06], [-Math.PI / 2, 0, 0], false);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        R(steel, [Math.cos(a) * 0.088, 0.085 + Math.sin(a) * 0.088, -0.36], [0.03, 0.018, 0.3], [0, 0, a], false);
      }
      // Sight rail and optic.
      R(dark, [0, 0.185, -0.2], [0.05, 0.05, 0.34]);
      R(gun, [0, 0.22, -0.1], [0.058, 0.075, 0.11]);
      R(glass, [0, 0.224, -0.158], [0.038, 0.04, 0.012], undefined, false);
      R(accent, [0, 0.224, -0.166], [0.011, 0.011, 0.006], undefined, false);
      R(gun, [0, 0.212, -0.34], [0.04, 0.046, 0.03], undefined, false);
      R(accent, [0, 0.238, -0.34], [0.014, 0.014, 0.008], undefined, false);
      // Grips and shoulder rest.
      R(dark, [0, -0.02, -0.38], [0.052, 0.14, 0.075], [0.2, 0, 0]);
      R(rubber, [0, -0.028, -0.38], [0.056, 0.05, 0.08], [0.2, 0, 0], false);
      R(dark, [0, -0.045, -0.03], [0.052, 0.14, 0.07], [-0.25, 0, 0]);
      R(dark, [0, -0.06, -0.03], [0.03, 0.014, 0.09], undefined, false);
      R(light, [0, -0.05, -0.026], [0.01, 0.034, 0.012], [0.3, 0, 0], false);
      R(rubber, [0, 0.0, 0.355], [0.1, 0.14, 0.06], [0.12, 0, 0]);
      // Side accents.
      R(accent, [0.082, 0.085, -0.14], [0.007, 0.03, 0.2], undefined, false);
      R(accent, [-0.082, 0.085, -0.14], [0.007, 0.03, 0.2], undefined, false);
      cylX(f, group, accent, -0.082, 0.085, -0.36, 0.012, 0.07, false);
      cylX(f, group, accent, 0.082, 0.085, -0.36, 0.012, 0.07, false);
      muzzle.set(0, 0.085, -0.84);
      if (variant === 'view') addGlovedHands(f, group, accent, -0.03, -0.38);
      break;
    }
    case 'voidblade': {
      const bladeMat = f.accent(WEAPONS.voidblade.color, 2.6);
      cylX(f, group, rubber, 0, 0, 0.05, 0.028, 0.24);
      for (let i = 0; i < 5; i++) cylX(f, group, dark, 0, 0, -0.02 + i * 0.036, 0.034, 0.012, false);
      f.part(group, 'sphere', light, [0, 0, 0.185], [0.034, 0.034, 0.034]);
      R(gun, [0, 0, -0.1], [0.17, 0.052, 0.075]);
      R(dark, [0, 0, -0.14], [0.085, 0.064, 0.06]);
      R(accent, [0.062, 0, -0.125], [0.026, 0.04, 0.042], undefined, false);
      R(accent, [-0.062, 0, -0.125], [0.026, 0.04, 0.042], undefined, false);
      R(accent, [0, 0, -0.175], [0.05, 0.03, 0.025], undefined, false);
      f.part(group, 'blade', bladeMat, [0, 0, 0], [1, 1, 1], undefined, false);
      // Mirror the blade with a 180-degree roll: a negative scale would bake inverted winding into the merge.
      f.part(group, 'blade', bladeMat, [0, 0, 0], [1, 1, 1], [0, 0, Math.PI], false);
      R(accent, [0, 0, -0.56], [0.014, 0.014, 0.82], undefined, false);
      R(dark, [0, 0.042, -0.24], [0.03, 0.02, 0.2], undefined, false);
      R(light, [0, 0.058, -0.315], [0.018, 0.016, 0.04], undefined, false);
      muzzle.set(0, 0.02, -0.95);
      if (variant === 'view') addGlovedHands(f, group, accent, 0.055, null);
      break;
    }
    case 'turret': {
      cylX(f, group, dark, -0.14, 0, -0.35, 0.055, 0.9);
      cylX(f, group, dark, 0.14, 0, -0.35, 0.055, 0.9);
      cylX(f, group, gun, -0.14, 0, -0.12, 0.08, 0.34);
      cylX(f, group, gun, 0.14, 0, -0.12, 0.08, 0.34);
      cylX(f, group, light, -0.14, 0, -0.79, 0.07, 0.1);
      cylX(f, group, light, 0.14, 0, -0.79, 0.07, 0.1);
      R(gun, [0, 0, -0.12], [0.36, 0.18, 0.3]);
      R(dark, [0, -0.02, 0.02], [0.3, 0.14, 0.12]);
      R(accent, [0, 0.1, -0.28], [0.1, 0.022, 0.24], undefined, false);
      R(dark, [0, -0.15, 0.08], [0.08, 0.22, 0.08], [-0.2, 0, 0]);
      for (let i = 0; i < 3; i++) R(dark, [0.19, 0.06, -0.12 - i * 0.06], [0.03, 0.06, 0.03], undefined, false);
      R(accent, [0.19, 0.06, -0.2], [0.02, 0.08, 0.2], undefined, false);
      muzzle.set(0, 0, -0.86);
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
  labelEl: HTMLDivElement;
  nameEl: HTMLDivElement;
  shieldBarEl: HTMLDivElement;
  healthBarEl: HTMLDivElement;
  private weaponId: WeaponId | null = null;
  private walkPhase = 0;
  private deathLerp = 0;
  private wasAlive = true;
  private flash = 0;
  private shieldMat: THREE.MeshBasicMaterial;
  private readonly armBaseL: V3 = [0.68, 0.2, 0.62];
  private readonly armBaseR: V3 = [0.62, -0.14, -0.36];
  private readonly mountBase = new THREE.Vector3(0.11, 1.15, -0.47);

  constructor(private f: ModelFactory, look: PlayerLook, labelLayer: HTMLElement) {
    this.team = look.team;
    this.infected = look.infected;
    this.accentMat = f.accent(look.color, 2.2);
    this.teamMat = f.teamMat(look.team, look.infected, false);
    this.teamGunMat = f.teamMat(look.team, look.infected, true);
    this.root.name = `player-${look.id}`;
    this.root.add(this.body);

    const dark = f.mat('dark');
    const gun = f.mat('gun');
    const light = f.mat('light');
    const steel = f.mat('steel');
    const rubber = f.mat('rubber');
    const undersuit = f.mat('undersuit');
    const nozzle = f.mat('nozzle');
    const accent = this.accentMat;
    const team = this.teamMat;
    const teamGun = this.teamGunMat;

    // ------------------------------------------------------------------
    // Legs (pivot at the hips, y = 0.98)
    // ------------------------------------------------------------------
    this.legL.position.set(-0.148, 0.98, 0);
    this.legR.position.set(0.148, 0.98, 0);
    for (const [leg, side] of [[this.legL, -1], [this.legR, 1]] as [THREE.Group, number][]) {
      f.part(leg, 'sphere', undersuit, [0, -0.01, 0], [0.092, 0.09, 0.1], undefined, false);
      cp(f, leg, undersuit, [0, -0.24, 0.006], 0.17, 0.5);
      rb(f, leg, dark, [0, -0.24, -0.05], [0.19, 0.37, 0.135], [-0.03, 0, 0]);
      rb(f, leg, gun, [0, -0.115, -0.075], [0.17, 0.1, 0.095], [0.12, 0, 0]);
      // Team stripe down the outer thigh.
      rb(f, leg, team, [side * 0.099, -0.25, -0.015], [0.02, 0.25, 0.135], undefined, false);
      // Utility pouch.
      rb(f, leg, gun, [side * 0.095, -0.3, 0.045], [0.06, 0.14, 0.115]);
      rb(f, leg, dark, [side * 0.099, -0.3, 0.045], [0.018, 0.07, 0.07], undefined, false);
      // Knee.
      rb(f, leg, gun, [0, -0.46, -0.07], [0.11, 0.115, 0.1], [-0.12, 0, 0]);
      rb(f, leg, light, [0, -0.45, -0.117], [0.07, 0.07, 0.035], [-0.12, 0, 0], false);
      // Shin.
      cp(f, leg, undersuit, [0, -0.66, 0.005], 0.145, 0.4);
      rb(f, leg, dark, [0, -0.66, -0.055], [0.155, 0.33, 0.105], [0.03, 0, 0]);
      rb(f, leg, gun, [0, -0.64, -0.105], [0.062, 0.25, 0.045], [0.03, 0, 0]);
      rb(f, leg, gun, [0, -0.69, 0.075], [0.135, 0.23, 0.075], [0.05, 0, 0]);
      rb(f, leg, teamGun, [side * 0.079, -0.64, -0.04], [0.014, 0.18, 0.05], undefined, false);
      rb(f, leg, accent, [side * 0.068, -0.845, -0.035], [0.024, 0.03, 0.024], undefined, false);
      // Ankle and heavy boot.
      rb(f, leg, undersuit, [0, -0.82, 0.0], [0.14, 0.12, 0.15], undefined, false);
      rb(f, leg, dark, [0, -0.895, -0.045], [0.175, 0.11, 0.3]);
      rb(f, leg, gun, [0, -0.905, -0.165], [0.17, 0.085, 0.105]);
      rb(f, leg, gun, [0, -0.89, 0.095], [0.16, 0.115, 0.075]);
      rb(f, leg, gun, [0, -0.922, -0.05], [0.12, 0.045, 0.22], undefined, false);
      rb(f, leg, rubber, [0, -0.958, -0.05], [0.187, 0.04, 0.335], undefined, false);
      this.body.add(leg);
    }

    // ------------------------------------------------------------------
    // Torso: pelvis, belt, abdomen, sculpted chest cuirass, back pack
    // ------------------------------------------------------------------
    rb(f, this.body, dark, [0, 1.0, 0], [0.4, 0.2, 0.27]);
    rb(f, this.body, gun, [0, 1.0, -0.115], [0.17, 0.16, 0.07], [0.06, 0, 0]);
    rb(f, this.body, accent, [0, 1.035, -0.152], [0.05, 0.022, 0.014], undefined, false);

    rb(f, this.body, gun, [0, 1.082, 0], [0.445, 0.07, 0.3]);
    rb(f, this.body, team, [0, 1.082, -0.152], [0.11, 0.04, 0.018], undefined, false);
    rb(f, this.body, dark, [-0.16, 1.07, -0.125], [0.095, 0.115, 0.075], [0.05, 0.2, 0]);
    rb(f, this.body, dark, [0.16, 1.07, -0.125], [0.095, 0.115, 0.075], [0.05, -0.2, 0]);
    rb(f, this.body, gun, [-0.16, 1.118, -0.146], [0.07, 0.026, 0.05], [0.05, 0.2, 0], false);
    rb(f, this.body, gun, [0.16, 1.118, -0.146], [0.07, 0.026, 0.05], [0.05, -0.2, 0], false);
    rb(f, this.body, dark, [0.228, 1.05, 0.01], [0.065, 0.13, 0.12]);
    rb(f, this.body, dark, [-0.228, 1.05, 0.01], [0.065, 0.13, 0.12]);

    cp(f, this.body, undersuit, [0, 1.19, 0.006], 0.33, 0.24, undefined, false);
    rb(f, this.body, gun, [0, 1.155, -0.105], [0.23, 0.05, 0.046], undefined, false);
    rb(f, this.body, gun, [0, 1.215, -0.11], [0.25, 0.05, 0.046], undefined, false);
    rb(f, this.body, dark, [-0.192, 1.19, -0.01], [0.075, 0.2, 0.22]);
    rb(f, this.body, dark, [0.192, 1.19, -0.01], [0.075, 0.2, 0.22]);

    // Chest.
    rb(f, this.body, dark, [0, 1.38, 0], [0.46, 0.37, 0.31]);
    rb(f, this.body, gun, [0, 1.392, -0.13], [0.36, 0.29, 0.105], [0.04, 0, 0]);
    rb(f, this.body, gun, [-0.118, 1.465, -0.165], [0.185, 0.125, 0.06], [0.12, 0.06, 0]);
    rb(f, this.body, gun, [0.118, 1.465, -0.165], [0.185, 0.125, 0.06], [0.12, -0.06, 0]);
    rb(f, this.body, steel, [-0.118, 1.53, -0.136], [0.17, 0.02, 0.045], [0.2, 0.06, 0], false);
    rb(f, this.body, steel, [0.118, 1.53, -0.136], [0.17, 0.02, 0.045], [0.2, -0.06, 0], false);
    rb(f, this.body, accent, [0, 1.425, -0.196], [0.058, 0.032, 0.02], [0.04, 0, 0], false);
    rb(f, this.body, team, [-0.165, 1.345, -0.172], [0.028, 0.16, 0.02], [0.04, 0, -0.1], false);
    rb(f, this.body, team, [0.165, 1.345, -0.172], [0.028, 0.16, 0.02], [0.04, 0, 0.1], false);
    rb(f, this.body, dark, [-0.23, 1.33, 0], [0.055, 0.25, 0.24]);
    rb(f, this.body, dark, [0.23, 1.33, 0], [0.055, 0.25, 0.24]);
    rb(f, this.body, teamGun, [-0.262, 1.36, -0.03], [0.018, 0.12, 0.1], undefined, false);
    rb(f, this.body, teamGun, [0.262, 1.36, -0.03], [0.018, 0.12, 0.1], undefined, false);

    // Back and collar.
    rb(f, this.body, gun, [0, 1.42, 0.148], [0.4, 0.3, 0.1], [-0.05, 0, 0]);
    rb(f, this.body, dark, [0, 1.555, 0.0], [0.33, 0.085, 0.29]);
    cp(f, this.body, undersuit, [0, 1.6, 0], 0.17, 0.16, undefined, false);

    // Compact thruster pack.
    rb(f, this.body, gun, [0, 1.4, 0.265], [0.3, 0.34, 0.15]);
    rb(f, this.body, dark, [0, 1.41, 0.328], [0.22, 0.23, 0.07]);
    rb(f, this.body, teamGun, [0, 1.48, 0.362], [0.14, 0.03, 0.022], undefined, false);
    for (const side of [-1, 1]) {
      cylY(f, this.body, gun, side * 0.092, 1.575, 0.3, 0.045, 0.22);
      cylY(f, this.body, nozzle, side * 0.092, 1.695, 0.3, 0.055, 0.06);
      rb(f, this.body, accent, [side * 0.092, 1.727, 0.3], [0.056, 0.014, 0.056], undefined, false);
      cylY(f, this.body, dark, side * 0.16, 1.34, 0.275, 0.038, 0.2);
    }
    rb(f, this.body, accent, [0.1, 1.305, 0.366], [0.02, 0.05, 0.014], undefined, false);

    // ------------------------------------------------------------------
    // Head / helmet (built at a 0.6 scale for human proportions)
    // ------------------------------------------------------------------
    this.head.position.set(0, 1.72, 0);
    const hg = new THREE.Group();
    hg.scale.setScalar(0.6);
    this.head.add(hg);
    f.part(hg, 'sphere', dark, [0, 0.035, 0.005], [0.23, 0.24, 0.255]);
    // Angular brow and top crest.
    rb(f, hg, gun, [0, 0.108, -0.165], [0.25, 0.075, 0.17], [0.32, 0, 0]);
    rb(f, hg, gun, [0, 0.25, 0.012], [0.088, 0.055, 0.28]);
    rb(f, hg, teamGun, [0, 0.282, 0.0], [0.05, 0.018, 0.24], undefined, false);
    // Glowing visor strip with angled wings.
    rb(f, hg, accent, [0, 0.042, -0.222], [0.165, 0.052, 0.06], [0.1, 0, 0], false);
    rb(f, hg, accent, [-0.095, 0.038, -0.186], [0.058, 0.044, 0.075], [0.1, 0.66, 0], false);
    rb(f, hg, accent, [0.095, 0.038, -0.186], [0.058, 0.044, 0.075], [0.1, -0.66, 0], false);
    // Cheek guards, jaw and breathers.
    rb(f, hg, gun, [-0.1, -0.05, -0.14], [0.082, 0.115, 0.19], [0, 0.32, 0]);
    rb(f, hg, gun, [0.1, -0.05, -0.14], [0.082, 0.115, 0.19], [0, -0.32, 0]);
    rb(f, hg, gun, [0, -0.095, -0.176], [0.135, 0.075, 0.15]);
    cylX(f, hg, nozzle, -0.042, -0.112, -0.238, 0.016, 0.06, false);
    cylX(f, hg, nozzle, 0.042, -0.112, -0.238, 0.016, 0.06, false);
    rb(f, hg, steel, [0, -0.06, -0.25], [0.07, 0.014, 0.02], undefined, false);
    // Ear modules + comm light.
    rb(f, hg, gun, [-0.2, 0.01, 0.015], [0.075, 0.115, 0.125]);
    rb(f, hg, gun, [0.2, 0.01, 0.015], [0.075, 0.115, 0.125]);
    rb(f, hg, accent, [-0.24, 0.02, 0.0], [0.014, 0.036, 0.05], undefined, false);
    rb(f, hg, steel, [-0.2, 0.02, 0.08], [0.05, 0.05, 0.02], undefined, false);
    // Back plate and antenna.
    rb(f, hg, gun, [0, 0.02, 0.225], [0.195, 0.175, 0.12]);
    rb(f, hg, team, [0, 0.16, 0.19], [0.07, 0.035, 0.04], undefined, false);
    cylY(f, hg, nozzle, 0.212, 0.2, 0.07, 0.009, 0.26, false);
    f.part(hg, 'sphere', accent, [0.212, 0.335, 0.07], [0.018, 0.018, 0.018], undefined, false);
    mergeGroup(hg);
    this.body.add(this.head);

    // ------------------------------------------------------------------
    // Shoulders and arms
    // ------------------------------------------------------------------
    for (const [arm, side] of [[this.armL, -1], [this.armR, 1]] as [THREE.Group, number][]) {
      arm.position.set(side * 0.355, 1.5, 0);
      // Pauldron: compact pad with an angular top plate.
      f.part(arm, 'sphere', dark, [side * 0.035, 0.012, 0], [0.112, 0.1, 0.128]);
      rb(f, arm, gun, [side * 0.045, 0.082, 0], [0.2, 0.065, 0.25], [0, 0, -side * 0.2]);
      rb(f, arm, steel, [side * 0.05, 0.118, -0.015], [0.12, 0.018, 0.2], [0, 0, -side * 0.2], false);
      rb(f, arm, team, [side * 0.142, 0.018, -0.012], [0.026, 0.082, 0.17], [0, 0, -side * 0.14], false);
      // Upper arm.
      cp(f, arm, undersuit, [0, -0.17, 0], 0.135, 0.32);
      rb(f, arm, dark, [side * 0.018, -0.175, 0], [0.145, 0.21, 0.16]);
      rb(f, arm, team, [side * 0.092, -0.17, 0], [0.02, 0.16, 0.1], undefined, false);
      // Elbow.
      f.part(arm, 'sphere', gun, [0, -0.325, 0.012], [0.055, 0.052, 0.06]);
      rb(f, arm, dark, [0, -0.33, 0.055], [0.105, 0.11, 0.065]);
      // Forearm and gauntlet.
      cp(f, arm, undersuit, [0, -0.49, 0], 0.13, 0.33);
      rb(f, arm, dark, [0, -0.49, -0.01], [0.15, 0.25, 0.17]);
      rb(f, arm, gun, [side * 0.062, -0.48, -0.012], [0.04, 0.2, 0.12]);
      rb(f, arm, gun, [side * 0.078, -0.515, -0.02], [0.026, 0.09, 0.07], undefined, false);
      rb(f, arm, accent, [side * 0.093, -0.5, -0.03], [0.01, 0.04, 0.035], undefined, false);
      // Gloved hand.
      f.part(arm, 'sphere', rubber, [0, -0.648, -0.012], [0.058, 0.064, 0.074]);
      rb(f, arm, gun, [0, -0.63, -0.055], [0.08, 0.055, 0.055], undefined, false);
      rb(f, arm, rubber, [side * -0.03, -0.66, -0.04], [0.038, 0.052, 0.055], undefined, false);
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

    // Tag accent/team meshes so live look changes (infection, profile edits) recolour them.
    this.bindSlots();

    // DOM nameplate.
    this.labelEl = document.createElement('div');
    this.labelEl.className = 'bu-nameplate';
    this.nameEl = document.createElement('div');
    this.nameEl.className = 'bu-np-name';
    this.nameEl.textContent = `${look.emblem ? look.emblem + ' ' : ''}${look.name}`;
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

  setLook(look: PlayerLook): void {
    let changed = false;
    if (look.team !== this.team || look.infected !== this.infected) {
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
    this.nameEl.textContent = `${look.emblem ? look.emblem + ' ' : ''}${look.name}`;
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
  }

  update(dt: number, pose: PoseInput, health: number, maxShield: number, shield: number): void {
    if (!pose.alive) {
      this.deathLerp = Math.min(1, this.deathLerp + dt * 4);
      this.wasAlive = false;
      this.root.rotation.x = (-Math.PI / 2) * this.easeOut(this.deathLerp);
      this.body.position.y = 0.24 * this.deathLerp;
      this.shieldBubble.visible = false;
      this.weaponMount.visible = false;
      return;
    }
    if (!this.wasAlive) {
      this.wasAlive = true;
      this.deathLerp = 0;
      this.root.rotation.x = 0;
      this.body.position.y = 0;
      this.weaponMount.visible = true;
    }
    this.deathLerp = 0;
    this.root.rotation.x = 0;
    this.weaponMount.visible = !pose.vehicleId;

    // Walk cycle.
    const moving = Math.min(1, pose.movingSpeed / 5.5);
    this.walkPhase += dt * (5.2 + pose.movingSpeed * 1.15) * (moving > 0.05 ? 1 : 0);
    const sw = Math.sin(this.walkPhase) * 0.6 * moving;
    this.legL.rotation.x = sw;
    this.legR.rotation.x = -sw;
    this.body.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.042 * moving;
    this.armL.rotation.set(this.armBaseL[0] + Math.sin(this.walkPhase + Math.PI) * 0.05 * moving, this.armBaseL[1], this.armBaseL[2]);
    this.armR.rotation.set(this.armBaseR[0] + Math.sin(this.walkPhase) * 0.032 * moving, this.armBaseR[1], this.armBaseR[2]);
    this.head.rotation.x = Math.sin(pose.time * 0.9) * 0.016;
    this.head.rotation.y = Math.sin(this.walkPhase * 0.5) * 0.03 * moving;

    // Reload dip and recoil.
    const recoil = pose.firing;
    this.weaponMount.position.set(
      this.mountBase.x,
      this.mountBase.y - (pose.reloading ? 0.075 + 0.035 * Math.abs(Math.sin(pose.time * 5)) : 0),
      this.mountBase.z + recoil * 0.07,
    );
    this.weaponMount.rotation.set(
      recoil * 0.16 - (pose.reloading ? -0.35 : 0),
      0,
      pose.reloading ? 0.38 : 0,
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

    // Nameplate bars.
    const sp = maxShield > 0 ? Math.max(0, Math.min(1, shield / maxShield)) : 0;
    const hp = Math.max(0, Math.min(1, health / 70));
    this.shieldBarEl.style.width = `${sp * 100}%`;
    this.healthBarEl.style.width = `${hp * 100}%`;
    this.shieldBarEl.style.background = TEAM_COLORS[this.team];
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
      el.style.display = 'none';
      return;
    }
    this.labelEl.dataset.team = this.team;
    this.labelEl.classList.toggle('enemy', enemy);
    this.labelEl.classList.toggle('ally', !enemy);
    void localTeam;
    _v.set(x, y + 2.12, z);
    const dx = x - camera.position.x;
    const dy = y + 1.3 - camera.position.y;
    const dz = z - camera.position.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 62) {
      el.style.display = 'none';
      return;
    }
    camera.getWorldDirection(_camDir);
    _to.copy(_v).sub(camera.position);
    if (_to.dot(_camDir) <= 0) {
      el.style.display = 'none';
      return;
    }
    _v.project(camera);
    if (_v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.08 || Math.abs(_v.y) > 1.12) {
      el.style.display = 'none';
      return;
    }
    const sx = (_v.x * 0.5 + 0.5) * width;
    const sy = (-_v.y * 0.5 + 0.5) * height;
    const scale = Math.max(0.72, Math.min(1.05, 1.12 - dist / 140));
    el.style.display = 'flex';
    el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%) scale(${scale.toFixed(3)})`;
    el.style.opacity = dist > 50 ? `${Math.max(0.35, 1 - (dist - 50) / 16)}` : '1';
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

export interface RaiderModel {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  boostGlow: THREE.Mesh;
  headlights: THREE.Mesh[];
  wreck: boolean;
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
  const accent = f.accent('#62e8ff', 1.7);
  const glowCyan = f.glow('#c8f7ff', 1, false);
  const glowRed = f.glow('#ff4a36', 1, false);
  const R = (mat: THREE.Material, pos: V3, size: V3, rot?: V3, shadows = true) => rb(f, group, mat, pos, size, rot, shadows);

  // Hull and skid plates.
  R(gun, [0, 0.88, 0.05], [1.5, 0.46, 3.0]);
  R(dark, [0, 0.62, 0.05], [1.28, 0.28, 2.66]);
  R(gun, [0, 1.07, -0.95], [1.3, 0.22, 1.02], [0.06, 0, 0]);
  R(dark, [0, 1.0, -1.5], [1.5, 0.2, 0.2]);
  R(steel, [0, 0.82, -1.6], [1.68, 0.16, 0.16]);
  R(dark, [0, 0.86, -1.36], [1.28, 0.12, 0.5], [0.2, 0, 0]);
  // Hood plating and vents.
  R(dark, [0, 1.135, -0.95], [0.86, 0.06, 0.72], [0.06, 0, 0], false);
  for (let i = 0; i < 4; i++) R(gun, [0, 1.115, -1.26 + i * 0.075], [0.56, 0.035, 0.03], [0.06, 0, 0], false);
  R(accent, [0, 1.155, -0.68], [0.5, 0.018, 0.05], [0.06, 0, 0], false);

  // Engine bay / rear bed.
  R(gun, [0, 1.22, 0.72], [1.12, 0.56, 0.92]);
  R(dark, [0, 1.505, 0.72], [0.92, 0.075, 0.78]);
  R(gun, [0, 1.47, 0.3], [1.1, 0.09, 0.14]);
  for (let i = 0; i < 3; i++) R(dark, [0.3, 1.44, 0.5 + i * 0.16], [0.36, 0.055, 0.06], undefined, false);
  R(accent, [-0.5, 1.5, 0.72], [0.02, 0.035, 0.62], undefined, false);
  R(accent, [0.5, 1.5, 0.72], [0.02, 0.035, 0.62], undefined, false);
  R(dark, [0, 1.1, 1.54], [1.42, 0.32, 0.14]);
  R(steel, [0, 1.3, 1.56], [1.5, 0.09, 0.12]);
  R(dark, [-0.42, 1.24, 1.12], [0.42, 0.3, 0.46]);
  R(gun, [0.42, 1.24, 1.12], [0.42, 0.3, 0.46]);

  // Cabin cage.
  R(dark, [-0.5, 1.42, -0.22], [0.07, 0.62, 0.07], [-0.38, 0, 0]);
  R(dark, [0.5, 1.42, -0.22], [0.07, 0.62, 0.07], [-0.38, 0, 0]);
  R(gun, [0, 1.7, -0.1], [1.12, 0.075, 0.11]);
  R(dark, [-0.5, 1.46, 0.98], [0.07, 0.62, 0.07], [0.28, 0, 0]);
  R(dark, [0.5, 1.46, 0.98], [0.07, 0.62, 0.07], [0.28, 0, 0]);
  R(gun, [0, 1.77, 0.88], [1.12, 0.075, 0.085]);
  R(dark, [0, 1.75, 0.4], [0.07, 0.07, 0.9]);
  R(dark, [-0.5, 1.5, 0.36], [0.055, 0.05, 0.86]);
  R(dark, [0.5, 1.5, 0.36], [0.055, 0.05, 0.86]);
  // Windshield frame and glass.
  R(dark, [0, 1.68, -0.1], [1.04, 0.06, 0.09]);
  R(f.mat('glass'), [0, 1.42, -0.27], [0.9, 0.46, 0.04], [-0.38, 0, 0], false);
  R(dark, [0, 1.18, -0.26], [0.96, 0.08, 0.12], [-0.38, 0, 0]);
  // Roof light bar + antenna.
  R(dark, [0, 1.79, -0.08], [0.5, 0.06, 0.12]);
  for (const x of [-0.17, 0, 0.17]) R(glowCyan, [x, 1.79, -0.146], [0.11, 0.045, 0.03], undefined, false);
  cylY(f, group, nozzle, 0.44, 2.02, 1.06, 0.012, 0.6, false);
  f.part(group, 'sphere', accent, [0.44, 2.33, 1.06], [0.026, 0.026, 0.026], undefined, false);

  // Side armour, rails and fenders.
  for (const side of [-1, 1]) {
    R(dark, [side * 0.8, 0.78, 0.15], [0.14, 0.28, 2.2]);
    R(gun, [side * 0.82, 1.02, 0.12], [0.1, 0.09, 2.2]);
    R(accent, [side * 0.872, 0.93, -0.1], [0.02, 0.045, 1.0], undefined, false);
    R(accent, [side * 0.872, 0.93, 1.12], [0.02, 0.035, 0.36], undefined, false);
    R(light, [side * 0.82, 0.82, 1.3], [0.16, 0.2, 0.42]);
    R(steel, [side * 0.78, 0.88, -0.72], [0.13, 0.09, 0.52]);
    // Fenders.
    R(dark, [side * 1.0, 1.03, -1.06], [0.38, 0.12, 1.06]);
    R(dark, [side * 1.0, 1.03, 1.08], [0.38, 0.12, 1.06]);
    R(gun, [side * 1.0, 1.1, -1.06], [0.3, 0.045, 0.66], undefined, false);
    R(gun, [side * 1.0, 1.1, 1.08], [0.3, 0.045, 0.66], undefined, false);
    // Step bars.
    R(steel, [side * 0.92, 0.46, 0.08], [0.12, 0.05, 1.05]);
  }

  // Front bull bar.
  cylY(f, group, steel, -0.56, 0.95, -1.64, 0.05, 0.74);
  cylY(f, group, steel, 0.56, 0.95, -1.64, 0.05, 0.74);
  cylXAxis(f, group, steel, 0, 1.3, -1.66, 0.045, 1.3);
  cylXAxis(f, group, dark, 0, 0.78, -1.66, 0.04, 1.22);
  for (const x of [-0.3, 0.3]) cylY(f, group, dark, x, 1.04, -1.66, 0.032, 0.5);
  // Winch.
  cylXAxis(f, group, nozzle, 0, 0.95, -1.5, 0.075, 0.42);
  R(steel, [0, 0.95, -1.42], [0.38, 0.14, 0.1], undefined, false);

  // Twin cannon turret.
  cylY(f, group, gun, 0, 1.42, -0.42, 0.3, 0.22);
  cylY(f, group, nozzle, 0, 1.55, -0.42, 0.22, 0.06, false);
  R(gun, [0, 1.6, -0.62], [0.58, 0.26, 0.46]);
  R(dark, [0, 1.72, -0.6], [0.44, 0.06, 0.34]);
  R(dark, [0, 1.58, -0.86], [0.46, 0.18, 0.1]);
  cylX(f, group, dark, -0.16, 1.6, -1.35, 0.062, 1.25);
  cylX(f, group, dark, 0.16, 1.6, -1.35, 0.062, 1.25);
  cylX(f, group, gun, -0.16, 1.6, -0.98, 0.085, 0.26, false);
  cylX(f, group, gun, 0.16, 1.6, -0.98, 0.085, 0.26, false);
  cylX(f, group, steel, -0.16, 1.6, -1.96, 0.078, 0.12);
  cylX(f, group, steel, 0.16, 1.6, -1.96, 0.078, 0.12);
  R(accent, [0, 1.78, -0.58], [0.2, 0.035, 0.24], undefined, false);
  R(accent, [-0.298, 1.6, -0.62], [0.018, 0.08, 0.24], undefined, false);
  R(accent, [0.298, 1.6, -0.62], [0.018, 0.08, 0.24], undefined, false);
  // Ammo box.
  R(dark, [-0.4, 1.36, -0.4], [0.22, 0.22, 0.34]);
  R(gun, [0.4, 1.36, -0.4], [0.22, 0.22, 0.34]);

  // Seats and steering.
  R(rubber, [-0.26, 1.12, 0.38], [0.4, 0.12, 0.4]);
  R(rubber, [-0.26, 1.36, 0.6], [0.4, 0.46, 0.12], [0.14, 0, 0]);
  R(rubber, [0.3, 1.12, 0.38], [0.36, 0.12, 0.4]);
  R(dark, [0.3, 1.34, 0.6], [0.36, 0.44, 0.12], [0.14, 0, 0]);
  f.part(group, 'torus', dark, [-0.26, 1.38, 0.05], [0.15, 0.15, 0.15], [0.5, 0, 0]);
  cylY(f, group, nozzle, -0.26, 1.28, 0.08, 0.025, 0.24);
  // Exhausts.
  cylX(f, group, steel, -0.42, 0.88, 1.64, 0.085, 0.24);
  cylX(f, group, steel, 0.42, 0.88, 1.64, 0.085, 0.24);
  cylX(f, group, nozzle, -0.42, 0.88, 1.75, 0.065, 0.06, false);
  cylX(f, group, nozzle, 0.42, 0.88, 1.75, 0.065, 0.06, false);

  // Headlights and taillights.
  const headlights: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    R(dark, [side * 0.48, 1.06, -1.47], [0.3, 0.16, 0.1]);
    const hl = R(glowCyan, [side * 0.48, 1.06, -1.5], [0.24, 0.1, 0.05], undefined, false);
    headlights.push(hl);
    R(dark, [side * 0.55, 0.98, 1.51], [0.26, 0.13, 0.08]);
    R(glowRed, [side * 0.55, 0.98, 1.54], [0.2, 0.085, 0.04], undefined, false);
    hl.userData.noMerge = true;
  }
  // Number plate / accent warning panel.
  R(steel, [0, 0.86, 1.6], [0.34, 0.12, 0.03], undefined, false);
  R(accent, [0, 0.86, 1.62], [0.16, 0.035, 0.012], undefined, false);

  // Boost glow.
  const boostGlow = f.part(group, 'cone', f.glow('#63f0ff', 0.85), [0, 0.88, 2.0], [0.32, 1.15, 0.32], [Math.PI / 2, 0, 0], false);
  boostGlow.visible = false;
  boostGlow.userData.noMerge = true;

  // Wheels.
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
    // Tread blocks.
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      f.part(wg, 'rbox', dark, [0, Math.cos(a) * 0.51, Math.sin(a) * 0.51], [0.4, 0.075, 0.15], [a, 0, 0], false);
    }
    // Sidewall shoulders.
    f.part(wg, 'cylinder', dark, [0, 0, 0], [0.47, 0.41, 0.47], [0, 0, Math.PI / 2], false);
    // Rim and spokes.
    f.part(wg, 'cylinder', light, [0, 0, 0], [0.29, 0.42, 0.29], [0, 0, Math.PI / 2]);
    f.part(wg, 'cylinder', nozzle, [0, 0, 0], [0.23, 0.44, 0.23], [0, 0, Math.PI / 2], false);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      f.part(wg, 'rbox', steel, [0, Math.cos(a) * 0.16, Math.sin(a) * 0.16], [0.3, 0.11, 0.055], [a, 0, 0], false);
    }
    f.part(wg, 'cylinder', steel, [0, 0, 0], [0.085, 0.46, 0.085], [0, 0, Math.PI / 2], false);
    // Beadlock ring accents.
    for (const zx of [-0.192, 0.192]) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        f.part(wg, 'box', accent, [zx, Math.cos(a) * 0.34, Math.sin(a) * 0.34], [0.024, 0.035, 0.035], [a, 0, 0], false);
      }
    }
    mergeGroup(wg);
    group.add(wg);
    wheels.push(wg);
  }
  mergeGroup(group);

  return { group, wheels, boostGlow, headlights, wreck: false };
}
