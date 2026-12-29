import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

describe('Cloud hosting configuration', () => {
  it('Render blueprint keeps the service awake with persistent saves and accounts', () => {
    const yaml = read('render.yaml');
    expect(yaml).toContain('plan: starter');
    expect(yaml).toContain('buildCommand: npm ci --include=dev && npm run build');
    expect(yaml).toContain('key: NODE_VERSION');
    expect(yaml).toContain('value: 22');
    expect(yaml).toContain('healthCheckPath: /api/health');
    expect(yaml).toContain('mountPath: /var/data');
    expect(yaml).toContain('CLOUD_SAVE_FILE');
    expect(yaml).toContain('value: /var/data/cloud-saves.json');
    expect(yaml).toContain('ACCOUNT_FILE');
    expect(yaml).toContain('value: /var/data/accounts.json');
    expect(yaml).toContain('DEVELOPER_MODE_KEY');
    expect(yaml).toContain('ALLOWED_ORIGINS');
    expect(yaml).toContain('HOST');
    expect(yaml).toContain('0.0.0.0');
  });

  it('Dockerfile stores cloud saves and accounts in the /var/data volume', () => {
    const docker = read('Dockerfile');
    expect(docker).toContain('ENV PORT=10000');
    expect(docker).toContain('ENV HOST=0.0.0.0');
    expect(docker).toContain('RUN npm ci --include=dev');
    expect(docker).toContain('ENV NODE_ENV=production');
    expect(docker.indexOf('ENV NODE_ENV=production')).toBeGreaterThan(docker.indexOf('RUN npm run build'));
    expect(docker.indexOf('ENV NODE_ENV=production')).toBeLessThan(docker.indexOf('CMD ["npm", "start"]'));
    expect(docker).toContain('ENV CLOUD_SAVE_FILE=/var/data/cloud-saves.json');
    expect(docker).toContain('ENV ACCOUNT_FILE=/var/data/accounts.json');
    expect(docker).toContain('VOLUME ["/var/data"]');
    expect(docker).toContain('EXPOSE 10000');
  });

  it('documents the Render blueprint, verification steps and Freebuff websocket build', () => {
    const doc = read('docs/cloud-hosting.md');
    expect(doc).toContain('https://render.com/deploy?repo=https://github.com/DCMiner-80/Black-Umbra');
    expect(doc).toContain('/api/health');
    expect(doc).toContain('VITE_WS_URL=wss://<service-host>/ws');
    expect(doc).toContain('$env:VITE_WS_URL="wss://<service-host>/ws"');
    expect(doc).toContain('npm ci --include=dev');
    expect(doc).toContain('VITE_WS_FALLBACK_URLS');
    expect(doc).toContain('/var/data/accounts.json');
    expect(doc).toContain('not live until');
  });
});

describe('WebSocket server fallback chain', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('tries the configured cloud server, then explicit fallbacks, then the public server', async () => {
    vi.stubEnv('VITE_WS_URL', 'wss://black-umbra.onrender.com/ws');
    vi.stubEnv('VITE_WS_FALLBACK_URLS', ' wss://black-umbra.dcminer80.dpdns.org/ws , wss://backup.example/ws ');
    vi.stubGlobal('window', {
      location: { protocol: 'https:', host: 'black-umbra-orions-descent-my57cf.freebuff.site', hostname: 'black-umbra-orions-descent-my57cf.freebuff.site' },
    });
    const { resolveSocketUrls } = await import('../src/app/socket');
    expect(resolveSocketUrls()).toEqual([
      'wss://black-umbra.onrender.com/ws',
      'wss://black-umbra.dcminer80.dpdns.org/ws',
      'wss://backup.example/ws',
    ]);
  });

  it('adds the public game server after the cloud server when no explicit fallback is set', async () => {
    vi.stubEnv('VITE_WS_URL', 'wss://black-umbra.onrender.com/ws');
    vi.stubEnv('VITE_WS_FALLBACK_URLS', '');
    vi.stubGlobal('window', {
      location: { protocol: 'https:', host: 'example.freebuff.site', hostname: 'example.freebuff.site' },
    });
    const { resolveSocketUrls } = await import('../src/app/socket');
    expect(resolveSocketUrls()).toEqual([
      'wss://black-umbra.onrender.com/ws',
      'wss://black-umbra.dcminer80.dpdns.org/ws',
    ]);
  });

  it('keeps localhost testing local with same-origin only', async () => {
    vi.stubEnv('VITE_WS_URL', '');
    vi.stubEnv('VITE_WS_FALLBACK_URLS', 'not-a-url');
    vi.stubGlobal('window', {
      location: { protocol: 'http:', host: '127.0.0.1:3010', hostname: '127.0.0.1' },
    });
    const { resolveSocketUrls } = await import('../src/app/socket');
    expect(resolveSocketUrls()).toEqual(['ws://127.0.0.1:3010/ws']);
  });
});

describe('Community listing kit and CI browser checks', () => {
  it('has ready-to-paste listing text, tags and a hover-video feature request', () => {
    const doc = read('docs/community-listing.md');
    expect(doc).toContain('Title options');
    expect(doc).toContain('Short blurb');
    expect(doc).toContain('Full description');
    expect(doc).toContain('Tags');
    expect(doc).toContain('hover');
    expect(doc).toContain('M.O.A.B.');
    expect(doc).toContain('15 seconds');
    expect(doc).toContain('https://black-umbra.dcminer80.dpdns.org/');
    expect(doc).toContain('scripts/capture-listing-shot.mjs');
  });

  it('CI runs a headless browser job against the built game', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain('browser:');
    expect(ci).toContain('npx playwright install --with-deps chromium');
    expect(ci).toContain('node scripts/browser-ci.mjs');
    expect(ci).toContain('npm run build');
    const script = read('scripts/browser-ci.mjs');
    expect(script).toContain('video.menu-trailer-video');
    expect(script).toContain('/video/menu-loop.mp4');
    expect(script).toContain('.menu-music-toggle');
    expect(script).toContain('[data-settings-music="on"]');
    expect(script).toContain('[data-lobby-music="on"]');
    expect(script).toContain('[data-pause-music="on"]');
    expect(script).toContain('.trailer-cc-toggle');
    expect(script).toContain('.trailer-text-version');
    expect(script).toContain('.onboarding-guide');
    expect(script).toContain('PRACTICE RANGE');
    expect(script).toContain('CLOUD_SAVE_FILE');
    expect(script).toContain('ACCOUNT_FILE');
    expect(script).toContain('process.exit(failed.length ? 1 : 0)');
  });

  it('listing screenshot script captures menu, trailer modal and gameplay', () => {
    const script = read('scripts/capture-listing-shot.mjs');
    expect(script).toContain("snap(page, 'menu')");
    expect(script).toContain("snap(page, 'trailer-modal')");
    expect(script).toContain("snap(page, 'gameplay')");
    expect(script).toContain('PRACTICE RANGE');
    expect(script).toContain('os.tmpdir()');
  });
});
