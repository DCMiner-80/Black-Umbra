import { describe, expect, it } from 'vitest';
import { Match } from '../server/match';
import { COUNTDOWN_MS, MAX_HEALTH, MAX_SHIELD } from '../shared/weapons';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import { resetMoveState } from '../shared/movement';
import { raycastColliders3D, resolveCircleAtHeight, segmentBlocked3D } from '../shared/combatCollision';
import { TUNING_CONFIG, resetTuning, setTuningValue } from '../shared/tuning';
import { EMPTY_INPUT, type MapCollider, type MapDef, type PlayerInput, type Vec3 } from '../shared/types';

interface MatchInternals {
  players: Map<string, Record<string, unknown>>;
  applyDamage: (
    target: Record<string, unknown>,
    amount: number,
    attacker: Record<string, unknown> | null,
    info: { kind: string; headshot: boolean; multiplier: number },
    now: number,
  ) => { dealt: number; killed: boolean; shieldBroken: boolean; protected: boolean; hit: boolean };
}

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

function testMap(colliders: MapCollider[] = []): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'swarm_test',
    name: 'Swarm Test',
    colliders,
    spawns: {
      alpha: [[0, 0, 20]],
      bravo: [[0, 0, -20]],
    },
  };
}

function fireInput(seq: number, patch: Partial<PlayerInput> = {}): PlayerInput {
  return { ...EMPTY_INPUT, seq, yaw: 0, pitch: 0, zoom: true, fire: true, ...patch };
}

function makePlayingMatch(colliders: MapCollider[] = []): { match: Match; internals: MatchInternals } {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 90, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'r-swarm', settings, map: testMap(colliders), seeds: SEEDS });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + COUNTDOWN_MS + 10);
  return { match, internals };
}

function advance(match: Match, from: number, ms: number, tickMs = 33): number {
  let t = from;
  const target = from + ms;
  while (t + tickMs <= target) {
    t += tickMs;
    match.step(t);
  }
  if (t < target) {
    t = target;
    match.step(t);
  }
  return t;
}

function place(internals: MatchInternals, id: string, x: number, z: number, yaw: number): Record<string, unknown> {
  const p = internals.players.get(id)!;
  p.x = x;
  p.y = 0;
  p.z = z;
  p.yaw = yaw;
  p.pitch = 0;
  resetMoveState(p.move as Parameters<typeof resetMoveState>[0], x, 0, z, true, 0);
  return p;
}

