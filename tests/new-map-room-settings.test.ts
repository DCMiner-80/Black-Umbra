// Regression tests: picking Cinder Reach or Harbor Zero must never revert to Umbra Basin.
// Covers shared sanitize helpers, client map option helpers, and the real WebSocket room flow.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import {
  BUILTIN_MAPS,
  defaultSettingsForMode,
  getBuiltinMap,
  mapNameFor,
  resolveMap,
  sanitizeRoomSettings,
} from '../shared/maps';
import type { ClientMessage, RoomSettings, ServerMessage } from '../shared/types';
import {
  applyModeChange,
  buildMapOptions,
  mapInfoForSettings,
  mapSelectionValue,
} from '../src/app/mapChoices';

const NEW_MAPS = [
  { id: 'cinder_reach', name: 'Cinder Reach', halfSize: 92 },
  { id: 'harbor_zero', name: 'Harbor Zero', halfSize: 88 },
] as const;

describe('new map definitions', () => {
  it('lists Cinder Reach and Harbor Zero in BUILTIN_MAPS with their own geometry', () => {
    expect(BUILTIN_MAPS.map((m) => m.id)).toEqual([
      'umbra_basin',
      'citadel_nine',
      'frostline',
      'umbra_depths',
      'kestrel_airfield',
      'iron_harbor',
      'cinder_reach',
      'harbor_zero',
    ]);
    for (const expected of NEW_MAPS) {
      const map = getBuiltinMap(expected.id);
      expect(map, expected.id).toBeTruthy();
      expect(map!.id).toBe(expected.id);
      expect(map!.name).toBe(expected.name);
      expect(map!.halfSize).toBe(expected.halfSize);
      expect(map!.colliders.length).toBeGreaterThan(10);
      expect(map!.vehicles.length).toBe(10);
      expect(resolveMap(expected.id)).toBe(map);
      expect(mapNameFor(expected.id)).toBe(expected.name);
    }
    // resolveMap must not fall back to Umbra Basin for either new arena.
    expect(resolveMap('cinder_reach').id).not.toBe('umbra_basin');
    expect(resolveMap('harbor_zero').id).not.toBe('umbra_basin');
  });
});

describe('sanitizeRoomSettings keeps new maps', () => {
  it('keeps cinder_reach and harbor_zero instead of reverting to umbra_basin', () => {
    const created = sanitizeRoomSettings({ ...defaultSettingsForMode('slayer'), mapId: 'cinder_reach' });
    expect(created.mapId).toBe('cinder_reach');

    const changed = sanitizeRoomSettings({ mapId: 'harbor_zero' }, created);
    expect(changed.mapId).toBe('harbor_zero');

    const back = sanitizeRoomSettings({ ...changed, mapId: 'cinder_reach' }, changed);
    expect(back.mapId).toBe('cinder_reach');

    // Re-sending unchanged settings (like Lobby.update) must also keep the map.
    const resaved = sanitizeRoomSettings({ ...back }, back);
    expect(resaved.mapId).toBe('cinder_reach');
  });

  it('keeps a new map through a mode change and still rejects unknown map ids', () => {
    const base = sanitizeRoomSettings({ ...defaultSettingsForMode('slayer'), mapId: 'harbor_zero' });
    const ctf = sanitizeRoomSettings({ ...base, mode: 'ctf', killGoal: 3 }, base);
    expect(ctf.mode).toBe('ctf');
    expect(ctf.mapId).toBe('harbor_zero');

    const oddball = sanitizeRoomSettings({ ...ctf, mode: 'oddball', killGoal: 60 }, ctf);
    expect(oddball.mapId).toBe('harbor_zero');

    // Unknown ids fall back to Umbra Basin on purpose.
    expect(sanitizeRoomSettings({ mapId: 'not_a_registered_map' }, base).mapId).toBe('umbra_basin');
    expect(sanitizeRoomSettings({ mapId: '' }, base).mapId).toBe('umbra_basin');
  });
});

describe('client map option helpers keep new maps', () => {
  it('builds options, selection values and info for the new arenas', () => {
    const options = buildMapOptions([], null);
    for (const expected of NEW_MAPS) {
      const opt = options.find((o) => o.value === expected.id);
      expect(opt, expected.id).toBeTruthy();
      expect(opt!.label).toBe(expected.name);
      expect(opt!.mapId).toBe(expected.id);
      expect(opt!.theme).not.toBe('forge');
      expect(mapSelectionValue(expected.id, null, options)).toBe(expected.id);
      const info = mapInfoForSettings({ mapId: expected.id, customMap: null });
      expect(info.name).toBe(expected.name);
      expect(info.description.length).toBeGreaterThan(10);
    }

    // Mode changes keep the chosen arena (CustomGamesTab and Lobby both use applyModeChange).
    const harbor = sanitizeRoomSettings({ ...defaultSettingsForMode('slayer'), mapId: 'harbor_zero' });
    expect(applyModeChange(harbor, 'koth').mapId).toBe('harbor_zero');
    expect(applyModeChange(harbor, 'infection').mapId).toBe('harbor_zero');
  });
});

// ---------------------------------------------------------------------------
// Real WebSocket room flow (same server entry point as production)
// ---------------------------------------------------------------------------

class MiniClient {
  readonly messages: ServerMessage[] = [];
  private waiters: {
    predicate: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }[] = [];
  private closed = false;

