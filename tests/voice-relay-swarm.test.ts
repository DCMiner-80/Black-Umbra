// Tests for the optional TURN voice relay: env parsing, Cloudflare credential
// generation and caching, the /api/voice-config route, local .env.local loading
// and client-side ICE server validation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index';
import { VoiceRelay, readTurnTtl, readTurnUrls, staticTurnServers } from '../server/voiceRelay';
import { applyLocalVoiceRelayEnv, readLocalEnv } from '../server/localEnv';
import { buildIceServers } from '../src/voice/VoiceClient';
import { loadVoiceIceServers, resetVoiceIceServersCache, voiceConfigUrls } from '../src/app/voiceConfig';
import { sanitizeIceServers } from '../shared/iceServers';

const ROOT = process.cwd();
const read = (file: string): string => fs.readFileSync(path.join(ROOT, file), 'utf8');

const TURN_KEYS = [
  'TURN_KEY_ID',
  'TURN_KEY_API_TOKEN',
  'TURN_TTL_SECONDS',
  'TURN_URLS',
  'TURN_USERNAME',
  'TURN_CREDENTIAL',
] as const;

function clearTurnEnv(): Record<string, string | undefined> {
  const saved: Record<string, string | undefined> = {};
  for (const key of TURN_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  return saved;
}

function restoreTurnEnv(saved: Record<string, string | undefined>): void {
  for (const key of TURN_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

describe('TURN settings from the environment', () => {
  it('reads turn: and turns: URLs and drops other schemes and duplicates', () => {
    expect(
      readTurnUrls(
        'turn:a.example:80?transport=udp, turns:b.example:443?transport=tcp, stun:no.example:3478, http://bad, turn:a.example:80?transport=udp',
      ),
    ).toEqual(['turn:a.example:80?transport=udp', 'turns:b.example:443?transport=tcp']);
    expect(readTurnUrls(undefined)).toEqual([]);
  });

  it('needs TURN URLs plus a username and credential for a static relay', () => {
    expect(staticTurnServers({ TURN_URLS: 'turn:relay.example:80' })).toEqual([]);
    expect(staticTurnServers({ TURN_URLS: 'turn:relay.example:80', TURN_USERNAME: 'user' })).toEqual([]);
    expect(
      staticTurnServers({ TURN_URLS: 'turn:relay.example:80', TURN_USERNAME: 'user', TURN_CREDENTIAL: 'pass' }),
    ).toEqual([{ urls: ['turn:relay.example:80'], username: 'user', credential: 'pass' }]);
  });

  it('clamps the Cloudflare credential lifetime', () => {
    expect(readTurnTtl(undefined)).toBe(86_400);
    expect(readTurnTtl('not-a-number')).toBe(86_400);
    expect(readTurnTtl('10')).toBe(60);
    expect(readTurnTtl('9999999')).toBe(172_800);
    expect(readTurnTtl('3600')).toBe(3600);
  });

  it('drops TURN entries without credentials and keeps plain STUN entries', () => {
    const cleaned = sanitizeIceServers([
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
      { urls: 'turn:relay.example:443?transport=tcp', username: 'u' },
      { urls: 'turn:relay.example:443?transport=tcp', username: 'u', credential: 'p' },
      { urls: 'http://not-ice.example' },
      { urls: 42 },
      'garbage',
    ]);
    expect(cleaned).toEqual([
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
      { urls: 'turn:relay.example:443?transport=tcp', username: 'u', credential: 'p' },
    ]);
    const many = sanitizeIceServers(
      Array.from({ length: 20 }, (_, i) => ({ urls: `turn:relay${i}.example:443`, username: 'u', credential: 'p' })),
    );
    expect(many).toHaveLength(12);
  });

  it('adds relay servers to the STUN defaults in the voice client', () => {
    const merged = buildIceServers([
      { urls: 'turn:relay.example:443?transport=tcp', username: 'u', credential: 'p' },
    ]);
    const urls = merged.flatMap((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]));
    expect(urls).toContain('stun:stun.l.google.com:19302');
    expect(urls).toContain('turn:relay.example:443?transport=tcp');
  });
});

describe('Cloudflare Realtime TURN credentials', () => {
  const cloudflareReply = {
    iceServers: [
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:443'] },
      {
        urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'],
        username: 'opaque-user-name',
        credential: 'opaque-credential',
      },
    ],
  };

  it('generates short-lived credentials, caches them and refreshes at half the TTL', async () => {
    let now = 1_000_000;
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return { ok: true, status: 201, json: async () => cloudflareReply };
    }) as unknown as typeof fetch;
    const relay = new VoiceRelay({
      env: { TURN_KEY_ID: 'key-1', TURN_KEY_API_TOKEN: 'token-secret-1', TURN_TTL_SECONDS: '600' },
      fetchImpl,
      now: () => now,
      log: () => {},
    });
    expect(relay.configured).toBe(true);
    const first = await relay.getIceServers();
    expect(first.ok).toBe(true);
    expect(first.relay).toBe(true);
    expect(first.iceServers).toHaveLength(2);
    expect(first.iceServers[1]).toMatchObject({ username: 'opaque-user-name', credential: 'opaque-credential' });
    expect(JSON.stringify(first)).not.toContain('token-secret-1');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/key-1/credentials/generate-ice-servers');
    expect(calls[0].init.method).toBe('POST');
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer token-secret-1');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ ttl: 600 });

    now += 300_000 - 1;
    await relay.getIceServers();
    expect(calls).toHaveLength(1);

    now += 1;
    await relay.getIceServers();
    expect(calls).toHaveLength(2);
  });

  it('keeps serving the cached credentials when Cloudflare fails later', async () => {
    let now = 0;
    let fail = false;
    const fetchImpl = (async () =>
      fail
        ? { ok: false, status: 502, json: async () => ({}) }
        : { ok: true, status: 201, json: async () => cloudflareReply }) as unknown as typeof fetch;
    const relay = new VoiceRelay({
      env: { TURN_KEY_ID: 'key-1', TURN_KEY_API_TOKEN: 'token-1', TURN_TTL_SECONDS: '600' },
      fetchImpl,
      now: () => now,
      log: () => {},
    });
    const first = await relay.getIceServers();
    expect(first.relay).toBe(true);
    fail = true;
    now += 400_000;
    const second = await relay.getIceServers();
    expect(second.relay).toBe(true);
    expect(second.iceServers).toEqual(first.iceServers);
  });

  it('reports no relay when settings are incomplete or the API fails without a cache', async () => {
    const off = new VoiceRelay({ env: {}, fetchImpl: (async () => ({ ok: false })) as unknown as typeof fetch, log: () => {} });
    expect(off.configured).toBe(false);
    expect(await off.getIceServers()).toEqual({ ok: true, relay: false, iceServers: [] });

    const partial = new VoiceRelay({ env: { TURN_KEY_ID: 'only-id' }, log: () => {} });
    expect(partial.configured).toBe(false);

    const broken = new VoiceRelay({
      env: { TURN_KEY_ID: 'key-1', TURN_KEY_API_TOKEN: 'token-1' },
      fetchImpl: (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
      log: () => {},
    });
    expect(broken.configured).toBe(true);
    expect(await broken.getIceServers()).toEqual({ ok: true, relay: false, iceServers: [] });
  });
});

describe('GET /api/voice-config and local .env.local', () => {
  let savedEnv: Record<string, string | undefined>;

  beforeEach(() => {
    savedEnv = clearTurnEnv();
  });

  afterEach(() => {
    restoreTurnEnv(savedEnv);
  });

  it('serves a static relay list with CORS and reports it in /api/health', async () => {
    process.env.TURN_URLS = 'turn:relay.example:80?transport=udp, turns:relay.example:443?transport=tcp';
    process.env.TURN_USERNAME = 'player';
    process.env.TURN_CREDENTIAL = 'pass';
    const server = await startServer(0, '127.0.0.1');
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/voice-config`);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      const body = (await res.json()) as { ok: boolean; relay: boolean; iceServers: unknown };
      expect(body).toEqual({
        ok: true,
        relay: true,
        iceServers: [
          {
            urls: ['turn:relay.example:80?transport=udp', 'turns:relay.example:443?transport=tcp'],
            username: 'player',
            credential: 'pass',
          },
        ],
      });
      const health = (await (await fetch(`http://127.0.0.1:${server.port}/api/health`)).json()) as { voiceRelay: boolean };
      expect(health.voiceRelay).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('returns an empty relay list when no TURN settings are set', async () => {
    const server = await startServer(0, '127.0.0.1');
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/voice-config`);
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
      expect(await res.json()).toEqual({ ok: true, relay: false, iceServers: [] });
      const health = (await (await fetch(`http://127.0.0.1:${server.port}/api/health`)).json()) as { voiceRelay: boolean };
      expect(health.voiceRelay).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('loads TURN keys from .env.local without overriding the process environment', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'black-umbra-voice-env-'));
    try {
      fs.writeFileSync(
        path.join(dir, '.env.local'),
        'TURN_KEY_ID=file-key\nTURN_KEY_API_TOKEN="file-token"\nTURN_URLS=turn:relay.example:443\nOTHER=1\n',
      );
      const env: NodeJS.ProcessEnv = { TURN_KEY_ID: 'env-key' };
      const applied = applyLocalVoiceRelayEnv(dir, env);
      expect(applied).toEqual(['TURN_KEY_API_TOKEN', 'TURN_URLS']);
      expect(env.TURN_KEY_ID).toBe('env-key');
      expect(env.TURN_KEY_API_TOKEN).toBe('file-token');
      expect(env.TURN_URLS).toBe('turn:relay.example:443');
      expect(readLocalEnv(path.join(dir, '.env.local')).OTHER).toBe('1');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Client voice relay lookup', () => {
  afterEach(() => {
    resetVoiceIceServersCache();
  });

  it('builds /api/voice-config URLs from the socket server list', () => {
    expect(
      voiceConfigUrls([
        'wss://black-umbra.onrender.com/ws',
        'wss://black-umbra.dcminer80.dpdns.org/ws',
        'ws://127.0.0.1:3010/ws',
        'wss://black-umbra.onrender.com/ws',
      ]),
    ).toEqual([
      'https://black-umbra.onrender.com/api/voice-config',
      'https://black-umbra.dcminer80.dpdns.org/api/voice-config',
      'http://127.0.0.1:3010/api/voice-config',
    ]);
  });

  it('skips static HTML replies, uses the next game server and caches the relay list', async () => {
    resetVoiceIceServersCache();
    let now = 5000;
    const calls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      calls.push(String(url));
      if (String(url).includes('static.example')) {
        return {
          ok: true,
          json: async () => {
            throw new SyntaxError('Unexpected token <');
          },
        };
      }
      return {
        ok: true,
        json: async () => ({
          ok: true,
          relay: true,
          iceServers: [{ urls: 'turn:relay.example:443?transport=tcp', username: 'u1', credential: 'p1' }],
        }),
      };
    }) as unknown as typeof fetch;
    const urls = ['https://static.example/api/voice-config', 'https://game.example/api/voice-config'];
    const servers = await loadVoiceIceServers(fetchImpl, urls, () => now);
    expect(calls).toEqual(urls);
    expect(servers).toEqual([{ urls: 'turn:relay.example:443?transport=tcp', username: 'u1', credential: 'p1' }]);

    now += 1000;
    expect(await loadVoiceIceServers(fetchImpl, urls, () => now)).toEqual(servers);
    expect(calls).toHaveLength(2);

    now += 5 * 60_000;
    await loadVoiceIceServers(fetchImpl, urls, () => now);
    expect(calls).toHaveLength(4);
  });

  it('returns an empty list when no server has relay settings or all servers fail', async () => {
    resetVoiceIceServersCache();
    const noRelay = (async () => ({
      ok: true,
      json: async () => ({ ok: true, relay: false, iceServers: [] }),
    })) as unknown as typeof fetch;
    expect(await loadVoiceIceServers(noRelay, ['https://game.example/api/voice-config'], () => 1)).toEqual([]);

    resetVoiceIceServersCache();
    const offline = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await loadVoiceIceServers(offline, ['https://game.example/api/voice-config'], () => 1)).toEqual([]);
  });

  it('wires relay settings from App through VoicePanel into VoiceClient', () => {
    const client = read('src/voice/VoiceClient.ts');
    expect(client).toContain('iceServers?: RTCIceServer[]');
    expect(client).toContain('buildIceServers(this.iceServers)');
    expect(client).toContain('rec.pc.setConfiguration?.(configuration)');
    const panel = read('src/voice/VoicePanel.tsx');
    expect(panel).toContain('iceServers?: RTCIceServer[]');
    expect(panel).toContain('clientRef.current?.setIceServers(iceServers)');
    const app = read('src/App.tsx');
    expect(app).toContain('loadVoiceIceServers');
    expect(app).toContain('iceServers={voiceIceServers}');
  });

  it('declares TURN settings in render.yaml and documents the relay keys', () => {
    const yaml = read('render.yaml');
    for (const key of ['TURN_KEY_ID', 'TURN_KEY_API_TOKEN', 'TURN_URLS', 'TURN_USERNAME', 'TURN_CREDENTIAL', 'TURN_TTL_SECONDS']) {
      expect(yaml).toContain(key);
    }
    const doc = read('docs/voice-relay.md');
    expect(doc).toContain('TURN_KEY_ID');
    expect(doc).toContain('TURN_KEY_API_TOKEN');
    expect(doc).toContain('/api/voice-config');
    expect(doc).toContain('turn.cloudflare.com');
    expect(doc).toContain('Metered');
    expect(read('docs/cloud-hosting.md')).toContain('docs/voice-relay.md');
    expect(read('README.md')).toContain('docs/voice-relay.md');
  });
});
