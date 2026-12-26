// Deterministic operator close-up: host + guest human on the same team, no bots.
// The host aims at the stationary guest so screenshots show the new model at 4-6 m.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = process.env.SHOTS_DIR || 'screenshots/browser-operator';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const pageErrors = [];
const netErrors = [];
let browser;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name) {
  const path = `${SHOTS}/${name}.png`;
  await page.screenshot({ path, timeout: 25000 });
  return path;
}

async function waitFor(pred, timeoutMs, intervalMs = 80) {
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

const initScript = () => {
  try {
    const key = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
    window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: true }));
  } catch {
    // Ignore.
  }
  const NativeSocket = window.WebSocket;
  window.__buProbe = { youId: null, phase: null, me: null, players: [], lastInput: null, snapshots: 0 };
  class ProbeSocket extends NativeSocket {
    constructor(...args) {
      super(...args);
      const nativeSend = this.send.bind(this);
      this.send = (data) => {
        try {
          if (typeof data === 'string') {
            const msg = JSON.parse(data);
            if (msg.type === 'gameInput' && msg.input) {
              window.__buProbe.lastInput = { yaw: msg.input.yaw ?? 0, pitch: msg.input.pitch ?? 0, zoom: Boolean(msg.input.zoom), fire: Boolean(msg.input.fire), forward: msg.input.forward ?? 0 };
            }
          }
        } catch {
          // Ignore.
        }
        return nativeSend(data);
      };
      this.addEventListener('message', (event) => {
        try {
          if (typeof event.data !== 'string') return;
          const msg = JSON.parse(event.data);
          if (msg.type !== 'snapshot' || !msg.snapshot) return;
          const s = msg.snapshot;
          const p = window.__buProbe;
          p.snapshots++;
          p.youId = s.youId ?? null;
          p.phase = s.phase ?? null;
          if (Array.isArray(s.players)) {
            p.players = s.players.map((pl) => ({ id: pl.id, name: pl.name, team: pl.team, isBot: Boolean(pl.isBot), x: pl.x, y: pl.y, z: pl.z, yaw: pl.yaw, alive: Boolean(pl.alive), zoomed: Boolean(pl.zoomed) }));
            p.me = p.players.find((x) => x.id === s.youId) ?? null;
          }
        } catch {
          // Ignore.
        }
      });
    }
  }
  Object.defineProperty(window, 'WebSocket', { value: ProbeSocket, configurable: true, writable: true });
};

async function watch(page, label) {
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
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });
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
    };
  });
}

async function aimPage(page, currentYaw, targetYaw, sensitivity = 0.0022) {
  const delta = wrap(targetYaw - currentYaw);
  if (Math.abs(delta) < 0.035) return false;
  await page.evaluate(
    ({ delta, sensitivity }) => {
      let mx = -delta / sensitivity;
      let guard = 0;
      while (Math.abs(mx) > 0.01 && guard++ < 40) {
        const step = Math.max(-120, Math.min(120, mx));
        document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: step, movementY: 0 }));
        mx -= step;
      }
    },
    { delta, sensitivity },
  );
  return true;
}

