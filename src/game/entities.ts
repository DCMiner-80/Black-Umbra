import * as THREE from 'three';
import type { GameSnapshot, PickupWeaponId, Team, Vec3 } from '../../shared/types';
import { HILL_RADIUS, PICKUP_WEAPONS, TEAM_COLORS, WEAPONS } from '../../shared/weapons';
import type { ModelFactory } from './models';
import { createWeaponModel, disposeModelGeometry } from './models';

const _c1 = new THREE.Color();
const _c2 = new THREE.Color();

function isWeaponItem(item: string): item is PickupWeaponId {
  return (PICKUP_WEAPONS as string[]).includes(item);
}

const POWERUP_COLORS: Record<string, string> = {
  overshield: '#5cffc0',
  grenades: '#ffb703',
  bubble: '#54e6ff',
};

// ---------------------------------------------------------------------------
// Weapon / power-up pads
// ---------------------------------------------------------------------------

interface PickupView {
  root: THREE.Group;
  itemGroup: THREE.Group;
  beam: THREE.Mesh;
  halo: THREE.Mesh;
  ring: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  phase: number;
  available: boolean;
  wasAvailable: boolean;
  pop: number;
  baseY: number;
}

export class PickupManager {
  root = new THREE.Group();
  private views = new Map<string, PickupView>();

  constructor(parent: THREE.Object3D, private f: ModelFactory) {
    this.root.name = 'pickups';
    parent.add(this.root);
  }

  private createView(p: GameSnapshot['pickups'][number]): PickupView {
    const root = new THREE.Group();
    root.position.set(p.x, 0, p.z);
    const dark = this.f.mat('dark');
    const gun = this.f.mat('gun');
    const light = this.f.mat('light');
    const part = this.f.part.bind(this.f);

    const ringColor = isWeaponItem(p.item) ? WEAPONS[p.item].color : POWERUP_COLORS[p.item] ?? '#ffffff';
    // Pedestal (always visible).
    part(root, 'cylinder', dark, [0, 0.06, 0], [0.66, 0.12, 0.66]);
    part(root, 'cylinder', light, [0, 0.13, 0], [0.52, 0.04, 0.52]);
    part(root, 'cylinder', gun, [0, 0.015, 0], [0.84, 0.03, 0.84]);
    const ringMat = new THREE.MeshBasicMaterial({ color: ringColor, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.03, 6, 40), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.155;
    root.add(ring);

    const beamMat = this.f.glow(ringColor, 0.1).clone();
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.5, 2.7, 20, 1, true), beamMat);
    beam.position.y = 1.5;
    beam.renderOrder = 3;
    root.add(beam);

    const haloMat = this.f.glow(ringColor, 0.24).clone();
    const halo = new THREE.Mesh(this.f.geo('sphere'), haloMat);
    halo.scale.setScalar(0.56);
    halo.position.y = 1.18;
    halo.renderOrder = 4;
    root.add(halo);

    const itemGroup = new THREE.Group();
    itemGroup.position.y = 1.18;
    itemGroup.userData.baseScale = p.item === 'voidblade' ? 0.92 : 1;
    if (isWeaponItem(p.item)) {
      const w = createWeaponModel(this.f, p.item, 'world').group;
      w.scale.setScalar(1.35);
      w.rotation.z = 0.35;
      w.rotation.x = -0.25;
      itemGroup.add(w);
      itemGroup.scale.setScalar(itemGroup.userData.baseScale as number);
    } else if (p.item === 'overshield') {
      const m = this.f.accent('#5cffc0', 2.0);
      part(itemGroup, 'octa', m, [0, 0, 0], [0.22, 0.32, 0.22], [0, 0.6, 0]);
      part(itemGroup, 'torus', m, [0, 0, 0], [0.34, 1.2, 0.34], [Math.PI / 2, 0, 0]);
    } else if (p.item === 'grenades') {
      const m = this.f.accent('#ffb703', 1.9);
      part(itemGroup, 'sphere', this.f.mat('gun'), [0.08, 0, 0], [0.14, 0.16, 0.14]);
      part(itemGroup, 'sphere', this.f.mat('gun'), [-0.12, 0.04, 0.02], [0.14, 0.16, 0.14]);
      part(itemGroup, 'sphere', m, [-0.02, 0.1, 0], [0.12, 0.14, 0.12]);
    } else {
      // Bubble shield projector.
      const m = this.f.accent('#54e6ff', 1.9);
      part(itemGroup, 'sphere', m, [0, 0, 0], [0.2, 0.2, 0.2]);
      part(itemGroup, 'torus', m, [0, 0, 0], [0.32, 1, 0.32], [Math.PI / 2, 0, 0]);
      part(itemGroup, 'torus', m, [0, 0, 0], [0.32, 1, 0.32], [0, Math.PI / 2, 0]);
    }
    root.add(itemGroup);

