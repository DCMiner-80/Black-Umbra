import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountCareer, AccountView, LeaderboardEntry } from '../shared/types';
import { normalizeCloudCode } from './cloudStore';
import { RANKS, XP_PER_LEVEL } from '../shared/weapons';
import {
  applyMatchToDailyProgress,
  dayKeyForTime,
  sanitizeDailyProgress,
  toDailyChallengeBoard,
  type DailyChallengeProgress,
} from '../shared/challenges';
import {
  RECOVERY_CODE_COUNT,
  displayRecoveryCode,
  generateRecoveryCodes,
  validStoredRecoveryCode,
  verifyRecoveryCode,
  type StoredRecoveryCode,
} from './recovery';

export const ACCOUNT_LIMITS = {
  maxAccounts: 2000,
  minName: 2,
  maxName: 16,
  minPassphrase: 6,
  maxPassphrase: 64,
  leaderboardSize: 50,
  maxTokensPerAccount: 8,
  tokenTtlMs: 30 * 24 * 60 * 60 * 1000,
} as const;

const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTIONS = { N: 16_384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;
const CALLSIGN_PATTERN = /^[A-Za-z0-9 _.-]{2,16}$/;

interface StoredAccount {
  name: string;
  salt: string;
  hash: string;
  createdAt: number;
  updatedAt: number;
  cloudCode?: string;
  career: AccountCareer;
  recoveryCodes?: StoredRecoveryCode[];
  daily?: DailyChallengeProgress;
}

const ACCOUNT_FILE_VERSION = 2;
const LEGACY_BACKUP_SUFFIX = '.pre-server-verified.bak';

interface AccountFile {
  version: typeof ACCOUNT_FILE_VERSION;
  accounts: Record<string, StoredAccount>;
}

export interface AccountSession {
  token: string;
  account: AccountView;
}

export type AccountResult = { ok: true; session: AccountSession } | { ok: false; message: string };
export type AccountMutationResult = { ok: true; account: AccountView } | { ok: false; message: string };
export type AccountRecoveryCodesResult =
  | { ok: true; codes: string[]; account: AccountView }
  | { ok: false; message: string };

export interface AccountStoreOptions {
  filePath?: string;
  maxAccounts?: number;
}

function defaultFilePath(): string {
  const configured = (process.env.ACCOUNT_FILE ?? '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), 'data', 'accounts.json');
}

/** Trimmed, single-spaced callsign or null when it fails the account rules. */
export function normalizeAccountName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!CALLSIGN_PATTERN.test(clean)) return null;
  return clean;
}

export function accountNameKey(name: string): string {
  return name.toLowerCase();
}

function validatePassphrase(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (raw.length < ACCOUNT_LIMITS.minPassphrase || raw.length > ACCOUNT_LIMITS.maxPassphrase) return null;
  return raw;
}

function clampInt(value: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Clean a career payload from the client. Every counter is a non-negative integer in range. */
export function sanitizeAccountCareer(input: unknown): AccountCareer {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return {
    matches: clampInt(raw.matches, 0, 10_000_000),
    wins: clampInt(raw.wins, 0, 10_000_000),
    kills: clampInt(raw.kills, 0, 100_000_000),
    deaths: clampInt(raw.deaths, 0, 100_000_000),
    assists: clampInt(raw.assists, 0, 100_000_000),
    captures: clampInt(raw.captures, 0, 10_000_000),
    medals: clampInt(raw.medals, 0, 10_000_000),
    xp: clampInt(raw.xp, 0, 1_000_000_000),
    winStreak: clampInt(raw.winStreak, 0, 100_000),
  };
}

/** Merge careers without losing progress: each counter keeps the larger value. */
export function mergeAccountCareer(current: AccountCareer, incoming: AccountCareer): AccountCareer {
  return {
    matches: Math.max(current.matches, incoming.matches),
    wins: Math.max(current.wins, incoming.wins),
    kills: Math.max(current.kills, incoming.kills),
    deaths: Math.max(current.deaths, incoming.deaths),
    assists: Math.max(current.assists, incoming.assists),
    captures: Math.max(current.captures, incoming.captures),
    medals: Math.max(current.medals, incoming.medals),
    xp: Math.max(current.xp, incoming.xp),
    winStreak: Math.max(current.winStreak, incoming.winStreak),
  };
}

export function accountProgressForXp(xp: number): { level: number; rankName: string } {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(xp) ? xp : 0));
  const level = Math.floor(safeXp / XP_PER_LEVEL) + 1;
  let rankName = RANKS[0]?.name ?? 'Recruit';
  for (const entry of RANKS) {
    if (safeXp >= entry.minXp) rankName = entry.name;
  }
  return { level, rankName };
}

