import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import { Match } from '../server/match';
import type { ClientMessage, GameSnapshot, PlayerInput, ServerMessage } from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';
import { COUNTDOWN_MS } from '../shared/weapons';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';

type WelcomeMessage = Extract<ServerMessage, { type: 'welcome' }>;

class TestClient {
  readonly name: string;
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  inputSeq = 0;
  id = '';
  private waiters: { predicate: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }[] = [];
  private closed = false;

  private constructor(name: string, ws: WebSocket) {
    this.name = name;
    this.ws = ws;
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
      for (const w of [...this.waiters]) {
        clearTimeout(w.timer);
        w.reject(new Error(`${this.name}: socket closed while waiting`));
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
    const welcome = await client.waitFor('welcome', undefined, 4000);
    client.id = welcome.id;
    return client;
  }

  mark(): number {
    return this.messages.length;
  }

  send(msg: ClientMessage): void {
    if (this.closed) throw new Error(`${this.name}: send on closed socket`);
    this.ws.send(JSON.stringify(msg));
  }

  sendRaw(text: string): void {
    this.ws.send(text);
  }

  async waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 5000,
    from = 0,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const match = (m: ServerMessage): m is Extract<ServerMessage, { type: T }> => {
      if (m.type !== type) return false;
      if (!predicate) return true;
      return predicate(m as Extract<ServerMessage, { type: T }>);
    };
    for (let i = from; i < this.messages.length; i++) {
      const m = this.messages[i];
      if (match(m)) return m;
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate: (m: ServerMessage) => match(m),
        resolve: (m: ServerMessage) => resolve(m as Extract<ServerMessage, { type: T }>),
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          const types = this.messages.slice(from).map((m) => m.type);
          reject(new Error(`${this.name}: timed out waiting for "${type}". Saw: ${types.slice(-12).join(', ')}`));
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

let server: ServerHandle;
let wsUrl = '';
let httpUrl = '';

beforeAll(async () => {
  server = await startServer(0, '127.0.0.1');
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  httpUrl = `http://127.0.0.1:${server.port}`;
});

afterAll(async () => {
  await server?.close();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function input(seq: number, patch: Partial<PlayerInput> = {}): PlayerInput {
  return { ...EMPTY_INPUT, seq, ...patch };
}

async function sendFor(client: TestClient, ms: number, make: (i: number) => Partial<PlayerInput>): Promise<void> {
  const start = Date.now();
  let i = 0;
  while (Date.now() - start < ms) {
    client.send({ type: 'gameInput', input: input(client.inputSeq++, make(i++)) });
    await sleep(32);
  }
}

function player(snapshot: GameSnapshot, id: string) {
  return snapshot.players.find((p) => p.id === id);
}

describe('HTTP server', () => {
  it('reports health and serves API 404s', async () => {
    const res = await fetch(`${httpUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; game: string; rooms: number; players: number; uptime: number };
    expect(body.ok).toBe(true);
    expect(body.game).toBe('BLACK UMBRA');
    expect(typeof body.rooms).toBe('number');
    expect(typeof body.players).toBe('number');
    expect(typeof body.uptime).toBe('number');
    const miss = await fetch(`${httpUrl}/api/nope`);
    expect(miss.status).toBe(404);
    const bad = await fetch(`${httpUrl}/api/health`, { method: 'POST' });
    expect([404, 405]).toContain(bad.status);
  });

  it('requires hello before other messages and handles malformed frames', async () => {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));
    const messages: ServerMessage[] = [];
    ws.on('message', (d) => messages.push(JSON.parse(String(d)) as ServerMessage));
    ws.send(JSON.stringify({ type: 'listRooms' }));
    await sleep(150);
    expect(messages.some((m) => m.type === 'error' && m.code === 'HELLO_REQUIRED')).toBe(true);
    if (ws.readyState === WebSocket.OPEN) ws.close();
  });
});

describe('custom lobby and match flow over WebSocket', () => {
  it('supports lobby controls, chat, voice relay, ready gating, match start and input', async () => {
    const alice = await TestClient.connect(wsUrl, 'QA Alice');
    const bob = await TestClient.connect(wsUrl, 'QA Bob');
    const carol = await TestClient.connect(wsUrl, 'QA Carol');
    try {
      // Create a room: bots are filled to settings.botCount.
      alice.send({
        type: 'createRoom',
        name: 'QA Arena',
        settings: {
          mode: 'slayer',
          mapId: 'umbra_basin',
          killGoal: 10,
          timeLimit: 120,
          botCount: 2,
          maxPlayers: 6,
          botDifficulty: 'normal',
          isPrivate: false,
        },
      });
      const created = await alice.waitFor('room', (m) => m.room?.name === 'QA Arena' && Boolean(m.room.members.some((x) => x.id === alice.id)));
      const room = created.room!;
      expect(room.hostId).toBe(alice.id);
      expect(room.status).toBe('lobby');
      expect(room.code).toMatch(/^[A-Z0-9]{6}$/);
      expect(room.members.filter((m) => m.isBot).length).toBe(2);
      expect(room.members.find((m) => m.id === alice.id)?.isHost).toBe(true);
      expect(room.settings.killGoal).toBe(10);
      expect(room.settings.timeLimit).toBe(120);

      // Public list exposes the room without private data.
      const listMark = carol.mark();
      carol.send({ type: 'listRooms' });
      const list = await carol.waitFor('roomList', undefined, 3000, listMark);
      const summary = list.rooms.find((r) => r.id === room.id);
      expect(summary).toBeDefined();
      expect(summary?.players).toBe(3);

      // Join by lowercase code.
      const bobMark = bob.mark();
      bob.send({ type: 'joinRoom', code: room.code.toLowerCase() });
      const joined = await bob.waitFor('room', (m) => m.room?.id === room.id, 3000, bobMark);
      expect(joined.room!.members.filter((m) => !m.isBot).length).toBe(2);
      expect(joined.room!.members.find((m) => m.id === bob.id)?.ready).toBe(false);
      const aliceUpdate = await alice.waitFor('room', (m) => Boolean(m.room?.members.some((x) => x.id === bob.id)), 3000);
      expect(aliceUpdate.room!.members.length).toBe(4);
      expect(joined.room!.members.find((m) => m.id === bob.id)?.team).not.toBe('alpha');

      // Join a nonexistent code gives a friendly error.
      const badMark = carol.mark();
      carol.send({ type: 'joinRoom', code: 'ZZZZZZ' });
      const badErr = await carol.waitFor('error', undefined, 2000, badMark);
      expect(badErr.code).toBe('ROOM_NOT_FOUND');

      // Lobby chat is sanitized and delivered to everyone.
      const chatMark = bob.mark();
      const aliceChatMark = alice.mark();
      bob.send({ type: 'roomChat', text: '  hello\u0000\u0007   squad  ' });
      const chatMsg = await bob.waitFor('chat', undefined, 2000, chatMark);
      expect(chatMsg.message.text).toBe('hello squad');
      expect(chatMsg.message.name).toBe('QA Bob');
      expect(chatMsg.message.channel).toBe('lobby');
      const aliceChat = await alice.waitFor('chat', (m) => m.message.id === chatMsg.message.id, 2000, aliceChatMark);
      expect(aliceChat.message.text).toBe('hello squad');

      // Long chat is sliced to 200 chars.
      await sleep(300);
      const longMark = alice.mark();
      alice.send({ type: 'roomChat', text: 'x'.repeat(350) });
      const longMsg = await alice.waitFor('chat', undefined, 2000, longMark);
      expect(longMsg.message.text.length).toBe(200);

      // Voice relay and presence.
      const relayMark = bob.mark();
      alice.send({ type: 'voiceSignal', to: bob.id, data: { __umbraVoice: 1, kind: 'offer', sdp: 'fake' } });
      const relayed = await bob.waitFor('voiceSignal', undefined, 2000, relayMark);
      expect(relayed.from).toBe(alice.id);
      expect(relayed.data).toEqual({ __umbraVoice: 1, kind: 'offer', sdp: 'fake' });

      const presenceMark = alice.mark();
      bob.send({ type: 'voicePresence', muted: false, speaking: true });
      const presence = await alice.waitFor('voicePresence', (m) => m.presence.playerId === bob.id && m.presence.speaking, 2000, presenceMark);
      expect(presence.presence.muted).toBe(false);
      expect(presence.members).toEqual(expect.arrayContaining([alice.id, bob.id]));
      expect(presence.members.length).toBe(2);

      // Voice signal to self or missing target is silently dropped.
      const selfMark = alice.mark();
      alice.send({ type: 'voiceSignal', to: alice.id, data: { nope: true } });
      alice.send({ type: 'voiceSignal', to: 'player-does-not-exist', data: { nope: true } });
      await sleep(100);
      expect(alice.messages.slice(selfMark).some((m) => m.type === 'voiceSignal')).toBe(false);

      // Only the host can update settings.
      const notHostMark = bob.mark();
      bob.send({ type: 'roomUpdate', patch: { killGoal: 50 } });
      const notHost = await bob.waitFor('error', undefined, 2000, notHostMark);
      expect(notHost.code).toBe('NOT_HOST');

      // Ready gating: bob is not ready yet.
      const gateMark = alice.mark();
      alice.send({ type: 'roomStart' });
      const gateErr = await alice.waitFor('error', undefined, 2000, gateMark);
      expect(gateErr.code).toBe('NOT_READY');
      expect(alice.messages.slice(gateMark).some((m) => m.type === 'matchStart')).toBe(false);

      bob.send({ type: 'roomReady', ready: true });
      await alice.waitFor('room', (m) => m.room?.members.find((x) => x.id === bob.id)?.ready === true, 2000);

      // Add a bot up to capacity (2 humans + 3 bots = 5, then 6th slot).
      const addMark = alice.mark();
      alice.send({ type: 'roomAddBot' });
      const afterAdd = await alice.waitFor('room', (m) => (m.room?.members.filter((x) => x.isBot).length ?? 0) === 3, 2000, addMark);
      expect(afterAdd.room!.members.length).toBe(5);
      const fullMark = alice.mark();
      alice.send({ type: 'roomAddBot' });
      const afterFull = await alice.waitFor('room', (m) => m.room?.members.length === 6, 2000, fullMark);
      expect(afterFull.room!.members.length).toBe(6);
      alice.send({ type: 'roomAddBot' });
      const fullErr = await alice.waitFor('error', undefined, 2000, fullMark);
      expect(fullErr.code).toBe('ROOM_FULL');

      // Remove one bot again.
      const botId = afterFull.room!.members.find((m) => m.isBot)!.id;
      const removeMark = alice.mark();
      alice.send({ type: 'roomRemoveBot', playerId: botId });
      const afterRemove = await alice.waitFor('room', (m) => m.room?.members.length === 5, 2000, removeMark);
      expect(afterRemove.room!.members.some((m) => m.id === botId)).toBe(false);

      // Switch settings to infection on Frostline with 3 bots and rename.
      const updateMark = alice.mark();
      alice.send({
        type: 'roomUpdate',
        name: 'QA Outbreak',
        patch: { mode: 'infection', mapId: 'frostline', timeLimit: 120, botCount: 3, botDifficulty: 'heroic' },
      });
      const updated = await alice.waitFor(
        'room',
        (m) => m.room?.name === 'QA Outbreak' && m.room.settings.mode === 'infection',
        3000,
        updateMark,
      );
      expect(updated.room!.settings.mapId).toBe('frostline');
      expect(updated.room!.mapName).toBe('Frostline');
      expect(updated.room!.settings.botCount).toBe(3);
      expect(updated.room!.settings.killGoal).toBe(0);
      expect(updated.room!.settings.timeLimit).toBe(120);
      expect(updated.room!.members.filter((m) => m.isBot).length).toBe(3);
      expect(updated.room!.members.length).toBe(5);

      // Start match.
      const aliceStartMark = alice.mark();
      const bobStartMark = bob.mark();
      alice.send({ type: 'roomStart' });
      const aliceStart = await alice.waitFor('matchStart', undefined, 4000, aliceStartMark);
      const bobStart = await bob.waitFor('matchStart', undefined, 4000, bobStartMark);
      expect(aliceStart.room.status).toBe('countdown');
      expect(aliceStart.snapshot.phase).toBe('countdown');
      expect(aliceStart.snapshot.mode).toBe('infection');
      expect(aliceStart.snapshot.mapId).toBe('frostline');
      expect(aliceStart.snapshot.youId).toBe(alice.id);
      expect(bobStart.snapshot.youId).toBe(bob.id);
      expect(aliceStart.snapshot.youId).not.toBe(bobStart.snapshot.youId);
      expect(aliceStart.snapshot.players.length).toBe(5);
      expect(aliceStart.snapshot.countdownEndsAt).toBeGreaterThan(Date.now() - 1000);
      expect(aliceStart.snapshot.countdownEndsAt! - Date.now()).toBeLessThanOrEqual(COUNTDOWN_MS + 500);
      const counts = { alpha: 0, bravo: 0 };
      for (const p of aliceStart.snapshot.players) counts[p.team]++;
      expect(counts.bravo).toBe(1);
      expect(counts.alpha).toBe(4);
      const infected = aliceStart.snapshot.players.find((p) => p.team === 'bravo')!;
      expect(infected.infected).toBe(true);
      expect(infected.weapon).toBe('voidblade');
      expect(infected.maxShield).toBe(0);
      expect(player(aliceStart.snapshot, alice.id)!.infected).toBe(false);

      // Inputs are ignored while in countdown (no movement).
      const p0 = player(aliceStart.snapshot, alice.id)!;
      await sendFor(alice, 250, () => ({ forward: 1, yaw: Math.PI }));
      const stillCountdown = await alice.waitFor('snapshot', undefined, 1000, aliceStartMark);
      expect(stillCountdown.snapshot.phase).toBe('countdown');
      const pCountdown = player(stillCountdown.snapshot, alice.id)!;
      expect(Math.hypot(pCountdown.x - p0.x, pCountdown.z - p0.z)).toBeLessThan(0.25);

      // Wait for playing phase.
      const playing = await alice.waitFor('snapshot', (m) => m.snapshot.phase === 'playing', 7000);
      expect(playing.snapshot.startedAt).toBeTypeOf('number');
      expect(playing.snapshot.endsAt).toBeTypeOf('number');
      expect(playing.snapshot.endsAt! - playing.snapshot.startedAt!).toBe(120_000);
      expect(playing.snapshot.timeLeft).toBeGreaterThan(110);
      expect(playing.snapshot.timeLeft).toBeLessThanOrEqual(120);
      expect(playing.snapshot.targetScore).toBe(4);
      // Infection score = survivors remaining vs converted (initial infected + turned survivors).
      expect(playing.snapshot.score.alpha).toBe(4);
      expect(playing.snapshot.score.bravo).toBe(1);
      expect(playing.snapshot.score.alpha + playing.snapshot.score.bravo).toBe(playing.snapshot.players.length);
      const p1 = player(playing.snapshot, alice.id)!;
      expect(p1.alive).toBe(true);

      // Movement: hold forward (plus strafe) aimed toward the middle of the map.
      const moveMark = alice.mark();
      const startX = p1.x;
      const startZ = p1.z;
      await sendFor(alice, 650, () => ({ forward: 1, strafe: 0.2, yaw: Math.PI, pitch: 0 }));
      const moved = await alice.waitFor(
        'snapshot',
        (m) => {
          const p = player(m.snapshot, alice.id);
          return Boolean(p && Math.hypot(p.x - startX, p.z - startZ) > 0.7);
        },
        2500,
        moveMark,
      );
      const pMoved = player(moved.snapshot, alice.id)!;
      expect(pMoved.z).toBeGreaterThan(startZ);
      // Bounds match the Frostline arena and player radius.
      const frostHalf = resolveMap('frostline').halfSize - 0.42;
      expect(Math.abs(pMoved.x)).toBeLessThanOrEqual(frostHalf);
      expect(Math.abs(pMoved.z)).toBeLessThanOrEqual(frostHalf);

      // Fire: pulse rifle burst consumes 3 rounds and emits a shot event.
      const fireMark = alice.mark();
      await sendFor(alice, 260, () => ({ fire: true, yaw: Math.PI, pitch: 0 }));
      const fired = await alice.waitFor(
        'snapshot',
        (m) => m.snapshot.events.some((e) => e.type === 'shot' && e.playerId === alice.id),
        2000,
        fireMark,
      );
      const shot = fired.snapshot.events.find((e) => e.type === 'shot' && e.playerId === alice.id);
      expect(shot).toBeDefined();
      if (shot && shot.type === 'shot') {
        expect(shot.weapon).toBe('pulse');
        expect(shot.origin.every((v) => Number.isFinite(v))).toBe(true);
        expect(shot.dir.every((v) => Number.isFinite(v))).toBe(true);
      }
      const pFired = player(fired.snapshot, alice.id)!;
      expect(pFired.ammo).toBeLessThanOrEqual(33);
      expect(pFired.ammo).toBeGreaterThanOrEqual(0);

      // Swap consumes an edge input: primary becomes the sidearm.
      const swapMark = alice.mark();
      alice.send({ type: 'gameInput', input: input(alice.inputSeq++, { swap: true }) });
      const swapped = await alice.waitFor('snapshot', (m) => player(m.snapshot, alice.id)?.weapon === 'sidearm', 2000, swapMark);
      expect(player(swapped.snapshot, alice.id)!.weapon).toBe('sidearm');
      const swapBackMark = alice.mark();
      alice.send({ type: 'gameInput', input: input(alice.inputSeq++, { swap: true }) });
      await alice.waitFor('snapshot', (m) => player(m.snapshot, alice.id)?.weapon === 'pulse', 2000, swapBackMark);

      // Rematch/return are rejected while playing.
      const rematchMark = alice.mark();
      alice.send({ type: 'roomRematch' });
      const rematchErr = await alice.waitFor('error', undefined, 2000, rematchMark);
      expect(rematchErr.code).toBe('NOT_ENDED');
      const returnMark = alice.mark();
      alice.send({ type: 'roomReturn' });
      const returnErr = await alice.waitFor('error', undefined, 2000, returnMark);
      expect(returnErr.code).toBe('NOT_ENDED');

      // Mid-match leave frees the lobby slot and the match continues for others.
      const bobLeaveMark = bob.mark();
      bob.send({ type: 'leaveRoom' });
      const left = await bob.waitFor('room', (m) => m.room === null, 2000, bobLeaveMark);
      expect(left.room).toBeNull();
      const aliceAfterLeave = await alice.waitFor(
        'snapshot',
        (m) => player(m.snapshot, bob.id)?.connected === false,
        3000,
      );
      expect(player(aliceAfterLeave.snapshot, bob.id)!.connected).toBe(false);
      // Bob can enter a new lobby while the old match is running.
      bob.send({ type: 'createRoom', name: 'Second Lobby', settings: { mode: 'slayer', botCount: 0 } });
      const bobRoom2 = await bob.waitFor('room', (m) => m.room?.name === 'Second Lobby', 2000, bobLeaveMark);
      expect(bobRoom2.room!.hostId).toBe(bob.id);
      bob.send({ type: 'leaveRoom' });
      await bob.waitFor('room', (m) => m.room === null, 2000, bobLeaveMark);

      alice.send({ type: 'leaveRoom' });
      await alice.waitFor('room', (m) => m.room === null, 2000, aliceStartMark);
    } finally {
      await Promise.allSettled([alice.close(), bob.close(), carol.close()]);
    }
  }, 25_000);

  it('lets matchmaking pair two humans into an infection match with bots', async () => {
    const q1 = await TestClient.connect(wsUrl, 'Queue One');
    const q2 = await TestClient.connect(wsUrl, 'Queue Two');
    try {
      const m1 = q1.mark();
      q1.send({ type: 'queue', playlist: 'infection' });
      const qu = await q1.waitFor('queueUpdate', (m) => m.update.inQueue, 2000, m1);
      expect(qu.update.inQueue).toBe(true);
      expect(qu.update.playlist).toBe('infection');
      expect(qu.update.mode).toBe('infection');
      expect(qu.update.humans).toBe(1);
      expect(qu.update.etaSeconds).toBeGreaterThanOrEqual(0);

      const q2Mark = q2.mark();
      q2.send({ type: 'queue', playlist: 'infection' });
      const [s1, s2] = await Promise.all([
        q1.waitFor('matchStart', undefined, 4000, m1),
        q2.waitFor('matchStart', undefined, 4000, q2Mark),
      ]);
      expect(s1.room.isMatchmaking).toBe(true);
      expect(s1.room.settings.isPrivate).toBe(true);
      expect(s1.snapshot.mode).toBe('infection');
      expect(['citadel_nine', 'frostline', 'umbra_depths']).toContain(s1.snapshot.mapId);
      expect(s1.snapshot.players.length).toBe(8);
      expect(s1.snapshot.players.filter((p) => p.isBot).length).toBe(6);
      expect(s1.snapshot.youId).toBe(q1.id);
      expect(s2.snapshot.youId).toBe(q2.id);
      expect(new Set([s1.snapshot.players.find((p) => p.id === q1.id)!.team, s2.snapshot.players.find((p) => p.id === q2.id)!.team])).toBeDefined();
      const humans = [q1.id, q2.id].map((id) => s1.snapshot.players.find((p) => p.id === id)!);
      // Host/first human should be a survivor because bots are enough for the infected slots.
      expect(humans[0].team).toBe('alpha');
      expect(humans[0].infected).toBe(false);
      expect(s1.snapshot.players.filter((p) => p.team === 'bravo').every((p) => p.infected)).toBe(true);

      // Matchmaking rooms are not shown in public list and cannot be joined by code.
      const outsider = await TestClient.connect(wsUrl, 'Outsider');
      try {
        const lm = outsider.mark();
        outsider.send({ type: 'listRooms' });
        const list = await outsider.waitFor('roomList', undefined, 2000, lm);
        expect(list.rooms.some((r) => r.id === s1.room.id)).toBe(false);
        const jm = outsider.mark();
        outsider.send({ type: 'joinRoom', code: s1.room.code });
        const err = await outsider.waitFor('error', undefined, 2000, jm);
        expect(['ROOM_NOT_FOUND', 'MATCHMAKING_ROOM', 'ROOM_IN_GAME']).toContain(err.code);
        outsider.send({ type: 'queue', playlist: 'slayer' });
        const qm = outsider.mark();
        outsider.send({ type: 'cancelQueue' });
        const cancelled = await outsider.waitFor('queueUpdate', (m) => !m.update.inQueue, 2000, qm);
        expect(cancelled.update.inQueue).toBe(false);
      } finally {
        await outsider.close();
      }

      const playing = await q1.waitFor('snapshot', (m) => m.snapshot.phase === 'playing', 8000);
      expect(playing.snapshot.phase).toBe('playing');
      expect(playing.snapshot.players.length).toBe(8);
      const before = player(playing.snapshot, q1.id)!;
      const mm = q1.mark();
      await sendFor(q1, 500, () => ({ forward: 1, yaw: Math.PI }));
      const after = await q1.waitFor(
        'snapshot',
        (m) => {
          const p = player(m.snapshot, q1.id);
          return Boolean(p && Math.hypot(p.x - before.x, p.z - before.z) > 0.4);
        },
        2500,
        mm,
      );
      expect(player(after.snapshot, q1.id)!.alive).toBe(true);

      // Leaving during countdown/playing ends our participation.
      const lm2 = q2.mark();
      q2.send({ type: 'leaveRoom' });
      const gone = await q2.waitFor('room', (m) => m.room === null, 2000, lm2);
      expect(gone.room).toBeNull();
      q1.send({ type: 'leaveRoom' });
      await q1.waitFor('room', (m) => m.room === null, 2000);
    } finally {
      await Promise.allSettled([q1.close(), q2.close()]);
    }
  }, 20_000);
});

type ManagerInternals = { rooms: Map<string, { match: Match | null }> };

/** Test-only fast-forward: finish the in-process match, then let the room tick broadcast summary. */
function finishMatchNow(roomId: string): void {
  const record = (server.manager as unknown as ManagerInternals).rooms.get(roomId);
  if (!record?.match) throw new Error(`No active match for room ${roomId}`);
  const match = record.match;
  if (match.phase !== 'playing' || match.endsAt === null) throw new Error(`Match is not playing (phase=${match.phase})`);
  match.step(match.endsAt + 100);
  if ((match.phase as string) !== 'ended') throw new Error('Fast-forward did not end the match');
}

describe('WebSocket end-of-match flow (fast-forwarded clock)', () => {
  it('sends summary and replay, supports host rematch, then returns to lobby', async () => {
    const alice = await TestClient.connect(wsUrl, 'End Alice');
    const bob = await TestClient.connect(wsUrl, 'End Bob');
    try {
      const am = alice.mark();
      alice.send({
        type: 'createRoom',
        name: 'End Flow Lobby',
        settings: { mode: 'slayer', mapId: 'umbra_basin', killGoal: 10, timeLimit: 120, botCount: 1, maxPlayers: 4, isPrivate: true, botDifficulty: 'normal' },
      });
      const created = await alice.waitFor('room', (m) => m.room?.name === 'End Flow Lobby', 3000, am);
      const roomId = created.room!.id;
      const code = created.room!.code;
      expect(created.room!.settings.isPrivate).toBe(true);
      // Private rooms are hidden from the public list.
      const other = await TestClient.connect(wsUrl, 'End Outsider');
      try {
        const lm = other.mark();
        other.send({ type: 'listRooms' });
        const list = await other.waitFor('roomList', undefined, 2000, lm);
        expect(list.rooms.some((r) => r.id === roomId)).toBe(false);
      } finally {
        await other.close();
      }
      const bm = bob.mark();
      bob.send({ type: 'joinRoom', code });
      await bob.waitFor('room', (m) => m.room?.id === roomId, 2000, bm);
      bob.send({ type: 'roomReady', ready: true });
      await alice.waitFor('room', (m) => m.room?.members.find((x) => x.id === bob.id)?.ready === true, 2000);

      const startMarkA = alice.mark();
      const startMarkB = bob.mark();
      alice.send({ type: 'roomStart' });
      const first = await alice.waitFor('matchStart', undefined, 3000, startMarkA);
      await bob.waitFor('matchStart', undefined, 3000, startMarkB);
      expect(first.snapshot.phase).toBe('countdown');
      // Two humans + one bot from the room settings.
      expect(first.snapshot.players.length).toBe(3);
      await alice.waitFor('snapshot', (m) => m.snapshot.phase === 'playing', 7000, startMarkA);
      await bob.waitFor('snapshot', (m) => m.snapshot.phase === 'playing', 7000, startMarkB);

      // Finish match 1 via fast-forwarded clock.
      const endMarkA = alice.mark();
      const endMarkB = bob.mark();
      finishMatchNow(roomId);
      const summaryMsg = await alice.waitFor('matchSummary', undefined, 4000, endMarkA);
      const bobSummary = await bob.waitFor('matchSummary', undefined, 4000, endMarkB);
      expect(bobSummary.summary.replay.id).toBe(summaryMsg.summary.replay.id);
      const summary = summaryMsg.summary;
      expect(summary.roomId).toBe(roomId);
      expect(summary.mode).toBe('slayer');
      expect(summary.players.length).toBe(3);
      expect(summary.players.some((p) => p.id === alice.id)).toBe(true);
      expect(summary.players.some((p) => p.id === bob.id)).toBe(true);
      expect(summary.xpGained).toBeGreaterThan(0);
      expect(summary.players.every((p) => p.xp > 0)).toBe(true);
      expect(summary.replay.frames.length).toBeGreaterThanOrEqual(1);
      expect(summary.replay.id).toMatch(/^film-/);
      expect(summary.replay.score).toEqual([summary.score.alpha, summary.score.bravo]);
      expect(summary.replay.colliders.length).toBeGreaterThan(8);
      expect(summary.replay.winner).toBe(summary.winner);
      const ended = await alice.waitFor('room', (m) => m.room?.id === roomId && m.room.status === 'ended', 3000, endMarkA);
      expect(ended.room!.summary?.replay.id).toBe(summary.replay.id);
      await bob.waitFor('room', (m) => m.room?.id === roomId && m.room.status === 'ended', 3000, endMarkB);

      // Only host can rematch.
      const hostErrMark = bob.mark();
      bob.send({ type: 'roomRematch' });
      const hostErr = await bob.waitFor('error', undefined, 2000, hostErrMark);
      expect(hostErr.code).toBe('NOT_HOST');

      // Host rematch starts a fresh countdown.
      const rematchA = alice.mark();
      const rematchB = bob.mark();
      alice.send({ type: 'roomRematch' });
      const second = await alice.waitFor('matchStart', undefined, 3000, rematchA);
      await bob.waitFor('matchStart', undefined, 3000, rematchB);
      expect(second.snapshot.phase).toBe('countdown');
      expect(second.room.status).toBe('countdown');
      expect(second.snapshot.startedAt).toBeNull();
      expect(second.snapshot.players.length).toBe(3);
      expect(second.room.summary).toBeNull();
      await alice.waitFor('snapshot', (m) => m.snapshot.phase === 'playing', 7000, rematchA);

      // Finish match 2 then return everyone to the lobby.
      const end2A = alice.mark();
      const end2B = bob.mark();
      finishMatchNow(roomId);
      const summary2 = await alice.waitFor('matchSummary', undefined, 4000, end2A);
      await bob.waitFor('matchSummary', undefined, 4000, end2B);
      expect(summary2.summary.replay.id).not.toBe(summary.replay.id);
      await alice.waitFor('room', (m) => m.room?.status === 'ended', 3000, end2A);

      const lobbyMarkA = alice.mark();
      const lobbyMarkB = bob.mark();
      alice.send({ type: 'roomReturn' });
      const lobbyA = await alice.waitFor('room', (m) => m.room?.id === roomId && m.room.status === 'lobby', 3000, lobbyMarkA);
      const lobbyB = await bob.waitFor('room', (m) => m.room?.id === roomId && m.room.status === 'lobby', 3000, lobbyMarkB);
      expect(lobbyA.room!.summary).toBeNull();
      expect(lobbyB.room!.summary).toBeNull();
      expect(lobbyA.room!.members.find((m) => m.id === bob.id)?.ready).toBe(false);
      expect(lobbyA.room!.chat.some((c) => c.channel === 'system' && /returned to the lobby/i.test(c.text))).toBe(true);
      expect(lobbyA.room!.settings.mode).toBe('slayer');

      // Lobby works again after returning: host can change settings and new ready state is enforced.
      const gateMark = alice.mark();
      alice.send({ type: 'roomStart' });
      const gate = await alice.waitFor('error', undefined, 2000, gateMark);
      expect(gate.code).toBe('NOT_READY');
      const settingsMark = alice.mark();
      alice.send({ type: 'roomUpdate', patch: { mapId: 'frostline', killGoal: 15 } });
      const changed = await alice.waitFor('room', (m) => m.room?.settings.mapId === 'frostline', 2000, settingsMark);
      expect(changed.room!.settings.killGoal).toBe(15);
      expect(changed.room!.mapName).toBe('Frostline');

      // Leave cleanly.
      const leaveA = alice.mark();
      const leaveB = bob.mark();
      bob.send({ type: 'leaveRoom' });
      await bob.waitFor('room', (m) => m.room === null, 2000, leaveB);
      await alice.waitFor('room', (m) => m.room?.members.length === 2, 2000, leaveA);
      alice.send({ type: 'leaveRoom' });
      await alice.waitFor('room', (m) => m.room === null, 2000, leaveA);
    } finally {
      await Promise.allSettled([alice.close(), bob.close()]);
    }
  }, 30_000);
});

describe('Match unit lifecycle (fast synthetic clock)', () => {
  it('ends a slayer match at time, builds summary/replay, and keeps bots valid', () => {
    const map = resolveMap('umbra_basin');
    const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 2, killGoal: 10, botCount: 0 };
    const seeds = [
      { id: 'p-a', name: 'Alpha Human', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
      { id: 'p-b', name: 'Bravo Human', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
    ];
    const match = new Match({ roomId: 'r-test', settings, map, seeds });
    const t0 = match.now;
    expect(match.phase).toBe('countdown');
    const cd = match.buildSnapshot('p-a');
    expect(cd.youId).toBe('p-a');
    expect(cd.phase).toBe('countdown');
    expect(cd.players.every((p) => p.alive)).toBe(true);
    expect(cd.players.every((p) => p.weapon === 'pulse' && p.secondary === 'sidearm')).toBe(true);
    expect(cd.pickups.length).toBeGreaterThan(5);
    expect(cd.vehicles.length).toBe(map.vehicles.length);
    expect(cd.flags).toBeNull();
    expect(cd.ball).toBeNull();
    expect(cd.hill).toBeNull();

    // Countdown ends exactly at countdownEndsAt.
    match.step(t0 + COUNTDOWN_MS - 50);
    expect(match.phase).toBe('countdown');
    match.step(t0 + COUNTDOWN_MS + 10);
    expect(match.phase).toBe('playing');
    expect(match.startedAt).not.toBeNull();
    expect(match.endsAt! - match.startedAt!).toBe(2000);
    const play = match.buildSnapshot('p-b');
    expect(play.phase).toBe('playing');
    expect(play.events.some((e) => e.type === 'announce' && e.text === 'FIGHT')).toBe(true);

    // Small movement input moves the human after spawn protection, then time runs out.
    const pin = match.handleInput('p-a', input(1, { forward: 1, yaw: Math.PI }));
    void pin;
    for (let i = 0; i < 12; i++) match.step(match.startedAt! + 16 * (i + 1));
    const mid = match.buildSnapshot('p-a');
    const me = mid.players.find((p) => p.id === 'p-a')!;
    expect(me.alive).toBe(true);
    expect(me.onGround).toBe(true);
    expect(Number.isFinite(me.x) && Number.isFinite(me.z)).toBe(true);
    expect(Math.abs(me.x)).toBeLessThan(map.halfSize);
    expect(Math.abs(me.z)).toBeLessThan(map.halfSize);

    match.step(match.endsAt! + 100);
    expect(match.phase).toBe('ended');
    expect(match.summary).not.toBeNull();
    const summary = match.summary!;
    expect(summary.roomId).toBe('r-test');
    expect(summary.mode).toBe('slayer');
    expect(summary.mapName).toBe('Umbra Basin');
    expect(summary.players.length).toBe(2);
    expect(summary.players.every((p) => p.xp > 0)).toBe(true);
    expect(summary.players.every((p) => Array.isArray(p.medals))).toBe(true);
    expect(summary.xpGained).toBe(summary.players.reduce((sum, p) => sum + p.xp, 0));
    expect(summary.replay.frames.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(summary.replay.events)).toBe(true);
    expect(summary.replay.colliders.length).toBe(map.colliders.length);
    expect(summary.replay.players.length).toBe(2);
    expect(summary.replay.duration).toBeGreaterThanOrEqual(1);
    const end = match.buildSnapshot('p-a');
    expect(end.phase).toBe('ended');
    expect(end.timeLeft).toBe(0);
    expect(end.winner).toBe(summary.winner);
    // Stepping after end is a no-op.
    const endTick = match.tick;
    match.step(match.endsAt! + 5000);
    expect(match.phase).toBe('ended');
    expect(match.tick).toBe(endTick);
  });

  it('tracks shield damage, kills, assists, medals, friendly fire and respawns', () => {
    const map = resolveMap('umbra_basin');
    const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 60, killGoal: 10, botCount: 0 };
    const seeds = [
      { id: 'a', name: 'Killer', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
      { id: 'b', name: 'Victim', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
      { id: 'c', name: 'Helper', team: 'alpha' as const, color: '#52d68a', emblem: '✦', isBot: false, connected: true, botControlled: false },
    ];
    const match = new Match({ roomId: 'r-dmg', settings, map, seeds });
    match.step(match.now + COUNTDOWN_MS + 10);
    const now = match.startedAt! + 3000;
    type PlayerLike = { id: string; team: string; shield: number; health: number; alive: boolean; respawnAt: number | null; kills: number; deaths: number; assists: number; score: number; respawnProtectUntil: number; attackers: Map<string, number> };
    type DamageInfoLike = { kind: string; headshot: boolean; multiplier: number };
    type Internals = {
      players: Map<string, PlayerLike>;
      applyDamage: (target: PlayerLike, amount: number, attacker: PlayerLike | null, info: DamageInfoLike, now: number) => { dealt: number; killed: boolean; shieldBroken: boolean; protected: boolean; hit: boolean };
      score: { alpha: number; bravo: number };
    };
    const internals = match as unknown as Internals;
    const a = internals.players.get('a')!;
    const b = internals.players.get('b')!;
    const c = internals.players.get('c')!;
    const info: DamageInfoLike = { kind: 'pulse', headshot: false, multiplier: 2.25 };

    // Spawn protection blocks early damage.
    const early = internals.applyDamage(b, 50, a, info, match.startedAt! + 100);
    expect(early.protected).toBe(true);
    expect(early.dealt).toBe(0);

    // Friendly fire is ignored.
    const friendly = internals.applyDamage(c, 50, a, info, now);
    expect(friendly.dealt).toBe(0);
    expect(c.shield).toBe(70);

    // Helper strips 50 shield; killer finishes the target.
    const first = internals.applyDamage(b, 50, c, info, now);
    expect(first.hit).toBe(true);
    expect(first.killed).toBe(false);
    expect(b.shield).toBe(20);
    expect(b.health).toBe(70);

    const lethal = internals.applyDamage(b, 200, a, { kind: 'pulse', headshot: true, multiplier: 2.25 }, now + 100);
    expect(lethal.killed).toBe(true);
    expect(lethal.shieldBroken).toBe(true);
    expect(b.alive).toBe(false);
    expect(b.deaths).toBe(1);
    expect(b.respawnAt).toBe(now + 100 + 5000);
    expect(a.kills).toBe(1);
    expect(a.score).toBeGreaterThanOrEqual(100);
    expect(c.assists).toBe(1);
    expect(c.score).toBeGreaterThanOrEqual(50);
    expect(internals.score.alpha).toBe(1);
    expect(internals.score.bravo).toBe(0);
    expect(match.events.some((e) => e.type === 'kill' && e.killerId === 'a' && e.victimId === 'b' && e.headshot)).toBe(true);
    expect(match.events.some((e) => e.type === 'medal' && e.playerId === 'a' && e.label === 'First Blood')).toBe(true);
    const midSnap = match.buildSnapshot('a');
    expect(midSnap.score).toEqual({ alpha: 1, bravo: 0 });
    expect(midSnap.players.find((p) => p.id === 'b')).toMatchObject({ alive: false, deaths: 1, health: 0, shield: 0 });
    expect(midSnap.events.some((e) => e.type === 'kill')).toBe(true);

    // Victim respawns with full loadout after RESPAWN_TIME.
    const respawnAt = b.respawnAt!;
    match.step(respawnAt + 10);
    expect(b.alive).toBe(true);
    expect(b.health).toBe(70);
    expect(b.shield).toBe(70);
    expect(b.respawnProtectUntil).toBeGreaterThan(respawnAt);
    const respawnSnap = match.buildSnapshot('b');
    expect(respawnSnap.players.find((p) => p.id === 'b')).toMatchObject({ alive: true, health: 70, shield: 70, weapon: 'pulse', secondary: 'sidearm' });
  });

  it('builds objectives for CTF, Oddball and KOTH and awards survivors at timeout in Infection', () => {
    const map = resolveMap('citadel_nine');
    const seeds = [
      { id: 'h-a', name: 'A', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
      { id: 'h-b', name: 'B', team: 'bravo' as const, color: '#ff7b54', emblem: '◆', isBot: false, connected: true, botControlled: false },
      { id: 'bot-1', name: 'Bot', team: 'bravo' as const, color: '#52d68a', emblem: '✦', isBot: true, connected: true, botControlled: false },
    ];
    for (const mode of ['ctf', 'oddball', 'koth'] as const) {
      const runSeconds = mode === 'koth' ? 42 : 3;
      const settings = { ...defaultSettingsForMode(mode), timeLimit: runSeconds, mapId: 'citadel_nine', killGoal: 120 };
      const m = new Match({ roomId: `r-${mode}`, settings, map, seeds });
      const snap = m.buildSnapshot('h-a');
      expect(snap.mode).toBe(mode);
      if (mode === 'ctf') {
        expect(snap.flags).not.toBeNull();
        expect(snap.flags!.alpha.state).toBe('home');
        expect(snap.flags!.bravo.state).toBe('home');
        expect(snap.ball).toBeNull();
        expect(snap.hill).toBeNull();
      } else if (mode === 'oddball') {
        expect(snap.ball).not.toBeNull();
        expect(snap.ball!.state).toBe('home');
        expect(snap.flags).toBeNull();
      } else {
        expect(snap.hill).not.toBeNull();
        expect(snap.hill!.radius).toBeGreaterThan(3);
        expect(snap.flags).toBeNull();
      }
      m.step(m.now + COUNTDOWN_MS + 10);
      expect(m.phase).toBe('playing');
      // Step in semi-real ticks through the clock so objective timers tick.
      const start = m.startedAt!;
      for (let t = 16; t <= runSeconds * 1000 + 100; t += 16) m.step(start + t);
      expect(m.phase).toBe('ended');
      expect(m.summary).not.toBeNull();
      expect(m.summary!.replay.mode).toBe(mode);
      expect(Number.isFinite(m.summary!.score.alpha)).toBe(true);
      expect(Number.isFinite(m.summary!.score.bravo)).toBe(true);
      expect(m.summary!.replay.frames.length).toBeGreaterThan(2);
      if (mode === 'koth') {
        // Moving the hill records a replay event after HILL_ROTATE_MS.
        expect(m.summary!.replay.events.some((e) => e.type === 'announce' && /hill/i.test(e.text))).toBe(true);
      }
    }

    // Infection: alpha survivor survives to time-out and wins.
    const settings = { ...defaultSettingsForMode('infection'), timeLimit: 2, mapId: 'citadel_nine' };
    const m = new Match({ roomId: 'r-inf', settings, map, seeds });
    m.step(m.now + COUNTDOWN_MS + 10);
    const start = m.startedAt!;
    for (let t = 16; t < 2200; t += 16) m.step(start + t);
    expect(m.phase).toBe('ended');
    expect(m.winner).toBe('alpha');
    expect(m.summary!.score.alpha).toBeGreaterThanOrEqual(0);
    expect(m.summary!.score.bravo).toBeGreaterThanOrEqual(0);
    expect(m.summary!.replay.mode).toBe('infection');
  });
});
