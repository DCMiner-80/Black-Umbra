// Skybike M.O.A.B. secondary weapon and upgraded vector emblems contract.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import { COUNTDOWN_MS, EMBLEMS } from '../shared/weapons';
import {
  MOAB_BLAST_RADIUS_MIN,
  MOAB_BLAST_RADIUS_RATIO,
  MOAB_DAMAGE,
  MOAB_FALL_SPEED,
  MOAB_FIRE_INTERVAL,
  MOAB_FUSE_MS,
} from '../shared/moab';
import { EMBLEM_ART, EMBLEM_NAMES, emblemSvg } from '../src/app/emblemArt';
import type { GameEvent, MapDef, PlayerInput, ProjectileSnapshot } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
  { id: 'c', name: 'Charlie', team: 'alpha' as const, color: '#52d68a', emblem: '✦', isBot: false, connected: true, botControlled: false },
];

type AnyPlayer = Record<string, any>;
type AnyVehicle = Record<string, any>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, AnyVehicle>;
  projectiles: Array<Record<string, any>>;
  bubbles: Array<Record<string, any>>;
}

type MoabEvent = Extract<GameEvent, { type: 'moab' }>;
type ExplosionEvent = Extract<GameEvent, { type: 'explosion' }>;
type KillEvent = Extract<GameEvent, { type: 'kill' }>;

function testMap(opts: { vehicles?: MapDef['vehicles']; halfSize?: number } = {}): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'moab_emblem_swarm_test',
    name: 'MOAB Emblem Swarm Test',
    halfSize: opts.halfSize ?? 120,
    colliders: [],
    ramps: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 20]], bravo: [[0, 0, -20]] },
    vehicles: opts.vehicles ?? [{ id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' }],
    hillPoints: [[0, 0, 0]],
    bases: { alpha: { x: 0, z: 20 }, bravo: { x: 0, z: -20 } },
    ballSpawn: [0, 0, 0],
    nav: [[0, 0], [0, 10]],
  };
}

function makePlayingMatch(map: MapDef) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'moab-emblem-swarm', settings, map, seeds: SEEDS });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + COUNTDOWN_MS + 10);
  const start = match.startedAt!;
  match.step(start + 1);
  return { match, internals, t0: start + 1 };
}

