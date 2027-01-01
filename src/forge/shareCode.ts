import type { ForgeDesign, ForgeObject } from '../../shared/types';
import { FORGE_MAX_OBJECTS } from '../../shared/maps';
import { cleanDesign } from './forgeStore';

export const FORGE_SHARE_PREFIX = 'BU-FORGE-1:';
export const FORGE_SHARE_MAX_CHARS = 16_384;

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64_ALPHABET[(n >>> 18) & 63];
    out += B64_ALPHABET[(n >>> 12) & 63];
    out += B64_ALPHABET[(n >>> 6) & 63];
    out += B64_ALPHABET[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += B64_ALPHABET[(n >>> 18) & 63];
    out += B64_ALPHABET[(n >>> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64_ALPHABET[(n >>> 18) & 63];
    out += B64_ALPHABET[(n >>> 12) & 63];
    out += B64_ALPHABET[(n >>> 6) & 63];
  }
  return out;
}

function base64UrlToBytes(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  if (text.length % 4 === 1) return null;
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) lookup[B64_ALPHABET.charCodeAt(i)] = i;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const value = code < 128 ? lookup[code] : -1;
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 0xff);
    }
  }
  // Reject non-canonical trailing bits so damaged codes do not silently decode.
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) return null;
  return Uint8Array.from(bytes);
}

function compactObject(obj: ForgeObject): Record<string, unknown> {
  const out: Record<string, unknown> = {
    i: obj.id,
    k: obj.kind,
    x: obj.x,
    z: obj.z,
    r: obj.rot,
  };
  if (obj.kind === 'weaponPad' && obj.item) out.t = obj.item;
  return out;
}

/**
 * Encode a Forge design as a portable share code.
 * The code is prefixed with `BU-FORGE-1:` and uses base64url text so it can be
 * pasted into chat, copied between browsers, and decoded without Node APIs.
 */
export function encodeForgeShare(design: ForgeDesign): string {
  const safe = cleanDesign(design);
  const payload = {
    n: safe.name,
    o: safe.objects.map(compactObject),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return FORGE_SHARE_PREFIX + bytesToBase64Url(bytes);
}

/**
 * Decode and sanitize a shared Forge map code.
 * Returns null for bad prefixes, oversized input, invalid base64url, invalid
 * UTF-8, malformed JSON, or object data that is not a Forge design.
 */
export function decodeForgeShare(raw: string): ForgeDesign | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim();
  if (!code || code.length > FORGE_SHARE_MAX_CHARS) return null;
  if (!code.startsWith(FORGE_SHARE_PREFIX)) return null;
  const b64 = code.slice(FORGE_SHARE_PREFIX.length);
  if (!b64) return null;
  const bytes = base64UrlToBytes(b64);
  if (!bytes || bytes.length === 0) return null;

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const data = parsed as { n?: unknown; o?: unknown };
  if (typeof data.n !== 'string' || !Array.isArray(data.o)) return null;
  if (data.o.length > FORGE_MAX_OBJECTS) return null;

  const objects: unknown[] = data.o.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const compact = item as Record<string, unknown>;
    const obj: Record<string, unknown> = {
      id: compact.i,
      kind: compact.k,
      x: compact.x,
      z: compact.z,
      rot: compact.r,
    };
    if (compact.t !== undefined) obj.item = compact.t;
    return obj;
  });

  return cleanDesign({ version: 1, name: data.n, objects: objects as ForgeObject[] });
}
