import { afterAll, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AccountStore } from '../server/accountStore';
import {
  RECOVERY_CODE_COUNT,
  displayRecoveryCode,
  generateRecoveryCodes,
  normalizeRecoveryCode,
  validStoredRecoveryCode,
  verifyRecoveryCode,
  type StoredRecoveryCode,
} from '../server/recovery';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bu-recovery-'));
  tempDirs.push(dir);
  return dir;
}

function makeStore(): { dir: string; file: string; store: AccountStore } {
  const dir = makeTempDir();
  const file = path.join(dir, 'accounts.json');
  return { dir, file, store: new AccountStore({ filePath: file }) };
}

function readFileJson(file: string): {
  version: number;
  accounts: Record<string, { recoveryCodes?: unknown; salt: string; hash: string; updatedAt?: number }>;
} {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function bodyOf(code: string): string {
  return code.replace(/^RC-/, '').replace(/-/g, '');
}

describe('recovery code helpers', () => {
  it('generates unique displayable codes with salted hashes only', () => {
    const { plain, stored } = generateRecoveryCodes();
    expect(plain).toHaveLength(RECOVERY_CODE_COUNT);
    expect(stored).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(plain).size).toBe(RECOVERY_CODE_COUNT);
    for (const code of plain) {
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
      const display = displayRecoveryCode(code);
      expect(display).toMatch(/^RC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
      expect(normalizeRecoveryCode(display)).toBe(code);
    }
    for (let i = 0; i < stored.length; i += 1) {
      const entry = stored[i];
      expect(Object.keys(entry).sort()).toEqual(['hash', 'salt']);
      expect(entry.salt).toMatch(/^[0-9a-f]{32}$/);
      // Fast salted HMAC-SHA-256 digests: 64 hex chars, computed with the per-code salt as key.
      expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.hash).toBe(createHmac('sha256', Buffer.from(entry.salt, 'hex')).update(plain[i]).digest('hex'));
      expect(validStoredRecoveryCode(entry)).toEqual(entry);
    }
  });

  it('normalizes display, spaced, lower-case and bare code forms', () => {
    const { plain } = generateRecoveryCodes(1);
    const canonical = plain[0];
    const display = displayRecoveryCode(canonical);
    expect(normalizeRecoveryCode(display)).toBe(canonical);
    expect(normalizeRecoveryCode(`  ${display.toLowerCase()} `)).toBe(canonical);
    expect(normalizeRecoveryCode(bodyOf(display).replace(/(.{4})/g, '$1 '))).toBe(canonical);
    expect(normalizeRecoveryCode(canonical)).toBe(canonical);
    expect(displayRecoveryCode(display)).toBe(display);
    expect(normalizeRecoveryCode('')).toBeNull();
    expect(normalizeRecoveryCode(null)).toBeNull();
    expect(normalizeRecoveryCode(12345)).toBeNull();
    expect(normalizeRecoveryCode('RC-IO0O-1111-AAAA')).toBeNull();
    expect(normalizeRecoveryCode('RC-AAAA-AAAA')).toBeNull();
    expect(normalizeRecoveryCode('RC-AAAA-AAAA-AAAA-AAAA')).toBeNull();
    expect(normalizeRecoveryCode('RC-AAAA-AAAA-AAA!')).toBeNull();
  });

  it('verifies codes in constant-time style and rejects malformed entries safely', () => {
    const { plain, stored } = generateRecoveryCodes(3);
    expect(verifyRecoveryCode(displayRecoveryCode(plain[1]), stored)).toBe(1);
    expect(verifyRecoveryCode(plain[2].toLowerCase(), stored)).toBe(2);
    expect(verifyRecoveryCode('AAAAAAAAAAAA', stored)).toBe(-1);
    expect(verifyRecoveryCode('not-a-code', stored)).toBe(-1);
    expect(verifyRecoveryCode(null, stored)).toBe(-1);
    expect(verifyRecoveryCode(plain[0], [])).toBe(-1);
    expect(verifyRecoveryCode(plain[0], [{ salt: 'bad', hash: 'bad' }] as StoredRecoveryCode[])).toBe(-1);
    expect(validStoredRecoveryCode({ salt: 'zz', hash: '00' })).toBeNull();
    // Old 128-hex scrypt-format hashes are not accepted.
    expect(validStoredRecoveryCode({ salt: 'ab'.repeat(16), hash: 'cd'.repeat(64) })).toBeNull();
    expect(validStoredRecoveryCode(null)).toBeNull();
  });
});