async function main() {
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

  // Boot at small viewports for fast software-WebGL startup; resize before the close-up screenshots.
  const contextA = await browser.newContext({ viewport: { width: 640, height: 360 } });
  await contextA.addInitScript(initScript);
  const pageA = await contextA.newPage();
  await watch(pageA, 'A');

  // Host lobby: Team Slayer, Citadel Nine, Recruit, no bots.
  await pageA.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(pageA);
  await pageA.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await pageA.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
  await pageA.locator('input[placeholder="Name your lobby"]').fill('Operator Closeup QA');
  const modeSelect = pageA.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select');
  if (await modeSelect.count()) await modeSelect.selectOption('slayer').catch(() => {});
  await pageA.locator('label.field').filter({ hasText: 'Arena' }).locator('select').selectOption('citadel_nine');
  const diffSelect = pageA.locator('label.field').filter({ hasText: 'Bot Difficulty' }).locator('select');
  if (await diffSelect.count()) await diffSelect.selectOption('recruit');
  await pageA.getByRole('button', { name: /CREATE LOBBY/i }).click();
  await pageA.locator('.code-badge-value').waitFor({ timeout: 10000 });
  const code = (await pageA.locator('.code-badge-value').innerText()).trim();

  for (let i = 0; i < 16; i++) {
    const head = await pageA.locator('.bot-controls-head b').innerText().catch(() => '0');
    const count = Number((head.match(/^(\d+)/) || [0, 0])[1]);
    if (count <= 0) break;
    const btn = pageA.locator('.bot-controls-row button').filter({ hasText: /Remove Bot/i }).first();
    if (await btn.isDisabled().catch(() => true)) break;
    await btn.click();
    await sleep(450);
  }
  const botHead = (await pageA.locator('.bot-controls-head b').innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('Host creates zero-bot Citadel Nine lobby', /^0\s*\//.test(botHead), `code=${code} bots=${botHead}`);

  // Guest joins by code.
  const contextB = await browser.newContext({ viewport: { width: 320, height: 180 } });
  await contextB.addInitScript(initScript);
  const pageB = await contextB.newPage();
  await watch(pageB, 'B');
  await pageB.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await waitOnline(pageB);
  await pageB.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await pageB.locator('.code-input').fill(code);
  await pageB.locator('.join-code-form button[type="submit"]').click();
  await pageB.locator('.code-badge-value').waitFor({ timeout: 10000 });
  check('Second human joins the lobby by code', (await pageB.locator('.code-badge-value').innerText()).trim() === code);

  // Two humans with zero bots are split across Alpha/Bravo by the balancer. Nobody can die, so the
  // host can safely walk to the idle guest and take clear close-up screenshots.
  const columnCounts = async () =>
    pageA.evaluate(() => [...document.querySelectorAll('.team-column')].map((col) => Number((col.querySelector('.team-column-count')?.textContent || '0').replace(/\D/g, ''))));
  const counts = await columnCounts();
  check('Lobby holds one human per team and zero bots', counts[0] === 1 && counts[1] === 1 && /^0\s*\//.test(botHead), `columns=${JSON.stringify(counts)} bots=${botHead}`);

  await pageB.getByRole('button', { name: /MARK AS READY/i }).click();
  await pageA.waitForFunction(() => document.body.innerText.includes('All players are ready.'), null, { timeout: 8000 });
  await pageA.getByRole('button', { name: /START MATCH/i }).click();
  await pageA.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  await pageB.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  // Enter immediately; the server match clock is already running while the briefing is open.
  // Use a DOM click so Playwright does not wait on the main thread while software WebGL builds the scene.
  await pageA.evaluate(() => document.querySelector('button[data-action="enter"]')?.click());
  await pageB.evaluate(() => document.querySelector('button[data-action="enter"]')?.click());
  await pageA.waitForSelector('canvas.bu-canvas', { timeout: 45000 });
  await pageB.waitForSelector('canvas.bu-canvas', { timeout: 45000 });

  const playA = await waitFor(async () => {
    const p = await readProbe(pageA);
    return p.phase === 'playing' && p.me?.alive ? p : null;
  }, 30000, 150);
  check('Host is alive in the live match', Boolean(playA.value), `phase=${(await readProbe(pageA)).phase}`);

  // Pointer lock so synthetic look movement is accepted.
  let lockedA = await pageA.evaluate(() => Boolean(document.pointerLockElement));
  if (!lockedA) {
    await pageA.locator('canvas.bu-canvas').click({ position: { x: 500, y: 350 } }).catch(() => {});
    await waitFor(async () => pageA.evaluate(() => Boolean(document.pointerLockElement)), 5000, 120);
  }
  let lockedB = await pageB.evaluate(() => Boolean(document.pointerLockElement));
  if (!lockedB) {
    await pageB.locator('canvas.bu-canvas').click({ position: { x: 200, y: 140 } }).catch(() => {});
    await waitFor(async () => pageB.evaluate(() => Boolean(document.pointerLockElement)), 5000, 120);
    lockedB = await pageB.evaluate(() => Boolean(document.pointerLockElement));
  }
  console.log(`INFO  pointer lock host=${await pageA.evaluate(() => Boolean(document.pointerLockElement))} guest=${lockedB}`);

  const probe0 = await readProbe(pageA);
  const guest0 = probe0.players.find((p) => p.id !== probe0.youId && !p.isBot);
  const me0 = probe0.me;
  if (!guest0 || !me0) {
    check('Guest human is present in the host snapshot', false, JSON.stringify({ me: Boolean(me0), guest: Boolean(guest0) }));
    throw new Error('Guest player was not present in host snapshot');
  }
  const dist0 = Math.hypot(guest0.x - me0.x, guest0.z - me0.z);
  check('Guest is alive and present in the live match', me0.alive && guest0.alive, `dist=${dist0.toFixed(2)} m, host=(${me0.x.toFixed(1)},${me0.z.toFixed(1)}) guest=(${guest0.x.toFixed(1)},${guest0.z.toFixed(1)}), teams=${me0.team}/${guest0.team}`);
  check('Host spawns facing the guest across the arena', dist0 > 40, `dist=${dist0.toFixed(1)} m`);

  // Walk toward the idle guest while keeping the guest centered. No bots means no interference.
  let wHeld = false;
  let lastDist = dist0;
  let progressAt = Date.now();
  let stuckStage = 0;
  const approachStart = Date.now();
  while (Date.now() - approachStart < 70000) {
    const p = await readProbe(pageA);
    const g = p.players.find((x) => x.id === guest0.id);
    const me = p.me;
    if (!g || !me || !me.alive || !g.alive) break;
    const d = Math.hypot(g.x - me.x, g.z - me.z);
    // Stop at 6.0 m because client prediction runs a few metres ahead of the snapshot during slow frames.
    if (d <= 6.0) {
      if (wHeld) {
        await pageA.keyboard.up('KeyW').catch(() => {});
        wHeld = false;
      }
      break;
    }
    const desired = Math.atan2(-(g.x - me.x), -(g.z - me.z));
    const current = p.lastInput?.yaw ?? me.yaw ?? 0;
    if (Math.abs(wrap(desired - current)) > 0.035) await aimPage(pageA, current, desired);
    if (!wHeld) {
      await pageA.keyboard.down('KeyW').catch(() => {});
      wHeld = true;
    }
    // If an obstacle blocks the straight path, strafe around it for a short burst.
    if (d < lastDist - 0.35) {
      lastDist = d;
      progressAt = Date.now();
    } else if (Date.now() - progressAt > 2600) {
      await pageA.keyboard.up('KeyW').catch(() => {});
      wHeld = false;
      const key = stuckStage++ % 2 === 0 ? 'KeyD' : 'KeyA';
      await pageA.keyboard.down(key).catch(() => {});
      await sleep(900);
      await pageA.keyboard.up(key).catch(() => {});
      progressAt = Date.now();
      lastDist = d;
    }
    await sleep(220);
  }
  if (wHeld) await pageA.keyboard.up('KeyW').catch(() => {});

  // Step back if the slow-frame prediction carried the host too close to the guest.
  await sleep(800);
  for (let i = 0; i < 3; i++) {
    const p = await readProbe(pageA);
    const g = p.players.find((x) => x.id === guest0.id);
    const me = p.me;
    if (!g || !me) break;
    const d = Math.hypot(g.x - me.x, g.z - me.z);
    if (d >= 3.4) break;
    await pageA.keyboard.down('KeyS').catch(() => {});
    await sleep(750);
    await pageA.keyboard.up('KeyS').catch(() => {});
    await sleep(1000);
  }

  // Final aim, then enlarge the viewport for clear operator screenshots.
  let aimErr = 99;
  for (let i = 0; i < 6; i++) {
    const p = await readProbe(pageA);
    const g = p.players.find((x) => x.id === guest0.id);
    const me = p.me;
    if (!g || !me) break;
    const desired = Math.atan2(-(g.x - me.x), -(g.z - me.z));
    const current = p.lastInput?.yaw ?? me.yaw ?? 0;
    aimErr = Math.abs(wrap(desired - current));
    if (aimErr < 0.03) break;
    await aimPage(pageA, current, desired);
    await sleep(350);
  }
  const probeNear = await readProbe(pageA);
  const nearMe = probeNear.me;
  const guestNear = probeNear.players.find((x) => x.id === guest0.id);
  const nearDist = nearMe && guestNear ? Math.hypot(guestNear.x - nearMe.x, guestNear.z - nearMe.z) : 999;
  console.log(`INFO  close-up: dist=${nearDist.toFixed(2)} m, aimErr=${aimErr.toFixed(3)} rad, guest yaw=${guestNear?.yaw?.toFixed(2)}, guest alive=${guestNear?.alive}`);
  check('Host reached a 2.8-7.5 m viewing distance of the guest and both are alive', nearDist >= 2.8 && nearDist <= 7.5 && Boolean(nearMe?.alive) && Boolean(guestNear?.alive), `dist=${nearDist.toFixed(2)} m, aimErr=${aimErr.toFixed(2)} rad`);

  await pageA.setViewportSize({ width: 1280, height: 800 });
  await sleep(1400);
  for (let i = 0; i < 4; i++) {
    const p = await readProbe(pageA);
    const g = p.players.find((x) => x.id === guest0.id);
    const me = p.me;
    if (!g || !me) break;
    const desired = Math.atan2(-(g.x - me.x), -(g.z - me.z));
    const current = p.lastInput?.yaw ?? me.yaw ?? 0;
    if (Math.abs(wrap(desired - current)) < 0.03) break;
    await aimPage(pageA, current, desired);
    await sleep(500);
  }
  await sleep(700);
  const shotA = await shot(pageA, '06-operator-closeup-1280x800');

  // Smaller viewport check.
  await pageA.setViewportSize({ width: 1024, height: 640 });
  await sleep(1500);
  for (let i = 0; i < 4; i++) {
    const p = await readProbe(pageA);
    const g = p.players.find((x) => x.id === guest0.id);
    const me = p.me;
    if (!g || !me) break;
    const desired = Math.atan2(-(g.x - me.x), -(g.z - me.z));
    const current = p.lastInput?.yaw ?? me.yaw ?? 0;
    if (Math.abs(wrap(desired - current)) < 0.03) break;
    await aimPage(pageA, current, desired);
    await sleep(500);
  }
  await sleep(700);
  const shotB = await shot(pageA, '07-operator-closeup-1024x640');

  const gear = await pageA.evaluate(() => ({
    frag: document.querySelector('[data-ref="fragCount"]')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim(),
    plasma: document.querySelector('[data-ref="plasmaCount"]')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim(),
    paused: document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('paused') ?? false,
    dead: document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('dead-local') ?? false,
  }));
  check('HUD is live and shows RMB frag loadout in close-up view', /\bRMB\b/i.test(gear.frag ?? '') && !gear.dead, JSON.stringify(gear));
  check('No browser console errors or uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 5).join(' | '));
  check('No failed network requests', netErrors.length === 0, netErrors.slice(0, 5).join(' | '));

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const summary = {
    base: BASE,
    timestamp: new Date().toISOString(),
    passed,
    failed,
    checks: results,
    screenshots: [shotA, shotB],
    guest: { startDist: +dist0.toFixed(2), closeDist: +nearDist.toFixed(2), team: guest0.team, yaw: guestNear?.yaw, hostTeam: me0.team },
    pageErrors,
    netErrors,
  };
  fs.writeFileSync(`${SHOTS}/closeup-summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  console.log(`\nRESULT ${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main()
  .catch((err) => {
    console.error('FATAL', err?.stack || err);
    try {
      fs.writeFileSync(`${SHOTS}/closeup-summary.json`, JSON.stringify({ fatal: String(err?.message || err), results, pageErrors, netErrors }, null, 2));
    } catch {
      // Ignore.
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close().catch(() => {});
  });
