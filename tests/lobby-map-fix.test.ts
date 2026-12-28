// Regression tests: arena picks must never revert when a host enters a lobby
// or changes another setting right after picking a new map.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import {
  defaultSettingsForMode,
  sanitizeRoomSettings,
} from '../shared/maps';
import {
  applyModeChange,
  buildMapOptions,
  mapSelectionValue,
} from '../src/app/mapChoices';
import type { ClientMessage, RoomSettings, ServerMessage } from '../shared/types';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('lobby sends only changed room settings', () => {
  it('Lobby sends minimal roomUpdate patches instead of stale whole-settings copies', () => {
    const lobby = read('src/app/Lobby.tsx');
    // A full settings copy built from a stale render can resend an old mapId
    // right after the host picks a new arena. Only changed fields may be sent.
    expect(lobby).not.toContain('sanitizeRoomSettings({ ...settings');
    expect(lobby).toContain("onSend({ type: 'roomUpdate', patch });");
    expect(lobby).toContain("onSend({ type: 'roomUpdate', patch: { mode: nextMode } });");
    expect(lobby).toContain("patch: { mapId: option.mapId, customMap: option.customMap },");
    expect(lobby).toContain('if (!option || value === mapValue) return;');
  });

  it('does not import the whole-settings helpers it no longer uses', () => {
    const lobby = read('src/app/Lobby.tsx');
    expect(lobby).not.toContain("import { sanitizeRoomSettings } from '../../shared/maps';");
    expect(lobby).not.toMatch(/import\s*\{[^}]*applyModeChange/);
  });

  it('CustomGamesTab derives the arena select value from the settings it submits', () => {
    const tab = read('src/app/CustomGamesTab.tsx');
    expect(tab).toContain('const mapValue = mapSelectionValue(settings.mapId, settings.customMap, mapOptions);');
    expect(tab).not.toContain('setMapValue');
    expect(tab).not.toContain("useState('umbra_basin')");
    // Mode changes keep the current arena; create submits the sanitized settings.
    expect(tab).toContain('setSettings((prev) => applyModeChange(prev, mode));');
    expect(tab).toContain('const clean = sanitizeRoomSettings(settings);');
    expect(tab).toContain('patch({ mapId: opt.mapId, customMap: opt.customMap });');
  });

  it('server-side sanitize keeps a new map when a minimal patch changes another field', () => {
    const cinder = sanitizeRoomSettings({ ...defaultSettingsForMode('slayer'), mapId: 'cinder_reach' });
    const harbor = sanitizeRoomSettings(cinder, cinder);
    expect(harbor.mapId).toBe('cinder_reach');

    const minPatch = sanitizeRoomSettings({ botCount: 3 }, harbor);
    expect(minPatch.mapId).toBe('cinder_reach');
    expect(minPatch.botCount).toBe(3);

    const mapPatch = sanitizeRoomSettings({ mapId: 'harbor_zero', customMap: null }, minPatch);
    expect(mapPatch.mapId).toBe('harbor_zero');

    const modePatch = sanitizeRoomSettings({ mode: 'ctf' }, mapPatch);
    expect(modePatch.mode).toBe('ctf');
    expect(modePatch.mapId).toBe('harbor_zero');
    expect(modePatch.killGoal).toBe(3);
  });

  it('create flow keeps a new map through every mode change', () => {
    const options = buildMapOptions([], null);
    for (const mapId of ['cinder_reach', 'harbor_zero']) {
      let settings: RoomSettings = sanitizeRoomSettings({ ...defaultSettingsForMode('slayer'), mapId });
      for (const mode of ['ctf', 'koth', 'oddball', 'infection', 'slayer'] as const) {
        settings = applyModeChange(settings, mode);
        expect(settings.mapId, `${mapId} after ${mode}`).toBe(mapId);
        expect(mapSelectionValue(settings.mapId, settings.customMap, options)).toBe(mapId);
        const clean = sanitizeRoomSettings(settings);
        expect(clean.mapId, `${mapId} submit after ${mode}`).toBe(mapId);
      }
    }
  });
});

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

describe('WebSocket lobby flow with minimal patches keeps new maps', () => {
  it('keeps Cinder Reach and Harbor Zero across fast map, bot, mode and start updates', async () => {
    const host = await MiniClient.connect(wsUrl, 'LobbyMapHost');
    try {
      const initial = sanitizeRoomSettings({
        ...defaultSettingsForMode('slayer'),
        mapId: 'cinder_reach',
        botCount: 0,
        maxPlayers: 4,
        isPrivate: true,
      });
      let mark = host.mark();
      host.send({ type: 'createRoom', name: 'Lobby Map Fix', settings: initial });
      const created = await host.waitFor(
        'room',
        (m) => m.room?.name === 'Lobby Map Fix' && m.room.status === 'lobby',
        3000,
        mark,
      );
      const roomId = created.room!.id;
      expect(created.room!.settings.mapId).toBe('cinder_reach');
      expect(created.room!.mapName).toBe('Cinder Reach');

      // 1. Lobby.changeMap: only mapId/customMap go out. Pick Harbor Zero.
      mark = host.mark();
      host.send({ type: 'roomUpdate', patch: { mapId: 'harbor_zero', customMap: null } });
      const harbor = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.mapId === 'harbor_zero',
        3000,
        mark,
      );
      expect(harbor.room!.mapName).toBe('Harbor Zero');

      // 2. A bot-count patch sent before the client sees the new room state
      // must not resend the old arena. Server merges it into Harbor Zero.
      mark = host.mark();
      host.send({ type: 'roomUpdate', patch: { botCount: 2 } });
      const bots = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.botCount === 2,
        3000,
        mark,
      );
      expect(bots.room!.settings.mapId).toBe('harbor_zero');
      expect(bots.room!.mapName).toBe('Harbor Zero');

      // 3. Lobby.changeMode: only mode goes out; server applies defaults and keeps the arena.
      mark = host.mark();
      host.send({ type: 'roomUpdate', patch: { mode: 'ctf' } });
      const ctf = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.mode === 'ctf',
        3000,
        mark,
      );
      expect(ctf.room!.settings.mapId).toBe('harbor_zero');
      expect(ctf.room!.mapName).toBe('Harbor Zero');
      expect(ctf.room!.settings.killGoal).toBe(3);

      // 4. Switch arena again and update an unrelated number field.
      mark = host.mark();
      host.send({ type: 'roomUpdate', patch: { mapId: 'cinder_reach', customMap: null } });
      await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.mapId === 'cinder_reach',
        3000,
        mark,
      );
      mark = host.mark();
      host.send({ type: 'roomUpdate', patch: { killGoal: 4 } });
      const goal = await host.waitFor(
        'room',
        (m) => m.room?.id === roomId && m.room.settings.killGoal === 4,
        3000,
        mark,
      );
      expect(goal.room!.settings.mapId).toBe('cinder_reach');
      expect(goal.room!.mapName).toBe('Cinder Reach');

      // 5. Start the match: it must use Cinder Reach, not Umbra Basin.
      mark = host.mark();
      host.send({ type: 'roomStart' });
      const started = await host.waitFor('matchStart', undefined, 4000, mark);
      expect(started.room.settings.mapId).toBe('cinder_reach');
      expect(started.room.mapName).toBe('Cinder Reach');
      expect(started.snapshot.mapId).toBe('cinder_reach');
      expect(host.messages.slice(mark).some((m) => m.type === 'error')).toBe(false);
    } finally {
      await host.close();
    }
  }, 12000);
});