describe('AccountStore passphrase change', () => {
  it('changes the passphrase, invalidates old sessions and returns a fresh token', () => {
    const { store } = makeStore();
    const reg = store.register('Night Owl', 'old-pass-1');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const second = store.login('night owl', 'old-pass-1');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const before = store.changePassphrase(reg.session.token, 'old-pass-1', 'new-pass-2');
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const newToken = before.session.token;
    expect(newToken).not.toBe(reg.session.token);
    expect(before.session.account.recoveryCodesRemaining).toBe(0);
    expect(store.authenticate(reg.session.token)).toBeNull();
    expect(store.authenticate(second.session.token)).toBeNull();
    expect(store.authenticate(newToken)?.name).toBe('Night Owl');
    expect(store.login('Night Owl', 'old-pass-1').ok).toBe(false);
    const relog = store.login('Night Owl', 'new-pass-2');
    expect(relog.ok).toBe(true);
  });

  it('rejects a wrong current passphrase or an invalid new passphrase without changing state', () => {
    const { store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    const wrong = store.changePassphrase(token, 'not-my-pass', 'second-pass');
    expect(wrong).toEqual({ ok: false, message: 'Current passphrase is wrong.' });
    expect(store.authenticate(token)).not.toBeNull();
    const short = store.changePassphrase(token, 'first-pass', 'short');
    expect(short).toEqual({ ok: false, message: 'Passphrase must be 6-64 characters.' });
    const long = store.changePassphrase(token, 'first-pass', 'x'.repeat(65));
    expect(long).toEqual({ ok: false, message: 'Passphrase must be 6-64 characters.' });
    expect(store.login('Rook', 'first-pass').ok).toBe(true);
    expect(store.login('Rook', 'second-pass').ok).toBe(false);
  });

  it('rejects invalid or expired tokens', () => {
    const { store } = makeStore();
    expect(store.changePassphrase('', 'a-pass-1', 'b-pass-2')).toEqual({ ok: false, message: 'Session expired. Sign in again.' });
    expect(store.changePassphrase('x'.repeat(32), 'a-pass-1', 'b-pass-2')).toEqual({
      ok: false,
      message: 'Session expired. Sign in again.',
    });
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    store.logout(reg.session.token);
    expect(store.changePassphrase(reg.session.token, 'first-pass', 'second-pass')).toEqual({
      ok: false,
      message: 'Session expired. Sign in again.',
    });
  });

  it('persists the new passphrase across a reload', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const before = readFileJson(file).accounts.rook;
    const changed = store.changePassphrase(reg.session.token, 'first-pass', 'reload-pass-2');
    expect(changed.ok).toBe(true);
    const after = readFileJson(file).accounts.rook;
    expect(after.salt).not.toBe(before.salt);
    expect(after.hash).not.toBe(before.hash);
    const reloaded = new AccountStore({ filePath: file });
    expect(reloaded.login('Rook', 'first-pass').ok).toBe(false);
    const login = reloaded.login('Rook', 'reload-pass-2');
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.session.account.recoveryCodesRemaining).toBe(0);
  });
});

