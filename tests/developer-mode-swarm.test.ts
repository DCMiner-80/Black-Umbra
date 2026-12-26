// Developer Mode: server-verified key, match immunity, vehicle protection and toggling.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import { resetTuning } from '../shared/tuning';
import type { ClientMessage, MapDef, ServerMessage } from '../shared/types';

type AnyPlayer = Record<string, any>;
type DamageInfo = { kind: string; headshot: boolean; multiplier: number; sticky?: boolean };
type DamageResult = { dealt: number; killed: boolean; shieldBroken: boolean; protected: boolean; hit: boolean };

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  vehicles: Map<string, AnyPlayer>;
  movePlayer: (p: AnyPlayer, dt: number) => void;
  applyDamage: (target: AnyPlayer, amount: number, attacker: AnyPlayer | null, info: DamageInfo, now: number) => DamageResult;
  killPlayer: (victim: AnyPlayer, attacker: AnyPlayer | null, info: DamageInfo, now: number) => void;
  damageVehicle: (v: AnyPlayer, amount: number, attacker: AnyPlayer | null, now: number) => void;
}

const SEEDS = [
  { id: 'a', name: 'Dev', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7a45', emblem: '◆', isBot: false, connected: true, botControlled: false },
  { id: 'bot1', name: 'Bot', team: 'bravo' as const, color: '#ff7a45', emblem: '◆', isBot: true, connected: true, botControlled: false, developerMode: true },
];

function testMap(): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'developer_mode_test',
    name: 'Developer Mode Test',
    colliders: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 25]], bravo: [[0, 0, -25]] },
  };
}

function makePlayingMatch(devA = true) {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const seeds = SEEDS.map((s) => (s.id === 'a' ? { ...s, developerMode: devA } : s));
  const match = new Match({ roomId: 'developer-mode-rmb', settings, map: testMap(), seeds });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + 4000 + 10);
  const start = match.startedAt!;
  match.step(start + 1);
  return { match, internals, t: start + 1 };
}