function hashPassphrase(passphrase: string, saltHex: string): string {
  return scryptSync(passphrase, Buffer.from(saltHex, 'hex'), SCRYPT_KEYLEN, SCRYPT_OPTIONS).toString('hex');
}

function safeEqualHex(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function validStoredAccount(raw: unknown): StoredAccount | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<StoredAccount>;
  const name = normalizeAccountName(entry.name);
  if (!name) return null;
  if (typeof entry.salt !== 'string' || !/^[0-9a-f]{32}$/i.test(entry.salt)) return null;
  if (typeof entry.hash !== 'string' || !/^[0-9a-f]{128}$/i.test(entry.hash)) return null;
  if (typeof entry.createdAt !== 'number' || !Number.isFinite(entry.createdAt)) return null;
  if (typeof entry.updatedAt !== 'number' || !Number.isFinite(entry.updatedAt)) return null;
  const cloudCode = entry.cloudCode ? normalizeCloudCode(entry.cloudCode) : null;
  let recoveryCodes: StoredRecoveryCode[] | undefined;
  if (Array.isArray(entry.recoveryCodes)) {
    const valid: StoredRecoveryCode[] = [];
    for (const rawCode of entry.recoveryCodes) {
      if (valid.length >= RECOVERY_CODE_COUNT) break;
      const parsed = validStoredRecoveryCode(rawCode);
      if (parsed) valid.push(parsed);
    }
    if (valid.length > 0) recoveryCodes = valid;
  }
  let daily: DailyChallengeProgress | undefined;
  if (entry.daily && typeof entry.daily === 'object' && !Array.isArray(entry.daily)) {
    daily = sanitizeDailyProgress(entry.daily, dayKeyForTime(Date.now()));
  }
  return {
    name,
    salt: entry.salt,
    hash: entry.hash,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    ...(cloudCode ? { cloudCode } : {}),
    ...(recoveryCodes ? { recoveryCodes } : {}),
    ...(daily ? { daily } : {}),
    career: sanitizeAccountCareer(entry.career),
  };
}

/**
 * Optional cloud accounts: callsign + passphrase with a leaderboard and an optional
 * link to a recovery-code cloud backup. Stored as a small atomic JSON file.
 */
export class AccountStore {
  private readonly filePath: string;
  private readonly maxAccounts: number;
  private readonly accounts = new Map<string, StoredAccount>();
  private readonly tokens = new Map<string, { key: string; createdAt: number }>();
  private legacyBackupPending = false;

  constructor(options: AccountStoreOptions = {}) {
    this.filePath = options.filePath ? path.resolve(options.filePath) : defaultFilePath();
    this.maxAccounts = Math.max(1, Math.floor(options.maxAccounts ?? ACCOUNT_LIMITS.maxAccounts));
    this.loadFromDisk();
  }

  register(rawName: unknown, rawPassphrase: unknown, _rawCareer?: unknown): AccountResult {
    const name = normalizeAccountName(rawName);
    if (!name) {
      return { ok: false, message: 'Callsign must be 2-16 letters, numbers, spaces, dots, dashes or underscores.' };
    }
    const passphrase = validatePassphrase(rawPassphrase);
    if (!passphrase) {
      return { ok: false, message: `Passphrase must be ${ACCOUNT_LIMITS.minPassphrase}-${ACCOUNT_LIMITS.maxPassphrase} characters.` };
    }
    const key = accountNameKey(name);
    if (this.accounts.has(key)) {
      return { ok: false, message: 'That callsign is already registered. Sign in or pick another callsign.' };
    }
    if (this.accounts.size >= this.maxAccounts) {
      return { ok: false, message: 'The account list is full. Try again later.' };
    }
    const salt = randomBytes(16).toString('hex');
    const hash = hashPassphrase(passphrase, salt);
    const now = Date.now();
    const account: StoredAccount = {
      name,
      salt,
      hash,
      createdAt: now,
      updatedAt: now,
      // Leaderboard careers start at zero. Only server-verified match results add to them.
      career: sanitizeAccountCareer({}),
    };
    this.accounts.set(key, account);
    if (!this.persist()) {
      this.accounts.delete(key);
      return { ok: false, message: 'Accounts are temporarily unavailable. Try again.' };
    }
    return { ok: true, session: this.issueSession(key, this.view(account)) };
  }