describe('AccountStore recovery codes', () => {
  it('generates eight unique codes, stores only hashes and reports the count', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    expect(reg.session.account.recoveryCodesRemaining).toBe(0);
    const res = store.generateRecoveryCodes(token, 'first-pass');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.codes).toHaveLength(8);
    expect(new Set(res.codes).size).toBe(8);
    for (const code of res.codes) {
      expect(code).toMatch(/^RC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    }
    expect(res.account.recoveryCodesRemaining).toBe(8);
    expect(store.authenticate(token)?.recoveryCodesRemaining).toBe(8);
    const raw = fs.readFileSync(file, 'utf8');
    expect(raw).not.toContain('RC-');
    const saved = readFileJson(file).accounts.rook;
    expect(Array.isArray(saved.recoveryCodes)).toBe(true);
    const stored = saved.recoveryCodes as StoredRecoveryCode[];
    expect(stored).toHaveLength(8);
    for (const entry of stored) {
      expect(Object.keys(entry).sort()).toEqual(['hash', 'salt']);
      expect(entry.salt).toMatch(/^[0-9a-f]{32}$/);
      expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
    }
    for (const code of res.codes) {
      expect(raw).not.toContain(bodyOf(code));
    }
  }, 20_000);

  it('rejects an invalid token', () => {
    const { store } = makeStore();
    expect(store.generateRecoveryCodes('', 'first-pass')).toEqual({ ok: false, message: 'Session expired. Sign in again.' });
    expect(store.generateRecoveryCodes('x'.repeat(32), 'first-pass')).toEqual({ ok: false, message: 'Session expired. Sign in again.' });
  });

  it('requires the current passphrase to generate or replace codes', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    const beforeRaw = fs.readFileSync(file, 'utf8');
    const beforeState = readFileJson(file).accounts.rook;
    for (const attempt of ['', 'wrong-pass', 'x'.repeat(65)]) {
      expect(store.generateRecoveryCodes(token, attempt)).toEqual({ ok: false, message: 'Current passphrase is wrong.' });
    }
    expect(store.generateRecoveryCodes(token, undefined)).toEqual({ ok: false, message: 'Current passphrase is wrong.' });
    // No codes were made and the stored file did not change.
    expect(store.authenticate(token)?.recoveryCodesRemaining).toBe(0);
    expect(fs.readFileSync(file, 'utf8')).toBe(beforeRaw);
    expect(readFileJson(file).accounts.rook.updatedAt).toBe(beforeState.updatedAt);

    const first = store.generateRecoveryCodes(token, 'first-pass');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const storedBefore = JSON.stringify(readFileJson(file).accounts.rook.recoveryCodes);
    // A wrong current passphrase cannot rotate existing codes.
    expect(store.generateRecoveryCodes(token, 'not-the-pass')).toEqual({ ok: false, message: 'Current passphrase is wrong.' });
    expect(JSON.stringify(readFileJson(file).accounts.rook.recoveryCodes)).toBe(storedBefore);
    expect(store.authenticate(token)?.recoveryCodesRemaining).toBe(8);
    expect(store.recover('Rook', first.codes[0], 'after-pass-1').ok).toBe(true);
  });

  it('voids old codes when new codes are generated and persists the count', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const first = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstStored = readFileJson(file).accounts.rook.recoveryCodes as StoredRecoveryCode[];
    const second = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.codes).toHaveLength(8);
    expect(second.account.recoveryCodesRemaining).toBe(8);
    const secondStored = readFileJson(file).accounts.rook.recoveryCodes as StoredRecoveryCode[];
    expect(secondStored).not.toEqual(firstStored);
    for (const oldCode of first.codes) {
      expect(verifyRecoveryCode(oldCode, secondStored)).toBe(-1);
    }
    const oldRecover = store.recover('Rook', first.codes[0], 'would-be-pass');
    expect(oldRecover).toEqual({ ok: false, message: 'Wrong callsign or recovery code.' });
    const newRecover = store.recover('Rook', second.codes[0], 'new-pass-after');
    expect(newRecover.ok).toBe(true);
    const reloaded = new AccountStore({ filePath: file });
    const login = reloaded.login('Rook', 'new-pass-after');
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.session.account.recoveryCodesRemaining).toBe(7);
  }, 30_000);
});

