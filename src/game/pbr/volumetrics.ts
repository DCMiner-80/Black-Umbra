import * as THREE from 'three';
import type { MapTheme, Quality } from '../../../shared/types';
import { TUNING_CONFIG } from '../../../shared/tuning';
import { resolveRenderProfile, type RenderOverrides } from './renderQuality';

interface ShaftView {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  baseOpacity: number;
  phase: number;
}

interface FogLayer {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  baseOpacity: number;
  phase: number;
  driftX: number;
  driftZ: number;
}

/**
 * Localized volumetric sun shafts and drifting dust motes.
 * All geometry, materials and buffers are created once. Per-frame update only
 * mutates existing numbers and the preallocated dust position attribute.
 */
export class Volumetrics {
  private readonly shafts: ShaftView[] = [];
  private readonly shaftGeo = new THREE.PlaneGeometry(1, 1);
  private shaftTex: THREE.CanvasTexture | null = null;
  private readonly fogLayers: FogLayer[] = [];
  private fogGeo: THREE.PlaneGeometry | null = null;
  private fogTex: THREE.CanvasTexture | null = null;
  private dust: THREE.Points | null = null;
  private dustPos: Float32Array | null = null;
  private dustPhase: Float32Array | null = null;
  private dustMat: THREE.PointsMaterial | null = null;
  private dustTex: THREE.CanvasTexture | null = null;
  private dustCount = 0;
  private dustBaseOpacity = 0;
  private readonly timeOffset: number;

