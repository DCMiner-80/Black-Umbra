import { describe, expect, it } from 'vitest';
import {
  ARMOR_COLORS,
  BOT_DIFFICULTY,
  DEFAULT_ROOM_SETTINGS,
  EMBLEMS,
  MODES,
  PICKUP_WEAPONS,
  PLAYER_RADIUS,
  PLAYLISTS,
  VEHICLE_COLLISION_HEIGHT,
  VEHICLE_RADIUS,
  WEAPONS,
} from '../shared/weapons';
import {
  BUILTIN_MAPS,
  FORGE_LIMIT,
  FORGE_MAP_ID,
  buildForgeMap,
  clampForgePosition,
  createDefaultForgeDesign,
  createEmptyForgeDesign,
  defaultSettingsForMode,
  getBuiltinMap,
  isForgeReserved,
  mapNameFor,
  resolveMap,
  sanitizeForgeDesign,
  sanitizeRoomSettings,
} from '../shared/maps';
import {
  circleFree,
  circleFreeAtHeight,
  clamp,
  dist2D,
  lerpAngle,
  normalizeAngle,
  raycastColliders,
  resolveCircleVsColliders,
  resolveCircleVsCollidersAtHeight,
  segmentBlocked,
} from '../shared/collision';
import { TUNING_CONFIG } from '../shared/tuning';
import type { GameMode, WeaponId } from '../shared/types';