describe('Halo shield regeneration', () => {
  it('waits for the recharge delay, then refills shields fast without healing health', () => {
    const { match, internals } = makePlayingMatch();
    const start = match.startedAt!;
    let t = advance(match, start + 10, 2600);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    expect(b.shield).toBe(MAX_SHIELD);
    expect(b.health).toBe(MAX_HEALTH);

    const info = { kind: 'pulse', headshot: false, multiplier: 1 };
    const res = internals.applyDamage(b, 30, a, info, t);
    expect(res).toMatchObject({ hit: true, killed: false, shieldBroken: false, protected: false });
    expect(b.shield).toBe(40);
    expect(b.health).toBe(70);
    const dmgAt = t;

    // Just before the 4 s delay: no regeneration at all.
    t = advance(match, t, 3900);
    expect(t - dmgAt).toBeGreaterThanOrEqual(3900);
    expect(b.shield).toBe(40);
    expect(b.health).toBe(70);

    // Just after the delay (before one full refill second): partial regen at the tuned rate.
    t = advance(match, t, 260); // 4.16s since damage
    const elapsedAfterDelay = (t - dmgAt - TUNING_CONFIG.shields.rechargeDelayMs) / 1000;
    const expected = Math.min(MAX_SHIELD, 40 + TUNING_CONFIG.shields.rechargeRate * elapsedAfterDelay);
    expect(b.shield).toBeGreaterThan(40);
    expect(b.shield).toBeGreaterThanOrEqual(expected - 2.2);
    expect(b.shield).toBeLessThanOrEqual(expected + 0.6);
    expect(b.health).toBe(70);

    // One more second refills fully; health never regenerates.
    t = advance(match, t, 1200);
    expect(b.shield).toBe(MAX_SHIELD);
    expect(b.health).toBe(70);
    expect(match.phase).toBe('playing');
  });

  it('restarts the recharge delay when shields break', () => {
    const { match, internals } = makePlayingMatch();
    const start = match.startedAt!;
    let t = advance(match, start + 10, 2600);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    const info = { kind: 'pulse', headshot: false, multiplier: 1 };

    // Strip 50 shield, wait 3.5 s (still in the delay), then break the remaining 20.
    internals.applyDamage(b, 50, a, info, t);
    expect(b.shield).toBe(20);
    t = advance(match, t, 3500);
    expect(b.shield).toBe(20);

    const breakRes = internals.applyDamage(b, 35, a, info, t);
    expect(breakRes.shieldBroken).toBe(true);
    expect(b.shield).toBe(0);
    expect(b.health).toBe(55);
    expect(b.alive).toBe(true);
    const breakAt = t;

    // 3.6 s after the break: still empty (the old pre-break timer must not carry over).
    t = advance(match, t, 3600);
    expect(t - breakAt).toBeGreaterThanOrEqual(3600);
    expect(b.shield).toBe(0);
    expect(b.health).toBe(55);

    // Another 0.7 s crosses the 4 s delay: recharge starts, health stays hurt.
    t = advance(match, t, 700);
    expect(b.shield).toBeGreaterThan(0);
    expect(b.health).toBe(55);
  });

  it('reads the recharge delay and rate live from TUNING_CONFIG', () => {
    const prevDelay = TUNING_CONFIG.shields.rechargeDelayMs;
    const prevRate = TUNING_CONFIG.shields.rechargeRate;
    try {
      expect(setTuningValue('shields.rechargeDelayMs', 1000)).toBe(true);
      expect(setTuningValue('shields.rechargeRate', 50)).toBe(true);
      const { match, internals } = makePlayingMatch();
      let t = advance(match, match.startedAt! + 10, 2600);
      const a = internals.players.get('a')!;
      const b = internals.players.get('b')!;
      internals.applyDamage(b, 40, a, { kind: 'pulse', headshot: false, multiplier: 1 }, t);
      expect(b.shield).toBe(30);
      t = advance(match, t, 800);
      expect(b.shield).toBe(30);
      t = advance(match, t, 600); // 1.4s since damage, 0.4s of regen at 50/s ≈ 20
      expect(b.shield).toBeGreaterThan(44);
      expect(b.shield).toBeLessThanOrEqual(56);
      t = advance(match, t, 500);
      expect(b.shield).toBe(MAX_SHIELD);
      void t;
    } finally {
      setTuningValue('shields.rechargeDelayMs', prevDelay);
      setTuningValue('shields.rechargeRate', prevRate);
      resetTuning();
    }
  });
});

