import type { IceServerConfig } from './types';

/** Hard caps for ICE server lists that come from the game server or env settings. */
export const MAX_ICE_SERVERS = 12;
export const MAX_ICE_URL_LENGTH = 200;
export const MAX_ICE_SECRET_LENGTH = 256;

/** STUN and TURN URLs only. A relay-only list can exclude STUN when asked. */
export function isIceServerUrl(raw: string, allowStun = true): boolean {
  const url = raw.trim();
  if (!url || url.length > MAX_ICE_URL_LENGTH) return false;
  if (!allowStun) return /^turns?:[^\s]+$/i.test(url);
  return /^(?:stun|turns?):[^\s]+$/i.test(url);
}

/**
 * Validate an ICE server list from the network or from env settings.
 * TURN entries need both a username and a credential; STUN entries do not.
 */
export function sanitizeIceServers(value: unknown, options: { allowStun?: boolean } = {}): IceServerConfig[] {
  const allowStun = options.allowStun !== false;
  if (!Array.isArray(value)) return [];
  const out: IceServerConfig[] = [];
  for (const item of value) {
    if (out.length >= MAX_ICE_SERVERS) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawUrls = Array.isArray(rec.urls) ? rec.urls : [rec.urls];
    const urls: string[] = [];
    for (const candidate of rawUrls) {
      if (typeof candidate !== 'string') continue;
      const url = candidate.trim();
      if (!isIceServerUrl(url, allowStun) || urls.includes(url)) continue;
      urls.push(url);
    }
    if (urls.length === 0) continue;
    const hasTurn = urls.some((url) => /^turns?:/i.test(url));
    const username = typeof rec.username === 'string' ? rec.username.trim().slice(0, MAX_ICE_SECRET_LENGTH) : '';
    const credential = typeof rec.credential === 'string' ? rec.credential.trim().slice(0, MAX_ICE_SECRET_LENGTH) : '';
    if (hasTurn && (!username || !credential)) continue;
    const entry: IceServerConfig = { urls: urls.length === 1 ? urls[0] : urls };
    if (username && credential) {
      entry.username = username;
      entry.credential = credential;
    }
    out.push(entry);
  }
  return out;
}
