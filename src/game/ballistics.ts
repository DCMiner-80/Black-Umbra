// Pooled visual ballistics layer: high-velocity glowing tracers, physical bullet
// travel presentation, ejected shell casings, surface-material sparks and decals.
// All objects are created once at construction; update() allocates nothing.
//
// Hit registration itself stays authoritative on the server. This system presents
// hitscan events as fast travelling projectiles and lets sniper bolts/rockets be
// drawn by the authoritative projectile path (FxSystem).

import * as THREE from 'three';
import type { WeaponId } from '../../shared/types';
import { TUNING_CONFIG } from '../../shared/tuning';

export type ImpactStyle = 'plasma' | 'metal' | 'energy' | 'heavy';

export interface ImpactProfile {
  readonly style: ImpactStyle | 'shield';
  readonly decal: boolean;
  readonly decalColor: string;
  readonly decalSize: number;
  readonly decalOpacity: number;
  readonly sparks: number;
  readonly sparkColor: string;
  readonly sparkSpeed: number;
  readonly sparkLife: number;
  readonly sparkGravity: number;
  readonly tracerWidth: number;
  readonly tracerLength: number;
}

const IMPACT_WORLD: Record<ImpactStyle, ImpactProfile> = {
  plasma: {
    style: 'plasma',
    decal: true,
    decalColor: '#0b2a38',
    decalSize: 0.19,
    decalOpacity: 0.55,
    sparks: 5,
    sparkColor: '#7df9ff',
    sparkSpeed: 4.2,
    sparkLife: 0.34,
    sparkGravity: 5,
    tracerWidth: 0.044,
    tracerLength: 0.62,
  },
  metal: {
    style: 'metal',
    decal: true,
    decalColor: '#111318',
    decalSize: 0.13,
    decalOpacity: 0.58,
    sparks: 9,
    sparkColor: '#ffb45e',
    sparkSpeed: 5.6,
    sparkLife: 0.3,
    sparkGravity: 15,
    tracerWidth: 0.028,
    tracerLength: 0.95,
  },
  energy: {
    style: 'energy',
    decal: true,
    decalColor: '#171226',
    decalSize: 0.16,
    decalOpacity: 0.5,
    sparks: 8,
    sparkColor: '#b388ff',
    sparkSpeed: 5.2,
    sparkLife: 0.36,
    sparkGravity: 6,
    tracerWidth: 0.04,
    tracerLength: 0.8,
  },
  heavy: {
    style: 'heavy',
    decal: true,
    decalColor: '#0d0e11',
    decalSize: 0.3,
    decalOpacity: 0.68,
    sparks: 15,
    sparkColor: '#ffe0a8',
    sparkSpeed: 7.4,
    sparkLife: 0.48,
    sparkGravity: 14,
    tracerWidth: 0.066,
    tracerLength: 1.9,
  },
};

const IMPACT_SHIELD: ImpactProfile = {
  style: 'shield',
  decal: false,
  decalColor: '#7df9ff',
  decalSize: 0,
  decalOpacity: 0,
  sparks: 7,
  sparkColor: '#9ffcff',
  sparkSpeed: 4.8,
  sparkLife: 0.3,
  sparkGravity: 3.5,
  tracerWidth: 0.034,
  tracerLength: 0.9,
};

/**
 * Pure lookup used by the renderer and tests. No heap allocation after module init.
 */
export function getImpactProfile(weapon: WeaponId, targetIsPlayer: boolean): ImpactProfile {
  if (targetIsPlayer) return IMPACT_SHIELD;
  const wt = TUNING_CONFIG.weapons[weapon];
  const style: ImpactStyle = wt?.impactStyle ?? 'metal';
  return IMPACT_WORLD[style] ?? IMPACT_WORLD.metal;
}

/** Size/length of a visual tracer for one shot style. */
export function getTracerShape(style: string, width: number, length: number): { width: number; length: number } {
  switch (style) {
    case 'pulse':
      return { width: Math.max(0.012, width * 0.96), length: Math.max(0.25, length * 0.72) };
    case 'pellet':
      return { width: Math.max(0.008, width * 0.62), length: Math.max(0.2, length * 0.55) };
    case 'slug':
      return { width: Math.max(0.02, width * 1.35), length: Math.max(0.8, length * 1.65) };
    case 'rocket':
      return { width: Math.max(0.04, width * 1.9), length: Math.max(0.8, length * 1.5) };
    default:
      return { width: Math.max(0.01, width), length: Math.max(0.2, length) };
  }
}