  login(rawName: unknown, rawPassphrase: unknown): AccountResult {
    const name = normalizeAccountName(rawName);
    const passphrase = typeof rawPassphrase === 'string' ? rawPassphrase : '';
    const generic: AccountResult = { ok: false, message: 'Wrong callsign or passphrase.' };
    if (!name) return generic;
    const key = accountNameKey(name);
    const account = this.accounts.get(key);
    if (!account) {
      // Do the same scrypt work for unknown names so timing does not reveal registered callsigns.
      hashPassphrase(passphrase.slice(0, ACCOUNT_LIMITS.maxPassphrase), '00'.repeat(16));
      return generic;
    }
    if (passphrase.length > ACCOUNT_LIMITS.maxPassphrase) return generic;
    const attempt = hashPassphrase(passphrase, account.salt);
    if (!safeEqualHex(attempt, account.hash)) return generic;
    return { ok: true, session: this.issueSession(key, this.view(account)) };
  }

  authenticate(rawToken: unknown): AccountView | null {
    if (typeof rawToken !== 'string' || rawToken.length < 16 || rawToken.length > 128) return null;
    const entry = this.tokens.get(rawToken);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > ACCOUNT_LIMITS.tokenTtlMs) {
      this.tokens.delete(rawToken);
      return null;
    }
    const account = this.accounts.get(entry.key);
    if (!account) {
      this.tokens.delete(rawToken);
      return null;
    }
    return this.view(account);
  }

  logout(rawToken: unknown): boolean {
    if (typeof rawToken !== 'string' || !rawToken) return false;
    return this.tokens.delete(rawToken);
  }

  /**
   * Refresh an account after a cloud save or settings sync. Client-sent career
   * numbers are ignored: leaderboard stats only change through creditMatch,
   * which the server calls with finished match results.
   */
  sync(rawToken: unknown, _rawCareer?: unknown): AccountMutationResult {
    const entry = this.tokenEntry(rawToken);
    if (!entry) return { ok: false, message: 'Session expired. Sign in again.' };
    const account = this.accounts.get(entry.key);
    if (!account) return { ok: false, message: 'Session expired. Sign in again.' };
    return { ok: true, account: this.view(account) };
  }

  /** Add one finished match to an account career. Called only with server match results. */
  creditMatch(rawToken: unknown, rawResult: unknown): AccountMutationResult {
    const entry = this.tokenEntry(rawToken);
    if (!entry) return { ok: false, message: 'Session expired. Sign in again.' };
    const account = this.accounts.get(entry.key);
    if (!account) return { ok: false, message: 'Session expired. Sign in again.' };
    const raw = rawResult && typeof rawResult === 'object' ? (rawResult as Record<string, unknown>) : {};
    const won = raw.won === true;
    const kills = clampInt(raw.kills, 0, 250);
    const deaths = clampInt(raw.deaths, 0, 250);
    const assists = clampInt(raw.assists, 0, 250);
    const captures = clampInt(raw.captures, 0, 50);
    const medals = clampInt(raw.medals, 0, 30);
    const xp = clampInt(raw.xp, 0, 5000);
    const nowMs = Date.now();
    const previous: StoredAccount = {
      ...account,
      career: { ...account.career },
      ...(account.daily
        ? {
            daily: {
              day: account.daily.day,
              progress: { ...account.daily.progress },
              completed: [...account.daily.completed],
              bonusXpAwarded: account.daily.bonusXpAwarded,
            },
          }
        : {}),
    };
    const dailyResult = applyMatchToDailyProgress(
      account.daily,
      { won, kills, assists, captures, medals, xp },
      nowMs,
    );
    account.daily = dailyResult.state;
    account.career = {
      matches: account.career.matches + 1,
      wins: account.career.wins + (won ? 1 : 0),
      kills: account.career.kills + kills,
      deaths: account.career.deaths + deaths,
      assists: account.career.assists + assists,
      captures: account.career.captures + captures,
      medals: account.career.medals + medals,
      // Daily challenge bonuses join the same server-verified career XP total.
      xp: account.career.xp + xp + dailyResult.bonusXp,
      winStreak: won ? account.career.winStreak + 1 : 0,
    };
    account.updatedAt = Math.max(nowMs, account.updatedAt + 1);
    if (!this.persist()) {
      this.accounts.set(entry.key, previous);
      return { ok: false, message: 'Accounts are temporarily unavailable. Try again.' };
    }
    return { ok: true, account: this.view(account) };
  }

  /**
   * Change the passphrase for a signed-in account. Other sessions are signed
   * out and the current caller gets a fresh session token.
   */
  changePassphrase(rawToken: unknown, rawCurrent: unknown, rawNext: unknown): AccountResult {
    const entry = this.tokenEntry(rawToken);
    if (!entry) return { ok: false, message: 'Session expired. Sign in again.' };
    const account = this.accounts.get(entry.key);
    if (!account) return { ok: false, message: 'Session expired. Sign in again.' };
    const current = typeof rawCurrent === 'string' ? rawCurrent : '';
    const currentOk =
      current.length <= ACCOUNT_LIMITS.maxPassphrase && safeEqualHex(hashPassphrase(current, account.salt), account.hash);
    if (!currentOk) return { ok: false, message: 'Current passphrase is wrong.' };
    const next = validatePassphrase(rawNext);
    if (!next) {
      return { ok: false, message: `Passphrase must be ${ACCOUNT_LIMITS.minPassphrase}-${ACCOUNT_LIMITS.maxPassphrase} characters.` };
    }
    const previousSalt = account.salt;
    const previousHash = account.hash;
    const previousUpdatedAt = account.updatedAt;
    const salt = randomBytes(16).toString('hex');
    const hash = hashPassphrase(next, salt);
    account.salt = salt;
    account.hash = hash;
    account.updatedAt = Math.max(Date.now(), account.updatedAt + 1);
    const removedTokens = this.revokeTokensForAccount(entry.key);
    if (!this.persist()) {
      account.salt = previousSalt;
      account.hash = previousHash;
      account.updatedAt = previousUpdatedAt;
      for (const [token, info] of removedTokens) this.tokens.set(token, info);
      return { ok: false, message: 'Accounts are temporarily unavailable. Try again.' };
    }
    return { ok: true, session: this.issueSession(entry.key, this.view(account)) };
  }

  /**
   * Replace the account's one-time recovery codes. Requires the current
   * passphrase, so a stolen session token alone cannot mint new codes. The
   * plain codes are returned once for the player to save; only hashes are
   * stored. Old codes stop working.
   */
  generateRecoveryCodes(rawToken: unknown, rawCurrent: unknown): AccountRecoveryCodesResult {
    const entry = this.tokenEntry(rawToken);
    if (!entry) return { ok: false, message: 'Session expired. Sign in again.' };
    const account = this.accounts.get(entry.key);
    if (!account) return { ok: false, message: 'Session expired. Sign in again.' };
    const current = typeof rawCurrent === 'string' ? rawCurrent : '';
    const currentOk =
      current.length <= ACCOUNT_LIMITS.maxPassphrase && safeEqualHex(hashPassphrase(current, account.salt), account.hash);
    if (!currentOk) return { ok: false, message: 'Current passphrase is wrong.' };
    const generated = generateRecoveryCodes(RECOVERY_CODE_COUNT);
    const previousCodes = account.recoveryCodes;
    const previousUpdatedAt = account.updatedAt;
    account.recoveryCodes = generated.stored;
    account.updatedAt = Math.max(Date.now(), account.updatedAt + 1);
    if (!this.persist()) {
      account.updatedAt = previousUpdatedAt;
      if (previousCodes === undefined) delete account.recoveryCodes;
      else account.recoveryCodes = previousCodes;
      return { ok: false, message: 'Accounts are temporarily unavailable. Try again.' };
    }
    return { ok: true, codes: generated.plain.map(displayRecoveryCode), account: this.view(account) };
  }

  /**
   * Reset a forgotten passphrase with a one-time recovery code. The used code is
   * consumed, all sessions are signed out, and a fresh session is returned.
   */
  recover(rawName: unknown, rawCode: unknown, rawNewPassphrase: unknown): AccountResult {
    const name = normalizeAccountName(rawName);
    if (!name) {
      return { ok: false, message: 'Callsign must be 2-16 letters, numbers, spaces, dots, dashes or underscores.' };
    }
    const passphrase = validatePassphrase(rawNewPassphrase);
    if (!passphrase) {
      return { ok: false, message: `Passphrase must be ${ACCOUNT_LIMITS.minPassphrase}-${ACCOUNT_LIMITS.maxPassphrase} characters.` };
    }
    const key = accountNameKey(name);
    const account = this.accounts.get(key);
    const generic: AccountResult = { ok: false, message: 'Wrong callsign or recovery code.' };
    if (!account || !account.recoveryCodes || account.recoveryCodes.length === 0) {
      // Recovery codes use a fast keyed hash, so unknown callsigns cost the same as known ones.
      return generic;
    }
    const index = verifyRecoveryCode(rawCode, account.recoveryCodes);
    if (index < 0) return generic;
    const previousSalt = account.salt;
    const previousHash = account.hash;
    const previousUpdatedAt = account.updatedAt;
    const previousCodes = account.recoveryCodes;
    const remaining = previousCodes.filter((_, i) => i !== index);
    const salt = randomBytes(16).toString('hex');
    const hash = hashPassphrase(passphrase, salt);
    account.salt = salt;
    account.hash = hash;
    if (remaining.length > 0) account.recoveryCodes = remaining;
    else delete account.recoveryCodes;
    account.updatedAt = Math.max(Date.now(), account.updatedAt + 1);
    const removedTokens = this.revokeTokensForAccount(key);
    if (!this.persist()) {
      account.salt = previousSalt;
      account.hash = previousHash;
      account.updatedAt = previousUpdatedAt;
      account.recoveryCodes = previousCodes;
      for (const [token, info] of removedTokens) this.tokens.set(token, info);
      return { ok: false, message: 'Accounts are temporarily unavailable. Try again.' };
    }
    return { ok: true, session: this.issueSession(key, this.view(account)) };
  }

  /** Link (or replace) the cloud save recovery code stored with this account. */
  linkCloudCode(rawToken: unknown, rawCloudCode: unknown): AccountMutationResult {
    const entry = this.tokenEntry(rawToken);
    if (!entry) return { ok: false, message: 'Session expired. Sign in again.' };
    const code = normalizeCloudCode(rawCloudCode);
    if (!code) return { ok: false, message: 'Cloud save code is invalid.' };
    const account = this.accounts.get(entry.key);
    if (!account) return { ok: false, message: 'Session expired. Sign in again.' };
    const previousUpdatedAt = account.updatedAt;
    const previousCode = account.cloudCode;
    account.cloudCode = code;
    account.updatedAt = Math.max(Date.now(), account.updatedAt + 1);
    if (!this.persist()) {
      account.updatedAt = previousUpdatedAt;
      if (previousCode === undefined) delete account.cloudCode;
      else account.cloudCode = previousCode;
      return { ok: false, message: 'Accounts are temporarily unavailable. Try again.' };
    }
    return { ok: true, account: this.view(account) };
  }

  accountForToken(rawToken: unknown): AccountView | null {
    return this.authenticate(rawToken);
  }

  leaderboard(limit: number = ACCOUNT_LIMITS.leaderboardSize): LeaderboardEntry[] {
    const size = Math.min(Math.max(1, Math.floor(Number.isFinite(limit) ? limit : ACCOUNT_LIMITS.leaderboardSize)), 200);
    const sorted = [...this.accounts.values()].sort((a, b) => {
      if (b.career.xp !== a.career.xp) return b.career.xp - a.career.xp;
      if (b.career.wins !== a.career.wins) return b.career.wins - a.career.wins;
      if (b.career.kills !== a.career.kills) return b.career.kills - a.career.kills;
      return a.name.localeCompare(b.name);
    });
    return sorted.slice(0, size).map((account, index) => {
      const progress = accountProgressForXp(account.career.xp);
      return {
        rank: index + 1,
        name: account.name,
        level: progress.level,
        rankName: progress.rankName,
        xp: account.career.xp,
        wins: account.career.wins,
        kills: account.career.kills,
        matches: account.career.matches,
        updatedAt: account.updatedAt,
      };
    });
  }

  get size(): number {
    return this.accounts.size;
  }

  private tokenEntry(rawToken: unknown): { key: string; createdAt: number } | null {
    if (typeof rawToken !== 'string' || rawToken.length < 16 || rawToken.length > 128) return null;
    const entry = this.tokens.get(rawToken);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > ACCOUNT_LIMITS.tokenTtlMs) {
      this.tokens.delete(rawToken);
      return null;
    }
    return entry;
  }

  /** Remove every live session token for one account and return them for rollback. */
  private revokeTokensForAccount(key: string): Map<string, { key: string; createdAt: number }> {
    const removed = new Map<string, { key: string; createdAt: number }>();
    for (const [token, info] of this.tokens) {
      if (info.key === key) {
        removed.set(token, info);
        this.tokens.delete(token);
      }
    }
    return removed;
  }

  private issueSession(key: string, account: AccountView): AccountSession {
    // Keep a small number of live sessions per account by dropping the oldest.
    const existing: { token: string; createdAt: number }[] = [];
    for (const [token, info] of this.tokens) {
      if (info.key === key) existing.push({ token, createdAt: info.createdAt });
    }
    existing.sort((a, b) => a.createdAt - b.createdAt);
    while (existing.length >= ACCOUNT_LIMITS.maxTokensPerAccount) {
      const oldest = existing.shift();
      if (oldest) this.tokens.delete(oldest.token);
    }
    const token = randomBytes(24).toString('base64url');
    this.tokens.set(token, { key, createdAt: Date.now() });
    return { token, account };
  }

  private view(account: StoredAccount): AccountView {
    return {
      name: account.name,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      ...(account.cloudCode ? { cloudCode: account.cloudCode } : {}),
      career: { ...account.career },
      recoveryCodesRemaining: account.recoveryCodes?.length ?? 0,
      dailyChallenges: toDailyChallengeBoard(account.daily, Date.now()),
    };
  }

  private loadFromDisk(): void {
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch {
      return;
    }
    try {
      const parsed = JSON.parse(raw) as { version?: unknown; accounts?: unknown } | null;
      if (!parsed || typeof parsed !== 'object') return;
      const version = parsed.version;
      if (version !== 1 && version !== ACCOUNT_FILE_VERSION) return;
      if (!parsed.accounts || typeof parsed.accounts !== 'object' || Array.isArray(parsed.accounts)) return;
      for (const [key, value] of Object.entries(parsed.accounts as Record<string, unknown>)) {
        const account = validStoredAccount(value);
        if (!account) continue;
        if (accountNameKey(account.name) !== key) continue;
        if (this.accounts.size >= this.maxAccounts) break;
        this.accounts.set(key, account);
      }
      if (version === 1) this.migrateLegacyCareers();
    } catch {
      // Corrupt files are ignored. The next save replaces them with a clean file.
    }
  }

  /**
   * One-time migration from the old file format (version 1), which stored
   * career numbers sent by the client. Back up the original file first, reset
   * every career to zero so it matches the server-verified rule, and save as
   * version 2 so the reset runs once. Server-credited stats saved later stay.
   * If the backup fails, the reset is active in memory and no save is allowed
   * until a backup succeeds, so old stats never reach a version 2 file.
   */
  private migrateLegacyCareers(): void {
    const backupPath = `${this.filePath}${LEGACY_BACKUP_SUFFIX}`;
    const backedUp = this.backupLegacyFile();
    const resetCount = this.accounts.size;
    for (const account of this.accounts.values()) {
      account.career = sanitizeAccountCareer({});
    }
    if (!backedUp) {
      this.legacyBackupPending = true;
      console.error(`[accounts] Legacy accounts migration could not write backup ${backupPath}. The reset is active in memory; saving waits for a backup.`);
      return;
    }
    if (!this.persist()) {
      console.error(`[accounts] Legacy accounts migration could not save ${this.filePath}. The reset is active in memory and will retry on the next start.`);
      return;
    }
    console.log(`[accounts] One-time migration reset ${resetCount} career record(s) to zero. Backup: ${backupPath}`);
  }

  /** Copy the old accounts file beside itself. Returns false when the backup cannot be written. */
  private backupLegacyFile(): boolean {
    const backupPath = `${this.filePath}${LEGACY_BACKUP_SUFFIX}`;
    const tmp = `${backupPath}.${process.pid}.${randomInt(0, 1_000_000)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.copyFileSync(this.filePath, tmp);
      fs.renameSync(tmp, backupPath);
      return true;
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // ignore cleanup failure
      }
      console.error(`[accounts] Could not back up legacy accounts file to ${backupPath}.`, err);
      return false;
    }
  }

  private persist(): boolean {
    // A failed backup blocks saving: the original version 1 file stays on disk
    // until a backup exists, so old client-synced stats cannot become version 2.
    if (this.legacyBackupPending) {
      if (!this.backupLegacyFile()) return false;
      this.legacyBackupPending = false;
    }
    const payload: AccountFile = {
      version: ACCOUNT_FILE_VERSION,
      accounts: Object.fromEntries(this.accounts),
    };
    const tmp = `${this.filePath}.${process.pid}.${randomInt(0, 1_000_000)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, this.filePath);
      return true;
    } catch {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // ignore cleanup failure
      }
      return false;
    }
  }
}
