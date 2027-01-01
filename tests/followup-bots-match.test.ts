// Follow-up: bots use and fight vehicles, dodge M.O.A.B. drops, plus reconnect/replay/summary hooks.
import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import { COUNTDOWN_MS } from '../shared/weapons';
import { EMPTY_INPUT, type MapDef, type PlayerInput, type Team } from '../shared/types';
import { VEHICLE_SPECS } from '../shared/weapons';

type AnyPlayer = Record<string, any>;
type AnyVehicle = Record<string, any>;

interface Internals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, AnyVehicle>;
  projectiles: Array<Record<string, any>>;
  replayEvents: Array<{ t: number; type: string; text: string; team?: Team | null; x?: number; z?: number }>;
}

const TICK = 1000 / 30;

function seed(
  id: string,
  team: Team,
  opts: Partial<{ isBot: boolean; emblem: string; difficulty: 'recruit' | 'normal' | 'heroic' | 'legendary' }> = {},
) {
  return {
    id,
    name: id.toUpperCase(),
    team,
    color: team === 'alpha' ? '#4cc9f0' : '#ff7b54',
    emblem: opts.emblem ?? (team === 'alpha' ? '▲' : '◆'),
    isBot: opts.isBot ?? false,
    botDifficulty: opts.difficulty ?? 'legendary',
    connected: true,
    botControlled: false,
  };
}

function testMap(opts: {
  vehicles?: MapDef['vehicles'];
  halfSize?: number;
  spawns?: MapDef['spawns'];
  mode?: 'slayer' | 'ctf' | 'koth' | 'oddball' | 'infection';
} = {}): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'followup_bots_test',
    name: 'Followup Bots Test',
    halfSize: opts.halfSize ?? 120,
    colliders: [],
    ramps: [],
    weaponPads: [],
    spawns: opts.spawns ?? { alpha: [[0, 0, 30]], bravo: [[0, 0, -30]] },
    vehicles: opts.vehicles ?? [],
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 30 }, bravo: { x: 0, z: -30 } },
    ballSpawn: [0, 0, 0],
    nav: [
      [0, 0],
      [0, 15],
      [0, -15],
    ],
  };
}

function startMatch(
  map: MapDef,
  seeds: ReturnType<typeof seed>[],
  mode: 'slayer' | 'ctf' | 'koth' | 'oddball' | 'infection' = 'slayer',
) {
  const settings = {
    ...defaultSettingsForMode(mode),
    mapId: map.id,
    timeLimit: 180,
    killGoal: 50,
    botCount: 0,
    maxPlayers: 8,
    botDifficulty: 'legendary' as const,
  };
  const match = new Match({ roomId: 'r-followup-bots', settings, map, seeds });
  const inner = match as unknown as Internals;
  match.step(match.now + COUNTDOWN_MS + 10);
  const t = { t: match.startedAt! + 1 };
  match.step(t.t);
  return { match, inner, t };
}

function placePlayer(inner: Internals, id: string, x: number, z: number, yaw = 0, y = 0) {
  const p = inner.players.get(id)!;
  p.x = x;
  p.y = y;
  p.z = z;
  p.yaw = yaw;
  p.pitch = 0;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
  p.onGround = true;
  p.alive = true;
  p.vehicleId = null;
  p.respawnProtectUntil = 0;
  p.move.x = x;
  p.move.y = y;
  p.move.z = z;
  p.move.vx = 0;
  p.move.vy = 0;
  p.move.vz = 0;
  p.move.onGround = true;
  p.move.mantling = false;
  p.move.sliding = false;
  return p;
}

let inputSeq = 0;
function sendInput(match: Match, p: AnyPlayer, patch: Partial<PlayerInput> = {}) {
  match.handleInput(p.id, {
    ...EMPTY_INPUT,
    seq: ++inputSeq,
    yaw: p.vehicleId ? (patch.yaw ?? p.input.yaw ?? p.yaw) : p.yaw,
    pitch: p.pitch,
    ...patch,
  });
}

