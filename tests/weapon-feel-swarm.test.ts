import { describe, expect, it, beforeEach } from 'vitest';
import { Spring, Spring3, criticalDamping, impulsePeakFactor, makeCriticallyDampedSpring } from '../src/game/springs';
import {
  WeaponRig,
  createRigFrameInput,
  createRigPose,
  createWallClipPose,
  computeWallClipBlock,
  resolveWallClip,
  resolveWallClipTuck,
  wallClipMaxRetract,
  wallClipProbeMax,
  wallClipSafeDistance,
  wallClipWorstOriginZ,
  wallClipZeroReach,
} from '../src/game/weaponRig';
import { TUNING_CONFIG, resetTuning, setTuningValue } from '../shared/tuning';

describe('spring-damper solvers', () => {
  beforeEach(() => {
    resetTuning();
  });

  it('converges to its target without NaN', () => {
    const s = new Spring(140, 18);
    s.setTarget(2.5);
    for (let i = 0; i < 600; i++) s.update(1 / 60);
    expect(Number.isFinite(s.value)).toBe(true);
    expect(s.value).toBeCloseTo(2.5, 3);
    expect(Math.abs(s.velocity)).toBeLessThan(0.01);
  });

  it('is stable and frame-rate independent at 30, 60 and 144 Hz', () => {
    const sample = (fps: number) => {
      const s = new Spring(260, 20);
      s.setTarget(1);
      s.impulse(4);
      for (let i = 0; i < fps * 2; i++) s.update(1 / fps);
      return s.value;
    };
    const v30 = sample(30);
    const v60 = sample(60);
    const v144 = sample(144);
    for (const v of [v30, v60, v144]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeCloseTo(1, 1);
    }
    // Sub-stepping keeps the integrators within a small tolerance of each other.
    expect(Math.abs(v30 - v60)).toBeLessThan(0.03);
    expect(Math.abs(v144 - v60)).toBeLessThan(0.03);
  });

  it('damps faster with higher damping and stays finite with huge impulses', () => {
    const soft = new Spring(120, 4);
    const hard = new Spring(120, 30);
    soft.setTarget(1);
    hard.setTarget(1);
    for (let i = 0; i < 30; i++) {
      soft.update(1 / 60);
      hard.update(1 / 60);
    }
    expect(Math.abs(hard.value - 1)).toBeLessThan(Math.abs(soft.value - 1));
    const wild = new Spring(300, 6);
    wild.impulse(1e9);
    for (let i = 0; i < 10; i++) wild.update(1 / 30);
    expect(Number.isFinite(wild.value)).toBe(true);
    expect(Number.isFinite(wild.velocity)).toBe(true);
  });

  it('handles zero and invalid dt without moving', () => {
    const s = new Spring(100, 10, 1);
    s.setTarget(5);
    s.update(0);
    s.update(-1);
    s.update(Number.NaN);
    expect(s.value).toBe(1);
    expect(s.velocity).toBe(0);
  });

  it('Spring3 updates every axis and can snap/reset allocation-free', () => {
    const s = new Spring3(100, 18);
    s.setTarget(1, -2, 0.5);
    s.impulse(1, 1, 1);
    for (let i = 0; i < 240; i++) s.update(1 / 120);
    expect(s.x.value).toBeCloseTo(1, 2);
    expect(s.y.value).toBeCloseTo(-2, 2);
    expect(s.z.value).toBeCloseTo(0.5, 2);
    s.snap(3, 4, 5);
    expect([s.x.value, s.y.value, s.z.value]).toEqual([3, 4, 5]);
    s.reset();
    expect([s.x.value, s.y.value, s.z.value]).toEqual([0, 0, 0]);
  });

  it('critical damping coefficient and impulse peak math are finite', () => {
    expect(criticalDamping(100)).toBeCloseTo(20, 6);
    expect(criticalDamping(-50)).toBe(0);
    expect(impulsePeakFactor(100, 20)).toBeGreaterThan(0);
    expect(impulsePeakFactor(200, 4)).toBeGreaterThan(impulsePeakFactor(200, 30));
    const s = makeCriticallyDampedSpring(144);
    s.setTarget(1);
    for (let i = 0; i < 240; i++) s.update(1 / 60);
    expect(s.value).toBeCloseTo(1, 3);
  });
});

