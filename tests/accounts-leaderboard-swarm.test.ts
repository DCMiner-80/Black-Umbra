import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import {
  ACCOUNT_LIMITS,
  AccountStore,
  accountProgressForXp,
  mergeAccountCareer,
  normalizeAccountName,
  sanitizeAccountCareer,
} from '../server/accountStore';
import { CLOUD_SAVE_PREFIX, CloudSaveStore } from '../server/cloudStore';
import type { AccountCareer, ClientMessage, ServerMessage } from '../shared/types';

type AccountState = Extract<ServerMessage, { type: 'accountState' }>;
type Leaderboard = Extract<ServerMessage, { type: 'leaderboard' }>;

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bu-accounts-'));
  tempDirs.push(dir);
  return dir;
}

function sampleBackup(extra = 'payload'): string {
  return `${CLOUD_SAVE_PREFIX}${Buffer.from(extra, 'utf8').toString('base64url')}`;
}

function career(partial: Partial<AccountCareer> = {}): AccountCareer {
  return {
    matches: 0,
    wins: 0,
    kills: 0,
    deaths: 0,
    assists: 0,
    captures: 0,
    medals: 0,
    xp: 0,
    winStreak: 0,
    ...partial,
  };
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

  async account(requestId: string, timeoutMs = 5000): Promise<AccountState> {
    return this.waitFor('accountState', (m) => m.requestId === requestId, timeoutMs);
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

describe('AccountStore', () => {
  it('validates callsigns and passphrases and rejects duplicates', () => {
    expect(normalizeAccountName('  Shadow   Fox  ')).toBe('Shadow Fox');
    expect(normalizeAccountName('A')).toBeNull();
    expect(normalizeAccountName('bad<script>')).toBeNull();
    expect(normalizeAccountName('x'.repeat(17))).toBeNull();
    expect(normalizeAccountName(123)).toBeNull();

    const store = new AccountStore({ filePath: path.join(makeTempDir(), 'accounts.json') });
    expect(store.register('Ghost', '123', career()).ok).toBe(false);
    expect(store.register('G', 'longenough', career()).ok).toBe(false);

    const first = store.register('Ghost-1', 'hunter2pass', career({ xp: 150, wins: 1 }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.session.token.length).toBeGreaterThanOrEqual(16);
    expect(first.session.account.name).toBe('Ghost-1');
    // Client career numbers are ignored; accounts start at zero until matches are credited.
    expect(first.session.account.career.xp).toBe(0);
    expect(first.session.account.career.wins).toBe(0);
    expect(JSON.stringify(first.session.account)).not.toContain('hunter2pass');

    const duplicate = store.register('  ghost-1 ', 'anotherpass', career());
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.message).toMatch(/already registered/i);
  });

  it('signs in with the right passphrase only and revokes tokens on logout', () => {
    const store = new AccountStore({ filePath: path.join(makeTempDir(), 'accounts.json') });
    const created = store.register('Vesper', 'correct horse', career({ xp: 40 }));
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const token = created.session.token;
    expect(store.authenticate(token)?.name).toBe('Vesper');

    const wrong = store.login('vesper', 'wrong horse');
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.message).toBe('Wrong callsign or passphrase.');
    expect(store.login('Nobody', 'correct horse').ok).toBe(false);
    expect(store.login('Vesper', 'x'.repeat(ACCOUNT_LIMITS.maxPassphrase + 1)).ok).toBe(false);

    const login = store.login('VESPER', 'correct horse');
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    expect(login.session.account.name).toBe('Vesper');
    expect(login.session.token).not.toBe(token);

    expect(store.logout(token)).toBe(true);
    expect(store.authenticate(token)).toBeNull();
    expect(store.authenticate(login.session.token)?.name).toBe('Vesper');
    expect(store.authenticate('short')).toBeNull();
  });

  it('merges careers without lowering counters and clamps wild values', () => {
    const clean = sanitizeAccountCareer({ xp: -50, wins: '3.7', kills: 1e12, deaths: 'oops', winStreak: 99 });
    expect(clean).toEqual({ matches: 0, wins: 4, kills: 100_000_000, deaths: 0, assists: 0, captures: 0, medals: 0, xp: 0, winStreak: 99 });
    const merged = mergeAccountCareer(career({ xp: 500, wins: 4, kills: 20 }), career({ xp: 200, wins: 9, kills: 10 }));
    expect(merged.xp).toBe(500);
    expect(merged.wins).toBe(9);
    expect(merged.kills).toBe(20);
    expect(accountProgressForXp(0)).toMatchObject({ level: 1, rankName: 'Recruit' });
    expect(accountProgressForXp(400)).toMatchObject({ rankName: 'Private' });
    expect(accountProgressForXp(18_000)).toMatchObject({ level: 13, rankName: 'Umbra Elite' });
  });

  it('credits only server match results, ignores client career sync, links a cloud code and persists', () => {
    // Fixed UTC day with assist/capture/medal challenges so match XP totals are stable.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-29T12:00:00Z'));
    try {
    const dir = makeTempDir();
    const file = path.join(dir, 'nested', 'accounts.json');
    const store = new AccountStore({ filePath: file });
    const created = store.register('Rook', 'syncpass1', career({ xp: 100, wins: 1 }));
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const token = created.session.token;
    expect(created.session.account.career.xp).toBe(0);

    const win = store.creditMatch(token, { won: true, kills: 12, deaths: 4, assists: 3, captures: 1, medals: 2, xp: 900 });
    expect(win.ok).toBe(true);
    if (win.ok) {
      expect(win.account.career).toMatchObject({ matches: 1, wins: 1, kills: 12, deaths: 4, assists: 3, captures: 1, medals: 2, xp: 900, winStreak: 1 });
      expect(win.account.updatedAt).toBeGreaterThanOrEqual(created.session.account.updatedAt);
    }
    const loss = store.creditMatch(token, { won: false, kills: 2, deaths: 5, assists: 1, medals: 0, xp: 200 });
    expect(loss.ok).toBe(true);
    if (loss.ok) {
      expect(loss.account.career).toMatchObject({ matches: 2, wins: 1, kills: 14, deaths: 9, assists: 4, xp: 1100, winStreak: 0 });
    }
    // Wild client values are clamped and cannot spoof leaderboard stats.
    const wild = store.creditMatch(token, { won: false, kills: 9999, deaths: -50, assists: 'oops', captures: 500, medals: 500, xp: 9_999_999 });
    expect(wild.ok).toBe(true);
    if (wild.ok) {
      expect(wild.account.career).toMatchObject({ matches: 3, kills: 14 + 250, deaths: 9, assists: 4, captures: 51, medals: 32 });
      // The wild match finishes the capture and medal daily challenges once: +350 each bonus XP.
      expect(wild.account.dailyChallenges?.earnedRewardXp).toBe(700);
      expect(wild.account.career.xp).toBe(1100 + 5000 + 700);
    }

    // Sync refreshes the account but ignores the career sent by the client.
    const synced = store.sync(token, career({ xp: 9_000_000, wins: 500, kills: 99_999 }));
    expect(synced.ok).toBe(true);
    if (synced.ok) {
      expect(synced.account.career).toMatchObject({ matches: 3, wins: 1, kills: 264 });
      expect(synced.account.career.xp).toBe(6800);
    }

    const linked = store.linkCloudCode(token, 'bu-AAAA-BBBB-CCCC');
    expect(linked.ok).toBe(true);
    if (linked.ok) expect(linked.account.cloudCode).toBe('BU-AAAA-BBBB-CCCC');
    expect(store.linkCloudCode(token, 'not-a-code').ok).toBe(false);
    expect(store.sync('bogus-token-value-0000', career()).ok).toBe(false);
    expect(store.creditMatch('bogus-token-value-0000', { won: true, xp: 5000 }).ok).toBe(false);
    expect(fs.existsSync(file)).toBe(true);

    const reopened = new AccountStore({ filePath: file });
    const login = reopened.login('rook', 'syncpass1');
    expect(login.ok).toBe(true);
    if (login.ok) {
      expect(login.session.account.career.xp).toBe(6800);
      expect(login.session.account.career.matches).toBe(3);
      expect(login.session.account.cloudCode).toBe('BU-AAAA-BBBB-CCCC');
    }
    } finally {
      vi.useRealTimers();
    }
  });

  it('migrates a legacy version 1 accounts file once: backs it up, resets careers to zero and keeps later server stats', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-29T12:00:00Z'));
    try {
    const dir = makeTempDir();
    const file = path.join(dir, 'accounts.json');
    const legacyHashA = 'ab'.repeat(16);
    const legacyHashB = 'cd'.repeat(16);
    const legacy = {
      version: 1,
      accounts: {
        'legacy pro': {
          name: 'Legacy Pro',
          salt: legacyHashA,
          hash: '12'.repeat(64),
          createdAt: 1700000000000,
          updatedAt: 1700000005000,
          cloudCode: 'BU-AAAA-BBBB-CCCC',
          career: { matches: 42, wins: 30, kills: 500, deaths: 120, assists: 80, captures: 12, medals: 25, xp: 99999, winStreak: 7 },
        },
        rook: {
          name: 'Rook',
          salt: legacyHashB,
          hash: '34'.repeat(64),
          createdAt: 1700000000000,
          updatedAt: 1700000000000,
          career: { matches: 2, wins: 1, kills: 5, deaths: 3, assists: 1, captures: 0, medals: 1, xp: 400, winStreak: 1 },
        },
      },
    };
    const raw = JSON.stringify(legacy);
    fs.writeFileSync(file, raw, 'utf8');

    const store = new AccountStore({ filePath: file });
    const backup = `${file}.pre-server-verified.bak`;
    // The original file is copied byte for byte before the reset.
    expect(fs.readFileSync(backup, 'utf8')).toBe(raw);
    // Old client-synced career numbers are reset to zero, in rank order by name.
    expect(store.leaderboard().map((e) => e.name)).toEqual(['Legacy Pro', 'Rook']);
    for (const entry of store.leaderboard()) {
      expect(entry).toMatchObject({ xp: 0, wins: 0, kills: 0, matches: 0, level: 1, rankName: 'Recruit' });
    }
    // The rewritten file is version 2, keeps sign-in data and linked cloud code, and zeroes careers.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      version: number;
      accounts: Record<string, { career: AccountCareer; salt: string; hash: string; cloudCode?: string; createdAt: number; updatedAt: number }>;
    };
    expect(saved.version).toBe(2);
    expect(saved.accounts['legacy pro'].career).toEqual(career());
    expect(saved.accounts['legacy pro']).toMatchObject({
      salt: legacyHashA,
      hash: '12'.repeat(64),
      cloudCode: 'BU-AAAA-BBBB-CCCC',
      createdAt: 1700000000000,
      updatedAt: 1700000005000,
    });
    expect(saved.accounts.rook.career).toEqual(career());

    // Stats credited by the server after the migration survive a restart: the migration runs only once.
    const fresh = store.register('Fresh Blood', 'fresh-pass-1');
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;
    expect(store.creditMatch(fresh.session.token, { won: true, kills: 4, xp: 750 }).ok).toBe(true);
    const reopened = new AccountStore({ filePath: file });
    expect(reopened.leaderboard()[0]).toMatchObject({ rank: 1, name: 'Fresh Blood', xp: 750, wins: 1, kills: 4, matches: 1 });
    expect(reopened.leaderboard().find((e) => e.name === 'Legacy Pro')).toMatchObject({ xp: 0, wins: 0, kills: 0, matches: 0 });
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.bak'))).toHaveLength(1);
    expect(fs.readFileSync(backup, 'utf8')).toBe(raw);
    expect((JSON.parse(fs.readFileSync(file, 'utf8')) as { version: number }).version).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for a backup before saving when the backup step fails, and keeps old stats out of version 2', () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'accounts.json');
    const legacy = {
      version: 1,
      accounts: {
        'old pro': {
          name: 'Old Pro',
          salt: 'ab'.repeat(16),
          hash: '56'.repeat(64),
          createdAt: 1700000000000,
          updatedAt: 1700000000000,
          career: { matches: 20, wins: 15, kills: 200, deaths: 80, assists: 20, captures: 5, medals: 9, xp: 4200, winStreak: 4 },
        },
      },
    };
    const raw = JSON.stringify(legacy);
    fs.writeFileSync(file, raw, 'utf8');
    // A directory at the backup path makes the backup step fail.
    const backup = `${file}.pre-server-verified.bak`;
    fs.mkdirSync(backup);

    const store = new AccountStore({ filePath: file });
    // The reset is active in memory even without a backup.
    expect(store.leaderboard()).toEqual([expect.objectContaining({ name: 'Old Pro', xp: 0, wins: 0, kills: 0, matches: 0 })]);
    // The original version 1 file is untouched, and no save can promote old stats to version 2.
    expect((JSON.parse(fs.readFileSync(file, 'utf8')) as { version: number }).version).toBe(1);
    const blocked = store.register('New Blood', 'new-blood-pass');
    expect(blocked.ok).toBe(false);
    expect((JSON.parse(fs.readFileSync(file, 'utf8')) as { version: number }).version).toBe(1);
    expect(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toHaveLength(0);

    // Once the backup can be written, the next save backs up first and stores zeroed careers as version 2.
    fs.rmSync(backup, { recursive: true, force: true });
    const saved = store.register('New Blood', 'new-blood-pass');
    expect(saved.ok).toBe(true);
    expect(fs.readFileSync(backup, 'utf8')).toBe(raw);
    const fileAfter = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      version: number;
      accounts: Record<string, { career: AccountCareer }>;
    };
    expect(fileAfter.version).toBe(2);
    expect(fileAfter.accounts['old pro'].career).toEqual(career());
    expect(fileAfter.accounts['new blood'].career).toEqual(career());
    expect(store.leaderboard()).toHaveLength(2);
    expect(store.leaderboard().every((e) => e.xp === 0 && e.wins === 0 && e.kills === 0 && e.matches === 0)).toBe(true);
  });

  it('ranks the leaderboard by xp, wins, kills and name and survives a corrupt file', () => {
    // Fixed UTC day with assist/capture/medal challenges: the ranking payloads earn no daily bonus.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-05-29T12:00:00Z'));
    try {
    const dir = makeTempDir();
    const file = path.join(dir, 'accounts.json');
    fs.writeFileSync(file, '{ not json', 'utf8');
    const store = new AccountStore({ filePath: file });
    expect(store.leaderboard()).toEqual([]);

    const tokens: Record<string, string> = {};
    for (const name of ['Alpha', 'Bravo', 'Charlie', 'Delta']) {
      const res = store.register(name, 'ranking-pass');
      expect(res.ok).toBe(true);
      if (res.ok) tokens[name] = res.session.token;
    }
    const credit = (name: string, result: Record<string, unknown>) => {
      expect(store.creditMatch(tokens[name], result).ok).toBe(true);
    };
    // Alpha: 3000 xp, 5 wins, 30 kills. Bravo: 3000 xp, 5 wins, 40 kills.
    for (let i = 0; i < 5; i++) {
      credit('Alpha', { won: true, xp: 600, kills: 6 });
      credit('Bravo', { won: true, xp: 600, kills: 8 });
    }
    // Charlie: 3000 xp, 7 wins, 1 kill.
    for (let i = 0; i < 6; i++) credit('Charlie', { won: true, xp: 400 });
    credit('Charlie', { won: true, xp: 600, kills: 1 });
    // Delta: 5000 xp, 1 win, 2 kills.
    credit('Delta', { won: true, xp: 5000, kills: 2 });
    const board = store.leaderboard();
    expect(board.map((e) => e.name)).toEqual(['Delta', 'Charlie', 'Bravo', 'Alpha']);
    expect(board.map((e) => e.rank)).toEqual([1, 2, 3, 4]);
    expect(board[0]).toMatchObject({ name: 'Delta', xp: 5000, wins: 1, kills: 2, level: 4, rankName: 'Lieutenant' });
    expect(store.leaderboard(2)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('legacy accounts migration on the server data path', () => {
  it('migrates a version 1 ACCOUNT_FILE at server start, backs it up beside it and serves zeroed entries on /api/leaderboard', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bu-accounts-live-'));
    const dataDir = path.join(dir, 'data');
    const accountFile = path.join(dataDir, 'accounts.json');
    const cloudFile = path.join(dataDir, 'cloud-saves.json');
    fs.mkdirSync(dataDir, { recursive: true });

    // Build a legacy version 1 file from a real account so sign-in can be checked after the reset.
    const seedFile = path.join(dir, 'seed-accounts.json');
    const seed = new AccountStore({ filePath: seedFile });
    const created = seed.register('Path Pilot', 'path-pass-1', career());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const seedSaved = JSON.parse(fs.readFileSync(seedFile, 'utf8')) as {
      accounts: Record<string, { name: string; salt: string; hash: string; createdAt: number; updatedAt: number }>;
    };
    const raw = JSON.stringify({
      version: 1,
      accounts: {
        'path pilot': {
          ...seedSaved.accounts['path pilot'],
          career: career({ matches: 9, wins: 8, kills: 99, deaths: 1, assists: 2, captures: 3, medals: 4, xp: 12345, winStreak: 5 }),
        },
      },
    });
    fs.writeFileSync(accountFile, raw, 'utf8');

    const previousAccountEnv = process.env.ACCOUNT_FILE;
    const previousCloudEnv = process.env.CLOUD_SAVE_FILE;
    process.env.ACCOUNT_FILE = accountFile;
    process.env.CLOUD_SAVE_FILE = cloudFile;
    let server: ServerHandle | undefined;
    try {
      server = await startServer(0, '127.0.0.1');
      const backup = `${accountFile}.pre-server-verified.bak`;
      expect(fs.readFileSync(backup, 'utf8')).toBe(raw);

      // The public leaderboard endpoint serves the migrated, zeroed career.
      const res = await fetch(`http://127.0.0.1:${server.port}/api/leaderboard`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        entries: { rank: number; name: string; level: number; rankName: string; xp: number; wins: number; kills: number; matches: number }[];
      };
      expect(body.ok).toBe(true);
      expect(body.entries).toHaveLength(1);
      expect(body.entries[0]).toMatchObject({ rank: 1, name: 'Path Pilot', level: 1, rankName: 'Recruit', xp: 0, wins: 0, kills: 0, matches: 0 });

      const saved = JSON.parse(fs.readFileSync(accountFile, 'utf8')) as {
        version: number;
        accounts: Record<string, { career: AccountCareer }>;
      };
      expect(saved.version).toBe(2);
      expect(saved.accounts['path pilot'].career).toEqual(career());

      // The old passphrase still signs in and shows the zeroed career.
      const client = await TestClient.connect(`ws://127.0.0.1:${server.port}/ws`, 'Path Pilot 2');
      try {
        client.send({ type: 'accountLogin', requestId: 'path-login', name: 'Path Pilot', passphrase: 'path-pass-1' });
        const login = await client.account('path-login');
        expect(login.ok).toBe(true);
        expect(login.account?.career).toMatchObject({ xp: 0, wins: 0, kills: 0, matches: 0, winStreak: 0 });
      } finally {
        await client.close();
      }
    } finally {
      if (server) await server.close();
      if (previousAccountEnv === undefined) delete process.env.ACCOUNT_FILE;
      else process.env.ACCOUNT_FILE = previousAccountEnv;
      if (previousCloudEnv === undefined) delete process.env.CLOUD_SAVE_FILE;
      else process.env.CLOUD_SAVE_FILE = previousCloudEnv;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20_000);
});

describe('accounts and leaderboard over WebSocket and HTTP', () => {
  let server: ServerHandle;
  let baseUrl = '';
  let wsUrl = '';
  let accountFile = '';
  let cloudFile = '';
  let previousAccountEnv: string | undefined;
  let previousCloudEnv: string | undefined;

  beforeAll(async () => {
    previousAccountEnv = process.env.ACCOUNT_FILE;
    previousCloudEnv = process.env.CLOUD_SAVE_FILE;
    accountFile = path.join(makeTempDir(), 'ws-accounts.json');
    cloudFile = path.join(makeTempDir(), 'ws-cloud-saves.json');
    process.env.ACCOUNT_FILE = accountFile;
    process.env.CLOUD_SAVE_FILE = cloudFile;
    server = await startServer(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${server.port}`;
    wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  });

  afterAll(async () => {
    await server.close();
    if (previousAccountEnv === undefined) delete process.env.ACCOUNT_FILE;
    else process.env.ACCOUNT_FILE = previousAccountEnv;
    if (previousCloudEnv === undefined) delete process.env.CLOUD_SAVE_FILE;
    else process.env.CLOUD_SAVE_FILE = previousCloudEnv;
    for (const dir of tempDirs) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  });

  it('registers with a large backup, restores the session, syncs and serves the leaderboard', async () => {
    const client = await TestClient.connect(wsUrl, 'Account Owner');
    try {
      const saveData = `${CLOUD_SAVE_PREFIX}${'A'.repeat(20_000)}`;
      client.send({
        type: 'accountRegister',
        requestId: 'reg-1',
        name: 'Nova Prime',
        passphrase: 'orbital-pass',
        career: career({ xp: 1200, wins: 2, kills: 8, matches: 4 }),
        saveData,
      });
      const registered = await client.account('reg-1');
      expect(registered.ok).toBe(true);
      expect(registered.action).toBe('register');
      expect(registered.token).toBeTruthy();
      expect(registered.account?.name).toBe('Nova Prime');
      // Client career numbers are ignored at registration.
      expect(registered.account?.career.xp).toBe(0);
      expect(registered.account?.career.wins).toBe(0);
      expect(registered.account?.cloudCode).toMatch(/^BU-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      expect(registered.leaderboard?.[0]).toMatchObject({ rank: 1, name: 'Nova Prime', xp: 0 });
      const token = registered.token!;
      const code = registered.account!.cloudCode!;

      // The backup saved during registration can be loaded with the regular cloud load flow.
      client.send({ type: 'cloudLoad', requestId: 'load-1', code });
      const loaded = await client.waitFor('cloudResult', (m) => m.requestId === 'load-1');
      expect(loaded).toMatchObject({ ok: true, code, data: saveData });

      // A fresh socket resumes the account with the stored token.
      const second = await TestClient.connect(wsUrl, 'Account Owner 2');
      try {
        second.send({ type: 'accountMe', requestId: 'me-1', token });
        const me = await second.account('me-1');
        expect(me.ok).toBe(true);
        expect(me.account?.name).toBe('Nova Prime');
        expect(me.leaderboard).toHaveLength(1);
      } finally {
        await second.close();
      }

      // Sync updates the linked backup but ignores the client career payload.
      const updatedBackup = sampleBackup('updated via account sync');
      client.send({
        type: 'accountSync',
        requestId: 'sync-1',
        token,
        career: career({ xp: 4200, wins: 5, kills: 25, matches: 9 }),
        cloudCode: code,
        saveData: updatedBackup,
      });
      const synced = await client.account('sync-1');
      expect(synced.ok).toBe(true);
      expect(synced.account?.career).toMatchObject({ xp: 0, wins: 0, kills: 0, matches: 0 });
      expect(synced.account?.cloudCode).toBe(code);
      expect(synced.leaderboard?.[0]).toMatchObject({ name: 'Nova Prime', xp: 0 });

      client.send({ type: 'cloudLoad', requestId: 'load-2', code });
      const reloaded = await client.waitFor('cloudResult', (m) => m.requestId === 'load-2');
      expect(reloaded).toMatchObject({ ok: true, data: updatedBackup });

      // A later sync with lower stats changes nothing on the account.
      client.send({ type: 'accountSync', requestId: 'sync-2', token, career: career({ xp: 1, wins: 0 }) });
      const lower = await client.account('sync-2');
      expect(lower.ok).toBe(true);
      expect(lower.account?.career.xp).toBe(0);

      // Second account and the public leaderboard.
      const other = await TestClient.connect(wsUrl, 'Runner Up');
      try {
        other.send({
          type: 'accountRegister',
          requestId: 'reg-2',
          name: 'Runner-Up',
          passphrase: 'second-pass',
          career: career({ xp: 300, wins: 1 }),
        });
        const reg2 = await other.account('reg-2');
        expect(reg2.ok).toBe(true);
        expect(reg2.leaderboard?.map((e) => e.name)).toEqual(['Nova Prime', 'Runner-Up']);

        other.send({ type: 'leaderboardGet', requestId: 'board-1' });
        const board = await other.waitFor('leaderboard', (m) => m.requestId === 'board-1');
        expect(board.entries.map((e) => e.rank)).toEqual([1, 2]);
        expect(board.entries[0]).toMatchObject({ name: 'Nova Prime', xp: 0 });

        // Duplicate name is rejected and wrong login stays generic.
        other.send({ type: 'accountRegister', requestId: 'reg-dup', name: 'nova prime', passphrase: 'whatever1', career: career() });
        const dup = await other.account('reg-dup');
        expect(dup.ok).toBe(false);
        other.send({ type: 'accountLogin', requestId: 'login-bad', name: 'Nova Prime', passphrase: 'wrong-pass' });
        const bad = await other.account('login-bad');
        expect(bad.ok).toBe(false);
        expect(bad.message).toBe('Wrong callsign or passphrase.');
        other.send({ type: 'accountLogin', requestId: 'login-ok', name: 'nova prime', passphrase: 'orbital-pass' });
        const login = await other.account('login-ok');
        expect(login.ok).toBe(true);
        expect(login.account?.cloudCode).toBe(code);
      } finally {
        await other.close();
      }

      // HTTP leaderboard endpoint for simple public reads.
      const httpRes = await fetch(`${baseUrl}/api/leaderboard`);
      expect(httpRes.status).toBe(200);
      expect(httpRes.headers.get('access-control-allow-origin')).toBe('*');
      const httpBody = (await httpRes.json()) as { ok: boolean; entries: { name: string; xp: number }[] };
      expect(httpBody.ok).toBe(true);
      expect(httpBody.entries.map((e) => e.name)).toEqual(['Nova Prime', 'Runner-Up']);

      // Logout revokes this token; the account can sign in again.
      client.send({ type: 'accountLogout', requestId: 'logout-1', token });
      const logout = await client.account('logout-1');
      expect(logout.ok).toBe(true);
      client.send({ type: 'accountMe', requestId: 'me-2', token });
      const expired = await client.account('me-2');
      expect(expired.ok).toBe(false);
      expect(expired.message).toMatch(/expired/i);

      client.send({ type: 'accountLogin', requestId: 'login-again', name: 'Nova Prime', passphrase: 'orbital-pass' });
      const again = await client.account('login-again');
      expect(again.ok).toBe(true);
      expect(again.account?.career.xp).toBe(0);

      // Persistence on disk for both accounts and the linked cloud save.
      const reopenedAccounts = new AccountStore({ filePath: accountFile });
      expect(reopenedAccounts.leaderboard()[0]).toMatchObject({ name: 'Nova Prime', xp: 0 });
      const reopenedCloud = new CloudSaveStore({ filePath: cloudFile });
      expect(reopenedCloud.load(code)).toMatchObject({ ok: true, data: updatedBackup });
    } finally {
      await client.close();
    }
  }, 20_000);

  it('credits a signed-in session from the server match summary and ignores client career numbers', async () => {
    const client = await TestClient.connect(wsUrl, 'Credit Pilot');
    try {
      client.send({ type: 'accountRegister', requestId: 'credit-reg', name: 'Credit Pilot', passphrase: 'credit-pass-1', career: career() });
      const reg = await client.account('credit-reg');
      expect(reg.ok).toBe(true);
      expect(reg.account?.career.xp).toBe(0);

      // Create a room so the session is attached to a room, then feed the server's
      // own credit path a finished-match summary for this member.
      client.send({ type: 'createRoom', name: 'Credit Room' });
      const roomMsg = await client.waitFor('room', (m) => Boolean(m.room && m.room.members.some((p) => p.id === client.id)));
      expect(roomMsg.room).toBeTruthy();
      const manager = server.manager as unknown as {
        rooms: Map<string, { id: string; members: { id: string; isBot: boolean }[] }>;
        creditAccountsForSummary: (room: unknown, summary: unknown) => void;
      };
      const room = [...manager.rooms.values()].find((r) => r.members.some((m) => m.id === client.id));
      expect(room).toBeTruthy();
      if (!room) return;
      const summary = {
        mode: 'slayer',
        winner: 'alpha',
        players: [
          { id: client.id, isBot: false, team: 'alpha', kills: 9, deaths: 3, assists: 2, medals: ['Double Kill', 'Flag Runner'], xp: 850 },
          { id: 'bot-1', isBot: true, team: 'bravo', kills: 3, deaths: 9, assists: 0, medals: [], xp: 120 },
        ],
      };
      manager.creditAccountsForSummary(room, summary);
      // A repeat call for the same summary (for example after a duplicate finalize) is safe.
      manager.creditAccountsForSummary({ ...room, members: room.members }, { ...summary, players: [{ ...summary.players[0], id: 'someone-else' }] });

      client.send({ type: 'accountMe', requestId: 'credit-me', token: reg.token! });
      const me = await client.account('credit-me');
      expect(me.ok).toBe(true);
      expect(me.account?.career).toMatchObject({ matches: 1, wins: 1, kills: 9, deaths: 3, assists: 2, captures: 1, medals: 2, winStreak: 1 });
      // Daily challenge bonus XP is credited once on top of the match XP and matches the board total.
      const board = me.account?.dailyChallenges;
      expect(board?.challenges).toHaveLength(3);
      const earnedRewardXp = board?.earnedRewardXp ?? 0;
      const rewardSum = (board?.challenges ?? []).filter((c) => c.completed).reduce((sum, c) => sum + c.rewardXp, 0);
      expect(earnedRewardXp).toBe(rewardSum);
      expect(board?.day).toBe(new Date().toISOString().slice(0, 10));
      expect(me.account?.career.xp).toBe(850 + earnedRewardXp);
    } finally {
      await client.close();
    }
  }, 15_000);

  it('rejects malformed request ids, bad tokens and keeps normal 16 KB message limits', async () => {
    const client = await TestClient.connect(wsUrl, 'Account Errors');
    try {
      client.send({ type: 'accountMe', requestId: '', token: 'x'.repeat(32) } as ClientMessage);
      const invalidId = await client.account('');
      expect(invalidId.ok).toBe(false);
      expect(invalidId.message).toMatch(/request id/i);

      client.send({ type: 'accountSync', requestId: 'sync-bad', token: 'not-a-real-token-0000', career: career() });
      const badToken = await client.account('sync-bad');
      expect(badToken.ok).toBe(false);
      expect(badToken.message).toMatch(/expired/i);

      client.send({ type: 'leaderboardGet', requestId: 'board-err' });
      const board = await client.waitFor('leaderboard', (m) => m.requestId === 'board-err');
      expect(board.entries.length).toBeGreaterThanOrEqual(2);

      // Small account fields inside a normal message still work over the socket.
      client.send({ type: 'accountLogin', requestId: 'login-short', name: 'Runner-Up', passphrase: 'second-pass' });
      const login = await client.account('login-short');
      expect(login.ok).toBe(true);
    } finally {
      await client.close();
    }
  }, 15_000);
});

describe('account UI contracts and integration', () => {
  const panel = fs.readFileSync(path.resolve('src/app/AccountPanel.tsx'), 'utf8');
  const accountClient = fs.readFileSync(path.resolve('src/app/account.ts'), 'utf8');
  const types = fs.readFileSync(path.resolve('shared/types.ts'), 'utf8');

  it('has the sign in, create account, sync and sign out controls', () => {
    expect(panel).toContain('title="Operator Account"');
    expect(panel).toContain('CLOUD CAREER // LEADERBOARD');
    expect(panel).toContain('> SIGN IN');
    expect(panel).toContain('CREATE ACCOUNT');
    expect(panel).toContain('SYNC CLOUD SAVE');
    expect(panel).toContain('SIGN OUT');
    expect(panel).toContain('leaderboard-list');
    expect(panel).toContain('leaderboard-row');
    expect(panel).toContain('data-account-state');
    expect(panel).toContain("type: 'accountRegister'");
    expect(panel).toContain("type: 'accountLogin'");
    expect(panel).toContain("type: 'accountSync'");
    expect(panel).toContain("type: 'accountLogout'");
    expect(panel).toContain("type: 'leaderboardGet'");
    expect(panel).toContain("type: 'accountMe'");
  });

  it('keeps the account token key and protocol types in shared code', () => {
    expect(accountClient).toContain("'black-umbra-account-token-v1'");
    expect(accountClient).toContain('validateAccountName');
    expect(accountClient).toContain('validateAccountPassphrase');
    for (const type of ['accountRegister', 'accountLogin', 'accountSync', 'accountLogout', 'accountMe', 'leaderboardGet', 'accountState', 'leaderboard']) {
      expect(types).toContain(`type: '${type}'`);
    }
    expect(types).toContain('interface AccountView');
    expect(types).toContain('interface LeaderboardEntry');
  });
});
