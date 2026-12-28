// Captures still pictures of the built game for the Freebuff community listing
// and other store cards. Starts its own temporary production server on a free
// port (never 3010) and never changes game data.
//
// Usage: node scripts/capture-listing-shot.mjs
// Output: screenshots/community-listing/{menu,onboarding,trailer-modal,leaderboard,gameplay}.png
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const OUT = process.env.SHOTS_DIR || path.join('screenshots', 'community-listing');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null;
let serverProc = null;
const tempFiles = [];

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
  const cloudFile = path.join(os.tmpdir(), `bu-shot-cloud-${process.pid}.json`);
  const accountFile = path.join(os.tmpdir(), `bu-shot-accounts-${process.pid}.json`);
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
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 150; i++) {
    if (serverProc.exitCode !== null) throw new Error(`temp server exited early (${serverProc.exitCode})`);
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

async function waitFor(pred, timeoutMs, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await pred();
      if (v) return v;
    } catch {
      // Keep polling while the page transitions.
    }
    await sleep(intervalMs);
  }
  return null;
}

async function snap(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, timeout: 25000 });
  console.log(`SHOT  ${file}`);
}

const initScript = () => {
  try {
    const settingsKey = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(settingsKey) || '{}');
    window.localStorage.setItem(settingsKey, JSON.stringify({ ...cur, quality: 'high', showFps: false }));
  } catch {
    // Ignore storage errors.
  }
};

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const base = await startTempServer();
  console.log(`INFO  temp server ${base}`);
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
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await context.addInitScript(initScript);
  const page = await context.newPage();
  page.on('dialog', (d) => d.accept().catch(() => {}));

  await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 25000 });
  await page.waitForSelector('.hero-title', { timeout: 10000 });

  // First-run onboarding guide shows on a fresh profile; capture it, then dismiss it.
  try {
    await page.waitForSelector('.onboarding-guide', { timeout: 6000 });
    await sleep(500);
    await snap(page, 'onboarding');
    const gotIt = page.getByRole('button', { name: /GOT IT/i }).first();
    if (await gotIt.count()) await gotIt.click().catch(() => {});
    await waitFor(async () => !(await page.locator('.onboarding-guide').isVisible().catch(() => false)), 4000);
  } catch {
    console.log('INFO  onboarding guide screenshot skipped');
  }

  // Let the background footage reach an action frame.
  await sleep(3200);
  await snap(page, 'menu');

  const trailerBtn = page.getByRole('button', { name: /WATCH TRAILER/i });
  if (await trailerBtn.count()) {
    await trailerBtn.click();
    await page.waitForSelector('video.trailer-video', { timeout: 8000 });
    const ccToggle = page.locator('.trailer-cc-toggle').first();
    if (await ccToggle.count()) {
      if ((await ccToggle.getAttribute('aria-pressed')) !== 'true') await ccToggle.click().catch(() => {});
    }
    // Clicking inside the tall modal can scroll the backdrop; show the header and video from the top.
    await page.evaluate(() => {
      document.querySelectorAll('.modal-backdrop').forEach((el) => el.scrollTo(0, 0));
    });
    await sleep(2600);
    await snap(page, 'trailer-modal');
    if (await ccToggle.count()) await ccToggle.click().catch(() => {});
    await page.keyboard.press('Escape');
    const modalClosed = await waitFor(async () => (await page.locator('.modal-card').count()) === 0, 4000);
    if (!modalClosed) {
      await page.evaluate(() => document.querySelector('.modal-close')?.click());
      await waitFor(async () => (await page.locator('.modal-card').count()) === 0, 4000);
    }
    if (await page.locator('.modal-card').count()) throw new Error('Trailer modal did not close');
  }

  // Accounts and leaderboard: register a demo operator on the temp server and capture the panel.
  try {
    const rankingsBtn = page.getByRole('button', { name: /RANKINGS/i }).first();
    if (await rankingsBtn.count()) {
      await rankingsBtn.click();
      const panel = page.locator('.account-panel').first();
      await page.waitForSelector('.account-panel', { timeout: 8000 });
      const registerTab = panel.locator('.account-tabs button').filter({ hasText: /CREATE ACCOUNT/i }).first();
      if (await registerTab.count()) {
        await registerTab.click();
        await panel.locator('input[autocomplete="username"]').first().fill('NIGHTSHADE');
        await panel.locator('input[type="password"]').first().fill('listing-demo-1234');
        await panel.locator('button.account-submit').click();
        const signedIn = await waitFor(async () => (await panel.getAttribute('data-account-state')) === 'signed-in', 10000);
        if (signedIn) {
          await panel.locator('button.account-sync').click().catch(() => {});
          await waitFor(async () => (await page.locator('.leaderboard-row', { hasText: 'NIGHTSHADE' }).count()) === 1, 6000);
        }
        await sleep(600);
        await snap(page, 'leaderboard');
      }
      await page.keyboard.press('Escape');
      const closed = await waitFor(async () => (await page.locator('.account-panel').count()) === 0, 4000);
      if (!closed) await page.locator('.modal-card .modal-close').first().click().catch(() => {});
      await waitFor(async () => (await page.locator('.modal-card').count()) === 0, 4000);
    }
  } catch (err) {
    console.log(`INFO  leaderboard screenshot skipped: ${String(err?.message || err).slice(0, 160)}`);
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('.modal-card .modal-close').first().click().catch(() => {});
  }

  const practiceBtn = page.getByRole('button', { name: /PRACTICE RANGE/i });
  await practiceBtn.click({ timeout: 15000 });
  await page.waitForSelector('.code-badge-value', { timeout: 15000 });
  const startBtn = page.getByRole('button', { name: /START MATCH/i });
  await startBtn.waitFor({ state: 'visible', timeout: 15000 });
  await startBtn.click();
  const enterBtn = page.locator('button[data-action="enter"]');
  await enterBtn.waitFor({ state: 'visible', timeout: 45000 });
  await enterBtn.click();
  await page.waitForSelector('canvas.bu-canvas', { timeout: 30000 });
  // Wait for the match HUD to settle and the camera to show the arena.
  const hudReady = await waitFor(
    async () => (await page.locator('.bu-hud, .bu-vitals, .bu-killfeed').count()) > 0,
    15000,
  );
  if (!hudReady) console.log('INFO  HUD selectors not found; capturing canvas anyway');
  await sleep(3500);
  await snap(page, 'gameplay');
}

main()
  .catch((err) => {
    console.error(`FAIL  ${String(err?.message || err).slice(0, 500)}`);
    process.exitCode = 1;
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
  });
