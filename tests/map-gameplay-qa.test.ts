// QA guard for expanded map traversal, tunnels, ramps and ground bot navigation.
import { describe, expect, it } from 'vitest';
import { BUILTIN_MAPS, defaultSettingsForMode } from '../shared/maps';
import {
  circleFree,
  circleFreeAtHeight,
  resolveCircleVsCollidersAtHeight,
  segmentBlockedAtHeight,
} from '../shared/collision';
import {
  createMoveState,
  rampHeightAt,
  resetMoveState,
  stepMovement,
  supportHeightAt,
  type MoveCommand,
  type MoveContext,
  type MoveEvents,
  type MoveState,
} from '../shared/movement';
import { COUNTDOWN_MS, PLAYER_HEIGHT, PLAYER_RADIUS, VEHICLE_COLLISION_HEIGHT, VEHICLE_RADIUS } from '../shared/weapons';
import { TUNING_CONFIG } from '../shared/tuning';
import type { GameMode, MapCollider, MapDef, MapRampDef, Team } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';
import { BotController } from '../server/bots';
import { Match } from '../server/match';

const TICK = 1000 / 30;
const VEHICLE_HEIGHT = VEHICLE_COLLISION_HEIGHT;
const DT30 = 1 / 30;

function makeEvents(): MoveEvents {
  return {
    jumped: false,
    landed: false,
    landingSpeed: 0,
    slideStarted: false,
    slideEnded: false,
    mantleStarted: false,
    mantleFinished: false,
  };
}

function command(patch: Partial<MoveCommand> = {}): MoveCommand {
  return { forward: 0, strafe: 0, yaw: 0, jump: false, crouch: false, ...patch };
}

function ctxFor(map: MapDef): MoveContext {
  return { colliders: map.colliders, halfSize: map.halfSize, speedMultiplier: 1, ramps: map.ramps ?? [] };
}

function topOf(c: MapCollider): number {
  return c.pos[1] + c.size[1] / 2;
}

function bottomOf(c: MapCollider): number {
  return c.pos[1] - c.size[1] / 2;
}

function dirVec(dir: MapRampDef['dir']): { x: number; z: number } {
  if (dir === '+x') return { x: 1, z: 0 };
  if (dir === '-x') return { x: -1, z: 0 };
  if (dir === '+z') return { x: 0, z: 1 };
  return { x: 0, z: -1 };
}

function acrossVec(dir: MapRampDef['dir']): { x: number; z: number } {
  const d = dirVec(dir);
  return { x: -d.z, z: d.x };
}

function yawForDir(dir: MapRampDef['dir']): number {
  if (dir === '+x') return -Math.PI / 2;
  if (dir === '-x') return Math.PI / 2;
  if (dir === '+z') return Math.PI;
  return 0;
}

