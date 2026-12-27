import * as THREE from 'three';
import type { MapTheme, Quality } from '../../../shared/types';
import { TUNING_CONFIG } from '../../../shared/tuning';
import { resolveRenderProfile } from './renderQuality';

interface ShaftView {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  baseOpacity: number;
  phase: number;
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
  private dust: THREE.Points | null = null;
  private dustPos: Float32Array | null = null;
  private dustPhase: Float32Array | null = null;
  private dustMat: THREE.PointsMaterial | null = null;
  private dustTex: THREE.CanvasTexture | null = null;
  private dustCount = 0;
  private dustBaseOpacity = 0;
  private readonly timeOffset: number;

  constructor(parent: THREE.Object3D, theme: MapTheme, quality: Quality, halfSize: number) {
    this.timeOffset = theme === 'frost' ? 1.3 : theme === 'citadel' ? 2.1 : theme === 'harbor' ? 1.7 : 0.4;
    const profile = resolveRenderProfile(quality);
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
    const high = quality === 'high';
    const count = profile.volumetricShafts;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const lane = Math.floor(i / 2);
      const x = side * (halfSize * (0.34 + lane * 0.24));
      const z = -halfSize * (0.58 + (i % 3) * 0.08) + side * 2.5;
      const w = high ? 11 + lane * 3 : 13;
      const h = high ? 28 + lane * 4 : 26;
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
      const baseOpacity = (i % 3 === 2 ? 0.055 : 0.085) * (0.65 + strength * 0.55);
      this.shafts.push({ mesh, mat, baseOpacity, phase: i * 1.71 + this.timeOffset });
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
