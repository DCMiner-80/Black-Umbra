// Procedural first-person weapon rig: spring-driven sway, bob, strafe roll,
// jump/landing inertia, ADS zoom, reload and multi-stage recoil.
// All motion lives here as plain numbers so it can be unit tested in Node and
// copied onto the Three.js view group by the engine without allocations.

import type { WeaponId } from '../../shared/types';
import { TUNING_CONFIG } from '../../shared/tuning';
import { Spring, impulsePeakFactor } from './springs';

export interface RigFrameInput {
  weapon: WeaponId;
  zoomed: boolean;
  reloading: boolean;
  /** 0..1 bell curve for the reload animation. */
  reloadAmount: number;
  moving: boolean;
  crouching: boolean;
  /** True while tactical sprint is active (lowers and cants the weapon). */
  sprinting: boolean;
  strafe: number;
  onGround: boolean;
  vy: number;
  /** Horizontal speed used to scale head bob. */
  speed: number;
  inVehicle: boolean;
  alive: boolean;
  /** True while the sniper scope overlay hides the viewmodel. */
  scoped: boolean;
  ended: boolean;
}

export interface RigPose {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  ads: number;
  cameraPitch: number;
  cameraYaw: number;
  bloom: number;
  landDip: number;
  bobPhase: number;
  movingBob: number;
  strafeRoll: number;
  /** 0..1 smoothed sprint carry pose weight. */
  sprint: number;
}

/** Returns a fresh, reusable frame input with safe defaults. */
export function createRigFrameInput(): RigFrameInput {
  return {
    weapon: 'pulse',
    zoomed: false,
    reloading: false,
    reloadAmount: 0,
    moving: false,
    crouching: false,
    sprinting: false,
    strafe: 0,
    onGround: true,
    vy: 0,
    speed: 0,
    inVehicle: false,
    alive: true,
    scoped: false,
    ended: false,
  };
}

/** Returns a fresh, reusable pose output. */
export function createRigPose(): RigPose {
  return {
    x: 0,
    y: 0,
    z: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
    ads: 0,
    cameraPitch: 0,
    cameraYaw: 0,
    bloom: 0,
    landDip: 0,
    bobPhase: 0,
    movingBob: 0,
    strafeRoll: 0,
    sprint: 0,
  };
}

export class WeaponRig {
  private readonly swayX = new Spring(140, 17);
  private readonly swayY = new Spring(140, 17);
  private readonly bobX = new Spring(120, 15);
  private readonly bobY = new Spring(120, 15);
  private readonly strafeRoll = new Spring(120, 16);
  private readonly landDip = new Spring(190, 22);
  private readonly jumpTilt = new Spring(110, 15);
  private readonly reloadSpring = new Spring(150, 18);
  private readonly ads = new Spring(160, 34);
  private readonly sprintBlend = new Spring(170, 25);
  private readonly visualZ = new Spring(240, 22);
  private readonly visualPitch = new Spring(240, 22);
  private readonly visualYaw = new Spring(240, 22);
  private readonly cameraPitchSpring = new Spring(120, 18);
  private readonly cameraYawSpring = new Spring(120, 18);

  private bobPhase = 0;
  private bobAmount = 0;
  private bloom = 0;
  private shotParity = 1;
  private kickAge = 0;
  private breathPhase = 0;
  private weapon: WeaponId = 'pulse';
  private disposed = false;

  get currentWeapon(): WeaponId {
    return this.weapon;
  }

  get currentBobPhase(): number {
    return this.bobPhase;
  }

  get recoilBloom(): number {
    return this.bloom;
  }

  /** Feed pointer movement (pixels) into the look sway springs. */
  addLook(dx: number, dy: number): void {
    const rig = TUNING_CONFIG.weaponRig;
    // Scale pixel motion into a spring impulse. ~0.00075 gives a readable but subtle lag.
    const ix = clampNum(-dx * rig.lookSwayScaleX * 10, -rig.swayMaxX * 0.05, rig.swayMaxX * 0.05);
    const iy = clampNum(-dy * rig.lookSwayScaleY * 10, -rig.swayMaxY * 0.06, rig.swayMaxY * 0.06);
    this.swayX.impulse(ix);
    this.swayY.impulse(iy);
  }

