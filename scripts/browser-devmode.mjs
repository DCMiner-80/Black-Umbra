// Developer Mode browser QA.
// Spawns its own production server with an ephemeral random DEVELOPER_MODE_KEY, verifies the
// Settings -> Developer flow, checks server-granted Developer Mode in a live match, and confirms the
// frag damage test hurts a normal player but not the verified developer. The key is never printed
// or written to disk.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const SHOTS = process.env.SHOTS_DIR || 'screenshots/browser-devmode';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const pageErrors = [];
const netErrors = [];
const consoleSamples = [];
const screenshots = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
let activePage = null;
let serverProc = null;
let serverPort = null;
let serverStderr = '';
const devKey = randomBytes(24).toString('base64url');
const wrongKey = `wrong-${randomBytes(6).toString('hex')}`;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function shot(page, name) {
  const p = `${SHOTS}/${name}.png`;
  await page.screenshot({ path: p, timeout: 30000 });
  screenshots.push(p);
  return p;
}

async function waitFor(pred, timeoutMs, intervalMs = 90) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await pred();
    if (v) return { ok: true, elapsed: Date.now() - start, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, elapsed: Date.now() - start, value: null };
}

function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function startTempServer() {
  serverPort = await freePort();
  // Run the tsx CLI through Node itself so this works on Windows as well as POSIX
  // (the bare .bin/tsx shim is not executable without a shell on Windows).
  const tsxCli = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  serverProc = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
    cwd: process.cwd(),
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(serverPort),
      DEVELOPER_MODE_KEY: devKey,
    },
  });
  serverProc.on('error', (err) => { serverStderr += String(err); });
  serverProc.stderr?.on('data', (d) => { serverStderr += String(d); });
  const base = `http://127.0.0.1:${serverPort}`;
  for (let i = 0; i < 100; i++) {
    if (serverProc.exitCode !== null) throw new Error(`temp server exited early (${serverProc.exitCode}): ${serverStderr.slice(0, 300)}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return base;
    } catch {
      // Keep waiting for the server to listen.
    }
    await sleep(200);
  }
  throw new Error('temp server did not become ready');
}

async function stopTempServer() {
  if (!serverProc || !serverProc.pid) return;
  try { process.kill(-serverProc.pid, 'SIGTERM'); } catch { try { serverProc.kill('SIGTERM'); } catch { /* ignore */ } }
  await sleep(500);
  try { process.kill(-serverProc.pid, 'SIGKILL'); } catch { try { serverProc.kill('SIGKILL'); } catch { /* ignore */ } }
  serverProc = null;
}

const initScript = () => {
  try {
    const key = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
    window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: true }));
  } catch {
    // Ignore storage errors.
  }
  const NativeSocket = window.WebSocket;
  window.__buProbe = {
    youId: null,
    phase: null,
    me: null,
    players: [],
    lastInput: null,
    snapshots: 0,
    minHealth: Infinity,
    minShield: Infinity,
    everDead: false,
    sawDeveloperMode: false,
    wire: [],
  };
  class ProbeSocket extends NativeSocket {
    constructor(...args) {
      super(...args);
      const nativeSend = this.send.bind(this);
      this.send = (data) => {
        try {
          if (typeof data === 'string') {
            const msg = JSON.parse(data);
            if (msg.type !== 'gameInput' && msg.type !== 'ping') {
              window.__buProbe.wire.push({ dir: 'out', t: Date.now(), type: msg.type, detail: msg.type === 'voicePresence' ? `${Boolean(msg.muted)}/${Boolean(msg.speaking)}` : msg.type === 'setDevMode' ? `enabled=${Boolean(msg.enabled)}` : msg.roomId ?? '' });
              if (window.__buProbe.wire.length > 60) window.__buProbe.wire.shift();
            }
            if (msg.type === 'gameInput' && msg.input) {
              const i = msg.input;
              window.__buProbe.lastInput = {
                yaw: i.yaw ?? 0,
                pitch: i.pitch ?? 0,
                zoom: Boolean(i.zoom),
                fire: Boolean(i.fire),
                forward: i.forward ?? 0,
                sprint: Boolean(i.sprint),
                grenade: i.grenade ?? null,
              };
            }
          }
        } catch {
          // Ignore non-JSON frames.
        }
        return nativeSend(data);
      };
      this.addEventListener('message', (event) => {
        try {
          if (typeof event.data !== 'string') return;
          const msg = JSON.parse(event.data);
          if (msg.type !== 'snapshot' && msg.type !== 'roomList' && msg.type !== 'pong' && msg.type !== 'voicePresence' && msg.type !== 'chat') {
            const w = window.__buProbe.wire;
            w.push({ dir: 'in', t: Date.now(), type: msg.type, detail: msg.room ? `${msg.room.id}:${msg.room.status}` : msg.type === 'devMode' ? `unlocked=${Boolean(msg.unlocked)} enabled=${Boolean(msg.enabled)}` : msg.message ?? '' });
            if (w.length > 60) w.shift();
          }
          if (msg.type !== 'snapshot' || !msg.snapshot) return;
          const s = msg.snapshot;
          const p = window.__buProbe;
          p.snapshots++;
          p.youId = s.youId ?? null;
          p.phase = s.phase ?? null;
          if (Array.isArray(s.players)) {
            p.players = s.players.map((pl) => ({
              id: pl.id,
              name: pl.name,
              team: pl.team,
              isBot: Boolean(pl.isBot),
              x: pl.x,
              y: pl.y,
              z: pl.z,
              yaw: pl.yaw,
              pitch: pl.pitch,
              alive: Boolean(pl.alive),
              health: pl.health,
              shield: pl.shield,
              maxShield: pl.maxShield,
              frags: pl.frags,
              developerMode: Boolean(pl.developerMode),
            }));
            p.me = p.players.find((x) => x.id === s.youId) ?? null;
            if (p.phase === 'playing' && p.me) {
              p.minHealth = Math.min(p.minHealth, p.me.health);
              p.minShield = Math.min(p.minShield, p.me.shield);
              p.everDead = p.everDead || !p.me.alive;
              p.sawDeveloperMode = p.sawDeveloperMode || p.me.developerMode;
            }
          }
        } catch {
          // Ignore malformed frames.
        }
      });
    }
  }
  Object.defineProperty(window, 'WebSocket', { value: ProbeSocket, configurable: true, writable: true });
};

function watch(page, label) {
  page.on('pageerror', (err) => pageErrors.push(`[${label}] pageerror: ${err.message}`));
  page.on('console', (msg) => {
    const text = msg.text();
    consoleSamples.push(`[${label}] ${msg.type()}: ${text}`);
    if (msg.type() !== 'error') return;
    if (text.toLowerCase().includes('favicon')) return;
    pageErrors.push(`[${label}] console: ${text}`);
  });
  page.on('requestfailed', (req) => {
    if (req.url().includes('favicon')) return;
    netErrors.push(`[${label}] ${req.method()} ${req.url()} — ${req.failure()?.errorText ?? 'failed'}`);
  });
}

async function waitOnline(page) {
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });
}

async function resetProbeVitals(page) {
  await page.evaluate(() => {
    const p = window.__buProbe;
    if (!p) return;
    p.minHealth = Infinity;
    p.minShield = Infinity;
    p.everDead = false;
    p.sawDeveloperMode = false;
  });
}

async function readProbe(page) {
  return page.evaluate(() => {
    const p = window.__buProbe || {};
    return {
      youId: p.youId ?? null,
      phase: p.phase ?? null,
      me: p.me ? { ...p.me } : null,
      players: Array.isArray(p.players) ? p.players.map((x) => ({ ...x })) : [],
      lastInput: p.lastInput ? { ...p.lastInput } : null,
      snapshots: p.snapshots ?? 0,
      minHealth: Number.isFinite(p.minHealth) ? p.minHealth : null,
      minShield: Number.isFinite(p.minShield) ? p.minShield : null,
      everDead: Boolean(p.everDead),
      sawDeveloperMode: Boolean(p.sawDeveloperMode),
    };
  });
}

async function readHud(page) {
  return page.evaluate(() => {
    const text = (sel) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) };
    };
    const hud = document.querySelector('.bu-game-root > .bu-hud');
    const badge = document.querySelector('[data-ref="devBadge"]');
    const bcs = badge ? getComputedStyle(badge) : null;
    const num = (el) => {
      const v = parseInt(el?.textContent ?? '', 10);
      return Number.isFinite(v) ? v : null;
    };
    return {
      viewport: { width: innerWidth, height: innerHeight },
      hudClass: hud?.className ?? '',
      locked: Boolean(hud?.classList.contains('locked')),
      paused: Boolean(hud?.classList.contains('paused')),
      dead: Boolean(hud?.classList.contains('dead-local')),
      respawnShown: Boolean(document.querySelector('[data-ref="respawn"]')?.classList.contains('show')),
      frag: num(document.querySelector('[data-ref="fragCount"]')),
      fragLabel: document.querySelector('[data-ref="fragCount"]')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      weapon: text('[data-ref="weaponName"]'),
      compass: text('[data-ref="compassBearing"]'),
      devBadge: {
        exists: Boolean(badge),
        shown: Boolean(badge?.classList.contains('show')),
        display: bcs?.display ?? '',
        visibility: bcs?.visibility ?? '',
        opacity: bcs ? Number(bcs.opacity) : 0,
        rect: rect(badge),
        text: badge?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      },
      compassRect: rect(document.querySelector('.bu-compass')),
      bottomLeftRect: rect(document.querySelector('.bu-bottomleft')),
      bottomRightRect: rect(document.querySelector('.bu-bottomright')),
      gearRect: rect(document.querySelector('.bu-gear-row')),
      pointerLocked: Boolean(document.pointerLockElement),
    };
  });
}

async function openSettings(page) {
  await page.locator('.topnav button', { hasText: 'SETTINGS' }).click();
  await page.locator('.modal-card[aria-label="Settings"]').waitFor({ timeout: 8000 });
  const dev = page.locator('.modal-card[aria-label="Settings"] .settings-section').filter({ hasText: 'Developer' });
  await dev.waitFor({ timeout: 5000 });
  return dev;
}

async function closeSettings(page) {
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.modal-card[aria-label="Settings"]').waitFor({ state: 'detached', timeout: 6000 });
}

async function devStatus(page) {
  const dev = page.locator('.modal-card[aria-label="Settings"] .settings-section').filter({ hasText: 'Developer' });
  return (await dev.locator('[role="status"]').innerText()).replace(/\s+/g, ' ').trim();
}

async function waitDevStatus(page, pattern, timeoutMs = 6000) {
  return waitFor(async () => {
    const t = await devStatus(page).catch(() => '');
    return pattern.test(t) ? t : null;
  }, timeoutMs, 150);
}

async function removeAllBots(page) {
  for (let i = 0; i < 18; i++) {
    const head = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
    const count = Number((head.match(/^(\d+)/) || [0, 0])[1]);
    if (count <= 0) break;
    const btn = page.locator('.bot-controls-row button').filter({ hasText: /Remove Bot/i }).first();
    if ((await btn.count()) === 0 || (await btn.isDisabled().catch(() => true))) break;
    await btn.click();
    await sleep(450);
  }
  const head = (await page.locator('.bot-controls-head b').innerText().catch(() => '')).replace(/\s+/g, ' ');
  return head;
}

async function debugState(page) {
  return page.evaluate(() => ({
    text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 700),
    canvas: Boolean(document.querySelector('canvas.bu-canvas')),
    hud: document.querySelector('.bu-game-root > .bu-hud')?.className ?? '',
    fatal: document.querySelector('.bu-fatal') ? getComputedStyle(document.querySelector('.bu-fatal')).display : 'absent',
    fatalMsg: document.querySelector('[data-ref="fatalMsg"]')?.textContent ?? '',
    stage: document.querySelector('.game-stage') ? 'game-stage' : document.querySelector('.menu-shell') ? 'menu' : 'lobby',
    toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | ').slice(0, 300),
    wire: (window.__buProbe?.wire ?? []).slice(-30),
  }));
}

async function enterZeroBotMatch(page, name) {
  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
  await page.locator('input[placeholder="Name your lobby"]').fill(name);
  const modeSelect = page.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select');
  if (await modeSelect.count()) await modeSelect.selectOption('slayer').catch(() => {});
  await page.locator('label.field').filter({ hasText: 'Arena' }).locator('select').selectOption('citadel_nine');
  const diffSelect = page.locator('label.field').filter({ hasText: 'Bot Difficulty' }).locator('select');
  if (await diffSelect.count()) await diffSelect.selectOption('recruit').catch(() => {});
  await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
  await page.locator('.code-badge-value').waitFor({ timeout: 10000 });
  const code = (await page.locator('.code-badge-value').innerText()).trim();
  const botHead = await removeAllBots(page);
  await page.getByRole('button', { name: /START MATCH/i }).click();
  try {
    await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  } catch (err) {
    throw new Error(`enter-battle button missing: ${JSON.stringify(await debugState(page))}`);
  }
  await page.evaluate(() => document.querySelector('button[data-action="enter"]')?.click());
  try {
    await page.waitForSelector('canvas.bu-canvas', { timeout: 45000 });
  } catch (err) {
    await shot(page, 'debug-canvas-missing').catch(() => {});
    const serverInfo = `exit=${serverProc?.exitCode ?? 'running'} stderr=${serverStderr.replace(/\s+/g, ' ').slice(-1400)}`;
    throw new Error(`canvas missing after ENTER: ${JSON.stringify(await debugState(page))}; server=${serverInfo}; errors=${pageErrors.slice(-4).join(' | ')}`);
  }
  const play = await waitFor(async () => {
    const p = await readProbe(page);
    return p.phase === 'playing' && p.me ? p : null;
  }, 30000, 150);
  return { code, botHead, playing: play.ok };
}

async function ensurePointerLock(page) {
  let locked = await page.evaluate(() => Boolean(document.pointerLockElement));
  if (locked) return true;
  await page.locator('canvas.bu-canvas').click({ position: { x: 500, y: 350 }, timeout: 8000 }).catch(() => {});
  const wait = await waitFor(async () => page.evaluate(() => Boolean(document.pointerLockElement)), 5000, 120);
  if (wait.ok) return true;
  await page.evaluate(() => document.querySelector('canvas.bu-canvas')?.click());
  const wait2 = await waitFor(async () => page.evaluate(() => Boolean(document.pointerLockElement)), 5000, 120);
  return wait2.ok;
}

async function dispatchLook(page, desiredYaw, desiredPitch) {
  const p = await readProbe(page);
  const curYaw = p.lastInput?.yaw ?? p.me?.yaw ?? 0;
  const curPitch = p.lastInput?.pitch ?? p.me?.pitch ?? 0;
  const dyaw = wrap(desiredYaw - curYaw);
  const dpitch = desiredPitch - curPitch;
  if (Math.abs(dyaw) < 0.02 && Math.abs(dpitch) < 0.05) return { yaw: curYaw, pitch: curPitch };
  await page.evaluate(({ dyaw, dpitch }) => {
    const sens = 0.0022;
    let mx = -dyaw / sens;
    let guard = 0;
    while (Math.abs(mx) > 0.01 && guard++ < 60) {
      const step = Math.max(-120, Math.min(120, mx));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: step, movementY: 0 }));
      mx -= step;
    }
    // Positive movementY looks down: localPitch = clamp(localPitch - dy * sens).
    let my = -dpitch / sens;
    guard = 0;
    while (Math.abs(my) > 0.01 && guard++ < 60) {
      const step = Math.max(-120, Math.min(120, my));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: 0, movementY: step }));
      my -= step;
    }
  }, { dyaw, dpitch });
  await sleep(850);
  return await readProbe(page);
}

// Walk toward the outer arena wall so a down-angled frag bounces back and explodes near the player.
async function approachOuterWallAndLookDown(page) {
  const start = await readProbe(page);
  const me = start.me;
  if (!me) return { approached: false, yawPitch: null };
  const outwardYaw = Math.atan2(-me.x, -me.z);
  await dispatchLook(page, outwardYaw, 0);
  let held = false;
  const walked = await waitFor(async () => {
    const p = await readProbe(page);
    if (!p.me) return null;
    const radius = Math.hypot(p.me.x, p.me.z);
    // Citadel Nine half-size is 80; stop just short of the outer wall.
    if (radius >= 77.7) {
      if (held) { await page.keyboard.up('KeyW').catch(() => {}); held = false; }
      return { radius, x: p.me.x, z: p.me.z };
    }
    if (!held) {
      await page.keyboard.down('KeyW').catch(() => {});
      held = true;
    }
    return null;
  }, 16000, 260);
  if (held) await page.keyboard.up('KeyW').catch(() => {});
  await sleep(700);
  // Re-read position after settling, then look sharply down at the wall/floor corner.
  const pNow = await readProbe(page);
  const meNow = pNow.me;
  const yawNow = meNow ? Math.atan2(-meNow.x, -meNow.z) : outwardYaw;
  await dispatchLook(page, yawNow, -1.42);
  await sleep(500);
  const afterLook = await readProbe(page);
  return {
    approached: walked.ok,
    radius: meNow ? +Math.hypot(meNow.x, meNow.z).toFixed(2) : null,
    pitch: afterLook.lastInput?.pitch ?? null,
    yaw: afterLook.lastInput?.yaw ?? null,
  };
}

async function throwFragAtFeet(page) {
  const beforeHud = await readHud(page);
  const beforeProbe = await readProbe(page);
  await page.evaluate(() => {
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 2 }));
  });
  const dropped = await waitFor(async () => {
    const h = await readHud(page);
    return beforeHud.frag !== null && h.frag !== null && h.frag < beforeHud.frag ? h : null;
  }, 8000, 150);
  // Wait past the 2 s frag fuse plus slow software-frame HUD delay for the explosion damage.
  await sleep(5200);
  const afterProbe = await readProbe(page);
  const afterHud = await readHud(page);
  return {
    fragBefore: beforeHud.frag,
    fragAfter: afterHud.frag,
    dropped: dropped.ok,
    passBefore: beforeProbe.snapshots,
    minHealth: afterProbe.minHealth,
    minShield: afterProbe.minShield,
    everDead: afterProbe.everDead,
    alive: Boolean(afterProbe.me?.alive),
    health: afterProbe.me?.health ?? null,
    shield: afterProbe.me?.shield ?? null,
  };
}

async function leaveMatch(page) {
  let paused = false;
  for (let attempt = 0; attempt < 3 && !paused; attempt++) {
    await page.keyboard.press('Escape').catch(() => {});
    const w = await waitFor(async () => (await readHud(page)).paused, 5000, 150);
    paused = w.ok;
    if (!paused) {
      await ensurePointerLock(page);
      await page.keyboard.press('Escape').catch(() => {});
    }
  }
  if (!paused) return false;
  await page.evaluate(() => document.querySelector('.bu-pause-actions button[data-action="leave"]')?.click());
  await page.waitForSelector('.menu-shell', { timeout: 20000 });
  await waitOnline(page);
  await sleep(500);
  return true;
}

function layoutOk(hud, label) {
  const v = hud.viewport;
  const b = hud.devBadge;
  const inside = (r) => Boolean(r && r.left >= -1 && r.top >= -1 && r.right <= v.width + 1 && r.bottom <= v.height + 1 && r.width > 0 && r.height > 0);
  const overlap = (a, c) => Boolean(a && c && a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top);
  const badgeOk = b.shown && b.display !== 'none' && inside(b.rect) && !overlap(b.rect, hud.bottomLeftRect) && !overlap(b.rect, hud.bottomRightRect) && !overlap(b.rect, hud.compassRect);
  const panelsSeparated = Boolean(hud.bottomLeftRect && hud.bottomRightRect && hud.bottomLeftRect.right <= hud.bottomRightRect.left + 2);
  return {
    ok: badgeOk && panelsSeparated && inside(hud.gearRect ?? hud.bottomLeftRect),
    label,
    viewport: v,
    badge: b,
    compass: hud.compassRect,
    left: hud.bottomLeftRect,
    right: hud.bottomRightRect,
    panelsSeparated,
  };
}

async function main() {
  const base = await startTempServer();
  console.log(`INFO  ephemeral developer-mode server ready on ${base} (key hidden)`);

  browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });
  const context = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await context.addInitScript(initScript);
  const page = await context.newPage();
  activePage = page;
  watch(page, 'Dev');

  // ---------- 1. Main menu and wrong key ----------
  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(600);
  await shot(page, '01-menu-1280x800');

  let dev = await openSettings(page);
  await dev.scrollIntoViewIfNeeded().catch(() => {});
  const initialStatus = await devStatus(page);
  check('Settings has a Developer section with locked prompt before any key', /Set DEVELOPER_MODE_KEY on the server to unlock/i.test(initialStatus), initialStatus);

  const keyInput = dev.locator('input[aria-label="Developer key"]');
  const devToggle = dev.locator('button[role="switch"][aria-label="Developer Mode (testing only)"]');
  check('Developer key input is a password field and Developer Mode toggle starts off', (await keyInput.getAttribute('type')) === 'password' && (await devToggle.getAttribute('aria-checked')) === 'false', `type=${await keyInput.getAttribute('type')} checked=${await devToggle.getAttribute('aria-checked')}`);

  await keyInput.fill(wrongKey);
  await devToggle.click();
  const wrongStatus = await waitDevStatus(page, /Developer access locked — key not accepted/i, 6000);
  check('Wrong developer key is rejected by the server', wrongStatus.ok && (await devToggle.getAttribute('aria-checked')) === 'true', `status="${wrongStatus.value ?? await devStatus(page)}" toggle=${await devToggle.getAttribute('aria-checked')}`);
  await shot(page, '02-settings-wrong-key-locked-1280x800');

  await closeSettings(page);
  await page.setViewportSize({ width: 1024, height: 640 });
  await sleep(400);

  // ---------- 2. Wrong-key match: no badge, frag at feet causes normal damage ----------
  const normalMatch = await enterZeroBotMatch(page, 'Developer Mode QA Normal');
  check('Normal match starts with one human and zero bots', normalMatch.playing && /^0\s*\//.test(normalMatch.botHead), `code=${normalMatch.code} bots=${normalMatch.botHead}`);
  await sleep(2600); // let spawn protection expire
  await ensurePointerLock(page);
  const normalHud0 = await readHud(page);
  const normalProbe0 = await readProbe(page);
  check('Wrong key grants no Developer Mode badge or snapshot flag in match', !normalHud0.devBadge.shown && normalHud0.devBadge.display === 'none' && normalProbe0.me?.developerMode === false && !normalProbe0.sawDeveloperMode, `badge=${normalHud0.devBadge.shown}/${normalHud0.devBadge.display}, snapshotDeveloperMode=${normalProbe0.me?.developerMode}`);

  const normalApproach = await approachOuterWallAndLookDown(page);
  const normalThrow = await throwFragAtFeet(page);
  const normalDamaged = normalThrow.dropped && (
    (normalThrow.minShield !== null && normalThrow.minShield < 69.5) ||
    (normalThrow.minHealth !== null && normalThrow.minHealth < 69.5) ||
    normalThrow.everDead
  );
  check('Own frag at the wall damages a normal player (no Developer Mode)', normalDamaged, JSON.stringify({ approach: normalApproach, throw: normalThrow }));
  check('Frag throw decremented the HUD frag count in the normal match', normalThrow.dropped && normalThrow.fragAfter === normalThrow.fragBefore - 1, `frag ${normalThrow.fragBefore} -> ${normalThrow.fragAfter}`);

  const leftNormal = await leaveMatch(page);
  check('Leaving the normal match returns to the main menu', leftNormal);

  // ---------- 3. Correct key in Settings ----------
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(400);
  dev = await openSettings(page);
  await dev.scrollIntoViewIfNeeded().catch(() => {});
  await dev.locator('input[aria-label="Developer key"]').fill(devKey);
  const activeStatus = await waitDevStatus(page, /Server verified — Developer Mode active/i, 6000);
  check('Correct developer key verifies and enables Developer Mode', activeStatus.ok, `status="${activeStatus.value ?? await devStatus(page)}"`);
  await shot(page, '03-settings-developer-active-1280x800');
  await closeSettings(page);
  await page.setViewportSize({ width: 1024, height: 640 });
  await sleep(400);

  // ---------- 4. Developer Mode match: badge visible, frag at feet causes no damage ----------
  const devMatch = await enterZeroBotMatch(page, 'Developer Mode QA Active');
  check('Developer Mode match starts with one human and zero bots', devMatch.playing, `code=${devMatch.code} bots=${devMatch.botHead}`);
  await resetProbeVitals(page);
  await sleep(2600); // let spawn protection expire so any real damage would land
  await ensurePointerLock(page);
  const badgeSeen = await waitFor(async () => {
    const h = await readHud(page);
    return h.devBadge.shown && h.devBadge.display !== 'none' ? h : null;
  }, 6000, 150);
  const devProbe0 = await readProbe(page);
  check('Developer Mode badge appears from server snapshot in a live match', badgeSeen.ok && devProbe0.me?.developerMode === true && devProbe0.sawDeveloperMode, `badge=${badgeSeen.ok} class=${(badgeSeen.value ?? await readHud(page)).devBadge.rect ? 'shown' : 'none'} text="${(await readHud(page)).devBadge.text}" snapshotDeveloperMode=${devProbe0.me?.developerMode}`);

  const devApproach = await approachOuterWallAndLookDown(page);
  const devThrow = await throwFragAtFeet(page);
  const fullVitals = (devThrow.minHealth === null || devThrow.minHealth >= 69.9) && (devThrow.minShield === null || devThrow.minShield >= 69.9);
  check('Own frag at the wall does NOT damage the verified developer', devThrow.dropped && fullVitals && !devThrow.everDead && devThrow.alive, JSON.stringify({ approach: devApproach, throw: devThrow }));
  check('Developer Mode surviving player keeps full shield and health', devThrow.shield === 70 && devThrow.health === 70 && devThrow.alive, `shield=${devThrow.shield} health=${devThrow.health} alive=${devThrow.alive}`);

  const hud1280 = await readHud(page);
  // Capture the HUD/screenshot at 1280x800 for visual review, then check the compact 1024x640 layout too.
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(1700);
  const hudWide = await readHud(page);
  await shot(page, '04-developer-mode-match-1280x800');
  const lay1280 = layoutOk(hudWide, '1280x800');
  check('Developer Mode badge and HUD fit without overlap at 1280x800', lay1280.ok, JSON.stringify(lay1280));
  await page.setViewportSize({ width: 1024, height: 640 });
  await sleep(1700);
  const hudSmall = await readHud(page);
  await shot(page, '05-developer-mode-hud-1024x640');
  const lay1024 = layoutOk(hudSmall, '1024x640');
  check('Developer Mode badge and HUD fit without overlap at 1024x640', lay1024.ok, JSON.stringify(lay1024));
  void hud1280;

  const leftDev = await leaveMatch(page);
  check('Leaving the developer-mode match returns to the main menu', leftDev);

  // ---------- 5. Toggle off and clear key ----------
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(500);
  dev = await openSettings(page);
  await dev.scrollIntoViewIfNeeded().catch(() => {});
  const toggleNow = dev.locator('button[role="switch"][aria-label="Developer Mode (testing only)"]');
  if ((await toggleNow.getAttribute('aria-checked')) === 'true') await toggleNow.click();
  const disabledStatus = await waitDevStatus(page, /Server verified — toggle to enable/i, 6000);
  check('Turning Developer Mode off verifies as disabled on the server', disabledStatus.ok && (await toggleNow.getAttribute('aria-checked')) === 'false', `status="${disabledStatus.value ?? await devStatus(page)}" toggle=${await toggleNow.getAttribute('aria-checked')}`);

  await dev.locator('input[aria-label="Developer key"]').fill('');
  const clearedStatus = await waitDevStatus(page, /Set DEVELOPER_MODE_KEY on the server to unlock/i, 6000);
  check('Clearing the developer key revokes access and resets the prompt', clearedStatus.ok, `status="${clearedStatus.value ?? await devStatus(page)}"`);
  await shot(page, '06-settings-developer-cleared-1280x800');
  await closeSettings(page);

  // ---------- 6. Next match after clearing must have no badge and no Developer Mode flag ----------
  await page.setViewportSize({ width: 1024, height: 640 });
  await sleep(400);
  const revokedMatch = await enterZeroBotMatch(page, 'Developer Mode QA Revoked');
  await resetProbeVitals(page);
  await sleep(1200);
  const revokedHud = await readHud(page);
  const revokedProbe = await readProbe(page);
  check('After toggle-off/clear, a new match has no Developer Mode badge or split flag', revokedMatch.playing && !revokedHud.devBadge.shown && revokedHud.devBadge.display === 'none' && revokedProbe.me?.developerMode === false && !revokedProbe.sawDeveloperMode, `badge=${revokedHud.devBadge.shown}/${revokedHud.devBadge.display} snapshotDeveloperMode=${revokedProbe.me?.developerMode} saw=${revokedProbe.sawDeveloperMode}`);
  await shot(page, '07-match-no-developer-mode-1024x640');

  // ---------- 7. Secret and browser health ----------
  const leakedInConsole = consoleSamples.some((line) => line.includes(devKey));
  check('Developer key never appears in browser console or page errors', !leakedInConsole && pageErrors.length === 0, `consoleLeak=${leakedInConsole} errors=${pageErrors.slice(0, 4).join(' | ')}`);
  check('No failed network requests during the developer-mode flow', netErrors.length === 0, netErrors.slice(0, 4).join(' | '));

  // Keep the server logs free of the key too.
  check('Developer key never appears in temporary server stderr', !serverStderr.includes(devKey));

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const summary = {
    base,
    timestamp: new Date().toISOString(),
    passed,
    failed,
    checks: results,
    screenshots,
    pageErrors,
    netErrors,
    notes: {
      key: 'ephemeral random key generated in memory; never logged or written',
      renderer: 'software WebGL on 2-core cloud VM; layout and state checks only',
    },
  };
  const serialized = JSON.stringify(summary, null, 2);
  if (serialized.includes(devKey)) throw new Error('refusing to write summary containing developer key');
  fs.writeFileSync(`${SHOTS}/summary.json`, serialized);
  console.log(`\nRESULT ${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main()
  .catch((err) => {
    console.error(`ERROR ${err?.message || err}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try { await browser?.close(); } catch { /* ignore */ }
    await stopTempServer();
  });
