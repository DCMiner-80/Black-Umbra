import { describe, expect, it, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
  BallisticSystem,
  getImpactProfile,
  getTracerShape,
  tracerTravelTime,
} from '../src/game/ballistics';
import { TUNING_CONFIG, resetTuning } from '../shared/tuning';

describe('ballistics pure helpers', () => {
  beforeEach(() => resetTuning());

  it('maps weapon impacts to surface materials', () => {
    expect(getImpactProfile('pulse', false).style).toBe('plasma');
    expect(getImpactProfile('sidearm', false).style).toBe('metal');
    expect(getImpactProfile('sniper', false).style).toBe('heavy');
    expect(getImpactProfile('voidblade', false).style).toBe('energy');
    expect(getImpactProfile('shotgun', false).sparks).toBe(9);
    // Player hits are shield impacts, never wall decals.
    const shield = getImpactProfile('pulse', true);
    expect(shield.style).toBe('shield');
    expect(shield.decal).toBe(false);
  });

  it('tracer travel time is positive, finite and faster rounds arrive sooner', () => {
    expect(tracerTravelTime(30, 240)).toBeCloseTo(0.125, 6);
    expect(tracerTravelTime(0, 240)).toBe(0);
    expect(tracerTravelTime(30, 0)).toBeGreaterThan(0);
    expect(tracerTravelTime(30, 300)).toBeLessThan(tracerTravelTime(30, 240));
    expect(Number.isFinite(tracerTravelTime(Number.NaN, -5))).toBe(true);
  });

  it('shapes tracer geometry per style without going negative', () => {
    for (const style of ['beam', 'pulse', 'pellet', 'slug', 'rocket', 'unknown']) {
      const shape = getTracerShape(style, 0.03, 0.9);
      expect(shape.width).toBeGreaterThan(0);
      expect(shape.length).toBeGreaterThan(0);
      expect(Number.isFinite(shape.width) && Number.isFinite(shape.length)).toBe(true);
    }
    expect(getTracerShape('slug', 0.03, 0.9).length).toBeGreaterThan(getTracerShape('pellet', 0.03, 0.9).length);
  });
});

describe('BallisticSystem pooling', () => {
  beforeEach(() => resetTuning());

  function makeSystem() {
    const scene = new THREE.Scene();
    const system = new BallisticSystem(scene);
    return { scene, system };
  }

  it('renders a high-velocity visual tracer and delivers its impact on arrival', () => {
    const { system } = makeSystem();
    const from = new THREE.Vector3(0, 1.5, 0);
    const to = new THREE.Vector3(0, 1.5, -18);
    const dir = new THREE.Vector3(0, 0, -1);
    system.onShot('pulse', '#7df9ff', from, to, dir, false, true);
    expect(system.stats.activeTracers).toBe(1);
    expect(system.stats.activeShells).toBe(0); // pulse has no brass casing
    // Server-authoritative wall impact spark/decal is scheduled, not instant.
    expect(system.stats.activeSparks).toBe(0);
    expect(system.stats.activeDecals).toBe(0);
    // Halfway there: still in flight.
    system.update(tracerTravelTime(18, TUNING_CONFIG.weapons.pulse.tracerSpeed) * 0.5);
    expect(system.stats.activeTracers).toBe(1);
    expect(system.stats.activeDecals).toBe(0);
    // Just after arrival the pooled sparks and decal exist. After the linger
    // window the tracer slot is recycled while the decal remains.
    for (let i = 0; i < 5; i++) system.update(1 / 60);
    expect(system.stats.activeSparks).toBeGreaterThan(0);
    expect(system.stats.activeDecals).toBe(1);
    for (let i = 0; i < 10; i++) system.update(1 / 60);
    expect(system.stats.activeTracers).toBe(0);
    expect(system.stats.activeDecals).toBe(1);
    system.dispose();
  });

  it('uses no wall decal for entity hits and ejects pooled casings for ballistic weapons', () => {
    const { system } = makeSystem();
    const from = new THREE.Vector3(1, 1.6, 0);
    const to = new THREE.Vector3(1, 1.2, -12);
    const dir = new THREE.Vector3(0, -0.03, -1).normalize();
    system.onShot('sidearm', '#ffd166', from, to, dir, true, true);
    expect(system.stats.activeShells).toBe(1);
    for (let i = 0; i < 5; i++) system.update(1 / 60);
    expect(system.stats.activeDecals).toBe(0);
    expect(system.stats.activeSparks).toBeGreaterThan(0);
    expect(system.stats.activeShells).toBe(1);
    system.dispose();
  });

  it('never exceeds pool capacity under a chaotic firefight and recycles slots', () => {
    const { system } = makeSystem();
    const from = new THREE.Vector3(0, 1.6, 0);
    const dir = new THREE.Vector3(0.1, 0, -1).normalize();
    const weapons = ['pulse', 'sidearm', 'shotgun', 'pulse', 'sidearm'] as const;
    for (let burst = 0; burst < 40; burst++) {
      for (const w of weapons) {
        const to = new THREE.Vector3((Math.random() - 0.5) * 20, 1.4, -14 - Math.random() * 8);
        system.onShot(w, '#7df9ff', from, to, dir, burst % 3 === 0, burst % 2 === 0);
        system.update(1 / 120);
        const s = system.stats;
        expect(s.activeTracers).toBeLessThanOrEqual(s.maxTracers);
        expect(s.activeShells).toBeLessThanOrEqual(s.maxShells);
        expect(s.activeDecals).toBeLessThanOrEqual(s.maxDecals);
        expect(s.activeSparks).toBeLessThanOrEqual(s.maxSparks);
      }
    }
    // Let every effect expire; all slots must return to the pool.
    for (let i = 0; i < 2400; i++) system.update(1 / 60);
    const end = system.stats;
    expect(end.activeTracers).toBe(0);
    expect(end.activeShells).toBe(0);
    expect(end.activeDecals).toBe(0);
    expect(end.activeSparks).toBe(0);
    system.dispose();
  });

  it('skips physical-projectile weapons (drawn from snapshots) and blade swings', () => {
    const { system } = makeSystem();
    const from = new THREE.Vector3(0, 1.6, 0);
    const to = new THREE.Vector3(0, 1.5, -10);
    const dir = new THREE.Vector3(0, 0, -1);
    system.onShot('sniper', '#b388ff', from, to, dir, false, true);
    system.onShot('rocket', '#ff5d5d', from, to, dir, false, true);
    system.onShot('voidblade', '#c77dff', from, to, dir, false, true);
    expect(system.stats.activeTracers).toBe(0);
    expect(system.stats.activeShells).toBe(0);
    system.dispose();
  });

  it('clear() recycles everything and dispose() is idempotent', () => {
    const { scene, system } = makeSystem();
    const from = new THREE.Vector3(0, 1.6, 0);
    const to = new THREE.Vector3(0, 1.4, -9);
    system.onShot('sidearm', '#ffd166', from, to, new THREE.Vector3(0, 0, -1), false, true);
    for (let i = 0; i < 12; i++) system.update(1 / 60);
    expect(system.stats.activeShells + system.stats.activeDecals).toBeGreaterThan(0);
    system.clear();
    const s = system.stats;
    expect(s.activeTracers + s.activeShells + s.activeDecals + s.activeSparks).toBe(0);
    system.dispose();
    system.dispose();
    expect(scene.children.includes(system.root)).toBe(false);
  });
});