  /** Multi-stage recoil. Visual viewmodel kick is separate from camera/spread recoil. */
  addShot(weapon: WeaponId, local: boolean): void {
    const wt = TUNING_CONFIG.weapons[weapon];
    if (!wt) return;
    // Visual stage: short, sharp spring impulse that settles back to zero.
    const zFactor = impulsePeakFactor(wt.recoilStiffness, wt.recoilDamping);
    const zVel = zFactor > 1e-5 ? wt.visualKickZ / zFactor : wt.visualKickZ * 30;
    this.visualZ.impulse(zVel);
    const pitchVel = zFactor > 1e-5 ? wt.visualKickPitch / zFactor : wt.visualKickPitch * 30;
    this.visualPitch.impulse(pitchVel);
    // A small alternating yaw keeps bursts from looking like a single repeated pose.
    this.shotParity = -this.shotParity;
    this.visualYaw.impulse(this.shotParity * (zFactor > 1e-5 ? wt.visualKickYaw / zFactor : wt.visualKickYaw * 30));

    // Camera stage: real aim kick that recovers to zero, so hip-fire blooms without walking the aim off target.
    // Stiffness/damping are derived from the weapon's exposed recoil tuning so they stay live-editable.
    if (local) {
      const kPitch = Math.max(30, wt.recoilStiffness * 0.42);
      const dPitch = Math.max(6, wt.recoilDamping * 0.9);
      this.cameraPitchSpring.setParams(kPitch, dPitch);
      this.cameraYawSpring.setParams(kPitch, dPitch);
      const pFactor = Math.max(0.012, impulsePeakFactor(kPitch, dPitch));
      this.cameraPitchSpring.impulse(Math.min(0.2, wt.cameraPitchKick / pFactor));
      this.cameraYawSpring.impulse((this.shotParity * Math.min(0.12, wt.cameraYawKick)) / pFactor);
      this.bloom = Math.min(1, this.bloom + wt.spreadBloom * 28);
    }
    this.kickAge = 0;
  }

  /** Trigger the landing inertia dip. landingSpeed is the downward impact speed (m/s). */
  triggerLand(landingSpeed: number): void {
    const move = TUNING_CONFIG.movement;
    const rig = TUNING_CONFIG.weaponRig;
    if (!move.landingDip) return;
    const speed = Math.max(0, Math.min(30, landingSpeed || 0));
    if (speed < move.landingDipMinSpeed) return;
    const gain = Math.min(rig.landingDipGain, 0.2);
    // Downward impulse creates a knee/camera dip that springs back up.
    this.landDip.impulse(-Math.min(rig.landingDipMax, speed * gain) * 34);
  }

  /** Directly pulse a landing dip (for example after sliding off a drop). */
  triggerDip(strength = 1): void {
    const rig = TUNING_CONFIG.weaponRig;
    this.landDip.impulse(-rig.landingDipMax * strength * 34);
  }

  /** Reset all state (respawn, weapon change, teleport). */
  reset(): void {
    this.swayX.reset();
    this.swayY.reset();
    this.bobX.reset();
    this.bobY.reset();
    this.strafeRoll.reset();
    this.landDip.reset();
    this.jumpTilt.reset();
    this.reloadSpring.reset();
    this.ads.snap(0);
    this.sprintBlend.snap(0);
    this.visualZ.reset();
    this.visualPitch.reset();
    this.visualYaw.reset();
    this.cameraPitchSpring.reset();
    this.cameraYawSpring.reset();
    this.bobPhase = 0;
    this.bobAmount = 0;
    this.bloom = 0;
    this.kickAge = 0;
  }

  /** Clear only the camera aim-kick springs (e.g. after respawn). */
  resetCameraKick(): void {
    this.cameraPitchSpring.reset();
    this.cameraYawSpring.reset();
    this.bloom = 0;
  }

  private syncParams(): void {
    const r = TUNING_CONFIG.weaponRig;
    this.swayX.setParams(r.swayStiffness, r.swayDamping);
    this.swayY.setParams(r.swayStiffness, r.swayDamping);
    this.bobX.setParams(r.bobStiffness, r.bobDamping);
    this.bobY.setParams(r.bobStiffness, r.bobDamping);
    this.strafeRoll.setParams(r.strafeRollStiffness, r.strafeRollDamping);
    this.landDip.setParams(r.landingDipStiffness, r.landingDipDamping);
    this.jumpTilt.setParams(r.jumpTiltStiffness, r.jumpTiltDamping);
    this.reloadSpring.setParams(r.reloadStiffness, r.reloadDamping);

    const wt = TUNING_CONFIG.weapons[this.weapon];
    if (wt) {
      const rk = Math.max(20, wt.recoilStiffness);
      const rd = Math.max(2, wt.recoilDamping);
      const vf = Math.max(20, wt.zoomStiffness);
      this.ads.setParams(vf, 2 * Math.sqrt(vf) * 0.94);
      this.visualZ.setParams(rk, rd);
      this.visualPitch.setParams(rk, rd);
      this.visualYaw.setParams(rk, rd * 1.08);
    } else {
      this.ads.setParams(160, 34);
    }
  }

