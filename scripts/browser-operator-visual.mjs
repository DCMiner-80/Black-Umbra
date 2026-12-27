// Visual + interaction browser playtest for the operator model, HUD controls and a live bot match.
// Run against a production build (default http://127.0.0.1:3010) or any BASE_URL.
// Headless software WebGL is slow; this script records screenshots and layout checks, and treats
// software-rendered timing as informational except for the app-level control logic.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3010';
const SHOTS = process.env.SHOTS_DIR || 'screenshots/browser-operator';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const pageErrors = [];
const netErrors = [];
let browser;

function check(name, ok, detail = '') {
  const pass = Boolean(ok);
  results.push({ name, ok: pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  return pass;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function shot(page, name) {
  const path = `${SHOTS}/${name}.png`;
  try {
    await page.screenshot({ path, timeout: 20000 });
    return path;
  } catch (err) {
    console.log(`WARN  screenshot ${name}: ${err.message.split('\n')[0]}`);
    return null;
  }
}

async function waitFor(predicate, timeoutMs, intervalMs = 60) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await predicate();
    if (value) return { ok: true, elapsed: Date.now() - start, value };
    await sleep(intervalMs);
  }
  return { ok: false, elapsed: Date.now() - start, value: null };
}

function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

async function readHud(page) {
  return page.evaluate(() => {
    const text = (sel) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const hud = document.querySelector('.bu-game-root > .bu-hud');
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) };
    };
    const overflow = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      return { scrollW: el.scrollWidth, clientW: el.clientWidth, scrollH: el.scrollHeight, clientH: el.clientHeight };
    };
    const gearItems = [...document.querySelectorAll('.bu-gear-row .bu-gear-item')].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent?.replace(/\s+/g, ' ').trim() ?? '', left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), opacity: Number(getComputedStyle(el).opacity) };
    });
    const ctlRows = [...document.querySelectorAll('.bu-brief-controls .bu-ctl')].map((el) => {
      const r = el.getBoundingClientRect();
      return { text: el.textContent?.replace(/\s+/g, ' ').trim() ?? '', left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
    });
    const hint = document.querySelector('[data-ref="controlsHint"]');
    const hintSpans = hint ? [...hint.querySelectorAll('span')].map((el) => el.textContent?.replace(/\s+/g, ' ').trim() ?? '') : [];
    const num = (el) => {
      const v = parseInt(el?.textContent ?? '', 10);
      return Number.isFinite(v) ? v : null;
    };
    return {
      viewport: { width: innerWidth, height: innerHeight },
      locked: Boolean(hud?.classList.contains('locked')),
      paused: Boolean(hud?.classList.contains('paused')),
      dead: Boolean(hud?.classList.contains('dead-local')),
      respawnShown: Boolean(document.querySelector('[data-ref="respawn"]')?.classList.contains('show')),
      ads: Boolean(hud?.classList.contains('ads')),
      scoped: Boolean(hud?.classList.contains('scoped')),
      hudClass: hud?.className ?? '',
      frag: num(document.querySelector('[data-ref="fragCount"]')),
      plasma: num(document.querySelector('[data-ref="plasmaCount"]')),
      fragLabel: document.querySelector('[data-ref="fragCount"]')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      plasmaLabel: document.querySelector('[data-ref="plasmaCount"]')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      gearItems,
      gearRowRect: rect('.bu-gear-row'),
      bottomLeftRect: rect('.bu-bottomleft'),
      bottomRightRect: rect('.bu-bottomright'),
      hintShown: Boolean(hint?.classList.contains('show')),
      hintLog: Array.isArray(window.__hintLog) ? window.__hintLog.map((e) => ({ ...e })) : [],
      hintText: hint?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      hintSpans,
      hintRect: rect('[data-ref="controlsHint"]'),
      hintOverflow: overflow('[data-ref="controlsHint"]'),
      briefingVisible: Boolean(hud?.classList.contains('briefing-open')),
      briefingControls: ctlRows,
      briefingControlsContainer: rect('.bu-brief-controls'),
      briefingCard: rect('.bu-brief-card'),
      briefingActions: rect('.bu-brief-actions'),
      pauseControlsText: document.querySelector('.bu-pause-controls')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      pauseControlsRect: rect('.bu-pause-controls'),
      pauseControlsOverflow: overflow('.bu-pause-controls'),
      pauseCardRect: rect('.bu-pause-card'),
      gearOverflow: document.querySelector('.bu-gear-row') ? { scrollW: document.querySelector('.bu-gear-row').scrollWidth, clientW: document.querySelector('.bu-gear-row').clientWidth } : null,
      pointerLocked: Boolean(document.pointerLockElement),
      weapon: text('[data-ref="weaponName"]'),
      timer: text('[data-ref="timer"]'),
      ammo: num(document.querySelector('[data-ref="ammoCur"]')),
    };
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
      zoomInputs: p.zoomInputs ?? 0,
      grenadeInputs: Array.isArray(p.grenadeInputs) ? [...p.grenadeInputs] : [],
      explosions: p.explosions ?? 0,
      snapshots: p.snapshots ?? 0,
    };
  });
}

