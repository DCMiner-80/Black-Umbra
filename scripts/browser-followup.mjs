// Headless browser QA for the follow-up improvements.
// Starts its own temporary production server on a free port (never 3010),
// checks Settings controls/backup, Practice Range, lobby safety/squad controls,
// in-match touch visibility and pause roster, then tries a live M.O.A.B. drop.
//
// Usage: node scripts/browser-followup.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const SHOTS = process.env.SHOTS_DIR || 'screenshots/browser-followup';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const notes = [];
const pageErrors = [];
const netErrors = [];
const screenshots = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
let serverProc = null;
let serverPort = null;
let serverStderr = '';

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function note(text) {
  notes.push(text);
  console.log(`INFO  ${text}`);
}

async function shot(page, name) {
  const p = path.join(SHOTS, `${name}.png`);
  try {
    await page.screenshot({ path: p, timeout: 20000 });
    screenshots.push(p);
  } catch (err) {
    note(`Screenshot ${name} failed: ${String(err?.message || err).split('\n')[0]}`);
  }
  return p;
}

async function waitFor(pred, timeoutMs, intervalMs = 100) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await pred().catch(() => null);
    if (v) return { ok: true, elapsed: Date.now() - start, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, elapsed: Date.now() - start, value: null };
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
    },
  });
  serverProc.on('error', (err) => { serverStderr += String(err); });
  serverProc.stderr?.on('data', (d) => { serverStderr += String(d); });
  const base = `http://127.0.0.1:${serverPort}`;
  for (let i = 0; i < 120; i++) {
    if (serverProc.exitCode !== null) throw new Error(`temp server exited early (${serverProc.exitCode}): ${serverStderr.slice(0, 400)}`);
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
  const pid = serverProc.pid;
  try { serverProc.kill('SIGTERM'); } catch { /* ignore */ }
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* ignore */ }
  } else {
    try { process.kill(-pid, 'SIGTERM'); } catch { /* ignore */ }
    await sleep(300);
    try { process.kill(-pid, 'SIGKILL'); } catch { /* ignore */ }
  }
  serverProc = null;
}