function holdHuman(
  match: Match,
  t: { t: number },
  p: AnyPlayer,
  ms: number,
  patch: Partial<PlayerInput> = {},
  onTick?: () => void,
) {
  const end = t.t + ms;
  while (t.t < end) {
    sendInput(match, p, patch);
    t.t += TICK;
    match.step(t.t);
    match.clearEvents();
    onTick?.();
    if (match.phase !== 'playing') break;
  }
}

function enterVehicle(
  match: Match,
  inner: Internals,
  t: { t: number },
  playerId: string,
  vehicleId: string,
) {
  const v = inner.vehicles.get(vehicleId)!;
  const p = placePlayer(inner, playerId, v.x + 2, v.z, v.yaw, v.y);
  sendInput(match, p, { interact: true, yaw: v.yaw });
  t.t += TICK;
  match.step(t.t);
  match.clearEvents();
  expect(p.vehicleId, `failed to enter ${vehicleId}`).toBe(vehicleId);
  return { p, v };
}

describe('Follow-up bots and vehicles', () => {
  it('targets an enemy riding in a vehicle and damages the vehicle', () => {
    const { match, inner, t } = startMatch(
      testMap({ vehicles: [{ id: 'v-enemy', x: 0, z: 0, yaw: 0, kind: 'raider' }] }),
      [seed('bot', 'alpha', { isBot: true }), seed('enemy', 'bravo')],
    );
    enterVehicle(match, inner, t, 'enemy', 'v-enemy');
    const bot = placePlayer(inner, 'bot', 0, 16);
    const enemyVehicle = inner.vehicles.get('v-enemy')!;
    const healthBefore = enemyVehicle.health;
    const events: string[] = [];

    for (let ms = 0; ms <= 8000; ms += TICK) {
      t.t += TICK;
      match.step(t.t);
      for (const ev of match.events) {
        if (ev.type === 'shot' && ev.playerId === 'bot') events.push(ev.weapon);
      }
      match.clearEvents();
      if (enemyVehicle.health < healthBefore) break;
    }

    expect(enemyVehicle.driverId).toBe('enemy');
    expect(bot.alive).toBe(true);
    expect(events.length, 'bot should fire at the enemy vehicle').toBeGreaterThan(0);
    expect(enemyVehicle.health, 'vehicle hull should take bot fire').toBeLessThan(healthBefore);
  });

  it('walks to a nearby free vehicle, enters it, drives, and fires', () => {
    const { match, inner, t } = startMatch(
      testMap({
        vehicles: [{ id: 'v-take', x: 0, z: -8, yaw: 0, kind: 'raider' }],
        spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -36]] },
      }),
      [seed('bot', 'alpha', { isBot: true }), seed('enemy', 'bravo')],
    );
    const bot = placePlayer(inner, 'bot', 0, 0);
    placePlayer(inner, 'enemy', 0, -40);
    const vehicle = inner.vehicles.get('v-take')!;
    const startZ = vehicle.z;
    let entered = false;
    let fired = false;

    for (let ms = 0; ms <= 15000; ms += TICK) {
      t.t += TICK;
      match.step(t.t);
      for (const ev of match.events) {
        if (entered && ev.type === 'shot' && ev.playerId === 'bot') fired = true;
      }
      match.clearEvents();
      if (bot.vehicleId === 'v-take') entered = true;
      if (entered && fired && Math.abs(vehicle.z - startZ) > 2) break;
    }

    expect(entered, 'bot should walk to and enter the free Raider').toBe(true);
    expect(bot.vehicleId).toBe('v-take');
    expect(vehicle.driverId).toBe('bot');
    expect(
      Math.abs(vehicle.z - startZ),
      `vehicle should drive from its spawn: bot=(${bot.x.toFixed(1)},${bot.z.toFixed(1)}) veh=(${vehicle.x.toFixed(1)},${vehicle.z.toFixed(1)}) input=${JSON.stringify({ f: bot.input.forward, st: bot.input.steer, yaw: bot.input.yaw, fire: bot.input.fire, jump: bot.input.jump })}`,
    ).toBeGreaterThan(2);
    expect(fired, 'bot should fire the vehicle cannon').toBe(true);
  });

  it('enters and fires every vehicle kind', () => {
    const kinds = ['raider', 'prowler', 'goliath', 'tank', 'skybike', 'gunship'] as const;
    for (const kind of kinds) {
      const { match, inner, t } = startMatch(
        testMap({
          vehicles: [{ id: 'v-use', x: 0, z: -8, yaw: 0, kind }],
          spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -36]] },
        }),
        [seed('bot', 'alpha', { isBot: true }), seed('enemy', 'bravo')],
      );
      const bot = placePlayer(inner, 'bot', 0, 0);
      placePlayer(inner, 'enemy', 0, -42);
      const vehicle = inner.vehicles.get('v-use')!;
      let entered = false;
      let fired = false;
      let moved = 0;
      const startX = vehicle.x;
      const startZ = vehicle.z;
      for (let ms = 0; ms <= 14000; ms += TICK) {
        t.t += TICK;
        match.step(t.t);
        for (const ev of match.events) {
          if (entered && (ev.type === 'shot' || ev.type === 'missile') && ev.playerId === 'bot') fired = true;
        }
        match.clearEvents();
        if (bot.vehicleId === 'v-use') {
          entered = true;
          moved = Math.hypot(vehicle.x - startX, vehicle.z - startZ);
        }
        if (entered && fired && moved > 1) break;
      }
      expect(entered, `${kind}: bot enters vehicle`).toBe(true);
      expect(fired, `${kind}: bot fires vehicle weapon`).toBe(true);
      expect(moved, `${kind}: vehicle moves with bot driver`).toBeGreaterThan(1);
    }
  });

  it('sprints away from an incoming enemy M.O.A.B. predicted blast', () => {
    const { match, inner, t } = startMatch(
      testMap({
        vehicles: [{ id: 'v-bike', x: 0, z: -20, yaw: 0, kind: 'skybike' }],
      }),
      [seed('pilot', 'alpha'), seed('bot', 'bravo', { isBot: true })],
    );
    const { p: pilot, v: bike } = enterVehicle(match, inner, t, 'pilot', 'v-bike');
    const bot = placePlayer(inner, 'bot', 0, -15);
    bike.y = 25;
    bike.vy = 0;
    const startDist = Math.hypot(bot.x - bike.x, bot.z - bike.z);
    expect(startDist).toBeLessThan(8);

    sendInput(match, pilot, { moab: true, yaw: bike.yaw });
    t.t += TICK;
    match.step(t.t);
    expect(match.events.some((ev) => ev.type === 'moab')).toBe(true);
    match.clearEvents();

    for (let i = 0; i < 12; i++) {
      sendInput(match, pilot, { yaw: bike.yaw });
      t.t += TICK;
      match.step(t.t);
      match.clearEvents();
    }

    // Bomb is still falling; the bot must have moved away from the impact point.
    expect(match.projectiles.some((pj: any) => pj.kind === 'moab')).toBe(true);
    const endDist = Math.hypot(bot.x - bike.x, bot.z - bike.z);
    expect(endDist, 'bot should run away from the predicted blast centre').toBeGreaterThan(startDist + 1.5);
    expect(Math.hypot(bot.x - 0, bot.z + 15), 'bot displacement should be finite').toBeLessThan(20);
  });
});

