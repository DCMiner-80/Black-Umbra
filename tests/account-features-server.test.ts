import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer, type ServerHandle } from '../server/index';
import { AccountStore } from '../server/accountStore';
import { dailyChallengeDefinitions, dayKeyForTime, resetsAtForTime } from '../shared/challenges';
import type { AccountCareer, ClientMessage, ServerMessage } from '../shared/types';

type AccountState = Extract<ServerMessage, { type: 'accountState' }>;

const CODE_CHAR = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_CODE_PATTERN = new RegExp(`^RC-[${CODE_CHAR}]{4}-[${CODE_CHAR}]{4}-[${CODE_CHAR}]{4}$`);

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bu-account-features-'));
  tempDirs.push(dir);
  return dir;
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

const BIG_WIN = { won: true, kills: 25, deaths: 0, assists: 15, captures: 5, medals: 12, xp: 5000 };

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

  send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  async account(requestId: string, timeoutMs = 8000): Promise<AccountState> {
    return this.waitFor('accountState', (m) => m.requestId === requestId, timeoutMs);
  }

  waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (m: Extract<ServerMessage, { type: T }>) => boolean,
    timeoutMs = 5000,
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

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
  }
});

describe('AccountStore daily challenges', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows today\'s three challenges and pays each bonus once into career XP', () => {
    const file = path.join(makeTempDir(), 'accounts.json');
    const store = new AccountStore({ filePath: file });
    const reg = store.register('Daily Ace', 'daily-pass-1');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    const today = dayKeyForTime(Date.now());
    expect(today).toBe('2026-12-29');
    const defs = dailyChallengeDefinitions(today);
    const totalReward = defs.reduce((sum, def) => sum + def.rewardXp, 0);

    const fresh = store.authenticate(token);
    expect(fresh?.dailyChallenges).toMatchObject({
      day: today,
      resetsAt: resetsAtForTime(Date.now()),
      completedCount: 0,
      totalRewardXp: totalReward,
      earnedRewardXp: 0,
    });
    expect(fresh?.dailyChallenges?.challenges.map((c) => c.id)).toEqual(defs.map((d) => d.id));
    expect(fresh?.dailyChallenges?.challenges.every((c) => c.progress === 0 && !c.completed)).toBe(true);

    // Four big winning matches finish every possible template (max target 4 matches).
    let last: AccountCareer | null = null;
    for (let i = 0; i < 4; i += 1) {
      const credited = store.creditMatch(token, BIG_WIN);
      expect(credited.ok).toBe(true);
      if (!credited.ok) return;
      last = credited.account.career;
    }
    expect(last?.matches).toBe(4);
    expect(last?.wins).toBe(4);
    expect(last?.xp).toBe(4 * 5000 + totalReward);
    const afterFour = store.authenticate(token);
    expect(afterFour?.dailyChallenges?.completedCount).toBe(3);
    expect(afterFour?.dailyChallenges?.earnedRewardXp).toBe(totalReward);
    expect(afterFour?.dailyChallenges?.challenges.every((c) => c.completed && c.progress === c.target)).toBe(true);

    // A fifth finished match adds normal match XP only; completed bonuses never pay twice.
    const fifth = store.creditMatch(token, BIG_WIN);
    expect(fifth.ok).toBe(true);
    if (fifth.ok) {
      expect(fifth.account.career.xp).toBe(5 * 5000 + totalReward);
      expect(fifth.account.dailyChallenges?.earnedRewardXp).toBe(totalReward);
    }
    expect(store.leaderboard()[0]).toMatchObject({ name: 'Daily Ace', xp: 5 * 5000 + totalReward });

    // Saved progress and bonus XP survive a reload.
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      accounts: Record<string, { daily?: { day: string; completed: string[]; bonusXpAwarded: number } }>;
    };
    expect(saved.accounts['daily ace'].daily?.day).toBe(today);
    expect(saved.accounts['daily ace'].daily?.completed).toHaveLength(3);
    expect(saved.accounts['daily ace'].daily?.bonusXpAwarded).toBe(totalReward);

    const reopened = new AccountStore({ filePath: file });
    const login = reopened.login('Daily Ace', 'daily-pass-1');
    expect(login.ok).toBe(true);
    if (login.ok) {
      expect(login.session.account.career.xp).toBe(5 * 5000 + totalReward);
      expect(login.session.account.dailyChallenges?.completedCount).toBe(3);
      expect(login.session.account.dailyChallenges?.earnedRewardXp).toBe(totalReward);
    }
  });

  it('resets progress on a new UTC day and ignores a stale saved day', () => {
    const file = path.join(makeTempDir(), 'accounts.json');
    const store = new AccountStore({ filePath: file });
    const reg = store.register('Rollover', 'roll-pass-1');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    for (let i = 0; i < 4; i += 1) {
      expect(store.creditMatch(token, BIG_WIN).ok).toBe(true);
    }
    const oldDay = store.authenticate(token);
    const oldXp = oldDay?.career.xp ?? 0;
    const oldReward = dailyChallengeDefinitions('2026-12-29').reduce((sum, def) => sum + def.rewardXp, 0);
    expect(oldDay?.dailyChallenges?.completedCount).toBe(3);
    expect(oldXp).toBe(4 * 5000 + oldReward);

    vi.setSystemTime(new Date('2026-12-30T00:00:00.000Z'));
    const nextDefs = dailyChallengeDefinitions('2026-12-30');
    const nextReward = nextDefs.reduce((sum, def) => sum + def.rewardXp, 0);

    // A reload after midnight drops yesterday's day and shows the new day at zero.
    const reopened = new AccountStore({ filePath: file });
    const login = reopened.login('Rollover', 'roll-pass-1');
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    expect(login.session.account.dailyChallenges).toMatchObject({
      day: '2026-12-30',
      completedCount: 0,
      earnedRewardXp: 0,
    });
    expect(login.session.account.dailyChallenges?.challenges.every((c) => c.progress === 0)).toBe(true);
    const newToken = login.session.token;

    // A small losing match cannot finish the 2026-12-30 goals (win, 5 medals, 10 kills).
    const small = reopened.creditMatch(newToken, {
      won: false,
      kills: 1,
      deaths: 1,
      assists: 0,
      captures: 0,
      medals: 0,
      xp: 100,
    });
    expect(small.ok).toBe(true);
    if (!small.ok) return;
    expect(small.account.career.xp).toBe(oldXp + 100);
    expect(small.account.dailyChallenges?.day).toBe('2026-12-30');
    expect(small.account.dailyChallenges?.completedCount).toBe(0);
    expect(small.account.dailyChallenges?.challenges.find((c) => c.metric === 'kills')?.progress).toBe(1);

    // A big win on the new day completes the new day's goals and pays the new bonus once.
    const big = reopened.creditMatch(newToken, BIG_WIN);
    expect(big.ok).toBe(true);
    if (big.ok) {
      expect(big.account.dailyChallenges?.completedCount).toBe(3);
      expect(big.account.dailyChallenges?.earnedRewardXp).toBe(nextReward);
      expect(big.account.career.xp).toBe(oldXp + 100 + 5000 + nextReward);
    }
  });

  it('drops malformed or stale daily data from disk without failing the load', () => {
    const file = path.join(makeTempDir(), 'accounts.json');
    const store = new AccountStore({ filePath: file });
    const reg = store.register('Messy Load', 'messy-pass-1');
    expect(reg.ok).toBe(true);

    type RawFile = { accounts: Record<string, { daily?: unknown }> };
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as RawFile;
    saved.accounts['messy load'].daily = {
      day: '1999-01-01',
      progress: { 'kills-10': 99 },
      completed: ['kills-10'],
      bonusXpAwarded: 9999,
    };
    fs.writeFileSync(file, JSON.stringify(saved), 'utf8');
    const stale = new AccountStore({ filePath: file });
    const staleLogin = stale.login('Messy Load', 'messy-pass-1');
    expect(staleLogin.ok).toBe(true);
    if (staleLogin.ok) {
      expect(staleLogin.session.account.dailyChallenges?.day).toBe('2026-12-29');
      expect(staleLogin.session.account.dailyChallenges?.completedCount).toBe(0);
      expect(staleLogin.session.account.dailyChallenges?.challenges.every((c) => c.progress === 0)).toBe(true);
    }

    const savedAgain = JSON.parse(fs.readFileSync(file, 'utf8')) as RawFile;
    savedAgain.accounts['messy load'].daily = 'garbage';
    fs.writeFileSync(file, JSON.stringify(savedAgain), 'utf8');
    const malformed = new AccountStore({ filePath: file });
    const malformedLogin = malformed.login('Messy Load', 'messy-pass-1');
    expect(malformedLogin.ok).toBe(true);
    if (malformedLogin.ok) {
      expect(malformedLogin.session.account.dailyChallenges?.day).toBe('2026-12-29');
      expect(malformedLogin.session.account.dailyChallenges?.completedCount).toBe(0);
    }
  });

  it('restores career and daily progress if saving a credited match fails', () => {
    const file = path.join(makeTempDir(), 'accounts.json');
    const store = new AccountStore({ filePath: file });
    const reg = store.register('Rollback Daily', 'rollback-pass-1');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    const defs = dailyChallengeDefinitions('2026-12-29');
    const reward = defs.reduce((sum, def) => sum + def.rewardXp, 0);

    // Replace the accounts file with a directory so persist() cannot rename over it.
    fs.rmSync(file, { force: true });
    fs.mkdirSync(file);
    const failed = store.creditMatch(token, BIG_WIN);
    expect(failed).toEqual({ ok: false, message: 'Accounts are temporarily unavailable. Try again.' });
    const rolledBack = store.authenticate(token);
    expect(rolledBack?.career).toEqual(career());
    expect(rolledBack?.dailyChallenges?.completedCount).toBe(0);
    expect(rolledBack?.dailyChallenges?.challenges.every((c) => c.progress === 0)).toBe(true);

    // Once saving works again, the bonus is paid exactly once.
    fs.rmSync(file, { recursive: true, force: true });
    const ok = store.creditMatch(token, BIG_WIN);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.account.career.xp).toBe(5000 + reward);
      expect(ok.account.dailyChallenges?.completedCount).toBe(3);
    }
  });
});