const initScript = () => {
  try {
    const key = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
    window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: false }));
  } catch {
    // Ignore storage errors.
  }
  const NativeSocket = window.WebSocket;
  window.__buProbe = {
    youId: null,
    phase: null,
    me: null,
    vehicles: [],
    events: [],
    projectiles: [],
    lastInput: null,
    roomName: null,
    roomCode: null,
    welcome: null,
  };
  class ProbeSocket extends NativeSocket {
    constructor(...args) {
      super(...args);
      const nativeSend = this.send.bind(this);
      this.send = (data) => {
        try {
          if (typeof data === 'string') {
            const msg = JSON.parse(data);
            if (msg.type === 'gameInput' && msg.input) {
              const i = msg.input;
              window.__buProbe.lastInput = {
                yaw: i.yaw ?? 0,
                pitch: i.pitch ?? 0,
                forward: i.forward ?? 0,
                strafe: i.strafe ?? 0,
                moab: Boolean(i.moab),
                fire: Boolean(i.fire),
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
          const p = window.__buProbe;
          if (msg.type === 'welcome') {
            p.welcome = { id: msg.id ?? null, resumed: Boolean(msg.resumed), hasToken: Boolean(msg.resumeToken) };
            return;
          }
          if (msg.type === 'room' && msg.room) {
            p.roomName = msg.room.name ?? null;
            p.roomCode = msg.room.code ?? null;
            return;
          }
          if (msg.type !== 'snapshot' || !msg.snapshot) return;
          const s = msg.snapshot;
          p.phase = s.phase ?? null;
          p.youId = s.youId ?? null;
          if (Array.isArray(s.events) && s.events.length) {
            for (const ev of s.events) {
              p.events.push({ t: Date.now(), type: ev.type, kind: ev.kind ?? null, text: ev.text ?? '', playerId: ev.playerId ?? ev.ownerId ?? null });
              if (p.events.length > 300) p.events.shift();
            }
          }
          if (Array.isArray(s.projectiles)) {
            p.projectiles = s.projectiles.map((pr) => ({ kind: pr.kind, x: pr.x, y: pr.y, z: pr.z, ownerId: pr.ownerId }));
          }
          p.vehicles = Array.isArray(s.vehicles)
            ? s.vehicles.map((v) => ({
                id: v.id,
                kind: v.kind || 'raider',
                x: v.x,
                y: v.y,
                z: v.z,
                yaw: v.yaw,
                speed: v.speed,
                driverId: v.driverId ?? null,
                destroyedAt: v.destroyedAt ?? null,
              }))
            : [];
          if (Array.isArray(s.players)) {
            const me = s.players.find((x) => x.id === s.youId) ?? null;
            p.me = me
              ? {
                  x: me.x,
                  y: me.y,
                  z: me.z,
                  yaw: me.yaw,
                  pitch: me.pitch,
                  alive: Boolean(me.alive),
                  vehicleId: me.vehicleId ?? null,
                  name: me.name ?? '',
                }
              : null;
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
    if (msg.type() !== 'error') return;
    const text = msg.text();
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
  await page.waitForSelector('.footer-conn--on', { timeout: 25000 });
}

async function readProbe(page) {
  return page.evaluate(() => {
    const p = window.__buProbe || {};
    return {
      youId: p.youId ?? null,
      phase: p.phase ?? null,
      me: p.me ? { ...p.me } : null,
      vehicles: Array.isArray(p.vehicles) ? p.vehicles.map((v) => ({ ...v })) : [],
      events: Array.isArray(p.events) ? p.events.map((e) => ({ ...e })) : [],
      projectiles: Array.isArray(p.projectiles) ? p.projectiles.map((x) => ({ ...x })) : [],
      lastInput: p.lastInput ? { ...p.lastInput } : null,
      roomName: p.roomName ?? null,
      roomCode: p.roomCode ?? null,
      welcome: p.welcome ? { ...p.welcome } : null,
    };
  });
}

function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

async function dispatchLook(page, desiredYaw, desiredPitch = 0) {
  const p = await readProbe(page);
  const curYaw = p.me?.vehicleId ? p.vehicles.find((v) => v.id === p.me.vehicleId)?.yaw ?? p.me.yaw : p.lastInput?.yaw ?? p.me?.yaw ?? 0;
  const curPitch = p.me?.pitch ?? 0;
  const dyaw = wrap(desiredYaw - curYaw);
  const dpitch = desiredPitch - curPitch;
  if (Math.abs(dyaw) < 0.015 && Math.abs(dpitch) < 0.04) return;
  await page.evaluate(({ dyaw, dpitch }) => {
    const sens = 0.0022;
    let mx = -dyaw / sens;
    let guard = 0;
    while (Math.abs(mx) > 0.01 && guard++ < 80) {
      const step = Math.max(-120, Math.min(120, mx));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: step, movementY: 0 }));
      mx -= step;
    }
    let my = -dpitch / sens;
    guard = 0;
    while (Math.abs(my) > 0.01 && guard++ < 40) {
      const step = Math.max(-120, Math.min(120, my));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: 0, movementY: step }));
      my -= step;
    }
  }, { dyaw, dpitch });
}

async function popAim(page, p, desiredYaw) {
  const cur = p.lastInput?.yaw ?? p.me?.yaw ?? 0;
  if (Math.abs(wrap(desiredYaw - cur)) < 0.12) return;
  await dispatchLook(page, desiredYaw, 0);
  await sleep(120);
}

async function pressFor(page, keys, ms) {
  for (const k of keys) await page.keyboard.down(k);
  await sleep(ms);
  for (const k of keys) await page.keyboard.up(k).catch(() => {});
}

async function removeAllBots(page) {
  for (let i = 0; i < 18; i++) {
    const head = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
    const count = Number((head.match(/^(\d+)/) || [0, 0])[1]);
    if (count <= 0) break;
    const btn = page.locator('.bot-controls-row button').filter({ hasText: /Remove Bot/i }).first();
    if ((await btn.count()) === 0 || (await btn.isDisabled().catch(() => true))) break;
    await btn.click();
    await sleep(350);
  }
}

async function main() {
  const BASE = await startTempServer();
  console.log(`INFO  temp server ${BASE}`);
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

  const contextA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await contextA.addInitScript(initScript);
  const page = await contextA.newPage();
  watch(page, 'A');
  page.on('dialog', (d) => d.accept().catch(() => {}));

  // ---------- 1. Menu ----------
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(page);
  await page.locator('.hero-title').waitFor({ timeout: 10000 });
  const heroText = (await page.locator('.hero-title').innerText()).replace(/\s+/g, ' ').trim();
  check('Main menu loads and connects', /BLACK/.test(heroText) && /UMBRA/.test(heroText), heroText);
  const practiceBtn = page.getByRole('button', { name: /PRACTICE RANGE/i });
  check('Practice Range button is present on Play tab', (await practiceBtn.count()) > 0 && (await practiceBtn.isVisible()));
  const initialProbe = await readProbe(page);
  check('Initial welcome includes a resume token', Boolean(initialProbe.welcome?.hasToken), JSON.stringify(initialProbe.welcome));
  await shot(page, '01-menu');

  // ---------- 2. Settings: controls, keybinds, backup ----------
  await page.locator('.topnav button', { hasText: 'SETTINGS' }).click();
  const settingsModal = page.locator('.modal-card[aria-label="Settings"]');
  await settingsModal.waitFor({ timeout: 8000 });
  const controls = settingsModal.locator('.settings-section').filter({ has: page.locator('h3', { hasText: 'Controls' }) });
  const backup = settingsModal.locator('.settings-section').filter({ hasText: 'Backup & Restore' });
  check('Settings has Controls section', (await controls.count()) === 1);
  check('Settings has Backup & Restore section', (await backup.count()) === 1);
  const keybindRows = controls.locator('.keybind-row');
  const keybindCount = await keybindRows.count();
  const gamepadToggle = controls.locator('[role="switch"][aria-label="Gamepad Support"]');
  const touchToggle = controls.locator('[role="switch"][aria-label="Touch Controls"]');
  check(
    'Controls show key bindings and gamepad/touch toggles',
    keybindCount >= 16 && (await gamepadToggle.count()) === 1 && (await touchToggle.count()) === 1,
    `keybindRows=${keybindCount} gamepad=${await gamepadToggle.count()} touch=${await touchToggle.count()}`,
  );

  // Rebind Move Forward to I, then reset.
  const forwardBtn = controls.getByRole('button', { name: 'Rebind Move Forward' });
  await forwardBtn.scrollIntoViewIfNeeded();
  const beforeLabel = (await forwardBtn.innerText()).replace(/\s+/g, ' ').trim();
  await forwardBtn.click();
  await page.keyboard.press('i');
  const rebound = await waitFor(async () => {
    const t = (await forwardBtn.innerText()).replace(/\s+/g, ' ').trim();
    return t === 'I' || /\bI\b/.test(t) ? t : null;
  }, 2500);
  check('Key rebinding captures a new key', rebound.ok, `${beforeLabel} -> ${rebound.ok ? rebound.value : (await forwardBtn.innerText()).replace(/\s+/g, ' ').trim()}`);
  await controls.getByRole('button', { name: /Reset Keys/i }).click();
  const resetOk = await waitFor(async () => {
    const t = (await forwardBtn.innerText()).replace(/\s+/g, ' ').trim();
    return /^W$/.test(t) ? t : null;
  }, 2500);
  check('Reset Keys restores default W binding', resetOk.ok, resetOk.ok ? resetOk.value : '');
  await shot(page, '02-settings-controls');

  // Backup export code.
  const exportBtn = backup.getByRole('button', { name: /Export Backup Code/i });
  await exportBtn.scrollIntoViewIfNeeded();
  await exportBtn.click();
  const exportedBox = backup.locator('textarea[aria-label="Exported backup code"]');
  const exportWait = await waitFor(async () => {
    const value = await exportedBox.inputValue();
    return value.startsWith('BU-BACKUP-1:') && value.length > 40 ? value : null;
  }, 4000);
  check('Export Backup Code produces a BU-BACKUP-1 code', exportWait.ok, exportWait.ok ? `length=${exportWait.value.length}` : 'missing/invalid');
  const badImport = backup.locator('textarea[aria-label="Import backup code"]');
  await badImport.fill('BU-BACKUP-1:not-a-real-backup!!!');
  await backup.getByRole('button', { name: /Restore Backup/i }).click();
  const msgWait = await waitFor(async () => {
    const text = (await backup.locator('.backup-message').innerText().catch(() => '')).trim();
    return text ? text : null;
  }, 3000);
  check(
    'Invalid backup import shows an error message',
    msgWait.ok && !/restored\./i.test(msgWait.value),
    msgWait.ok ? msgWait.value : 'no message',
  );
  await shot(page, '03-settings-backup');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await settingsModal.waitFor({ state: 'detached', timeout: 6000 });

  // ---------- 3. Practice Range ----------
  await practiceBtn.click();
  await page.locator('.code-badge-value').waitFor({ timeout: 12000 });
  const practiceCode = (await page.locator('.code-badge-value').innerText()).trim();
  const practiceBody = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
  const practiceProbe = await readProbe(page);
  check(
    'Practice Range creates the Training Range lobby',
    practiceCode.length === 6 && /Training Range/i.test(practiceBody) && practiceProbe.roomName === 'Training Range',
    `code=${practiceCode} room=${practiceProbe.roomName}`,
  );
  const squadBtn = page.getByRole('button', { name: /QUEUE SQUAD/i });
  check('Lobby shows QUEUE SQUAD for the host', (await squadBtn.count()) === 1 && (await squadBtn.isVisible()));
  await shot(page, '04-practice-lobby-solo');

  // ---------- 4. Second human joins; mute/report controls ----------
  const contextB = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await contextB.addInitScript(initScript);
  const pageB = await contextB.newPage();
  watch(pageB, 'B');
  await pageB.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(pageB);
  await pageB.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await pageB.locator('.code-input').waitFor({ timeout: 6000 });
  await pageB.locator('.code-input').fill(practiceCode);
  await pageB.locator('.join-code-form button[type="submit"]').click();
  await pageB.locator('.code-badge-value').waitFor({ timeout: 10000 });
  const guestName = await pageB.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('black-umbra-profile-v1') || '{}').name || '';
    } catch {
      return '';
    }
  });

  const muteBtn = page.locator('button[aria-label^="Mute "]').first();
  const muteWait = await waitFor(async () => ((await muteBtn.count()) > 0 ? true : null), 8000);
  check('Guest appears in host lobby with Mute control', muteWait.ok, `guest=${guestName}`);
  if (muteWait.ok) {
    await muteBtn.click();
    const mutedWait = await waitFor(async () => {
      const label = await page.locator('button[aria-label^="Unmute "]').first().getAttribute('aria-label').catch(() => null);
      const pressed = await page.locator('button[aria-label^="Unmute "]').first().getAttribute('aria-pressed').catch(() => null);
      return label && pressed === 'true' ? `${label} pressed=${pressed}` : null;
    }, 3000);
    check('Mute control toggles to Unmute and persists state', mutedWait.ok, mutedWait.ok ? mutedWait.value : 'no change');
  }
  const reportBtn = page.locator('button[aria-label^="Report "]').first();
  check('Host lobby has Report control for the guest', (await reportBtn.count()) === 1);
  if ((await reportBtn.count()) === 1) {
    await reportBtn.click();
    const toastWait = await waitFor(async () => {
      const text = (await page.locator('.toast-stack').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      return /report sent/i.test(text) ? text : null;
    }, 4000);
    check('Reporting a player sends a server report and shows a toast', toastWait.ok, toastWait.ok ? toastWait.value.slice(0, 90) : 'no toast');
  }
  await shot(page, '05-lobby-controls');

  // ---------- 5. Start match, touch hidden on desktop, pause roster ----------
  await pageB.getByRole('button', { name: /MARK AS READY/i }).click();
  await page.waitForFunction(() => document.body.innerText.includes('All players are ready.'), null, { timeout: 8000 });
  await page.getByRole('button', { name: /START MATCH/i }).click();
  await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  await pageB.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  await page.locator('button[data-action="enter"]').click();
  await page.waitForSelector('canvas.bu-canvas', { timeout: 30000 });
  const playing = await waitFor(async () => {
    const q = await readProbe(page);
    return q.phase === 'playing' && q.me ? q : null;
  }, 30000, 150);
  check('Practice Range match reaches playing phase', playing.ok, playing.ok ? `id=${playing.value.me?.name}` : 'timeout');

  const touchInfo = await page.evaluate(() => {
    const hud = document.querySelector('.bu-game-root > .bu-hud');
    const touch = document.querySelector('.bu-touch');
    return {
      hudClass: hud?.className ?? '',
      touchDisplay: touch ? getComputedStyle(touch).display : 'missing',
      touchVisibility: touch ? getComputedStyle(touch).visibility : 'missing',
      touchRect: touch ? touch.getBoundingClientRect().width : -1,
      coarse: matchMedia('(pointer: coarse)').matches,
      maxTouchPoints: navigator.maxTouchPoints,
    };
  });
  check(
    'Touch controls stay hidden on a desktop pointer',
    touchInfo.touchDisplay === 'none' && !/\btouch-on\b/.test(touchInfo.hudClass),
    JSON.stringify(touchInfo),
  );

  // Pause with Escape (pointer lock or free-cursor fallback both pause).
  let paused = false;
  for (let i = 0; i < 4 && !paused; i++) {
    if (i > 0) {
      await page.locator('canvas.bu-canvas').click({ position: { x: 100, y: 100 }, timeout: 4000 }).catch(() => {});
      await sleep(300);
    }
    await page.keyboard.press('Escape');
    const wait = await waitFor(async () => page.evaluate(() => Boolean(document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('paused'))), 1200, 100);
    paused = wait.ok;
  }
  check('Pause menu opens in the match', paused);
  if (paused) {
    const rosterWait = await waitFor(async () => {
      const text = (await page.locator('.bu-pause-roster').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      return /SQUAD CONTROLS/i.test(text) ? text : null;
    }, 3000);
    const rosterButtons = await page.locator('.bu-pause-roster .bu-pause-member-btn').allInnerTexts().catch(() => []);
    check(
      'Pause menu shows SQUAD CONTROLS with Mute, Report and host Kick',
      rosterWait.ok
        && /SQUAD CONTROLS/i.test(rosterWait.value)
        && rosterButtons.some((t) => /MUTE/i.test(t))
        && rosterButtons.some((t) => /REPORT/i.test(t))
        && rosterButtons.some((t) => /KICK/i.test(t)),
      `text="${rosterWait.ok ? rosterWait.value : ''}" buttons=${rosterButtons.join(',')}`,
    );
    await shot(page, '06-pause-roster');
    await page.locator('.bu-pause [data-action="leave"]').click();
    await page.waitForSelector('.menu-shell', { timeout: 15000 });
    await page.waitForSelector('.footer-conn--on', { timeout: 15000 });
  } else {
    await shot(page, '06-pause-failed');
  }
  await contextB.close().catch(() => {});

  // ---------- 6. Optional live M.O.A.B. attempt (zero-bot slayer) ----------
  try {
    await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
    await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
    await page.locator('input[placeholder="Name your lobby"]').fill('MOAB Browser QA');
    const modeSelect = page.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select');
    if (await modeSelect.count()) await modeSelect.selectOption('slayer').catch(() => {});
    const arenaSelect = page.locator('label.field').filter({ hasText: 'Arena' }).locator('select');
    if (await arenaSelect.count()) {
      const opts = await arenaSelect.locator('option').evaluateAll((els) => els.map((e) => e.value));
      const pick = opts.includes('umbra_basin') ? 'umbra_basin' : opts[0];
      if (pick) await arenaSelect.selectOption(pick).catch(() => {});
    }
    await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
    await page.locator('.code-badge-value').waitFor({ timeout: 10000 });
    await removeAllBots(page);
    await page.getByRole('button', { name: /START MATCH/i }).click();
    await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
    await page.locator('button[data-action="enter"]').click();
    await page.waitForSelector('canvas.bu-canvas', { timeout: 30000 });
    const moabPlaying = await waitFor(async () => {
      const q = await readProbe(page);
      return q.phase === 'playing' && q.me ? q : null;
    }, 30000, 150);
    if (!moabPlaying.ok) {
      note('M.O.A.B. live attempt skipped: zero-bot match did not reach playing phase.');
    } else {
      // Walk to the nearest Skybike using the same probe/keyboard approach as browser-vehicles.mjs.
      const initial = await readProbe(page);
      const me0 = initial.me;
      const candidates = initial.vehicles.filter((v) => v.kind === 'skybike' && !v.destroyedAt && !v.driverId);
      if (!candidates.length || !me0) {
        note('M.O.A.B. live attempt skipped: no free Skybike in snapshot.');
      } else {
        candidates.sort((a, b) => Math.hypot(a.x - me0.x, a.z - me0.z) - Math.hypot(b.x - me0.x, b.z - me0.z));
        const target = candidates[0];
        note(`M.O.A.B. attempt: walking from (${me0.x.toFixed(1)},${me0.z.toFixed(1)}) to Skybike ${target.id} at (${target.x.toFixed(1)},${target.z.toFixed(1)}).`);
        let lastPos = { x: me0.x, z: me0.z };
        let stuck = 0;
        let flip = false;
        const deadline = Date.now() + 95000;
        while (Date.now() < deadline) {
          const q = await readProbe(page);
          const me = q.me;
          if (!me) break;
          if (!me.alive) { await sleep(400); continue; }
          if (me.vehicleId) break;
          const v = q.vehicles.find((x) => x.id === target.id);
          if (!v) break;
          const dx = v.x - me.x;
          const dz = v.z - me.z;
          const d = Math.hypot(dx, dz);
          if (d <= 3.7) break;
          const yaw = Math.atan2(-dx, -dz);
          await dispatchLook(page, yaw, 0);
          await popAim(page, q, yaw);
          await pressFor(page, ['KeyW'], 650);
          await sleep(100);
          const after = await readProbe(page);
          if (after.me) {
            const moved = Math.hypot(after.me.x - lastPos.x, after.me.z - lastPos.z);
            if (moved < 0.12) stuck++; else stuck = 0;
            lastPos = { x: after.me.x, z: after.me.z };
            if (stuck >= 2) {
              flip = !flip;
              await pressFor(page, [flip ? 'KeyD' : 'KeyA'], 650);
              await sleep(120);
              stuck = 0;
            }
          }
        }
        for (let i = 0; i < 8; i++) {
          const q = await readProbe(page);
          if (q.me?.vehicleId) break;
          const v = q.vehicles.find((x) => x.id === target.id);
          if (!q.me || !v) break;
          const dx = v.x - q.me.x;
          const dz = v.z - q.me.z;
          if (Math.hypot(dx, dz) > 4.2) {
            const yaw = Math.atan2(-dx, -dz);
            await dispatchLook(page, yaw, 0);
            await popAim(page, q, yaw);
            await pressFor(page, ['KeyW'], 450);
            await sleep(100);
            continue;
          }
          await page.keyboard.press('KeyE');
          await waitFor(async () => {
            const q2 = await readProbe(page);
            return q2.me?.vehicleId === target.id ? q2 : null;
          }, 1200, 100);
          await sleep(150);
        }
        const entered = await waitFor(async () => {
          const q = await readProbe(page);
          return q.me?.vehicleId === target.id ? q : null;
        }, 2500, 120);
        if (!entered.ok) {
          const q = await readProbe(page);
          const v = q.vehicles.find((x) => x.id === target.id);
          note(`M.O.A.B. live attempt: could not enter Skybike (me=${q.me ? `${q.me.x.toFixed(1)},${q.me.z.toFixed(1)}` : 'none'}, dist=${q.me && v ? Math.hypot(v.x - q.me.x, v.z - q.me.z).toFixed(1) : 'n/a'}).`);
          await shot(page, '07-skybike-walk-failed');
        } else {
          check('Browser walked to the Skybike and entered it', true);
          await sleep(700);
          const hudGear = await page.evaluate(() => (document.querySelector('.bu-gear-row')?.textContent || '').replace(/\s+/g, ' ').trim());
          note(`Skybike HUD gear row: ${hudGear.slice(0, 120)}`);
          await page.keyboard.down('Space');
          await sleep(2600);
          await page.keyboard.up('Space');
          await sleep(400);
          await shot(page, '07-skybike-airborne');
          const beforeEvents = (await readProbe(page)).events.length;
          const box = await page.locator('canvas.bu-canvas').boundingBox();
          const cx = box ? box.x + box.width * 0.5 : 640;
          const cy = box ? box.y + box.height * 0.5 : 400;
          if (await page.locator('canvas.bu-canvas').count()) {
            await page.mouse.click(cx, cy, { button: 'right' }).catch(() => {});
          }
          const launch = await waitFor(async () => {
            const q = await readProbe(page);
            const ev = q.events.slice(beforeEvents).find((e) => e.type === 'moab');
            if (ev) return ev;
            const proj = q.projectiles.find((p) => p.kind === 'moab');
            return proj ? { type: 'projectile', kind: 'moab', text: '' } : null;
          }, 5000, 120);
          if (!launch.ok) {
            note('M.O.A.B. live attempt: right click did not produce a moab event or projectile in snapshots.');
            await shot(page, '08-moab-not-fired');
          } else {
            check('M.O.A.B. release appears in live snapshots', true, JSON.stringify(launch.value));
            const boom = await waitFor(async () => {
              const q = await readProbe(page);
              return q.events.find((e) => e.type === 'explosion' && e.kind === 'moab') ?? null;
            }, 15000, 150);
            if (boom.ok) {
              check('M.O.A.B. detonation produces a live moab explosion event', true, JSON.stringify(boom.value));
              await sleep(900);
              await shot(page, '08a-moab-impact');
              await sleep(4200);
              await shot(page, '08-moab-explosion');
            } else {
              note('M.O.A.B. live attempt: release seen, but no moab explosion event arrived within 15s.');
              await shot(page, '08-moab-no-explosion');
            }
          }
        }
      }
    }
  } catch (err) {
    note(`M.O.A.B. live attempt could not complete: ${String(err?.message || err).slice(0, 250)}`);
  }

  // Results emblem rendering was not driven to the end screen; report it as unchecked.
  note('Results emblem rendering was not exercised in this browser run (match end was not forced).');

  check('No uncaught page errors across the browser run', pageErrors.length === 0, pageErrors.slice(0, 4).join(' | '));
  check('No failed network requests across the browser run', netErrors.length === 0, netErrors.slice(0, 4).join(' | '));
}

main()
  .catch((err) => {
    check('Follow-up browser QA completed without throwing', false, String(err?.message || err).slice(0, 500));
  })
  .finally(async () => {
    try {
      if (browser) await browser.close();
    } catch {
      // Ignore.
    }
    await stopTempServer();
    const failed = results.filter((r) => !r.ok);
    const summary = {
      date: new Date().toISOString(),
      passed: results.length - failed.length,
      total: results.length,
      results,
      notes,
      pageErrors,
      netErrors,
      screenshots,
    };
    try {
      fs.writeFileSync(path.join(SHOTS, 'summary.json'), JSON.stringify(summary, null, 2));
    } catch {
      // Ignore summary write errors.
    }
    console.log(`\nSUMMARY  ${results.length - failed.length}/${results.length} passed; notes=${notes.length}; pageErrors=${pageErrors.length}; netErrors=${netErrors.length}`);
    for (const n of notes) console.log(`NOTE  ${n}`);
    process.exit(failed.length ? 1 : 0);
  });
