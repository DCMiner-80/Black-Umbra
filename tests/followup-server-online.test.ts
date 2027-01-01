import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { startServer, isAllowedOrigin, type ServerHandle } from '../server/index';
import { RoomManager, SERVER_LIMITS } from '../server/rooms';
import type { ClientMessage, ServerMessage } from '../shared/types';

type WelcomeMessage = Extract<ServerMessage, { type: 'welcome' }>;

class TestClient {
  readonly name: string;
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  id = '';
  welcome: WelcomeMessage | null = null;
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
      if (msg.type === 'welcome') {
        this.id = msg.id;
        this.welcome = msg;
      }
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

  static async connect(
    url: string,
    name: string,
    opts: { level?: number; resumeToken?: string; headers?: Record<string, string> } = {},
  ): Promise<TestClient> {
    const ws = new WebSocket(url, opts.headers ? { headers: opts.headers } : undefined);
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
    const hello: ClientMessage = {
      type: 'hello',
      name,
      color: '#4cc9f0',
      emblem: '▲',
      ...(opts.level !== undefined ? { level: opts.level } : {}),
      ...(opts.resumeToken ? { resumeToken: opts.resumeToken } : {}),
    };
    client.send(hello);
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

  hasMatchStart(from = 0): boolean {
    return this.messages.slice(from).some((m) => m.type === 'matchStart');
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

type MatchPlayerInternals = { botControlled: boolean; connected: boolean };
type ManagerInternals = {
  sessions: Map<string, { id: string; resumeExpiresAt: number | null; inputCount: number; messageCount: number }>;
  rooms: Map<
    string,
    {
      status: string;
      hostId: string;
      members: { id: string; connected: boolean }[];
      match: { players: Map<string, MatchPlayerInternals> } | null;
    }
  >;
  queues: Map<string, { entries: { playerId: string; joinedAt: number }[]; startedAt: number }>;
  reports: { targetId: string; targetName: string; reason: string }[];
};

let server: ServerHandle;
let wsUrl = '';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  server = await startServer(0, '127.0.0.1');
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
});

afterAll(async () => {
  await server?.close();
});

function internals(): ManagerInternals {
  return server.manager as unknown as ManagerInternals;
}

async function createLobby(
  host: TestClient,
  guest: TestClient,
  name: string,
  opts: { botCount?: number; killGoal?: number; timeLimit?: number } = {},
): Promise<{ roomId: string; code: string }> {
  const hostMark = host.mark();
  host.send({
    type: 'createRoom',
    name,
    settings: {
      mode: 'slayer',
      mapId: 'umbra_basin',
      killGoal: opts.killGoal ?? 25,
      timeLimit: opts.timeLimit ?? 120,
      botCount: opts.botCount ?? 0,
      maxPlayers: 4,
      isPrivate: true,
      botDifficulty: 'normal',
    },
  });
  const created = await host.waitFor('room', (m) => m.room?.name === name, 3000, hostMark);
  const room = created.room!;
  const guestMark = guest.mark();
  guest.send({ type: 'joinRoom', code: room.code });
  await guest.waitFor('room', (m) => m.room?.id === room.id, 3000, guestMark);
  const readyMark = host.mark();
  guest.send({ type: 'roomReady', ready: true });
  await host.waitFor('room', (m) => m.room?.members.find((x) => x.id === guest.id)?.ready === true, 3000, readyMark);
  return { roomId: room.id, code: room.code };
}

async function startMatch(host: TestClient, guest: TestClient): Promise<void> {
  const hostMark = host.mark();
  const guestMark = guest.mark();
  host.send({ type: 'roomStart' });
  await host.waitFor('matchStart', undefined, 4000, hostMark);
  await guest.waitFor('matchStart', undefined, 4000, guestMark);
}

async function waitPlaying(client: TestClient, from = 0): Promise<void> {
  await client.waitFor('snapshot', (m) => m.snapshot.phase === 'playing', 8000, from);
}

async function leaveAndClose(client: TestClient): Promise<void> {
  if (client.ws.readyState === WebSocket.OPEN) {
    const mark = client.mark();
    client.send({ type: 'leaveRoom' });
    await client.waitFor('room', (m) => m.room === null, 2000, mark).catch(() => undefined);
  }
  await client.close();
}

describe('active match resume', () => {
  it('resumes the same player, room and match within the grace window', async () => {
    const host = await TestClient.connect(wsUrl, 'Resume Host');
    const guest = await TestClient.connect(wsUrl, 'Resume Guest');
    try {
      const { roomId } = await createLobby(host, guest, 'Resume Room');
      await startMatch(host, guest);
      const token = host.welcome!.resumeToken!;
      expect(typeof token).toBe('string');
      expect(token.length).toBeGreaterThan(16);
      expect(host.welcome!.resumed).toBe(false);
      const hostId = host.id;
      await waitPlaying(guest);
      const guestMark = guest.mark();
      await host.close();

      const dropped = await guest.waitFor(
        'snapshot',
        (m) => m.snapshot.players.find((p) => p.id === hostId)?.connected === false,
        3000,
        guestMark,
      );
      expect(dropped.snapshot.players.find((p) => p.id === hostId)!.connected).toBe(false);

      const resumed = await TestClient.connect(wsUrl, 'Resume Host', { resumeToken: token });
      try {
        expect(resumed.id).toBe(hostId);
        expect(resumed.welcome?.resumed).toBe(true);
        expect(resumed.welcome?.resumeToken).toBe(token);
        const room = await resumed.waitFor('room', (m) => m.room?.id === roomId, 3000);
        expect(room.room!.members.find((m) => m.id === hostId)?.connected).toBe(true);
        const matchStart = await resumed.waitFor('matchStart', (m) => m.snapshot.youId === hostId, 3000);
        expect(matchStart.snapshot.players.find((p) => p.id === hostId)?.connected).toBe(true);
        const match = internals().rooms.get(roomId)?.match;
        expect(match?.players.get(hostId)?.botControlled).toBe(false);
        expect(match?.players.get(hostId)?.connected).toBe(true);

        // A second drop inside the grace window resumes again with the same token.
        await resumed.close();
        const resumedAgain = await TestClient.connect(wsUrl, 'Resume Host', { resumeToken: token });
        try {
          expect(resumedAgain.id).toBe(hostId);
          expect(resumedAgain.welcome?.resumed).toBe(true);
          const seen = await guest.waitFor(
            'snapshot',
            (m) => m.snapshot.players.find((p) => p.id === hostId)?.connected === true,
            3000,
            guestMark,
          );
          expect(seen.snapshot.players.find((p) => p.id === hostId)!.connected).toBe(true);
        } finally {
          await leaveAndClose(resumedAgain);
        }
      } finally {
        await resumed.close();
      }
    } finally {
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 25_000);

  it('takes over a half-open session while the old socket is still open', async () => {
    const host = await TestClient.connect(wsUrl, 'Half-open Host');
    const guest = await TestClient.connect(wsUrl, 'Half-open Guest');
    let resumed: TestClient | null = null;
    try {
      const { roomId } = await createLobby(host, guest, 'Half-open Room');
      await startMatch(host, guest);
      const token = host.welcome!.resumeToken!;
      const hostId = host.id;
      await waitPlaying(guest);
      const oldClose = new Promise<void>((resolve) => {
        if (host.ws.readyState === WebSocket.CLOSED) return resolve();
        host.ws.once('close', () => resolve());
        setTimeout(resolve, 1500);
      });
      // Do NOT close host first: the old socket is still open when the client resumes.
      resumed = await TestClient.connect(wsUrl, 'Half-open Host', { resumeToken: token });
      expect(resumed.id).toBe(hostId);
      expect(resumed.welcome?.resumed).toBe(true);
      const matchStart = await resumed.waitFor('matchStart', (m) => m.snapshot.youId === hostId, 3000);
      expect(matchStart.snapshot.players.find((p) => p.id === hostId)?.connected).toBe(true);
      await oldClose;
      expect(host.ws.readyState).not.toBe(WebSocket.OPEN);

      const room = internals().rooms.get(roomId);
      expect(room?.match?.players.get(hostId)?.botControlled).toBe(false);
      const guestMark = guest.mark();
      resumed.send({ type: 'roomChat', text: 'still here', channel: 'all' });
      const chat = await guest.waitFor(
        'chat',
        (m) => m.message.from === hostId && m.message.text === 'still here',
        3000,
        guestMark,
      );
      expect(chat.message.from).toBe(hostId);
      const resumedMark = resumed.mark();
      const snap = await resumed.waitFor('snapshot', (m) => m.snapshot.youId === hostId, 3000, resumedMark);
      expect(snap.snapshot.players.find((p) => p.id === hostId)?.connected).toBe(true);
    } finally {
      if (resumed) await leaveAndClose(resumed);
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 25_000);

  it('promotes a connected player when the host resumes after the interim host dropped', async () => {
    const host = await TestClient.connect(wsUrl, 'Hostless A');
    const guest = await TestClient.connect(wsUrl, 'Hostless B');
    let resumed: TestClient | null = null;
    try {
      const { roomId } = await createLobby(host, guest, 'Hostless Room');
      await startMatch(host, guest);
      const token = host.welcome!.resumeToken!;
      const hostId = host.id;
      await waitPlaying(guest);
      const promotedMark = guest.mark();
      await host.close();
      const promoted = await guest.waitFor('room', (m) => m.room?.hostId === guest.id, 3000, promotedMark);
      expect(promoted.room!.hostId).toBe(guest.id);
      await guest.close();
      await sleep(250);
      resumed = await TestClient.connect(wsUrl, 'Hostless A', { resumeToken: token });
      expect(resumed.id).toBe(hostId);
      expect(resumed.welcome?.resumed).toBe(true);
      const state = await resumed.waitFor('room', (m) => m.room?.id === roomId, 3000);
      expect(state.room!.hostId).toBe(hostId);
      expect(state.room!.members.find((m) => m.id === hostId)?.isHost).toBe(true);
      expect(internals().rooms.get(roomId)?.hostId).toBe(hostId);
    } finally {
      if (resumed) await leaveAndClose(resumed);
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 25_000);

  it('resumes an ended match within grace and delivers the summary', async () => {
    const host = await TestClient.connect(wsUrl, 'Ended Host');
    const guest = await TestClient.connect(wsUrl, 'Ended Guest');
    let resumed: TestClient | null = null;
    try {
      const { roomId } = await createLobby(host, guest, 'Ended Room');
      await startMatch(host, guest);
      const token = host.welcome!.resumeToken!;
      const hostId = host.id;
      await waitPlaying(guest);
      const guestMark = guest.mark();
      await host.close();
      await guest.waitFor(
        'snapshot',
        (m) => m.snapshot.players.find((p) => p.id === hostId)?.connected === false,
        3000,
        guestMark,
      );
      const room = internals().rooms.get(roomId) as unknown as { match: { endsAt: number | null } };
      room.match.endsAt = Date.now() - 100;
      const guestSummary = await guest.waitFor('matchSummary', undefined, 5000, guestMark);
      expect(guestSummary.summary.players.some((p) => p.id === hostId)).toBe(true);

      resumed = await TestClient.connect(wsUrl, 'Ended Host', { resumeToken: token });
      expect(resumed.id).toBe(hostId);
      expect(resumed.welcome?.resumed).toBe(true);
      const matchStart = await resumed.waitFor('matchStart', (m) => m.snapshot.phase === 'ended', 4000);
      expect(matchStart.snapshot.youId).toBe(hostId);
      const summary = await resumed.waitFor(
        'matchSummary',
        (m) => m.summary.players.some((p) => p.id === hostId),
        4000,
      );
      expect(summary.summary.players.find((p) => p.id === hostId)?.emblem).toBeTruthy();
    } finally {
      if (resumed) await leaveAndClose(resumed);
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 25_000);

  it('rejects an expired resume token and cleans up the disconnected member', async () => {
    const host = await TestClient.connect(wsUrl, 'Expire Host');
    const guest = await TestClient.connect(wsUrl, 'Expire Guest');
    let fresh: TestClient | null = null;
    try {
      const { roomId } = await createLobby(host, guest, 'Expire Room');
      await startMatch(host, guest);
      const token = host.welcome!.resumeToken!;
      const hostId = host.id;
      await waitPlaying(guest);
      const guestMark = guest.mark();
      await host.close();
      await guest.waitFor(
        'snapshot',
        (m) => m.snapshot.players.find((p) => p.id === hostId)?.connected === false,
        3000,
        guestMark,
      );
      const pending = internals().sessions.get(hostId);
      expect(pending).toBeDefined();
      expect(pending!.resumeExpiresAt).not.toBeNull();
      pending!.resumeExpiresAt = Date.now() - 10;
      await sleep(1400);

      expect(internals().sessions.has(hostId)).toBe(false);
      const roomAfter = internals().rooms.get(roomId);
      if (roomAfter) {
        expect(roomAfter.members.some((m) => m.id === hostId)).toBe(false);
      }

      fresh = await TestClient.connect(wsUrl, 'Expire Host', { resumeToken: token });
      expect(fresh.id).not.toBe(hostId);
      expect(fresh.welcome?.resumed).toBe(false);
      expect(fresh.welcome?.resumeToken).not.toBe(token);
    } finally {
      if (fresh) await leaveAndClose(fresh);
      await leaveAndClose(guest);
    }
  }, 20_000);
});

describe('origin and connection safety', () => {
  it('allows missing, same-host and configured origins and blocks unknown origins', () => {
    const env = {} as NodeJS.ProcessEnv;
    expect(isAllowedOrigin(undefined, 'black-umbra.dcminer80.dpdns.org', env)).toBe(true);
    expect(isAllowedOrigin('', 'black-umbra.dcminer80.dpdns.org', env)).toBe(true);
    expect(
      isAllowedOrigin('https://black-umbra.dcminer80.dpdns.org', 'black-umbra.dcminer80.dpdns.org', env),
    ).toBe(true);
    expect(isAllowedOrigin('https://black-umbra-orions-descent-my57cf.freebuff.site', 'x.example', env)).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:3010', '127.0.0.1:3010', env)).toBe(true);
    expect(isAllowedOrigin('https://preview.example', 'preview.example', env)).toBe(true);
    expect(isAllowedOrigin('https://evil.example', 'black-umbra.dcminer80.dpdns.org', env)).toBe(false);
    expect(isAllowedOrigin('https://pv-c4ce09157fbd-agent37.freebuff.site', 'x.example', env)).toBe(true);
    expect(isAllowedOrigin('https://anything.freebuff.com', 'x.example', env)).toBe(true);
    expect(isAllowedOrigin('http://evil.freebuff.site', 'x.example', env)).toBe(false);
    expect(isAllowedOrigin('https://evilfreebuff.site', 'x.example', env)).toBe(false);
    expect(isAllowedOrigin('null', 'black-umbra.dcminer80.dpdns.org', env)).toBe(false);
    expect(
      isAllowedOrigin('https://extra.example', 'black-umbra.dcminer80.dpdns.org', {
        ALLOWED_ORIGINS: 'https://extra.example, https://two.example',
      } as NodeJS.ProcessEnv),
    ).toBe(true);
  });

  it('rejects a WebSocket upgrade from an unknown browser origin', async () => {
    const result = await new Promise<string>((resolve) => {
      const ws = new WebSocket(wsUrl, { origin: 'https://evil.example' });
      let settled = false;
      const finish = (value: string) => {
        if (settled) return;
        settled = true;
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        resolve(value);
      };
      ws.once('open', () => finish('open'));
      ws.once('error', (err) => finish(err.message));
      ws.once('unexpected-response', (_req, res) => finish(`status-${res.statusCode}`));
      setTimeout(() => finish('timeout'), 2000);
    });
    expect(result).toContain('403');
  });

  it('caps simultaneous connections per client IP', async () => {
    const sockets: WebSocket[] = [];
    try {
      for (let i = 0; i < 24; i++) {
        const ws = await new Promise<WebSocket>((resolve, reject) => {
          const candidate = new WebSocket(wsUrl, { headers: { 'cf-connecting-ip': '203.0.113.77' } });
          candidate.once('open', () => resolve(candidate));
          candidate.once('error', reject);
        });
        sockets.push(ws);
      }
      const result = await new Promise<string>((resolve) => {
        const extra = new WebSocket(wsUrl, { headers: { 'cf-connecting-ip': '203.0.113.77' } });
        extra.once('open', () => {
          sockets.push(extra);
          resolve('open');
        });
        extra.once('error', (err) => resolve(err.message));
        setTimeout(() => resolve('timeout'), 2000);
      });
      expect(result).toContain('429');
    } finally {
      for (const ws of sockets) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
      }
      await sleep(100);
    }
  });

  it('rate-limits floods while keeping the socket usable', async () => {
    const client = await TestClient.connect(wsUrl, 'Rate Flood');
    try {
      // Game input flood is dropped silently without closing the socket.
      for (let i = 0; i < SERVER_LIMITS.gameInputPerWindow + 20; i++) {
        client.send({
          type: 'gameInput',
          input: {
            seq: i + 1,
            forward: 0,
            strafe: 0,
            yaw: 0,
            pitch: 0,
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
          },
        });
      }
      await sleep(250);
      expect(client.ws.readyState).toBe(WebSocket.OPEN);
      const seq = internals().sessions.get(client.id)?.inputCount ?? 0;
      expect(seq).toBeGreaterThan(SERVER_LIMITS.gameInputPerWindow);

      // Non-input message flood gets a RATE_LIMITED error, not a disconnect.
      for (let i = 0; i < SERVER_LIMITS.nonInputPerWindow + 20; i++) client.send({ type: 'listRooms' });
      const limited = await client.waitFor('error', (m) => m.code === 'RATE_LIMITED', 3000);
      expect(limited.code).toBe('RATE_LIMITED');
      expect(client.ws.readyState).toBe(WebSocket.OPEN);
    } finally {
      await client.close();
    }
  }, 15_000);

  it('rate-limits room action floods', async () => {
    const client = await TestClient.connect(wsUrl, 'Action Flood');
    try {
      for (let i = 0; i < SERVER_LIMITS.roomActionsPerWindow + 6; i++) {
        client.send({
          type: 'createRoom',
          name: `Flood ${i}`,
          settings: { mode: 'slayer', botCount: 0, isPrivate: true },
        });
      }
      const limited = await client.waitFor('error', (m) => m.code === 'RATE_LIMITED', 3000);
      expect(limited.code).toBe('RATE_LIMITED');
      expect(client.ws.readyState).toBe(WebSocket.OPEN);
    } finally {
      // The action bucket is full, so a leave message would be throttled; closing the socket cleans up the lobby.
      await client.close();
    }
  }, 15_000);

  it('closes a socket that never sends hello', async () => {
    const { EventEmitter } = await import('node:events');
    class FakeWs extends EventEmitter {
      readyState = 1;
      closedCode: number | null = null;
      send(): void {}
      close(code?: number, _reason?: string): void {
        if (this.readyState === 3) return;
        this.closedCode = code ?? 1000;
        this.readyState = 3;
        this.emit('close');
      }
      terminate(): void {
        this.close(1006);
      }
    }
    const manager = new RoomManager({ helloTimeoutMs: 60 });
    const fake = new FakeWs();
    try {
      manager.handleConnection(fake as unknown as WebSocket);
      await sleep(180);
      expect(fake.closedCode).toBe(1008);
    } finally {
      manager.destroy();
    }
  });
});

describe('party queue and skill matchmaking', () => {
  it('queues a lobby squad together and reports the squad size', async () => {
    const host = await TestClient.connect(wsUrl, 'Squad Host', { level: 5 });
    const guest = await TestClient.connect(wsUrl, 'Squad Guest', { level: 6 });
    try {
      await createLobby(host, guest, 'Squad Lobby');
      const guestErrMark = guest.mark();
      guest.send({ type: 'roomQueue', playlist: 'quick' });
      const notHost = await guest.waitFor('error', undefined, 2000, guestErrMark);
      expect(notHost.code).toBe('NOT_HOST');

      const hostMark = host.mark();
      const guestMark = guest.mark();
      host.send({ type: 'roomQueue', playlist: 'quick' });
      const queued = await host.waitFor('queueUpdate', (m) => m.update.inQueue && m.update.squad === 2, 3000, hostMark);
      expect(queued.update.humans).toBe(2);
      const [hostStart, guestStart] = await Promise.all([
        host.waitFor('matchStart', undefined, 4000, hostMark),
        guest.waitFor('matchStart', undefined, 4000, guestMark),
      ]);
      expect(hostStart.room.isMatchmaking).toBe(true);
      expect(guestStart.room.isMatchmaking).toBe(true);
      const ids = hostStart.snapshot.players.map((p) => p.id);
      expect(ids).toContain(host.id);
      expect(ids).toContain(guest.id);
      expect(hostStart.snapshot.players.filter((p) => p.isBot).length).toBe(6);
      expect(guestStart.snapshot.youId).toBe(guest.id);
      const hostPlayer = hostStart.snapshot.players.find((p) => p.id === host.id);
      const guestPlayer = hostStart.snapshot.players.find((p) => p.id === guest.id);
      expect(hostPlayer).toBeTruthy();
      expect(guestPlayer).toBeTruthy();
      expect(hostPlayer!.team).toBe(guestPlayer!.team);
    } finally {
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 20_000);

  it('prefers players in the same skill band before matching mixed bands', async () => {
    const low = await TestClient.connect(wsUrl, 'Low One', { level: 2 });
    const lowTwo = await TestClient.connect(wsUrl, 'Low Two', { level: 4 });
    const high = await TestClient.connect(wsUrl, 'High One', { level: 30 });
    try {
      const lowMark = low.mark();
      const lowTwoMark = lowTwo.mark();
      const highMark = high.mark();
      low.send({ type: 'queue', playlist: 'objective' });
      const first = await low.waitFor('queueUpdate', (m) => m.update.inQueue, 2000, lowMark);
      expect(first.update.humans).toBe(1);
      expect(first.update.squad).toBe(1);
      high.send({ type: 'queue', playlist: 'objective' });
      await high.waitFor('queueUpdate', (m) => m.update.inQueue, 2000, highMark);
      await sleep(350);
      expect(low.hasMatchStart(lowMark)).toBe(false);
      expect(high.hasMatchStart(highMark)).toBe(false);

      lowTwo.send({ type: 'queue', playlist: 'objective' });
      const [s1, s2] = await Promise.all([
        low.waitFor('matchStart', undefined, 4000, lowMark),
        lowTwo.waitFor('matchStart', undefined, 4000, lowTwoMark),
      ]);
      const ids = s1.snapshot.players.map((p) => p.id);
      expect(ids).toContain(low.id);
      expect(ids).toContain(lowTwo.id);
      expect(ids).not.toContain(high.id);
      expect(s2.snapshot.players.map((p) => p.id)).toContain(low.id);
      expect(s2.snapshot.players.map((p) => p.id)).toContain(lowTwo.id);
      await sleep(250);
      expect(high.hasMatchStart(highMark)).toBe(false);

      const cancelMark = high.mark();
      high.send({ type: 'cancelQueue' });
      const cancelled = await high.waitFor('queueUpdate', (m) => !m.update.inQueue, 2000, cancelMark);
      expect(cancelled.update.inQueue).toBe(false);
    } finally {
      await leaveAndClose(low);
      await leaveAndClose(lowTwo);
      await leaveAndClose(high);
    }
  }, 25_000);

  it('falls back to mixed bands after the skill fallback window', async () => {
    const a = await TestClient.connect(wsUrl, 'Fallback Low', { level: 1 });
    const b = await TestClient.connect(wsUrl, 'Fallback High', { level: 40 });
    try {
      const aMark = a.mark();
      const bMark = b.mark();
      a.send({ type: 'queue', playlist: 'slayer' });
      await a.waitFor('queueUpdate', (m) => m.update.inQueue, 2000, aMark);
      b.send({ type: 'queue', playlist: 'slayer' });
      await b.waitFor('queueUpdate', (m) => m.update.inQueue, 2000, bMark);
      await sleep(350);
      expect(a.hasMatchStart(aMark)).toBe(false);
      expect(b.hasMatchStart(bMark)).toBe(false);

      const bucket = internals().queues.get('slayer');
      expect(bucket).toBeDefined();
      for (const entry of bucket!.entries) entry.joinedAt = Date.now() - SERVER_LIMITS.queueSkillFallbackMs - 500;
      bucket!.startedAt = Date.now() - SERVER_LIMITS.queueSkillFallbackMs - 500;

      const [sa, sb] = await Promise.all([
        a.waitFor('matchStart', undefined, 4000, aMark),
        b.waitFor('matchStart', undefined, 4000, bMark),
      ]);
      const ids = sa.snapshot.players.map((p) => p.id);
      expect(ids).toContain(a.id);
      expect(ids).toContain(b.id);
      expect(sb.room.id).toBe(sa.room.id);
    } finally {
      await leaveAndClose(a);
      await leaveAndClose(b);
    }
  }, 25_000);

  it('keeps a queued squad together on one team in Infection', async () => {
    const host = await TestClient.connect(wsUrl, 'Infect Squad Host', { level: 5 });
    const guest = await TestClient.connect(wsUrl, 'Infect Squad Guest', { level: 6 });
    try {
      await createLobby(host, guest, 'Infect Squad Lobby');
      const hostMark = host.mark();
      const guestMark = guest.mark();
      host.send({ type: 'roomQueue', playlist: 'infection' });
      const [hostStart, guestStart] = await Promise.all([
        host.waitFor('matchStart', undefined, 4000, hostMark),
        guest.waitFor('matchStart', undefined, 4000, guestMark),
      ]);
      expect(hostStart.snapshot.mode).toBe('infection');
      const hostPlayer = hostStart.snapshot.players.find((p) => p.id === host.id);
      const guestPlayer = hostStart.snapshot.players.find((p) => p.id === guest.id);
      expect(hostPlayer).toBeTruthy();
      expect(guestPlayer).toBeTruthy();
      expect(hostPlayer!.team).toBe(guestPlayer!.team);
      expect(guestStart.snapshot.players.find((p) => p.id === host.id)?.team).toBe(guestPlayer!.team);
      expect(new Set(hostStart.snapshot.players.map((p) => p.team)).size).toBe(2);
    } finally {
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 20_000);
});

describe('report and in-match kick', () => {
  it('accepts valid reports, stores a clean reason, and rejects invalid targets', async () => {
    const host = await TestClient.connect(wsUrl, 'Report Host');
    const guest = await TestClient.connect(wsUrl, 'Report Guest');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      await createLobby(host, guest, 'Report Room', { botCount: 1 });
      const listMark = host.mark();
      host.send({ type: 'listRooms' });
      await host.waitFor('roomList', undefined, 2000, listMark);
      const before = internals().reports.length;

      guest.send({ type: 'reportPlayer', playerId: host.id, reason: '  insulting\u0000 chat  ' });
      await sleep(200);
      expect(internals().reports.length).toBe(before + 1);
      const report = internals().reports[internals().reports.length - 1];
      expect(report.targetId).toBe(host.id);
      expect(report.targetName).toBe('Report Host');
      expect(report.reason).toBe('insulting chat');
      expect(Object.keys(report)).not.toContain('reporterId');

      const selfMark = guest.mark();
      guest.send({ type: 'reportPlayer', playerId: guest.id, reason: 'self' });
      const selfErr = await guest.waitFor('error', undefined, 2000, selfMark);
      expect(selfErr.code).toBe('NOT_FOUND');

      const selfRoom = [...internals().rooms.values()].find((r) => r.members.some((m) => m.id === host.id));
      expect(selfRoom).toBeDefined();
      const botId = (selfRoom!.members as { id: string; isBot?: boolean }[]).find((m) => m.id.startsWith('bot-'))?.id;
      expect(botId).toBeTruthy();
      const botMark = guest.mark();
      guest.send({ type: 'reportPlayer', playerId: botId!, reason: 'bot' });
      const botErr = await guest.waitFor('error', undefined, 2000, botMark);
      expect(botErr.code).toBe('NOT_FOUND');
      expect(internals().reports.length).toBe(before + 1);
    } finally {
      warn.mockRestore();
      await leaveAndClose(host);
      await leaveAndClose(guest);
    }
  }, 15_000);

  it('lets the host kick a human during a match and blocks their resume token', async () => {
    const host = await TestClient.connect(wsUrl, 'Kick Host');
    const guest = await TestClient.connect(wsUrl, 'Kick Guest');
    let fresh: TestClient | null = null;
    try {
      await createLobby(host, guest, 'Kick Room');
      await startMatch(host, guest);
      await waitPlaying(host);
      const guestId = guest.id;
      const token = guest.welcome!.resumeToken!;
      const hostMark = host.mark();
      const guestMark = guest.mark();
      host.send({ type: 'roomKick', playerId: guestId });
      const kicked = await guest.waitFor('kicked', undefined, 3000, guestMark);
      expect(kicked.reason).toMatch(/removed/i);
      await guest.waitFor('room', (m) => m.room === null, 3000, guestMark);
      const snap = await host.waitFor(
        'snapshot',
        (m) => m.snapshot.players.find((p) => p.id === guestId)?.connected === false,
        3000,
        hostMark,
      );
      expect(snap.snapshot.players.find((p) => p.id === guestId)!.connected).toBe(false);

      fresh = await TestClient.connect(wsUrl, 'Kick Guest', { resumeToken: token });
      expect(fresh.welcome?.resumed).toBe(false);
      expect(fresh.id).not.toBe(guestId);
    } finally {
      if (fresh) await leaveAndClose(fresh);
      await leaveAndClose(guest);
      await leaveAndClose(host);
    }
  }, 25_000);
});
