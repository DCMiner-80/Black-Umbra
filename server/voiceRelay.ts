import { isIceServerUrl, sanitizeIceServers } from '../shared/iceServers';
import type { IceServerConfig, VoiceConfigResponse } from '../shared/types';

export const CLOUDFLARE_TURN_API = 'https://rtc.live.cloudflare.com/v1/turn/keys';
export const TURN_TTL_MIN_SECONDS = 60;
export const TURN_TTL_MAX_SECONDS = 172_800;
export const TURN_TTL_DEFAULT_SECONDS = 86_400;

function envText(env: NodeJS.ProcessEnv, key: string, maxLength = 512): string {
  const raw = env[key];
  return typeof raw === 'string' ? raw.trim().slice(0, maxLength) : '';
}

/** Comma- or space-separated turn: and turns: URLs from TURN_URLS. */
export function readTurnUrls(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (raw ?? '').split(/[,\s]+/)) {
    const url = part.trim();
    if (!isIceServerUrl(url, false) || out.includes(url)) continue;
    out.push(url);
    if (out.length >= 12) break;
  }
  return out;
}

/** Static relay settings for providers that give a fixed username and password. */
export function staticTurnServers(env: NodeJS.ProcessEnv): IceServerConfig[] {
  const urls = readTurnUrls(env.TURN_URLS);
  const username = envText(env, 'TURN_USERNAME', 256);
  const credential = envText(env, 'TURN_CREDENTIAL', 256);
  if (urls.length === 0 || !username || !credential) return [];
  return [{ urls, username, credential }];
}

/** Clamp TURN_TTL_SECONDS to the range Cloudflare accepts. */
export function readTurnTtl(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return TURN_TTL_DEFAULT_SECONDS;
  return Math.max(TURN_TTL_MIN_SECONDS, Math.min(TURN_TTL_MAX_SECONDS, Math.round(n)));
}

export interface VoiceRelayDeps {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (message: string) => void;
}

interface RelayCache {
  iceServers: IceServerConfig[];
  expiresAt: number;
}

/**
 * Builds the ICE server list for voice chat. It supports two TURN modes:
 * 1. Cloudflare Realtime TURN (TURN_KEY_ID + TURN_KEY_API_TOKEN). Short-lived
 *    credentials are generated on the server and cached in memory. The key
 *    secret never leaves the server.
 * 2. A static relay (TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL) for providers
 *    such as Metered.
 * With no settings it returns an empty list, and voice uses STUN only.
 */
export class VoiceRelay {
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl: typeof fetch | null;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private cache: RelayCache | null = null;
  private pending: Promise<IceServerConfig[]> | null = null;

  constructor(deps: VoiceRelayDeps = {}) {
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
    this.now = deps.now ?? Date.now;
    this.log = deps.log ?? ((message: string) => console.warn(message));
  }

  private get keyId(): string {
    return envText(this.env, 'TURN_KEY_ID', 256);
  }

  private get keyToken(): string {
    return envText(this.env, 'TURN_KEY_API_TOKEN', 512);
  }

  /** True when either TURN mode has its required settings. */
  get configured(): boolean {
    if (staticTurnServers(this.env).length > 0) return true;
    return Boolean(this.keyId && this.keyToken);
  }

  /** ICE servers for the browser. Never throws and never includes the key secret. */
  async getIceServers(): Promise<VoiceConfigResponse> {
    const staticServers = staticTurnServers(this.env);
    if (staticServers.length > 0) return { ok: true, relay: true, iceServers: staticServers };
    if (!this.keyId || !this.keyToken) return { ok: true, relay: false, iceServers: [] };
    const now = this.now();
    if (this.cache && now < this.cache.expiresAt) {
      return { ok: true, relay: true, iceServers: this.cache.iceServers };
    }
    const fresh = await this.fetchCloudflare();
    if (fresh.length > 0) return { ok: true, relay: true, iceServers: fresh };
    // Serve the previous credentials while they last if a refresh failed.
    if (this.cache) return { ok: true, relay: true, iceServers: this.cache.iceServers };
    return { ok: true, relay: false, iceServers: [] };
  }

  private fetchCloudflare(): Promise<IceServerConfig[]> {
    if (this.pending) return this.pending;
    const task = this.requestCloudflare().finally(() => {
      this.pending = null;
    });
    this.pending = task;
    return task;
  }

  private async requestCloudflare(): Promise<IceServerConfig[]> {
    const fetchImpl = this.fetchImpl;
    if (!fetchImpl) {
      this.log('[voice-relay] fetch is not available; TURN credentials were not generated');
      return [];
    }
    const ttl = readTurnTtl(this.env.TURN_TTL_SECONDS);
    const url = `${CLOUDFLARE_TURN_API}/${encodeURIComponent(this.keyId)}/credentials/generate-ice-servers`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.keyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl }),
      });
    } catch (error) {
      this.log(`[voice-relay] Cloudflare TURN request failed: ${error instanceof Error ? error.message : 'network error'}`);
      return [];
    }
    if (!res.ok) {
      this.log(`[voice-relay] Cloudflare TURN request returned HTTP ${res.status}`);
      return [];
    }
    let body: { iceServers?: unknown } | null = null;
    try {
      body = (await res.json()) as { iceServers?: unknown } | null;
    } catch {
      this.log('[voice-relay] Cloudflare TURN reply was not JSON');
      return [];
    }
    const servers = sanitizeIceServers(body?.iceServers, { allowStun: true });
    if (servers.length === 0) {
      this.log('[voice-relay] Cloudflare TURN reply had no usable iceServers');
      return [];
    }
    // Refresh halfway through the TTL so new peers always get valid credentials.
    const cacheMs = Math.max(30_000, (ttl * 1000) / 2);
    this.cache = { iceServers: servers, expiresAt: this.now() + cacheMs };
    return servers;
  }
}