describe('Developer Mode — Match', () => {
  beforeEach(() => resetTuning());

  it('seeds Developer Mode only for humans, rejects bot targets and exposes snapshot flags', () => {
    const { match, internals } = makePlayingMatch(true);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    const bot = internals.players.get('bot1')!;
    expect(a.developerMode).toBe(true);
    expect(b.developerMode).toBe(false);
    expect(bot.developerMode).toBe(false);

    const snap = match.buildSnapshot('a');
    expect(snap.players.find((p) => p.id === 'a')!.developerMode).toBe(true);
    expect(snap.players.find((p) => p.id === 'b')!.developerMode).toBe(false);
    expect(snap.players.find((p) => p.id === 'bot1')!.developerMode).toBe(false);

    expect(match.setDeveloperMode('bot1', true)).toBe(false);
    expect(bot.developerMode).toBe(false);
    expect(match.setDeveloperMode('missing', true)).toBe(false);

    // Sprint input and snapshot coordination pass-through.
    const nextSeq = a.lastInputSeq + 1;
    match.handleInput('a', {
      seq: nextSeq,
      forward: 1,
      strafe: 0,
      yaw: 0,
      pitch: 0,
      sprint: true,
      jump: false,
      crouch: false,
      fire: false,
      zoom: false,
      reload: false,
      melee: false,
      grenade: null,
      swap: false,
      interact: false,
      equipment: false,
      drop: false,
    });
    expect(a.input.sprint).toBe(true);
    expect(match.buildSnapshot('a').players.find((p) => p.id === 'a')).toHaveProperty('sprinting');
  });

  it('absorbs all damage, restores vitals on enable and clears Developer Mode cleanly', () => {
    const { match, internals, t } = makePlayingMatch(true);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;

    // Enabling restores missing vitals and clears last-damage state.
    a.health = 9;
    a.shield = 0;
    a.lastDamageAt = 1234;
    expect(match.setDeveloperMode('a', true)).toBe(true);
    expect(a.developerMode).toBe(true);
    expect(a.health).toBe(70);
    expect(a.shield).toBe(70);
    expect(a.lastDamageAt).toBe(0);

    const info: DamageInfo = { kind: 'pulse', headshot: true, multiplier: 2.25 };
    for (const kind of ['pulse', 'melee', 'voidblade', 'frag', 'plasma', 'rocket', 'bubble', 'vehicle']) {
      const res = internals.applyDamage(a, 500, b, { ...info, kind }, t + 5);
      expect(res, `Developer Mode should absorb ${kind}`).toEqual({ dealt: 0, killed: false, shieldBroken: false, protected: true, hit: true });
      expect(a.health).toBe(70);
      expect(a.shield).toBe(70);
      expect(a.alive).toBe(true);
      expect(a.lastDamageAt).toBe(0);
      expect(b.kills).toBe(0);
    }
    // Environment/world damage with no attacker is also blocked.
    expect(internals.applyDamage(a, 999, null, { ...info, kind: 'fall' }, t + 6).dealt).toBe(0);
    // Direct kill guard.
    internals.killPlayer(a, b, info, t + 7);
    expect(a.alive).toBe(true);
    expect(a.deaths).toBe(0);

    // Disabling restores normal damage (clear spawn protection so the hit lands).
    expect(match.setDeveloperMode('a', false)).toBe(true);
    a.respawnProtectUntil = 0;
    const hit = internals.applyDamage(a, 30, b, { ...info, headshot: false, multiplier: 1 }, t + 8);
    expect(hit.dealt).toBe(30);
    expect(hit.killed).toBe(false);
    expect(a.shield).toBe(40);
    expect(a.health).toBe(70);
  });

  it('clears Developer Mode when a developer disconnects so the bot body is vulnerable', () => {
    const { match, internals, t } = makePlayingMatch(true);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    a.respawnProtectUntil = 0;
    match.disconnectPlayer('a');
    expect(a.connected).toBe(false);
    expect(a.botControlled).toBe(true);
    expect(a.developerMode).toBe(false);
    expect(match.setDeveloperMode('a', true)).toBe(false);
    expect(a.developerMode).toBe(false);

    const hit = internals.applyDamage(a, 30, b, { kind: 'pulse', headshot: false, multiplier: 1 }, t + 1);
    expect(hit.dealt).toBe(30);
    expect(hit.killed).toBe(false);
    expect(a.shield).toBe(40);
    expect(a.health).toBe(70);
  });

  it('rejects client sprint requests while firing, aiming, reloading or crouched', () => {
    const { match, internals } = makePlayingMatch(false);
    const a = internals.players.get('a')!;
    let seq = a.lastInputSeq;
    const base = {
      forward: 1, strafe: 0, yaw: 0, pitch: 0, sprint: true, jump: false, crouch: false,
      fire: false, zoom: false, reload: false, melee: false, grenade: null, swap: false,
      interact: false, equipment: false, drop: false,
    };
    const send = (patch: Record<string, unknown>) => match.handleInput('a', { ...base, seq: ++seq, ...patch });

    send({ fire: true });
    expect(a.input.fire).toBe(true);
    expect(a.input.sprint).toBe(false);
    send({ zoom: true });
    expect(a.input.sprint).toBe(false);
    send({ reload: true });
    expect(a.input.sprint).toBe(false);
    send({ crouch: true });
    expect(a.input.sprint).toBe(false);

    // A clean forward sprint input is accepted, then sprint cancels on a live fire/reload gate.
    send({});
    expect(a.input.sprint).toBe(true);
    for (let i = 0; i < 45; i++) internals.movePlayer(a, 1 / 60);
    expect(a.move.sprinting).toBe(true);
    a.input.fire = true;
    internals.movePlayer(a, 1 / 60);
    expect(a.move.sprinting).toBe(false);
  });

  it('gates Developer Mode immunity and snapshot flags to connected human-controlled players even for direct seeds', () => {
    const { match, internals, t } = makePlayingMatch(false);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;

    // Simulate an impossible direct seed: an invulnerable disconnected bot slot.
    a.developerMode = true;
    a.connected = false;
    a.botControlled = true;
    a.respawnProtectUntil = 0;
    expect(match.buildSnapshot('a').players.find((p) => p.id === 'a')?.developerMode).toBe(false);
    const hit = internals.applyDamage(a, 500, b, { kind: 'pulse', headshot: false, multiplier: 1 }, t + 1);
    expect(hit.dealt).toBe(500);
    expect(hit.killed).toBe(true);
    expect(a.alive).toBe(false);
    expect(a.deaths).toBe(1);
  });

  it('keeps a developer-driven vehicle alive while Developer Mode is active', () => {
    const { match, internals, t } = makePlayingMatch(true);
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    const v = [...internals.vehicles.values()][0];
    expect(v).toBeDefined();
    a.vehicleId = v.id;
    v.driverId = 'a';
    const hp = v.health;
    internals.damageVehicle(v, 5000, b, t + 5);
    expect(v.health).toBe(hp);
    expect(v.destroyedAt).toBeNull();

    match.setDeveloperMode('a', false);
    internals.damageVehicle(v, 100, b, t + 6);
    expect(v.health).toBe(hp - 100);
  });

  it('ships a locked developer UI with no key in source', () => {
    const root = process.cwd();
    const modal = readFileSync(`${root}/src/app/Modals.tsx`, 'utf8');
    const app = readFileSync(`${root}/src/App.tsx`, 'utf8');
    const storage = readFileSync(`${root}/src/app/storage.ts`, 'utf8');
    expect(modal).toMatch(/type="password"/);
    expect(modal).toContain('DEVELOPER_MODE_KEY');
    expect(modal).toContain('Developer Mode (testing only)');
    expect(app).toContain("case 'devMode'");
    expect(app).toContain("type: 'setDevMode'");
    expect(storage).toContain('developerKey');
    expect(storage).toContain('developerMode');
  });
});

