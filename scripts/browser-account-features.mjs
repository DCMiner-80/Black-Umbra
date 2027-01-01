// Browser check for the account features: daily orders, recovery codes,
// passphrase change and account recovery. Starts its own temporary production
// server on a free port (never 3010) with temp cloud-save and account files,
// runs a headless Chromium flow, then exits non-zero if any check fails.
//
// Usage: node scripts/browser-account-features.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const FORBIDDEN_PORT = 3010;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const pageErrors = [];
let browser = null;
let serverProc = null;
let serverStderr = '';
const tempFiles = [];

// Narrow filters for harmless browser noise seen in headless or media runs.
const BENIGN_ERROR_PATTERNS = [
  /favicon/i,
  /play\(\) failed because the user didn't interact with the document first/i,
  /The AudioContext was not allowed to start/i,
  /The Web Audio API may not work/i,
];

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
      srv.close(() => {
        if (port === FORBIDDEN_PORT) resolve(freePort());
        else resolve(port);
      });
    });
  });
}

async function startTempServer() {
  const port = await freePort();
  if (port === FORBIDDEN_PORT) throw new Error('Refusing to start the temporary server on port 3010.');
  const cloudFile = path.join(os.tmpdir(), `bu-account-features-cloud-${process.pid}.json`);
  const accountFile = path.join(os.tmpdir(), `bu-account-features-accounts-${process.pid}.json`);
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
    if (serverProc.exitCode !== null) {
      throw new Error(`temp server exited early (${serverProc.exitCode}): ${serverStderr.slice(0, 400)}`);
    }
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
      const value = await pred();
      if (value) return { ok: true, value };
    } catch {
      // Keep polling while the page transitions.
    }
    await sleep(intervalMs);
  }
  return { ok: false, value: null };
}

const initScript = () => {
  try {
    const settingsKey = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(settingsKey) || '{}');
    window.localStorage.setItem(settingsKey, JSON.stringify({ ...cur, quality: 'low', showFps: false }));
  } catch {
    // Ignore storage errors.
  }
};

function watch(page) {
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (BENIGN_ERROR_PATTERNS.some((re) => re.test(text))) return;
    pageErrors.push(`console: ${text}`);
  });
}

async function dismissOnboarding(page) {
  const guide = page.locator('.onboarding-guide').first();
  const seen = await waitFor(async () => (await guide.count()) > 0 && (await guide.isVisible().catch(() => false)), 4000, 150);
  if (!seen.ok) return false;
  const gotIt = page.getByRole('button', { name: /GOT IT|SKIP|CLOSE/i }).first();
  if (await gotIt.count()) {
    await gotIt.click({ timeout: 5000 }).catch(() => {});
  } else {
    await guide.locator('button').last().click({ timeout: 3000 }).catch(() => {});
  }
  await waitFor(async () => !(await guide.isVisible().catch(() => false)), 5000);
  return true;
}