describe('hybrid ballistic sniper bolt', () => {
  it('spawns a physical bolt, hits a bodyshot target, and leaves the target alive with no shields', () => {
    const { match, internals } = makePlayingMatch();
    let t = advance(match, match.startedAt! + 10, 2600);
    const a = place(internals, 'a', 0, 10, 0);
    const b = place(internals, 'b', 0, -10, 0);
    a.weapon = 'sniper';
    a.secondary = 'sidearm';
    a.ammo = 4;
    // Aim at the torso: the eye line is 1.62m, so pitch down slightly to hit the body box.
    match.handleInput('a', fireInput(Number(a.lastInputSeq) + 1, { pitch: -0.04 }));

    let sawBolt = false;
    let boltWeapon: unknown = null;
    for (let i = 0; i < 10; i++) {
      t += 33;
      match.step(t);
      const snap = match.buildSnapshot('a');
      const bolt = snap.projectiles.find((pj) => pj.kind === 'bolt');
      if (bolt) {
        sawBolt = true;
        boltWeapon = bolt.weapon;
      }
    }
    const snap = match.buildSnapshot('a');
    const shotEvents = snap.events.filter((e) => e.type === 'shot' && e.playerId === 'a');
    expect(shotEvents).toHaveLength(1);
    expect(shotEvents[0]).toMatchObject({ weapon: 'sniper', hit: false });
    expect(sawBolt).toBe(true);
    expect(boltWeapon).toBe('sniper');

    const hits = snap.events.filter((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ headshot: false, shieldBroken: true, killed: false });
    expect(b.shield).toBe(0);
    expect(b.health).toBeCloseTo(25, 5);
    expect(b.alive).toBe(true);
    expect(a.ammo).toBe(3);
    expect(snap.projectiles.some((pj) => pj.kind === 'bolt')).toBe(false);
  });

  it('headshots kill through a full shield after a short bolt travel time', () => {
    const { match, internals } = makePlayingMatch();
    let t = advance(match, match.startedAt! + 10, 2600);
    const a = place(internals, 'a', 0, 12, 0);
    const b = place(internals, 'b', 0, -12, 0);
    a.weapon = 'sniper';
    a.ammo = 4;
    // Pitch 0 keeps the bolt on the eye line -> head sphere.
    match.handleInput('a', fireInput(Number(a.lastInputSeq) + 1, { pitch: 0 }));

    // The shot does not resolve in the same tick; the bolt needs real travel time.
    t += 33;
    match.step(t);
    expect(b.alive).toBe(true);
    expect(match.events.some((e) => e.type === 'hit')).toBe(false);

    for (let i = 0; i < 10 && b.alive; i++) {
      t += 33;
      match.step(t);
    }
    const snap = match.buildSnapshot('a');
    const hit = snap.events.find((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
    expect(hit).toMatchObject({ headshot: true, killed: true, shieldBroken: true });
    expect(b.alive).toBe(false);
    expect(b.shield).toBe(0);
    expect(b.health).toBe(0);
    expect(a.kills).toBe(1);
    const kill = snap.events.find((e) => e.type === 'kill' && e.victimId === 'b');
    expect(kill).toMatchObject({ killerId: 'a', weapon: 'sniper', headshot: true });
  });

  it('stops bolts at tall walls and lets them fly over low cover', () => {
    // Tall wall between the duelists.
    const tallWall = [{ id: 'wall', pos: [0, 2, -2] as Vec3, size: [5, 4, 1] as Vec3 }];
    {
      const { match, internals } = makePlayingMatch(tallWall);
      let t = advance(match, match.startedAt! + 10, 2600);
      const a = place(internals, 'a', 0, 10, 0);
      const b = place(internals, 'b', 0, -12, 0);
      a.weapon = 'sniper';
      a.ammo = 4;
      match.handleInput('a', fireInput(Number(a.lastInputSeq) + 1, { pitch: 0 }));
      for (let i = 0; i < 12; i++) {
        t += 33;
        match.step(t);
      }
      const snap = match.buildSnapshot('a');
      expect(snap.events.some((e) => e.type === 'hit')).toBe(false);
      expect(b.alive).toBe(true);
      expect(b.shield).toBe(70);
      expect(b.health).toBe(70);
      expect(snap.projectiles.some((pj) => pj.kind === 'bolt')).toBe(false);
    }

    // Low cover (top 0.9m) sits under the bolt path at chest/eye height.
    const lowCover = [{ id: 'low', pos: [0, 0.45, -2] as Vec3, size: [5, 0.9, 1] as Vec3 }];
    {
      const { match, internals } = makePlayingMatch(lowCover);
      let t = advance(match, match.startedAt! + 10, 2600);
      const a = place(internals, 'a', 0, 10, 0);
      const b = place(internals, 'b', 0, -12, 0);
      a.weapon = 'sniper';
      a.ammo = 4;
      match.handleInput('a', fireInput(Number(a.lastInputSeq) + 1, { pitch: -0.04 }));
      for (let i = 0; i < 12; i++) {
        t += 33;
        match.step(t);
      }
      const snap = match.buildSnapshot('a');
      const hit = snap.events.find((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
      expect(hit).toMatchObject({ killed: false, shieldBroken: true });
      expect(b.alive).toBe(true);
      expect(b.shield).toBe(0);
    }
  });

  it('keeps close-range sidearm fire instant server-authoritative hitscan', () => {
    const { match, internals } = makePlayingMatch();
    let t = advance(match, match.startedAt! + 10, 2600);
    const a = place(internals, 'a', 0, 6, 0);
    const b = place(internals, 'b', 0, 0, 0);
    a.weapon = 'sidearm';
    a.ammo = 12;
    match.handleInput('a', fireInput(Number(a.lastInputSeq) + 1, { pitch: -0.08 }));
    t += 33;
    match.step(t);
    const snap = match.buildSnapshot('a');
    const hit = snap.events.find((e) => e.type === 'hit' && e.by === 'a' && e.target === 'b');
    expect(hit).toBeDefined();
    expect(hit).toMatchObject({ killed: false, shieldBroken: false });
    expect(snap.events.find((e) => e.type === 'shot' && e.weapon === 'sidearm')).toMatchObject({ hit: true });
    expect(b.shield).toBeLessThan(70);
    expect(b.shield).toBeGreaterThan(30);
    // No physical projectile was created for a hitscan sidearm shot.
    expect(snap.projectiles.filter((pj) => pj.kind === 'bolt')).toHaveLength(0);
    expect(a.ammo).toBe(11);
  });
});


describe('height-aware combat collision helpers', () => {
  const low = { id: 'low', pos: [0, 0.45, 0] as Vec3, size: [4, 0.9, 2] as Vec3 };
  const crate = { id: 'crate', pos: [0, 1.2, -3] as Vec3, size: [4, 2.4, 4] as Vec3 };
  const wall = { id: 'wall', pos: [0, 2, -6] as Vec3, size: [8, 4, 1] as Vec3 };

  it('lets rays clear low cover and crate tops but stop at tall walls', () => {
    // Eye-level ray from the ground passes over a 0.9 m wall.
    const overLow = raycastColliders3D(0, 1.62, 4, 0, 0, -1, 30, [low]);
    expect(overLow).toBe(30);
    // Ray at 0.8 m height is stopped by the low wall (near face at z = +1).
    const intoLow = raycastColliders3D(0, 0.8, 4, 0, 0, -1, 30, [low]);
    expect(intoLow).toBeCloseTo(3, 5);
    // Shooter and target on the same crate top: the crate never blocks the ray.
    expect(raycastColliders3D(0, 4.02, -2, 0, 0, -1, 30, [crate])).toBe(30);
    // Tall wall still blocks at eye height.
    expect(raycastColliders3D(0, 3.5, -2, 0, 0, -1, 30, [crate, wall])).toBeCloseTo(3.5, 5);
  });

  it('does not treat the platform a player stands on as melee cover or a lunge wall', () => {
    expect(segmentBlocked3D(0, 4.02, -2, 0, 3.55, -3.6, [crate])).toBe(false);
    expect(segmentBlocked3D(0, 4.02, -2, 0, 3.55, -7.5, [crate, wall])).toBe(true);
    const pushed = resolveCircleAtHeight(0.6, -3, 0.42, 2.4, [crate]);
    expect(pushed.hit).toBe(false);
    expect(pushed.x).toBe(0.6);
    // At ground level the same crate is solid.
    const blocked = resolveCircleAtHeight(1.9, -3, 0.42, 0, [crate]);
    expect(blocked.hit).toBe(true);
    expect(crate.pos[0] + crate.size[0] / 2 - 1.9).toBeCloseTo(0.1, 5);
    expect(blocked.x).toBeCloseTo(2.42, 5);
  });
});