describe('WeaponRig procedural feel', () => {
  beforeEach(() => {
    resetTuning();
  });

  const stepRig = (rig: WeaponRig, input: ReturnType<typeof createRigFrameInput>, pose: ReturnType<typeof createRigPose>, seconds: number, hz = 60) => {
    const n = Math.round(seconds * hz);
    for (let i = 0; i < n; i++) rig.update(1 / hz, input, pose);
    return pose;
  };

  it('applies visual recoil that settles back to the rest pose, separate from camera kick', () => {
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.weapon = 'pulse';
    stepRig(rig, input, pose, 1);
    const restZ = pose.z;
    const restRotX = pose.rotX;
    rig.addShot('pulse', true);
    const kick = stepRig(rig, input, pose, 0.05);
    // The viewmodel kicks back (toward the camera) immediately after the shot.
    expect(kick.z).toBeGreaterThan(restZ + 0.005);
    expect(Math.abs(kick.rotX - restRotX)).toBeGreaterThan(0.005);
    // Camera recoil is tracked independently and recovers toward zero.
    expect(kick.cameraPitch).toBeGreaterThan(0);
    stepRig(rig, input, pose, 1.4);
    expect(pose.z).toBeCloseTo(restZ, 2);
    expect(pose.rotX).toBeCloseTo(restRotX, 2);
    expect(Math.abs(pose.cameraPitch)).toBeLessThan(0.001);
    expect(pose.bloom).toBeLessThan(0.01);
  });

  it('keeps recoil bounded for sustained automatic fire and differs per weapon', () => {
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.weapon = 'pulse';
    let maxPitch = 0;
    for (let i = 0; i < 200; i++) {
      if (i % 6 === 0) rig.addShot('pulse', true);
      rig.update(1 / 60, input, pose);
      expect(Number.isFinite(pose.z) && Number.isFinite(pose.rotX) && Number.isFinite(pose.cameraPitch)).toBe(true);
      maxPitch = Math.max(maxPitch, pose.cameraPitch);
    }
    expect(maxPitch).toBeGreaterThan(0.001);
    expect(maxPitch).toBeLessThan(0.1);

    rig.reset();
    const sniperRig = new WeaponRig();
    input.weapon = 'sniper';
    stepRig(sniperRig, input, pose, 0.5);
    const before = pose.z;
    sniperRig.addShot('sniper', true);
    stepRig(sniperRig, input, pose, 0.05);
    expect(pose.z - before).toBeGreaterThan(0.03);
  });

  it('smoothly transitions into and out of ADS and hides sway while zoomed', () => {
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.weapon = 'pulse';
    input.zoomed = true;
    rig.update(1 / 60, input, pose);
    expect(pose.ads).toBeGreaterThan(0);
    expect(pose.ads).toBeLessThan(0.5);
    stepRig(rig, input, pose, 0.8);
    expect(pose.ads).toBeGreaterThan(0.96);
    const adsX = pose.x;
    const adsY = pose.y;
    // Weapon-specific ADS anchor from TUNING_CONFIG is used.
    expect(adsX).toBeLessThan(TUNING_CONFIG.weaponRig.baseX);
    expect(adsY).toBeGreaterThan(TUNING_CONFIG.weaponRig.baseY);

    input.zoomed = false;
    stepRig(rig, input, pose, 1.2);
    expect(pose.ads).toBeLessThan(0.03);
    expect(pose.x).toBeCloseTo(TUNING_CONFIG.weaponRig.baseX, 1);
  });

  it('landing inertia dips the viewmodel and returns, scaled by impact speed', () => {
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.weapon = 'pulse';
    stepRig(rig, input, pose, 0.3);
    const restY = pose.y;
    rig.triggerLand(2);
    stepRig(rig, input, pose, 0.05);
    expect(Math.abs(pose.y - restY)).toBeLessThan(0.005); // below the minimum landing speed
    rig.triggerLand(12);
    let minDip = 0;
    let maxY = restY;
    for (let i = 0; i < 90; i++) {
      rig.update(1 / 60, input, pose);
      minDip = Math.min(minDip, pose.landDip);
      maxY = Math.max(maxY, pose.y);
      expect(Number.isFinite(pose.y)).toBe(true);
    }
    expect(minDip).toBeLessThan(-0.02);
    expect(minDip).toBeGreaterThanOrEqual(-TUNING_CONFIG.weaponRig.landingDipMax - 1e-6);
    stepRig(rig, input, pose, 1.2);
    expect(Math.abs(pose.y - restY)).toBeLessThan(0.002);
  });

  it('responds to look input with spring sway and holds stable at 30 Hz and 144 Hz', () => {
    const low = new WeaponRig();
    const high = new WeaponRig();
    const input = createRigFrameInput();
    const poseLow = createRigPose();
    const poseHigh = createRigPose();
    input.weapon = 'sidearm';
    stepRig(low, input, poseLow, 0.5, 60);
    stepRig(high, input, poseHigh, 0.5, 60);
    const restRotY = poseLow.rotY;
    for (let i = 0; i < 20; i++) {
      low.addLook(14, -8);
      high.addLook(14, -8);
    }
    stepRig(low, input, poseLow, 0.08, 30);
    stepRig(high, input, poseHigh, 0.08, 144);
    expect(Number.isFinite(poseLow.rotY)).toBe(true);
    expect(Number.isFinite(poseHigh.rotY)).toBe(true);
    expect(Math.abs(poseLow.rotY - restRotY)).toBeGreaterThan(0.0005);
    expect(Math.sign(poseLow.rotY - restRotY)).toBe(Math.sign(poseHigh.rotY - restRotY));
    // Sway settles back near the base yaw after input stops.
    stepRig(low, input, poseLow, 1.5, 60);
    expect(Math.abs(poseLow.rotY - restRotY)).toBeLessThan(0.005);
  });

  it('wall-clip solver keeps every weapon muzzle behind the wall plane across all distances', () => {
    const rig = TUNING_CONFIG.weaponRig;
    const radius = TUNING_CONFIG.movement.playerRadius;
    const margin = rig.wallClipMargin;
    const reach = [0.29, 0.7, 0.84, 0.86, 0.915, 0.95, 1.21];
    const worstOriginZ = wallClipWorstOriginZ();
    expect(worstOriginZ).toBe(Math.min(rig.baseZ, rig.adsZ));
    for (const r of reach) {
      expect(wallClipZeroReach(r)).toBeGreaterThan(0);
      expect(wallClipProbeMax(r)).toBeGreaterThan(wallClipZeroReach(r));
      expect(wallClipMaxRetract(r)).toBeGreaterThan(0);
      const probeMax = wallClipProbeMax(r);
      const distances = Array.from(new Set([radius, radius + 0.05, radius + 0.2, 0.7, 1.0, 1.3, 1.5, wallClipZeroReach(r), probeMax - 0.01, probeMax, probeMax + 2])).sort((a, b) => a - b);
      let prevBlock = Infinity;
      for (const d of distances) {
        const pose = resolveWallClip(r, d);
        expect(pose.block).toBeGreaterThanOrEqual(0);
        expect(pose.block).toBeLessThanOrEqual(1);
        // Pressure decreases (or stays equal) as the wall gets farther away.
        expect(pose.block).toBeLessThanOrEqual(prevBlock + 1e-12);
        prevBlock = pose.block;
        // Muzzle camera-space Z (more negative = further forward) must be at or
        // behind the wall plane with the configured margin at player clearance.
        const allowedZ = -(Math.max(radius, d) - margin);
        expect(pose.muzzleZ, `reach ${r} at ${d} m: muzzle ${pose.muzzleZ} crosses ${allowedZ}`).toBeGreaterThanOrEqual(allowedZ - 1e-9);
        // The actual (hip) origin with this retraction also stays behind the wall.
        expect(worstOriginZ + pose.retractZ - r).toBe(pose.muzzleZ);
        expect(Number.isFinite(pose.tilt)).toBe(true);
      }
      // Open space / beyond probe range: no retraction or tilt.
      const open = resolveWallClip(r, probeMax + 5);
      expect(open.block).toBe(0);
      expect(open.retractZ).toBe(0);
      expect(open.tilt).toBe(0);
      // At touching clearance the gun is fully tucked and tilted down.
      const touching = resolveWallClipTuck(r, computeWallClipBlock(r, radius), createWallClipPose());
      expect(touching.block).toBeGreaterThan(0.999);
      expect(touching.retractZ).toBeCloseTo(wallClipMaxRetract(r), 6);
      expect(touching.tilt).toBeGreaterThan(0);
    }
    // Longer barrels retract further than the sidearm.
    expect(wallClipMaxRetract(1.21)).toBeGreaterThan(wallClipMaxRetract(0.29));
    // Safe distance keeps the configured margin behind the player's wall clearance.
    expect(wallClipSafeDistance()).toBeCloseTo(radius - margin, 6);
  });

  it('wall-clip solver reuses its output object and reacts to live tuning edits', () => {
    const out = createWallClipPose();
    const first = resolveWallClip(0.915, 0.6, out);
    expect(first).toBe(out);
    expect(out.block).toBeGreaterThan(0);
    expect(setTuningValue('weaponRig.wallClipMargin', 0.1)).toBe(true);
    const second = resolveWallClipTuck(0.915, 1, out);
    expect(second).toBe(out);
    expect(second.retractZ).toBeGreaterThanOrEqual(first.retractZ);
    expect(second.tilt).toBeCloseTo(TUNING_CONFIG.weaponRig.wallClipTilt, 6);
  });

  it('live tuning edits take effect without rebuilding the rig', () => {
    const rig = new WeaponRig();
    const input = createRigFrameInput();
    const pose = createRigPose();
    input.weapon = 'pulse';
    expect(setTuningValue('weaponRig.baseX', 0.4)).toBe(true);
    stepRig(rig, input, pose, 0.5);
    expect(pose.x).toBeGreaterThan(0.37);
    expect(setTuningValue('weaponRig.baseX', 'not-a-number')).toBe(false);
    expect(setTuningValue('does.not.exist', 1)).toBe(false);
  });
});