  /**
   * Advance all springs and compose the viewmodel pose into `out` (reused).
   * `dt` is clamped to keep a paused/resumed tab from exploding the springs.
   */
  update(dt: number, input: RigFrameInput, out: RigPose): RigPose {
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    this.weapon = input.weapon;
    this.syncParams();
    const r = TUNING_CONFIG.weaponRig;
    const wt = TUNING_CONFIG.weapons[input.weapon];

    // ADS transition uses the weapon's zoom stiffness while looking through the optic.
    const adsTarget = input.zoomed && input.alive && !input.inVehicle ? 1 : 0;
    this.ads.setTarget(adsTarget);

    // Look sway relaxes back to center.
    this.swayX.setTarget(0);
    this.swayY.setTarget(0);
    this.swayX.update(step);
    this.swayY.update(step);
    const swayXv = clampNum(this.swayX.value, -r.swayMaxX * 0.001, r.swayMaxX * 0.001);
    const swayYv = clampNum(this.swayY.value, -r.swayMaxY * 0.0012, r.swayMaxY * 0.0012);

    // Stride bob. Weight scales with speed; crouching and sliding keep a lower profile.
    const canBob = input.moving && input.onGround && input.alive && !input.inVehicle;
    const targetBob = canBob ? (input.crouching ? 0.62 : 1) : 0;
    this.bobAmount += (targetBob - this.bobAmount) * Math.min(1, step * 9);
    if (canBob) {
      const rate = input.crouching ? 7.6 : 10.6;
      this.bobPhase += step * rate * (0.75 + Math.min(1, Math.max(0, input.speed) / 9) * 0.25);
    }
    const bobTargetX = Math.cos(this.bobPhase) * r.bobAmplitudeX * this.bobAmount;
    const bobTargetY = Math.sin(this.bobPhase * 2) * r.bobAmplitudeY * this.bobAmount;
    this.bobX.setTarget(bobTargetX);
    this.bobY.setTarget(bobTargetY);
    this.bobX.update(step);
    this.bobY.update(step);

    // Strafe roll: lean the weapon into lateral motion, softer while aiming.
    const strafeTarget = -clampNum(input.strafe, -1, 1) * r.strafeRoll * (1 - this.ads.value * 0.78)
      + Math.cos(this.bobPhase) * 0.0045 * this.bobAmount;
    this.strafeRoll.setTarget(strafeTarget);
    this.strafeRoll.update(step);

    // Jump tilt: barrel drifts up while rising, settles on the way down.
    const jumpTarget = !input.onGround && input.alive && !input.inVehicle
      ? clampNum(input.vy / 9, -1, 1) * r.jumpTilt * (1 - this.ads.value * 0.6)
      : 0;
    this.jumpTilt.setTarget(jumpTarget);
    this.jumpTilt.update(step);

    // Reload bell.
    this.reloadSpring.setTarget(clampNum(input.reloadAmount, 0, 1.15));
    this.reloadSpring.update(step);

    // Landing dip spring always returns to zero.
    this.landDip.setTarget(0);
    this.landDip.update(step);
    const landDip = clampNum(this.landDip.value, -r.landingDipMax, r.landingDipMax * 0.4);

    // ADS position spring runs after its target is set.
    this.ads.update(step);
    const ads = clampNum(this.ads.value, 0, 1);

    // Subtle breathing: slow figure-eight drift, mostly damped while aiming.
    if (input.alive && !input.inVehicle && !input.ended) {
      this.breathPhase = (this.breathPhase + step * (input.sprinting ? 2.4 : 1.3)) % (Math.PI * 200);
    }
    const breathDamp = input.alive && !input.inVehicle ? (1 - ads * 0.74) : 0;
    const breathX = Math.sin(this.breathPhase) * 0.0016 * breathDamp;
    const breathY = Math.sin(this.breathPhase * 0.5 + 0.7) * 0.0014 * breathDamp;

    // Sprint carry pose: spring in while tactical sprint is active, snap out
    // smoothly when firing/aiming stops it. No allocations in this hot path.
    const sprintTarget = input.sprinting && input.alive && !input.inVehicle && !input.zoomed ? 1 : 0;
    this.sprintBlend.setTarget(sprintTarget);
    this.sprintBlend.update(step);
    const sprintWeight = clampNum(this.sprintBlend.value, 0, 1) * (1 - ads * 0.85);
    const sprint = sprintWeight * Math.max(0, TUNING_CONFIG.movement.sprint.weaponLower);

    // Visual recoil springs return to zero.
    this.visualZ.setTarget(0);
    this.visualPitch.setTarget(0);
    this.visualYaw.setTarget(0);
    this.visualZ.update(step);
    this.visualPitch.update(step);
    this.visualYaw.update(step);

    // Camera recoil springs recover fully. Clamp the peak so sustained fire never flips the view.
    this.cameraPitchSpring.setTarget(0);
    this.cameraYawSpring.setTarget(0);
    this.cameraPitchSpring.update(step);
    this.cameraYawSpring.update(step);
    const maxKick = TUNING_CONFIG.weapons[input.weapon]?.cameraPitchKick
      ? Math.max(0.06, TUNING_CONFIG.weapons[input.weapon].cameraPitchKick * 4)
      : 0.18;
    if (this.cameraPitchSpring.value > maxKick) {
      this.cameraPitchSpring.value = maxKick;
      this.cameraPitchSpring.velocity = Math.min(0, this.cameraPitchSpring.velocity);
    }
    if (this.cameraPitchSpring.value < -maxKick * 0.3) {
      this.cameraPitchSpring.value = -maxKick * 0.3;
      this.cameraPitchSpring.velocity = Math.max(0, this.cameraPitchSpring.velocity);
    }
    const maxYaw = Math.max(0.04, (TUNING_CONFIG.weapons[input.weapon]?.cameraYawKick ?? 0.01) * 4);
    const camYaw = clampNum(this.cameraYawSpring.value, -maxYaw, maxYaw);
    if (this.cameraYawSpring.value !== camYaw) {
      this.cameraYawSpring.value = camYaw;
      this.cameraYawSpring.velocity = 0;
    }

    this.kickAge += step;
    // Bloom decays smoothly after the last shot.
    const recover = 5.5 + (wt?.cameraPitchKick ?? 0.004) * 80;
    this.bloom *= Math.exp(-recover * step);
    if (this.bloom < 0.001) this.bloom = 0;

    // Compose viewmodel transform. ADS anchors come straight from live tuning;
    // sidearm/shotgun sit slightly higher so their iron sights clear the HUD.
    const adsX = r.adsX;
    const adsY = r.adsY + (input.weapon === 'sidearm' ? 0.03 : 0.01);
    const adsZ = r.adsZ;
    const swayScale = 1 - ads * 0.7;
    const bobScale = 1 - ads * 0.82;
    const reload = this.reloadSpring.value;
    const zKick = clampNum(this.visualZ.value, -0.03, 0.3);
    const pKick = clampNum(this.visualPitch.value, -0.06, 0.32);
    const yKick = clampNum(this.visualYaw.value, -0.2, 0.2);

    out.ads = ads;
    out.x = r.baseX + (adsX - r.baseX) * ads
      + swayXv * swayScale
      + this.bobX.value * bobScale
      + sprint * 0.028
      + breathX;
    out.y = r.baseY + (adsY - r.baseY) * ads
      - reload * 0.2
      - Math.abs(swayYv) * swayScale
      + this.bobY.value * bobScale
      + landDip * 0.6
      + this.jumpTilt.value * 0.8
      - sprint * 0.09
      + breathY;
    out.z = r.baseZ + (adsZ - r.baseZ) * ads
      + Math.max(0, zKick)
      + landDip * 0.2
      + sprint * 0.035;
    out.rotX = -swayYv * swayScale
      + pKick
      - reload * 0.62
      - this.jumpTilt.value
      - sprint * 0.36;
    out.rotY = r.baseYaw * (1 - ads * 0.85)
      - swayXv * 0.85 * swayScale
      + yKick
      + sprint * 0.16;
    out.rotZ = reload * 0.5
      + this.strafeRoll.value * (1 - ads * 0.35)
      + landDip * 0.5
      + sprint * 0.18;
    out.cameraPitch = this.cameraPitchSpring.value;
    out.cameraYaw = this.cameraYawSpring.value;
    out.bloom = this.bloom;
    out.landDip = landDip;
    out.bobPhase = this.bobPhase;
    out.movingBob = this.bobAmount;
    out.strafeRoll = this.strafeRoll.value;
    out.sprint = sprintWeight;
    return out;
  }