    this.root.add(root);
    return {
      root,
      itemGroup,
      beam,
      halo,
      ring,
      beamMat,
      haloMat,
      phase: Math.random() * 6,
      available: p.available,
      wasAvailable: p.available,
      pop: 0,
      baseY: 1.18,
    };
  }

  sync(snapshot: GameSnapshot): void {
    const seen = new Set<string>();
    for (const p of snapshot.pickups) {
      seen.add(p.id);
      let v = this.views.get(p.id);
      if (!v) {
        v = this.createView(p);
        this.views.set(p.id, v);
      }
      if (p.available && !v.wasAvailable) v.pop = 1;
      v.wasAvailable = p.available;
      v.available = p.available;
    }
    for (const [id, v] of this.views) {
      if (!seen.has(id)) {
        disposeModelGeometry(v.itemGroup);
        v.root.removeFromParent();
        v.beamMat.dispose();
        v.haloMat.dispose();
        (v.ring.material as THREE.Material).dispose();
        v.ring.geometry.dispose();
        v.beam.geometry.dispose();
        this.views.delete(id);
      }
    }
  }

  update(dt: number, time: number): void {
    for (const v of this.views.values()) {
      v.itemGroup.visible = v.available;
      v.beam.visible = v.available;
      v.halo.visible = v.available;
      (v.ring.material as THREE.MeshBasicMaterial).opacity = v.available ? 0.8 : 0.18;
      if (v.pop > 0) v.pop = Math.max(0, v.pop - dt * 2.6);
      if (!v.available) continue;
      const bob = Math.sin(time * 2.1 + v.phase) * 0.11;
      const popScale = 1 + Math.sin(v.pop * Math.PI) * 0.35;
      v.itemGroup.position.y = v.baseY + bob;
      v.itemGroup.rotation.y += dt * 1.15;
      v.itemGroup.scale.setScalar((v.itemGroup.userData.baseScale ?? 1) * popScale);
      v.halo.position.y = v.baseY + bob * 0.6;
      v.haloMat.opacity = 0.17 + 0.08 * Math.sin(time * 2.6 + v.phase);
      v.beamMat.opacity = 0.07 + 0.035 * Math.sin(time * 2.2 + v.phase);
      const rs = 1 + 0.06 * Math.sin(time * 3 + v.phase);
      v.ring.scale.set(rs, rs, rs);
    }
  }

  dispose(): void {
    for (const v of this.views.values()) {
      disposeModelGeometry(v.itemGroup);
      v.root.removeFromParent();
      v.beamMat.dispose();
      v.haloMat.dispose();
      (v.ring.material as THREE.Material).dispose();
      v.ring.geometry.dispose();
      v.beam.geometry.dispose();
    }
    this.views.clear();
    this.root.removeFromParent();
  }
}

// ---------------------------------------------------------------------------
// CTF flags, Oddball, King of the Hill
// ---------------------------------------------------------------------------

interface FlagView {
  root: THREE.Group;
  cloth: THREE.Mesh;
  clothBase: Float32Array;
  clothMat: THREE.MeshStandardMaterial;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  target: THREE.Vector3;
  targetScale: number;
  targetRotZ: number;
  state: string;
  phase: number;
  team: Team;
}

interface BallView {
  root: THREE.Group;
  orbMat: THREE.MeshStandardMaterial;
  wire: THREE.Mesh;
  ring: THREE.Mesh;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  light: THREE.PointLight;
  target: THREE.Vector3;
  state: string;
}