function placePlayer(internals: MatchInternals, id: string, x: number, z: number, yaw: number, y = 0) {
  const p = internals.players.get(id)!;
  p.x = x;
  p.y = y;
  p.z = z;
  p.yaw = yaw;
  p.pitch = 0;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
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

function hold(match: Match, t: { t: number }, p: AnyPlayer, ms: number, patch: Partial<PlayerInput> = {}, step = 33) {
  const end = t.t + ms;
  while (t.t < end) {
    sendInput(match, p, patch);
    t.t += step;
    match.step(t.t);
    if (match.phase !== 'playing') break;
  }
  return t.t;
}

function pressMoab(match: Match, t: { t: number }, p: AnyPlayer, patch: Partial<PlayerInput> = {}) {
  sendInput(match, p, { ...patch, moab: true });
  t.t += 33;
  match.step(t.t);
}

function enterVehicle(match: Match, internals: MatchInternals, t: { t: number }, playerId: string, vehicleId: string) {
  const v = internals.vehicles.get(vehicleId)!;
  const p = placePlayer(internals, playerId, v.x + 2, v.z, v.yaw);
  sendInput(match, p, { interact: true, yaw: v.yaw });
  hold(match, t, p, 120, { yaw: v.yaw });
  expect(p.vehicleId, `failed to enter ${vehicleId}`).toBe(vehicleId);
  return { p, v };
}

function moabLaunches(match: Match): MoabEvent[] {
  return match.events.filter((e): e is MoabEvent => e.type === 'moab');
}

function moabExplosions(match: Match): ExplosionEvent[] {
  return match.events.filter((e): e is ExplosionEvent => e.type === 'explosion' && e.kind === 'moab');
}

function findMoabProjectile(snapshot: ReturnType<Match['buildSnapshot']>): ProjectileSnapshot | undefined {
  return snapshot.projectiles.find((p) => p.kind === 'moab' && p.ownerId === 'a');
}

describe('M.O.A.B. Skybike secondary', () => {
  it('uses the agreed M.O.A.B. tuning values and a half-map blast radius', () => {
    expect(MOAB_FIRE_INTERVAL).toBe(2500);
    expect(MOAB_FALL_SPEED).toBe(36);
    expect(MOAB_BLAST_RADIUS_RATIO).toBe(0.8);
    expect(MOAB_DAMAGE).toBeGreaterThan(520);
    expect(MOAB_FUSE_MS).toBeGreaterThan(MOAB_FIRE_INTERVAL);
    const radius = Math.max(MOAB_BLAST_RADIUS_MIN, 120 * MOAB_BLAST_RADIUS_RATIO);
    expect(radius).toBeCloseTo(96, 5);
    expect(radius).toBeGreaterThan(60);
    // 0.8 * halfSize gives a blast circle with about half the arena area.
    expect(Math.PI * radius * radius).toBeGreaterThan(0.5 * (2 * 120) * (2 * 120));
  });

  it('launches a falling M.O.A.B. projectile from a Skybike and announces it', () => {
    const { match, internals, t0 } = makePlayingMatch(testMap({
      vehicles: [
        { id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' },
        { id: 'v-raider', x: 40, z: 0, yaw: 0, kind: 'raider' },
      ],
    }));
    const t = { t: t0 };
    const { p: a, v } = enterVehicle(match, internals, t, 'a', 'v-bike');
    // Lift the bike so the bomb is still in the air for the snapshot check.
    v.y = 22;
    v.vy = 0;
    match.clearEvents();

    pressMoab(match, t, a, { yaw: v.yaw });

    const launches = moabLaunches(match);
    expect(launches.length, 'one RMB edge should release one M.O.A.B.').toBe(1);
    expect(launches[0].playerId).toBe('a');
    expect(launches[0].origin[1], 'bomb should drop below the elevated Skybike').toBeLessThan(22);

    const announcement = match.events.find((e) => e.type === 'announce' && e.text.includes('M.O.A.B.'));
    expect(announcement, 'server should announce M.O.A.B. inbound').toBeTruthy();

    const falling = findMoabProjectile(match.buildSnapshot('a'));
    expect(falling, 'falling M.O.A.B. should appear in the snapshot').toBeTruthy();
    expect(falling!.kind).toBe('moab');
    expect(falling!.vy, 'M.O.A.B. should fall downward').toBeLessThan(-10);
    expect(falling!.y).toBeLessThan(launches[0].origin[1]);
  });

  it('does not launch on foot or from a Raider', () => {
    const vehicles: MapDef['vehicles'] = [
      { id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' },
      { id: 'v-raider', x: 40, z: 0, yaw: 0, kind: 'raider' },
    ];

    const foot = makePlayingMatch(testMap({ vehicles }));
    const footT = { t: foot.t0 };
    const aFoot = placePlayer(foot.internals, 'a', 6, 6, 0);
    foot.match.clearEvents();
    pressMoab(foot.match, footT, aFoot);
    expect(moabLaunches(foot.match).length, 'RMB on foot must not launch a M.O.A.B.').toBe(0);

    const raider = makePlayingMatch(testMap({ vehicles }));
    const raiderT = { t: raider.t0 };
    const { p: aRaider } = enterVehicle(raider.match, raider.internals, raiderT, 'a', 'v-raider');
    raider.match.clearEvents();
    pressMoab(raider.match, raiderT, aRaider);
    expect(moabLaunches(raider.match).length, 'RMB in a Raider must not launch a M.O.A.B.').toBe(0);
  });

  it('is unlimited, uses no ammo, and respects the release cooldown', () => {
    const { match, internals, t0 } = makePlayingMatch(testMap());
    const t = { t: t0 };
    const { p: a, v } = enterVehicle(match, internals, t, 'a', 'v-bike');
    placePlayer(internals, 'b', 0, -112, Math.PI);
    const ammoBefore = a.ammo;
    const secondaryBefore = a.secondaryAmmo;
    match.clearEvents();

    pressMoab(match, t, a, { yaw: v.yaw });
    expect(moabLaunches(match).length, 'first release should launch').toBe(1);
    expect(a.ammo, 'M.O.A.B. must not use primary ammo').toBe(ammoBefore);
    expect(a.secondaryAmmo, 'M.O.A.B. must not use secondary ammo').toBe(secondaryBefore);

    pressMoab(match, t, a, { yaw: v.yaw });
    expect(moabLaunches(match).length, 'immediate second press must be blocked by cooldown').toBe(1);

    hold(match, t, a, 1000, { yaw: v.yaw });
    pressMoab(match, t, a, { yaw: v.yaw });
    expect(moabLaunches(match).length, 'a press inside the cooldown window must be ignored').toBe(1);

    hold(match, t, a, 1700, { yaw: v.yaw });
    pressMoab(match, t, a, { yaw: v.yaw });
    expect(moabLaunches(match).length, 'a second release should work after the cooldown').toBe(2);
    expect(a.ammo, 'repeated M.O.A.B. releases must not use primary ammo').toBe(ammoBefore);
    expect(a.secondaryAmmo, 'repeated M.O.A.B. releases must not use secondary ammo').toBe(secondaryBefore);
  });

  it('detonates with a half-map radius, kills enemies, destroys vehicles, and spares the owner and teammates', () => {
    const halfSize = 120;
    const { match, internals, t0 } = makePlayingMatch(testMap({
      halfSize,
      vehicles: [
        { id: 'v-bike', x: 0, z: 0, yaw: 0, kind: 'skybike' },
        { id: 'v-enemy', x: 25, z: 5, yaw: 0, kind: 'raider' },
      ],
    }));
    const t = { t: t0 };
    const { p: a, v: bike } = enterVehicle(match, internals, t, 'a', 'v-bike');
    const b = placePlayer(internals, 'b', 20, -25, Math.PI);
    const c = placePlayer(internals, 'c', 0, 10, 0);
    const enemyVehicle = internals.vehicles.get('v-enemy')!;
    const ownerHpBefore = a.shield + a.health;
    const bikeHealthBefore = bike.health;
    const teammateHpBefore = c.shield + c.health;
    const enemyVehicleHealthBefore = enemyVehicle.health;
    expect(b.alive).toBe(true);
    expect(enemyVehicleHealthBefore).toBeGreaterThan(0);

    match.clearEvents();
    pressMoab(match, t, a, { yaw: bike.yaw });
    hold(match, t, a, 700, { yaw: bike.yaw });

    const blasts = moabExplosions(match);
    expect(blasts.length, 'M.O.A.B. should explode on the ground').toBeGreaterThanOrEqual(1);
    const expectedRadius = Math.max(MOAB_BLAST_RADIUS_MIN, halfSize * MOAB_BLAST_RADIUS_RATIO);
    expect(blasts[0].radius).toBeCloseTo(expectedRadius, 4);
    expect(blasts[0].radius, 'blast radius must cover half the map').toBeGreaterThan(halfSize / 2);
    expect(blasts[0].ownerId).toBe('a');

    const kills = match.events.filter((e): e is KillEvent => e.type === 'kill' && e.victimId === 'b');
    expect(kills.length, 'enemy in blast range should die').toBeGreaterThanOrEqual(1);
    expect(kills[0].weapon, 'M.O.A.B. kill should use the moab weapon label').toBe('moab');
    expect(kills[0].killerId).toBe('a');

    expect(enemyVehicle.destroyedAt, 'enemy vehicle in blast range should be destroyed').not.toBeNull();
    expect(enemyVehicle.health).toBe(0);
    expect(
      match.events.some((e) => e.type === 'vehicle' && e.action === 'destroyed' && e.vehicleId === 'v-enemy'),
      'vehicle destroyed event should name the enemy vehicle',
    ).toBe(true);

    expect(a.alive, 'owner should survive their own M.O.A.B.').toBe(true);
    expect(a.shield + a.health, 'owner should take no blast damage').toBe(ownerHpBefore);
    expect(bike.health, 'own Skybike should take no blast damage').toBe(bikeHealthBefore);
    expect(c.alive, 'friendly teammate in blast range should survive').toBe(true);
    expect(c.shield + c.health, 'friendly teammate should take no blast damage').toBe(teammateHpBefore);
  });

  it('ignores bubble shields and still kills an enemy inside one', () => {
    const { match, internals, t0 } = makePlayingMatch(testMap());
    const t = { t: t0 };
    const { p: a, v } = enterVehicle(match, internals, t, 'a', 'v-bike');
    const b = placePlayer(internals, 'b', 14, -8, Math.PI);
    const hpBefore = b.shield + b.health;

    // One bubble covers the enemy, another covers the impact point. The M.O.A.B.
    // must neither stop at the bubble nor spare a target standing inside one.
    internals.bubbles.push(
      { id: 'bub-enemy', ownerId: 'b', team: 'bravo', x: 14, y: 1, z: -8, radius: 4.8, expiresAt: t.t + 10_000 },
      { id: 'bub-impact', ownerId: 'b', team: 'bravo', x: 0, y: 2, z: 0, radius: 4.8, expiresAt: t.t + 10_000 },
    );
    match.clearEvents();

    pressMoab(match, t, a, { yaw: v.yaw });
    hold(match, t, a, 700, { yaw: v.yaw });

    expect(moabExplosions(match).length, 'bubble shields must not stop the M.O.A.B. from detonating').toBeGreaterThanOrEqual(1);
    expect(b.alive, 'enemy inside a bubble shield should still die to the M.O.A.B.').toBe(false);
    expect(b.shield + b.health).toBeLessThan(hpBefore);
  });
});

describe('M.O.A.B. wiring and presentation hooks', () => {
  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  it('routes RMB in a Skybike to the MOAB edge and renders the special explosion', () => {
    const engine = read('src/game/engine.ts');
    const match = read('server/match.ts');

    expect(engine).toMatch(/normalizeVehicleKind\(veh\.kind\)\s*===\s*'skybike'\)\s*this\.edges\.moab\s*=\s*true/);
    expect(engine).toMatch(/this\.edges\.grenade\s*=\s*'frag'/);
    expect(engine).toMatch(/moab:\s*this\.edges\.moab/);
    expect(engine).toMatch(/case 'moab'/);
    expect(engine).toMatch(/fx\?\.moab\(/);
    expect(engine).toMatch(/audio\.moabAt\(/);
    expect(engine).toMatch(/audio\.moabLaunch\(/);

    expect(match).toContain("const ignoreBubbles = kind === 'moab'");
    expect(match).toMatch(/if \(proj\.kind !== 'moab'\)/);
    expect(match).toMatch(/type: 'moab'/);
  });

  it('adds the mushroom cloud effect, falling bomb, and nuclear audio', () => {
    const effects = read('src/game/effects.ts');
    const audio = read('src/game/audio.ts');

    expect(effects).toContain('moab(x: number, y: number, z: number, radius: number): void');
    expect(effects).toContain('moabClouds');
    expect(effects).toContain("group.name = 'fx-moab'");
    expect(effects).toContain('capRadius');
    expect(effects).toContain('stemRadius');
    expect(effects).toContain('MOAB_LIFE');
    expect(effects).toMatch(/skirt/i);
    expect(effects).toMatch(/'moab'/);

    expect(audio).toContain('moabLaunch(x: number, y: number, z: number, nowMs: number): void');
    expect(audio).toContain('moabAt(x: number, y: number, z: number, nowMs: number): void');
  });

  it('shows the M.O.A.B. hint and kill label in the HUD and upgrades HUD emblems', () => {
    const hud = read('src/game/hud.ts');
    const gameCss = read('src/game/game.css');

    expect(hud).toContain("import { emblemSvg } from '../app/emblemArt'");
    expect(hud).toMatch(/RMB<\/kbd> M\.O\.A\.B\. ∞/);
    expect(hud).toContain("case 'moab': return 'M.O.A.B.';");
    expect(hud).toContain('emblemSvg(p.emblem');
    expect(hud).toContain('emblemSvg(local.emblem');
    expect(hud).toContain('innerHTML = emblemMarkup');
    expect(gameCss).toContain('.bu-emblem svg');
    expect(gameCss).toContain('.bu-rr-emblem svg');
  });

  it('renders vector emblems in EmblemBadge and the profile picker', () => {
    const ui = read('src/app/ui.tsx');
    const modals = read('src/app/Modals.tsx');
    const appCss = read('src/styles/app.css');

    expect(ui).toContain('emblemSvg(emblem');
    expect(ui).toContain('dangerouslySetInnerHTML');
    expect(ui).toContain('EMBLEM_NAMES');
    expect(modals).toContain('EMBLEM_NAMES');
    expect(modals).toContain('emblemSvg(e,');
    expect(modals).toContain('dangerouslySetInnerHTML');
    expect(appCss).toContain('.emblem-badge');
    expect(appCss).toContain('.emblem-option-art');
    expect(appCss).toContain('.emblem-option.is-active');
  });
});

describe('Upgraded vector emblems', () => {
  it('provides a distinct detailed SVG crest and name for every emblem key', () => {
    expect(EMBLEMS.length).toBe(12);
    expect(new Set(EMBLEMS).size).toBe(EMBLEMS.length);
    const names = EMBLEMS.map((key) => EMBLEM_NAMES[key]);
    expect(new Set(names).size, 'every emblem should have a unique name').toBe(EMBLEMS.length);

    const arts: string[] = [];
    for (const key of EMBLEMS) {
      const name = EMBLEM_NAMES[key];
      expect(typeof name, `name missing for ${key}`).toBe('string');
      expect(name.length).toBeGreaterThan(2);

      const raw = EMBLEM_ART[key];
      expect(raw, `art missing for ${key}`).toBeTruthy();
      const svg = raw.trim();
      expect(svg.startsWith('<svg'), `art for ${key} must start with <svg`).toBe(true);
      expect(svg.includes('viewBox="0 0 64 64"'), `art for ${key} must use the 64x64 viewBox`).toBe(true);
      expect(svg.endsWith('</svg>'), `art for ${key} must close the svg`).toBe(true);
      expect(svg, `art for ${key} must not use duplicate id attributes`).not.toMatch(/\sid=["']/);
      expect(svg).not.toContain('<image');
      expect(svg).not.toMatch(/href=["']http/);
      expect(svg, `art for ${key} should inherit emblem color`).toContain('currentColor');
      const shapes = svg.match(/<(path|circle|rect|polygon|ellipse|polyline|line)\b/g) ?? [];
      expect(shapes.length, `art for ${key} should be a layered crest`).toBeGreaterThanOrEqual(4);
      arts.push(svg);
    }
    expect(new Set(arts).size, 'all 12 crests should be different art').toBe(EMBLEMS.length);
  });

  it('returns the requested class and falls back safely for unknown keys', () => {
    for (const key of EMBLEMS) {
      const markup = emblemSvg(key, 'custom-crest');
      expect(markup.startsWith('<svg')).toBe(true);
      expect(markup).toContain('class="custom-crest"');
      expect(markup).not.toContain('class="emblem-art"');
      expect(markup.trim().endsWith('</svg>')).toBe(true);
      expect(markup).toContain('viewBox="0 0 64 64"');
    }
    expect(emblemSvg(EMBLEMS[0])).toContain('class="emblem-art"');
    expect(emblemSvg('not-a-real-emblem')).toBe(emblemSvg(EMBLEMS[0]));
    expect(emblemSvg('', 'fallback-crest')).toBe(emblemSvg(EMBLEMS[0], 'fallback-crest'));
  });
});