  dispose(): void {
    this.disposed = true;
    this.reset();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}

// ---------------------------------------------------------------------------
// Viewmodel wall-clip solver
// ---------------------------------------------------------------------------

/** Resolved wall-clip pose for the first-person viewmodel. */
export interface WallClipPose {
  /** 0..1 smoothed wall pressure (1 = touching a wall at player clearance). */
  block: number;
  /** Z retraction added to the viewmodel origin (positive pulls toward the camera). */
  retractZ: number;
  /** Downward pitch in radians applied at full block. */
  tilt: number;
  /** Conservative muzzle camera-space Z at this block (more negative = further forward). */
  muzzleZ: number;
  /** Forward probe distance at which clipping would start with no retraction. */
  probeMax: number;
}

export function createWallClipPose(): WallClipPose {
  return { block: 0, retractZ: 0, tilt: 0, muzzleZ: 0, probeMax: 0 };
}

/** Forward-most viewmodel origin in camera space (hip is more forward than ADS). */
export function wallClipWorstOriginZ(): number {
  const rig = TUNING_CONFIG.weaponRig;
  return Math.min(rig.baseZ, rig.adsZ);
}

/** Allowed muzzle distance at minimum player wall clearance, keeping a safety margin. */
export function wallClipSafeDistance(): number {
  const rig = TUNING_CONFIG.weaponRig;
  return Math.max(0.02, TUNING_CONFIG.movement.playerRadius - Math.max(0, rig.wallClipMargin));
}

/** Muzzle distance from the camera with zero retraction (worst-case origin + weapon reach). */
export function wallClipZeroReach(reach: number): number {
  return Math.max(0, reach) - wallClipWorstOriginZ();
}

/** Forward distance the wall probe must cover before the muzzle would touch a wall. */
export function wallClipProbeMax(reach: number): number {
  const rig = TUNING_CONFIG.weaponRig;
  return wallClipZeroReach(reach) + Math.max(0, rig.wallClipMargin) + Math.max(0, rig.wallClipProbeLead);
}

/** Maximum Z retraction needed to keep the muzzle behind a wall at player clearance. */
export function wallClipMaxRetract(reach: number): number {
  return Math.max(0, wallClipZeroReach(reach) - wallClipSafeDistance());
}

/**
 * Map a forward wall distance to wall pressure 0..1. Pressure reaches 1 before
 * the player can geometrically touch the wall, so the smoothed response can
 * never lag behind collision clearance.
 */
export function computeWallClipBlock(reach: number, wallDist: number): number {
  const probeMax = wallClipProbeMax(reach);
  if (!Number.isFinite(wallDist) || wallDist >= probeMax) return 0;
  const radius = Math.max(0.02, TUNING_CONFIG.movement.playerRadius);
  const denom = Math.max(1e-4, probeMax - radius);
  return clampNum((probeMax - wallDist) / denom, 0, 1);
}

/** Resolve the retract/tilt pose for an already smoothed block value (allocation-free with out). */
export function resolveWallClipTuck(reach: number, block: number, out: WallClipPose): WallClipPose {
  const b = clampNum(block, 0, 1);
  const r = Math.max(0, reach);
  const retractZ = b * wallClipMaxRetract(r);
  out.block = b;
  out.retractZ = retractZ;
  out.tilt = b * Math.max(0, TUNING_CONFIG.weaponRig.wallClipTilt);
  out.probeMax = wallClipProbeMax(r);
  out.muzzleZ = wallClipWorstOriginZ() + retractZ - r;
  return out;
}

/** Convenience solver for tests and tools: compute pressure and pose from a wall distance. */
export function resolveWallClip(reach: number, wallDist: number, out?: WallClipPose): WallClipPose {
  const target = out ?? createWallClipPose();
  return resolveWallClipTuck(reach, computeWallClipBlock(reach, wallDist), target);
}

function clampNum(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < lo ? lo : v > hi ? hi : v;
}