interface HillView {
  root: THREE.Group;
  discMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  wallMat: THREE.MeshBasicMaterial;
  beamRing: THREE.Mesh;
  target: THREE.Vector3;
  color: THREE.Color;
  controlling: Team | null;
}

export class ObjectiveViews {
  root = new THREE.Group();
  private flags: Record<Team, FlagView> | null = null;
  private ball: BallView | null = null;
  private hill: HillView | null = null;
  private ballRoot: THREE.Group;
  private hillRoot: THREE.Group;
  private flagRootA: THREE.Group;
  private flagRootB: THREE.Group;

  constructor(parent: THREE.Object3D, private f: ModelFactory, initialMapHalfSize = 44) {
    void initialMapHalfSize;
    this.root.name = 'objectives';
    parent.add(this.root);
    this.ballRoot = new THREE.Group();
    this.hillRoot = new THREE.Group();
    this.flagRootA = new THREE.Group();
    this.flagRootB = new THREE.Group();
    this.root.add(this.ballRoot, this.hillRoot, this.flagRootA, this.flagRootB);
    this.ballRoot.visible = false;
    this.hillRoot.visible = false;
    this.flagRootA.visible = false;
    this.flagRootB.visible = false;
  }

  private buildFlag(team: Team): FlagView {
    const color = TEAM_COLORS[team];
    const g = new THREE.Group();
    const f = this.f;
    const dark = f.mat('dark');
    const light = f.mat('light');
    // Base pad.
    f.part(g, 'cylinder', dark, [0, 0.05, 0], [0.72, 0.1, 0.72]);
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 6, 36), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.115;
    g.add(ring);
    // Pole.
    f.part(g, 'cylinder', light, [0, 1.36, 0], [0.045, 2.6, 0.045]);
    f.part(g, 'sphere', f.accent(color, 1.8), [0, 2.7, 0], [0.09, 0.09, 0.09]);
    f.part(g, 'cylinder', dark, [0, 0.5, 0], [0.075, 0.8, 0.075]);