  private constructor(
    readonly name: string,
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
    ws.on('close', () => {
      this.closed = true;
      for (const w of [...this.waiters]) {
        clearTimeout(w.timer);
        w.reject(new Error(`${this.name}: socket closed while waiting`));
      }
      this.waiters = [];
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
    const client = new MiniClient(name, ws);
    client.send({ type: 'hello', name, color: '#4cc9f0', emblem: '▲' });
    await client.waitFor('welcome', undefined, 4000);
    return client;
  }

  mark(): number {
    return this.messages.length;
  }

  send(msg: ClientMessage): void {
    if (this.closed) throw new Error(`${this.name}: send on closed socket`);
    this.ws.send(JSON.stringify(msg));
  }

  async waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 5000,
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

describe('WebSocket room flow keeps new maps', () => {
  it('creates, updates and starts a match on Cinder Reach and Harbor Zero', async () => {
    const host = await MiniClient.connect(wsUrl, 'NewMapHost');
    const host2 = await MiniClient.connect(wsUrl, 'NewMapHost2');
    try {
      // 1. Create a lobby on Cinder Reach with the same sanitized payload the client sends.
      const initial = sanitizeRoomSettings({
        ...defaultSettingsForMode('slayer'),
        mapId: 'cinder_reach',
        botCount: 0,
        maxPlayers: 4,
        isPrivate: true,
      });
      let mark = host.mark();
      host.send({ type: 'createRoom', name: 'New Map QA', settings: initial });
      const created = await host.waitFor(
        'room',
        (m) => m.room?.name === 'New Map QA' && m.room.status === 'lobby',
        3000,
        mark,
      );
      const roomId = created.room!.id;
      expect(created.room!.settings.mapId).toBe('cinder_reach');
      expect(created.room!.mapName).toBe('Cinder Reach');

      // 2. Lobby host switches arena to Harbor Zero (Lobby.changeMap sanitizes against current settings).
      let current: RoomSettings = created.room!.settings;
      mark = host.mark();
      host.send({
        type: 'roomUpdate',
        patch: sanitizeRoomSettings({ ...current, mapId: 'harbor_zero' }, current),
      });
      const toHarbor = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.mapId === 'harbor_zero',
        3000,
        mark,
      );
      expect(toHarbor.room!.settings.mapId).toBe('harbor_zero');
      expect(toHarbor.room!.mapName).toBe('Harbor Zero');
      expect(host.messages.slice(mark).some((m) => m.type === 'error')).toBe(false);
      current = toHarbor.room!.settings;

      // 3. Switch back to Cinder Reach while changing the mode; neither step may revert to Umbra Basin.
      mark = host.mark();
      const ctfNext = applyModeChange({ ...current, mapId: 'cinder_reach' }, 'ctf');
      host.send({
        type: 'roomUpdate',
        patch: sanitizeRoomSettings({ ...ctfNext, mode: 'ctf', killGoal: 3 }, current),
      });
      const ctf = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.mode === 'ctf' && m.room.settings.mapId === 'cinder_reach',
        3000,
        mark,
      );
      expect(ctf.room!.mapName).toBe('Cinder Reach');
      current = ctf.room!.settings;

      // 4. Select Harbor Zero and start the match: the snapshot must use Harbor Zero, not Umbra Basin.
      mark = host.mark();
      host.send({
        type: 'roomUpdate',
        patch: sanitizeRoomSettings({ ...current, mapId: 'harbor_zero' }, current),
      });
      const beforeStart = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.mapId === 'harbor_zero',
        3000,
        mark,
      );
      expect(beforeStart.room!.mapName).toBe('Harbor Zero');
      const startMark = host.mark();
      host.send({ type: 'roomStart' });
      const started = await host.waitFor('matchStart', undefined, 4000, startMark);
      expect(started.room.settings.mapId).toBe('harbor_zero');
      expect(started.room.mapName).toBe('Harbor Zero');
      expect(started.snapshot.mapId).toBe('harbor_zero');
      expect(started.snapshot.vehicles.length).toBe(getBuiltinMap('harbor_zero')!.vehicles.length);
      const kindsInRoom = new Set(started.snapshot.vehicles.map((v) => v.kind));
      expect(kindsInRoom.has('goliath'), 'Harbor Zero spawns Goliaths').toBe(true);
      expect(kindsInRoom.has('prowler'), 'Harbor Zero spawns Prowlers').toBe(true);
      expect(started.room.settings.mapId).not.toBe('umbra_basin');

      // 5. A fresh room created directly on Harbor Zero also keeps the map.
      const harborCreate = sanitizeRoomSettings({
        ...defaultSettingsForMode('slayer'),
        mapId: 'harbor_zero',
        botCount: 0,
        maxPlayers: 4,
        isPrivate: true,
      });
      const mark2 = host2.mark();
      host2.send({ type: 'createRoom', name: 'Harbor QA', settings: harborCreate });
      const second = await host2.waitFor(
        'room',
        (m) => m.room?.name === 'Harbor QA' && m.room.status === 'lobby',
        3000,
        mark2,
      );
      expect(second.room!.settings.mapId).toBe('harbor_zero');
      expect(second.room!.mapName).toBe('Harbor Zero');
    } finally {
      await Promise.allSettled([host.close(), host2.close()]);
    }
  }, 20_000);
});
