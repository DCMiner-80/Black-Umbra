// Realism overhaul verification: new military maps, Tank, Gunship, 4 new weapons,
// 4 operator archetypes, 3D model builders, and shadow cascade behavior.
import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { BUILTIN_MAPS, defaultSettingsForMode, resolveMap } from '../shared/maps';
import { TUNING_CONFIG } from '../shared/tuning';
import {
  COUNTDOWN_MS,
  LOADOUT_WEAPONS,
  OPERATORS,
  OPERATOR_CLASSES,
  PICKUP_WEAPONS,
  WEAPONS,
} from '../shared/weapons';
import {
  EMPTY_INPUT,
  type GameEvent,
  type MapDef,
  type OperatorClass,
  type PickupWeaponId,
  type PlayerInput,
  type WeaponId,
} from '../shared/types';
import {
  ModelFactory,
  createGunshipModel,
  createRaiderModel,
  createSkybikeModel,
  createTankModel,
  createWeaponModel,
} from '../src/game/models';
import { World } from '../src/game/world';

interface PlayerSim {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  alive: boolean;
  health: number;
  shield: number;
  weapon: PickupWeaponId;
  ammo: number;
  onGround: boolean;
  vehicleId: string | null;
  respawnProtectUntil: number;
  move: { x: number; y: number; z: number; vx: number; vy: number; vz: number; onGround: boolean };
  input: PlayerInput;
}

interface VehicleSim {
  id: string;
  kind: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  turretYaw: number;
  driverId: string | null;
}

interface MatchInternals {
  players: Map<string, PlayerSim>;
  vehicles: Map<string, VehicleSim>;
}

function makeOpenArena(vehicles: MapDef['vehicles']): MapDef {
  const base = resolveMap('kestrel_airfield');
  return {
    ...base,
    id: 'realism_test_arena',
    name: 'Realism Test Arena',
    halfSize: 110,
    colliders: [],
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 26]], bravo: [[0, 0, -26]] },
    vehicles,
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 26 }, bravo: { x: 0, z: -26 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0], [0, 12], [0, -12]],
  };
}

function startMatch(
  map: MapDef,
  seeds?: Array<{
    id: string;
    name: string;
    team: 'alpha' | 'bravo';
    color: string;
    emblem: string;
    operator?: OperatorClass;
    primaryWeapon?: PickupWeaponId;
    isBot: boolean;
    connected: boolean;
    botControlled: boolean;
  }>,
) {
  const defaultSeeds = seeds ?? [
    {
      id: 'a',
      name: 'Alpha',
      team: 'alpha' as const,
      color: '#4cc9f0',
      emblem: '▲',
      operator: 'heavy' as OperatorClass,
      primaryWeapon: 'lmg' as PickupWeaponId,
      isBot: false,
      connected: true,
      botControlled: false,
    },
    {
      id: 'b',
      name: 'Bravo',
      team: 'bravo' as const,
      color: '#ff7b54',
      emblem: '◆',
      operator: 'breacher' as OperatorClass,
      primaryWeapon: 'smg' as PickupWeaponId,
      isBot: false,
      connected: true,
      botControlled: false,
    },
  ];
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 25, botCount: 0, mapId: map.id };
  const match = new Match({ roomId: 'realism-test', settings, map, seeds: defaultSeeds });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + COUNTDOWN_MS + 15);
  const t0 = (match.startedAt ?? match.now) + 1;
  match.step(t0);
  return { match, internals, t0 };
}

function placePlayer(internals: MatchInternals, id: string, x: number, z: number, yaw: number, y = 0): PlayerSim {
  const p = internals.players.get(id)!;
  p.x = x;
  p.y = y;
  p.z = z;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.yaw = yaw;
  p.pitch = 0;
  p.onGround = true;
  p.move.x = x;
  p.move.y = y;
  p.move.z = z;
  p.move.vx = 0;
  p.move.vy = 0;
  p.move.vz = 0;
  p.move.onGround = true;
  p.vehicleId = null;
  p.respawnProtectUntil = 0;
  return p;
}

let seq = 0;
function drive(match: Match, clock: { t: number }, p: PlayerSim, ms: number, patch: Partial<PlayerInput>, step = 33) {
  const end = clock.t + ms;
  while (clock.t < end) {
    match.handleInput(p.id, {
      ...EMPTY_INPUT,
      seq: ++seq,
      yaw: patch.yaw ?? p.yaw,
      pitch: patch.pitch ?? p.pitch,
      ...patch,
    });
    clock.t += step;
    match.step(clock.t);
  }
}