    // Waving cloth.
    const clothGeo = new THREE.PlaneGeometry(1.2, 0.72, 10, 5);
    clothGeo.translate(0.6, 0, 0);
    const clothMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.42,
      roughness: 0.62,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const cloth = new THREE.Mesh(clothGeo, clothMat);
    cloth.position.set(0.02, 2.2, 0);
    cloth.castShadow = true;
    g.add(cloth);
    const clothBase = new Float32Array((clothGeo.attributes.position as THREE.BufferAttribute).array as Float32Array);
    // Beacon when dropped.
    const beamMat = f.glow(color, 0.14).clone();
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.36, 6, 12, 1, true), beamMat);
    beam.position.y = 3.0;
    beam.renderOrder = 3;
    beam.visible = false;
    g.add(beam);

    this.root.add(g);
    return {
      root: g,
      cloth,
      clothBase,
      clothMat,
      beam,
      beamMat,
      ringMat,
      target: new THREE.Vector3(0, 0.02, 0),
      targetScale: 1,
      targetRotZ: 0,
      state: 'home',
      phase: team === 'alpha' ? 0 : 2.2,
      team,
    };
  }

  private buildBall(): BallView {
    const g = new THREE.Group();
    const f = this.f;
    const purple = '#c77dff';
    const orbMat = new THREE.MeshStandardMaterial({
      color: '#2a1740',
      emissive: purple,
      emissiveIntensity: 1.7,
      metalness: 0.55,
      roughness: 0.22,
      flatShading: true,
    });
    const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.27, 1), orbMat);
    orb.castShadow = true;
    g.add(orb);
    const inner = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0), new THREE.MeshBasicMaterial({ color: '#f4dcff' }));
    g.add(inner);
    const wire = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.42, 1),
      new THREE.MeshBasicMaterial({ color: purple, wireframe: true, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    g.add(wire);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.62, 0.028, 6, 48),
      new THREE.MeshBasicMaterial({ color: '#e3a8ff', transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    ring.rotation.x = Math.PI * 0.42;
    g.add(ring);
    const haloMat = f.glow(purple, 0.22).clone();
    const halo = new THREE.Mesh(f.geo('sphere'), haloMat);
    halo.scale.setScalar(0.75);
    halo.renderOrder = 4;
    g.add(halo);
    const light = new THREE.PointLight(purple, 22, 14, 1.8);
    g.add(light);
    this.ballRoot.add(g);
    return {
      root: g,
      orbMat,
      wire,
      ring,
      halo,
      haloMat,
      light,
      target: new THREE.Vector3(0, 1.2, 0),
      state: 'home',
    };
  }

  private buildHill(): HillView {
    const g = new THREE.Group();
    const r = HILL_RADIUS;
    const discMat = new THREE.MeshBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 56), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.045;
    g.add(disc);
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ffd166', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.075, 8, 72), ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.1;
    g.add(ring);
    const inner = new THREE.Mesh(new THREE.RingGeometry(r * 0.36, r * 0.39, 48), ringMat);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.06;
    g.add(inner);
    for (let i = 0; i < 8; i++) {
      const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.12, r * 0.22), ringMat);
      tick.rotation.x = -Math.PI / 2;
      tick.rotation.z = (i / 8) * Math.PI * 2;
      tick.position.set(Math.cos((i / 8) * Math.PI * 2) * r * 0.78, 0.06, -Math.sin((i / 8) * Math.PI * 2) * r * 0.78);
      g.add(tick);
    }
    const wallMat = new THREE.MeshBasicMaterial({
      color: '#ffd166',
      transparent: true,
      opacity: 0.055,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const wall = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 4.2, 56, 1, true), wallMat);
    wall.position.y = 2.1;
    g.add(wall);
    const beamRing = new THREE.Mesh(new THREE.TorusGeometry(r * 0.985, 0.035, 6, 64), ringMat);
    beamRing.rotation.x = Math.PI / 2;
    beamRing.position.y = 4.2;
    g.add(beamRing);
    this.hillRoot.add(g);
    return {
      root: g,
      discMat,
      ringMat,
      wallMat,
      beamRing,
      target: new THREE.Vector3(0, 0, 0),
      color: new THREE.Color('#ffd166'),
      controlling: null,
    };
  }

  syncSnapshot(snapshot: GameSnapshot): void {
    const mode = snapshot.mode;

    // Flags.
    if (mode === 'ctf' && snapshot.flags) {
      if (!this.flags) {
        this.flags = { alpha: this.buildFlag('alpha'), bravo: this.buildFlag('bravo') };
      }
      for (const team of ['alpha', 'bravo'] as Team[]) {
        const fv = this.flags[team];
        const fs = snapshot.flags[team];
        fv.root.visible = true;
        fv.state = fs.state;
        if (fs.state === 'carried') {
          fv.target.set(fs.x, fs.y + 0.55, fs.z);
          fv.targetScale = 0.7;
          fv.targetRotZ = 0.26;
        } else {
          fv.target.set(fs.x, 0.03, fs.z);
          fv.targetScale = 1;
          fv.targetRotZ = 0;
        }
        fv.beam.visible = fs.state === 'dropped';
        fv.clothMat.emissiveIntensity = fs.state === 'dropped' ? 0.65 : 0.42;
        fv.root.rotation.y = 0;
      }
    } else if (this.flags) {
      this.flags.alpha.root.visible = false;
      this.flags.bravo.root.visible = false;
    }

    // Oddball.
    if (mode === 'oddball' && snapshot.ball) {
      if (!this.ball) this.ball = this.buildBall();
      this.ballRoot.visible = true;
      const b = snapshot.ball;
      this.ball.state = b.state;
      if (b.state === 'carried') this.ball.target.set(b.x, b.y + 2.0, b.z);
      else this.ball.target.set(b.x, 1.25 + b.y, b.z);
    } else if (this.ball) {
      this.ballRoot.visible = false;
    }

    // Hill.
    if (mode === 'koth' && snapshot.hill) {
      if (!this.hill) this.hill = this.buildHill();
      this.hillRoot.visible = true;
      this.hill.target.set(snapshot.hill.x, 0.03, snapshot.hill.z);
      this.hill.controlling = snapshot.hill.controllingTeam;
    } else if (this.hill) {
      this.hillRoot.visible = false;
    }
  }

  update(dt: number, time: number): void {
    const k = 1 - Math.exp(-14 * dt);
    if (this.flags) {
      for (const team of ['alpha', 'bravo'] as Team[]) {
        const fv = this.flags[team];
        if (!fv.root.visible) continue;
        fv.root.position.lerp(fv.target, fv.state === 'carried' ? Math.min(1, k * 2.4) : k);
        const s = fv.root.scale.x + (fv.targetScale - fv.root.scale.x) * Math.min(1, k * 1.8);
        fv.root.scale.setScalar(s);
        fv.root.rotation.z += (fv.targetRotZ - fv.root.rotation.z) * Math.min(1, k * 1.8);
        // Cloth waving.
        const attr = fv.cloth.geometry.attributes.position as THREE.BufferAttribute;
        const arr = attr.array as Float32Array;
        const base = fv.clothBase;
        for (let i = 0; i < attr.count; i++) {
          const bx = base[i * 3];
          const by = base[i * 3 + 1];
          const bx0 = base[i * 3 + 2];
          const kx = bx / 1.2;
          const wave = Math.sin(bx * 4.2 - time * 5.2 + by * 2.2 + fv.phase) * 0.14 * kx;
          arr[i * 3] = bx - bx0 * 0.1 * kx;
          arr[i * 3 + 1] = by + Math.sin(bx * 3.0 - time * 3.4 + fv.phase) * 0.045 * kx;
          arr[i * 3 + 2] = wave + bx0;
        }
        attr.needsUpdate = true;
        (fv.ringMat as THREE.MeshBasicMaterial).opacity = 0.55 + 0.25 * Math.sin(time * 3 + fv.phase);
        fv.beamMat.opacity = 0.1 + 0.07 * Math.sin(time * 4 + fv.phase);
      }
    }
    if (this.ball && this.ballRoot.visible) {
      this.ballRoot.position.lerp(this.ball.target, 1 - Math.exp(-18 * dt));
      this.ballRoot.rotation.y += dt * 1.6;
      this.ball.ring.rotation.z += dt * 0.9;
      this.ball.wire.rotation.x += dt * 0.4;
      const pulse = 1 + 0.08 * Math.sin(time * 4.2);
      this.ball.orbMat.emissiveIntensity = 1.5 + 0.4 * Math.sin(time * 4.6);
      this.ball.halo.scale.setScalar(0.72 * pulse);
      this.ball.haloMat.opacity = 0.16 + 0.07 * Math.sin(time * 4.2);
      this.ball.light.intensity = 18 + 6 * Math.sin(time * 4.2);
    }
    if (this.hill && this.hillRoot.visible) {
      this.hillRoot.position.lerp(this.hill.target, 1 - Math.exp(-8 * dt));
      const c = this.hill.controlling;
      const hex = c === 'alpha' ? TEAM_COLORS.alpha : c === 'bravo' ? TEAM_COLORS.bravo : '#ffd166';
      _c2.set(hex);
      this.hill.color.lerp(_c2, 1 - Math.exp(-5 * dt));
      _c1.copy(this.hill.color);
      this.hill.discMat.color.copy(_c1);
      this.hill.ringMat.color.copy(_c1);
      this.hill.wallMat.color.copy(_c1);
      this.hill.discMat.opacity = 0.08 + 0.035 * Math.sin(time * 2.4);
      this.hill.ringMat.opacity = 0.7 + 0.2 * Math.sin(time * 2.8);
      this.hill.wallMat.opacity = 0.04 + 0.025 * Math.sin(time * 2.0);
      this.hill.beamRing.position.y = 4.2 + Math.sin(time * 1.6) * 0.25;
      const s = 1 + 0.012 * Math.sin(time * 2.8);
      this.hill.root.scale.set(s, 1, s);
    }
  }

  /** Returns the 3D target position for an objective (used by HUD direction arrows). */
  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  dispose(): void {
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        const mat = m.material as THREE.Material;
        mat?.dispose();
      }
    });
    this.root.removeFromParent();
    this.flags = null;
    this.ball = null;
    this.hill = null;
  }
}

export type { Vec3 };