/** Travel duration for a visual projectile over a given distance (seconds). */
export function tracerTravelTime(distance: number, speed: number): number {
  const d = Number.isFinite(distance) && distance > 0 ? distance : 0;
  const s = Number.isFinite(speed) && speed > 0 ? speed : 200;
  return d / s;
}

interface TracerSlot {
  core: THREE.Mesh;
  glow: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  glowMat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  travel: number;
  linger: number;
  speed: number;
  distance: number;
  width: number;
  length: number;
  fromX: number;
  fromY: number;
  fromZ: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  pendingImpact: boolean;
  impactX: number;
  impactY: number;
  impactZ: number;
  impactTargetPlayer: boolean;
  impactWeapon: WeaponId;
  impactColor: string;
  spinSeed: number;
}

interface ShellSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  bounces: number;
  scale: number;
}

interface DecalSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  life: number;
  baseOpacity: number;
  size: number;
}

interface SparkSlot {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  size: number;
  drag: number;
}

export interface BallisticStats {
  activeTracers: number;
  activeShells: number;
  activeDecals: number;
  activeSparks: number;
  maxTracers: number;
  maxShells: number;
  maxDecals: number;
  maxSparks: number;
}

const MAX_SPARKS = 160;
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const _mid = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _right = new THREE.Vector3();
const _scale = new THREE.Vector3();

export class BallisticSystem {
  readonly root = new THREE.Group();
  readonly maxTracers: number;
  readonly maxShells: number;
  readonly maxDecals: number;
  readonly maxSparks = MAX_SPARKS;
  /** Optional engine hook for material-aware world impact VFX. */
  onImpact: ((x: number, y: number, z: number, hitPlayer: boolean, weapon: string) => void) | null = null;
  /** Optional engine hook for brass casing floor bounce sounds. */
  onShellBounce: ((x: number, y: number, z: number) => void) | null = null;

  private readonly tracers: TracerSlot[] = [];
  private readonly shells: ShellSlot[] = [];
  private readonly decals: DecalSlot[] = [];
  private readonly sparks: SparkSlot[] = [];
  private tracerCursor = 0;
  private shellCursor = 0;
  private decalCursor = 0;
  private sparkCursor = 0;

  private readonly tracerGeo: THREE.BoxGeometry;
  private readonly shellGeo: THREE.BoxGeometry;
  private readonly decalGeo: THREE.PlaneGeometry;
  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly ownedMats: THREE.Material[] = [];
  private disposed = false;

