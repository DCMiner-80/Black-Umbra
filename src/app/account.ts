import type { LeaderboardEntry, ServerMessage } from '../../shared/types';

export const ACCOUNT_TOKEN_KEY = 'black-umbra-account-token-v1';

function storageAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

/** Stored account session token, or '' when signed out or storage is blocked. */
export function readAccountToken(): string {
  if (!storageAvailable()) return '';
  try {
    const raw = window.localStorage.getItem(ACCOUNT_TOKEN_KEY);
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    return trimmed.length >= 16 && trimmed.length <= 128 ? trimmed : '';
  } catch {
    return '';
  }
}

export function writeAccountToken(token: string | null): void {
  if (!storageAvailable()) return;
  try {
    if (token) window.localStorage.setItem(ACCOUNT_TOKEN_KEY, token);
    else window.localStorage.removeItem(ACCOUNT_TOKEN_KEY);
  } catch {
    // Storage can be disabled or full. The session still works until reload.
  }
}

let requestSeq = 0;

/** Unique request id for account/leaderboard round trips. */
export function newRequestId(prefix = 'account'): string {
  requestSeq += 1;
  const random = Math.floor(Math.random() * 0xffffff).toString(36);
  return `${prefix}-${Date.now().toString(36)}-${requestSeq.toString(36)}-${random}`;
}

/** Returns a user-facing error, or null when the callsign is valid. */
export function validateAccountName(raw: string): string | null {
  const clean = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return 'Callsign must be at least 2 characters.';
  if (clean.length > 16) return 'Callsign must be 16 characters or fewer.';
  if (!/^[A-Za-z0-9 _.-]+$/.test(clean)) {
    return 'Use only letters, numbers, spaces, dots, dashes or underscores.';
  }
  return null;
}

/** Returns a user-facing error, or null when the passphrase is valid. */
export function validateAccountPassphrase(raw: string): string | null {
  const value = String(raw ?? '');
  if (value.length < 6) return 'Passphrase must be at least 6 characters.';
  if (value.length > 64) return 'Passphrase must be 64 characters or fewer.';
  return null;
}

export function isLeaderboardMessage(message: ServerMessage): message is Extract<ServerMessage, { type: 'leaderboard' }> {
  return message.type === 'leaderboard';
}

export function isAccountStateMessage(message: ServerMessage): message is Extract<ServerMessage, { type: 'accountState' }> {
  return message.type === 'accountState';
}

export function formatLeaderboardXp(entry: Pick<LeaderboardEntry, 'xp'>): string {
  return `${Math.max(0, Math.floor(entry.xp)).toLocaleString('en-US')} XP`;
}