  constructor(parent: THREE.Object3D, theme: MapTheme, quality: Quality, halfSize: number, overrides?: RenderOverrides) {
    this.timeOffset = theme === 'frost' ? 1.3 : theme === 'citadel' ? 2.1 : theme === 'harbor' ? 1.7 : 0.4;
    const profile = resolveRenderProfile(quality, undefined, undefined, overrides);
    if (profile.volumetricShafts <= 0) return;

    const cfg = TUNING_CONFIG.postfx.volumetricFog;
    const strength = Math.max(0, cfg.strength);
    const sunTint =
      theme === 'citadel' ? '#9fb6ff'
      : theme === 'frost' ? '#e8f4ff'
      : theme === 'forge' ? '#ffd9a6'
      : theme === 'desert' ? '#ffe0ae'
      : theme === 'harbor' ? '#c8d6e2'
      : '#ffd3a1';
    const accent =
      theme === 'citadel' ? '#a98cff'
      : theme === 'forge' ? '#ffc46b'
      : theme === 'frost' ? '#bfe9ff'
      : theme === 'desert' ? '#e7bd84'
      : theme === 'harbor' ? '#9cb2c4'
      : '#ffbe86';

    this.shaftTex = makeShaftTexture();
    const ultra = String(quality) === 'ultra';
    const high = quality === 'high' || ultra;
    const count = profile.volumetricShafts;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const lane = Math.floor(i / 2);
      const x = side * (halfSize * (0.28 + lane * (ultra ? 0.2 : 0.24)));
      const z = -halfSize * (0.58 + (i % 3) * (ultra ? 0.1 : 0.08)) + side * 2.5;
      const w = (high ? 11 + lane * 3 : 13) * (ultra ? 1.16 : 1);
      const h = (high ? 28 + lane * 4 : 26) * (ultra ? 1.18 : 1);
      const mat = new THREE.MeshBasicMaterial({
        map: this.shaftTex,
        color: new THREE.Color(i % 3 === 2 ? accent : sunTint),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(this.shaftGeo, mat);
      // Cars: slanted shafts fall from the sun side down toward the arena.
      mesh.position.set(x, h * 0.46, z);
      mesh.rotation.set(0.34, i % 2 === 0 ? 0.42 : -0.42, side * 0.2);
      mesh.scale.set(w, h, 1);
      mesh.renderOrder = 4;
      mesh.frustumCulled = true;
      parent.add(mesh);
      const baseOpacity = (i % 3 === 2 ? 0.055 : 0.085) * (0.65 + strength * 0.55) * (ultra ? 1.22 : 1);
      this.shafts.push({ mesh, mat, baseOpacity, phase: i * 1.71 + this.timeOffset });
    }

    // Height-exponential ground fog: stacked soft cards whose density falls off
    // exponentially with height. Indoor/industrial themes (forge/citadel/canyon
    // landmark arenas) get denser haze that catches the volumetric shafts.
    const fogCount = ultra ? 5 : high ? 3 : 1;
    if (fogCount > 0 && halfSize > 0) {
      this.fogTex = makeHeightFogTexture();
      this.fogGeo = new THREE.PlaneGeometry(1, 1);
      const indoor = theme === 'forge' || theme === 'citadel';
      for (let i = 0; i < fogCount; i++) {
        const height = 0.9 + i * (ultra ? 1.15 : 1.4);
        const falloff = Math.exp(-height / Math.max(2, cfg.height * 0.55));
        const mat = new THREE.MeshBasicMaterial({
          map: this.fogTex,
          color: new THREE.Color(theme === 'frost' ? '#dbeaf5' : theme === 'forge' ? '#d8b592' : theme === 'citadel' ? '#9aa7b4' : '#d6c2ab'),
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: THREE.DoubleSide,
          fog: false,
        });
        const mesh = new THREE.Mesh(this.fogGeo, mat);
        const scale = halfSize * (2.1 + i * 0.12);
        mesh.position.set(0, height, 0);
        mesh.rotation.x = -Math.PI / 2;
        mesh.rotation.z = i * 0.9 + this.timeOffset;
        mesh.scale.set(scale, scale, 1);
        mesh.renderOrder = 3;
        mesh.frustumCulled = false;
        parent.add(mesh);
        const baseOpacity = (indoor ? 0.075 : 0.055) * falloff * (0.75 + strength * 0.35);
        this.fogLayers.push({
          mesh,
          mat,
          baseOpacity,
          phase: i * 1.37 + this.timeOffset,
          driftX: (i % 2 === 0 ? 1 : -1) * (0.035 + i * 0.012),
          driftZ: (i % 3 === 0 ? -1 : 1) * (0.025 + i * 0.01),
        });
      }
    }

    // Localized dust motes only on high; medium keeps the existing ambient particles.
    const dustCount = Math.min(160, profile.dustMotes);
    if (dustCount > 0) {
      this.dustCount = dustCount;
      const pos = new Float32Array(dustCount * 3);
      const phase = new Float32Array(dustCount * 3);
      // Deterministic scatter so every match has the same dust placement.
      let seed = (theme.length * 2654435761 + dustCount * 97) >>> 0;
      const rnd = (): number => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < dustCount; i++) {
        const lane = i % Math.max(1, count);
        const side = lane % 2 === 0 ? -1 : 1;
        const clusterX = side * (halfSize * (0.34 + Math.floor(lane / 2) * 0.24)) + (rnd() - 0.5) * 17;
        const clusterZ = -halfSize * 0.56 + (rnd() - 0.5) * 15;
        pos[i * 3] = clusterX;
        pos[i * 3 + 1] = 0.7 + rnd() * 10.5;
        pos[i * 3 + 2] = clusterZ;
        phase[i * 3] = rnd() * Math.PI * 2;
        phase[i * 3 + 1] = 0.35 + rnd() * 0.75;
        phase[i * 3 + 2] = (rnd() - 0.5) * 1.2;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.dustTex = makeDustTexture();
      this.dustMat = new THREE.PointsMaterial({
        map: this.dustTex,
        color: new THREE.Color(
          theme === 'citadel' ? '#c9b9ff'
          : theme === 'forge' ? '#ffe0ad'
          : theme === 'desert' ? '#f2d9b1'
          : theme === 'harbor' ? '#cfdce6'
          : '#fff1da',
        ),
        size: 0.15,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
        fog: true,
      });
      this.dustBaseOpacity = 0.22 * Math.min(2, Math.max(0.2, cfg.dustMotes));
      const points = new THREE.Points(geo, this.dustMat);
      points.frustumCulled = false;
      points.renderOrder = 5;
      points.name = 'local-volumetric-dust';
      parent.add(points);
      this.dust = points;
      this.dustPos = pos;
      this.dustPhase = phase;
    }
  }

  /** Animate shaft shimmer and drifting dust. No allocations. */
  update(dt: number, time: number): void {
    const cfg = TUNING_CONFIG.postfx.volumetricFog;
    const strength = Math.max(0, cfg.strength);
    for (let i = 0; i < this.shafts.length; i++) {
      const s = this.shafts[i];
      const flicker = 0.86 + 0.14 * Math.sin(time * 0.23 + s.phase);
      s.mat.opacity = s.baseOpacity * strength * flicker;
    }
    for (let i = 0; i < this.fogLayers.length; i++) {
      const f = this.fogLayers[i];
      // Bounded drift: cards sway around the arena centre and never wander off in long matches.
      f.mesh.position.x = Math.sin(time * 0.045 + f.phase) * Math.abs(f.driftX) * 80;
      f.mesh.position.z = Math.cos(time * 0.037 + f.phase * 1.3) * Math.abs(f.driftZ) * 80;
      f.mesh.rotation.z += dt * 0.012 * (i % 2 === 0 ? 1 : -1);
      f.mat.opacity = f.baseOpacity * strength * (0.86 + 0.14 * Math.sin(time * 0.17 + f.phase));
    }
    const pos = this.dustPos;
    const phase = this.dustPhase;
    if (!this.dust || !pos || !phase || !this.dustMat) return;
    const n = this.dustCount;
    for (let i = 0; i < n; i++) {
      const ix = i * 3;
      const ph = phase[ix];
      const speed = phase[ix + 1];
      const drift = phase[ix + 2];
      pos[ix] += (drift * 0.16 + Math.sin(time * 0.21 + ph) * 0.07) * dt;
      pos[ix + 1] += Math.sin(time * 0.37 + ph * 1.7) * 0.055 * dt + 0.025 * dt;
      pos[ix + 2] += Math.cos(time * 0.19 + ph) * speed * 0.08 * dt;
      if (pos[ix + 1] > 11.8) pos[ix + 1] = 0.7;
      if (pos[ix + 1] < 0.5) pos[ix + 1] = 11.5;
    }
    (this.dust.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.dustMat.opacity = this.dustBaseOpacity * Math.max(0.25, Math.min(2, cfg.dustMotes)) * (0.85 + 0.15 * Math.sin(time * 0.4 + this.timeOffset));
  }

  dispose(): void {
    for (let i = 0; i < this.shafts.length; i++) {
      const s = this.shafts[i];
      s.mesh.removeFromParent();
      s.mat.dispose();
    }
    this.shafts.length = 0;
    this.shaftGeo.dispose();
    this.shaftTex?.dispose();
    this.shaftTex = null;
    for (let i = 0; i < this.fogLayers.length; i++) {
      const f = this.fogLayers[i];
      f.mesh.removeFromParent();
      f.mat.dispose();
    }
    this.fogLayers.length = 0;
    this.fogGeo?.dispose();
    this.fogGeo = null;
    this.fogTex?.dispose();
    this.fogTex = null;
    if (this.dust) {
      this.dust.removeFromParent();
      this.dust.geometry.dispose();
      this.dust = null;
    }
    this.dustMat?.dispose();
    this.dustMat = null;
    this.dustTex?.dispose();
    this.dustTex = null;
    this.dustPos = null;
    this.dustPhase = null;
  }
}

function makeShaftTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(64, 256);
    for (let y = 0; y < 256; y++) {
      const v = y / 255;
      // Fade gently at both ends, with the strongest haze in the upper-middle beam.
      const vFade = Math.pow(Math.sin(Math.min(1, Math.max(0, v)) * Math.PI), 0.8) * (1 - v * 0.35);
      for (let x = 0; x < 64; x++) {
        const u = x / 63;
        const edge = Math.pow(Math.sin(u * Math.PI), 1.75);
        const core = 0.72 + 0.28 * Math.exp(-Math.pow((u - 0.5) * 3.4, 2));
        const a = Math.max(0, Math.min(1, edge * vFade * core));
        const i = (y * 64 + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 255;
        img.data[i + 2] = 255;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeHeightFogTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Layered soft noise puffs fade out at the card edge so the plane never
    // shows a hard border; alpha controls the height falloff.
    const img = ctx.createImageData(256, 256);
    let seed = 0x51f0c3 >>> 0;
    const rnd = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const puffs: { x: number; y: number; r: number; a: number }[] = [];
    for (let i = 0; i < 26; i++) puffs.push({ x: rnd(), y: rnd(), r: 0.12 + rnd() * 0.22, a: 0.12 + rnd() * 0.2 });
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const u = x / 255;
        const v = y / 255;
        const edge = Math.min(1, Math.min(u, 1 - u) * 7) * Math.min(1, Math.min(v, 1 - v) * 7);
        let a = 0;
        for (let i = 0; i < puffs.length; i++) {
          const p = puffs[i];
          const dx = u - p.x;
          const dy = v - p.y;
          const d2 = (dx * dx + dy * dy) / (p.r * p.r);
          if (d2 < 1) a += (1 - d2) * (1 - d2) * p.a;
        }
        const alpha = Math.max(0, Math.min(1, a * edge));
        const idx = (y * 256 + x) * 4;
        img.data[idx] = 255;
        img.data[idx + 1] = 255;
        img.data[idx + 2] = 255;
        img.data[idx + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeDustTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
