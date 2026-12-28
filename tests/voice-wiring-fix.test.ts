// Regression tests for voice wiring between the app UI and the game server.
// Covers the larger voice signalling frame budget, same-room relay, payload
// validation, flood control, presence broadcasts and stale presence pruning.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import { defaultSettingsForMode } from '../shared/maps';
import type { ClientMessage, ServerMessage } from '../shared/types';

const ROOT = process.cwd();
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function bigOffer(sdpLength: number) {
  return {
    __umbraVoice: 1,
    kind: 'offer',
    sdp: { type: 'offer', sdp: `v=0\r\n${'a'.repeat(sdpLength)}` },
  };
}

class MiniClient {
  readonly messages: ServerMessage[] = [];
  closeCode: number | null = null;
  private waiters: {
    predicate: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }[] = [];
  private closeWaiters: ((code: number) => void)[] = [];
  private closed = false;

  private constructor(
    readonly name: string,
    readonly id: string,
    private readonly ws: WebSocket,
  ) {
    ws.on('message', (data) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(data)) as ServerMessage;
      } catch {
        return;
      }
      this.messages.push(msg);
      for (const w of [...this.waiters]) {
        if (w.predicate(msg)) {
          clearTimeout(w.timer);
          this.waiters = this.waiters.filter((x) => x !== w);
          w.resolve(msg);
        }
      }
    });
    ws.on('close', (code) => {
      this.closed = true;
      this.closeCode = code;
      for (const w of [...this.waiters]) {
        clearTimeout(w.timer);
        w.reject(new Error(`${this.name}: socket closed while waiting`));
      }
      this.waiters = [];
      for (const resolve of this.closeWaiters.splice(0)) resolve(code);
    });
  }

  static async connect(url: string, name: string): Promise<MiniClient> {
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
    ws.send(JSON.stringify({ type: 'hello', name, color: '#4cc9f0', emblem: '▲' } satisfies ClientMessage));
    const welcome = await new Promise<Extract<ServerMessage, { type: 'welcome' }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('welcome timeout')), 4000);
      const onMessage = (data: unknown) => {
        try {
          const msg = JSON.parse(String(data)) as ServerMessage;
          if (msg.type === 'welcome') {
            clearTimeout(timer);
            ws.off('message', onMessage);
            resolve(msg);
          }
        } catch {
          // Ignore.
        }
      };
      ws.on('message', onMessage);
    });
    const client = new MiniClient(name, welcome.id, ws);
    client.messages.push(welcome);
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
    if (this.closed) throw new Error(`${this.name}: send on closed socket`);
    this.ws.send(text);
  }

  async waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 4000,
    from = 0,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const matches = (m: ServerMessage): m is Extract<ServerMessage, { type: T }> => {
      if (m.type !== type) return false;
      if (!predicate) return true;
      return predicate(m as Extract<ServerMessage, { type: T }>);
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
          const types = this.messages.slice(from).map((m) => m.type);
          reject(new Error(`${this.name}: timed out waiting for "${type}". Saw: ${types.slice(-12).join(', ')}`));
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  waitForClose(timeoutMs = 3000): Promise<number> {
    if (this.closed) return Promise.resolve(this.closeCode ?? 1005);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${this.name}: socket did not close`)), timeoutMs);
      this.closeWaiters.push((code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    await new Promise<void>((resolve) => {
      this.ws.once('close', () => resolve());
      this.ws.close();
      setTimeout(resolve, 300).unref();
    });
  }
}

let server: ServerHandle;
let wsUrl = '';

beforeAll(async () => {
  server = await startServer(0, '127.0.0.1');
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
});

afterAll(async () => {
  await server?.close();
});

async function makeRoom(host: MiniClient, name = 'Voice Room'): Promise<string> {
  const mark = host.mark();
  host.send({
    type: 'createRoom',
    name,
    settings: {
      ...defaultSettingsForMode('slayer'),
      botCount: 0,
      maxPlayers: 4,
      isPrivate: true,
    },
  });
  const room = await host.waitFor('room', undefined, 4000, mark);
  if (!room.room) throw new Error('room was not created');
  return room.room.code;
}

async function joinRoom(guest: MiniClient, code: string): Promise<void> {
  const mark = guest.mark();
  guest.send({ type: 'joinRoom', code });
  await guest.waitFor('room', (m) => m.room !== null, 4000, mark);
}

async function pairInRoom(prefix: string): Promise<{ host: MiniClient; guest: MiniClient }> {
  const host = await MiniClient.connect(wsUrl, `${prefix}Host`);
  const guest = await MiniClient.connect(wsUrl, `${prefix}Guest`);
  const code = await makeRoom(host, `${prefix} Room`);
  await joinRoom(guest, code);
  return { host, guest };
}

describe('voice signalling relay', () => {
  it('relays a WebRTC offer larger than the 16 KB normal message cap', async () => {
    const { host, guest } = await pairInRoom('BigOffer');
    try {
      const offer = bigOffer(18_000);
      const frameLength = JSON.stringify({ type: 'voiceSignal', to: guest.id, data: offer }).length;
      expect(frameLength).toBeGreaterThan(16_384);
      expect(frameLength).toBeLessThan(49_152);

      const mark = guest.mark();
      host.send({ type: 'voiceSignal', to: guest.id, data: offer });
      const relayed = await guest.waitFor('voiceSignal', undefined, 4000, mark);
      expect(relayed.from).toBe(host.id);
      expect(relayed.data).toEqual(offer);
      expect(guest.closeCode).toBeNull();
      expect(host.closeCode).toBeNull();
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('keeps the 16 KB cap for non-voice messages', async () => {
    const big = await MiniClient.connect(wsUrl, 'TooLargeChat');
    try {
      const mark = big.mark();
      big.send({ type: 'roomChat', text: 'x'.repeat(17_000) });
      const code = await big.waitForClose(3000);
      expect(code).toBe(1009);
      expect(big.messages.slice(mark).some((m) => m.type === 'chat')).toBe(false);
    } finally {
      await big.close();
    }
  });

  it('drops voice signals across rooms, from outside a room, to self/bots, and invalid payloads', async () => {
    const { host, guest } = await pairInRoom('RoomOne');
    const otherHost = await MiniClient.connect(wsUrl, 'OtherRoomHost');
    const loner = await MiniClient.connect(wsUrl, 'NoRoom');
    try {
      const otherCode = await makeRoom(otherHost, 'Other Room');
      expect(otherCode).not.toBe('');

      const guestMark = guest.mark();
      const otherMark = otherHost.mark();

      // Another room must not receive the signal.
      host.send({ type: 'voiceSignal', to: otherHost.id, data: bigOffer(100) });
      // A session outside any room must not send voice signals.
      loner.send({ type: 'voiceSignal', to: guest.id, data: bigOffer(100) });
      // Self and missing targets are dropped.
      host.send({ type: 'voiceSignal', to: host.id, data: bigOffer(100) });
      host.send({ type: 'voiceSignal', to: 'p-missing-player', data: bigOffer(100) });
      // Non-object payloads never reach the peer.
      host.send({ type: 'voiceSignal', to: guest.id, data: null });
      host.send({ type: 'voiceSignal', to: guest.id, data: 'not-an-object' });
      host.send({ type: 'voiceSignal', to: guest.id, data: ['not', 'an', 'object'] });
      await sleep(250);

      expect(otherHost.messages.slice(otherMark).some((m) => m.type === 'voiceSignal')).toBe(false);
      expect(guest.messages.slice(guestMark).some((m) => m.type === 'voiceSignal')).toBe(false);

      // The host socket is still healthy and relays a valid same-room signal.
      host.send({ type: 'voiceSignal', to: guest.id, data: bigOffer(120) });
      const ok = await guest.waitFor('voiceSignal', undefined, 3000, guestMark);
      expect(ok.from).toBe(host.id);
      expect(host.closeCode).toBeNull();
    } finally {
      await host.close();
      await guest.close();
      await otherHost.close();
      await loner.close();
    }
  });

  it('caps a voice signalling flood without closing the socket', async () => {
    const { host, guest } = await pairInRoom('Flood');
    try {
      const mark = guest.mark();
      for (let i = 0; i < 240; i++) {
        host.send({ type: 'voiceSignal', to: guest.id, data: bigOffer(60) });
      }
      await sleep(500);
      const received = guest.messages.slice(mark).filter((m) => m.type === 'voiceSignal').length;
      expect(received).toBeGreaterThan(0);
      expect(received).toBeLessThanOrEqual(200);
      expect(host.closeCode).toBeNull();
      expect(guest.closeCode).toBeNull();
    } finally {
      await host.close();
      await guest.close();
    }
  });
});

describe('voice presence wiring', () => {
  it('sends the full member list and fresh presence when a player joins', async () => {
    const host = await MiniClient.connect(wsUrl, 'PresenceHost');
    const guest = await MiniClient.connect(wsUrl, 'PresenceGuest');
    try {
      const code = await makeRoom(host, 'Presence Room');
      // Host turns voice on before the guest joins.
      const hostMark = host.mark();
      host.send({ type: 'voicePresence', muted: false, speaking: false });
      const own = await host.waitFor('voicePresence', (m) => m.presence.playerId === host.id, 3000, hostMark);
      expect(own.presence.muted).toBe(false);
      expect(own.members).toEqual([host.id]);

      // The guest joining receives the host's existing presence and the roster.
      const guestMark = guest.mark();
      guest.send({ type: 'joinRoom', code });
      const hostPresenceForGuest = await guest.waitFor(
        'voicePresence',
        (m) => m.presence.playerId === host.id,
        3000,
        guestMark,
      );
      expect(hostPresenceForGuest.presence.muted).toBe(false);
      expect(hostPresenceForGuest.members).toEqual(expect.arrayContaining([host.id, guest.id]));
      expect(hostPresenceForGuest.members.length).toBe(2);

      // Guest presence reaches the host.
      const hostPresenceMark = host.mark();
      guest.send({ type: 'voicePresence', muted: false, speaking: true });
      const guestPresence = await host.waitFor(
        'voicePresence',
        (m) => m.presence.playerId === guest.id && m.presence.speaking,
        3000,
        hostPresenceMark,
      );
      expect(guestPresence.presence.muted).toBe(false);
      expect(guestPresence.members).toEqual(expect.arrayContaining([host.id, guest.id]));

      // Muted players are never reported as speaking.
      const mutedMark = host.mark();
      guest.send({ type: 'voicePresence', muted: true, speaking: true });
      const mutedPresence = await host.waitFor(
        'voicePresence',
        (m) => m.presence.playerId === guest.id && m.presence.muted,
        3000,
        mutedMark,
      );
      expect(mutedPresence.presence.speaking).toBe(false);

      // When the guest leaves, the next presence roster no longer includes them,
      // which lets the app prune stale "speaking" entries.
      const leaveMark = host.mark();
      guest.send({ type: 'leaveRoom' });
      const afterLeave = await host.waitFor(
        'voicePresence',
        (m) => m.presence.playerId === host.id && !m.members.includes(guest.id),
        3000,
        leaveMark,
      );
      expect(afterLeave.members).toEqual([host.id]);
    } finally {
      await host.close();
      await guest.close();
    }
  });

  it('ignores voice presence before a player is in a room', async () => {
    const loner = await MiniClient.connect(wsUrl, 'PresenceLoner');
    try {
      const mark = loner.mark();
      loner.send({ type: 'voicePresence', muted: false, speaking: true });
      await sleep(150);
      expect(loner.messages.slice(mark).some((m) => m.type === 'voicePresence')).toBe(false);
      expect(loner.closeCode).toBeNull();
    } finally {
      await loner.close();
    }
  });
});

describe('app voice wiring guards', () => {
  it('prunes stale presence by the server member list and drops signals outside a room', () => {
    const app = readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
    expect(app).toContain('function pruneVoicePresence');
    expect(app).toContain('pruneVoicePresence(prev, new Set(members))');
    expect(app).toContain("if (!roomRef.current) break;");
    expect(app).toContain('presence.playerId.length === 0');
    expect(app).toContain('Array.isArray(message.members)');
  });
});
