import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import {
  CLOUD_SAVE_LIMITS,
  CLOUD_SAVE_PREFIX,
  CloudSaveStore,
  normalizeCloudCode,
} from '../server/cloudStore';
import type { ClientMessage, ServerMessage } from '../shared/types';

type CloudResult = Extract<ServerMessage, { type: 'cloudResult' }>;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bu-cloud-'));
  tempDirs.push(dir);
  return dir;
}

function sampleData(extra = 'payload'): string {
  return `${CLOUD_SAVE_PREFIX}${Buffer.from(extra, 'utf8').toString('base64url')}`;
}

class TestClient {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  id = '';
  private waiters: {
    predicate: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (e: Error) => void;
    timer: NodeJS.Timeout;
  }[] = [];
  private closed = false;

  private constructor(ws: WebSocket) {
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
        w.reject(new Error('socket closed while waiting'));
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
    const client = new TestClient(ws);
    client.send({ type: 'hello', name, color: '#4cc9f0', emblem: '▲' });
    await client.waitFor('welcome');
    return client;
  }

  get isClosed(): boolean {
    return this.closed;
  }

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  sendRaw(text: string): void {
    this.ws.send(text);
  }

  waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 4000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    const match = (m: ServerMessage): m is Extract<ServerMessage, { type: T }> =>
      m.type === type && (!predicate || predicate(m as Extract<ServerMessage, { type: T }>));
    for (const m of this.messages) {
      if (match(m)) return Promise.resolve(m);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        predicate: (m: ServerMessage) => match(m),
        resolve: (m: ServerMessage) => resolve(m as Extract<ServerMessage, { type: T }>),
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          reject(new Error(`timed out waiting for ${type}`));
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
      setTimeout(resolve, 400);
    });
  }
}

function waitForClose(ws: WebSocket, timeoutMs = 3000): Promise<number> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out waiting for close')), timeoutMs);
    ws.once('close', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

describe('CloudSaveStore', () => {
  it('generates recovery codes, loads saved data and updates an existing code', () => {
    const file = path.join(makeTempDir(), 'cloud-saves.json');
    const store = new CloudSaveStore({ filePath: file });
    const firstData = sampleData('first');
    const saved = store.save(firstData);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.code).toMatch(/^BU-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(normalizeCloudCode(saved.code.toLowerCase())).toBe(saved.code);

    const loaded = store.load(saved.code);
    expect(loaded).toMatchObject({ ok: true, code: saved.code, data: firstData });

    const secondData = sampleData('updated payload');
    const updated = store.save(secondData, saved.code.toLowerCase().replace(/-/g, ''));
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.code).toBe(saved.code);
    expect(updated.updatedAt).toBeGreaterThanOrEqual(saved.updatedAt);

    const reloaded = store.load(saved.code);
    expect(reloaded).toMatchObject({ ok: true, data: secondData, updatedAt: updated.updatedAt });
  });

  it('rejects unknown codes, invalid codes and invalid or oversized data', () => {
    const file = path.join(makeTempDir(), 'cloud-saves.json');
    const store = new CloudSaveStore({ filePath: file });
    const missing = store.save(sampleData(), 'BU-AAAA-BBBB-CCCC');
    expect(missing.ok).toBe(false);

    expect(store.save('not-a-backup-code').ok).toBe(false);
    expect(store.save(`${CLOUD_SAVE_PREFIX}${'A'.repeat(CLOUD_SAVE_LIMITS.maxDataChars)}`).ok).toBe(false);
    expect(store.save(12345).ok).toBe(false);
    expect(store.load('bad-code').ok).toBe(false);
    expect(store.load('BU-AAAA-BBBB-CCCC').ok).toBe(false);
    expect(normalizeCloudCode('BU-AAAA-BBBB-CCCO')).toBeNull(); // O is not in the code alphabet
    expect(normalizeCloudCode('BU-AAAA-BBBB-CCCC')).toBe('BU-AAAA-BBBB-CCCC');
  });

  it('persists to disk and reloads through a new store instance', () => {
    const file = path.join(makeTempDir(), 'nested', 'cloud-saves.json');
    const store = new CloudSaveStore({ filePath: file });
    const data = sampleData('persisted');
    const saved = store.save(data);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(fs.existsSync(file)).toBe(true);

    const reopened = new CloudSaveStore({ filePath: file });
    const loaded = reopened.load(saved.code);
    expect(loaded).toMatchObject({ ok: true, data, updatedAt: saved.updatedAt });
  });

  it('ignores a corrupt file and overwrites it on the next save', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'cloud-saves.json');
    fs.writeFileSync(file, '{ this is not valid json', 'utf8');
    const store = new CloudSaveStore({ filePath: file });
    expect(store.load('BU-AAAA-BBBB-CCCC').ok).toBe(false);
    const saved = store.save(sampleData('fresh'));
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version: number; entries: Record<string, unknown> };
    expect(parsed.version).toBe(1);
    expect(parsed.entries[saved.code]).toBeTruthy();
  });

  it('evicts the oldest entry when the store cap is reached', () => {
    const file = path.join(makeTempDir(), 'cloud-saves.json');
    const store = new CloudSaveStore({ filePath: file, maxEntries: 2 });
    const first = store.save(sampleData('one'));
    const second = store.save(sampleData('two'));
    const third = store.save(sampleData('three'));
    expect(first.ok && second.ok && third.ok).toBe(true);
    if (!first.ok || !second.ok || !third.ok) return;
    expect(store.load(first.code).ok).toBe(false);
    expect(store.load(second.code).ok).toBe(true);
    expect(store.load(third.code).ok).toBe(true);
  });

  it('returns a clear error when the file cannot be written', () => {
    const dir = makeTempDir();
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'file blocks directory creation', 'utf8');
    const store = new CloudSaveStore({ filePath: path.join(blocker, 'cloud-saves.json') });
    const saved = store.save(sampleData('unwritable'));
    expect(saved.ok).toBe(false);
    if (!saved.ok) expect(saved.message.length).toBeGreaterThan(0);
  });
});

