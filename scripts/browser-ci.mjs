// Automatic browser checks for CI (headless Chromium, built game, temp server).
// Starts its own temporary production server on a free port (never 3010) with
// temp cloud-save and account files, checks the main menu, trailer media,
// arena music toggle, Settings/Lobby/pause tactical music, captions, onboarding
// and Practice Range, then exits non-zero if any check fails.
//
// Usage: node scripts/browser-ci.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const pageErrors = [];
let browser = null;
let serverProc = null;
let serverStderr = '';
const tempFiles = [];

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function info(text) {
  console.log(`INFO  ${text}`);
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
  const port = await freePort();
  const cloudFile = path.join(os.tmpdir(), `bu-ci-cloud-${process.pid}.json`);
  const accountFile = path.join(os.tmpdir(), `bu-ci-accounts-${process.pid}.json`);
  tempFiles.push(cloudFile, accountFile);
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
      PORT: String(port),
      CLOUD_SAVE_FILE: cloudFile,
      ACCOUNT_FILE: accountFile,
    },
  });
  serverProc.on('error', (err) => { serverStderr += String(err); });
  serverProc.stderr?.on('data', (d) => { serverStderr += String(d); });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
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

async function waitFor(pred, timeoutMs, intervalMs = 120) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await pred();
      if (v) return { ok: true, value: v, elapsed: Date.now() - start };
    } catch {
      // Keep polling while the page transitions.
    }
    await sleep(intervalMs);
  }
  return { ok: false, value: null, elapsed: Date.now() - start };
}

async function waitOnline(page) {
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 25000 });
}

async function mediaHead(base, pathname) {
  try {
    const res = await fetch(`${base}${pathname}`, { method: 'HEAD' });
    const len = Number(res.headers.get('content-length') || 0);
    return { ok: res.ok, status: res.status, bytes: len, type: res.headers.get('content-type') || '' };
  } catch (err) {
    return { ok: false, status: 0, bytes: 0, type: '', error: String(err?.message || err) };
  }
}

const initScript = () => {
  try {
    const key = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
    window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: false }));
  } catch {
    // Ignore storage errors.
  }
  // Test-only snapshot edits for the browser CI checks. `window.__ciSnap` is set
  // by the test script: { wreck: true } adds a destroyed Skybike to snapshots so
  // the HUD respawn tracker can be checked, and { landed: true } seats the local
  // player in a grounded Skybike so the LANDED flight state can be checked.
  try {
    const NativeSocket = window.WebSocket;
    const applySnapshotOps = (msg) => {
      const o = window.__ciSnap;
      if (!o || msg.type !== 'snapshot' || !msg.snapshot) return msg;
      const snap = msg.snapshot;
      if (o.wreck !== undefined) {
        // Test-only: drop real wrecks (for example bots destroying a tank) so the
        // synthetic tracker row is the only wreck the HUD can show.
        snap.vehicles = (snap.vehicles || []).filter((v) => v.id !== 'ci-wreck' && v.destroyedAt === null);
        if (o.wreck) {
          if (!o.wreckDestroyedAt) o.wreckDestroyedAt = snap.serverTime;
          snap.vehicles.push({
            id: 'ci-wreck', kind: 'skybike', x: 0, y: 0, z: 0, vy: 0, pitch: 0, yaw: 0, yawVel: 0, vx: 0, vz: 0,
            speed: 0, steer: 0, health: 0, maxHealth: 100, driverId: null, boost: 0, wheelSpin: 0,
            destroyedAt: o.wreckDestroyedAt,
          });
        }
      }
      if (o.landed) {
        const me = (snap.players || []).find((p) => p.id === snap.youId);
        if (me) {
          snap.vehicles = (snap.vehicles || []).filter((v) => v.id !== 'ci-land');
          snap.vehicles.push({
            id: 'ci-land', kind: 'skybike', x: me.x ?? 0, y: 0, z: me.z ?? 0, vy: 0, pitch: 0, yaw: me.yaw ?? 0,
            yawVel: 0, vx: 0, vz: 0, speed: 0, steer: 0, health: 100, maxHealth: 100, driverId: me.id,
            boost: 0, wheelSpin: 0, destroyedAt: null,
          });
          me.vehicleId = 'ci-land';
        }
      }
      return msg;
    };
    class CiWebSocket extends NativeSocket {
      set onmessage(fn) {
        if (typeof fn !== 'function') {
          super.onmessage = fn;
          return;
        }
        super.onmessage = (event) => {
          try {
            const o = window.__ciSnap;
            if (o && (o.wreck !== undefined || o.landed) && typeof event.data === 'string') {
              const msg = applySnapshotOps(JSON.parse(event.data));
              fn.call(this, new MessageEvent('message', { data: JSON.stringify(msg) }));
              return;
            }
          } catch {
            // Fall through to the real message.
          }
          fn.call(this, event);
        };
      }
    }
    window.WebSocket = CiWebSocket;
  } catch {
    // Snapshot checks will report a failure if the socket wrapper cannot install.
  }
};

function watch(page) {
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.toLowerCase().includes('favicon')) return;
    pageErrors.push(`console: ${text}`);
  });
}

