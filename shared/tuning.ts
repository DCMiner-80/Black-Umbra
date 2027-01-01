// Central tuning surface for gameplay, movement, weapon feel, rendering and audio.
// Every value here is live-readable. Use setTuningValue(path, value) to tweak
// values at runtime (for example from the browser console) without a rebuild.

export type BallisticDelivery = 'hitscan' | 'projectile';

export interface WeaponTuning {
  /** How the server resolves the shot. */
  delivery: BallisticDelivery;
  /** Physical projectile speed in m/s when delivery is 'projectile'. */
  projectileSpeed: number;
  /** Collision radius of the physical projectile in metres. */
  projectileRadius: number;
  /** High-velocity visual tracer speed in m/s. */
  tracerSpeed: number;
  /** Visual style of the round in flight. */
  tracerStyle: 'beam' | 'pulse' | 'pellet' | 'slug' | 'rocket' | 'blade';
  /** Recoil applied to the camera per shot (radians). */
  cameraPitchKick: number;
  cameraYawKick: number;
  /** Visual viewmodel kick (metres / radians). */
  visualKickZ: number;
  visualKickPitch: number;
  visualKickYaw: number;
  /** Random cone bloom added to the next shot (radians). */
  spreadBloom: number;
  /** Spread multiplier while airborne. Halo hip-fire stays crisp, so this is close to 1. */
  airSpreadMultiplier: number;
  /** Eject a shell casing on every shot. */
  shellEject: boolean;
  /** Surface impact style for decals and sparks. */
  impactStyle: 'plasma' | 'metal' | 'energy' | 'heavy';
  /** Aim-down-sights zoom FOV in degrees (live-tunable per weapon). */
  zoomFov: number;
  /** Zoom transition spring stiffness. */
  zoomStiffness: number;
  /** Recoil spring stiffness and damping for the viewmodel. */
  recoilStiffness: number;
  recoilDamping: number;
}

export interface WeaponRigTuning {
  swayStiffness: number;
  swayDamping: number;
  swayMaxX: number;
  swayMaxY: number;
  lookSwayScaleX: number;
  lookSwayScaleY: number;
  bobStiffness: number;
  bobDamping: number;
  bobAmplitudeX: number;
  bobAmplitudeY: number;
  strafeRoll: number;
  strafeRollStiffness: number;
  strafeRollDamping: number;
  landingDipStiffness: number;
  landingDipDamping: number;
  landingDipGain: number;
  landingDipMax: number;
  jumpTilt: number;
  jumpTiltStiffness: number;
  jumpTiltDamping: number;
  reloadStiffness: number;
  reloadDamping: number;
  zoomStiffness: number;
  zoomDamping: number;
  /** Base viewmodel anchor in camera space. */
  baseX: number;
  baseY: number;
  baseZ: number;
  baseYaw: number;
  /** Anchor offset while aiming down sights. */
  adsX: number;
  adsY: number;
  adsZ: number;
  /** ADS FOV in degrees used when weapon zoomFov is missing. */
  defaultZoomFov: number;
  /** Tracer travel presentation (visual projectile pool sizes). */
  /** Extra clearance kept between the muzzle and a wall when retracting the viewmodel. */
  wallClipMargin: number;
  /** Downward pitch (radians) applied while the viewmodel is fully tucked at a wall. */
  wallClipTilt: number;
  /** How far beyond the muzzle the wall probe looks, in metres. */
  wallClipProbeLead: number;
  maxTracers: number;
  maxShells: number;
  maxDecals: number;
  shellLife: number;
  decalLife: number;
}