describe('weapon and mode constants', () => {
  it('defines every weapon with sane stats and matching ids', () => {
    const ids = Object.keys(WEAPONS) as WeaponId[];
    expect(ids).toEqual(expect.arrayContaining(['pulse', 'sidearm', 'shotgun', 'sniper', 'rocket', 'voidblade', 'turret']));
    for (const id of ids) {
      const w = WEAPONS[id];
      expect(w.id, id).toBe(id);
      expect(w.name.length, id).toBeGreaterThan(2);
      expect(w.damage, id).toBeGreaterThan(0);
      expect(w.fireRate, id).toBeGreaterThan(0);
      expect(w.magazine, id).toBeGreaterThan(0);
      expect(w.range, id).toBeGreaterThan(0);
      expect(w.burst, id).toBeGreaterThanOrEqual(1);
      expect(w.pellets, id).toBeGreaterThanOrEqual(1);
      expect(w.reloadTime, id).toBeGreaterThanOrEqual(0);
      expect(w.headshotMultiplier, id).toBeGreaterThanOrEqual(1);
      expect(w.zoomFov, id).toBeGreaterThan(0);
      expect(w.zoomFov, id).toBeLessThanOrEqual(92);
      expect(/^#[0-9a-f]{6}$/i.test(w.color), id).toBe(true);
    }
  });

  it('keeps pickup weapons separate from the vehicle turret', () => {
    expect(PICKUP_WEAPONS).not.toContain('turret');
    expect(new Set(PICKUP_WEAPONS).size).toBe(PICKUP_WEAPONS.length);
    for (const id of PICKUP_WEAPONS) {
      expect(WEAPONS[id]).toBeDefined();
      expect(WEAPONS[id].hudMode).not.toBe('turret');
    }
  });

  it('defines all five modes and four playlists', () => {
    const modes: GameMode[] = ['slayer', 'oddball', 'ctf', 'koth', 'infection'];
    for (const mode of modes) {
      const def = MODES[mode];
      expect(def.id, mode).toBe(mode);
      expect(def.name.length, mode).toBeGreaterThan(3);
      expect(def.description.length, mode).toBeGreaterThan(10);
      expect(def.defaultTime, mode).toBeGreaterThanOrEqual(60);
      expect(def.goalLabel.length, mode).toBeGreaterThan(2);
    }
    for (const playlist of Object.values(PLAYLISTS)) {
      expect(playlist.modes.length).toBeGreaterThan(0);
      for (const mode of playlist.modes) expect(MODES[mode]).toBeDefined();
    }
    expect(Object.keys(PLAYLISTS)).toEqual(expect.arrayContaining(['quick', 'slayer', 'objective', 'infection']));
  });

  it('defines bot difficulties, colors and emblems', () => {
    for (const d of ['recruit', 'normal', 'heroic', 'legendary'] as const) {
      expect(BOT_DIFFICULTY[d].accuracy).toBeGreaterThan(0);
      expect(BOT_DIFFICULTY[d].accuracy).toBeLessThanOrEqual(1);
      expect(BOT_DIFFICULTY[d].reactionMs).toBeGreaterThan(0);
    }
    expect(ARMOR_COLORS.length).toBeGreaterThanOrEqual(8);
    for (const c of ARMOR_COLORS) expect(/^#[0-9a-f]{6}$/i.test(c)).toBe(true);
    expect(new Set(EMBLEMS).size).toBe(EMBLEMS.length);
  });
});

describe('collision helpers', () => {
  it('pushes a circle out of a box and keeps free points unchanged', () => {
    const colliders = [{ id: 'box', pos: [0, 1, 0] as [number, number, number], size: [4, 2, 4] as [number, number, number] }];
    const free = resolveCircleVsColliders(10, 10, 0.5, colliders);
    expect(free).toEqual({ x: 10, z: 10, hit: false });
    const blocked = resolveCircleVsColliders(0, 0, 0.5, colliders);
    expect(blocked.hit).toBe(true);
    expect(circleFree(blocked.x, blocked.z, 0.5, 50, colliders)).toBe(true);
    expect(circleFree(1.9, 0, 0.5, 50, colliders)).toBe(false);
  });

  it('raycasts and tests line of sight against walls', () => {
    const colliders = [{ id: 'wall', pos: [0, 1, 0] as [number, number, number], size: [2, 2, 10] as [number, number, number] }];
    expect(raycastColliders(-5, 0, 1, 0, 20, colliders)).toBeCloseTo(4, 5);
    expect(segmentBlocked(-5, 0, 5, 0, colliders)).toBe(true);
    expect(segmentBlocked(-5, 8, 5, 8, colliders)).toBe(false);
    expect(raycastColliders(-5, 0, 1, 0, 3, colliders)).toBe(3);
  });

  it('handles angle math and clamping', () => {
    expect(clamp(12, 0, 10)).toBe(10);
    expect(clamp(-4, 0, 10)).toBe(0);
    expect(normalizeAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 5);
    expect(lerpAngle(3.1, -3.1, 0.5)).toBeCloseTo(Math.PI, 2);
    expect(dist2D(0, 0, 3, 4)).toBe(5);
  });

  it('height-aware collision skips overhead decks and lets bodies stand on platform tops', () => {
    // Slab from y=3.2 to y=4.0, deck top 4.0. Post from y=0 to y=3.5.
    const slab = { id: 'deck', pos: [0, 3.6, 0] as [number, number, number], size: [8, 0.8, 8] as [number, number, number], style: 'platform' as const };
    const post = { id: 'post', pos: [10, 1.75, 0] as [number, number, number], size: [2, 3.5, 2] as [number, number, number] };
    const colliders = [slab, post];

    // Vehicle body fits under the deck slab at ground level.
    expect(resolveCircleVsCollidersAtHeight(0, 0, 0.6, 0, VEHICLE_COLLISION_HEIGHT, colliders).hit).toBe(false);
    expect(circleFreeAtHeight(0, 0, 0.6, 0, VEHICLE_COLLISION_HEIGHT, 40, colliders)).toBe(true);
    // A tall body (head above the slab bottom) is blocked.
    expect(resolveCircleVsCollidersAtHeight(0, 0, 0.6, 0, 3.6, colliders).hit).toBe(true);
    // Standing on the deck top ignores the slab underfoot but still collides with the post.
    expect(resolveCircleVsCollidersAtHeight(0, 0, 0.5, 4.0, 1.8, [slab]).hit).toBe(false);
    expect(resolveCircleVsCollidersAtHeight(10, 0, 0.5, 0, 1.8, colliders).hit).toBe(true);
    expect(circleFreeAtHeight(10, 0, 0.5, 0, 1.8, 40, colliders)).toBe(false);
    // A player at ground level is blocked by the 3.5 m post, but a body at deck height clears it.
    expect(resolveCircleVsCollidersAtHeight(10, 0, 0.5, 4.0, 1.8, [post]).hit).toBe(false);
  });
});

describe('built-in map integrity', () => {
  const playerHeight = TUNING_CONFIG.movement.playerHeight;
  const vehicleHeight = VEHICLE_COLLISION_HEIGHT;
  const clearancePoints = (map: (typeof BUILTIN_MAPS)[number]) => {
    const checks: { label: string; x: number; z: number; radius: number; height: number }[] = [];
    map.spawns.alpha.forEach((s, i) => checks.push({ label: `alpha spawn ${i}`, x: s[0], z: s[2], radius: PLAYER_RADIUS, height: playerHeight }));
    map.spawns.bravo.forEach((s, i) => checks.push({ label: `bravo spawn ${i}`, x: s[0], z: s[2], radius: PLAYER_RADIUS, height: playerHeight }));
    map.weaponPads.forEach((p) => checks.push({ label: `pad ${p.id} (${p.item})`, x: p.x, z: p.z, radius: 0.6, height: playerHeight }));
    map.vehicles.forEach((v) => checks.push({ label: `vehicle ${v.id}`, x: v.x, z: v.z, radius: VEHICLE_RADIUS, height: vehicleHeight }));
    map.hillPoints.forEach((h, i) => checks.push({ label: `hill ${i}`, x: h[0], z: h[2], radius: 0.6, height: playerHeight }));
    map.nav.forEach((n, i) => checks.push({ label: `nav ${i}`, x: n[0], z: n[1], radius: 0.5, height: playerHeight }));
    checks.push({ label: 'alpha base', x: map.bases.alpha.x, z: map.bases.alpha.z, radius: 1.2, height: playerHeight });
    checks.push({ label: 'bravo base', x: map.bases.bravo.x, z: map.bases.bravo.z, radius: 1.2, height: playerHeight });
    checks.push({ label: 'ball spawn', x: map.ballSpawn[0], z: map.ballSpawn[2], radius: 1.0, height: playerHeight });
    return checks;
  };

  for (const map of BUILTIN_MAPS) {
    it(`${map.name} has valid bounds, spawns, pads, hills, vehicles and nav points`, () => {
      // Much larger arenas than the original 40-44 m half-size maps.
      expect(map.halfSize).toBeGreaterThanOrEqual(72);
      expect(map.spawns.alpha.length).toBeGreaterThanOrEqual(6);
      expect(map.spawns.bravo.length).toBeGreaterThanOrEqual(6);
      expect(map.hillPoints.length).toBeGreaterThanOrEqual(4);
      expect(map.vehicles.length).toBeGreaterThanOrEqual(4);
      expect(map.weaponPads.length).toBeGreaterThanOrEqual(6);
      expect(map.nav.length).toBeGreaterThanOrEqual(40);
      expect(map.weaponPads.some((p) => p.item === 'rocket' || p.item === 'sniper')).toBe(true);
      expect(map.colliders.length).toBeGreaterThan(8);
      expect(new Set(map.colliders.map((c) => c.id)).size).toBe(map.colliders.length);
      const lim = map.halfSize - PLAYER_RADIUS;
      for (const s of [...map.spawns.alpha, ...map.spawns.bravo]) {
        expect(Math.abs(s[0]), `${map.id} spawn x`).toBeLessThanOrEqual(lim);
        expect(Math.abs(s[2]), `${map.id} spawn z`).toBeLessThanOrEqual(lim);
        expect(s[1], `${map.id} spawn y`).toBeGreaterThanOrEqual(0);
      }
      for (const check of clearancePoints(map)) {
        expect(Math.abs(check.x), `${map.id} ${check.label} x in bounds`).toBeLessThanOrEqual(map.halfSize - check.radius);
        expect(Math.abs(check.z), `${map.id} ${check.label} z in bounds`).toBeLessThanOrEqual(map.halfSize - check.radius);
        // Height-aware: ground points may sit under open decks/tunnel ceilings but not inside solid walls.
        expect(
          circleFreeAtHeight(check.x, check.z, check.radius, 0, check.height, map.halfSize, map.colliders),
          `${map.id} ${check.label} at (${check.x}, ${check.z}) overlaps a solid collider at body height`,
        ).toBe(true);
      }
      // Colliders must stay inside the arena and never dip below the floor.
      for (const c of map.colliders) {
        expect(Math.abs(c.pos[0]) + c.size[0] / 2, `${map.id} collider ${c.id} x bounds`).toBeLessThanOrEqual(map.halfSize + 0.01);
        expect(Math.abs(c.pos[2]) + c.size[2] / 2, `${map.id} collider ${c.id} z bounds`).toBeLessThanOrEqual(map.halfSize + 0.01);
        expect(c.pos[1] - c.size[1] / 2, `${map.id} collider ${c.id} ground`).toBeGreaterThanOrEqual(-0.01);
      }
      // Multi-level + tunnel structure checks.
      const ramps = map.ramps ?? [];
      expect(ramps.length, `${map.id} ramps`).toBeGreaterThanOrEqual(2);
      expect(new Set(ramps.map((r) => r.id)).size, `${map.id} unique ramp ids`).toBe(ramps.length);
      for (const r of ramps) {
        const alongX = r.dir === '+x' || r.dir === '-x';
        const halfAlong = r.length / 2;
        const halfAcross = r.width / 2;
        const extX = alongX ? halfAlong : halfAcross;
        const extZ = alongX ? halfAcross : halfAlong;
        expect(Math.abs(r.x) + extX, `${map.id} ramp ${r.id} x bounds`).toBeLessThanOrEqual(map.halfSize + 0.01);
        expect(Math.abs(r.z) + extZ, `${map.id} ramp ${r.id} z bounds`).toBeLessThanOrEqual(map.halfSize + 0.01);
        expect(r.rise, `${map.id} ramp ${r.id} rise`).toBeGreaterThanOrEqual(2.5);
        expect(r.width, `${map.id} ramp ${r.id} width`).toBeGreaterThanOrEqual(3.2);
        expect(r.length, `${map.id} ramp ${r.id} run`).toBeGreaterThanOrEqual(7);
        // Walkable slope: no steeper than ~35 degrees.
        expect(r.rise / r.length, `${map.id} ramp ${r.id} slope`).toBeLessThanOrEqual(0.7);
        expect(r.rise / r.length, `${map.id} ramp ${r.id} slope`).toBeGreaterThan(0.2);
      }
      const upperPlatforms = map.colliders.filter((c) => {
        const top = c.pos[1] + c.size[1] / 2;
        const bottom = c.pos[1] - c.size[1] / 2;
        return (c.style === 'platform' || c.style === 'tunnel') && top >= 3.2 && top <= 6 && bottom >= 2.4;
      });
      expect(upperPlatforms.length, `${map.id} upper decks / tunnel roofs`).toBeGreaterThanOrEqual(4);
      expect(map.colliders.filter((c) => c.style === 'platform').length, `${map.id} platform decks`).toBeGreaterThanOrEqual(2);
      const tunnelCeilings = map.colliders.filter((c) => {
        const top = c.pos[1] + c.size[1] / 2;
        const bottom = c.pos[1] - c.size[1] / 2;
        return c.style === 'tunnel' && bottom >= 2.8 && top >= 3.2;
      });
      expect(tunnelCeilings.length, `${map.id} overhead tunnel ceilings`).toBeGreaterThanOrEqual(2);
      for (const roof of tunnelCeilings) {
        const bottom = roof.pos[1] - roof.size[1] / 2;
        expect(bottom, `${map.id} tunnel ${roof.id} player clearance`).toBeGreaterThanOrEqual(playerHeight + 0.8);
        expect(bottom, `${map.id} tunnel ${roof.id} vehicle clearance`).toBeGreaterThanOrEqual(vehicleHeight + 0.4);
      }
      expect(getBuiltinMap(map.id)).toBe(map);
    });
  }
});

describe('Forge map building and sanitizing', () => {
  it('creates unique ids and valid defaults', () => {
    const design = createDefaultForgeDesign('Test Arena');
    expect(design.version).toBe(1);
    expect(design.name).toBe('Test Arena');
    expect(design.objects.length).toBeGreaterThan(4);
    expect(new Set(design.objects.map((o) => o.id)).size).toBe(design.objects.length);
    expect(design.objects.some((o) => o.kind === 'weaponPad')).toBe(true);
    expect(createEmptyForgeDesign('Blank').objects).toEqual([]);
  });

  it('sanitizes hostile or malformed Forge data', () => {
    expect(sanitizeForgeDesign(null)).toBeNull();
    expect(sanitizeForgeDesign({ objects: 'no' })).toBeNull();
    const cleaned = sanitizeForgeDesign({
      version: 99,
      name: '  A very long forge map name that should be sliced  ',
      objects: [
        { id: 'a', kind: 'wall', x: 999, z: -999, rot: 7 },
        { id: 'b', kind: 'weaponPad', x: 4, z: 4, item: 'not-a-weapon' },
        { id: 'c', kind: 'hacker', x: 0, z: 0 },
        { id: 'd', kind: 'crate', x: 'NaN', z: 2 },
        { id: 'e', kind: 'rock', x: -5, z: 5, rot: -3 },
        null,
      ],
    });
    expect(cleaned).not.toBeNull();
    expect(cleaned!.version).toBe(1);
    expect(cleaned!.name.length).toBeLessThanOrEqual(32);
    expect(cleaned!.objects.length).toBe(3);
    expect(cleaned!.objects[0]).toMatchObject({ kind: 'wall', x: FORGE_LIMIT, z: -FORGE_LIMIT, rot: 3 });
    expect(cleaned!.objects[1]).toMatchObject({ kind: 'weaponPad', item: 'pulse' });
    expect(cleaned!.objects[2]).toMatchObject({ kind: 'rock', x: -5, z: 5, rot: 3 });
  });

  it('caps object count at 90', () => {
    const objects = Array.from({ length: 150 }, (_, i) => ({ id: `o${i}`, kind: 'crate' as const, x: (i % 20) - 10, z: Math.floor(i / 20) - 5, rot: 0 as const }));
    const cleaned = sanitizeForgeDesign({ version: 1, name: 'Crowded', objects });
    expect(cleaned!.objects.length).toBe(90);
  });

  it('clamps positions and marks reserved spawn/center zones', () => {
    expect(clampForgePosition(99, -99)).toEqual({ x: FORGE_LIMIT, z: -FORGE_LIMIT });
    expect(clampForgePosition(2.4, 2.6)).toEqual({ x: 2, z: 3 });
    expect(isForgeReserved(0, 0)).toBe(true);
    expect(isForgeReserved(0, -31)).toBe(true);
    expect(isForgeReserved(0, 31)).toBe(true);
    expect(isForgeReserved(15, -10)).toBe(false);
  });

  it('builds a playable Forge arena from a design', () => {
    const design = createDefaultForgeDesign('Arena X');
    const map = buildForgeMap(design);
    expect(map.id).toBe(FORGE_MAP_ID);
    expect(map.theme).toBe('forge');
    expect(map.name).toBe('Arena X');
    expect(map.halfSize).toBe(38);
    expect(map.colliders.length).toBe(12);
    expect(map.weaponPads.length).toBe(6);
    expect(map.weaponPads.some((p) => p.item === 'sniper')).toBe(true);
    // Every object-built collider has size matching FORGE_OBJECT_DIMS (rotation may swap w/d).
    for (const c of map.colliders) {
      expect(c.size[1]).toBeGreaterThanOrEqual(2.4);
      expect([1.2, 2.4, 4, 5, 6].some((v) => Math.abs(c.size[0] - v) < 0.001)).toBe(true);
    }
    // Spawns and objectives stay clear even if a design tries to wall them off.
    const allSpawns = [...map.spawns.alpha, ...map.spawns.bravo];
    for (const s of allSpawns) expect(circleFree(s[0], s[2], PLAYER_RADIUS, map.halfSize, map.colliders)).toBe(true);
    for (const h of map.hillPoints) expect(circleFree(h[0], h[2], 0.6, map.halfSize, map.colliders)).toBe(true);
    expect(mapNameFor(FORGE_MAP_ID, design)).toBe('Arena X');
    expect(resolveMap(FORGE_MAP_ID, design).name).toBe('Arena X');
  });

  it('drops collider placements that intrude on reserved areas or spawns', () => {
    const design = sanitizeForgeDesign({
      name: 'Reserved Test',
      objects: [
        { id: 'w1', kind: 'wall', x: 0, z: -30, rot: 0 },
        { id: 'w2', kind: 'wall', x: 0, z: 0, rot: 0 },
        { id: 'w3', kind: 'wall', x: 0, z: -29, rot: 0 },
        { id: 'w4', kind: 'wall', x: 12, z: 12, rot: 0 },
        { id: 'p1', kind: 'weaponPad', x: 0, z: 0, rot: 0, item: 'rocket' },
        { id: 'p2', kind: 'weaponPad', x: 10, z: -10, rot: 0, item: 'sniper' },
      ],
    })!;
    const map = buildForgeMap(design);
    const pads = map.weaponPads.map((p) => p.item);
    expect(pads).toEqual(['sniper']);
    // w1 (0,-30) rejected (reserved). w2 rejected (center). w3 (0,-29) rejected by spawn overlap. w4 survives.
    expect(map.colliders.length).toBe(1);
    expect(map.colliders[0].pos[0]).toBe(12);
    expect(map.colliders[0].pos[2]).toBe(12);
  });
});

describe('room settings helpers', () => {
  it('provides mode defaults', () => {
    for (const mode of Object.keys(MODES) as GameMode[]) {
      const s = defaultSettingsForMode(mode);
      expect(s.mode).toBe(mode);
      expect(s.mapId).toBe('umbra_basin');
      expect(s.timeLimit).toBe(MODES[mode].defaultTime);
      if (mode === 'infection') {
        expect(s.killGoal).toBe(0);
        expect(s.botCount).toBe(7);
      } else {
        expect(s.killGoal).toBe(MODES[mode].defaultGoal);
        expect(s.botCount).toBe(6);
      }
    }
  });

  it('clamps hostile settings into valid ranges', () => {
    const s = sanitizeRoomSettings({
      mode: 'ctf',
      mapId: 'does_not_exist',
      killGoal: 9999,
      timeLimit: 5,
      botCount: 500,
      maxPlayers: 999,
      botDifficulty: 'legendary',
      isPrivate: true,
    });
    expect(s.mode).toBe('ctf');
    expect(s.mapId).toBe('umbra_basin');
    expect(s.killGoal).toBe(5);
    expect(s.timeLimit).toBe(120);
    expect(s.botCount).toBe(9);
    expect(s.maxPlayers).toBe(12);
    expect(s.botDifficulty).toBe('legendary');
    expect(s.isPrivate).toBe(true);
    const slayer = sanitizeRoomSettings({ mode: 'slayer', killGoal: 1, timeLimit: 99999, botCount: -4, maxPlayers: 1, botDifficulty: 'impossible' as never });
    expect(slayer.killGoal).toBe(10);
    expect(slayer.timeLimit).toBe(900);
    expect(slayer.botCount).toBe(0);
    expect(slayer.maxPlayers).toBe(2);
    expect(slayer.botDifficulty).toBe(DEFAULT_ROOM_SETTINGS.botDifficulty);
    const inf = sanitizeRoomSettings({ mode: 'infection', killGoal: 99, timeLimit: 999 });
    expect(inf.killGoal).toBe(0);
    expect(inf.timeLimit).toBe(300);
  });

  it('preserves base mode when only unrelated fields change', () => {
    const base = defaultSettingsForMode('oddball');
    const next = sanitizeRoomSettings({ mapId: 'frostline', botCount: 3 }, base);
    expect(next.mode).toBe('oddball');
    expect(next.killGoal).toBe(base.killGoal);
    expect(next.timeLimit).toBe(base.timeLimit);
    expect(next.mapId).toBe('frostline');
    expect(next.botCount).toBe(3);
  });

  it('requires sanitized customMap only when using the forge map', () => {
    const withForge = sanitizeRoomSettings({ mode: 'slayer', mapId: FORGE_MAP_ID, customMap: createDefaultForgeDesign('F') });
    expect(withForge.mapId).toBe(FORGE_MAP_ID);
    expect(withForge.customMap?.name).toBe('F');
    const without = sanitizeRoomSettings({ mode: 'slayer', mapId: 'frostline', customMap: createDefaultForgeDesign('F') });
    expect(without.customMap).toBeNull();
  });
});