async function closeAccountPanel(page, panel) {
  const closeBtn = page.locator('.modal-card .modal-close').first();
  if (await closeBtn.count()) {
    await closeBtn.click({ timeout: 5000 }).catch(() => {});
  }
  let closed = await waitFor(async () => (await panel.count()) === 0, 3000);
  if (!closed.ok) {
    await page.keyboard.press('Escape').catch(() => {});
    closed = await waitFor(async () => (await panel.count()) === 0, 3000);
  }
  return closed.ok;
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
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await context.addInitScript(initScript);
  const page = await context.newPage();
  watch(page);
  page.on('dialog', (d) => d.accept().catch(() => {}));

  const accountName = 'RECOVERYACE';
  const firstPass = 'first-pass-123';
  const secondPass = 'second-pass-456';
  const thirdPass = 'third-pass-789';
  const savedCodes = [];

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 25000 });
  await dismissOnboarding(page);

  // ---------- Open RANKINGS and create the account ----------
  const panel = page.locator('.account-panel').first();
  await page.getByRole('button', { name: /RANKINGS/i }).first().click({ timeout: 15000 });
  await page.waitForSelector('.account-panel', { timeout: 10000 });
  const registerTab = panel.locator('.account-tabs button').filter({ hasText: /CREATE ACCOUNT/i }).first();
  await registerTab.click({ timeout: 10000 });
  const nameInput = panel.locator('.account-auth .account-form input[autocomplete="username"]').first();
  const passInput = panel.locator('.account-auth .account-form input[type="password"]').first();
  await nameInput.fill(accountName, { timeout: 15000 });
  await passInput.fill(firstPass, { timeout: 15000 });
  await panel.locator('button.account-submit').click({ timeout: 15000 });
  const signedIn = await waitFor(async () => {
    const state = await panel.getAttribute('data-account-state');
    const text = await panel.innerText().catch(() => '');
    return state === 'signed-in' && /CLOUD OPERATOR/i.test(text) && new RegExp(accountName, 'i').test(text);
  }, 20000);
  check('CREATE ACCOUNT signs in and shows the signed-in account panel', signedIn.ok);

  // ---------- Daily orders in the Operator Account ----------
  const dailyPanel = panel.locator('.daily-challenges-panel').first();
  const dailyRows = panel.locator('.daily-challenge-row');
  const dailyShown = await waitFor(async () => {
    if ((await dailyPanel.count()) === 0 || !(await dailyPanel.isVisible().catch(() => false))) return false;
    const text = (await dailyPanel.innerText().catch(() => '')).replace(/\s+/g, ' ');
    return /DAILY ORDERS/i.test(text) && (await dailyRows.count()) === 3;
  }, 10000);
  check('Signed-in account panel shows DAILY ORDERS with exactly 3 challenges', dailyShown.ok, dailyShown.ok ? '' : 'daily panel missing or row count not 3');

  // ---------- Account security section ----------
  const security = panel.locator('.account-security').first();
  const securityText = await waitFor(async () => {
    if ((await security.count()) === 0) return null;
    const text = (await security.innerText().catch(() => '')).replace(/\s+/g, ' ');
    return /CHANGE PASSPHRASE/i.test(text) && /RECOVERY CODES/i.test(text) ? text : null;
  }, 10000);
  check(
    'Account panel shows ACCOUNT SECURITY with CHANGE PASSPHRASE and RECOVERY CODES',
    Boolean(securityText.value),
  );

  // ---------- Generate one-time recovery codes ----------
  const remainingBefore = ((await panel.locator('.recovery-remaining').innerText().catch(() => '')) || '').trim();
  const generateBtn = panel.locator('.recovery-generate').first();
  const generateClicked = await waitFor(async () => (await generateBtn.count()) === 1 && (await generateBtn.isEnabled().catch(() => false)), 5000);
  if (generateClicked.ok) {
    const codesPassInput = panel.locator('.recovery-codes input[name="codes-current-passphrase"]').first();
    const codesPassReady = await waitFor(async () => (await codesPassInput.count()) === 1 && (await codesPassInput.isEnabled().catch(() => false)), 5000);
    if (codesPassReady.ok) {
      await codesPassInput.fill(firstPass, { timeout: 15000 });
    }
    await generateBtn.click({ timeout: 10000 });
  }
  const codesShown = await waitFor(async () => (await panel.locator('.recovery-code-list code').count()) === 8, 25000);
  const codeEls = panel.locator('.recovery-code-list code');
  const codeCount = codesShown.ok ? await codeEls.count() : 0;
  for (let i = 0; i < codeCount; i += 1) {
    const raw = ((await codeEls.nth(i).innerText().catch(() => '')) || '').trim();
    savedCodes.push(raw);
  }
  const codePattern = /^RC-[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/;
  const codesValid = savedCodes.length === 8 && savedCodes.every((code) => codePattern.test(code));
  const codesUnique = new Set(savedCodes).size === savedCodes.length;
  check(
    'GENERATE RECOVERY CODES shows 8 unique one-time codes in RC-XXXX-XXXX-XXXX form',
    codesShown.ok && codesValid && codesUnique,
    `before="${remainingBefore}" count=${savedCodes.length} valid=${codesValid} unique=${codesUnique}`,
  );

  const remainingAfterGenerate = await waitFor(async () => {
    const text = ((await panel.locator('.recovery-remaining').innerText().catch(() => '')) || '').trim();
    return /^8 of 8 codes remaining$/i.test(text) ? text : null;
  }, 8000);
  check('Recovery counter shows 8 of 8 codes remaining after generating', remainingAfterGenerate.ok, remainingAfterGenerate.value || '');

  const dismissCodes = panel.locator('.recovery-dismiss').first();
  if (await dismissCodes.count()) {
    await dismissCodes.click({ timeout: 5000 }).catch(() => {});
  }
  const codesHidden = await waitFor(async () => (await panel.locator('.recovery-code-list code').count()) === 0, 5000);
  check('I SAVED THESE CODES hides the one-time code list', codesHidden.ok);

  // ---------- Change passphrase (signs out other devices and keeps this one) ----------
  const passForm = panel.locator('.security-passphrase-form').first();
  await passForm.locator('input[name="current-passphrase"]').fill(firstPass, { timeout: 15000 });
  await passForm.locator('input[name="new-passphrase"]').fill(secondPass, { timeout: 15000 });
  await passForm.locator('input[name="confirm-passphrase"]').fill(secondPass, { timeout: 15000 });
  await panel.locator('.security-submit').click({ timeout: 10000 });
  const passChanged = await waitFor(async () => {
    const text = (await security.innerText().catch(() => '')).replace(/\s+/g, ' ');
    const state = await panel.getAttribute('data-account-state');
    return state === 'signed-in' && /Passphrase changed/i.test(text) ? text : null;
  }, 20000);
  const tokenAfterChange = await page.evaluate(() => (window.localStorage.getItem('black-umbra-account-token-v1') || '').length >= 16);
  check(
    'CHANGE PASSPHRASE succeeds, stays signed in and keeps a session token',
    passChanged.ok && tokenAfterChange,
    passChanged.ok ? '' : 'no success notice or signed out',
  );

  // ---------- Sign out, then recover with a saved one-time code ----------
  await panel.locator('button.account-signout').click({ timeout: 10000 });
  const signedOut = await waitFor(async () => (await panel.getAttribute('data-account-state')) === 'signed-out', 10000);
  check('SIGN OUT returns to the signed-out panel', signedOut.ok);

  const recoverTab = panel.locator('.account-tabs button').filter({ hasText: /RECOVER ACCOUNT/i }).first();
  const recoverTabShown = await waitFor(async () => (await recoverTab.count()) === 1 && (await recoverTab.isVisible().catch(() => false)), 5000);
  if (recoverTabShown.ok) {
    await recoverTab.click({ timeout: 10000 });
  }
  const recoverForm = panel.locator('.account-recover-form').first();
  const recoverFormShown = await waitFor(async () => (await recoverForm.count()) === 1 && (await recoverForm.isVisible().catch(() => false)), 8000);
  check('RECOVER ACCOUNT tab opens the recovery form', recoverTabShown.ok && recoverFormShown.ok);

  if (recoverFormShown.ok) {
    const firstCode = savedCodes[0] || '';
    await recoverForm.locator('input[name="recover-name"]').fill(accountName, { timeout: 15000 });
    await recoverForm.locator('input[name="recover-code"]').fill(firstCode, { timeout: 15000 });
    await recoverForm.locator('input[name="recover-new-passphrase"]').fill(thirdPass, { timeout: 15000 });
    await recoverForm.locator('input[name="recover-confirm-passphrase"]').fill(thirdPass, { timeout: 15000 });
    await panel.locator('.account-recover-submit').click({ timeout: 10000 });
    const recovered = await waitFor(async () => {
      const state = await panel.getAttribute('data-account-state');
      const noticeText = (await panel.locator('.account-notice').allInnerTexts().catch(() => [])).join(' ');
      return state === 'signed-in' && /Account recovered/i.test(noticeText) ? noticeText.replace(/\s+/g, ' ').trim() : null;
    }, 30000);
    check(
      'RECOVER ACCOUNT with a saved code and new passphrase signs in',
      recovered.ok,
      recovered.ok ? recovered.value.slice(0, 100) : 'no Account recovered notice',
    );
  } else {
    check('RECOVER ACCOUNT with a saved code and new passphrase signs in', false, 'recovery form not shown');
  }

  const remainingAfterRecover = await waitFor(async () => {
    const text = ((await panel.locator('.recovery-remaining').innerText().catch(() => '')) || '').trim();
    return /^7 of 8 codes remaining$/i.test(text) ? text : null;
  }, 10000);
  check('Used recovery code is consumed and 7 of 8 codes remain', remainingAfterRecover.ok, remainingAfterRecover.value || '');

  // ---------- Close the panel and check the Play tab daily card ----------
  const panelClosed = await closeAccountPanel(page, panel);
  const playDaily = page.locator('.play-tab .daily-challenges-panel.is-compact').first();
  const playDailyShown = await waitFor(async () => {
    if ((await playDaily.count()) === 0 || !(await playDaily.isVisible().catch(() => false))) return false;
    const rows = await page.locator('.play-tab .daily-challenge-row').count();
    const text = (await playDaily.innerText().catch(() => '')).replace(/\s+/g, ' ');
    return rows === 3 && /DAILY ORDERS/i.test(text);
  }, 10000);
  check(
    'Closing the panel shows the compact DAILY ORDERS card with 3 challenges on the Play tab',
    panelClosed && playDailyShown.ok,
    `closed=${panelClosed} shown=${playDailyShown.ok}`,
  );

  // ---------- Old passphrase fails, new one signs in ----------
  await page.getByRole('button', { name: /RANKINGS/i }).first().click({ timeout: 15000 });
  const reopened = await waitFor(async () => {
    if ((await panel.count()) === 0) return false;
    return (await panel.getAttribute('data-account-state')) === 'signed-in';
  }, 12000);
  if (!reopened.ok) {
    // A saved token should keep the account signed in; if it did not, sign in with the recovered passphrase first.
    info('Reopened panel was not signed in; signing in before sign-out checks.');
  } else {
    await panel.locator('button.account-signout').click({ timeout: 10000 });
    await waitFor(async () => (await panel.getAttribute('data-account-state')) === 'signed-out', 10000);
  }

  const signInTab = panel.locator('.account-tabs button').filter({ hasText: /SIGN IN/i }).first();
  if (await signInTab.count()) await signInTab.click({ timeout: 10000 });
  const signInForm = panel.locator('.account-auth form.account-form:not(.account-recover-form)').first();
  const signInName = signInForm.locator('input[autocomplete="username"]').first();
  const signInPass = signInForm.locator('input[type="password"]').first();

  await signInName.fill(accountName, { timeout: 15000 });
  await signInPass.fill(firstPass, { timeout: 15000 });
  await panel.locator('button.account-submit').click({ timeout: 10000 });
  const oldPassRejected = await waitFor(async () => {
    const state = await panel.getAttribute('data-account-state');
    const errorText = (await panel.locator('.account-error').allInnerTexts().catch(() => [])).join(' ');
    return state === 'signed-out' && /Wrong callsign or passphrase/i.test(errorText);
  }, 12000);
  check('Old passphrase no longer signs in after recovery', oldPassRejected.ok);

  await signInPass.fill(thirdPass, { timeout: 15000 });
  await panel.locator('button.account-submit').click({ timeout: 10000 });
  const newPassAccepted = await waitFor(async () => {
    const state = await panel.getAttribute('data-account-state');
    const text = await panel.innerText().catch(() => '');
    return state === 'signed-in' && new RegExp(accountName, 'i').test(text) ? true : false;
  }, 15000);
  check('Recovered passphrase signs in', newPassAccepted.ok);

  // ---------- Page and console errors ----------
  const relevantErrors = pageErrors.filter((line) => !BENIGN_ERROR_PATTERNS.some((re) => re.test(line)));
  check('No uncaught page or console errors', relevantErrors.length === 0, relevantErrors.slice(0, 4).join(' | '));
}

main()
  .catch((err) => {
    check('Account feature browser check completed without throwing', false, String(err?.message || err).slice(0, 400));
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
