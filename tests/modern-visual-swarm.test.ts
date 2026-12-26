import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { EQUIPMENT, GRENADES, WEAPONS } from '../shared/weapons';
import { TUNING_CONFIG } from '../shared/tuning';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const models = read('src/game/models.ts');
const world = read('src/game/world.ts');
const postfx = read('src/game/postfx.ts');
const textures = read('src/game/textures.ts');
const effects = read('src/game/effects.ts');

const weaponSection = models.slice(
  models.indexOf('export function createWeaponModel'),
  models.indexOf('Third-person armored soldier'),
);

function weaponCase(id: string): string {
  const start = weaponSection.indexOf(`    case '${id}': {`);
  expect(start, `weapon case ${id}`).toBeGreaterThan(-1);
  const next = weaponSection.indexOf("\n    case '", start + 10);
  return weaponSection.slice(start, next === -1 ? undefined : next);
}

const OLD_NEON = [
  '#7df9ff', '#9ffcff', '#ffd166', '#ffe7a3', '#ff9f6e', '#ffc49e',
  '#b388ff', '#e2d4ff', '#ff5d5d', '#ffb199', '#c77dff', '#e6b8ff', '#b6fbff',
];

describe('modern military visual theme', () => {
  it('uses original tactical weapon names and warm/steel tracers with unchanged stats', () => {
    expect(WEAPONS.pulse).toMatchObject({
      name: 'MK-4 Carbine', shortName: 'MK-4', role: 'Assault Rifle',
      damage: 11, headshotMultiplier: 2.25, burst: 3, fireRate: 2.7, magazine: 36, reloadTime: 1.9,
      range: 85, spreadHip: 0.012, spreadZoom: 0.003, pickupAmmo: 36, hudMode: 'burst',
      color: '#e6c27a', tracer: '#ffe1a1',
    });
    expect(WEAPONS.sidearm).toMatchObject({
      name: 'P9 Sidearm', shortName: 'P9', role: 'Sidearm',
      damage: 22, fireRate: 3.6, magazine: 12, reloadTime: 1.4, range: 60,
      color: '#d8c7a3', tracer: '#f4e7c8',
    });
    expect(WEAPONS.shotgun).toMatchObject({
      name: 'M12 Breacher', shortName: 'M12', role: 'Shotgun',
      damage: 11, pellets: 8, fireRate: 0.95, magazine: 6, range: 18,
      color: '#e3a86b', tracer: '#ffd2a1',
    });
    expect(WEAPONS.sniper).toMatchObject({
      name: 'SR-7 Longshot', shortName: 'LONGSHOT', role: 'Marksman Rifle',
      damage: 115, fireRate: 0.72, magazine: 4, range: 160,
      color: '#c9d8e0', tracer: '#e9f4fb',
    });
    expect(WEAPONS.rocket).toMatchObject({
      name: 'LAW Launcher', shortName: 'LAW', role: 'Launcher',
      damage: 120, magazine: 2, projectileSpeed: 36, explosionRadius: 5.6,
      color: '#d99a6c', tracer: '#ffc28a',
    });
    expect(WEAPONS.voidblade).toMatchObject({
      name: 'Tactical Knife', shortName: 'KNIFE', role: 'Melee',
      damage: 150, meleeRange: 4.2, fireRate: 1.25,
      color: '#c8ccd2', tracer: '#eef0f4',
    });
    expect(WEAPONS.turret).toMatchObject({
      name: 'Raider Twin Cannon', shortName: 'RAIDER', role: 'Vehicle Autocannon',
      damage: 10, fireRate: 7.5, color: '#e6c27a', tracer: '#ffe1a1',
    });

    // Per-weapon zoom FOV still comes from central live tuning.
    for (const id of Object.keys(WEAPONS) as (keyof typeof WEAPONS)[]) {
      expect(WEAPONS[id].zoomFov, id).toBe(TUNING_CONFIG.weapons[id].zoomFov);
    }

    // Original military presentation only: no franchise names or old sci-fi wording.
    const text = JSON.stringify({ WEAPONS, GRENADES, EQUIPMENT });
    expect(text).not.toMatch(/call of duty|black ops|treyarch|activision/i);
    expect(text).not.toMatch(/VX-9|pulse rifle|K-7 Sidearm|M90 Breacher|SR-4 Longshot|HAVOC|Void Blade|energy sword|smart-link/i);

    const neon = new Set(OLD_NEON);
    for (const id of Object.keys(WEAPONS) as (keyof typeof WEAPONS)[]) {
      expect(neon.has(WEAPONS[id].color.toLowerCase()), `${id} color ${WEAPONS[id].color}`).toBe(false);
      expect(neon.has(WEAPONS[id].tracer.toLowerCase()), `${id} tracer ${WEAPONS[id].tracer}`).toBe(false);
    }
    // Plasma grenades and bubble shield remain readable gameplay elements.
    expect(GRENADES.plasma.color).toBe('#6ee7ff');
    expect(EQUIPMENT.bubble.color).toBe('#6ee7ff');

    // User-facing menus, pickup popups, HUD and README must not keep old sci-fi weapon names.
    const userFacing = [
      read('src/forge/ForgeView.tsx'), read('src/app/Lobby.tsx'), read('src/game/engine.ts'),
      read('src/game/hud.ts'), read('README.md'), read('index.html'), read('package.json'),
    ].join('\n');
    expect(userFacing).not.toMatch(/VX-9|K-7 Sidearm|M90 Breacher|SR-4 Longshot|HAVOC Launcher|Void Blade|sci-fi|smart-link/i);
  });

  it('builds tactical weapon models with preserved muzzle positions and restrained accents', () => {
    expect(weaponSection.length).toBeGreaterThan(5000);
    expect(weaponSection).not.toMatch(/VX-9|Pulse Rifle|Energy sword|Void Blade|f\.accent\([^)]*,\s*2\./i);
    expect(weaponSection).toContain('const accent = f.accent(WEAPONS[id].color, 0.35);');
    expect(weaponSection).toContain("const tan = f.mat('tan');");
    expect(weaponSection).toContain("const olive = f.mat('olive');");

    // Emissive accent strips are replaced by matte furniture; only a few subdued markers remain.
    expect((weaponSection.match(/\bR\(accent/g) ?? []).length).toBeLessThanOrEqual(6);
    expect(models).toContain("std('glass', '#9fb6bf', 0.22, 0.08, { emissive: '#6d8e99', emissiveIntensity: 0.12 })");

    // MK-4 Carbine: rails, M-LOK, suppressor, foregrip, light/laser module.
    const pulse = weaponCase('pulse');
    for (const marker of ['M-LOK', 'Flat-top tactical rail', 'suppressor', 'angled foregrip', 'Holo optic', 'Weapon light']) {
      expect(pulse.toLowerCase(), `pulse marker ${marker}`).toContain(marker.toLowerCase());
    }
    expect(pulse).toContain('muzzle.set(0, 0.055, -0.915);');

    // P9 Sidearm: tan panels, accessory light, matte iron sights.
    const sidearm = weaponCase('sidearm');
    for (const marker of ['tan side panels', 'rail light', 'Slide serrations']) {
      expect(sidearm.toLowerCase(), `sidearm marker ${marker}`).toContain(marker.toLowerCase());
    }
    expect(sidearm).toContain('muzzle.set(0, 0.058, -0.29);');

    // M12 Breacher: heat shield, ghost-ring sights, tan furniture, shell carrier.
    const shotgun = weaponCase('shotgun');
    for (const marker of ['heat shield', 'ghost-ring', 'Tan pump forend', 'Side-saddle shell carrier']) {
      expect(shotgun.toLowerCase(), `shotgun marker ${marker}`).toContain(marker.toLowerCase());
    }
    expect(shotgun).toContain('muzzle.set(0, 0.085, -0.86);');

    // SR-7 Longshot: tan chassis, muzzle brake, M-LOK slots, coated scope.
    const sniper = weaponCase('sniper');
    for (const marker of ['tan chassis', 'Muzzle brake', 'M-LOK slots', 'Coated scope']) {
      expect(sniper.toLowerCase(), `sniper marker ${marker}`).toContain(marker.toLowerCase());
    }
    expect(sniper).toContain('muzzle.set(0, 0.06, -1.21);');

    // LAW Launcher: olive tube, tan bands, caged warhead; no glowing cone.
    const rocket = weaponCase('rocket');
    for (const marker of ['LAW Launcher', 'olive reusable tube', 'tan heat bands', 'caged warhead']) {
      expect(rocket.toLowerCase(), `rocket marker ${marker}`).toContain(marker.toLowerCase());
    }
    expect(rocket).not.toContain("f.part(group, 'cone', accent");
    expect(rocket).toContain('muzzle.set(0, 0.085, -0.84);');

    // Tactical Knife: steel blade, no energy-glow material.
    const blade = weaponCase('voidblade');
    expect(blade).toContain('Tactical Knife');
    expect(blade).not.toMatch(/f\.accent\(WEAPONS\.voidblade/);
    expect(blade).toContain("f.part(group, 'blade', steel");
    expect(blade).toContain('muzzle.set(0, 0.02, -0.95);');

    const turret = weaponCase('turret');
    expect(turret).toContain('Raider Twin Autocannon');
    expect(turret).toContain('muzzle.set(0, 0, -0.86);');

    // The operator model is unchanged by this visual pass.
    expect(models).toContain('High-cut ballistic helmet');
    expect(models).toContain('Plate carrier');
    expect(models).toContain('Subdued US flag patch');
  });

  it('uses grounded arena themes and muted practical lights instead of raw neon map accents', () => {
    expect(world).not.toContain('this.palette.accent');
    expect(world).toContain('accent: string;');
    expect(world).toContain("accent: '#c9a46a'");
    expect(world).toContain("accent: '#b58c58'");
    expect(world).toContain("accent: '#c2a06f'");
    expect(world).toContain("accent: '#c79c5e'");
    expect(world).toContain("fogColor: '#8a7b69'");
    expect(world).toContain("fogColor: '#343a41'");
    expect(world).toContain("fogColor: '#8d9eac'");
    expect(world).toContain("fogColor: '#3b3c3e'");
    // No old purple/blue neon palettes or overpowered emissive pulses.
    for (const old of ['#413490', '#c06bff', '#7346c7', '#b06bff', '#5fdcff', '#62dcff', '#8a7bff', '#b79cff']) {
      expect(world, `old world color ${old}`).not.toContain(old);
    }
    expect(world).not.toContain('emissiveIntensity: 2.7');
    expect(world).not.toContain('emissiveIntensity: 3.5');
    expect(world).toContain('emissiveIntensity: 0.85');
    expect(world).toContain('Math.min(1, opacity * 0.65)');
    expect(world).toContain('{ mats: [this.accentMat], base: 0.82, amp: 0.14');
    expect(world).toContain("const mistColor = theme === 'canyon' ? '#d6c4b2'");
    expect(world).toContain("kind === 'embers' ? '#d9a06a'");
  });

  it('applies tactical bloom/contrast and grounded environment reflections while reading tuning live', () => {
    expect(postfx).toContain('const TACTICAL_BLOOM = { strength: 0.58, radius: 0.72, threshold: 1.18 } as const;');
    expect(postfx).toContain('const TACTICAL_GRADE = { grain: 0.8, vignette: 0.85, chroma: 0.55, contrast: 1.07 } as const;');
    expect(postfx).toContain('Tactical split tone: cool steel/teal shadows, warm sand highlights');
    expect(postfx).toContain('vec3(-0.016, 0.002, 0.02) * shadowW * gradeAmount');
    expect(postfx).toContain('vec3(1.05, 1.0, 0.935)');
    expect(postfx).toContain('this.bloomPass.strength = cfg.bloom.strength * TACTICAL_BLOOM.strength');
    expect(postfx).toContain('this.bloomPass.threshold = cfg.bloom.threshold * TACTICAL_BLOOM.threshold');
    expect(postfx).toContain('u.saturation.value = cfg.grade.saturation * this.themeSat;');
    expect(postfx).toContain('u.contrast.value = cfg.grade.contrast * TACTICAL_GRADE.contrast;');
    expect(postfx).toContain('u.grain.value = cfg.grade.grain * TACTICAL_GRADE.grain');
    expect(postfx).toContain('u.vignette.value = cfg.grade.vignette * TACTICAL_GRADE.vignette');

    // Every theme is slightly desaturated instead of boosted.
    const satStart = postfx.indexOf('const THEME_SATURATION');
    const satBlock = postfx.slice(satStart, postfx.indexOf('};', satStart));
    expect(satStart).toBeGreaterThan(-1);
    for (const m of satBlock.matchAll(/(?:canyon|citadel|frost|forge):\s*([0-9.]+)/g)) {
      const value = Number(m[1]);
      expect(value, `theme saturation ${value}`).toBeGreaterThan(0.7);
      expect(value, `theme saturation ${value}`).toBeLessThan(0.9);
    }
    expect(satBlock).toMatch(/canyon:\s*0\.86/);
    expect(satBlock).toMatch(/citadel:\s*0\.8/);

    // Reflection environments are repainted into practical dusk/overcast palettes.
    for (const old of ['#b45bff', '#ff6ad5', '#8b7dff', '#ff4fd8', '#c06bff', '#6ff0ff', '#9ff6ff', '#7defff', '#b3a2ff', '#7fe8ff', '#d4f4ff', '#3f3470']) {
      expect(postfx, `old env color ${old}`).not.toContain(old);
    }
    expect(postfx).toContain("horizon: '#c79d78'");
    expect(postfx).toContain("horizon: '#8c9298'");
    expect(postfx).toContain("horizon: '#d4dee4'");
    expect(postfx).toContain("horizon: '#b78d68'");
    expect(postfx).not.toMatch(/Neon \/ emissive light bars/);
  });

  it('mutes procedural surface palettes and projectile effects without breaking gameplay effects', () => {
    for (const old of ['#151930', '#252b4a', '#38416a', '#6b79ad', '#17132b', '#251f45', '#393063', '#8b7dff', '#9d92ff', '#b04ce0', '#3a2f7a', '#42386e', '#6b5ca2', '#5b417c', '#68e8ff', '#8fe4ff', '#ffc857']) {
      expect(textures, `old texture color ${old}`).not.toContain(old);
    }
    expect(textures).toContain("const dark = rgbOf('#23262a');");
    expect(textures).toContain("const mid = rgbOf('#41464b');");
    expect(textures).toContain("const light = rgbOf('#666c72');");
    expect(textures).toContain("const dark = rgbOf('#27231f');");
    expect(textures).toContain("const mid = rgbOf('#46413a');");
    expect(textures).toContain("const light = rgbOf('#6e675c');");
    expect(textures).toContain("glow: '#d1a96c'");
    expect(textures).toContain("glow: '#c49a62'");
    expect(textures).toContain("const moss = rgbOf('#4e5a3f');");

    // Sniper bolt and rocket read as hot metal and warm exhaust; plasma/bubble stay distinct.
    expect(effects).toContain('white-hot steel core with a restrained warm tracer glow');
    expect(effects).toContain("f.accent('#ffe7bd', 1.5)");
    expect(effects).toContain("addGlow('#ffd9a0', 1.7, 0.58");
    expect(effects).not.toContain("f.accent('#9fefff', 3.0)");
    expect(effects).toContain("f.part(group, 'sphere', f.mat('olive')");
    expect(effects).toContain("addGlow('#d6a25e', 0.7, 0.3");
    expect(effects).toContain('plasma ? \'#dcfbff\' : \'#fff0c8\'');
    // Default blast palette remains warm orange/white-hot.
    expect(effects).toContain('explosion(x: number, y: number, z: number, radius: number, color = \'#ffb45e\')');
  });
});
