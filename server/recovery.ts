import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * One-time account recovery codes. Codes carry 60 random bits, so each one is
 * stored as a salted HMAC-SHA-256 digest (fast, never blocks the event loop).
 */
export const RECOVERY_CODE_COUNT = 8;

// No I, O, 0 or 1 so codes are easy to read and type.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 12;
const CODE_PREFIX = 'RC';

export interface StoredRecoveryCode {
  salt: string;
  hash: string;
}

function randomCode(): string {
  // 32 symbols: every byte maps to one symbol without bias (256 % 32 === 0).
  const bytes = randomBytes(CODE_LENGTH);
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    out += CODE_ALPHABET[bytes[i] & 31];
  }
  return out;
}

function hashCode(code: string, saltHex: string): string {
  return createHmac('sha256', Buffer.from(saltHex, 'hex')).update(code).digest('hex');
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

/** Generate unique plain codes and their stored salted hashes. */
export function generateRecoveryCodes(count: number = RECOVERY_CODE_COUNT): { plain: string[]; stored: StoredRecoveryCode[] } {
  const safeCount = Number.isFinite(count) ? Math.max(1, Math.min(64, Math.floor(count))) : RECOVERY_CODE_COUNT;
  const plain: string[] = [];
  const stored: StoredRecoveryCode[] = [];
  const seen = new Set<string>();
  while (plain.length < safeCount) {
    const code = randomCode();
    if (seen.has(code)) continue;
    seen.add(code);
    const salt = randomBytes(16).toString('hex');
    plain.push(code);
    stored.push({ salt, hash: hashCode(code, salt) });
  }
  return { plain, stored };
}

/**
 * Accept 'RC-XXXX-XXXX-XXXX', spaces/dashes/case variants, or a bare 12-char
 * code. Returns the canonical 12-char uppercase code, or null.
 */
export function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, '');
  if (!cleaned) return null;
  const body = cleaned.length === CODE_LENGTH + CODE_PREFIX.length && cleaned.startsWith(CODE_PREFIX)
    ? cleaned.slice(CODE_PREFIX.length)
    : cleaned;
  if (body.length !== CODE_LENGTH) return null;
  for (let i = 0; i < body.length; i += 1) {
    if (!CODE_ALPHABET.includes(body[i])) return null;
  }
  return body;
}

/** Format a canonical code as 'RC-XXXX-XXXX-XXXX'. */
export function displayRecoveryCode(canonical: string): string {
  const body = String(canonical ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const code = body.length === CODE_LENGTH + 2 && body.startsWith(CODE_PREFIX) ? body.slice(2) : body;
  if (code.length !== CODE_LENGTH) return canonical;
  return `${CODE_PREFIX}-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
}

/** Return the index of the matching stored code, or -1. Never throws. */
export function verifyRecoveryCode(raw: unknown, stored: readonly StoredRecoveryCode[]): number {
  try {
    const canonical = normalizeRecoveryCode(raw);
    if (!canonical || !Array.isArray(stored) || stored.length === 0) return -1;
    let match = -1;
    for (let i = 0; i < stored.length; i += 1) {
      const entry = validStoredRecoveryCode(stored[i]);
      if (!entry) continue;
      const attempt = hashCode(canonical, entry.salt);
      // Keep checking every entry so timing does not reveal which index matched.
      if (safeEqualHex(attempt, entry.hash) && match === -1) match = i;
    }
    return match;
  } catch {
    return -1;
  }
}

export function validStoredRecoveryCode(raw: unknown): StoredRecoveryCode | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Partial<StoredRecoveryCode>;
  if (typeof entry.salt !== 'string' || !/^[0-9a-f]{32}$/i.test(entry.salt)) return null;
  if (typeof entry.hash !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.hash)) return null;
  return { salt: entry.salt.toLowerCase(), hash: entry.hash.toLowerCase() };
}
