import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CLOUD_SAVE_PREFIX = 'BU-BACKUP-1:';
export const CLOUD_SAVE_LIMITS = {
  maxEntries: 500,
  maxDataChars: 60_000,
  codeLength: 12,
} as const;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface CloudEntry {
  data: string;
  updatedAt: number;
}

interface CloudFile {
  version: 1;
  entries: Record<string, CloudEntry>;
}

export type CloudSaveResult =
  | { ok: true; code: string; updatedAt: number }
  | { ok: false; message: string };

export type CloudLoadResult =
  | { ok: true; code: string; data: string; updatedAt: number }
  | { ok: false; message: string };

export interface CloudSaveStoreOptions {
  filePath?: string;
  maxEntries?: number;
}

/** Accepts BU-XXXX-XXXX-XXXX (case-insensitive, optional dashes/spaces) and returns the canonical code. */
export function normalizeCloudCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const compact = raw.trim().toUpperCase().replace(/[\s-]/g, '');
  if (!compact.startsWith('BU') || compact.length !== 2 + CLOUD_SAVE_LIMITS.codeLength) return null;
  const body = compact.slice(2);
  for (const ch of body) {
    if (!CODE_ALPHABET.includes(ch)) return null;
  }
  return `BU-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

function makeCode(): string {
  let body = '';
  for (let i = 0; i < CLOUD_SAVE_LIMITS.codeLength; i++) {
    body += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return `BU-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

function validData(data: unknown): data is string {
  return (
    typeof data === 'string' &&
    data.length >= CLOUD_SAVE_PREFIX.length &&
    data.length <= CLOUD_SAVE_LIMITS.maxDataChars &&
    data.startsWith(CLOUD_SAVE_PREFIX)
  );
}

function validEntry(raw: unknown): raw is CloudEntry {
  if (!raw || typeof raw !== 'object') return false;
  const entry = raw as { data?: unknown; updatedAt?: unknown };
  return validData(entry.data) && typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt);
}

function defaultFilePath(): string {
  const configured = (process.env.CLOUD_SAVE_FILE ?? '').trim();
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), 'data', 'cloud-saves.json');
}

/**
 * Small persistent recovery-code backup store. Backup strings are opaque to the
 * server: they are validated for prefix and size, stored as-is, and never logged.
 */
export class CloudSaveStore {
  private readonly filePath: string;
  private readonly maxEntries: number;
  private readonly entries = new Map<string, CloudEntry>();

  constructor(options: CloudSaveStoreOptions = {}) {
    this.filePath = options.filePath ? path.resolve(options.filePath) : defaultFilePath();
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? CLOUD_SAVE_LIMITS.maxEntries));
    this.loadFromDisk();
  }

  save(data: unknown, code?: unknown): CloudSaveResult {
    if (!validData(data)) {
      return { ok: false, message: 'Cloud save data is invalid or too large.' };
    }

    let target: string;
    let previous: CloudEntry | undefined;
    if (code !== undefined && code !== null && String(code).trim() !== '') {
      const normalized = normalizeCloudCode(code);
      if (!normalized) return { ok: false, message: 'Cloud save code is invalid.' };
      previous = this.entries.get(normalized);
      if (!previous) return { ok: false, message: 'Cloud save code not found. Check the recovery code.' };
      target = normalized;
    } else {
      let generated = makeCode();
      let guard = 0;
      while (this.entries.has(generated) && guard++ < 20) generated = makeCode();
      if (this.entries.has(generated)) {
        return { ok: false, message: 'Cloud saves are busy. Try again.' };
      }
      target = generated;
    }

    let evicted: { code: string; entry: CloudEntry } | null = null;
    if (!previous && this.entries.size >= this.maxEntries) {
      let oldestCode: string | null = null;
      let oldestAt = Infinity;
      for (const [key, entry] of this.entries) {
        if (entry.updatedAt < oldestAt) {
          oldestAt = entry.updatedAt;
          oldestCode = key;
        }
      }
      if (oldestCode) {
        const oldest = this.entries.get(oldestCode);
        if (oldest) evicted = { code: oldestCode, entry: oldest };
        this.entries.delete(oldestCode);
      }
    }

    const updatedAt = previous ? Math.max(Date.now(), previous.updatedAt + 1) : Date.now();
    const entry: CloudEntry = { data, updatedAt };
    this.entries.set(target, entry);
    const persisted = this.persist();
    if (!persisted) {
      if (previous) this.entries.set(target, previous);
      else this.entries.delete(target);
      if (evicted) this.entries.set(evicted.code, evicted.entry);
      return { ok: false, message: 'Cloud saves are temporarily unavailable.' };
    }
    return { ok: true, code: target, updatedAt };
  }

  load(code: unknown): CloudLoadResult {
    const normalized = normalizeCloudCode(code);
    if (!normalized) return { ok: false, message: 'Cloud save code is invalid.' };
    const entry = this.entries.get(normalized);
    if (!entry) return { ok: false, message: 'Cloud save not found. Check the recovery code.' };
    return { ok: true, code: normalized, data: entry.data, updatedAt: entry.updatedAt };
  }

  private loadFromDisk(): void {
    let raw: string;
    try {
      raw = fs.readFileSync(this.filePath, 'utf8');
    } catch {
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<CloudFile>;
      if (!parsed || parsed.version !== 1 || !parsed.entries || typeof parsed.entries !== 'object') return;
      for (const [key, value] of Object.entries(parsed.entries)) {
        const code = normalizeCloudCode(key);
        if (!code || !validEntry(value)) continue;
        this.entries.set(code, { data: value.data, updatedAt: value.updatedAt });
      }
    } catch {
      // Corrupt files are ignored. The next save replaces them with a clean file.
    }
  }

  private persist(): boolean {
    const payload: CloudFile = {
      version: 1,
      entries: Object.fromEntries(this.entries),
    };
    const tmp = `${this.filePath}.${process.pid}.${randomInt(0, 1_000_000)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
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