async function aimAt(page, localPos, targetPos, currentYaw) {
  const dx = targetPos[0] - localPos[0];
  const dz = targetPos[2] - localPos[2];
  const desired = Math.atan2(-dx, -dz);
  const delta = wrap(desired - currentYaw);
  if (Math.abs(delta) < 0.035) return { moved: false, desired, delta };
  await page.evaluate((d) => {
    // Default look sensitivity is 0.0022 rad per pixel; engine clamps each event to +/-120 px.
    let mx = -d / 0.0022;
    let guard = 0;
    while (Math.abs(mx) > 0.01 && guard++ < 40) {
      const step = Math.max(-120, Math.min(120, mx));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: step, movementY: 0 }));
      mx -= step;
    }
  }, delta);
  return { moved: true, desired, delta };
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

  // Start at 1024x640 so interaction checks run faster on software WebGL; resize to 1280x800 for the final HUD layout check.
  const context = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await context.addInitScript(() => {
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
      zoomInputs: 0,
      grenadeInputs: [],
      explosions: 0,
      snapshots: 0,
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
                const p = window.__buProbe;
                const inp = msg.input;
                p.lastInput = {
                  forward: inp.forward ?? 0,
                  strafe: inp.strafe ?? 0,
                  yaw: inp.yaw ?? 0,
                  pitch: inp.pitch ?? 0,
                  zoom: Boolean(inp.zoom),
                  fire: Boolean(inp.fire),
                  grenade: inp.grenade ?? null,
                };
                if (inp.zoom) p.zoomInputs++;
                if (inp.grenade) p.grenadeInputs.push(inp.grenade);
              }
            }
          } catch {
            // Ignore non-JSON sends.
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
              p.players = s.players.map((pl) => ({
                id: pl.id,
                name: pl.name,
                team: pl.team,
                isBot: Boolean(pl.isBot),
                x: pl.x,
                y: pl.y,
                z: pl.z,
                yaw: pl.yaw,
                alive: Boolean(pl.alive),
                zoomed: Boolean(pl.zoomed),
              }));
              p.me = p.players.find((x) => x.id === s.youId) ?? null;
            }
            if (Array.isArray(s.events)) {
              for (const ev of s.events) {
                if (ev && ev.type === 'explosion') p.explosions++;
              }
            }
          } catch {
            // Ignore malformed frames.
          }
        });
      }
    }
    Object.defineProperty(window, 'WebSocket', { value: ProbeSocket, configurable: true, writable: true });
  });

  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.toLowerCase().includes('favicon')) return;
    pageErrors.push(`console: ${text}`);
  });
  page.on('requestfailed', (req) => {
    if (req.url().includes('favicon')) return;
    netErrors.push(`${req.method()} ${req.url()} — ${req.failure()?.errorText ?? 'failed'}`);
  });

  const center = { x: 640, y: 400 };

  // ---------- Open menu, create a small 1-human + 2-bot custom match ----------
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });

  // How to Play modal documents the new controls.
  await page.locator('.topnav button', { hasText: 'HOW TO PLAY' }).click();
  await page.locator('.modal-card[aria-label="How to Play"]').waitFor({ timeout: 6000 });
  const howToRows = await page.locator('.modal-card[aria-label="How to Play"] .control-row').evaluateAll((rows) =>
    rows.map((r) => `${r.querySelector('kbd')?.textContent?.trim() ?? ''} ${r.querySelector('span')?.textContent?.trim() ?? ''}`.replace(/\s+/g, ' ').trim()),
  );
  const howToText = howToRows.join(' | ');
  check(
    'How to Play modal lists RMB frag, Shift/Middle Click zoom and no old RMB zoom',
    howToRows.some((r) => /^RIGHT CLICK Throw frag grenade$/i.test(r)) &&
      howToRows.some((r) => /^SHIFT \/ MIDDLE CLICK Zoom \/ scope$/i.test(r)) &&
      !/RIGHT CLICK\s+Zoom/i.test(howToText),
    howToRows.filter((r) => /RIGHT CLICK|MIDDLE CLICK|granate|grenade|Zoom/i.test(r)).join(' | '),
  );
  await page.evaluate(() => document.querySelector('.modal-close')?.click());
  await page.waitForSelector('.modal-card[aria-label="How to Play"]', { state: 'detached', timeout: 4000 }).catch(() => {});

  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
  await page.locator('input[placeholder="Name your lobby"]').fill('Operator Visual QA');

  const modeSelect = page.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select');
  if (await modeSelect.count()) await modeSelect.selectOption('slayer').catch(() => {});
  const arenaSelect = page.locator('label.field').filter({ hasText: 'Arena' }).locator('select');
  await arenaSelect.selectOption('citadel_nine');
  const diffSelect = page.locator('label.field').filter({ hasText: 'Bot Difficulty' }).locator('select');
  if (await diffSelect.count()) await diffSelect.selectOption('recruit');
  await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
  await page.locator('.code-badge-value').waitFor({ timeout: 10000 });
  const code = (await page.locator('.code-badge-value').innerText()).trim();
  check('Creates custom lobby on Citadel Nine', Boolean(code), `code=${code}, arena=${await arenaSelect.inputValue().catch(() => '?')}`);

  await page.locator('.lobby-info-keys').waitFor({ timeout: 5000 });
  const fieldNotes = await page.locator('.lobby-info-keys').evaluate((el) =>
    [...el.querySelectorAll('span')].map((s) => (s.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | '),
  );
  check(
    'Lobby FIELD NOTES lists RMB Frag and Shift Zoom (not Q Frag)',
    /\bRMB\s+Frag\b/i.test(fieldNotes) && /\bShift\s+Zoom\b/i.test(fieldNotes) && !/\bQ\s+Frag\b/i.test(fieldNotes),
    fieldNotes,
  );
  await shot(page, '01b-lobby-field-notes-1024x640');

  for (let i = 0; i < 16; i++) {
    const head = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
    const count = Number((head.match(/^(\d+)/) || [0, 0])[1]);
    if (count === 2) break;
    if (count > 2) {
      const btn = page.locator('.bot-controls-row button').filter({ hasText: /Remove Bot/i }).first();
      if (await btn.isDisabled().catch(() => true)) break;
      await btn.click();
    } else {
      const btn = page.locator('.bot-controls-row button').filter({ hasText: /Add Bot/i }).first();
      if (await btn.isDisabled().catch(() => true)) break;
      await btn.click();
    }
    await sleep(450);
  }
  const botHead = (await page.locator('.bot-controls-head b').innerText().catch(() => '')).replace(/\s+/g, ' ');
  const botCount = Number((botHead.match(/^(\d+)/) || [0, 0])[1]);
  check('Lobby has 2 bots for model viewing', botCount === 2, botHead);

  await page.getByRole('button', { name: /START MATCH/i }).click();
  await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  // Read the briefing immediately; its screenshot from the first run is kept separately so the
  // live match is not left running unattended on this slow software renderer.
  const briefing = await readHud(page);

  const briefText = briefing.briefingControls.map((r) => r.text).join(' | ');
  const briefRow = (kbd, desc) => briefing.briefingControls.some((r) => r.text.toUpperCase().startsWith(kbd.toUpperCase()) && r.text.toLowerCase().includes(desc.toLowerCase()));
  check('Briefing shows RMB frag, Shift/MMB zoom and G plasma controls', briefRow('RMB', 'Throw frag grenade') && briefRow('SHIFT / MMB', 'Zoom / aim') && briefRow('SHIFT / MMB', 'Shift boosts Skybike only') && briefRow('G / Q', 'Plasma / frag grenade'), briefText);
  const briefCard = briefing.briefingCard;
  const briefControlsBox = briefing.briefingControlsContainer;
  const briefRowsInside = Boolean(
    briefCard && briefControlsBox &&
      briefing.briefingControls.length >= 14 &&
      briefing.briefingControls.every((r) => r.left >= briefControlsBox.left - 1 && r.right <= briefControlsBox.right + 1 && r.top >= briefCard.top - 1 && r.bottom <= briefCard.bottom + 1) &&
      (!briefing.briefingActions || briefControlsBox.bottom <= briefing.briefingActions.top + 2),
  );
  check('Briefing control list fits without clipping or overlapping actions', briefRowsInside, JSON.stringify({ rows: briefing.briefingControls.length, controls: briefControlsBox, card: briefCard, actions: briefing.briefingActions }));

  // Right click while the briefing is open must not queue a grenade.
  const briefProbe0 = await readProbe(page);
  await page.mouse.click(30, 30, { button: 'right' });
  await sleep(400);
  const briefProbe1 = await readProbe(page);
  const briefHud1 = await readHud(page);
  check('Right click on mission briefing does not throw a grenade', briefProbe1.grenadeInputs.length === briefProbe0.grenadeInputs.length && !briefHud1.locked && briefHud1.briefingVisible, `inputs ${briefProbe0.grenadeInputs.length} -> ${briefProbe1.grenadeInputs.length}, locked=${briefHud1.locked}, briefing=${briefHud1.briefingVisible}`);

  // Record controls-hint class changes so a slow software-WebGL frame cannot hide the 9 s window from polling.
  await page.evaluate(() => {
    const el = document.querySelector('[data-ref="controlsHint"]');
    window.__hintLog = [];
    if (!el) return;
    if (el.classList.contains('show')) window.__hintLog.push({ cls: el.className, t: Math.round(performance.now()) });
    new MutationObserver(() => {
      window.__hintLog.push({ cls: el.className, t: Math.round(performance.now()) });
    }).observe(el, { attributes: true, attributeFilter: ['class'] });
  });

  // ---------- Enter battle, pointer lock, countdown ----------
  // DOM click returns immediately; Playwright's click would block while software WebGL builds the scene,
  // letting the 9 s controls hint expire before it can be observed.
  await page.evaluate(() => document.querySelector('button[data-action="enter"]')?.click());
  await page.waitForSelector('canvas.bu-canvas', { timeout: 15000 });
  let lock = await waitFor(async () => (await readHud(page)).locked, 7000);
  if (!lock.ok) {
    await page.locator('canvas.bu-canvas').click({ position: { x: 500, y: 350 } }).catch(() => {});
    lock = await waitFor(async () => (await readHud(page)).locked, 7000);
  }
  const playWait = await waitFor(async () => {
    const p = await readProbe(page);
    return p.phase === 'playing' && p.me?.alive ? p : null;
  }, 15000, 120);
  check('Enters live match and reaches playing phase', lock.ok && playWait.ok, `locked=${lock.ok}, phase=${(await readProbe(page)).phase}`);

  // Controls hint is shown for the first 9 s after play starts. Wait for a live, locked player first.
  await waitFor(async () => {
    const h = await readHud(page);
    return h.locked && !h.dead && !h.paused;
  }, 8000, 150);
  await waitFor(async () => (await readHud(page)).hintShown, 3500, 80);
  const live = await readHud(page);
  const hintWasActivated = live.hintShown || live.hintLog.some((e) => /\bshow\b/.test(e.cls));
  check('Live HUD shows 5 frags, 1 plasma and RMB labels', live.frag === 5 && live.plasma === 1 && /\bRMB\b/i.test(live.fragLabel) && /\bG\b/i.test(live.plasmaLabel), `frag="${live.fragLabel}" plasma="${live.plasmaLabel}" dead=${live.dead}`);
  check('Controls hint is shown and lists RMB FRAG, SHIFT/MMB ZOOM and G PLASMA', hintWasActivated && /RMB\s*FRAG/i.test(live.hintText) && /SHIFT\s*\/\s*MMB\s*ZOOM/i.test(live.hintText) && /G\s*PLASMA/i.test(live.hintText), `shownNow=${live.hintShown} activated=${hintWasActivated} log=${JSON.stringify(live.hintLog)}; "${live.hintText}"`);
  const hintInView = Boolean(live.hintRect && live.hintRect.left >= -1 && live.hintRect.right <= live.viewport.width + 1 && live.hintRect.top >= -1 && live.hintRect.bottom <= live.viewport.height + 1 && live.hintOverflow && live.hintOverflow.scrollW <= live.hintOverflow.clientW + 2 && live.hintOverflow.scrollH <= live.hintOverflow.clientH + 2);
  check('Controls hint fits inside the 1024x640 viewport without clipping', hintInView, JSON.stringify({ rect: live.hintRect, overflow: live.hintOverflow }));
  const gearInView = live.gearItems.length >= 3 && live.gearItems.every((g) => g.left >= 0 && g.right <= live.viewport.width && g.top >= 0 && g.bottom <= live.viewport.height) && live.gearOverflow && live.gearOverflow.scrollW <= live.gearOverflow.clientW + 2;
  check('Gear row fits inside the HUD without clipping at 1024x640', gearInView, JSON.stringify({ gear: live.gearItems, row: live.gearRowRect, overflow: live.gearOverflow }));
  check('Bottom-left and bottom-right HUD panels do not overlap at 1024x640', Boolean(live.bottomLeftRect && live.bottomRightRect && live.bottomLeftRect.right <= live.bottomRightRect.left + 2), JSON.stringify({ left: live.bottomLeftRect, right: live.bottomRightRect }));

  // Movement sanity while spawn protection is fresh and no bot has reached the base yet.
  let moveStart = await readProbe(page);
  await waitFor(async () => {
    const p = await readProbe(page);
    return p.me?.alive ? p : null;
  }, 6000, 120);
  moveStart = await readProbe(page);
  await page.keyboard.down('KeyW');
  // Hold W until the engine has actually sent a forward input and the player has moved (slow frames can skip a short tap).
  await waitFor(async () => {
    const p = await readProbe(page);
    return p.lastInput?.forward > 0 ? p : null;
  }, 12000, 150);
  await sleep(700);
  await page.keyboard.up('KeyW');
  await sleep(900);
  const moveEnd = await readProbe(page);
  const moved = moveStart.me && moveEnd.me ? Math.hypot(moveEnd.me.x - moveStart.me.x, moveEnd.me.z - moveStart.me.z) : 0;
  check('Keyboard movement advances the local player', moved >= 0.25, `moved ${moved.toFixed(2)} m; aliveBefore=${Boolean(moveStart.me?.alive)} aliveAfter=${Boolean(moveEnd.me?.alive)}; lastInput.forward=${moveEnd.lastInput?.forward}`);
  await shot(page, '02-match-start-1024x640');

  // Context menu is suppressed in battle.
  const ctxPrevented = await page.evaluate(() => {
    const target = document.querySelector('canvas.bu-canvas') || document.body;
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    return target.dispatchEvent(ev) === false;
  });
  check('Right-click context menu is suppressed in battle', ctxPrevented);

  // ---------- Pause overlay + right click while paused ----------
  await page.keyboard.press('Escape');
  const pausedWait = await waitFor(async () => (await readHud(page)).paused, 6000, 100);
  const pauseHud = await readHud(page);
  await shot(page, '03-pause-controls-1024x640');
  const pauseText = pauseHud.pauseControlsText;
  check('Pause overlay lists RMB frag, Shift/MMB zoom and G plasma', pauseHud.paused && /RMB\s*FRAG/i.test(pauseText) && /SHIFT\s*\/\s*MMB\s*ZOOM/i.test(pauseText) && /G\s*PLASMA/i.test(pauseText), `paused=${pauseHud.paused}; "${pauseText}"`);
  const pauseFits = Boolean(pauseHud.pauseControlsOverflow && pauseHud.pauseControlsOverflow.scrollW <= pauseHud.pauseControlsOverflow.clientW + 2 && pauseHud.pauseCardRect && pauseHud.pauseControlsRect && pauseHud.pauseControlsRect.left >= pauseHud.pauseCardRect.left - 1 && pauseHud.pauseControlsRect.right <= pauseHud.pauseCardRect.right + 1);
  check('Pause control list fits inside its card', pauseFits, JSON.stringify({ rect: pauseHud.pauseControlsRect, card: pauseHud.pauseCardRect, overflow: pauseHud.pauseControlsOverflow }));

  const pauseProbe0 = await readProbe(page);
  await page.mouse.click(30, 30, { button: 'right' });
  await sleep(700);
  const pauseProbe1 = await readProbe(page);
  const pauseHudAfter = await readHud(page);
  check('Right click while paused does not throw a grenade', pauseHudAfter.frag === pauseHud.frag && pauseProbe1.grenadeInputs.length === pauseProbe0.grenadeInputs.length, `frag ${pauseHud.frag} -> ${pauseHudAfter.frag}, grenade inputs ${pauseProbe0.grenadeInputs.length} -> ${pauseProbe1.grenadeInputs.length}`);

  // DOM click avoids Playwright blocking on a slow WebGL frame when the pointer is re-requested.
  await page.evaluate(() => document.querySelector('button[data-action="resume"]')?.click());
  await waitFor(async () => !(await readHud(page)).paused, 6000, 120);
  let resumeHud = await readHud(page);
  if (!resumeHud.locked) {
    await page.evaluate(() => document.querySelector('canvas.bu-canvas')?.click());
    await waitFor(async () => (await readHud(page)).locked, 5000, 120);
  }
  await waitFor(async () => {
    const h = await readHud(page);
    return h.locked && !h.dead && !h.paused && !h.respawnShown;
  }, 12000, 180);
  resumeHud = await readHud(page);
  check('Resume returns to a locked, live battle', resumeHud.locked && !resumeHud.paused && !resumeHud.dead, `locked=${resumeHud.locked} paused=${resumeHud.paused} dead=${resumeHud.dead}`);

  // ---------- ShiftLeft sends zoom input and must toggle the local HUD .ads class ----------
  const zoomProbe0 = await readProbe(page);
  await page.keyboard.down('ShiftLeft');
  const zoomSent = await waitFor(async () => {
    const p = await readProbe(page);
    return p.lastInput?.zoom ? p : null;
  }, 4000, 100);
  const zoomHudOn = zoomSent.ok
    ? await waitFor(async () => {
        const h = await readHud(page);
        return h.ads || h.scoped ? h : null;
      }, 4500, 100)
    : { ok: false, value: null };
  const zoomHudSeen = zoomHudOn.ok;
  await page.keyboard.up('ShiftLeft');
  const zoomReleased = await waitFor(async () => {
    const p = await readProbe(page);
    return p.lastInput && !p.lastInput.zoom ? p : null;
  }, 4000, 100);
  const zoomHudOff = await waitFor(async () => {
    const h = await readHud(page);
    return !h.ads && !h.scoped ? h : null;
  }, 4500, 100);
  const zoomProbe1 = await readProbe(page);
  check('Holding ShiftLeft sends zoom input and releasing stops it', zoomSent.ok && zoomReleased.ok && zoomProbe1.zoomInputs > zoomProbe0.zoomInputs, `zoomInputs ${zoomProbe0.zoomInputs} -> ${zoomProbe1.zoomInputs}; sent=${zoomSent.ok} released=${zoomReleased.ok}`);
  check('ShiftLeft adds the HUD .ads class while held and clears it on release', zoomHudSeen && zoomHudOff.ok, `hudAdsSeen=${zoomHudSeen}; hudAdsCleared=${zoomHudOff.ok}; onClass=${zoomHudOn.value?.hudClass ?? 'n/a'}; afterClass=${zoomHudOff.value?.hudClass ?? 'n/a'}`);

  // Ensure the player is alive after the pause/zoom checks before viewing bots.
  await waitFor(async () => {
    const h = await readHud(page);
    return h.locked && !h.dead && !h.respawnShown && !h.paused;
  }, 10000, 150);

  // ---------- Watch for bots, prefer the same-team teammate and capture operator screenshots ----------
  const viewShots = [];
  let wHeld = false;
  let lastShotAt = 0;
  let nearestSeen = 99;
  const watchStart = Date.now();
  while (Date.now() - watchStart < 42000 && viewShots.length < 2) {
    const probe = await readProbe(page);
    const me = probe.me;
    if (!me) {
      await sleep(400);
      continue;
    }
    const allBots = probe.players.filter((p) => p.isBot && p.alive && p.id !== me.id);
    // Prefer a living teammate for a safe close-up; fall back to an enemy if no teammate is alive.
    const mates = allBots.filter((b) => b.team === me.team);
    const bots = mates.length ? mates : allBots;
    let nearest = null;
    let nearestDist = 999;
    for (const b of bots) {
      const d = Math.hypot(b.x - me.x, b.z - me.z);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = b;
      }
    }
    if (nearest && nearest.team === me.team) nearestSeen = Math.min(nearestSeen, nearestDist);

    if (nearest && me.alive && !(await readHud(page)).paused) {
      const currentYaw = probe.lastInput?.yaw ?? me.yaw ?? 0;
      const aimRes = await aimAt(page, [me.x, me.y, me.z], [nearest.x, nearest.y, nearest.z], currentYaw);

      const isMate = nearest.team === me.team;
      const shouldApproach = nearestDist > (isMate ? 4.5 : 13) && nearestDist < 34;
      if (shouldApproach && !wHeld) {
        await page.keyboard.down('KeyW').catch(() => {});
        wHeld = true;
      } else if (!shouldApproach && wHeld) {
        await page.keyboard.up('KeyW').catch(() => {});
        wHeld = false;
      }

      // aimAt applies look movement immediately, so the yaw error is zero after an aim event even before the next snapshot/input frame.
      const angleErr = aimRes.moved ? 0 : Math.abs(aimRes.delta);
      const due = lastShotAt === 0 || Date.now() - lastShotAt > 2600;
      // Only capture once a bot is close enough to show the operator gear.
      const closeEnough = nearestDist <= 13;
      if (due && closeEnough && angleErr < 0.55) {
        const name = `04-operator-bot-1024x640-${viewShots.length + 1}`;
        await sleep(700);
        const path = await shot(page, name);
        viewShots.push({ name, path, dist: +nearestDist.toFixed(2), target: `${nearest.team}${nearest.isBot ? '-bot' : ''}`, targetName: nearest.name });
        lastShotAt = Date.now();
      }
    } else {
      if (wHeld) {
        await page.keyboard.up('KeyW').catch(() => {});
        wHeld = false;
      }
      // Cycle view while waiting for bots to come into view.
      if (nearest && nearestDist > 19) {
        const currentYaw = probe.lastInput?.yaw ?? me.yaw ?? 0;
        await aimAt(page, [me.x, me.y, me.z], [nearest.x, nearest.y, nearest.z], currentYaw);
      }
    }
    await sleep(380);
  }
  if (wHeld) await page.keyboard.up('KeyW').catch(() => {});
  check('Observed live bots in the arena and captured operator screenshots', viewShots.length > 0, `shots=${JSON.stringify(viewShots)}, nearestTeammate=${nearestSeen === 99 ? 'none' : nearestSeen.toFixed(1) + ' m'}`);
  check('Captured at least one bot within 15 m', viewShots.some((s) => s.dist <= 15), JSON.stringify(viewShots.map((s) => ({ dist: s.dist, target: s.target, name: s.targetName }))));

  // ---------- 1280x800 layout + screenshot ----------
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(1600);
  const wide = await readHud(page);
  await shot(page, '05-hud-1280x800');
  const wideGearOk = wide.gearItems.length >= 3 && wide.gearItems.every((g) => g.left >= 0 && g.right <= wide.viewport.width && g.top >= 0 && g.bottom <= wide.viewport.height && g.opacity > 0.3) && wide.gearOverflow && wide.gearOverflow.scrollW <= wide.gearOverflow.clientW + 2;
  const widePanelsSeparated = Boolean(wide.bottomLeftRect && wide.bottomRightRect && wide.bottomLeftRect.right <= wide.bottomRightRect.left + 2);
  check('HUD gear row fits at 1280x800', wideGearOk, JSON.stringify({ gear: wide.gearItems, row: wide.gearRowRect, overflow: wide.gearOverflow }));
  check('Bottom-left and bottom-right HUD panels do not overlap at 1280x800', widePanelsSeparated, JSON.stringify({ left: wide.bottomLeftRect, right: wide.bottomRightRect }));

  // ---------- Browser health ----------
  await sleep(250);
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
    viewShots,
    pageErrors,
    netErrors,
  };
  fs.writeFileSync(`${SHOTS}/summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  console.log(`\nRESULT ${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 || viewShots.length === 0 ? 1 : 0;
}

main()
  .catch((err) => {
    console.error('FATAL', err?.stack || err);
    try {
      fs.writeFileSync(`${SHOTS}/summary.json`, JSON.stringify({ fatal: String(err?.message || err), results, pageErrors, netErrors }, null, 2));
    } catch {
      // Ignore.
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close().catch(() => {});
  });