describe('cloud save WebSocket flow', () => {
  let server: ServerHandle;
  let wsUrl = '';
  let wsFile = '';
  let previousEnv: string | undefined;

  beforeAll(async () => {
    previousEnv = process.env.CLOUD_SAVE_FILE;
    wsFile = path.join(makeTempDir(), 'ws-cloud-saves.json');
    process.env.CLOUD_SAVE_FILE = wsFile;
    server = await startServer(0, '127.0.0.1');
    wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  });

  afterAll(async () => {
    await server.close();
    if (previousEnv === undefined) delete process.env.CLOUD_SAVE_FILE;
    else process.env.CLOUD_SAVE_FILE = previousEnv;
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  it('saves and loads a large backup over WebSocket and persists it to the server file', async () => {
    const client = await TestClient.connect(wsUrl, 'Cloud Saver');
    try {
      const data = `${CLOUD_SAVE_PREFIX}${'A'.repeat(20_000)}`;
      client.send({ type: 'cloudSave', requestId: 'req-save-1', data });
      const saved = await client.waitFor('cloudResult', (m) => m.requestId === 'req-save-1');
      expect(saved.ok).toBe(true);
      expect(saved.action).toBe('save');
      expect(saved.code).toBeTruthy();
      const code = saved.code!;
      expect(normalizeCloudCode(code)).toBe(code);

      client.send({ type: 'cloudLoad', requestId: 'req-load-1', code });
      const loaded = await client.waitFor('cloudResult', (m) => m.requestId === 'req-load-1');
      expect(loaded).toMatchObject({ ok: true, action: 'load', code, data });
      expect(loaded.updatedAt).toBe(saved.updatedAt);

      // The file on disk is readable by a fresh instance after the request.
      const reopened = new CloudSaveStore({ filePath: wsFile });
      expect(reopened.load(code)).toMatchObject({ ok: true, data });

      // Update with the existing code.
      const updatedData = sampleData('updated via ws');
      client.send({ type: 'cloudSave', requestId: 'req-save-2', code, data: updatedData });
      const updated = await client.waitFor('cloudResult', (m) => m.requestId === 'req-save-2');
      expect(updated).toMatchObject({ ok: true, action: 'save', code });
      client.send({ type: 'cloudLoad', requestId: 'req-load-2', code });
      const loadedAgain = await client.waitFor('cloudResult', (m) => m.requestId === 'req-load-2');
      expect(loadedAgain).toMatchObject({ ok: true, data: updatedData });
    } finally {
      await client.close();
    }
  });

  it('reports unknown codes, bad request ids and oversized payloads as cloudResult errors', async () => {
    const client = await TestClient.connect(wsUrl, 'Cloud Errors');
    try {
      client.send({ type: 'cloudLoad', requestId: 'req-missing', code: 'BU-AAAA-BBBB-CCCC' });
      const missing = await client.waitFor('cloudResult', (m) => m.requestId === 'req-missing');
      expect(missing.ok).toBe(false);
      expect(missing.action).toBe('load');
      expect(missing.message).toBeTruthy();

      client.send({ type: 'cloudSave', requestId: '', data: sampleData() } as ClientMessage);
      const emptyId = await client.waitFor('cloudResult', (m) => m.requestId === '' && !m.ok);
      expect(emptyId.ok).toBe(false);

      const longId = 'r'.repeat(120);
      client.sendRaw(JSON.stringify({ type: 'cloudSave', requestId: longId, data: sampleData() }));
      const longResult = await client.waitFor('cloudResult', (m) => m.requestId === longId.slice(0, 80));
      expect(longResult.ok).toBe(false);

      const oversized = `${CLOUD_SAVE_PREFIX}${'B'.repeat(CLOUD_SAVE_LIMITS.maxDataChars)}`;
      expect(oversized.length).toBeGreaterThan(CLOUD_SAVE_LIMITS.maxDataChars);
      client.send({ type: 'cloudSave', requestId: 'req-big', data: oversized });
      const tooBig = await client.waitFor('cloudResult', (m) => m.requestId === 'req-big');
      expect(tooBig.ok).toBe(false);
      expect(tooBig.message).toMatch(/invalid|large/i);

      const stillOpen = await client.waitFor('pong', undefined, 500).catch(() => null);
      // Socket stays usable after rejected cloud requests.
      client.send({ type: 'listRooms' });
      await client.waitFor('roomList');
      expect(stillOpen === null || stillOpen.type === 'pong').toBe(true);
    } finally {
      await client.close();
    }
  });

  it('keeps the 16 KB limit for normal messages while accepting a 20 KB cloudSave frame', async () => {
    const normal = await TestClient.connect(wsUrl, 'Normal Too Big');
    try {
      const closed = waitForClose(normal.ws);
      normal.sendRaw(JSON.stringify({ type: 'listRooms', padding: 'x'.repeat(17_000) }));
      expect(await closed).toBe(1009);
    } finally {
      await normal.close();
    }

    const cloud = await TestClient.connect(wsUrl, 'Cloud Frame Size');
    try {
      const data = `${CLOUD_SAVE_PREFIX}${'C'.repeat(20_000)}`;
      cloud.send({ type: 'cloudSave', requestId: 'frame-size', data });
      const result = await cloud.waitFor('cloudResult', (m) => m.requestId === 'frame-size');
      expect(result.ok).toBe(true);
    } finally {
      await cloud.close();
    }
  }, 15_000);
});