  constructor(parent: THREE.Object3D) {
    this.root.name = 'ballistics';
    parent.add(this.root);
    const rig = TUNING_CONFIG.weaponRig;
    this.maxTracers = Math.max(8, Math.floor(rig.maxTracers));
    this.maxShells = Math.max(4, Math.floor(rig.maxShells));
    this.maxDecals = Math.max(4, Math.floor(rig.maxDecals));

    this.tracerGeo = new THREE.BoxGeometry(1, 1, 1);
    this.shellGeo = new THREE.BoxGeometry(1, 1, 1);
    this.decalGeo = new THREE.PlaneGeometry(1, 1);
    this.sparkGeo = new THREE.BoxGeometry(1, 1, 1);

    // Pre-allocate every pooled slot. Hidden meshes cost no draw calls.
    for (let i = 0; i < this.maxTracers; i++) {
      const coreMat = new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        fog: false,
      });
      const glowMat = coreMat.clone();
      glowMat.opacity = 0;
      this.ownedMats.push(coreMat, glowMat);
      const core = new THREE.Mesh(this.tracerGeo, coreMat);
      const glow = new THREE.Mesh(this.tracerGeo, glowMat);
      core.visible = false;
      glow.visible = false;
      core.frustumCulled = false;
      glow.frustumCulled = false;
      core.renderOrder = 11;
      glow.renderOrder = 10;
      this.root.add(glow, core);
      this.tracers.push({
        core,
        glow,
        coreMat,
        glowMat,
        active: false,
        age: 0,
        travel: 0,
        linger: 0.06,
        speed: 240,
        distance: 0,
        width: 0.03,
        length: 0.9,
        fromX: 0,
        fromY: 0,
        fromZ: 0,
        dirX: 0,
        dirY: 0,
        dirZ: -1,
        pendingImpact: false,
        impactX: 0,
        impactY: 0,
        impactZ: 0,
        impactTargetPlayer: false,
        impactWeapon: 'pulse',
        impactColor: '#7df9ff',
        spinSeed: i,
      });
    }

    for (let i = 0; i < this.maxShells; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: '#d9a94e', transparent: true, opacity: 0, fog: false });
      this.ownedMats.push(mat);
      const mesh = new THREE.Mesh(this.shellGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.scale.set(0.013, 0.013, 0.032);
      this.root.add(mesh);
      this.shells.push({
        mesh,
        mat,
        active: false,
        age: 0,
        life: rig.shellLife,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        spinX: 0,
        spinY: 0,
        spinZ: 0,
        bounces: 0,
        scale: 1,
      });
    }

    for (let i = 0; i < this.maxDecals; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#101216',
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        side: THREE.DoubleSide,
        fog: true,
      });
      this.ownedMats.push(mat);
      const mesh = new THREE.Mesh(this.decalGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      this.root.add(mesh);
      this.decals.push({ mesh, mat, active: false, age: 0, life: rig.decalLife, baseOpacity: 0.55, size: 0.15 });
    }

    for (let i = 0; i < MAX_SPARKS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#ffb45e',
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      this.ownedMats.push(mat);
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 9;
      this.root.add(mesh);
      this.sparks.push({
        mesh,
        mat,
        active: false,
        age: 0,
        life: 0.3,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 14,
        size: 0.03,
        drag: 1.2,
      });
    }
  }

  get stats(): BallisticStats {
    let at = 0;
    for (let i = 0; i < this.tracers.length; i++) if (this.tracers[i].active) at++;
    let as = 0;
    for (let i = 0; i < this.shells.length; i++) if (this.shells[i].active) as++;
    let ad = 0;
    for (let i = 0; i < this.decals.length; i++) if (this.decals[i].active) ad++;
    let asp = 0;
    for (let i = 0; i < this.sparks.length; i++) if (this.sparks[i].active) asp++;
    return {
      activeTracers: at,
      activeShells: as,
      activeDecals: ad,
      activeSparks: asp,
      maxTracers: this.maxTracers,
      maxShells: this.maxShells,
      maxDecals: this.maxDecals,
      maxSparks: this.maxSparks,
    };
  }

  private acquireTracer(): TracerSlot {
    for (let i = 0; i < this.tracers.length; i++) {
      const idx = (this.tracerCursor + i) % this.tracers.length;
      if (!this.tracers[idx].active) {
        this.tracerCursor = (idx + 1) % this.tracers.length;
        return this.tracers[idx];
      }
    }
    // Pool is full: recycle the oldest cursor slot. Capacity is never exceeded.
    const idx = this.tracerCursor % this.tracers.length;
    this.tracerCursor = (idx + 1) % this.tracers.length;
    return this.tracers[idx];
  }

  private acquireShell(): ShellSlot {
    for (let i = 0; i < this.shells.length; i++) {
      const idx = (this.shellCursor + i) % this.shells.length;
      if (!this.shells[idx].active) {
        this.shellCursor = (idx + 1) % this.shells.length;
        return this.shells[idx];
      }
    }
    const idx = this.shellCursor % this.shells.length;
    this.shellCursor = (idx + 1) % this.shells.length;
    return this.shells[idx];
  }

  private acquireDecal(): DecalSlot {
    for (let i = 0; i < this.decals.length; i++) {
      const idx = (this.decalCursor + i) % this.decals.length;
      if (!this.decals[idx].active) {
        this.decalCursor = (idx + 1) % this.decals.length;
        return this.decals[idx];
      }
    }
    const idx = this.decalCursor % this.decals.length;
    this.decalCursor = (idx + 1) % this.decals.length;
    return this.decals[idx];
  }

  private acquireSpark(): SparkSlot {
    for (let i = 0; i < this.sparks.length; i++) {
      const idx = (this.sparkCursor + i) % this.sparks.length;
      if (!this.sparks[idx].active) {
        this.sparkCursor = (idx + 1) % this.sparks.length;
        return this.sparks[idx];
      }
    }
    const idx = this.sparkCursor % this.sparks.length;
    this.sparkCursor = (idx + 1) % this.sparks.length;
    return this.sparks[idx];
  }

  /**
   * Register a visual tracer for a hitscan shot event. Physical projectiles
   * (sniper bolt, rocket, plasma grenade) are drawn by FxSystem from snapshots
   * and must not be passed here.
   */
  onShot(
    weapon: WeaponId,
    color: string,
    from: THREE.Vector3,
    to: THREE.Vector3,
    dir: THREE.Vector3,
    targetIsPlayer: boolean,
    local: boolean,
  ): void {
    if (this.disposed) return;
    if (weapon === 'voidblade' || weapon === 'rocket' || weapon === 'sniper' || weapon === 'gl') return;
    const wt = TUNING_CONFIG.weapons[weapon];
    const profile = getImpactProfile(weapon, targetIsPlayer);
    const speed = Math.max(40, wt?.tracerSpeed ?? 240);
    _dir.copy(to).sub(from);
    const dist = _dir.length();
    if (dist < 0.05) return;
    _dir.divideScalar(dist);
    // Always use the authoritative shot direction for the tracer streak.
    if (dir.lengthSq() > 1e-6) {
      _tmp.copy(dir).normalize();
    } else {
      _tmp.copy(_dir);
    }

    const tracerCount = weapon === 'shotgun' ? 4 : 1;
    for (let k = 0; k < tracerCount; k++) {
      const slot = this.acquireTracer();
      // End point: primary lands exactly on the authoritative end; pellets fan a little.
      let ex = to.x;
      let ey = to.y;
      let ez = to.z;
      if (k > 0) {
        const fan = 0.12 + k * 0.07;
        ex += _tmp.z * fan * ((k % 2 === 0 ? 1 : -1));
        ey += 0.25 * fan;
        ez -= _tmp.x * fan * ((k % 2 === 0 ? 1 : -1));
      }
      let dx = ex - from.x;
      let dy = ey - from.y;
      let dz = ez - from.z;
      const d = Math.hypot(dx, dy, dz) || 0.001;
      dx /= d;
      dy /= d;
      dz /= d;
      const style = wt?.tracerStyle ?? 'beam';
      const baseLen = profile.tracerLength;
      const len = style === 'pulse' ? baseLen * 0.78 : style === 'pellet' ? baseLen * 0.62 : baseLen;
      const width = style === 'pulse' ? profile.tracerWidth * (weapon === 'pulse' ? 1.0 : 0.8) : profile.tracerWidth;
      slot.active = true;
      slot.age = 0;
      slot.speed = speed;
      slot.distance = d;
      slot.travel = tracerTravelTime(d, speed);
      slot.linger = style === 'slug' ? 0.09 : 0.055;
      slot.width = width;
      slot.length = len;
      slot.fromX = from.x;
      slot.fromY = from.y;
      slot.fromZ = from.z;
      slot.dirX = dx;
      slot.dirY = dy;
      slot.dirZ = dz;
      slot.pendingImpact = k === 0;
      slot.impactX = to.x;
      slot.impactY = to.y;
      slot.impactZ = to.z;
      slot.impactTargetPlayer = targetIsPlayer;
      slot.impactWeapon = weapon;
      slot.impactColor = color;
      // No per-event Color allocation: set directly on the pooled materials.
      slot.glowMat.color.set(color).multiplyScalar(1.5);
      slot.coreMat.color.set(color).lerp(_white, 0.55).multiplyScalar(2.8);
      slot.coreMat.opacity = 0;
      slot.glowMat.opacity = 0;
      slot.core.visible = true;
      slot.glow.visible = true;
    }

    // Eject a pooled casing for ballistic weapons on local shots; remote shooters
    // also drop a small casing at their muzzle so fights read from third person.
    if (wt?.shellEject) {
      _right.crossVectors(_tmp, UP);
      if (_right.lengthSq() < 1e-4) _right.set(1, 0, 0);
      _right.normalize();
      this.ejectShell(from, _tmp, _right, local, weapon === 'shotgun');
    }
  }

  private ejectShell(from: THREE.Vector3, dir: THREE.Vector3, right: THREE.Vector3, local: boolean, shotgun: boolean): void {
    const slot = this.acquireShell();
    const rig = TUNING_CONFIG.weaponRig;
    slot.active = true;
    slot.age = 0;
    slot.life = Math.max(0.4, rig.shellLife);
    const side = local ? 0.16 : 0.22;
    const lift = local ? -0.06 : 0.02;
    slot.x = from.x + right.x * side;
    slot.y = from.y + lift;
    slot.z = from.z + right.z * side;
    const ejectSpeed = shotgun ? 3.2 : 2.5;
    // Eject right and slightly up, with a touch of backward travel.
    slot.vx = right.x * ejectSpeed - dir.x * 0.65;
    slot.vy = 1.45 + Math.random() * 0.35;
    slot.vz = right.z * ejectSpeed - dir.z * 0.65;
    slot.rx = Math.random() * 6.28;
    slot.ry = Math.random() * 6.28;
    slot.rz = Math.random() * 6.28;
    slot.spinX = 14 + Math.random() * 8;
    slot.spinY = 10 + Math.random() * 7;
    slot.spinZ = 18 + Math.random() * 9;
    slot.bounces = 0;
    slot.scale = shotgun ? 1.22 : 1;
    slot.mat.color.set('#e0b354');
    slot.mat.opacity = 1;
    slot.mesh.scale.set(0.013 * slot.scale, 0.013 * slot.scale, 0.032 * slot.scale);
    slot.mesh.position.set(slot.x, slot.y, slot.z);
    slot.mesh.rotation.set(slot.rx, slot.ry, slot.rz);
    slot.mesh.visible = true;
  }

  /** Tiny brass-on-floor sparks when a casing hits the deck. */
  private spawnShellBounceSparks(x: number, y: number, z: number, vx: number, vz: number): void {
    for (let i = 0; i < 2; i++) {
      const sp = this.acquireSpark();
      if (!sp) return;
      const a = Math.random() * Math.PI * 2;
      const spd = 0.75 + Math.random() * 0.7;
      sp.active = true;
      sp.age = 0;
      sp.life = 0.14 + Math.random() * 0.12;
      sp.x = x;
      sp.y = y + 0.01;
      sp.z = z;
      sp.vx = Math.cos(a) * spd + vx * 0.25;
      sp.vy = 0.7 + Math.random() * 0.6;
      sp.vz = Math.sin(a) * spd + vz * 0.25;
      sp.gravity = 6.5;
      sp.size = 0.009 + Math.random() * 0.006;
      sp.drag = 2.4;
      sp.mat.color.set(i === 0 ? '#ffe2a3' : '#ffbd62');
      sp.mat.opacity = 1;
      sp.mesh.scale.set(sp.size, sp.size, sp.size * 2.6);
      sp.mesh.position.set(sp.x, sp.y, sp.z);
      sp.mesh.rotation.set(a, 0.4, a * 0.5);
      sp.mesh.visible = true;
    }
  }

  private spawnImpact(slot: TracerSlot): void {
    const profile = getImpactProfile(slot.impactWeapon, slot.impactTargetPlayer);
    _tmp.set(slot.impactX - slot.dirX * 0.025, slot.impactY - slot.dirY * 0.025, slot.impactZ - slot.dirZ * 0.025);

    // Spray sparks from the surface. Shield hits use the team/shot colour.
    const sparkColor = slot.impactTargetPlayer ? slot.impactColor : profile.sparkColor;
    const count = profile.sparks;
    for (let i = 0; i < count; i++) {
      const s = this.acquireSpark();
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.5) * Math.PI * 0.9;
      const speed = profile.sparkSpeed * (0.35 + Math.random() * 0.85);
      s.active = true;
      s.age = 0;
      s.life = profile.sparkLife * (0.55 + Math.random() * 0.7);
      s.x = _tmp.x;
      s.y = _tmp.y;
      s.z = _tmp.z;
      s.vx = Math.cos(a) * Math.cos(b) * speed + slot.dirX * 1.2;
      s.vy = Math.sin(b) * speed + profile.sparkSpeed * 0.22;
      s.vz = Math.sin(a) * Math.cos(b) * speed + slot.dirZ * 1.2;
      s.gravity = profile.sparkGravity;
      s.size = 0.018 + Math.random() * 0.018 + (profile.style === 'heavy' ? 0.012 : 0);
      s.drag = profile.style === 'plasma' ? 1.8 : 1.2;
      s.mat.color.set(Math.random() > 0.6 ? '#ffffff' : sparkColor);
      s.mat.opacity = 1;
      s.mesh.scale.set(s.size, s.size, s.size * 3.4);
      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.rotation.set(a, b, a * 0.5);
      s.mesh.visible = true;
    }

    this.onImpact?.(_tmp.x, _tmp.y, _tmp.z, slot.impactTargetPlayer, slot.impactWeapon);
    if (!profile.decal) return;
    const d = this.acquireDecal();
    const rig = TUNING_CONFIG.weaponRig;
    d.active = true;
    d.age = 0;
    d.life = Math.max(1, rig.decalLife);
    d.baseOpacity = profile.decalOpacity;
    d.size = profile.decalSize * (0.85 + Math.random() * 0.3);
    d.mat.color.set(profile.decalColor);
    d.mat.opacity = d.baseOpacity;
    _normal.set(-slot.dirX, -slot.dirY, -slot.dirZ);
    _quat.setFromUnitVectors(FWD, _normal);
    d.mesh.quaternion.copy(_quat);
    d.mesh.position.copy(_tmp);
    d.mesh.scale.set(d.size, d.size, 1);
    d.mesh.visible = true;
  }

  /** Advance every pooled element. Allocation-free. */
  update(dt: number): void {
    if (this.disposed) return;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.05, dt) : 0;
    if (step <= 0) return;

    // Tracers.
    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.age += step;
      if (t.age >= t.travel) {
        if (t.pendingImpact) {
          t.pendingImpact = false;
          this.spawnImpact(t);
        }
        const lingerT = t.linger > 0 ? (t.age - t.travel) / t.linger : 1;
        if (lingerT >= 1) {
          t.active = false;
          t.core.visible = false;
          t.glow.visible = false;
          t.coreMat.opacity = 0;
          t.glowMat.opacity = 0;
          continue;
        }
        const fade = 1 - lingerT;
        const head = t.distance;
        const tail = Math.max(0, head - t.length * (1 - lingerT * 0.75));
        const mid = (head + tail) * 0.5;
        const segLen = Math.max(0.02, head - tail);
        _mid.set(t.fromX + t.dirX * mid, t.fromY + t.dirY * mid, t.fromZ + t.dirZ * mid);
        _dir.set(t.dirX, t.dirY, t.dirZ);
        _quat.setFromUnitVectors(FWD, _dir);
        t.core.position.copy(_mid);
        t.core.quaternion.copy(_quat);
        t.core.scale.set(t.width, t.width, segLen);
        t.glow.position.copy(_mid);
        t.glow.quaternion.copy(_quat);
        t.glow.scale.set(t.width * 3.6, t.width * 3.6, segLen + t.width * 2.2);
        t.coreMat.opacity = fade;
        t.glowMat.opacity = 0.34 * fade;
      } else {
        const head = t.age * t.speed;
        const tail = Math.max(0, head - t.length);
        const mid = (head + tail) * 0.5;
        const segLen = Math.max(0.02, head - tail);
        _mid.set(t.fromX + t.dirX * mid, t.fromY + t.dirY * mid, t.fromZ + t.dirZ * mid);
        _dir.set(t.dirX, t.dirY, t.dirZ);
        _quat.setFromUnitVectors(FWD, _dir);
        t.core.position.copy(_mid);
        t.core.quaternion.copy(_quat);
        t.core.scale.set(t.width, t.width, segLen);
        t.glow.position.copy(_mid);
        t.glow.quaternion.copy(_quat);
        t.glow.scale.set(t.width * 3.6, t.width * 3.6, segLen + t.width * 2.2);
        t.coreMat.opacity = 1;
        t.glowMat.opacity = 0.34;
      }
    }

    // Shell casings.
    for (let i = 0; i < this.shells.length; i++) {
      const s = this.shells[i];
      if (!s.active) continue;
      s.age += step;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vy -= 13.5 * step;
      s.x += s.vx * step;
      s.y += s.vy * step;
      s.z += s.vz * step;
      if (s.y < 0.025) {
        s.y = 0.025;
        if (s.vy < -0.4 && s.bounces < 2) {
          if (s.bounces === 0) {
            this.spawnShellBounceSparks(s.x, s.y, s.z, s.vx, s.vz);
            this.onShellBounce?.(s.x, s.y, s.z);
          }
          s.vy = -s.vy * 0.32;
          s.vx *= 0.62;
          s.vz *= 0.62;
          s.bounces++;
        } else {
          s.vy = 0;
          s.vx *= Math.exp(-9 * step);
          s.vz *= Math.exp(-9 * step);
          s.spinX *= 0.3;
          s.spinZ *= 0.3;
        }
      }
      s.rx += s.spinX * step;
      s.ry += s.spinY * step;
      s.rz += s.spinZ * step;
      const remain = s.life - s.age;
      s.mat.opacity = remain < 0.35 ? Math.max(0, remain / 0.35) : 1;
      s.mesh.position.set(s.x, s.y, s.z);
      s.mesh.rotation.set(s.rx, s.ry, s.rz);
    }

    // Decals fade out near the end of their life.
    for (let i = 0; i < this.decals.length; i++) {
      const d = this.decals[i];
      if (!d.active) continue;
      d.age += step;
      if (d.age >= d.life) {
        d.active = false;
        d.mesh.visible = false;
        d.mat.opacity = 0;
        continue;
      }
      const remain = d.life - d.age;
      d.mat.opacity = d.baseOpacity * (remain < 1.2 ? Math.max(0, remain / 1.2) : 1);
    }

    // Impact sparks.
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.age += step;
      if (s.age >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vy -= s.gravity * step;
      const drag = Math.exp(-s.drag * step);
      s.vx *= drag;
      s.vz *= drag;
      s.x += s.vx * step;
      s.y += s.vy * step;
      s.z += s.vz * step;
      if (s.y < 0.02 && s.vy < 0) {
        s.y = 0.02;
        s.vy = -s.vy * 0.3;
        s.vx *= 0.55;
        s.vz *= 0.55;
      }
      const k = 1 - s.age / s.life;
      s.mat.opacity = k;
      s.mesh.position.set(s.x, s.y, s.z);
      const sz = s.size * (0.4 + k * 0.6);
      _scale.set(sz, sz, sz * 2.8);
      s.mesh.scale.copy(_scale);
    }
  }

  clear(): void {
    for (const t of this.tracers) {
      t.active = false;
      t.pendingImpact = false;
      t.core.visible = false;
      t.glow.visible = false;
      t.coreMat.opacity = 0;
      t.glowMat.opacity = 0;
    }
    for (const s of this.shells) {
      s.active = false;
      s.mesh.visible = false;
    }
    for (const d of this.decals) {
      d.active = false;
      d.mesh.visible = false;
      d.mat.opacity = 0;
    }
    for (const s of this.sparks) {
      s.active = false;
      s.mesh.visible = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.root.removeFromParent();
    this.root.clear();
    this.tracerGeo.dispose();
    this.shellGeo.dispose();
    this.decalGeo.dispose();
    this.sparkGeo.dispose();
    for (const m of this.ownedMats) m.dispose();
    this.ownedMats.length = 0;
    this.tracers.length = 0;
    this.shells.length = 0;
    this.decals.length = 0;
    this.sparks.length = 0;
  }
}

const _white = new THREE.Color('#ffffff');