// ---------- Minimal WebSocket client for the auth flow ----------

class TestClient {
  readonly messages: ServerMessage[] = [];
  id = '';
  private waiters: { predicate: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = [];
  private closed = false;

  private constructor(readonly name: string, readonly ws: WebSocket) {
    ws.on('message', (data) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(data)) as ServerMessage;
      } catch {
        return;
      }
      this.messages.push(msg);
      if (msg.type === 'welcome') this.id = msg.id;
      for (const w of [...this.waiters]) {
        if (w.predicate(msg)) {
          clearTimeout(w.timer);
          this.waiters = this.waiters.filter((x) => x !== w);
          w.resolve(msg);
        }
      }
    });
    ws.on('close', () => {
      this.closed = true;
      for (const w of this.waiters) {
        clearTimeout(w.timer);
        w.reject(new Error(`${this.name}: closed while waiting`));
      }
      this.waiters = [];
    });
  }

  static async connect(url: string, name: string): Promise<TestClient> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket open timeout')), 4000);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
    const client = new TestClient(name, ws);
    client.send({ type: 'hello', name, color: '#4cc9f0', emblem: '▲' });
    await client.waitFor('welcome', undefined, 0, 4000);
    return client;
  }

  send(msg: ClientMessage): void {
    if (this.closed) throw new Error(`${this.name}: send on closed socket`);
    this.ws.send(JSON.stringify(msg));
  }

  async waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerMessage, { type: T }>) => boolean,
    from = 0,
    timeoutMs = 5000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const matches = (m: ServerMessage): m is Extract<ServerMessage, { type: T }> => {
      if (m.type !== type) return false;
      return predicate ? predicate(m as Extract<ServerMessage, { type: T }>) : true;
    };
    for (let i = from; i < this.messages.length; i++) {
      const m = this.messages[i];
      if (matches(m)) return m;
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate: (m: ServerMessage) => matches(m),
        resolve: (m: ServerMessage) => resolve(m as Extract<ServerMessage, { type: T }>),
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          const seen = this.messages.slice(from).map((m) => m.type).slice(-12).join(', ');
          reject(new Error(`${this.name}: timed out waiting for "${type}". Saw: ${seen}`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    await new Promise<void>((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
      setTimeout(resolve, 500);
    });
  }
}

describe('Developer Mode — server key and WebSocket flow', () => {
  let server: ServerHandle | null = null;
  let client: TestClient | null = null;
  let previousKey: string | undefined;

  beforeEach(() => {
    previousKey = process.env.DEVELOPER_MODE_KEY;
  });

  afterEach(async () => {
    if (client) await client.close();
    client = null;
    if (server) await server.close();
    server = null;
    if (previousKey === undefined) delete process.env.DEVELOPER_MODE_KEY;
    else process.env.DEVELOPER_MODE_KEY = previousKey;
  });

  it('denies unset and wrong keys, grants verified keys, and applies mid-match toggles to snapshots', async () => {
    const testKey = `dev-test-${randomBytes(12).toString('hex')}`;
    delete process.env.DEVELOPER_MODE_KEY;
    server = await startServer(0, '127.0.0.1');
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    client = await TestClient.connect(wsUrl, 'Dev Tester');

    // Server env missing: even an arbitrary key is rejected.
    let mark = client.messages.length;
    client.send({ type: 'setDevMode', enabled: true, key: 'any-key' });
    let reply = await client.waitFor('devMode', undefined, mark);
    expect(reply).toEqual({ type: 'devMode', unlocked: false, enabled: false });

    // With env configured, a wrong key is rejected.
    process.env.DEVELOPER_MODE_KEY = testKey;
    mark = client.messages.length;
    client.send({ type: 'setDevMode', enabled: true, key: 'wrong-key' });
    reply = await client.waitFor('devMode', undefined, mark);
    expect(reply).toEqual({ type: 'devMode', unlocked: false, enabled: false });

    // Correct key unlocks and enables.
    mark = client.messages.length;
    client.send({ type: 'setDevMode', enabled: true, key: testKey });
    reply = await client.waitFor('devMode', undefined, mark);
    expect(reply).toEqual({ type: 'devMode', unlocked: true, enabled: true });

    // Create a solo room with one bot and start the match.
    mark = client.messages.length;
    client.send({
      type: 'createRoom',
      name: 'Dev Room',
      settings: {
        mode: 'slayer',
        mapId: 'umbra_basin',
        killGoal: 10,
        timeLimit: 120,
        botCount: 1,
        maxPlayers: 4,
        botDifficulty: 'normal',
      },
    });
    const created = await client.waitFor('room', (m) => m.room?.name === 'Dev Room' && Boolean(m.room.members.some((x) => x.id === client!.id)), mark);
    const bot = created.room!.members.find((m) => m.isBot)!;
    expect(bot).toBeDefined();

    mark = client.messages.length;
    client.send({ type: 'roomStart' });
    const start = await client.waitFor('matchStart', undefined, mark);
    const selfStart = start.snapshot.players.find((p) => p.id === client!.id)!;
    const botStart = start.snapshot.players.find((p) => p.id === bot.id)!;
    expect(selfStart.developerMode).toBe(true);
    expect(botStart.developerMode).toBe(false);

    // Disable mid-match: response and snapshots both reflect it.
    mark = client.messages.length;
    client.send({ type: 'setDevMode', enabled: false, key: testKey });
    reply = await client.waitFor('devMode', undefined, mark);
    expect(reply).toEqual({ type: 'devMode', unlocked: true, enabled: false });
    const offSnap = await client.waitFor('snapshot', (m) => m.snapshot.players.some((p) => p.id === client!.id && p.developerMode === false), mark);
    expect(offSnap.snapshot.players.find((p) => p.id === client!.id)!.developerMode).toBe(false);

    // Re-enable mid-match: next snapshot shows Developer Mode again.
    mark = client.messages.length;
    client.send({ type: 'setDevMode', enabled: true, key: testKey });
    reply = await client.waitFor('devMode', undefined, mark);
    expect(reply).toEqual({ type: 'devMode', unlocked: true, enabled: true });
    const onSnap = await client.waitFor('snapshot', (m) => m.snapshot.players.some((p) => p.id === client!.id && p.developerMode === true), mark);
    expect(onSnap.snapshot.players.find((p) => p.id === client!.id)!.developerMode).toBe(true);

    // A wrong key revokes an already-active Developer Mode.
    mark = client.messages.length;
    client.send({ type: 'setDevMode', enabled: true, key: 'still-wrong' });
    reply = await client.waitFor('devMode', undefined, mark);
    expect(reply).toEqual({ type: 'devMode', unlocked: false, enabled: false });
    const revoked = await client.waitFor('snapshot', (m) => m.snapshot.players.some((p) => p.id === client!.id && p.developerMode === false), mark);
    expect(revoked.snapshot.players.find((p) => p.id === client!.id)!.developerMode).toBe(false);
  }, 15000);
});