function withSeed<T>(seed: number, fn: () => T): T {
  const original = Math.random;
  let s = seed >>> 0;
  Math.random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

interface Corridor {
  roof: MapCollider;
  axis: 'x' | 'z';
  alongCenter: number;
  alongMin: number;
  alongMax: number;
  crossCenter: number;
  corridorMin: number;
  corridorMax: number;
  walls: MapCollider[];
}

function pointOn(axis: 'x' | 'z', along: number, cross: number): { x: number; z: number } {
  return axis === 'x' ? { x: along, z: cross } : { x: cross, z: along };
}

/** Derive the driveable corridor under an overhead tunnel-roof collider. */
function corridorFor(map: MapDef, roof: MapCollider): Corridor {
  const axis: 'x' | 'z' = roof.size[0] >= roof.size[2] ? 'x' : 'z';
  const alongCenter = axis === 'x' ? roof.pos[0] : roof.pos[2];
  const crossCenterRoof = axis === 'x' ? roof.pos[2] : roof.pos[0];
  const halfAlong = (axis === 'x' ? roof.size[0] : roof.size[2]) / 2;
  const halfCross = (axis === 'x' ? roof.size[2] : roof.size[0]) / 2;
  const walls = map.colliders.filter((c) => {
    if (c.id === roof.id) return false;
    if (bottomOf(c) > 0.2) return false;
    if (topOf(c) <= bottomOf(roof) + 0.1) return false;
    const overlapX = Math.abs(c.pos[0] - roof.pos[0]) <= c.size[0] / 2 + roof.size[0] / 2 + 0.05;
    const overlapZ = Math.abs(c.pos[2] - roof.pos[2]) <= c.size[2] / 2 + roof.size[2] / 2 + 0.05;
    const cross = axis === 'x' ? c.pos[2] : c.pos[0];
    return overlapX && overlapZ && Math.abs(cross - crossCenterRoof) <= halfCross + 0.05;
  });
  const intervals = walls.map((c) => {
    const cross = axis === 'x' ? c.pos[2] : c.pos[0];
    const size = axis === 'x' ? c.size[2] : c.size[0];
    return { c, min: cross - size / 2, max: cross + size / 2 };
  });
  const lowWalls = intervals.filter((w) => w.max <= crossCenterRoof + 0.01).sort((a, b) => b.max - a.max);
  const highWalls = intervals.filter((w) => w.min >= crossCenterRoof - 0.01).sort((a, b) => a.min - b.min);
  expect(lowWalls.length, `${map.id} roof ${roof.id} low wall`).toBeGreaterThan(0);
  expect(highWalls.length, `${map.id} roof ${roof.id} high wall`).toBeGreaterThan(0);
  return {
    roof,
    axis,
    alongCenter,
    alongMin: alongCenter - halfAlong,
    alongMax: alongCenter + halfAlong,
    crossCenter: (lowWalls[0].max + highWalls[0].min) / 2,
    corridorMin: lowWalls[0].max,
    corridorMax: highWalls[0].min,
    walls,
  };
}

function tunnelRoofs(map: MapDef): MapCollider[] {
  return map.colliders.filter((c) => c.style === 'tunnel' && bottomOf(c) >= 2.8 && topOf(c) >= 3.2);
}

interface BotInternals {
  nodes: [number, number][];
  adj: number[][];
  computePath: (sx: number, sz: number, gx: number, gz: number, colliders: MapCollider[]) => [number, number][];
}

function botInternals(bot: BotController): BotInternals {
  return bot as unknown as BotInternals;
}

// ---------------------------------------------------------------------------
// 1. Geometry, ramps and tunnel traversal
// ---------------------------------------------------------------------------

describe('map gameplay QA — geometry and traversal', () => {
  for (const map of BUILTIN_MAPS) {
    it(`${map.name}: every ramp is walkable at edge lanes and lands on a clear deck`, () => {
      const ctx = ctxFor(map);
      const ev = makeEvents();
      const cfg = TUNING_CONFIG.movement;
      for (const r of map.ramps ?? []) {
        const d = dirVec(r.dir);
        const a = acrossVec(r.dir);
        const yaw = yawForDir(r.dir);
        const baseY = r.baseY ?? 0;
        const low = { x: r.x - d.x * (r.length / 2), z: r.z - d.z * (r.length / 2) };
        const high = { x: r.x + d.x * (r.length / 2), z: r.z + d.z * (r.length / 2) };
        const top = baseY + r.rise;
        // Edge lanes stay inside the physical slab (width/2 minus body radius) and
        // catch lip/step problems that a centreline-only check can miss.
        const lanes = [-(r.width / 2 - PLAYER_RADIUS - 0.08), 0, r.width / 2 - PLAYER_RADIUS - 0.08];
        for (const lateral of lanes) {
          const label = `${map.id} ${r.id} lane ${lateral.toFixed(2)}`;
          // Clear approach behind the low edge.
          const startX = low.x - d.x * 0.9 + a.x * lateral;
          const startZ = low.z - d.z * 0.9 + a.z * lateral;
          expect(
            circleFreeAtHeight(startX, startZ, PLAYER_RADIUS, baseY, cfg.playerHeight, map.halfSize, map.colliders),
            `${label} approach blocked`,
          ).toBe(true);

          const s = createMoveState(startX, baseY, startZ, true, 0);
          let mantled = false;
          let airborne = false;
          let maxStep = 0;
          let reached = false;
          let prevY = s.y;
          for (let i = 0; i < 360; i++) {
            stepMovement(s, command({ forward: 1, yaw }), ctx, DT30, ev);
            if (ev.mantleStarted) mantled = true;
            if (!s.onGround && !s.mantling) airborne = true;
            maxStep = Math.max(maxStep, Math.abs(s.y - prevY));
            prevY = s.y;
            const past = (s.x - high.x) * d.x + (s.z - high.z) * d.z;
            if (past >= 1.4) {
              reached = true;
              break;
            }
          }
          expect(reached, `${label} did not reach the deck`).toBe(true);
          expect(s.onGround, `${label} not grounded on deck`).toBe(true);
          expect(airborne, `${label} went airborne while climbing`).toBe(false);
          expect(mantled, `${label} clambered instead of walking the slope`).toBe(false);
          expect(maxStep, `${label} vertical pop`).toBeLessThan(0.5);
          expect(s.y, `${label} deck height`).toBeCloseTo(top, 1);
          // Landing spot must be solid deck, not a ramp lip floating in air.
          expect(
            supportHeightAt(s.x, s.z, PLAYER_RADIUS, map.colliders, top + 0.05, map.ramps ?? []),
            `${label} deck support`,
          ).toBeCloseTo(top, 2);

          // Walk back down the same lane and check a grounded descent.
          const back = createMoveState(
            high.x + d.x * 1.2 + a.x * lateral,
            top,
            high.z + d.z * 1.2 + a.z * lateral,
            true,
            0,
          );
          let downAir = false;
          let downReached = false;
          for (let i = 0; i < 360; i++) {
            stepMovement(back, command({ forward: -1, yaw }), ctx, DT30, ev);
            if (!back.onGround && !back.mantling) downAir = true;
            const past = (back.x - low.x) * d.x + (back.z - low.z) * d.z;
            if (past <= -0.8) {
              downReached = true;
              break;
            }
          }
          expect(downReached, `${label} did not walk back down`).toBe(true);
          expect(downAir, `${label} fell off while descending`).toBe(false);
          expect(back.onGround).toBe(true);
          expect(back.y, `${label} back at ramp base`).toBeCloseTo(baseY, 1);
        }

        // Stepping off the side of the slope drops cleanly to the floor without trapping.
        const side = createMoveState(r.x, baseY + r.rise * 0.5, r.z, true, 0);
        const sideYaw = yawForDir(r.dir);
        let sideLanded = false;
        for (let i = 0; i < 150; i++) {
          stepMovement(side, command({ strafe: 1, yaw: sideYaw }), ctx, DT30, ev);
          const past = (side.x - r.x) * a.x + (side.z - r.z) * a.z;
          if (side.onGround && side.y < 0.05 && past >= r.width / 2) {
            sideLanded = true;
            break;
          }
        }
        expect(sideLanded, `${map.id} ${r.id} side fall landed on ground`).toBe(true);
      }
    });

    it(`${map.name}: every tunnel corridor is clear across its width for players and vehicles`, () => {
      const roofs = tunnelRoofs(map);
      expect(roofs.length).toBeGreaterThanOrEqual(1);
      const cfg = TUNING_CONFIG.movement;
      for (const roof of roofs) {
        const cor = corridorFor(map, roof);
        const halfWidth = (cor.corridorMax - cor.corridorMin) / 2;
        const label = `${map.id} ${roof.id}`;
        expect(bottomOf(roof), `${label} ceiling clearance`).toBeGreaterThanOrEqual(PLAYER_HEIGHT + 0.8);
        expect(halfWidth * 2, `${label} corridor width`).toBeGreaterThanOrEqual(5.5);

        // No wall / pillar / crate intrudes into the corridor footprint at body height.
        for (let along = cor.alongMin - 3; along <= cor.alongMax + 3; along += 0.4) {
          for (let off = -2.0; off <= 2.0; off += 1.0) {
            const cross = cor.crossCenter + off;
            const p = pointOn(cor.axis, along, cross);
            const hit = resolveCircleVsCollidersAtHeight(p.x, p.z, VEHICLE_RADIUS, 0, VEHICLE_HEIGHT, map.colliders);
            expect(
              hit.hit,
              `${label} vehicle lane blocked at along=${along.toFixed(1)} off=${off} by (${hit.x.toFixed(2)}, ${hit.z.toFixed(2)})`,
            ).toBe(false);
          }
        }

        // Player can walk the tunnel at both near-edge lanes, not only the centerline.
        for (const lateral of [-halfWidth + PLAYER_RADIUS + 0.25, 0, halfWidth - PLAYER_RADIUS - 0.25]) {
          const start = pointOn(cor.axis, cor.alongMin - 4, cor.crossCenter + lateral);
          const s = createMoveState(start.x, 0, start.z, true, 0);
          const ev = makeEvents();
          const yaw = cor.axis === 'x' ? -Math.PI / 2 : Math.PI;
          let passed = false;
          let airborne = false;
          for (let i = 0; i < 900; i++) {
            stepMovement(s, command({ forward: 1, yaw }), ctxFor(map), DT30, ev);
            if (!s.onGround && !s.mantling) airborne = true;
            const along = cor.axis === 'x' ? s.x : s.z;
            if (along >= cor.alongMax + 4) {
              passed = true;
              break;
            }
          }
          expect(passed, `${label} player lane ${lateral.toFixed(2)} blocked`).toBe(true);
          expect(airborne, `${label} player lane ${lateral.toFixed(2)} went airborne`).toBe(false);
          expect(s.y).toBeLessThan(0.05);
        }
        expect(cfg.playerHeight).toBeLessThan(bottomOf(roof));
      }
    });

    it(`${map.name}: ground gameplay points are height-clear and not on ramps or decks`, () => {
      const cfg = TUNING_CONFIG.movement;
      const check = (label: string, x: number, z: number, radius = PLAYER_RADIUS, height = cfg.playerHeight) => {
        expect(
          circleFreeAtHeight(x, z, radius, 0, height, map.halfSize, map.colliders),
          `${map.id} ${label} blocked at ground height`,
        ).toBe(true);
        expect(rampHeightAt(x, z, map.ramps), `${map.id} ${label} sits on a ramp`).toBeLessThan(0.25);
        // Ground support must be the floor, not a low collider top.
        expect(supportHeightAt(x, z, radius, map.colliders, 0.8, map.ramps ?? []), `${map.id} ${label} raised`).toBeLessThan(0.05);
      };
      map.spawns.alpha.forEach((p, i) => check(`alpha spawn ${i}`, p[0], p[2]));
      map.spawns.bravo.forEach((p, i) => check(`bravo spawn ${i}`, p[0], p[2]));
      map.weaponPads.forEach((p) => check(`pad ${p.id} (${p.item})`, p.x, p.z, 0.6));
      map.hillPoints.forEach((p, i) => check(`hill ${i}`, p[0], p[2], 0.6));
      map.vehicles.forEach((v) => {
        check(`vehicle ${v.id}`, v.x, v.z, VEHICLE_RADIUS, VEHICLE_HEIGHT);
        // Every Raider needs a clear forward lane from its spawn.
        const fx = -Math.sin(v.yaw);
        const fz = -Math.cos(v.yaw);
        for (let d = 1; d <= 12; d += 0.5) {
          const hit = resolveCircleVsCollidersAtHeight(v.x + fx * d, v.z + fz * d, VEHICLE_RADIUS, 0, VEHICLE_HEIGHT, map.colliders);
          expect(hit.hit, `${map.id} vehicle ${v.id} spawn lane blocked ${d.toFixed(1)}m ahead`).toBe(false);
        }
      });
      check('alpha base', map.bases.alpha.x, map.bases.alpha.z, 0.8);
      check('bravo base', map.bases.bravo.x, map.bases.bravo.z, 0.8);
      check('ball spawn', map.ballSpawn[0], map.ballSpawn[2], 0.8);
      map.nav.forEach((n, i) => check(`nav ${i}`, n[0], n[1], 0.7));
    });
  }
});

// ---------------------------------------------------------------------------
// 2. Height-aware bot navigation
// ---------------------------------------------------------------------------

describe('map gameplay QA — bot navigation', () => {
  for (const map of BUILTIN_MAPS) {
    it(`${map.name}: nav graph is fully connected and includes tunnel-interior waypoints`, () => {
      const bot = botInternals(new BotController('qa', 'normal', map));
      const roofs = tunnelRoofs(map);
      const tunnelNodes = bot.nodes.filter(([x, z]) =>
        roofs.some(
          (r) =>
            Math.abs(x - r.pos[0]) <= r.size[0] / 2 - 0.1 &&
            Math.abs(z - r.pos[2]) <= r.size[2] / 2 - 0.1,
        ),
      );
      expect(tunnelNodes.length, `${map.id} tunnel waypoints kept`).toBeGreaterThanOrEqual(roofs.length);
      // Every tunnel waypoint is wired into the route graph, not an isolated leftover.
      for (const n of tunnelNodes) {
        const idx = bot.nodes.findIndex((p) => p[0] === n[0] && p[1] === n[1]);
        expect(idx, `${map.id} tunnel node ${n}`).toBeGreaterThanOrEqual(0);
        expect(bot.adj[idx].length, `${map.id} tunnel node ${n} edges`).toBeGreaterThanOrEqual(2);
      }
      // These are exactly the points the old 2D circleFree filter dropped.
      const oldKept = map.nav.filter(([x, z]) => circleFree(x, z, 0.8, map.halfSize - 0.6, map.colliders));
      expect(oldKept.length).toBeLessThan(map.nav.length);

      // Every node is free at player height and connected to node 0.
      for (const [x, z] of bot.nodes) {
        expect(circleFreeAtHeight(x, z, 0.5, 0, PLAYER_HEIGHT, map.halfSize, map.colliders)).toBe(true);
        expect(rampHeightAt(x, z, map.ramps)).toBeLessThanOrEqual(0.3);
      }
      const seen = new Set<number>([0]);
      const queue = [0];
      while (queue.length) {
        const u = queue.shift()!;
        for (const v of bot.adj[u]) {
          if (!seen.has(v)) {
            seen.add(v);
            queue.push(v);
          }
        }
      }
      expect(seen.size, `${map.id} disconnected nav nodes`).toBe(bot.nodes.length);
    });

    it(`${map.name}: pathfinder routes through tunnel corridors instead of around them`, () => {
      const bot = botInternals(new BotController('qa', 'normal', map));
      for (const roof of tunnelRoofs(map)) {
        const cor = corridorFor(map, roof);
        const a = pointOn(cor.axis, cor.alongMin - 5, cor.crossCenter);
        const b = pointOn(cor.axis, cor.alongMax + 5, cor.crossCenter);
        // Segments under the roof must be clear at ground height even though
        // the 2D roof footprint blocks them.
        expect(segmentBlockedAtHeight(a.x, a.z, b.x, b.z, 0, PLAYER_HEIGHT, map.colliders, 0.45)).toBe(false);
        const path = bot.computePath(a.x, a.z, b.x, b.z, map.colliders);
        expect(path.length, `${map.id} ${roof.id} should be a direct tunnel route`).toBe(1);
        expect(path[0][0]).toBeCloseTo(b.x, 4);
        expect(path[0][1]).toBeCloseTo(b.z, 4);
      }
    });
  }
});

// ---------------------------------------------------------------------------
// 3. Live bot matches on every map and mode
// ---------------------------------------------------------------------------

interface MatchPlayerQA {
  id: string;
  team: Team;
  isBot: boolean;
  alive: boolean;
  infected: boolean;
  x: number;
  y: number;
  z: number;
  onGround: boolean;
  vehicleId: string | null;
  move: MoveState;
  botControlled: boolean;
  edgeQueue: unknown[];
}

interface MatchInternals {
  players: Map<string, MatchPlayerQA>;
  lastTickAt: number;
}

function botSeeds(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `qa-bot-${i}`,
    name: `QA Bot ${i}`,
    team: (i < count / 2 ? 'alpha' : 'bravo') as Team,
    color: i % 2 ? '#4cc9f0' : '#ff7b54',
    emblem: i % 2 ? '▲' : '◆',
    isBot: true,
    connected: true,
    botControlled: false,
    botDifficulty: 'normal' as const,
  }));
}