describe('realistic maps, weapons, operators and heavy vehicles', () => {
  it('registers Kestrel Airbase (desert) and Ironclad Dockyard (harbor) with combined arms', () => {
    const ids = BUILTIN_MAPS.map((m) => m.id);
    expect(ids).toContain('kestrel_airfield');
    expect(ids).toContain('iron_harbor');

    const desert = resolveMap('kestrel_airfield');
    expect(desert.theme).toBe('desert');
    expect(desert.vehicles.some((v) => v.kind === 'tank')).toBe(true);
    expect(desert.vehicles.some((v) => v.kind === 'gunship')).toBe(true);
    expect(desert.weaponPads.some((p) => p.item === 'lmg')).toBe(true);
    expect(desert.weaponPads.some((p) => p.item === 'gl')).toBe(true);

    const harbor = resolveMap('iron_harbor');
    expect(harbor.theme).toBe('harbor');
    expect(harbor.vehicles.some((v) => v.kind === 'tank')).toBe(true);
    expect(harbor.vehicles.some((v) => v.kind === 'gunship')).toBe(true);
    expect(harbor.weaponPads.some((p) => p.item === 'smg')).toBe(true);
    expect(harbor.weaponPads.some((p) => p.item === 'dmr')).toBe(true);
  });

  it('defines all four new tactical weapons with synced live tuning and loadout entries', () => {
    for (const id of ['smg', 'dmr', 'lmg', 'gl'] as const) {
      expect(WEAPONS[id]).toBeDefined();
      expect(PICKUP_WEAPONS).toContain(id);
      expect(WEAPONS[id].zoomFov).toBe(TUNING_CONFIG.weapons[id].zoomFov);
      expect(WEAPONS[id].magazine).toBeGreaterThan(0);
    }
    expect(LOADOUT_WEAPONS).toContain('smg');
    expect(LOADOUT_WEAPONS).toContain('dmr');
    expect(LOADOUT_WEAPONS).toContain('lmg');
    expect(WEAPONS.gl.explosionRadius).toBeGreaterThan(3);
  });

  it('spawns players with selected operator class and primary loadout weapon', () => {
    const map = makeOpenArena([]);
    const { match } = startMatch(map);
    const snap = match.buildSnapshot('a');
    const pa = snap.players.find((p) => p.id === 'a')!;
    const pb = snap.players.find((p) => p.id === 'b')!;
    expect(pa.operator).toBe('heavy');
    expect(pa.weapon).toBe('lmg');
    expect(pb.operator).toBe('breacher');
    expect(pb.weapon).toBe('smg');
    expect(OPERATOR_CLASSES).toEqual(['assault', 'recon', 'heavy', 'breacher']);
    for (const op of OPERATOR_CLASSES) {
      expect(OPERATORS[op].name.length).toBeGreaterThan(0);
      expect(OPERATORS[op].gearSummary.length).toBeGreaterThan(10);
    }
  });

  it('fires arcing 40mm grenades from the M32-X Thumper GL that detonate on target', () => {
    const map = makeOpenArena([]);
    const { match, internals, t0 } = startMatch(map);
    const shooter = placePlayer(internals, 'a', 0, 14, 0);
    const target = placePlayer(internals, 'b', 0, -4, Math.PI);
    shooter.weapon = 'gl';
    shooter.ammo = WEAPONS.gl.magazine;

    const clock = { t: t0 };
    // M32-X GL adds built-in vertical loft, so aiming level hits a target 18m downrange.
    drive(match, clock, shooter, 33, { fire: true, yaw: 0, pitch: 0 });
    const midSnap = match.buildSnapshot('a');
    const gren = midSnap.projectiles.find((pr) => pr.kind === 'grenade40');
    expect(gren).toBeDefined();

    // Advance flight until detonation.
    const startHealth = target.health + target.shield;
    drive(match, clock, shooter, 1500, { fire: false, yaw: 0, pitch: 0 });
    const afterSnap = match.buildSnapshot('a');
    const blast = afterSnap.events.find(
      (e): e is Extract<GameEvent, { type: 'explosion' }> => e.type === 'explosion' && e.kind === 'grenade40',
    );
    expect(blast).toBeDefined();
    expect(target.health + target.shield).toBeLessThan(startHealth);
  });

  it('supports Tank independent 360-degree turret tracking, hull driving, and 120mm cannon shells', () => {
    const map = makeOpenArena([{ id: 'v-tank', x: 0, z: 0, yaw: 0, kind: 'tank' }]);
    const { match, internals, t0 } = startMatch(map);
    const driver = placePlayer(internals, 'a', 0, 1.5, 0);
    const enemy = placePlayer(internals, 'b', -18, 0, -Math.PI / 2);
    const clock = { t: t0 };

    // Enter tank with a single interact pulse.
    drive(match, clock, driver, 33, { interact: true });
    expect(driver.vehicleId).toBe('v-tank');

    // Rotate aim 90 degrees left (yaw = +PI/2 looks along -X) while driving hull forward (-Z).
    const tank = internals.vehicles.get('v-tank')!;
    const startZ = tank.z;
    drive(match, clock, driver, 900, { forward: 1, yaw: Math.PI / 2, pitch: 0.02 });
    expect(tank.z).toBeLessThan(startZ - 2);
    expect(Math.abs(tank.turretYaw - Math.PI / 2)).toBeLessThan(0.18);

    // Move enemy directly in front of the rotated turret muzzle along -X and fire 120mm AP-HE shell.
    placePlayer(internals, 'b', tank.x - 18, tank.z, -Math.PI / 2);
    const enemyBefore = enemy.health + enemy.shield;
    drive(match, clock, driver, 33, { fire: true, yaw: Math.PI / 2, pitch: 0.01 });
    const snapMid = match.buildSnapshot('a');
    const shell = snapMid.projectiles.find((pr) => pr.kind === 'shell');
    const tankSnap = snapMid.vehicles.find((v) => v.id === 'v-tank');
    expect(tankSnap?.turretYaw).toBeDefined();
    expect(shell).toBeDefined();

    drive(match, clock, driver, 850, { fire: false, yaw: Math.PI / 2, pitch: 0.01 });
    const snapAfter = match.buildSnapshot('a');
    const blast = snapAfter.events.find(
      (e): e is Extract<GameEvent, { type: 'explosion' }> => e.type === 'explosion' && e.kind === 'shell',
    );
    expect(blast).toBeDefined();
    expect(enemy.health + enemy.shield < enemyBefore || !enemy.alive).toBe(true);
  });

  it('supports Gunship VTOL ascent/descent, 30mm chin cannon, and wing-pod rockets', () => {
    const map = makeOpenArena([{ id: 'v-heli', x: 0, z: 0, yaw: 0, kind: 'gunship' }]);
    const { match, internals, t0 } = startMatch(map);
    const pilot = placePlayer(internals, 'a', 0, 1.5, 0);
    placePlayer(internals, 'b', 0, -28, Math.PI);
    const clock = { t: t0 };

    // Board gunship with a single interact pulse.
    drive(match, clock, pilot, 33, { interact: true });
    expect(pilot.vehicleId).toBe('v-heli');

    // Ascend with Space and hold altitude.
    const heli = internals.vehicles.get('v-heli')!;
    drive(match, clock, pilot, 900, { jump: true, yaw: 0, pitch: -0.1 });
    const highY = heli.y;
    expect(highY).toBeGreaterThan(4.0);

    // Descend with C (enough time to arrest climb momentum and drop below peak).
    drive(match, clock, pilot, 1100, { crouch: true, yaw: 0, pitch: -0.1 });
    expect(heli.y).toBeLessThan(highY - 0.8);

    // Fire 30mm chin gun + wing-pod seeking rocket salvo.
    drive(match, clock, pilot, 220, { fire: true, yaw: 0, pitch: -0.1 });
    const snap = match.buildSnapshot('a');
    const hasShot = snap.events.some((e) => e.type === 'shot' && e.playerId === 'a');
    const hasRocket = snap.projectiles.some((pr) => pr.kind === 'missile') || snap.events.some((e) => e.type === 'missile');
    expect(hasShot).toBe(true);
    expect(hasRocket).toBe(true);
  });

  it('constructs 3D models for all 11 weapons and all 4 vehicle classes cleanly', () => {
    const factory = new ModelFactory();
    try {
      for (const id of Object.keys(WEAPONS) as WeaponId[]) {
        const view = createWeaponModel(factory, id, 'view');
        const world = createWeaponModel(factory, id, 'world');
        expect(view.group.children.length, `view weapon ${id}`).toBeGreaterThan(0);
        expect(world.group.children.length, `world weapon ${id}`).toBeGreaterThan(0);
        expect(Number.isFinite(view.muzzle.z)).toBe(true);
      }

      const raider = createRaiderModel(factory);
      const skybike = createSkybikeModel(factory);
      const tank = createTankModel(factory);
      const gunship = createGunshipModel(factory);

      expect(raider.wheels.length).toBe(4);
      expect(skybike.wheels.length).toBe(4);
      expect(tank.turret).toBeDefined();
      expect(tank.wheels.length).toBe(12);
      expect(gunship.rotors?.length).toBe(2);
      expect(typeof World.prototype.updateCascadeShadow).toBe('function');
    } finally {
      factory.dispose();
    }
  });
});
