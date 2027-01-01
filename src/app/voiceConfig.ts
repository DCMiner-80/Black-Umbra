import type { VoiceConfigResponse } from '../../shared/types';
import { sanitizeIceServers } from '../../shared/iceServers';
import { resolveSocketUrls } from './socket';

const FETCH_TIMEOUT_MS = 4000;
const CACHE_MS = 5 * 60_000;
const EMPTY_CACHE_MS = 30_000;

/** Turn the game server WebSocket URLs into voice-config HTTP endpoints. */
export function voiceConfigUrls(urls: string[] = resolveSocketUrls()): string[] {
  const out: string[] = [];
  for (const raw of urls) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') continue;
      parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
      parsed.pathname = '/api/voice-config';
      parsed.search = '';
      parsed.hash = '';
      const href = parsed.toString();
      if (!out.includes(href)) out.push(href);
    } catch {
      // Skip a malformed server URL; the next candidate may still work.
    }
  }
  return out;
}

let cached: { urlsKey: string; servers: RTCIceServer[]; expiresAt: number } | null = null;

async function readVoiceConfig(fetchImpl: typeof fetch, url: string): Promise<VoiceConfigResponse | null> {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<VoiceConfigResponse> | null;
    if (!body || body.ok !== true || !Array.isArray(body.iceServers)) return null;
    return { ok: true, relay: body.relay === true, iceServers: body.iceServers };
  } catch {
    // A static host may answer with HTML instead of JSON; try the next server.
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Ask the game server for TURN relay settings. It tries each game server in
 * order, the same order the WebSocket connection uses, and returns an empty
 * list when no server has relay settings. TURN entries include short-lived
 * credentials, so a successful reply is cached for a few minutes.
 */
export async function loadVoiceIceServers(
  fetchImpl: typeof fetch = fetch,
  urls: string[] = voiceConfigUrls(),
  now: () => number = Date.now,
): Promise<RTCIceServer[]> {
  const urlsKey = urls.join('|');
  if (cached && cached.urlsKey === urlsKey && now() < cached.expiresAt) return cached.servers;
  for (const url of urls) {
    const reply = await readVoiceConfig(fetchImpl, url);
    if (!reply) continue;
    const servers: RTCIceServer[] = sanitizeIceServers(reply.iceServers, { allowStun: true });
    const hasTurn = servers.some((server) => {
      const list = Array.isArray(server.urls) ? server.urls : [server.urls];
      return list.some((entry) => /^turns?:/i.test(entry));
    });
    cached = { urlsKey, servers, expiresAt: now() + (hasTurn ? CACHE_MS : EMPTY_CACHE_MS) };
    return servers;
  }
  return [];
}

/** Clear the cached voice config (used by tests). */
export function resetVoiceIceServersCache(): void {
  cached = null;
}