describe('account recovery and daily challenges over WebSocket', () => {
  let server: ServerHandle;
  let wsUrl = '';
  let accountFile = '';
  let cloudFile = '';
  let previousAccountEnv: string | undefined;
  let previousCloudEnv: string | undefined;
  let tempDir = '';

  beforeAll(async () => {
    tempDir = makeTempDir();
    accountFile = path.join(tempDir, 'accounts.json');
    cloudFile = path.join(tempDir, 'cloud-saves.json');
    previousAccountEnv = process.env.ACCOUNT_FILE;
    previousCloudEnv = process.env.CLOUD_SAVE_FILE;
    process.env.ACCOUNT_FILE = accountFile;
    process.env.CLOUD_SAVE_FILE = cloudFile;
    server = await startServer(0, '127.0.0.1');
    wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  });

  afterAll(async () => {
    if (server) await server.close();
    if (previousAccountEnv === undefined) delete process.env.ACCOUNT_FILE;
    else process.env.ACCOUNT_FILE = previousAccountEnv;
    if (previousCloudEnv === undefined) delete process.env.CLOUD_SAVE_FILE;
    else process.env.CLOUD_SAVE_FILE = previousCloudEnv;
  });

  it('supports recovery codes, passphrase change, account recovery and daily challenge views', async () => {
    const today = dayKeyForTime(Date.now());
    const one = await TestClient.connect(wsUrl, 'Flow One');
    const two = await TestClient.connect(wsUrl, 'Flow Two');
    const three = await TestClient.connect(wsUrl, 'Flow Three');
    try {
      one.send({
        type: 'accountRegister',
        requestId: 'flow-reg',
        name: 'Recovery Ace',
        passphrase: 'first-pass-123',
        career: career(),
      });
      const reg = await one.account('flow-reg');
      expect(reg.ok).toBe(true);
      expect(reg.action).toBe('register');
      const token = reg.token;
      expect(typeof token).toBe('string');
      if (!token) return;
      expect(reg.account?.recoveryCodesRemaining).toBe(0);
      expect(reg.account?.dailyChallenges).toMatchObject({ day: today, completedCount: 0 });
      expect(reg.account?.dailyChallenges?.challenges).toHaveLength(3);

      // Generating codes needs the current passphrase; a wrong one makes no codes.
      one.send({
        type: 'accountGenerateRecoveryCodes',
        requestId: 'flow-gen-bad',
        token,
        currentPassphrase: 'wrong-pass-000',
      });
      const badGen = await one.account('flow-gen-bad');
      expect(badGen.ok).toBe(false);
      expect(badGen.action).toBe('recoveryCodes');
      expect(badGen.message).toBe('Current passphrase is wrong.');
      expect(badGen.recoveryCodes).toBeUndefined();
      one.send({ type: 'accountMe', requestId: 'flow-gen-none', token });
      expect((await one.account('flow-gen-none')).account?.recoveryCodesRemaining).toBe(0);

      one.send({
        type: 'accountGenerateRecoveryCodes',
        requestId: 'flow-gen',
        token,
        currentPassphrase: 'first-pass-123',
      });
      const generated = await one.account('flow-gen');
      expect(generated.ok).toBe(true);
      expect(generated.action).toBe('recoveryCodes');
      expect(generated.account?.recoveryCodesRemaining).toBe(8);
      const codes = generated.recoveryCodes ?? [];
      expect(codes).toHaveLength(8);
      expect(new Set(codes).size).toBe(8);
      for (const code of codes) expect(code).toMatch(RECOVERY_CODE_PATTERN);

      // Only hashes are stored on disk, never plain recovery codes.
      const savedText = fs.readFileSync(accountFile, 'utf8');
      expect(savedText).not.toContain('RC-');
      for (const code of codes) {
        expect(savedText).not.toContain(code.replace(/-/g, '').replace(/^RC/, ''));
      }

      // A second device signs in with the original passphrase.
      two.send({ type: 'accountLogin', requestId: 'flow-login-2', name: 'Recovery Ace', passphrase: 'first-pass-123' });
      const loginTwo = await two.account('flow-login-2');
      expect(loginTwo.ok).toBe(true);
      const tokenTwo = loginTwo.token;
      expect(typeof tokenTwo).toBe('string');
      if (!tokenTwo) return;

      // Wrong current passphrase is rejected and keeps the session alive.
      one.send({
        type: 'accountChangePassphrase',
        requestId: 'flow-change-bad',
        token,
        currentPassphrase: 'wrong-pass-000',
        newPassphrase: 'second-pass-456',
      });
      const badChange = await one.account('flow-change-bad');
      expect(badChange.ok).toBe(false);
      expect(badChange.action).toBe('changePassphrase');
      expect(badChange.message).toMatch(/wrong/i);
      one.send({ type: 'accountMe', requestId: 'flow-me-still', token });
      expect((await one.account('flow-me-still')).ok).toBe(true);

      // A good change returns a new token and signs out every other session.
      one.send({
        type: 'accountChangePassphrase',
        requestId: 'flow-change',
        token,
        currentPassphrase: 'first-pass-123',
        newPassphrase: 'second-pass-456',
      });
      const changed = await one.account('flow-change');
      expect(changed.ok).toBe(true);
      expect(changed.action).toBe('changePassphrase');
      expect(changed.token).toBeTruthy();
      expect(changed.token).not.toBe(token);
      expect(changed.account?.name).toBe('Recovery Ace');
      expect(changed.account?.recoveryCodesRemaining).toBe(8);
      expect(Array.isArray(changed.leaderboard)).toBe(true);
      const changedToken = changed.token;
      if (!changedToken) return;

      two.send({ type: 'accountMe', requestId: 'flow-old-token-2', token: tokenTwo });
      expect((await two.account('flow-old-token-2')).ok).toBe(false);
      one.send({ type: 'accountMe', requestId: 'flow-old-token-1', token });
      expect((await one.account('flow-old-token-1')).ok).toBe(false);
      one.send({ type: 'accountMe', requestId: 'flow-new-token', token: changedToken });
      expect((await one.account('flow-new-token')).ok).toBe(true);

      two.send({ type: 'accountLogin', requestId: 'flow-login-old-pass', name: 'Recovery Ace', passphrase: 'first-pass-123' });
      const oldPass = await two.account('flow-login-old-pass');
      expect(oldPass.ok).toBe(false);
      expect(oldPass.message).toBe('Wrong callsign or passphrase.');

      two.send({ type: 'accountLogin', requestId: 'flow-login-new-pass', name: 'Recovery Ace', passphrase: 'second-pass-456' });
      const newPass = await two.account('flow-login-new-pass');
      expect(newPass.ok).toBe(true);
      const tokenAfterChange = newPass.token;
      expect(typeof tokenAfterChange).toBe('string');
      if (!tokenAfterChange) return;

      // A forgotten passphrase is reset with one saved code; the code is consumed.
      three.send({
        type: 'accountRecover',
        requestId: 'flow-recover',
        name: 'Recovery Ace',
        recoveryCode: codes[0],
        newPassphrase: 'third-pass-789',
      });
      const recovered = await three.account('flow-recover');
      expect(recovered.ok).toBe(true);
      expect(recovered.action).toBe('recover');
      expect(recovered.token).toBeTruthy();
      expect(recovered.account?.recoveryCodesRemaining).toBe(7);
      expect(recovered.account?.dailyChallenges?.day).toBe(today);
      expect(recovered.account?.dailyChallenges?.challenges).toHaveLength(3);
      const recoveredToken = recovered.token;
      if (!recoveredToken) return;

      // Recovery signs out every existing session and changes the passphrase.
      one.send({ type: 'accountMe', requestId: 'flow-revoked-1', token: changedToken });
      expect((await one.account('flow-revoked-1')).ok).toBe(false);
      two.send({ type: 'accountMe', requestId: 'flow-revoked-2', token: tokenAfterChange });
      expect((await two.account('flow-revoked-2')).ok).toBe(false);
      two.send({ type: 'accountLogin', requestId: 'flow-login-mid-pass', name: 'Recovery Ace', passphrase: 'second-pass-456' });
      expect((await two.account('flow-login-mid-pass')).ok).toBe(false);
      two.send({ type: 'accountLogin', requestId: 'flow-login-third', name: 'Recovery Ace', passphrase: 'third-pass-789' });
      expect((await two.account('flow-login-third')).ok).toBe(true);

      // The same code cannot be used twice.
      three.send({
        type: 'accountRecover',
        requestId: 'flow-recover-reuse',
        name: 'Recovery Ace',
        recoveryCode: codes[0],
        newPassphrase: 'fourth-pass-000',
      });
      const reused = await three.account('flow-recover-reuse');
      expect(reused.ok).toBe(false);
      expect(reused.action).toBe('recover');
      expect(reused.message).toBe('Wrong callsign or recovery code.');

      // Another code still works, even typed in lowercase with spaces instead of dashes.
      const variant = codes[1].replace(/-/g, ' ').toLowerCase();
      three.send({
        type: 'accountRecover',
        requestId: 'flow-recover-2',
        name: 'Recovery Ace',
        recoveryCode: variant,
        newPassphrase: 'fourth-pass-000',
      });
      const recoveredAgain = await three.account('flow-recover-2');
      expect(recoveredAgain.ok).toBe(true);
      expect(recoveredAgain.action).toBe('recover');
      expect(recoveredAgain.account?.recoveryCodesRemaining).toBe(6);

      two.send({ type: 'accountLogin', requestId: 'flow-login-fourth', name: 'Recovery Ace', passphrase: 'fourth-pass-000' });
      expect((await two.account('flow-login-fourth')).ok).toBe(true);
      two.send({ type: 'accountLogin', requestId: 'flow-login-old-third', name: 'Recovery Ace', passphrase: 'third-pass-789' });
      expect((await two.account('flow-login-old-third')).ok).toBe(false);

      // Remaining count persists on disk.
      const persisted = JSON.parse(fs.readFileSync(accountFile, 'utf8')) as {
        accounts: Record<string, { recoveryCodes?: unknown[] }>;
      };
      expect(persisted.accounts['recovery ace'].recoveryCodes).toHaveLength(6);
    } finally {
      await one.close();
      await two.close();
      await three.close();
    }
  }, 30_000);

  it('throttles repeated wrong current passphrases on passphrase change and code generation', async () => {
    const client = await TestClient.connect(wsUrl, 'Throttle Two');
    try {
      client.send({
        type: 'accountRegister',
        requestId: 'throttle-reg',
        name: 'Throttle Account',
        passphrase: 'right-pass-123',
        career: career(),
      });
      const reg = await client.account('throttle-reg');
      expect(reg.ok).toBe(true);
      const token = reg.token;
      expect(typeof token).toBe('string');
      if (!token) return;
      for (let i = 0; i < 10; i += 1) {
        client.send({
          type: 'accountChangePassphrase',
          requestId: `throttle-change-${i}`,
          token,
          currentPassphrase: `wrong-pass-${i}`,
          newPassphrase: 'new-pass-456',
        });
        const res = await client.account(`throttle-change-${i}`);
        expect(res.ok).toBe(false);
        expect(res.message).toBe('Current passphrase is wrong.');
      }
      client.send({
        type: 'accountChangePassphrase',
        requestId: 'throttle-change-10',
        token,
        currentPassphrase: 'right-pass-123',
        newPassphrase: 'new-pass-456',
      });
      const blockedChange = await client.account('throttle-change-10');
      expect(blockedChange.ok).toBe(false);
      expect(blockedChange.message).toBe('Too many account attempts. Wait a moment and try again.');

      // The same limiter blocks code generation while the session is over the limit.
      client.send({
        type: 'accountGenerateRecoveryCodes',
        requestId: 'throttle-gen',
        token,
        currentPassphrase: 'right-pass-123',
      });
      const blockedGen = await client.account('throttle-gen');
      expect(blockedGen.ok).toBe(false);
      expect(blockedGen.message).toBe('Too many account attempts. Wait a moment and try again.');
      expect(blockedGen.recoveryCodes).toBeUndefined();
    } finally {
      await client.close();
    }
  }, 20_000);

  it('throttles repeated failed recovery attempts per session', async () => {
    const client = await TestClient.connect(wsUrl, 'Throttle One');
    try {
      for (let i = 0; i < 10; i += 1) {
        client.send({
          type: 'accountRecover',
          requestId: `throttle-${i}`,
          name: 'No Such Pilot',
          recoveryCode: 'RC-AAAA-AAAA-AAAA',
          newPassphrase: 'whatever-pass',
        });
        const res = await client.account(`throttle-${i}`);
        expect(res.ok).toBe(false);
        expect(res.message).toBe('Wrong callsign or recovery code.');
      }
      client.send({
        type: 'accountRecover',
        requestId: 'throttle-10',
        name: 'No Such Pilot',
        recoveryCode: 'RC-AAAA-AAAA-AAAA',
        newPassphrase: 'whatever-pass',
      });
      const blocked = await client.account('throttle-10');
      expect(blocked.ok).toBe(false);
      expect(blocked.message).toBe('Too many account attempts. Wait a moment and try again.');
    } finally {
      await client.close();
    }
  }, 20_000);
});