describe('Follow-up reconnect, summary and replay hooks', () => {
  it('reconnectPlayer returns control to the same human player and keeps score/position', () => {
    const { match, inner, t } = startMatch(
      testMap(),
      [seed('human', 'alpha'), seed('enemy', 'bravo')],
    );
    const human = placePlayer(inner, 'human', 7, 9);
    human.score = 250;
    human.kills = 3;
    human.developerMode = true;
    match.disconnectPlayer('human');
    expect(human.connected).toBe(false);
    expect(human.botControlled).toBe(true);
    expect(match.setDeveloperMode('human', true)).toBe(false);

    const ok = match.reconnectPlayer('human');
    expect(ok).toBe(true);
    expect(human.id).toBe('human');
    expect(human.connected).toBe(true);
    expect(human.botControlled).toBe(false);
    expect(human.developerMode).toBe(false);
    expect(human.score).toBe(250);
    expect(human.kills).toBe(3);
    expect(human.x).toBe(7);
    expect(human.z).toBe(9);
    const snap = match.buildSnapshot('human').players.find((p) => p.id === 'human')!;
    expect(snap.connected).toBe(true);
    expect(match.reconnectPlayer('missing')).toBe(false);
    t.t += TICK;
    match.step(t.t);
  });

  it('match summary carries each player emblem', () => {
    const { match, inner, t } = startMatch(
      testMap(),
      [seed('a', 'alpha', { emblem: '⚡' }), seed('b', 'bravo', { emblem: '☄' })],
    );
    placePlayer(inner, 'a', 0, 10);
    placePlayer(inner, 'b', 0, -10);
    match.endsAt = t.t + 1;
    t.t += TICK;
    match.step(t.t);
    expect(match.phase).toBe('ended');
    const summary = match.summary!;
    expect(summary.players.find((p) => p.id === 'a')?.emblem).toBe('⚡');
    expect(summary.players.find((p) => p.id === 'b')?.emblem).toBe('☄');
  });

  it('records M.O.A.B. launch, detonation, and vehicle destruction replay events with positions', () => {
    const { match, inner, t } = startMatch(
      testMap({
        halfSize: 120,
        vehicles: [
          { id: 'v-bike', x: 0, z: -20, yaw: 0, kind: 'skybike' },
          { id: 'v-target', x: 10, z: -20, yaw: 0, kind: 'raider' },
        ],
      }),
      [seed('pilot', 'alpha'), seed('enemy', 'bravo')],
    );
    const { p: pilot, v: bike } = enterVehicle(match, inner, t, 'pilot', 'v-bike');
    const targetVehicle = inner.vehicles.get('v-target')!;
    placePlayer(inner, 'enemy', 70, 70);
    bike.y = 25;
    bike.vy = 0;

    sendInput(match, pilot, { moab: true, yaw: bike.yaw });
    t.t += TICK;
    match.step(t.t);
    for (let i = 0; i < 30; i++) {
      t.t += TICK;
      match.step(t.t);
    }

    const replay = inner.replayEvents;
    // Launch is feed text only (not a blast marker at high altitude).
    const launch = replay.find((e) => e.type === 'announce' && /released a M\.O\.A\.B\./i.test(e.text));
    expect(launch, 'MOAB launch replay event').toBeTruthy();
    expect(launch!.team).toBe('alpha');
    expect(launch!.x).toBeCloseTo(0, 0);
    expect(launch!.z).toBeCloseTo(-20, 0);
    expect(replay.some((e) => e.type === 'moab' && /released/i.test(e.text))).toBe(false);

    // Detonation is the big ring event at the impact point.
    const blast = replay.find((e) => e.type === 'moab' && /M\.O\.A\.B\./i.test(e.text));
    expect(blast, 'MOAB detonation replay event').toBeTruthy();
    expect(blast!.x).toBeCloseTo(0, 0);
    expect(blast!.z).toBeCloseTo(-20, 0);

    expect(targetVehicle.destroyedAt, 'MOAB destroys the parked enemy Raider').not.toBeNull();
    const vehicleEvent = replay.find((e) => e.type === 'vehicle' && /RAIDER/i.test(e.text));
    expect(vehicleEvent, 'vehicle destroyed replay event').toBeTruthy();
    expect(vehicleEvent!.x).toBeCloseTo(10, 0);
    expect(vehicleEvent!.z).toBeCloseTo(-20, 0);
  });
});