export interface MovementTuning {
  walkSpeed: number;
  crouchSpeed: number;
  gravity: number;
  jumpSpeed: number;
  /** 0..1 share of ground acceleration kept while airborne. */
  airControl: number;
  maxAirSpeed: number;
  groundAcceleration: number;
  groundFriction: number;
  airAcceleration: number;
  playerRadius: number;
  playerHeight: number;
  playerEye: number;
  crouchEye: number;
  infectedSpeedMultiplier: number;
  ballSpeedMultiplier: number;
  flagSpeedMultiplier: number;
  /** Landing camera dip is driven by a spring in the engine. */
  landingDip: boolean;
  landingDipGain: number;
  landingDipMax: number;
  landingDipMinSpeed: number;
  sprint: {
    enabled: boolean;
    /** Forward ground speed once tactical sprint has wound up. */
    speed: number;
    /** Time holding forward before sprint speed engages (seconds). */
    windup: number;
    /** Extra field of view while sprinting (degrees). */
    fovKick: number;
    /** Scales the lowered sprint weapon carry pose (1 = full). */
    weaponLower: number;
  };
  slide: {
    enabled: boolean;
    /** Minimum horizontal speed needed to start a crouch slide. */
    minSpeed: number;
    /** Impulse multiplier applied to current horizontal speed. */
    boost: number;
    /** Extra acceleration down a slope (degrees are derived from support height). */
    slopeGravity: number;
    friction: number;
    maxTime: number;
    minExitSpeed: number;
    cooldown: number;
    crouchHeight: number;
  };
  mantle: {
    enabled: boolean;
    minHeight: number;
    maxHeight: number;
    /** Forward probe distance beyond the player radius. */
    reach: number;
    duration: number;
    cooldown: number;
    /** Minimum dot(forward, wishDirection) needed to auto-clamber. */
    forwardMinDot: number;
  };
  /** Inputs are simulated in fixed sub-steps to keep prediction and server ticks close. */
  fixedStep: number;
  maxSubSteps: number;
}

export interface ShieldTuning {
  maxShield: number;
  maxHealth: number;
  rechargeDelayMs: number;
  rechargeRate: number;
  overshieldExtra: number;
  overshieldDurationMs: number;
  spawnProtectionMs: number;
  respawnMs: number;
  hitFlareDuration: number;
  breakPopDuration: number;
  hitPauseMs: number;
  rechargeSoundThreshold: number;
}

export interface PostFXTuning {
  exposure: number;
  bloom: { strength: number; radius: number; threshold: number };
  grade: { grain: number; vignette: number; chroma: number; contrast: number; saturation: number; gradeAmount: number };
  ssao: { enabledHigh: boolean; radius: number; thickness: number; intensity: number; samples: number };
  ssr: { enabledHigh: boolean; opacity: number; maxDistance: number; blur: boolean; resolutionScale: number };
  volumetricFog: { enabledHigh: boolean; densityScale: number; height: number; strength: number; dustMotes: number };
  cameraPunch: { enabled: boolean; maxStrength: number; decay: number };
  emp: { duration: number; distortion: number; chroma: number; contrast: number };
  shieldFlare: { intensity: number; breakFlash: number; rechargeGlow: number };
  /** Ultra (GPU Showcase) multipliers layered over the base filmic settings. */
  ultra: {
    bloomStrength: number;
    bloomRadius: number;
    bloomThreshold: number;
    lensFlare: number;
    anamorphic: number;
    radialBlur: number;
    vignette: number;
  };
  toneMapping: 'aces';
}

export interface PBRTuning {
  envIntensity: number;
  metalEnvIntensity: number;
  armorMetalness: number;
  armorRoughness: number;
  visorMetalness: number;
  visorRoughness: number;
  concreteRoughness: number;
  bounceLightIntensity: number;
  dynamicLightScale: number;
  contactShadowOpacity: number;
  shadowBias: number;
  shadowNormalBias: number;
  shadowMapSizeHigh: number;
  shadowMapSizeUltra: number;
  shadowMapSizeMedium: number;
  shadowMapSizeLow: number;
}

export interface GrenadeTuning {
  /** Frag grenades carried on spawn. Right mouse button quick-throws these. */
  startingFrags: number;
  /** Plasma grenades carried on spawn (thrown with G). */
  startingPlasmas: number;
  maxFrags: number;
  maxPlasmas: number;
  /** Minimum time between grenade throws per player. */
  throwCooldownMs: number;
}