function makeBotMatch(map: MapDef, mode: GameMode) {
  const settings = {
    ...defaultSettingsForMode(mode),
    mapId: map.id,
    timeLimit: 180,
    killGoal: 35,
    botCount: 8,
    maxPlayers: 8,
    botDifficulty: 'normal' as const,
  };
  const match = new Match({ roomId: `qa-${map.id}-${mode}`, settings, map, seeds: botSeeds(8) });
  const I = match as unknown as MatchInternals;
  return { match, I, settings };
}

interface HumanSeed {
  id: string;
  name: string;
  team: Team;
  color: string;
  emblem: string;
  isBot: boolean;
  connected: boolean;
  botControlled: boolean;
}

function makeHumanMatch(map: MapDef) {
  const settings = {
    ...defaultSettingsForMode('slayer'),
    mapId: map.id,
    timeLimit: 120,
    killGoal: 99,
    botCount: 0,
    maxPlayers: 2,
  };
  const seeds: HumanSeed[] = [
    { id: 'qa-human-1', name: 'QA Human', team: 'alpha', color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
    { id: 'qa-human-2', name: 'QA Idle', team: 'bravo', color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
  ];
  const match = new Match({ roomId: `qa-human-${map.id}`, settings, map, seeds });
  match.step(match.now + COUNTDOWN_MS + 10);
  return { match, I: match as unknown as MatchInternals };
}

function placeMatchPlayer(p: MatchPlayerQA, x: number, y: number, z: number): void {
  resetMoveState(p.move, x, y, z, true, 0);
  p.x = x;
  p.y = y;
  p.z = z;
  p.onGround = true;
  p.edgeQueue = [];
}

// Default 60 s per map/mode (about 11 simulated minutes across the matrix).
// QA_SIM_MS overrides the duration; QA_REPORT=1 prints per-match summaries.
const SIM_MS = 60_000;
const QA_MODES: GameMode[] = ['slayer', 'ctf', 'oddball', 'koth', 'infection'];

describe('map gameplay QA — bot matches', () => {
  for (const map of BUILTIN_MAPS) {
    for (const mode of QA_MODES) {
      it(`${map.name} ${mode}: 8 bots play a live match without NaNs, embedding or mass stalling`, () => {
        const duration = Number(process.env.QA_SIM_MS) > 0 ? Number(process.env.QA_SIM_MS) : SIM_MS;
        withSeed((0x5eed1234 ^ Math.imul(map.id.length, 7919) ^ Math.imul(mode.length, 104729)) >>> 0, () => {
        const { match, I } = makeBotMatch(map, mode);
        match.step(match.now + COUNTDOWN_MS + 10);
        const start = match.startedAt!;
        const startPos = new Map<string, { x: number; z: number }>();
        const totalDist = new Map<string, number>();
        const lowMotionStreak = new Map<string, number>();
        const maxLowMotion = new Map<string, number>();
        const lowThreshold = 0.35; // metres per 5 s window
        let nan = 0;
        let outOfBounds = 0;
        let embedded = 0;
        let tunnelEntries = 0;
        let kills = 0;
        let scoreChanges = 0;
        let lastScore = 0;
        let deathResets = 0;
        const embeddedSamples: string[] = [];
        const roofs = tunnelRoofs(map);
        const prev = new Map<string, { x: number; z: number }>();
        for (const p of I.players.values()) {
          prev.set(p.id, { x: p.x, z: p.z });
          startPos.set(p.id, { x: p.x, z: p.z });
          totalDist.set(p.id, 0);
          lowMotionStreak.set(p.id, 0);
          maxLowMotion.set(p.id, 0);
        }
        let lastWindowAt = start;
        let t = start;
        let simMs = 0;
        let endedAt = 0;
        for (let ms = TICK; ms <= duration + 0.01; ms += TICK) {
          t = start + ms;
          simMs = ms;
          match.step(t);
          for (const ev of match.events) {
            if (ev.type === 'kill') {
              kills++;
              deathResets++;
              lowMotionStreak.set(ev.victimId, 0);
            }
          }
          match.clearEvents();
          const scoreNow = match.score.alpha + match.score.bravo;
          if (scoreNow !== lastScore) {
            scoreChanges++;
            lastScore = scoreNow;
          }
          // Infection can complete when every survivor is converted; stop sampling
          // frozen post-match positions so they do not look like stalls.
          if (match.phase !== 'playing') {
            endedAt = ms;
            break;
          }
          for (const p of I.players.values()) {
            if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) nan++;
            if (Math.abs(p.x) > map.halfSize || Math.abs(p.z) > map.halfSize || p.y < -0.01) outOfBounds++;
            if (p.alive && !p.vehicleId && !p.move.mantling && p.move.onGround) {
              const hit = resolveCircleVsCollidersAtHeight(p.x, p.z, PLAYER_RADIUS - 0.04, p.y, PLAYER_HEIGHT, map.colliders);
              if (hit.hit) {
                embedded++;
                if (embeddedSamples.length < 3) {
                  const blocker = map.colliders.find((c) => {
                    const top = c.pos[1] + c.size[1] / 2;
                    const bottom = c.pos[1] - c.size[1] / 2;
                    if (top <= p.y + 0.08 || bottom >= p.y + PLAYER_HEIGHT - 0.02) return false;
                    const nx = Math.max(c.pos[0] - c.size[0] / 2, Math.min(p.x, c.pos[0] + c.size[0] / 2));
                    const nz = Math.max(c.pos[2] - c.size[2] / 2, Math.min(p.z, c.pos[2] + c.size[2] / 2));
                    return Math.hypot(p.x - nx, p.z - nz) < PLAYER_RADIUS - 0.04;
                  });
                  embeddedSamples.push(`t=${Math.round(ms)}ms ${p.id}@(${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}) blocker=${blocker?.id}`);
                }
              }
            }
            const last = prev.get(p.id)!;
            if (last) {
              const d = Math.hypot(p.x - last.x, p.z - last.z);
              if (p.alive && d < 25) totalDist.set(p.id, (totalDist.get(p.id) ?? 0) + d);
              prev.set(p.id, { x: p.x, z: p.z });
              if (p.alive && !p.vehicleId && d < 25) {
                // Count tunnel entries (crossing into a roof footprint at ground height).
                for (const r of roofs) {
                  const wasIn = Math.abs(last.x - r.pos[0]) <= r.size[0] / 2 && Math.abs(last.z - r.pos[2]) <= r.size[2] / 2;
                  const nowIn = Math.abs(p.x - r.pos[0]) <= r.size[0] / 2 && Math.abs(p.z - r.pos[2]) <= r.size[2] / 2;
                  if (!wasIn && nowIn && p.y < 0.5) tunnelEntries++;
                }
              }
            }
          }
          // 5 s motion windows: a bot alive for the full window and barely moving is stalled.
          if (t - lastWindowAt >= 5000) {
            lastWindowAt = t;
            for (const p of I.players.values()) {
              if (!p.alive || p.vehicleId) {
                lowMotionStreak.set(p.id, 0);
                continue;
              }
              const a = startPos.get(p.id)!;
              const moved = Math.hypot(p.x - a.x, p.z - a.z);
              const streak = moved < lowThreshold ? (lowMotionStreak.get(p.id) ?? 0) + 1 : 0;
              lowMotionStreak.set(p.id, streak);
              maxLowMotion.set(p.id, Math.max(maxLowMotion.get(p.id) ?? 0, streak));
              startPos.set(p.id, { x: p.x, z: p.z });
            }
          }
        }
        const distances = [...totalDist.values()];
        const movedBots = distances.filter((d) => d > 15).length;
        const worstStall = Math.max(...maxLowMotion.values());
        const summary = `${map.id} ${mode} ${Math.round(simMs)}ms endedAt=${Math.round(endedAt)} dist=[${distances.map((d) => Math.round(d)).join(',')}] moved=${movedBots}/8 kills=${kills} scoreΔ=${scoreChanges} tunnelEntries=${tunnelEntries} worstStall=${worstStall}w deaths=${deathResets} embeddedSamples=[${embeddedSamples.join('; ')}]`;
        if (process.env.QA_REPORT === '1') console.info(`[map-gameplay-qa] ${summary}`);
        expect(nan, `${summary} NaN positions`).toBe(0);
        expect(outOfBounds, `${summary} out of bounds`).toBe(0);
        expect(embedded, `${summary} embedded in solid geometry`).toBe(0);
        expect(movedBots, `${summary} bots moved`).toBeGreaterThanOrEqual(6);
        // A bot may hold an objective (KOTH/oddball carry) for a while, but no bot
        // should sit motionless for 20+ seconds while the match is live.
        expect(worstStall, `${summary} worst stationary 5s windows`).toBeLessThanOrEqual(3);
        expect(kills + scoreChanges, `${summary} no progress`).toBeGreaterThan(0);
        });
      });
    }
  }
});

// ---------------------------------------------------------------------------
// 4. Human traversal through a real Match (30 Hz server ticks + inputs)
// ---------------------------------------------------------------------------

describe('map gameplay QA — human Match traversal', () => {
  for (const map of BUILTIN_MAPS) {
    it(`${map.name}: a human walks every tunnel end-to-end and every ramp up and down`, () => {
      const { match, I } = makeHumanMatch(map);
      const p = I.players.get('qa-human-1')!;
      let t = match.startedAt!;
      let seq = 0;
      const tick = (forward: number, strafe: number, yaw: number): void => {
        t += TICK;
        match.handleInput('qa-human-1', { ...EMPTY_INPUT, seq: ++seq, forward, strafe, yaw, pitch: 0 });
        match.step(t);
      };
      const isEmbedded = (): boolean =>
        resolveCircleVsCollidersAtHeight(p.x, p.z, PLAYER_RADIUS - 0.04, p.y, PLAYER_HEIGHT, map.colliders).hit && p.onGround;

      // --- Tunnels: walk from one mouth to the other with strafe centered on the corridor. ---
      for (const roof of tunnelRoofs(map)) {
        const cor = corridorFor(map, roof);
        const yaw = cor.axis === 'x' ? -Math.PI / 2 : Math.PI;
        const strafeSign = cor.axis === 'x' ? 1 : -1;
        const start = pointOn(cor.axis, cor.alongMin - 3, cor.crossCenter);
        placeMatchPlayer(p, start.x, 0, start.z);
        const endAlong = cor.alongMax + 3;
        let passed = false;
        let maxY = 0;
        let airborne = 0;
        let mantled = false;
        for (let i = 0; i < 600; i++) {
          const along = cor.axis === 'x' ? p.x : p.z;
          const cross = cor.axis === 'x' ? p.z : p.x;
          const strafe = Math.max(-0.6, Math.min(0.6, (cor.crossCenter - cross) * 2 * strafeSign));
          tick(1, strafe, yaw);
          maxY = Math.max(maxY, p.y);
          if (!p.onGround && !p.move.mantling) airborne++;
          if (p.move.mantling) mantled = true;
          if (along >= endAlong) {
            passed = true;
            break;
          }
          expect(isEmbedded(), `${map.id} tunnel ${roof.id} embedded at tick ${i}`).toBe(false);
        }
        expect(passed, `${map.id} tunnel ${roof.id} never exited far mouth (at ${p.x.toFixed(1)},${p.z.toFixed(1)})`).toBe(true);
        expect(maxY, `${map.id} tunnel ${roof.id} lifted off the floor`).toBeLessThan(0.05);
        expect(airborne, `${map.id} tunnel ${roof.id} airborne ticks`).toBe(0);
        expect(mantled, `${map.id} tunnel ${roof.id} mantled`).toBe(false);
        expect(p.onGround).toBe(true);
      }

      // --- Ramps: walk up the center with strafe correction, then reverse back down. ---
      for (const r of map.ramps ?? []) {
        const d = dirVec(r.dir);
        const a = acrossVec(r.dir);
        const yaw = yawForDir(r.dir);
        const baseY = r.baseY ?? 0;
        const low = { x: r.x - d.x * (r.length / 2), z: r.z - d.z * (r.length / 2) };
        const high = { x: r.x + d.x * (r.length / 2), z: r.z + d.z * (r.length / 2) };
        const top = baseY + r.rise;
        placeMatchPlayer(p, low.x - d.x * 0.9, baseY, low.z - d.z * 0.9);
        let up = false;
        let upAir = 0;
        let upMantle = false;
        for (let i = 0; i < 300; i++) {
          const lateral = (p.x - r.x) * a.x + (p.z - r.z) * a.z;
          const strafe = Math.max(-0.5, Math.min(0.5, -lateral * 2));
          tick(1, strafe, yaw);
          if (!p.onGround && !p.move.mantling) upAir++;
          if (p.move.mantling) upMantle = true;
          const past = (p.x - high.x) * d.x + (p.z - high.z) * d.z;
          if (past >= 1.3) {
            up = true;
            break;
          }
          expect(isEmbedded(), `${map.id} ramp ${r.id} embedded climbing at tick ${i}`).toBe(false);
        }
        expect(up, `${map.id} ramp ${r.id} never reached deck in Match (y=${p.y.toFixed(2)}, at ${p.x.toFixed(1)},${p.z.toFixed(1)})`).toBe(true);
        expect(p.y, `${map.id} ramp ${r.id} deck height in Match`).toBeCloseTo(top, 1);
        expect(p.onGround, `${map.id} ramp ${r.id} not grounded on deck in Match`).toBe(true);
        expect(upAir, `${map.id} ramp ${r.id} airborne ticks climbing`).toBe(0);
        expect(upMantle, `${map.id} ramp ${r.id} mantled climbing`).toBe(false);

        // Turn around and walk back down the same line.
        let down = false;
        let downAir = 0;
        for (let i = 0; i < 300; i++) {
          const lateral = (p.x - r.x) * a.x + (p.z - r.z) * a.z;
          const strafe = Math.max(-0.5, Math.min(0.5, -lateral * 2));
          tick(-1, strafe, yaw);
          if (!p.onGround && !p.move.mantling) downAir++;
          const past = (p.x - low.x) * d.x + (p.z - low.z) * d.z;
          if (past <= -0.8) {
            down = true;
            break;
          }
        }
        expect(down, `${map.id} ramp ${r.id} never walked back down in Match (y=${p.y.toFixed(2)})`).toBe(true);
        expect(p.y, `${map.id} ramp ${r.id} back at ramp base in Match`).toBeCloseTo(baseY, 1);
        expect(p.onGround).toBe(true);
        expect(downAir, `${map.id} ramp ${r.id} airborne ticks descending`).toBe(0);
      }
    });
  }
});