describe('AccountStore account recovery', () => {
  it('resets the passphrase with a one-time code, consumes it and revokes sessions', () => {
    const { store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const other = store.login('Rook', 'first-pass');
    expect(other.ok).toBe(true);
    if (!other.ok) return;
    const codesRes = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(codesRes.ok).toBe(true);
    if (!codesRes.ok) return;
    const codes = codesRes.codes;
    const spacedVariant = ` ${bodyOf(codes[3]).replace(/(.{4})/g, '$1 ').trim().toLowerCase()} `;
    const recovered = store.recover('rook', spacedVariant, 'recovered-pass');
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.session.token).not.toBe(reg.session.token);
    expect(recovered.session.account.recoveryCodesRemaining).toBe(7);
    expect(store.authenticate(reg.session.token)).toBeNull();
    expect(store.authenticate(other.session.token)).toBeNull();
    expect(store.authenticate(recovered.session.token)?.name).toBe('Rook');
    expect(store.login('Rook', 'first-pass').ok).toBe(false);
    expect(store.login('Rook', 'recovered-pass').ok).toBe(true);
    const replay = store.recover('Rook', codes[3], 'third-pass-1');
    expect(replay).toEqual({ ok: false, message: 'Wrong callsign or recovery code.' });
    expect(store.login('Rook', 'recovered-pass').ok).toBe(true);
    const nextCode = store.recover('Rook', codes[0], 'another-pass-2');
    expect(nextCode.ok).toBe(true);
    if (nextCode.ok) expect(nextCode.session.account.recoveryCodesRemaining).toBe(6);
    expect(store.login('Rook', 'another-pass-2').ok).toBe(true);
  }, 30_000);

  it('returns the same generic error for unknown callsigns, wrong codes and malformed codes', () => {
    const { store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const codesRes = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(codesRes.ok).toBe(true);
    if (!codesRes.ok) return;
    const wrong = store.recover('Rook', 'AAAA-AAAA-AAAA', 'valid-pass-1');
    const unknown = store.recover('Ghost', codesRes.codes[0], 'valid-pass-1');
    const malformed = store.recover('Rook', 'not-a-code', 'valid-pass-1');
    const missingCode = store.recover('Rook', undefined, 'valid-pass-1');
    expect(wrong).toEqual({ ok: false, message: 'Wrong callsign or recovery code.' });
    expect(unknown).toEqual(wrong);
    expect(malformed).toEqual(wrong);
    expect(missingCode).toEqual(wrong);
    expect(store.login('Rook', 'first-pass').ok).toBe(true);
    expect(store.authenticate(reg.session.token)).not.toBeNull();
  }, 20_000);

  it('validates callsign and new passphrase before checking the code', () => {
    const { store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const codesRes = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(codesRes.ok).toBe(true);
    if (!codesRes.ok) return;
    expect(store.recover('R', codesRes.codes[0], 'valid-pass-1')).toEqual({
      ok: false,
      message: 'Callsign must be 2-16 letters, numbers, spaces, dots, dashes or underscores.',
    });
    expect(store.recover('Rook', codesRes.codes[0], 'short')).toEqual({
      ok: false,
      message: 'Passphrase must be 6-64 characters.',
    });
    expect(store.recover('Rook', codesRes.codes[0], 'x'.repeat(65))).toEqual({
      ok: false,
      message: 'Passphrase must be 6-64 characters.',
    });
    expect(store.recover('', '', '')).toEqual({
      ok: false,
      message: 'Callsign must be 2-16 letters, numbers, spaces, dots, dashes or underscores.',
    });
    // The failed attempts did not consume the code.
    expect(store.recover('Rook', codesRes.codes[0], 'valid-pass-1').ok).toBe(true);
  }, 20_000);

  it('fails generically for accounts without recovery codes', () => {
    const { store } = makeStore();
    expect(store.register('No Codes', 'first-pass').ok).toBe(true);
    expect(store.recover('No Codes', 'AAAA-AAAA-AAAA', 'new-pass-1')).toEqual({
      ok: false,
      message: 'Wrong callsign or recovery code.',
    });
    expect(store.login('No Codes', 'first-pass').ok).toBe(true);
  });

  it('keeps every other unused code valid after one code is used and persists state', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const codesRes = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(codesRes.ok).toBe(true);
    if (!codesRes.ok) return;
    const codes = codesRes.codes;
    const used = store.recover('Rook', codes[2], 'middle-pass');
    expect(used.ok).toBe(true);
    const stored = readFileJson(file).accounts.rook.recoveryCodes as StoredRecoveryCode[];
    expect(stored).toHaveLength(7);
    for (let i = 0; i < codes.length; i += 1) {
      if (i === 2) expect(verifyRecoveryCode(codes[i], stored)).toBe(-1);
      else expect(verifyRecoveryCode(codes[i], stored)).toBeGreaterThanOrEqual(0);
    }
    const reloaded = new AccountStore({ filePath: file });
    expect(reloaded.login('Rook', 'first-pass').ok).toBe(false);
    const login = reloaded.login('Rook', 'middle-pass');
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.session.account.recoveryCodesRemaining).toBe(7);
  }, 40_000);

  it('clears stored codes when the last one is used', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const single = generateRecoveryCodes(1);
    const parsed = readFileJson(file);
    (parsed.accounts.rook as { recoveryCodes?: unknown }).recoveryCodes = single.stored;
    fs.writeFileSync(file, JSON.stringify(parsed), 'utf8');
    const reloaded = new AccountStore({ filePath: file });
    const res = reloaded.recover('Rook', displayRecoveryCode(single.plain[0]), 'last-code-pass');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.session.account.recoveryCodesRemaining).toBe(0);
    const saved = readFileJson(file).accounts.rook;
    expect(saved.recoveryCodes).toBeUndefined();
    expect(reloaded.recover('Rook', single.plain[0], 'other-pass-1')).toEqual({
      ok: false,
      message: 'Wrong callsign or recovery code.',
    });
  }, 20_000);
});

