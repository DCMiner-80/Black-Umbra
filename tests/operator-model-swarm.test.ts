import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const models = fs.readFileSync(path.join(ROOT, 'src/game/models.ts'), 'utf8');
const playerStart = models.indexOf('export class PlayerModel');
const playerEnd = models.indexOf('export interface RaiderModel');
const player = models.slice(playerStart, playerEnd);

describe('modern US special forces operator model', () => {
  it('uses a restrained set of matte tactical cloth and nylon materials', () => {
    for (const key of ['apparel', 'camo', 'olive', 'tan']) {
      expect(models, `MatKey ${key}`).toContain(`| '${key}'`);
      expect(models, `material definition ${key}`).toContain(`std('${key}'`);
      expect(models, `PBR tuning ${key}`).toContain(`set('${key}'`);
    }
    const clothTuning = models.slice(models.indexOf("set('apparel'"), models.indexOf("set('apparel'") + 420);
    expect(clothTuning).toMatch(/set\('apparel', 0\.02, 0\.9[0-9]/);
    expect(clothTuning).toMatch(/set\('camo', 0\.02, 0\.9[0-9]/);
  });

  it('replaces sci-fi armour with current operator gear', () => {
    for (const marker of [
      'High-cut ballistic helmet',
      'Plate carrier',
      'front magazine pouches',
      'tourniquet pouch',
      'radio with whip antenna',
      'Assault pack',
      'hydration tube',
      'Subdued US flag patch',
      'Coyote knee pad',
      'Coyote combat boot',
      'Coyote tactical glove',
      'team armband',
    ]) {
      expect(player, marker).toContain(marker);
    }
    // No Halo-style energy visor, crest or jetpack on the player model.
    expect(player).not.toMatch(/thruster|Thruster/);
    expect(player).not.toMatch(/Glowing visor|visor strip/i);
    expect(player).not.toMatch(/glowing/i);
    // Team and profile colors must still be refreshed through the existing slots.
    expect(player).toContain('const team = this.teamMat');
    expect(player).toContain('const teamGun = this.teamGunMat');
    // Profile colour still refreshes through the accent material slot.
    expect(player).toContain('this.accentMat = f.accent(look.color, 2.2)');
    expect(player).toContain("m.userData.matSlot = 'accent'");
    expect(player).toContain("slot === 'accent'");
    // Decorative gear lights are matte polymer/rubber instead of emissive accents.
    expect(player).not.toMatch(/rb\(f, (?:this\.body|hg|arm), accent,/);
  });

  it('adds tiled camo and ripstop cloth maps and disposes them', () => {
    expect(models).toContain('textures: THREE.Texture[] = []');
    expect(models).toContain('function makeOperatorCamoTexture');
    expect(models).toContain('function makeRipstopTexture');
    expect(models).toContain('tex.colorSpace = THREE.SRGBColorSpace');
    expect(models).toContain('tex.wrapS = THREE.RepeatWrapping');
    expect(models).toContain('for (const t of this.textures) t.dispose()');
    expect(models).toContain("std('camo', camoMap ?");
    expect(models).toContain("detail(ripstopMap, this.armorBump");
    expect(player).toContain('Over-the-shoulder hydration tube bridge');
  });

  it('keeps the animated rig API and draw-call-friendly merging intact', () => {
    for (const field of [
      'root = new THREE.Group()',
      'body = new THREE.Group()',
      'head = new THREE.Group()',
      'armL = new THREE.Group()',
      'armR = new THREE.Group()',
      'legL = new THREE.Group()',
      'legR = new THREE.Group()',
      'weaponMount = new THREE.Group()',
    ]) {
      expect(player, field).toContain(field);
    }
    for (const group of ['this.legL', 'this.legR', 'this.head', 'this.armL', 'this.armR', 'this.body']) {
      expect(player, `mergeGroup(${group})`).toContain(`mergeGroup(${group})`);
    }
    // The update loop stays allocation-free: no new objects or arrays in update().
    const update = player.slice(player.indexOf('  update(dt: number'), player.indexOf('  updateLabel('));
    expect(update).not.toMatch(/new\s+[A-Z]\w*\(/);
    expect(update).not.toMatch(/\[\s*\]|\{\s*\}/);
    expect(update).toContain('this.armBaseL');
    expect(update).toContain('this.mountBase');
  });
});