export interface AudioTuning {
  occlusion: {
    /** Raycasts are throttled to this interval per emitter. */
    rayIntervalMs: number;
    cacheTtlMs: number;
    maxDistance: number;
    openCutoffHz: number;
    occludedCutoffHz: number;
    occludedVolume: number;
    /** Low-pass cutoff range for the close-range "in the open" blend. */
    minCutoffHz: number;
    maxCutoffHz: number;
    filterQ: number;
  };
  reverb: {
    rayIntervalMs: number;
    corridorWet: number;
    openWet: number;
    corridorDecay: number;
    openDecay: number;
    corridorCutoffHz: number;
    openCutoffHz: number;
    maxRays: number;
    /** Blend speed for reverb parameter changes (per second). */
    blendSpeed: number;
  };
  whiz: {
    enabled: boolean;
    radius: number;
    minSpeed: number;
    plasmaRadiusMultiplier: number;
    crackGain: number;
    sizzleGain: number;
    lowpassHz: number;
    cooldownMs: number;
  };
  maxVoices: number;
  priorityVoiceLimit: number;
  compressorThresholdDb: number;
  compressorRatio: number;
  spatialRolloff: number;
}

export const TUNING_DEFAULTS = {
  player: {
    defaultFov: 92,
    minFov: 60,
    maxFov: 120,
    sensitivity: 0.0022,
    pitchLimit: 1.45,
  },
  movement: {
    walkSpeed: 7.1,
    crouchSpeed: 4.4,
    gravity: 16.4,
    jumpSpeed: 8.8,
    airControl: 0.8,
    maxAirSpeed: 7.7,
    groundAcceleration: 90,
    groundFriction: 60,
    airAcceleration: 28,
    playerRadius: 0.42,
    playerHeight: 1.8,
    playerEye: 1.62,
    crouchEye: 1.05,
    infectedSpeedMultiplier: 1.12,
    ballSpeedMultiplier: 0.95,
    flagSpeedMultiplier: 0.98,
    landingDip: true,
    landingDipGain: 0.075,
    landingDipMax: 0.55,
    landingDipMinSpeed: 3.5,
    sprint: {
      enabled: true,
      speed: 9.6,
      windup: 0.22,
      fovKick: 5,
      weaponLower: 1,
    },
    slide: {
      enabled: true,
      minSpeed: 4.8,
      boost: 1.26,
      slopeGravity: 1.15,
      friction: 3.9,
      maxTime: 0.6,
      minExitSpeed: 3.1,
      cooldown: 0.34,
      crouchHeight: 1.25,
    },
    mantle: {
      enabled: true,
      minHeight: 0.55,
      maxHeight: 2.8,
      reach: 0.72,
      duration: 0.28,
      cooldown: 0.18,
      forwardMinDot: 0.35,
    },
    fixedStep: 1 / 60,
    maxSubSteps: 4,
  } as MovementTuning,
  shields: {
    maxShield: 70,
    maxHealth: 70,
    rechargeDelayMs: 4000,
    rechargeRate: 30,
    overshieldExtra: 70,
    overshieldDurationMs: 25000,
    spawnProtectionMs: 2200,
    respawnMs: 5000,
    hitFlareDuration: 0.38,
    breakPopDuration: 0.65,
    hitPauseMs: 35,
    rechargeSoundThreshold: 0.08,
  } as ShieldTuning,
  weapons: {
    pulse: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 240,
      tracerStyle: 'pulse',
      cameraPitchKick: 0.0042,
      cameraYawKick: 0.0018,
      visualKickZ: 0.062,
      visualKickPitch: 0.055,
      visualKickYaw: 0.02,
      spreadBloom: 0.0014,
      airSpreadMultiplier: 1,
      shellEject: false,
      impactStyle: 'plasma',
      zoomFov: 52,
      zoomStiffness: 160,
      recoilStiffness: 240,
      recoilDamping: 22,
    },
    sidearm: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 300,
      tracerStyle: 'beam',
      cameraPitchKick: 0.009,
      cameraYawKick: 0.0028,
      visualKickZ: 0.07,
      visualKickPitch: 0.075,
      visualKickYaw: 0.024,
      spreadBloom: 0.0018,
      airSpreadMultiplier: 1,
      shellEject: true,
      impactStyle: 'metal',
      zoomFov: 58,
      zoomStiffness: 180,
      recoilStiffness: 280,
      recoilDamping: 24,
    },
    shotgun: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 260,
      tracerStyle: 'pellet',
      cameraPitchKick: 0.028,
      cameraYawKick: 0.006,
      visualKickZ: 0.12,
      visualKickPitch: 0.12,
      visualKickYaw: 0.04,
      spreadBloom: 0.004,
      airSpreadMultiplier: 1,
      shellEject: true,
      impactStyle: 'metal',
      zoomFov: 70,
      zoomStiffness: 150,
      recoilStiffness: 210,
      recoilDamping: 20,
    },
    sniper: {
      delivery: 'projectile',
      projectileSpeed: 480,
      projectileRadius: 0.07,
      tracerSpeed: 480,
      tracerStyle: 'slug',
      cameraPitchKick: 0.042,
      cameraYawKick: 0.008,
      visualKickZ: 0.16,
      visualKickPitch: 0.16,
      visualKickYaw: 0.05,
      spreadBloom: 0.002,
      airSpreadMultiplier: 1,
      shellEject: true,
      impactStyle: 'heavy',
      zoomFov: 22,
      zoomStiffness: 110,
      recoilStiffness: 190,
      recoilDamping: 19,
    },
    rocket: {
      delivery: 'projectile',
      projectileSpeed: 42,
      projectileRadius: 0.22,
      tracerSpeed: 42,
      tracerStyle: 'rocket',
      cameraPitchKick: 0.05,
      cameraYawKick: 0.008,
      visualKickZ: 0.17,
      visualKickPitch: 0.17,
      visualKickYaw: 0.05,
      spreadBloom: 0.003,
      airSpreadMultiplier: 1,
      shellEject: false,
      impactStyle: 'heavy',
      zoomFov: 55,
      zoomStiffness: 120,
      recoilStiffness: 180,
      recoilDamping: 18,
    },
    voidblade: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 0,
      tracerStyle: 'blade',
      cameraPitchKick: 0.018,
      cameraYawKick: 0.01,
      visualKickZ: 0.09,
      visualKickPitch: 0.1,
      visualKickYaw: 0.12,
      spreadBloom: 0,
      airSpreadMultiplier: 1,
      shellEject: false,
      impactStyle: 'energy',
      zoomFov: 92,
      zoomStiffness: 160,
      recoilStiffness: 260,
      recoilDamping: 24,
    },
    smg: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 280,
      tracerStyle: 'beam',
      cameraPitchKick: 0.0036,
      cameraYawKick: 0.0022,
      visualKickZ: 0.045,
      visualKickPitch: 0.038,
      visualKickYaw: 0.018,
      spreadBloom: 0.0016,
      airSpreadMultiplier: 1.05,
      shellEject: true,
      impactStyle: 'metal',
      zoomFov: 62,
      zoomStiffness: 195,
      recoilStiffness: 290,
      recoilDamping: 24,
    },
    dmr: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 380,
      tracerStyle: 'slug',
      cameraPitchKick: 0.015,
      cameraYawKick: 0.0032,
      visualKickZ: 0.095,
      visualKickPitch: 0.095,
      visualKickYaw: 0.026,
      spreadBloom: 0.0018,
      airSpreadMultiplier: 1.05,
      shellEject: true,
      impactStyle: 'heavy',
      zoomFov: 38,
      zoomStiffness: 145,
      recoilStiffness: 235,
      recoilDamping: 21,
    },
    lmg: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 290,
      tracerStyle: 'beam',
      cameraPitchKick: 0.0068,
      cameraYawKick: 0.0034,
      visualKickZ: 0.056,
      visualKickPitch: 0.052,
      visualKickYaw: 0.024,
      spreadBloom: 0.002,
      airSpreadMultiplier: 1.1,
      shellEject: true,
      impactStyle: 'metal',
      zoomFov: 56,
      zoomStiffness: 135,
      recoilStiffness: 220,
      recoilDamping: 20,
    },
    gl: {
      delivery: 'projectile',
      projectileSpeed: 31,
      projectileRadius: 0.18,
      tracerSpeed: 31,
      tracerStyle: 'rocket',
      cameraPitchKick: 0.034,
      cameraYawKick: 0.006,
      visualKickZ: 0.135,
      visualKickPitch: 0.14,
      visualKickYaw: 0.032,
      spreadBloom: 0.0026,
      airSpreadMultiplier: 1,
      shellEject: false,
      impactStyle: 'heavy',
      zoomFov: 60,
      zoomStiffness: 140,
      recoilStiffness: 195,
      recoilDamping: 19,
    },
    turret: {
      delivery: 'hitscan',
      projectileSpeed: 0,
      projectileRadius: 0,
      tracerSpeed: 260,
      tracerStyle: 'beam',
      cameraPitchKick: 0.003,
      cameraYawKick: 0.0015,
      visualKickZ: 0.035,
      visualKickPitch: 0.03,
      visualKickYaw: 0.01,
      spreadBloom: 0.0012,
      airSpreadMultiplier: 1,
      shellEject: false,
      impactStyle: 'metal',
      zoomFov: 60,
      zoomStiffness: 160,
      recoilStiffness: 260,
      recoilDamping: 24,
    },
  } as Record<'pulse' | 'sidearm' | 'shotgun' | 'sniper' | 'rocket' | 'voidblade' | 'smg' | 'dmr' | 'lmg' | 'gl' | 'turret', WeaponTuning>,
  weaponRig: {
    swayStiffness: 140,
    swayDamping: 17,
    swayMaxX: 22,
    swayMaxY: 18,
    lookSwayScaleX: 0.00075,
    lookSwayScaleY: 0.00065,
    bobStiffness: 120,
    bobDamping: 15,
    bobAmplitudeX: 0.011,
    bobAmplitudeY: 0.012,
    strafeRoll: 0.036,
    strafeRollStiffness: 120,
    strafeRollDamping: 16,
    landingDipStiffness: 190,
    landingDipDamping: 22,
    landingDipGain: 0.065,
    landingDipMax: 0.09,
    jumpTilt: 0.024,
    jumpTiltStiffness: 110,
    jumpTiltDamping: 15,
    reloadStiffness: 150,
    reloadDamping: 18,
    zoomStiffness: 18,
    zoomDamping: 0,
    baseX: 0.28,
    baseY: -0.26,
    baseZ: -0.55,
    baseYaw: 0.07,
    adsX: 0,
    adsY: -0.14,
    adsZ: -0.42,
    defaultZoomFov: 55,
    wallClipMargin: 0.06,
    wallClipTilt: 0.38,
    wallClipProbeLead: 0.1,
    maxTracers: 96,
    maxShells: 48,
    maxDecals: 64,
    shellLife: 2.4,
    decalLife: 14,
  } as WeaponRigTuning,
  postfx: {
    exposure: 1.06,
    bloom: { strength: 0.38, radius: 0.6, threshold: 0.84 },
    grade: { grain: 0.022, vignette: 0.38, chroma: 0.0028, contrast: 1.065, saturation: 1.09, gradeAmount: 0.95 },
    ssao: { enabledHigh: true, radius: 0.55, thickness: 1.2, intensity: 1.25, samples: 6 },
    ssr: { enabledHigh: true, opacity: 0.3, maxDistance: 42, blur: true, resolutionScale: 0.5 },
    volumetricFog: { enabledHigh: true, densityScale: 0.85, height: 7, strength: 0.55, dustMotes: 1 },
    cameraPunch: { enabled: true, maxStrength: 1.25, decay: 9 },
    emp: { duration: 0.62, distortion: 0.018, chroma: 0.014, contrast: 0.22 },
    shieldFlare: { intensity: 0.85, breakFlash: 1, rechargeGlow: 0.32 },
    ultra: {
      bloomStrength: 1.18,
      bloomRadius: 1.08,
      bloomThreshold: 1.08,
      lensFlare: 0.55,
      anamorphic: 0.5,
      radialBlur: 0.4,
      vignette: 1.08,
    },
    toneMapping: 'aces',
  } as PostFXTuning,
  pbr: {
    envIntensity: 0.78,
    metalEnvIntensity: 1.24,
    armorMetalness: 0.72,
    armorRoughness: 0.34,
    visorMetalness: 0.9,
    visorRoughness: 0.08,
    concreteRoughness: 0.86,
    bounceLightIntensity: 0.48,
    dynamicLightScale: 1,
    contactShadowOpacity: 0.56,
    shadowBias: -0.0004,
    shadowNormalBias: 0.035,
    shadowMapSizeHigh: 2048,
    shadowMapSizeUltra: 4096,
    shadowMapSizeMedium: 1024,
    shadowMapSizeLow: 512,
  } as PBRTuning,
  audio: {
    occlusion: {
      rayIntervalMs: 80,
      cacheTtlMs: 180,
      maxDistance: 48,
      openCutoffHz: 18000,
      occludedCutoffHz: 520,
      occludedVolume: 0.42,
      minCutoffHz: 420,
      maxCutoffHz: 19000,
      filterQ: 0.7,
    },
    reverb: {
      rayIntervalMs: 240,
      corridorWet: 0.36,
      openWet: 0.1,
      corridorDecay: 2.4,
      openDecay: 1.1,
      corridorCutoffHz: 2400,
      openCutoffHz: 7200,
      maxRays: 8,
      blendSpeed: 3.2,
    },
    whiz: {
      enabled: true,
      radius: 5.5,
      minSpeed: 16,
      plasmaRadiusMultiplier: 1.35,
      crackGain: 0.34,
      sizzleGain: 0.22,
      lowpassHz: 2450,
      cooldownMs: 55,
    },
    maxVoices: 36,
    priorityVoiceLimit: 48,
    compressorThresholdDb: -16,
    compressorRatio: 5,
    spatialRolloff: 1.35,
  } as AudioTuning,
  grenades: {
    startingFrags: 5,
    startingPlasmas: 1,
    maxFrags: 5,
    maxPlasmas: 2,
    throwCooldownMs: 650,
  } as GrenadeTuning,
  shieldFeedback: {
    hitFlareDuration: 0.4,
    breakPopDuration: 0.75,
    hexOpacity: 0.72,
    shardCount: 14,
    rechargeGlow: 0.35,
    dipStrength: 0.018,
    dipStiffness: 240,
    dipDamping: 20,
  },
};