describe('AccountStore recovery persistence and validation', () => {
  it('loads old account files without recovery data cleanly', () => {
    const { file, store } = makeStore();
    const reg = store.register('Old Timer', 'first-pass');
    expect(reg.ok).toBe(true);
    const saved = readFileJson(file);
    expect(saved.version).toBe(2);
    expect(saved.accounts['old timer'].recoveryCodes).toBeUndefined();
    const reloaded = new AccountStore({ filePath: file });
    const login = reloaded.login('Old Timer', 'first-pass');
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.session.account.recoveryCodesRemaining).toBe(0);
  });

  it('drops old 128-hex recovery hashes on load instead of accepting them', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const valid = generateRecoveryCodes(2).stored;
    const parsed = readFileJson(file);
    (parsed.accounts.rook as { recoveryCodes?: unknown }).recoveryCodes = [
      { salt: valid[0].salt, hash: 'ab'.repeat(64) },
      { salt: 'cd'.repeat(16), hash: 'ef'.repeat(64) },
      valid[1],
    ];
    fs.writeFileSync(file, JSON.stringify(parsed), 'utf8');
    const reloaded = new AccountStore({ filePath: file });
    const login = reloaded.login('Rook', 'first-pass');
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.session.account.recoveryCodesRemaining).toBe(1);
  });

  it('drops malformed and extra stored recovery code entries on load', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const codesRes = store.generateRecoveryCodes(reg.session.token, 'first-pass');
    expect(codesRes.ok).toBe(true);
    if (!codesRes.ok) return;
    const parsed = readFileJson(file);
    const valid = parsed.accounts.rook.recoveryCodes as StoredRecoveryCode[];
    const mixed: unknown[] = [
      null,
      'RC-AAAA-AAAA-AAAA',
      { salt: 'bad', hash: 'bad' },
      ...valid.slice(0, 3),
      { salt: valid[3].salt.toUpperCase(), hash: valid[3].hash.toUpperCase() },
      ...valid.slice(4),
      ...valid.slice(0, 2),
    ];
    (parsed.accounts.rook as { recoveryCodes?: unknown }).recoveryCodes = mixed;
    fs.writeFileSync(file, JSON.stringify(parsed), 'utf8');
    const reloaded = new AccountStore({ filePath: file });
    const login = reloaded.login('Rook', 'first-pass');
    expect(login.ok).toBe(true);
    if (login.ok) expect(login.session.account.recoveryCodesRemaining).toBe(Math.min(mixed.length, 8));
    // A non-array value is ignored.
    (parsed.accounts.rook as { recoveryCodes?: unknown }).recoveryCodes = 'nope';
    fs.writeFileSync(file, JSON.stringify(parsed), 'utf8');
    const again = new AccountStore({ filePath: file });
    const loginAgain = again.login('Rook', 'first-pass');
    expect(loginAgain.ok).toBe(true);
    if (loginAgain.ok) expect(loginAgain.session.account.recoveryCodesRemaining).toBe(0);
  }, 20_000);

  it('rolls back passphrase, token and code changes when saving fails', () => {
    const { file, store } = makeStore();
    const reg = store.register('Rook', 'first-pass');
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    const token = reg.session.token;
    const codesRes = store.generateRecoveryCodes(token, 'first-pass');
    expect(codesRes.ok).toBe(true);
    if (!codesRes.ok) return;
    const originalCode = codesRes.codes[0];
    // Replace the accounts file with a directory so persist() cannot rename over it.
    fs.rmSync(file, { force: true });
    fs.mkdirSync(file);
    const changed = store.changePassphrase(token, 'first-pass', 'second-pass');
    expect(changed).toEqual({ ok: false, message: 'Accounts are temporarily unavailable. Try again.' });
    expect(store.authenticate(token)?.name).toBe('Rook');
    expect(store.login('Rook', 'first-pass').ok).toBe(true);
    expect(store.login('Rook', 'second-pass').ok).toBe(false);
    const regen = store.generateRecoveryCodes(token, 'first-pass');
    expect(regen).toEqual({ ok: false, message: 'Accounts are temporarily unavailable. Try again.' });
    expect(store.authenticate(token)?.recoveryCodesRemaining).toBe(8);
    const recovered = store.recover('Rook', originalCode, 'second-pass');
    expect(recovered).toEqual({ ok: false, message: 'Accounts are temporarily unavailable. Try again.' });
    // Restore the file path: the original passphrase and code still work.
    fs.rmSync(file, { recursive: true, force: true });
    const okRecover = store.recover('Rook', originalCode, 'second-pass');
    expect(okRecover.ok).toBe(true);
    if (okRecover.ok) expect(okRecover.session.account.recoveryCodesRemaining).toBe(7);
    const persisted = new AccountStore({ filePath: file });
    expect(persisted.login('Rook', 'second-pass').ok).toBe(true);
  }, 40_000);
});

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup failures.
    }
  }
});
