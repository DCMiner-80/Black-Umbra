import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  TUNING_CONFIG,
  getTuningValue,
  onTuningChange,
  resetTuning,
  setTuningValue,
} from '../shared/tuning';
import { SoundSystem } from '../src/game/audio';

const ROOT = process.cwd();
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function sourceFiles(dir: string, out: string[] = []): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
      sourceFiles(rel, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const patterns = [
    /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source))) specs.push(m[1]);
  }
  return specs;
}

function collectLeaves(obj: Record<string, unknown>, prefix = ''): string[] {
  const leaves: string[] = [];
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    const p = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      leaves.push(...collectLeaves(value as Record<string, unknown>, p));
    } else {
      leaves.push(p);
    }
  }
  return leaves;
}

afterEach(() => {
  resetTuning();
});

describe('Reviewer C: tuning API mechanics', () => {
  it('supports nested live edits, rejects invalid edits, notifies and fully resets', () => {
    const events: string[] = [];
    const off = onTuningChange((p) => events.push(p));
    try {
      expect(setTuningValue('movement.jumpSpeed', 9.75)).toBe(true);
      expect(TUNING_CONFIG.movement.jumpSpeed).toBe(9.75);
      expect(getTuningValue('movement.jumpSpeed')).toBe(9.75);
      expect(events).toContain('movement.jumpSpeed');

      expect(setTuningValue('weapons.sniper.projectileSpeed', 'fast')).toBe(false);
      expect(setTuningValue('movement.jumpSpeed', Number.NaN)).toBe(false);
      expect(setTuningValue('movement.missingKey', 1)).toBe(false);
      expect(setTuningValue('', 1)).toBe(false);
      expect(TUNING_CONFIG.weapons.sniper.projectileSpeed).toBe(480);

      resetTuning();
      expect(TUNING_CONFIG.movement.jumpSpeed).toBe(8.8);
      expect(TUNING_CONFIG.weapons.sniper.projectileSpeed).toBe(480);
    } finally {
      off();
    }
    const before = events.length;
    setTuningValue('movement.walkSpeed', 8);
    expect(events.length).toBe(before);
  });

  it('has only finite, valid leaf defaults', () => {
    const leaves = collectLeaves(TUNING_CONFIG as unknown as Record<string, unknown>);
    expect(leaves.length).toBeGreaterThan(150);
    for (const leaf of leaves) {
      const value = getTuningValue(leaf);
      if (typeof value === 'number') {
        expect(Number.isFinite(value), `${leaf} must be finite`).toBe(true);
        if (/stiffness|damping|speed|radius|height|rate|delay|ms|cutoff|hz|fov/i.test(leaf)) {
          expect(value, `${leaf} must not be negative`).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe('Reviewer C: client/server architecture boundary', () => {
  it('keeps server and shared code free of client-only imports', () => {
    const files = [...sourceFiles('server'), ...sourceFiles('shared')];
    expect(files.length).toBeGreaterThan(8);
    const forbidden = /^(three|react|react-dom|@fontsource|\.\.\/src|src\/)/;
    for (const file of files) {
      for (const spec of importSpecifiers(read(file))) {
        expect(forbidden.test(spec), `${file} imports client-only module "${spec}"`).toBe(false);
      }
    }
  });

  it('keeps shared/movement.ts pure and deterministic (no DOM or client state)', () => {
    const src = read('shared/movement.ts');
    // Strip comments so prose such as "sliding window" does not trip the purity scan.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\b(window|document|navigator|performance|requestAnimationFrame)\b/);
    expect(code).not.toMatch(/Math\.random/);
    for (const spec of importSpecifiers(src)) {
      expect(spec.startsWith('./')).toBe(true);
    }
    // Server and client both consume the same movement core.
    expect(read('server/match.ts')).toContain("from '../shared/movement'");
    expect(read('src/game/engine.ts')).toContain("from '../../shared/movement'");
  });

  it('keeps rendering, audio and animation modules independent of the server match class', () => {
    const clientModules = [
      'src/game/audio.ts',
      'src/game/acoustics.ts',
      'src/game/world.ts',
      'src/game/postfx.ts',
      'src/game/effects.ts',
      'src/game/weaponRig.ts',
      'src/game/ballistics.ts',
      'src/game/shieldFeedback.ts',
      'src/game/springs.ts',
      'src/game/pbr/renderQuality.ts',
      'src/game/pbr/volumetrics.ts',
    ];
    for (const file of clientModules) {
      const spec = importSpecifiers(read(file));
      expect(spec.some((s) => /server\/|\.\.\/\.\.\/server/.test(s)), `${file} must not import the server`).toBe(false);
      expect(spec.some((s) => /\/engine$|\.\/engine/.test(s)), `${file} must not import the engine`).toBe(false);
    }
  });

  it('exposes real spatial audio and post-processing feedback interfaces (no dead optional stub)', () => {
    const audio = SoundSystem.prototype as unknown as Record<string, unknown>;
    for (const name of ['setAcousticWorld', 'setListener', 'updateAcoustics', 'shotAt', 'explosionAt', 'bulletWhiz']) {
      expect(typeof audio[name], `SoundSystem.${name} must be implemented`).toBe('function');
    }
    const postfx = read('src/game/postfx.ts');
    for (const field of ['shieldHit', 'shieldBreak', 'emp', 'hitPunchX', 'hitPunchY']) {
      expect(postfx, `PostFXFrame.${field} must be declared`).toMatch(new RegExp(`${field}\\?:\\s*number`));
    }
    // Engine still calls these through casts; the target API must stay complete.
    const engine = read('src/game/engine.ts');
    for (const call of ['setAcousticWorld', 'setListener', 'updateAcoustics', 'shotAt', 'explosionAt', 'bulletWhiz']) {
      expect(engine, `engine must call ${call}`).toContain(call);
    }
  });

  it('has no suppressed type errors or unsafe any casts in changed production files', () => {
    const changed = [
      'shared/tuning.ts',
      'shared/movement.ts',
      'shared/weapons.ts',
      'shared/types.ts',
      'server/match.ts',
      'src/game/engine.ts',
      'src/game/models.ts',
      'src/game/springs.ts',
      'src/game/weaponRig.ts',
      'src/game/ballistics.ts',
      'src/game/shieldFeedback.ts',
      'src/game/audio.ts',
      'src/game/acoustics.ts',
      'src/game/world.ts',
      'src/game/postfx.ts',
      'src/game/effects.ts',
      'src/game/textures.ts',
      'src/game/pbr/renderQuality.ts',
      'src/game/pbr/volumetrics.ts',
    ];
    for (const file of changed) {
      const src = read(file);
      expect(src, `${file} has @ts-ignore/@ts-expect-error`).not.toMatch(/@ts-(ignore|expect-error)/);
      expect(src, `${file} has an as-any cast`).not.toMatch(/\bas\s+any\b/);
      expect(src, `${file} has a leftover TODO/FIXME`).not.toMatch(/\b(TODO|FIXME)\b/);
    }
  });
});

describe('Reviewer C: required tuning exposure', () => {
  it('exposes the named gameplay, spring, FOV, audio, render and pool values', () => {
    const required = [
      // Physics / Halo movement
      'movement.walkSpeed',
      'movement.crouchSpeed',
      'movement.gravity',
      'movement.jumpSpeed',
      'movement.airControl',
      'movement.maxAirSpeed',
      'movement.slide.boost',
      'movement.slide.friction',
      'movement.mantle.maxHeight',
      'movement.mantle.duration',
      // Shields
      'shields.maxShield',
      'shields.maxHealth',
      'shields.rechargeDelayMs',
      'shields.rechargeRate',
      'shields.spawnProtectionMs',
      'shields.respawnMs',
      // Procedural weapon springs and recoil
      'weaponRig.swayStiffness',
      'weaponRig.swayDamping',
      'weaponRig.bobStiffness',
      'weaponRig.bobDamping',
      'weaponRig.strafeRollStiffness',
      'weaponRig.strafeRollDamping',
      'weaponRig.landingDipStiffness',
      'weaponRig.landingDipDamping',
      'weaponRig.jumpTiltStiffness',
      'weaponRig.jumpTiltDamping',
      'weaponRig.reloadStiffness',
      'weaponRig.zoomStiffness',
      'weaponRig.maxTracers',
      'weaponRig.maxShells',
      'weaponRig.maxDecals',
      'weapons.pulse.recoilStiffness',
      'weapons.pulse.recoilDamping',
      'weapons.pulse.cameraPitchKick',
      'weapons.sniper.projectileSpeed',
      // FOV controls
      'player.defaultFov',
      'player.minFov',
      'player.maxFov',
      'weaponRig.defaultZoomFov',
      // Audio occlusion, reverb, whiz
      'audio.occlusion.rayIntervalMs',
      'audio.occlusion.cacheTtlMs',
      'audio.occlusion.openCutoffHz',
      'audio.occlusion.occludedCutoffHz',
      'audio.occlusion.minCutoffHz',
      'audio.occlusion.maxCutoffHz',
      'audio.occlusion.occludedVolume',
      'audio.occlusion.filterQ',
      'audio.reverb.rayIntervalMs',
      'audio.reverb.openWet',
      'audio.reverb.corridorWet',
      'audio.reverb.openCutoffHz',
      'audio.reverb.corridorCutoffHz',
      'audio.whiz.enabled',
      'audio.whiz.radius',
      'audio.whiz.lowpassHz',
      'audio.whiz.cooldownMs',
      'audio.maxVoices',
      // Post FX / PBR
      'postfx.exposure',
      'postfx.bloom.strength',
      'postfx.ssao.enabledHigh',
      'postfx.ssao.radius',
      'postfx.ssr.enabledHigh',
      'postfx.ssr.opacity',
      'postfx.emp.distortion',
      'postfx.shieldFlare.intensity',
      'postfx.cameraPunch.decay',
      'pbr.envIntensity',
      'pbr.metalEnvIntensity',
      'pbr.shadowMapSizeHigh',
      'pbr.armorMetalness',
      'pbr.armorRoughness',
      'pbr.dynamicLightScale',
    ];
    const missing = required.filter((key) => getTuningValue(key) === undefined);
    expect(missing).toEqual([]);
  });

  it('wires movement, shield regen, springs, audio cutoffs and render tuning live', () => {
    const movement = read('shared/movement.ts');
    expect(movement).toContain('TUNING_CONFIG.movement');
    for (const field of ['gravity', 'jumpSpeed', 'walkSpeed', 'groundAcceleration', 'airControl', 'mantle', 'slide']) {
      expect(movement, `movement must read ${field}`).toContain(field);
    }
    const match = read('server/match.ts');
    expect(match).toContain('TUNING_CONFIG.shields');
    expect(match).toContain('rechargeDelayMs');
    expect(match).toContain('rechargeRate');
    expect(match).toContain('TUNING_CONFIG.movement');
    expect(match).toContain('TUNING_CONFIG.weapons.sniper');

    const rig = read('src/game/weaponRig.ts');
    for (const field of [
      'swayStiffness',
      'swayDamping',
      'bobStiffness',
      'bobDamping',
      'strafeRollStiffness',
      'strafeRollDamping',
      'landingDipStiffness',
      'landingDipDamping',
      'jumpTiltStiffness',
      'jumpTiltDamping',
      'reloadStiffness',
      'reloadDamping',
      'zoomStiffness',
      'recoilStiffness',
      'recoilDamping',
    ]) {
      expect(rig, `WeaponRig must read weaponRig.${field}`).toContain(field);
    }

    const audio = read('src/game/audio.ts') + read('src/game/acoustics.ts');
    for (const field of [
      'occludedCutoffHz',
      'openCutoffHz',
      'occludedVolume',
      'corridorWet',
      'openWet',
      'corridorDecay',
      'corridorCutoffHz',
      'lowpassHz',
      'cacheTtlMs',
      'rayIntervalMs',
    ]) {
      expect(audio, `audio must read ${field}`).toContain(field);
    }

    const world = read('src/game/world.ts');
    const postfx = read('src/game/postfx.ts');
    for (const field of ['metalEnvIntensity', 'envIntensity', 'shadowMapSizeHigh', 'contactShadowOpacity']) {
      expect(world, `world must read pbr.${field}`).toContain(field);
    }
    for (const field of ['exposure', 'bloom', 'ssao', 'ssr', 'shieldFlare', 'cameraPunch', 'emp']) {
      expect(postfx, `postfx must read postfx.${field}`).toContain(field);
    }
  });

  it('exposes per-weapon zoom FOV in TUNING_CONFIG and consumes FOV live', () => {
    const weaponIds = ['pulse', 'sidearm', 'shotgun', 'sniper', 'rocket', 'voidblade', 'turret'] as const;
    const missingZoom = weaponIds.filter((id) => {
      const value = (TUNING_CONFIG.weapons[id] as unknown as Record<string, unknown>).zoomFov;
      return typeof value !== 'number' || !(value > 0);
    });
    expect(missingZoom, 'each TUNING_CONFIG.weapons[id] must expose zoomFov').toEqual([]);

    // Every FOV knob declared in TUNING_CONFIG.player must have a live consumer.
    const allClient = sourceFiles('src').map(read).join('\n');
    for (const key of ['defaultFov', 'minFov', 'maxFov']) {
      const direct = new RegExp(`TUNING_CONFIG\\.player\\.${key}\\b`).test(allClient);
      const destructured = new RegExp(`\\b${key}\\b`).test(allClient) && allClient.includes('TUNING_CONFIG.player');
      expect(direct || destructured, `TUNING_CONFIG.player.${key} has no consumer; live edits do nothing`).toBe(true);
    }

    const engine = read('src/game/engine.ts');
    expect(engine, 'engine must take zoom FOV from TUNING_CONFIG.weapons, not the hardcoded WEAPONS table').not.toMatch(
      /weaponDef\.zoomFov|WEAPONS\[[^\]]+\]\.zoomFov/,
    );
    expect(
      engine,
      'engine must read zoomFov through TUNING_CONFIG.weapons',
    ).toMatch(/TUNING_CONFIG\.weapons\s*\[[^\]]+\][^\n]{0,60}zoomFov|TUNING_CONFIG\.weapons\.[a-z]+\s*\.\s*zoomFov/);
  });

  it('tracks unused tuning leaves for reporting (non-blocking inventory)', () => {
    // This test intentionally only verifies the inventory helper is stable.
    // Dead knobs are listed in review-audit/C.md; the FOV gap above is the gate blocker.
    const leaves = collectLeaves(TUNING_CONFIG as unknown as Record<string, unknown>);
    expect(new Set(leaves).size).toBe(leaves.length);
  });
});