async function dismissOnboarding(page) {
  const guide = page.locator('.onboarding-guide').first();
  const seen = await waitFor(async () => (await guide.count()) > 0 && (await guide.isVisible()), 2600, 150);
  if (!seen.ok) {
    info('Onboarding guide did not show on this build (or it was already marked seen).');
    return false;
  }
  const stepText = async () => (await guide.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  const first = await stepText();
  const stepOne = /STEP 1 OF 3/i.test(first) && /W\s*A\s*S\s*D/i.test(first);
  const nextBtn = guide.getByRole('button', { name: /NEXT/i }).first();
  let stepTwo = false;
  let stepThree = false;
  if (await nextBtn.count()) {
    await nextBtn.click();
    const second = await waitFor(async () => {
      const t = await stepText();
      return /STEP 2 OF 3/i.test(t) ? t : null;
    }, 2500);
    stepTwo = second.ok && /VEHICLE/i.test(second.value) && /LAND/i.test(second.value);
    if (await nextBtn.count()) {
      await nextBtn.click();
      const third = await waitFor(async () => {
        const t = await stepText();
        return /STEP 3 OF 3/i.test(t) ? t : null;
      }, 2500);
      stepThree = third.ok && /PRACTICE RANGE/i.test(third.value);
    }
  }
  check('Onboarding guide shows the three first-run steps', stepOne && stepTwo && stepThree, `step1=${stepOne} step2=${stepTwo} step3=${stepThree}`);
  const gotIt = page.getByRole('button', { name: /GOT IT|SKIP|CLOSE/i }).first();
  await gotIt.click({ timeout: 5000 }).catch(async () => {
    const guideClose = guide.locator('button').last();
    await guideClose.click({ timeout: 3000 }).catch(() => {});
  });
  const hidden = await waitFor(async () => !(await guide.isVisible().catch(() => false)), 4000);
  check('Onboarding guide closes with GOT IT', hidden.ok);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(page);
  await sleep(1700);
  const again = await guide.isVisible().catch(() => false);
  check('Onboarding guide stays hidden after reload', !again);
  return true;
}

async function main() {
  const BASE = await startTempServer();
  info(`temp server ${BASE}`);
  browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(initScript);
  const page = await context.newPage();
  watch(page);
  page.on('dialog', (d) => d.accept().catch(() => {}));

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(page);
  await page.locator('.hero-title').waitFor({ timeout: 10000 });
  const heroText = (await page.locator('.hero-title').innerText()).replace(/\s+/g, ' ').trim();
  check('Main menu loads, connects and shows PLAY tab', /BLACK/.test(heroText) && /UMBRA/.test(heroText), heroText);

  // ---------- Onboarding (first visit) ----------
  await dismissOnboarding(page);

  // ---------- Main-menu background loop ----------
  const menuVideo = page.locator('video.menu-trailer-video').first();
  const hasMenuVideo = await waitFor(async () => (await menuVideo.count()) === 1, 4000);
  if (!hasMenuVideo.ok) {
    check('Main-menu background video exists', false, 'video.menu-trailer-video not found');
  } else {
    const before = await menuVideo.evaluate((v) => ({
      src: v.getAttribute('src') || v.currentSrc || '',
      muted: v.muted,
      loop: v.loop,
      playsInline: v.playsInline,
      readyState: v.readyState,
      currentTime: v.currentTime,
      paused: v.paused,
    }));
    await sleep(1400);
    const after = await menuVideo.evaluate((v) => ({ currentTime: v.currentTime, paused: v.paused, readyState: v.readyState }));
    const advanced = after.currentTime > before.currentTime + 0.05 || (after.readyState >= 2 && after.currentTime > 0.05);
    check(
      'Main menu uses the small menu-loop video, muted, looping and inline',
      /\/video\/menu-loop\.mp4(\?.*)?$/.test(before.src) && before.muted === true && before.loop === true && before.playsInline === true,
      JSON.stringify({ src: before.src, muted: before.muted, loop: before.loop, playsInline: before.playsInline }),
    );
    check('Menu loop video plays and advances', !after.paused && advanced, JSON.stringify({ before: before.currentTime, after: after.currentTime, readyState: after.readyState }));
    const loopHead = await mediaHead(BASE, '/video/menu-loop.mp4');
    check('Menu loop file is small (at most 2.5 MB) and video/mp4', loopHead.ok && loopHead.bytes > 5000 && loopHead.bytes <= 2_500_000 && loopHead.type.startsWith('video/mp4'), `${loopHead.status} ${loopHead.bytes} bytes ${loopHead.type}`);
    const fullHead = await mediaHead(BASE, '/video/black-umbra-trailer.mp4');
    check('Full 40s trailer file is still served', fullHead.ok && fullHead.bytes > 5_000_000 && fullHead.type.startsWith('video/mp4'), `${fullHead.status} ${fullHead.bytes} bytes ${fullHead.type}`);
  }

  // ---------- Menu music toggle and mobile hint ----------
  const musicToggle = page.locator('.menu-music-toggle').first();
  const musicShell = page.locator('.menu-shell').first();
  const readMusicState = () => musicShell.getAttribute('data-menu-music').catch(() => null);

  // ---------- Opening Settings first keeps the arena score off ----------
  try {
    const settingsFirst = page.locator('.topnav button').filter({ hasText: /SETTINGS/i }).first();
    await settingsFirst.click();
    const settingsFirstOpen = await waitFor(async () => (await page.locator('.settings-layout').count()) > 0 && (await page.locator('.settings-layout').first().isVisible().catch(() => false)), 5000);
    const settingsFirstMusic = settingsFirstOpen.ok
      ? await waitFor(async () => (await page.locator('[data-settings-music="on"]').count()) > 0, 3500)
      : { ok: false };
    const menuDuring = await readMusicState();
    const settingsFirstClose = page.locator('.modal-card .modal-close').first();
    if (await settingsFirstClose.count()) await settingsFirstClose.click().catch(() => {});
    await waitFor(async () => (await page.locator('.settings-layout').count()) === 0, 4000);
    const menuAfter = await readMusicState();
    const hintBack = (await page.locator('.menu-music-hint').count()) > 0 && await page.locator('.menu-music-hint').first().isVisible().catch(() => false);
    check(
      'Opening Settings first plays the tactical score while the arena score stays off',
      settingsFirstOpen.ok && settingsFirstMusic.ok && menuDuring === 'off' && menuAfter === 'off' && hintBack,
      `open=${settingsFirstOpen.ok} settingsMusic=${settingsFirstMusic.ok} menu=${menuDuring}->${menuAfter} hint=${hintBack}`,
    );
  } catch (err) {
    check('Opening Settings first plays the tactical score while the arena score stays off', false, String(err?.message || err).slice(0, 200));
  } finally {
    const close = page.locator('.modal-card .modal-close').first();
    if (await close.count()) await close.click().catch(() => {});
    await waitFor(async () => (await page.locator('.settings-layout').count()) === 0, 3000).catch(() => {});
  }

  if ((await musicToggle.count()) === 1 && (await musicToggle.isVisible())) {
    const labelBefore = (await musicToggle.innerText()).replace(/\s+/g, ' ').trim();
    const videoMuted = await menuVideo.evaluate((v) => v.muted).catch(() => null);
    const musicBefore = await readMusicState();
    const hintCount = await page.locator('.menu-music-hint').count();
    const hintBefore = hintCount > 0 && (await page.locator('.menu-music-hint').first().isVisible().catch(() => false));
    await musicToggle.click();
    const musicOn = await waitFor(async () => {
      const state = await readMusicState();
      const cls = await musicToggle.getAttribute('class');
      const pressed = await musicToggle.getAttribute('aria-pressed');
      return state === 'on' && /is-on/.test(cls || '') && pressed === 'true';
    }, 3500);
    const hintAfter = await page.locator('.menu-music-hint').first().isVisible().catch(() => false);
    check(
      'Menu music toggle starts off, turns on and the background video stays muted',
      /MUSIC OFF/i.test(labelBefore) && musicBefore === 'off' && videoMuted === true && musicOn.ok,
      `${labelBefore} state=${musicBefore} videoMuted=${videoMuted} hint=${hintBefore}->${hintAfter}`,
    );
    const labelOn = (await musicToggle.innerText()).replace(/\s+/g, ' ').trim();
    if (hintCount > 0) {
      check('Menu music label and TAP FOR SOUND hint update when music is on', /MUSIC ON/i.test(labelOn) && hintBefore && !hintAfter, `${labelOn} before=${hintBefore} after=${hintAfter}`);
    } else {
      check('Mobile sound hint element is present', false, '.menu-music-hint not found');
    }
    await musicToggle.click();
    const musicOff = await waitFor(async () => (await readMusicState()) === 'off' && (await musicToggle.getAttribute('aria-pressed')) === 'false', 2500);
    check('Menu music toggle turns music off again', musicOff.ok, `state=${await readMusicState()}`);
    await musicToggle.click();
    const musicOnAgain = await waitFor(async () => (await readMusicState()) === 'on', 2500);
    check('Menu music toggle turns music back on', musicOnAgain.ok);
  } else {
    check('Menu music toggle is present on the main menu', false);
  }

  // ---------- Trailer modal: playback, captions, text version ----------
  const trailerBtn = page.getByRole('button', { name: /WATCH TRAILER/i }).first();
  await trailerBtn.click();
  const trailerPaused = await waitFor(async () => (await readMusicState()) === 'paused', 2500);
  check('Menu music pauses while the trailer modal is open', trailerPaused.ok, `state=${await readMusicState()}`);
  const trailerVideo = page.locator('video.trailer-video').first();
  const trailerReady = await waitFor(async () => (await trailerVideo.count()) === 1 && (await trailerVideo.evaluate((v) => v.readyState)) >= 2, 15000);
  if (!trailerReady.ok) {
    check('WATCH TRAILER opens the full trailer video', false, 'trailer video missing or not ready');
  } else {
    const trailerInfo = await trailerVideo.evaluate((v) => ({ src: v.getAttribute('src') || '', controls: v.controls }));
    check('WATCH TRAILER plays the full trailer with controls', /black-umbra-trailer\.mp4/.test(trailerInfo.src) && trailerInfo.controls === true, JSON.stringify(trailerInfo));
    const ccToggle = page.locator('.trailer-cc-toggle').first();
    if ((await ccToggle.count()) === 1) {
      const initialPressed = await ccToggle.getAttribute('aria-pressed');
      if (initialPressed !== 'true') await ccToggle.click();
      const ccOn = await waitFor(async () => {
        const pressed = await ccToggle.getAttribute('aria-pressed');
        const visible = await page.locator('.trailer-cc-line').first().isVisible().catch(() => false);
        return pressed === 'true' && visible;
      }, 5000);
      const ccText = ccOn.ok ? (await page.locator('.trailer-cc-line').first().innerText().catch(() => '')).trim() : '';
      check('Trailer captions toggle shows caption lines', ccOn.ok && ccText.length > 0, `pressed=${initialPressed} text="${ccText.slice(0, 80)}"`);
      await ccToggle.click();
      const ccOff = await waitFor(async () => {
        const pressed = await ccToggle.getAttribute('aria-pressed');
        const lines = await page.locator('.trailer-cc-line').count();
        return pressed === 'false' && lines === 0;
      }, 2500);
      check('Trailer captions toggle turns captions off', ccOff.ok);
    } else {
      check('Trailer captions toggle is present', false);
    }
    const textVersion = page.locator('.trailer-text-version').first();
    if ((await textVersion.count()) === 1) {
      const raw = (await textVersion.evaluate((el) => el.textContent || '')).replace(/\s+/g, ' ').trim();
      check('Trailer text version is available and includes key cues', raw.length > 120 && /M\.O\.A\.B/i.test(raw), `length=${raw.length}`);
    } else {
      check('Trailer text version is present', false);
    }
  }
  const modalClose = page.locator('.modal-card .modal-close').first();
  if (await modalClose.count()) await modalClose.click().catch(() => {});
  await waitFor(async () => (await page.locator('video.trailer-video').count()) === 0, 5000);
  const musicResumed = await waitFor(async () => (await readMusicState()) === 'on', 3000);
  check('Menu music resumes after the trailer modal closes', musicResumed.ok, `state=${await readMusicState()}`);

  // ---------- Settings: tactical score and arena music hold ----------
  try {
    const settingsBtn = page.locator('.topnav button').filter({ hasText: /SETTINGS/i }).first();
    await settingsBtn.click();
    const settingsPanel = page.locator('.settings-layout').first();
    const settingsOpen = await waitFor(async () => (await settingsPanel.count()) > 0 && (await settingsPanel.isVisible().catch(() => false)), 5000);
    const settingsMusic = settingsOpen.ok
      ? await waitFor(async () => (await page.locator('[data-settings-music="on"]').count()) > 0 && (await readMusicState()) === 'paused', 3500)
      : { ok: false };
    const settingsAttr = await page.locator('[data-settings-music]').first().getAttribute('data-settings-music').catch(() => null);
    check(
      'Settings plays the tactical background score and holds the arena score',
      settingsOpen.ok && settingsMusic.ok,
      `open=${settingsOpen.ok} settingsMusic=${settingsAttr} menu=${await readMusicState()}`,
    );
    const settingsClose = page.locator('.modal-card .modal-close').first();
    if (await settingsClose.count()) await settingsClose.click().catch(() => {});
    await waitFor(async () => (await page.locator('.settings-layout').count()) === 0, 4000);
    const arenaResumed = await waitFor(async () => (await readMusicState()) === 'on', 3000);
    check('Arena score resumes after Settings closes', arenaResumed.ok, `state=${await readMusicState()}`);
  } catch (err) {
    check('Settings plays the tactical background score and holds the arena score', false, String(err?.message || err).slice(0, 200));
  } finally {
    const settingsClose = page.locator('.modal-card .modal-close').first();
    if (await settingsClose.count()) await settingsClose.click().catch(() => {});
    await waitFor(async () => (await page.locator('.settings-layout').count()) === 0, 3000).catch(() => {});
  }

  // ---------- Onboarding replay from the field manual ----------
  try {
    await page.getByRole('button', { name: /HOW TO PLAY/i }).first().click();
    const replayBtn = page.getByRole('button', { name: /REPLAY FIRST-TIME GUIDE/i }).first();
    const howToOpen = await waitFor(async () => (await replayBtn.count()) === 1 && (await replayBtn.isVisible()), 5000);
    if (howToOpen.ok) {
      await replayBtn.click();
      const guide = page.locator('.onboarding-guide').first();
      const reopened = await waitFor(async () => {
        if (!(await guide.count()) || !(await guide.isVisible().catch(() => false))) return false;
        const text = (await guide.innerText().catch(() => '')).replace(/\s+/g, ' ');
        return /STEP 1 OF 3/i.test(text) && /MOVE & FIGHT/i.test(text);
      }, 5000);
      check('Field manual REPLAY FIRST-TIME GUIDE reopens the onboarding guide', reopened.ok);
      await page.getByRole('button', { name: /GOT IT/i }).first().click({ timeout: 5000 }).catch(() => {});
      await waitFor(async () => !(await guide.isVisible().catch(() => false)), 3000);
    } else {
      check('Field manual REPLAY FIRST-TIME GUIDE reopens the onboarding guide', false, 'replay button not found');
      await page.locator('.modal-card .modal-close').first().click().catch(() => {});
    }
  } catch (err) {
    check('Field manual REPLAY FIRST-TIME GUIDE reopens the onboarding guide', false, String(err?.message || err).slice(0, 200));
  }

  // ---------- Accounts and leaderboard ----------
  try {
    const accountPass = 'ci-pass-1234';
    const accountName = `CITEST${String(Date.now()).slice(-6)}`;
    await page.getByRole('button', { name: /RANKINGS/i }).first().click();
    const panel = page.locator('.account-panel').first();
    const panelOpen = await waitFor(async () => (await panel.count()) === 1 && (await panel.isVisible().catch(() => false)), 5000);
    check('RANKINGS opens the Operator Account and leaderboard panel', panelOpen.ok, panelOpen.ok ? '' : 'panel not visible');
    if (panelOpen.ok) {
      const boardLoaded = await waitFor(async () => (await page.locator('.leaderboard-section').count()) === 1 && ((await page.locator('.leaderboard-list, .leaderboard-empty').count()) > 0), 6000);
      check('Leaderboard section loads in the account panel', boardLoaded.ok);

      const nameInput = panel.locator('input[autocomplete="username"]').first();
      const passInput = panel.locator('input[type="password"]').first();
      const registerTab = panel.locator('.account-tabs button').filter({ hasText: /CREATE ACCOUNT/i }).first();
      await registerTab.click();
      await nameInput.fill(accountName);
      await passInput.fill(accountPass);
      await panel.locator('button.account-submit').click();
      const signedIn = await waitFor(async () => {
        const state = await panel.getAttribute('data-account-state');
        const text = await panel.innerText().catch(() => '');
        return state === 'signed-in' && /CLOUD OPERATOR/i.test(text);
      }, 10000);
      const tokenSaved = await page.evaluate(() => (window.localStorage.getItem('black-umbra-account-token-v1') || '').length >= 16);
      check('CREATE ACCOUNT signs in and stores the account token', signedIn.ok && tokenSaved, `signedIn=${signedIn.ok} token=${tokenSaved}`);

      const mine = page.locator('.leaderboard-row', { hasText: accountName }).first();
      const mineVisible = await waitFor(async () => (await mine.count()) === 1 && /YOU/.test(await mine.innerText().catch(() => '')), 6000);
      check('Leaderboard shows the new account row with YOU badge', mineVisible.ok);

      await panel.locator('button.account-sync').click();
      const synced = await waitFor(async () => {
        const notices = `${await panel.locator('.account-notice').innerText().catch(() => '')} ${await panel.locator('.account-error').innerText().catch(() => '')}`;
        return /Cloud save and account refreshed/i.test(notices);
      }, 8000);
      const boardResp = await fetch(`${BASE}/api/leaderboard`).then((r) => r.json()).catch(() => null);
      const onBoard = Boolean(boardResp && boardResp.ok && Array.isArray(boardResp.entries) && boardResp.entries.some((e) => String(e.name).toLowerCase() === accountName.toLowerCase()));
      const zeroCareer = Boolean(boardResp && boardResp.ok && boardResp.entries.some((e) => String(e.name).toLowerCase() === accountName.toLowerCase() && Number(e.xp) === 0 && Number(e.wins) === 0));
      check('SYNC CLOUD SAVE succeeds and the new account is on /api/leaderboard with 0 XP', synced.ok && onBoard && zeroCareer, `synced=${synced.ok} api=${onBoard} zero=${zeroCareer}`);

      await page.locator('.modal-card .modal-close').first().click();
      await waitFor(async () => (await panel.count()) === 0, 4000);
      await page.getByRole('button', { name: /RANKINGS/i }).first().click();
      const stillSignedIn = await waitFor(async () => {
        const state = await panel.getAttribute('data-account-state');
        const text = await panel.innerText().catch(() => '');
        return state === 'signed-in' && /CLOUD OPERATOR/i.test(text) && new RegExp(accountName, 'i').test(text);
      }, 7000);
      check('Account stays signed in after closing and reopening the panel', stillSignedIn.ok);

      await panel.locator('button.account-signout').click();
      const signedOut = await waitFor(async () => {
        const state = await panel.getAttribute('data-account-state');
        const activeTab = ((await panel.locator('.account-tab.is-active').innerText().catch(() => '')) || '').toUpperCase();
        return state === 'signed-out' && /SIGN IN/.test(activeTab);
      }, 5000);
      const tokenCleared = await page.evaluate(() => !window.localStorage.getItem('black-umbra-account-token-v1'));
      check('SIGN OUT returns to the SIGN IN tab and clears the token', signedOut.ok && tokenCleared, `signedOut=${signedOut.ok} cleared=${tokenCleared}`);

      await panel.locator('.account-tabs button').filter({ hasText: /SIGN IN/i }).first().click();
      await nameInput.fill(accountName);
      await passInput.fill('wrong-pass-9999');
      await panel.locator('button.account-submit').click();
      const wrongErr = await waitFor(async () => /Wrong callsign or passphrase/i.test(await panel.locator('.account-error').innerText().catch(() => '')), 6000);
      check('Wrong passphrase shows a generic sign-in error', wrongErr.ok);

      await passInput.fill(accountPass);
      await panel.locator('button.account-submit').click();
      const signedBackIn = await waitFor(async () => {
        const state = await panel.getAttribute('data-account-state');
        const text = await panel.innerText().catch(() => '');
        return state === 'signed-in' && new RegExp(accountName, 'i').test(text);
      }, 8000);
      check('Existing account signs in again with the right passphrase', signedBackIn.ok);

      await page.locator('.modal-card .modal-close').first().click();
      await waitFor(async () => (await panel.count()) === 0, 4000);
    }
  } catch (err) {
    check('Accounts and leaderboard flow completes', false, String(err?.message || err).slice(0, 200));
  }

  // ---------- Practice Range starts a live match ----------
  try {
    await page.getByRole('button', { name: /PRACTICE RANGE/i }).first().click();
    const lobby = await waitFor(async () => (await page.locator('.code-badge-value').count()) > 0, 15000);
    check('Practice Range creates the Training Range lobby', lobby.ok);
    const lobbyMusic = lobby.ok
      ? await waitFor(async () => (await page.locator('[data-lobby-music="on"]').count()) > 0, 5000)
      : { ok: false };
    const lobbyMusicAttr = await page.locator('[data-lobby-music]').first().getAttribute('data-lobby-music').catch(() => null);
    check('Lobby plays the tactical background score', lobbyMusic.ok, `marker=${lobbyMusicAttr}`);
    const startBtn = page.getByRole('button', { name: /START MATCH/i }).first();
    await startBtn.waitFor({ state: 'visible', timeout: 15000 });
    await startBtn.click();
    const enterBtn = page.locator('button[data-action="enter"]').first();
    await enterBtn.waitFor({ state: 'visible', timeout: 45000 });
    await enterBtn.click();
    const canvas = await waitFor(async () => (await page.locator('canvas.bu-canvas').count()) > 0, 30000);
    const hud = canvas.ok ? await waitFor(async () => (await page.locator('.bu-killfeed, .bu-vitals, .bu-gear-row, .bu-announce').count()) > 0, 20000) : { ok: false };
    check('Practice Range match starts with canvas and HUD visible', canvas.ok && hud.ok, `canvas=${canvas.ok} hud=${hud.ok}`);

    // Pause via Escape (free-cursor fallback or releasing pointer lock) or the touch pause control.
    const isPausedForMusic = async () => {
      const pausedClass = await page.evaluate(() => Boolean(document.querySelector('.bu-hud')?.classList.contains('paused')));
      const pauseMusic = (await page.locator('[data-pause-music="on"]').count().catch(() => 0)) > 0;
      return pausedClass && pauseMusic;
    };
    const readPauseMusic = () => page.locator('[data-pause-music]').first().getAttribute('data-pause-music').catch(() => null);
    const tryPause = async () => {
      await page.keyboard.press('Escape');
      let pauseState = await waitFor(isPausedForMusic, 3000, 150);
      if (pauseState.ok) return pauseState;
      await page.locator('canvas.bu-canvas').first().click({ position: { x: 240, y: 240 }, timeout: 2500 }).catch(() => {});
      await page.keyboard.press('Escape');
      pauseState = await waitFor(isPausedForMusic, 3000, 150);
      if (pauseState.ok) return pauseState;
      await page.evaluate(() => {
        const btn = document.querySelector('button[data-touch="pause"]');
        if (!btn) return;
        btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 71 }));
      });
      return waitFor(isPausedForMusic, 3000, 150);
    };
    if (hud.ok) {
      const readHudPaused = () => page.evaluate(() => Boolean(document.querySelector('.bu-hud')?.classList.contains('paused'))).catch(() => false);
      let pauseOk = false;
      let pauseDetail = '';
      try {
        const paused = await tryPause();
        const pauseClass = await readHudPaused();
        pauseOk = paused.ok;
        pauseDetail = `pauseMusic=${await readPauseMusic()} pauseClass=${pauseClass}`;
      } catch (err) {
        pauseDetail = String(err?.message || err).slice(0, 180);
      }
      check('Paused match plays the tactical background score', pauseOk, pauseDetail);
      let resumeOk = false;
      let resumeDetail = '';
      try {
        if (await readHudPaused()) {
          const resumeBtn = page.locator('.bu-pause button[data-action="resume"]').first();
          await resumeBtn.click({ timeout: 3000 }).catch(async () => {
            await page.evaluate(() => document.querySelector('.bu-pause button[data-action="resume"]')?.click());
          });
          const resumed = await waitFor(async () => {
            const pausedStill = await readHudPaused();
            const pauseMusic = (await page.locator('[data-pause-music="on"]').count().catch(() => 0)) > 0;
            return !pausedStill && !pauseMusic;
          }, 5000, 150);
          resumeOk = resumed.ok;
          if (!resumeOk) resumeDetail = `pauseMusic=${await readPauseMusic()}`;
        } else {
          resumeDetail = 'pause menu did not open';
        }
      } catch (err) {
        resumeDetail = String(err?.message || err).slice(0, 180);
      }
      check('Resume closes the pause overlay and returns to the match', resumeOk, resumeDetail);
    }
  } catch (err) {
    check('Practice Range match starts with canvas and HUD visible', false, String(err?.message || err).slice(0, 200));
  }

  // ---------- Respawn tracker and landed flight HUD (snapshot-driven) ----------
  try {
    await page.evaluate(() => { window.__ciSnap = { wreck: true, wreckDestroyedAt: 0 }; });
    // Read the row in one page task so pooled row reuse cannot mix the selector
    // result with data from a different vehicle.
    const readWreck = () => page.evaluate(() => {
      const el = [...document.querySelectorAll('.bu-wreck-row[data-vehicle-id="ci-wreck"]')]
        .find((row) => !row.hidden && row.getClientRects().length > 0);
      if (!el) return null;
      return {
        id: el.dataset.vehicleId || '',
        kind: el.dataset.vehicleKind || '',
        seconds: Number(el.dataset.seconds || 0),
        text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
      };
    });
    const wreckShown = await waitFor(async () => {
      const info = await readWreck();
      return info && info.kind === 'skybike' && info.seconds > 0 && info.seconds <= 15 && /SKYBIKE RESPAWN \d+s/.test(info.text) ? info : null;
    }, 8000, 150);
    const wreckInfo = wreckShown.ok ? wreckShown.value : await readWreck().catch(() => null);
    check(
      'Destroyed vehicle shows the respawn tracker row with countdown',
      wreckShown.ok && wreckInfo?.id === 'ci-wreck' && wreckInfo.kind === 'skybike' && wreckInfo.seconds > 0 && wreckInfo.seconds <= 15 && /SKYBIKE RESPAWN \d+s/.test(wreckInfo.text),
      JSON.stringify(wreckInfo),
    );
    let countedDown = false;
    if (wreckShown.ok) {
      const firstSecs = wreckInfo.seconds;
      const down = await waitFor(async () => {
        const info = await readWreck();
        return info && info.id === 'ci-wreck' && info.kind === 'skybike' && info.seconds > 0 && info.seconds < firstSecs;
      }, 5000, 200);
      countedDown = down.ok;
    }
    check('Respawn tracker countdown decreases while the wreck waits', countedDown);

    await page.evaluate(() => { window.__ciSnap = { wreck: false }; });
    const wreckCleared = await waitFor(async () => {
      const rows = page.locator('.bu-wreck-row[data-vehicle-id="ci-wreck"]');
      if ((await rows.count()) === 0) return true;
      return !(await rows.first().isVisible().catch(() => false));
    }, 5000, 150);
    check('Respawn tracker row clears when the vehicle rebuilds', wreckCleared.ok);

    await page.evaluate(() => { window.__ciSnap = { landed: true }; });
    const readLanded = () => page.evaluate(() => {
      const panel = document.querySelector('.bu-vehicle-panel');
      const flight = document.querySelector('.bu-veh-flight-state');
      const alt = document.querySelector('.bu-veh-alt b, [data-ref="vehAlt"]');
      const root = document.querySelector('.bu-game-root > .bu-hud');
      if (!panel || !flight) return null;
      const cs = getComputedStyle(panel);
      const rect = panel.getBoundingClientRect();
      return {
        visible: cs.display !== 'none' && cs.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
        driving: Boolean(root?.classList.contains('driving')),
        flight: (flight.textContent || '').trim().toUpperCase(),
        alt: alt?.textContent || '',
        panelClass: panel.className,
        rootClass: root?.className || '',
      };
    });
    const landed = await waitFor(async () => {
      const v = await readLanded();
      return v && v.visible && v.driving && v.flight === 'LANDED' ? v : null;
    }, 6000, 150);
    const landedInfo = landed.ok ? landed.value : await readLanded();
    check('Grounded Skybike HUD shows LANDED flight state', landed.ok, JSON.stringify(landedInfo));
    await page.evaluate(() => { window.__ciSnap = null; });
  } catch (err) {
    check('Respawn tracker and landing HUD checks complete', false, String(err?.message || err).slice(0, 200));
  }

  // ---------- Embedded iframe voice prompt ----------
  let embedContext = null;
  let embedPage = null;
  try {
    // Same low-quality init script as the main context so software WebGL keeps
    // enough frame rate for the in-frame briefing button to settle.
    embedContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await embedContext.addInitScript(initScript);
    embedPage = await embedContext.newPage();
    watch(embedPage);
    await embedPage.route(`${BASE}/__embed-check`, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html><body style="margin:0;background:#000"><iframe src="/" title="Embedded Black Umbra" style="width:100vw;height:100vh;border:0"></iframe></body></html>',
      }),
    );
    await embedPage.goto(`${BASE}/__embed-check`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const frameResult = await waitFor(async () => embedPage.frames().find((f) => f !== embedPage.mainFrame() && f.url().startsWith(BASE)), 12000, 150);
    check('Embedded frame check loads the game in an iframe', frameResult.ok, frameResult.ok ? '' : 'iframe not found');
    if (frameResult.ok) {
      const f = frameResult.value;
      await f.waitForSelector('.menu-shell', { timeout: 30000 });
      await f.waitForSelector('.footer-conn--on', { timeout: 25000 });
      const guide = f.locator('.onboarding-guide').first();
      if (await guide.count().catch(() => 0) && (await guide.isVisible().catch(() => false))) {
        const gotIt = f.getByRole('button', { name: /GOT IT|SKIP|CLOSE/i }).first();
        if (await gotIt.count().catch(() => 0)) await gotIt.click({ timeout: 5000 }).catch(() => {});
        await waitFor(async () => !(await guide.isVisible().catch(() => false)), 4000);
      }
      await f.getByRole('button', { name: /PRACTICE RANGE/i }).first().click({ timeout: 8000 });
      const note = f.locator('.voice-frame-note').first();
      const noteShown = await waitFor(async () => {
        if (!(await note.count()) || !(await note.isVisible().catch(() => false))) return false;
        const text = (await note.innerText().catch(() => '')).replace(/\s+/g, ' ');
        return /Embedded window/i.test(text) && /OPEN IN NEW TAB/i.test(text);
      }, 15000, 150);
      const noteAction = await note.locator('button').filter({ hasText: /OPEN IN NEW TAB/i }).count().catch(() => 0);
      check('Embedded lobby shows the voice-frame notice with OPEN IN NEW TAB', noteShown.ok && noteAction > 0, `note=${noteShown.ok} action=${noteAction}`);

      const startBtn = f.getByRole('button', { name: /START MATCH/i }).first();
      await startBtn.waitFor({ state: 'visible', timeout: 15000 });
      await startBtn.click();
      const enterBtn = f.locator('button[data-action="enter"]').first();
      await enterBtn.waitFor({ state: 'visible', timeout: 45000 });
      await enterBtn.click({ timeout: 8000 }).catch(async () => {
        // Under slow software WebGL the button never reports stable for a mouse
        // click; dispatch the DOM click so the briefing flow can still be checked.
        await enterBtn.evaluate((el) => el.click());
      });
      const pill = f.locator('.voice-panel--compact .voice-pill-tab').first();
      const pillShown = await waitFor(async () => {
        if (!(await pill.count()) || !(await pill.isVisible().catch(() => false))) return false;
        return /VOICE IN NEW TAB/i.test(await pill.innerText().catch(() => ''));
      }, 20000, 200);
      const embeddedAttr = await f.locator('.voice-panel--compact[data-embedded="true"]').count().catch(() => 0);
      check('Embedded in-match voice pill shows VOICE IN NEW TAB', pillShown.ok && embeddedAttr > 0, `pill=${pillShown.ok} embedded=${embeddedAttr}`);
    }
  } catch (err) {
    check('Embedded frame voice prompt flow completes', false, String(err?.message || err).slice(0, 200));
  } finally {
    if (embedPage) await embedPage.close().catch(() => {});
    if (embedContext) await embedContext.close().catch(() => {});
  }

  // ---------- Mobile onboarding fits the viewport ----------
  let mobileContext = null;
  try {
    mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const mobile = await mobileContext.newPage();
    watch(mobile);
    await mobile.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const mobileGuide = mobile.locator('.onboarding-guide').first();
    await mobileGuide.waitFor({ state: 'visible', timeout: 15000 });
    const nextBtn = mobile.getByRole('button', { name: /NEXT/i }).first();
    await nextBtn.click();
    await nextBtn.click();
    const step3 = await waitFor(async () => {
      const t = (await mobileGuide.innerText().catch(() => '')).replace(/\s+/g, ' ');
      return /STEP 3 OF 3/i.test(t) ? t : null;
    }, 3000, 150);
    const actionsFit = await mobile.evaluate(() => {
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const check = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05;
        return { visible, top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), inView: r.top >= 0 && r.left >= 0 && r.bottom <= vh + 0.5 && r.right <= vw + 0.5 };
      };
      return { vh, vw, gotIt: check('.onboarding-skip'), practice: check('.onboarding-practice'), manual: check('.onboarding-manual') };
    });
    const practiceOk = Boolean(actionsFit.practice?.visible && actionsFit.practice.inView);
    const manualOk = Boolean(actionsFit.manual?.visible && actionsFit.manual.inView);
    check('Mobile onboarding step 3 actions fit inside the 390x844 viewport', step3.ok && practiceOk && manualOk, JSON.stringify(actionsFit));
    await mobile.getByRole('button', { name: /START PRACTICE RANGE/i }).first().click({ timeout: 5000 });
    const practiceLobby = await waitFor(async () => (await mobile.locator('.code-badge-value').count()) > 0, 12000, 150);
    check('Mobile onboarding START PRACTICE RANGE button is clickable', practiceLobby.ok);
  } catch (err) {
    check('Mobile onboarding layout check completes', false, String(err?.message || err).slice(0, 200));
  } finally {
    if (mobileContext) await mobileContext.close().catch(() => {});
  }

  // ---------- Error checks ----------
  const relevantErrors = pageErrors.filter((line) => !/favicon/i.test(line));
  check('No uncaught page or console errors', relevantErrors.length === 0, relevantErrors.slice(0, 4).join(' | '));
}

main()
  .catch((err) => {
    check('Browser CI checks completed without throwing', false, String(err?.message || err).slice(0, 400));
  })
  .finally(async () => {
    try {
      if (browser) await browser.close();
    } catch {
      // Ignore.
    }
    await stopTempServer();
    for (const file of tempFiles) {
      try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
    }
    const failed = results.filter((r) => !r.ok);
    console.log(`\nSUMMARY  ${results.length - failed.length}/${results.length} passed; failed=${failed.length}`);
    for (const r of failed) console.log(`FAILED  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
    process.exit(failed.length ? 1 : 0);
  });