const cloneDefaults = (): typeof TUNING_DEFAULTS => JSON.parse(JSON.stringify(TUNING_DEFAULTS)) as typeof TUNING_DEFAULTS;

/** Live tuning object. All subsystems read this object directly so runtime edits apply immediately. */
export const TUNING_CONFIG: typeof TUNING_DEFAULTS = cloneDefaults();

type TuningListener = (path: string, value: unknown) => void;
const listeners = new Set<TuningListener>();

/** Subscribe to live tuning edits. Returns an unsubscribe function. */
export function onTuningChange(fn: TuningListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Read a value by dotted path, e.g. getTuningValue('movement.jumpSpeed'). */
export function getTuningValue(path: string): unknown {
  let cur: unknown = TUNING_CONFIG;
  for (const key of path.split('.')) {
    if (!cur || typeof cur !== 'object' || !(key in (cur as Record<string, unknown>))) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * Set one tuning value by dotted path. Only existing numeric, boolean and string
 * leaves are accepted, and the value must match the leaf's type. Returns true on success.
 */
export function setTuningValue(path: string, value: unknown): boolean {
  const keys = path.split('.').filter(Boolean);
  if (keys.length === 0) return false;
  let cur: unknown = TUNING_CONFIG;
  for (let i = 0; i < keys.length - 1; i++) {
    if (!cur || typeof cur !== 'object' || !(keys[i] in (cur as Record<string, unknown>))) return false;
    cur = (cur as Record<string, unknown>)[keys[i]];
  }
  if (!cur || typeof cur !== 'object') return false;
  const leaf = keys[keys.length - 1];
  const record = cur as Record<string, unknown>;
  if (!(leaf in record)) return false;
  const prev = record[leaf];
  if (typeof prev !== typeof value) return false;
  if (typeof value === 'number' && !Number.isFinite(value)) return false;
  record[leaf] = value;
  for (const fn of listeners) fn(path, value);
  return true;
}

/** Restore every tuning value to its shipped default. */
export function resetTuning(): void {
  const defaults = cloneDefaults();
  const walk = (target: Record<string, unknown>, source: Record<string, unknown>, prefix: string) => {
    for (const key of Object.keys(target)) {
      const tv = target[key];
      const sv = source[key];
      if (tv && typeof tv === 'object' && !Array.isArray(tv)) {
        walk(tv as Record<string, unknown>, sv as Record<string, unknown>, prefix ? `${prefix}.${key}` : key);
      } else {
        target[key] = sv;
        const p = prefix ? `${prefix}.${key}` : key;
        for (const fn of listeners) fn(p, sv);
      }
    }
  };
  walk(TUNING_CONFIG as unknown as Record<string, unknown>, defaults as unknown as Record<string, unknown>, '');
}
