// Focused headless browser playtest for the right-mouse grenade update.
// Run against a production build (default http://127.0.0.1:3000) or any BASE_URL.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
const SHOTS = process.env.SHOTS_DIR || 'screenshots/browser-grenades';
const MIN_AVG_FPS = Number(process.env.MIN_AVG_FPS || 18);
const MAX_INPUT_LATENCY_MS = Number(process.env.MAX_INPUT_LATENCY_MS || 1600);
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
  try {
    await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 15000 });
  } catch (err) {
    console.log(`WARN  screenshot ${name}: ${err.message.split('\n')[0]}`);
  }
}

async function readHud(page) {
  return page.evaluate(() => {
    const text = (sel) => document.querySelector(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    const hud = document.querySelector('.bu-game-root > .bu-hud');
    const fragEl = document.querySelector('[data-ref="fragCount"]');
    const ammoEl = document.querySelector('[data-ref="ammoCur"]');
    const num = (el) => {
      const v = parseInt(el?.textContent ?? '', 10);
      return Number.isFinite(v) ? v : null;
    };
    return {
      locked: Boolean(hud?.classList.contains('locked')),
      paused: Boolean(hud?.classList.contains('paused')),
      dead: Boolean(hud?.classList.contains('dead-local')),
      respawnShown: Boolean(document.querySelector('[data-ref="respawn"]')?.classList.contains('show')),
      ads: Boolean(hud?.classList.contains('ads')),
      scoped: Boolean(hud?.classList.contains('scoped')),
      frag: num(fragEl),
      plasma: num(document.querySelector('[data-ref="plasmaCount"]')),
      fragLabel: fragEl?.parentElement?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      plasmaLabel: document.querySelector('[data-ref="plasmaCount"]')?.parentElement?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      ammo: num(ammoEl),
      timer: text('[data-ref="timer"]'),
      weapon: text('[data-ref="weaponName"]'),
      fpsText: text('[data-ref="fps"]'),
      canvas: Boolean(document.querySelector('canvas.bu-canvas')),
      fatal: Boolean(document.querySelector('.bu-fatal') && getComputedStyle(document.querySelector('.bu-fatal')).display !== 'none'),
      pointerLocked: Boolean(document.pointerLockElement),
      hudClass: hud?.className ?? '',
    };
  });
}

async function readProbe(page) {
  return page.evaluate(() => {
    const p = window.__buProbe || {};
    return {
      youId: p.youId ?? null,
      phase: p.phase ?? null,
      localPos: Array.isArray(p.localPos) ? [...p.localPos] : null,
      frags: p.frags ?? null,
      alive: p.alive ?? null,
      sawOwnFragProjectile: Boolean(p.sawOwnFragProjectile),
      sawOwnFragExplosion: Boolean(p.sawOwnFragExplosion),
      snapshots: p.snapshots ?? 0,
      sawZoomInput: Boolean(p.sawZoomInput),
      grenadeInputs: Array.isArray(p.grenadeInputs) ? [...p.grenadeInputs] : [],
      lastInput: p.lastInput ?? null,
    };
  });
}

async function waitFor(page, predicate, timeoutMs, intervalMs = 45) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await predicate();
    if (value) return { ok: true, elapsed: Date.now() - start, value };
    await sleep(intervalMs);
  }
  return { ok: false, elapsed: Date.now() - start, value: null };
}

function frameStats(deltas) {
  const d = deltas.filter((v) => Number.isFinite(v) && v > 0);
  if (d.length === 0) {
    return { frames: 0, avgFps: 0, medianMs: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, longFramesOver50ms: 0, stallsOver250ms: 0 };
  }
  const sorted = [...d].sort((a, b) => a - b);
  const sum = d.reduce((a, b) => a + b, 0);
  const avg = sum / d.length;
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
  return {
    frames: d.length,
    durationMs: Math.round(sum),
    avgFps: Number((1000 / avg).toFixed(1)),
    medianMs: Number(pick(0.5).toFixed(1)),
    p95Ms: Number(pick(0.95).toFixed(1)),
    p99Ms: Number(pick(0.99).toFixed(1)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(1)),
    longFramesOver50ms: d.filter((v) => v > 50).length,
    stallsOver250ms: d.filter((v) => v > 250).length,
  };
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

  // Small viewport keeps software WebGL responsive on the 2-core test VM.
  const viewport = {
    width: Number(process.env.VIEWPORT_WIDTH || 640),
    height: Number(process.env.VIEWPORT_HEIGHT || 360),
  };
  const context = await browser.newContext({ viewport });
  // start viewport at 640x360 unless overridden. Software rendering on the test VM is slow;
  // hardware GPU runs use the stricter absolute frame-pacing budget.
  await context.addInitScript(() => {
    try {
      const key = 'black-umbra-settings-v1';
      const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
      window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: true }));
    } catch {
      // Ignore storage errors.
    }

    // Record authoritative snapshots so the test can observe movement, projectiles and explosions.
    const NativeSocket = window.WebSocket;
    window.__buProbe = {
      youId: null,
      phase: null,
      localPos: null,
      frags: null,
      alive: null,
      sawOwnFragProjectile: false,
      sawOwnFragExplosion: false,
      snapshots: 0,
      sawZoomInput: false,
      grenadeInputs: [],
      grenadeSends: [],
      lastInput: null,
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
                p.lastInput = { zoom: Boolean(inp.zoom), fire: Boolean(inp.fire), grenade: inp.grenade ?? null, forward: inp.forward ?? 0, zoomHeld: inp.zoom };
                if (inp.zoom) p.sawZoomInput = true;
                if (inp.grenade) {
                  p.grenadeInputs.push(inp.grenade);
                  p.grenadeSends.push({ type: inp.grenade, t: performance.now() });
                }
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
            const me = Array.isArray(s.players) ? s.players.find((x) => x.id === s.youId) : null;
            if (me) {
              p.localPos = [me.x, me.y, me.z];
              p.frags = me.frags;
              p.alive = me.alive;
            }
            if (Array.isArray(s.projectiles) && s.projectiles.some((pr) => pr.ownerId === s.youId && pr.kind === 'frag')) {
              p.sawOwnFragProjectile = true;
            }
            if (Array.isArray(s.events)) {
              for (const ev of s.events) {
                if (ev && ev.type === 'explosion' && ev.ownerId === s.youId && ev.kind === 'frag') {
                  p.sawOwnFragExplosion = true;
                }
              }
            }
          } catch {
            // Ignore non-JSON or malformed frames.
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
    const url = req.url();
    if (url.includes('favicon')) return;
    netErrors.push(`${req.method()} ${url} — ${req.failure()?.errorText ?? 'failed'}`);
  });

  const latency = { grenadeMs: null, grenadeSecondMs: null, fireMs: null, zoomOnMs: null, zoomOffMs: null };
  let frame = frameStats([]);

  // ---------- Open menu and enter a deterministic zero-bot match ----------
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });
  await page.locator('.hero-title').waitFor({ timeout: 10000 });
  const heroText = (await page.locator('.hero-title').innerText()).replace(/\s+/g, ' ').trim();
  check('Main menu loads and connects to the live server', /BLACK/.test(heroText) && /UMBRA/.test(heroText), heroText);
  await shot(page, '01-menu');

  // How to Play modal must document the new bindings.
  await page.locator('.topnav button', { hasText: 'HOW TO PLAY' }).click();
  await page.locator('.modal-card[aria-label="How to Play"]').waitFor({ timeout: 6000 });
  const howToRows = await page.locator('.modal-card[aria-label="How to Play"] .control-row').evaluateAll((rows) =>
    rows.map((r) => `${r.querySelector('kbd')?.textContent?.trim() ?? ''} ${r.querySelector('span')?.textContent?.trim() ?? ''}`.replace(/\s+/g, ' ').trim()),
  );
  const howToJoin = howToRows.join(' | ');
  check(
    'How to Play modal lists RIGHT CLICK Throw frag grenade and SHIFT / MIDDLE CLICK Zoom',
    howToRows.some((r) => /^RIGHT CLICK Throw frag grenade$/i.test(r) && /^SHIFT \/ MIDDLE CLICK Zoom \/ scope$/i.test(howToRows[howToRows.indexOf(r) + 1] ?? '')),
    howToRows.filter((r) => /RIGHT CLICK|MIDDLE CLICK|granate|grenade|Zoom/i.test(r)).join(' | '),
  );
  check('How to Play modal has no old RIGHT CLICK Zoom / scope binding', !/RIGHT CLICK\s+Zoom/i.test(howToJoin), howToJoin.slice(0, 240));
  await shot(page, '01b-how-to-play');
  await page.evaluate(() => document.querySelector('.modal-close')?.click());
  await page.waitForSelector('.modal-card[aria-label="How to Play"]', { state: 'detached', timeout: 4000 }).catch(() => {});

  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 6000 });
  await page.locator('input[placeholder="Name your lobby"]').fill('Browser Grenade Test');
  await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
  await page.locator('.code-badge-value').waitFor({ timeout: 10000 });
  check('Host creates a custom lobby', true, (await page.locator('.code-badge-value').innerText()).trim());

  await page.locator('.lobby-info-keys').waitFor({ timeout: 5000 });
  const fieldNotes = await page.locator('.lobby-info-keys').evaluate((el) =>
    [...el.querySelectorAll('span')].map((s) => (s.textContent ?? '').replace(/\s+/g, ' ').trim()).join(' | '),
  );
  check(
    'Lobby FIELD NOTES lists RMB Frag and Shift Zoom (not Q Frag)',
    /\bRMB\s+Frag\b/i.test(fieldNotes) && /\bShift\s+Zoom\b/i.test(fieldNotes) && !/\bQ\s+Frag\b/i.test(fieldNotes),
    fieldNotes,
  );

  let botsOwned = 0;
  for (let i = 0; i < 12; i++) {
    const headNow = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
    const botCount = Number((headNow.match(/^(\d+)/) || [0, 0])[1]);
    if (botCount <= 0) break;
    const removeBtn = page.locator('.bot-controls-row button').filter({ hasText: 'Remove Bot' }).first();
    if ((await removeBtn.count()) === 0 || (await removeBtn.isDisabled())) break;
    botsOwned = botCount;
    await removeBtn.click();
    await page
      .waitForFunction(
        (prev) => {
          const head = document.querySelector('.bot-controls-head b')?.textContent || '0';
          return Number((head.match(/^(\d+)/) || [0, 0])[1]) < prev;
        },
        botsOwned,
        { timeout: 3000 },
      )
      .catch(() => {});
    await sleep(80);
  }
  const botHead = (await page.locator('.bot-controls-head b').innerText().catch(() => '')).replace(/\s+/g, ' ');
  const botsLeft = Number((botHead.match(/^(\d+)/) || [0, 0])[1]);
  check('Custom lobby has no bots (deterministic live match)', botsLeft === 0, botHead || 'no bot counter');

  await page.getByRole('button', { name: /START MATCH/i }).click();
  await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 30000 });
  await page.click('button[data-action="enter"]');
  await page.waitForSelector('canvas.bu-canvas', { timeout: 15000 });
  const lockWait = await waitFor(page, async () => (await readHud(page)).locked, 6000);
  if (!lockWait.ok) {
    // In free-cursor mode or if the pointer request was rejected, a canvas click retries lock.
    await page.locator('canvas.bu-canvas').click({ position: { x: 500, y: 350 } }).catch(() => {});
    await waitFor(page, async () => (await readHud(page)).locked, 7000);
  }

  const hudStart = await waitFor(page, async () => (await readHud(page)).locked, 1000);
  check('Game view shows live HUD and WebGL canvas', hudStart.ok && (await readHud(page)).canvas && !(await readHud(page)).fatal, JSON.stringify({ canvas: (await readHud(page)).canvas, fatal: (await readHud(page)).fatal, hud: (await readHud(page)).hudClass }));

  // Wait for the 4-second countdown and the "FIGHT" banner to clear.
  await page
    .waitForFunction(() => document.querySelector('[data-ref="countdown"]')?.classList.contains('show'), null, { timeout: 1800 })
    .catch(() => {});
  await page.waitForFunction(() => !document.querySelector('[data-ref="countdown"]')?.classList.contains('show'), null, { timeout: 8000 }).catch(() => {});
  await sleep(300);

  const startHud = await readHud(page);
  check('Live match is running and local player is alive', startHud.locked && !startHud.dead && !startHud.respawnShown && Boolean(startHud.weapon), JSON.stringify({ weapon: startHud.weapon, timer: startHud.timer, dead: startHud.dead }));
  await shot(page, '02-match-start');

  const gpu = await page.evaluate(() => {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return { renderer: 'none', vendor: 'none', software: true };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      const vendor = String(ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
      return { renderer, vendor, software: /swiftshader|llvmpipe|software/i.test(`${renderer} ${vendor}`) };
    } catch {
      return { renderer: 'unavailable', vendor: 'unavailable', software: true };
    }
  });
  console.log(`INFO  WebGL renderer: ${gpu.renderer} (${gpu.software ? 'software' : 'hardware'} path)`);
  // Software WebGL on this 2-core VM can take 2-4 frames (plus network) to reflect an input in the DOM.
  // Keep the strict hardware budget; allow a documented software-path budget instead of failing on VM speed.
  const latencyLimitMs = gpu.software ? Math.max(MAX_INPUT_LATENCY_MS, 4500) : MAX_INPUT_LATENCY_MS;

  // ---------- Starting grenade loadout ----------
  check('Player starts with 5 frag grenades on the HUD', startHud.frag === 5, `fragCount=${startHud.frag}, plasmaCount=${startHud.plasma}`);
  check('HUD labels the right mouse button for frag grenades', /\bRMB\b/i.test(startHud.fragLabel), `gear="${startHud.fragLabel}" | "${startHud.plasmaLabel}"`);

  const center = { x: Math.round(viewport.width / 2), y: Math.round(viewport.height / 2) };
  let p0 = await readProbe(page);
  check('WebSocket snapshot probe is receiving live snapshots', p0.snapshots > 0 && Boolean(p0.youId) && Array.isArray(p0.localPos), JSON.stringify({ snapshots: p0.snapshots, phase: p0.phase, frags: p0.frags }));

  // ---------- Right mouse button throws a frag grenade (edge-triggered) ----------
  const beforeThrow = (await readHud(page)).frag;
  const throw0 = Date.now();
  await page.mouse.move(center.x, center.y);
  await page.mouse.down({ button: 'right' });
  // Hold long enough for at least a couple of software-rendered frames, or until the drop is seen.
  const firstDrop = await waitFor(page, async () => (await readHud(page)).frag === beforeThrow - 1, 2400, 40);
  if (firstDrop.ok) latency.grenadeMs = Date.now() - throw0;
  await sleep(Math.max(0, 1100 - (Date.now() - throw0)));
  const heldHud = await readHud(page);
  const heldProbe = await readProbe(page);
  await page.mouse.up({ button: 'right' });
  await sleep(350);
  const releaseHud = await readHud(page);

  check('Right mouse button throws one frag grenade', firstDrop.ok, `frag ${beforeThrow} -> ${heldHud.frag}, HUD latency=${latency.grenadeMs === null ? 'timeout' : `${latency.grenadeMs}ms`}`);
  check('Holding right mouse does not throw extra grenades', firstDrop.ok && heldHud.frag === beforeThrow - 1 && releaseHud.frag === beforeThrow - 1, `held=${heldHud.frag}, released=${releaseHud.frag}`);
  check('Right mouse button does not engage zoom', !heldHud.ads && !heldHud.scoped && !releaseHud.ads && !releaseHud.scoped && !heldProbe.lastInput?.zoom, `held ads=${heldHud.ads} scoped=${heldHud.scoped}; released ads=${releaseHud.ads} scoped=${releaseHud.scoped}; sentZoom=${heldProbe.sawZoomInput} pointerLocked=${heldHud.pointerLocked}`);
  check('Grenade throw appears in server snapshots', heldProbe.sawOwnFragProjectile || heldProbe.sawOwnFragExplosion, `projectile=${heldProbe.sawOwnFragProjectile} explosion=${heldProbe.sawOwnFragExplosion}; grenadeInputs=${JSON.stringify(heldProbe.grenadeInputs)}`);
  await shot(page, '03-after-grenade-throw');

  // ---------- Throw cooldown: a quick follow-up right click must not consume a frag ----------
  await sleep(500);
  const beforeCooldown = (await readHud(page)).frag;
  // Dispatch both right clicks inside the page: the second fires as soon as the first grenade input is
  // observed on the WebSocket, so even ~450 ms software frames keep the two sends inside the 650 ms cooldown.
  const cooldownProbe = await page.evaluate(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const probe = () => window.__buProbe;
    const base = probe().grenadeSends.length;
    const rmb = () => {
      document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2 }));
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 2 }));
    };
    const waitSends = async (count, timeoutMs) => {
      const start = performance.now();
      while (performance.now() - start < timeoutMs && probe().grenadeSends.length < count) await wait(8);
      return probe().grenadeSends.length >= count;
    };
    rmb();
    const firstSent = await waitSends(base + 1, 5000);
    const t1 = firstSent ? probe().grenadeSends[base].t : null;
    rmb();
    const secondSent = await waitSends(base + 2, 5000);
    const t2 = secondSent ? probe().grenadeSends[base + 1].t : null;
    return { base, firstSent, secondSent, gap: firstSent && secondSent ? Math.round(t2 - t1) : null, sendsAfter: probe().grenadeSends.length };
  });
  // Slow software frames can skip the intermediate HUD value (e.g. 4 -> 2 in one snapshot), so accept
  // any authoritative drop for the first accepted throw; the branch below checks the final count.
  const cooldownFirst = await waitFor(page, async () => {
    const f = (await readHud(page)).frag;
    return f !== null && f < beforeCooldown ? f : null;
  }, 4000, 40);
  await sleep(gpu.software ? 1100 : 450);
  const afterCooldown = await readHud(page);
  // The server cooldown starts when each input reaches the 30 Hz match tick, so the client send
  // gap alone is not exact on ~400 ms software frames. A gap well below 650 ms must be rejected; a
  // gap well above it must accept both; the narrow jitter band records a consistent INFO result.
  const cooldownGap = cooldownProbe.secondSent ? cooldownProbe.gap : null;
  const sentInsideCooldown = cooldownGap !== null && cooldownGap <= 560;
  if (cooldownFirst.ok && cooldownGap !== null && cooldownGap <= 560) {
    check(
      'Second right click inside the 650 ms cooldown is sent but rejected',
      afterCooldown.frag === beforeCooldown - 1,
      `send gap=${cooldownGap} ms, frag ${beforeCooldown} -> ${afterCooldown.frag}, sends=${JSON.stringify(cooldownProbe)}`,
    );
  } else if (cooldownFirst.ok && cooldownGap !== null && cooldownGap < 740) {
    // Software WebGL runs at ~2 FPS, so input frames can leave a 560-740 ms jitter band around the
    // 650 ms cooldown. Either one (rejected) or two (accepted) frags spent is consistent here; the
    // exact boundary is unit-tested in tests/grenade-rmb-swarm.test.ts.
    const consistent = afterCooldown.frag === beforeCooldown - 1 || afterCooldown.frag === beforeCooldown - 2;
    check('Cooldown probe stays consistent in software-frame jitter band', consistent, `send gap=${cooldownGap} ms (560-740 ms jitter band); frag ${beforeCooldown} -> ${afterCooldown.frag}; exact 650 ms boundary unit-tested`);
  } else if (cooldownFirst.ok && cooldownGap !== null) {
    check(
      'Two right clicks spaced past the cooldown both spend a frag',
      afterCooldown.frag === beforeCooldown - 2,
      `send gap=${cooldownGap} ms, frag ${beforeCooldown} -> ${afterCooldown.frag}`,
    );
  } else {
    check('Second right click cooldown probe dispatched both clicks', false, `probe=${JSON.stringify(cooldownProbe)}, frag ${beforeCooldown} -> ${afterCooldown.frag}`);
  }
  // A third click after the cooldown expires must consume a frag. Wait out the full cooldown from
  // the last accepted send, even when two slow software frames separated the earlier clicks.
  await sleep(sentInsideCooldown ? (gpu.software ? 1800 : 800) : (gpu.software ? 1600 : 800));
  const beforeThird = (await readHud(page)).frag;
  const sendsBeforeThird = await page.evaluate(() => window.__buProbe?.grenadeSends?.length ?? 0);
  const third0 = Date.now();
  await page.mouse.click(center.x, center.y, { button: 'right' });
  await page.waitForFunction((n) => (window.__buProbe?.grenadeSends?.length ?? 0) > n, sendsBeforeThird, { timeout: 5000, polling: 25 }).catch(() => {});
  const thirdDrop = await waitFor(page, async () => (await readHud(page)).frag === beforeThird - 1, 4000, 40);
  if (thirdDrop.ok) latency.grenadeSecondMs = Date.now() - third0;
  await sleep(350);
  const afterThird = await readHud(page);
  check('A right click after the cooldown throws another frag grenade', cooldownFirst.ok && thirdDrop.ok, `cooldownFrag=${afterCooldown.frag}, frag ${beforeThird} -> ${afterThird.frag}, HUD latency=${latency.grenadeSecondMs === null ? 'timeout' : `${latency.grenadeSecondMs}ms`}, secondSendGap=${cooldownProbe.gap ?? 'n/a'} ms`);
  check('Grenade throw HUD latency is acceptable', latency.grenadeMs !== null && latency.grenadeMs <= latencyLimitMs, `${latency.grenadeMs ?? 'timeout'} ms (limit ${latencyLimitMs} ms${gpu.software ? ', software WebGL' : ''})`);

  // The frag fuse is 2.0 s; wait for its authoritative explosion event.
  const boomWait = await waitFor(page, async () => (await readProbe(page)).sawOwnFragExplosion, 4200, 100);
  const probeAfterBoom = await readProbe(page);
  check('Thrown frag grenade detonates in server events', boomWait.ok && probeAfterBoom.sawOwnFragExplosion, JSON.stringify({ projectileSeen: probeAfterBoom.sawOwnFragProjectile, explosionSeen: probeAfterBoom.sawOwnFragExplosion }));

  // Wait for any self-damage respawn and confirm the game still owns pointer lock before zoom.
  for (let i = 0; i < 24; i++) {
    const h = await readHud(page);
    if (!h.dead && !h.respawnShown && h.locked) break;
    if (!h.locked && !h.dead && !h.respawnShown) {
      await page.locator('canvas.bu-canvas').click({ position: center }).catch(() => {});
    }
    await sleep(400);
  }

  // ---------- Zoom moved to ShiftLeft ----------
  const beforeZoom = await readHud(page);
  const zoom0 = Date.now();
  await page.keyboard.down('ShiftLeft');
  const zoomOn = await waitFor(page, async () => {
    const h = await readHud(page);
    return h.ads || h.scoped ? h : null;
  }, gpu.software ? 5000 : 2200, 50);
  if (zoomOn.ok) latency.zoomOnMs = Date.now() - zoom0;
  const zoomHeldHud = await readHud(page);
  const zoomProbe = await readProbe(page);
  const zoomInputHeld = Boolean(zoomProbe.lastInput?.zoom) && zoomProbe.sawZoomInput;
  await shot(page, '04-shift-zoom');
  await page.keyboard.up('ShiftLeft');
  const zoomRelease = await waitFor(page, async () => {
    const p = await readProbe(page);
    return p.lastInput && !p.lastInput.zoom ? p : null;
  }, gpu.software ? 5000 : 2400, 50);
  const zoomOff = await waitFor(page, async () => {
    const h = await readHud(page);
    return !h.ads && !h.scoped;
  }, gpu.software ? 5000 : 2400, 50);
  if (zoomOff.ok) latency.zoomOffMs = Date.now() - zoom0 - zoomOn.elapsed;
  const afterZoom = await readHud(page);
  const zoomDetail = `before=${JSON.stringify({ ads: beforeZoom.ads, scoped: beforeZoom.scoped, locked: beforeZoom.locked, dead: beforeZoom.dead })}; held=${JSON.stringify({ ads: zoomHeldHud.ads, scoped: zoomHeldHud.scoped, locked: zoomHeldHud.locked, hudClass: zoomHeldHud.hudClass, sentZoom: zoomProbe.sawZoomInput, lastInput: zoomProbe.lastInput })}; latency=${latency.zoomOnMs ?? 'timeout'}ms`;
  // HUD .ads must follow local predicted zoom, so it has to appear even at ~2 FPS without waiting for
  // the server snapshot (the earlier bug used snapshot.zoomed and never showed .ads on slow frames).
  check('Holding ShiftLeft engages zoom input, HUD .ads class and ADS state', zoomOn.ok && zoomHeldHud.ads && zoomInputHeld, zoomDetail);
  const zoomAfterProbe = await readProbe(page);
  check('Releasing ShiftLeft stops zoom input and exits HUD zoom', Boolean(zoomRelease.value) && !zoomAfterProbe.lastInput?.zoom && zoomOff.ok && !afterZoom.ads && !afterZoom.scoped, `inputReleased=${Boolean(zoomRelease.value)}; lastInput=${JSON.stringify(zoomAfterProbe.lastInput)}; after ads=${afterZoom.ads} scoped=${afterZoom.scoped} locked=${afterZoom.locked} dead=${afterZoom.dead}; offLatency=${latency.zoomOffMs ?? 'timeout'}ms`);
  await sleep(300);

  // ---------- Middle mouse button hold also zooms ----------
  await waitFor(page, async () => {
    const h = await readHud(page);
    return h.locked && !h.dead && !h.respawnShown && !h.paused;
  }, 8000, 100);
  const beforeMmb = await readHud(page);
  await page.mouse.move(center.x, center.y);
  await page.mouse.down({ button: 'middle' });
  const mmbOn = await waitFor(page, async () => {
    const h = await readHud(page);
    return h.ads || h.scoped ? h : null;
  }, gpu.software ? 5000 : 2200, 50);
  const mmbHeldHud = await readHud(page);
  const mmbProbe = await readProbe(page);
  await page.mouse.up({ button: 'middle' });
  const mmbRelease = await waitFor(page, async () => {
    const p = await readProbe(page);
    return p.lastInput && !p.lastInput.zoom ? p : null;
  }, gpu.software ? 5000 : 2400, 50);
  const mmbOff = await waitFor(page, async () => {
    const h = await readHud(page);
    return !h.ads && !h.scoped;
  }, gpu.software ? 5000 : 2400, 50);
  const mmbAfter = await readHud(page);
  check(
    'Holding and releasing middle mouse button zooms and exits zoom',
    !beforeMmb.ads && !beforeMmb.scoped && mmbOn.ok && mmbHeldHud.ads && Boolean(mmbProbe.lastInput?.zoom) && Boolean(mmbRelease.value) && mmbOff.ok && !mmbAfter.ads,
    `before ads=${beforeMmb.ads}/${beforeMmb.scoped}; held ads=${mmbHeldHud.ads} scoped=${mmbHeldHud.scoped} sentZoom=${Boolean(mmbProbe.lastInput?.zoom)} locked=${mmbHeldHud.locked} dead=${mmbHeldHud.dead}; released=${Boolean(mmbRelease.value)}; after ads=${mmbAfter.ads} scoped=${mmbAfter.scoped}`,
  );
  await sleep(150);

  // ---------- Movement ----------
  const posBefore = (await readProbe(page)).localPos;
  await page.keyboard.down('KeyW');
  await sleep(900);
  await page.keyboard.up('KeyW');
  await sleep(500);
  let posAfter = (await readProbe(page)).localPos;
  let moved = posBefore && posAfter ? Math.hypot(posAfter[0] - posBefore[0], posAfter[2] - posBefore[2]) : 0;
  if (moved < 0.4) {
    // Try strafing if the spawn faces a wall.
    const pA = (await readProbe(page)).localPos;
    await page.keyboard.down('KeyD');
    await sleep(700);
    await page.keyboard.up('KeyD');
    await sleep(500);
    const pB = (await readProbe(page)).localPos;
    const movedStrafe = pA && pB ? Math.hypot(pB[0] - pA[0], pB[2] - pA[2]) : 0;
    if (movedStrafe > moved) {
      moved = movedStrafe;
      posAfter = pB;
    }
  }
  check('Keyboard movement advances the local player', moved >= 0.4, `moved ${moved.toFixed(2)} m; ${JSON.stringify(posBefore)} -> ${JSON.stringify(posAfter)}`);

  // ---------- Left mouse firing ----------
  const fireHud0 = await readHud(page);
  const fire0 = Date.now();
  await page.mouse.move(center.x, center.y);
  await page.mouse.down({ button: 'left' });
  const ammoDrop = await waitFor(page, async () => {
    const h = await readHud(page);
    return h.ammo !== null && fireHud0.ammo !== null && h.ammo < fireHud0.ammo ? h : null;
  }, 2600, 50);
  if (ammoDrop.ok) latency.fireMs = Date.now() - fire0;
  await sleep(Math.max(0, 450 - (Date.now() - fire0)));
  await page.mouse.up({ button: 'left' });
  await sleep(250);
  const fireHud1 = await readHud(page);
  check('Left mouse fires the weapon and spends ammo', ammoDrop.ok && fireHud1.ammo !== fireHud0.ammo, `ammo ${fireHud0.ammo} -> ${fireHud1.ammo}, HUD latency=${latency.fireMs === null ? 'timeout' : `${latency.fireMs}ms`}`);
  check('Fire HUD latency is acceptable', latency.fireMs !== null && latency.fireMs <= latencyLimitMs, `${latency.fireMs ?? 'timeout'} ms (limit ${latencyLimitMs} ms${gpu.software ? ', software WebGL' : ''})`);

  // ---------- Frame pacing under movement + fire ----------
  await sleep(250);
  const samplePromise = page.evaluate(
    (durationMs) =>
      new Promise((resolve) => {
        const deltas = [];
        let last = performance.now();
        const start = last;
        function tick(now) {
          deltas.push(now - last);
          last = now;
          if (now - start < durationMs) requestAnimationFrame(tick);
          else resolve(deltas);
        }
        requestAnimationFrame(tick);
      }),
    3200,
  );
  await sleep(120);
  await page.keyboard.down('KeyW');
  await page.mouse.down({ button: 'left' });
  await sleep(600);
  await page.mouse.up({ button: 'left' });
  await sleep(350);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyD');
  await sleep(500);
  await page.keyboard.up('KeyD');
  const rawDeltas = await samplePromise;
  frame = frameStats(rawDeltas);
  const fpsHud = (await readHud(page)).fpsText;
  await shot(page, '05-action');
  // Software WebGL on this 2-core VM runs at a few FPS regardless of game code. On that path,
  // check relative frame pacing (no severe outlier stalls) and report FPS as informational.
  // On a hardware WebGL path, enforce the real absolute smoothness budget.
  const paceOk = gpu.software
    ? frame.frames >= 4 && frame.p95Ms <= Math.max(750, frame.medianMs * 2.2) && frame.maxMs <= Math.max(1500, frame.medianMs * 3.5)
    : frame.frames > 30 && frame.avgFps >= MIN_AVG_FPS && frame.p95Ms <= 100 && frame.stallsOver250ms === 0;
  check(
    gpu.software
      ? 'Frame pacing has no severe stalls under software WebGL (relative budget; FPS is informational)'
      : `Frame pacing stays smooth while moving and firing (avg >= ${MIN_AVG_FPS} FPS, p95 <= 100 ms, no stall > 250 ms)`,
    paceOk,
    JSON.stringify({ ...frame, hudFps: fpsHud, renderer: gpu.renderer, software: gpu.software }),
  );

  // ---------- Browser health ----------
  const finalHud = await readHud(page);
  const finalProbe = await readProbe(page);
  await sleep(250);
  check('No browser console errors or uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 4).join(' | '));
  check('No failed network requests', netErrors.length === 0, netErrors.slice(0, 4).join(' | '));
  check('HUD stays live after the test sequence', finalHud.locked && finalHud.timer !== '' && finalHud.ammo !== null && Boolean(finalProbe.snapshots > 0), JSON.stringify({ timer: finalHud.timer, ammo: finalHud.ammo, frag: finalHud.frag, phase: finalProbe.phase }));

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  const summary = {
    base: BASE,
    timestamp: new Date().toISOString(),
    passed,
    failed,
    checks: results,
    metrics: {
      gpu,
      framePacing: frame,
      latencyMs: latency,
      finalHud: {
        frag: finalHud.frag,
        plasma: finalHud.plasma,
        fragLabel: finalHud.fragLabel,
        weapon: finalHud.weapon,
        timer: finalHud.timer,
        fpsText: fpsHud,
      },
      snapshotsSeen: finalProbe.snapshots,
      sawOwnFragProjectile: finalProbe.sawOwnFragProjectile,
      sawOwnFragExplosion: finalProbe.sawOwnFragExplosion,
    },
    pageErrors,
    netErrors,
  };
  fs.writeFileSync(`${SHOTS}/summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  console.log(`\nRESULT ${passed} passed, ${failed} failed`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((err) => {
  console.error('FATAL', err?.stack || err);
  const passed = results.filter((r) => r.ok).length;
  const summary = {
    base: BASE,
    timestamp: new Date().toISOString(),
    passed,
    failed: results.length - passed,
    checks: results,
    pageErrors,
    netErrors,
    fatal: String(err?.message || err),
  };
  try {
    fs.writeFileSync(`${SHOTS}/summary.json`, JSON.stringify(summary, null, 2));
  } catch {
    // Ignore summary write errors.
  }
  process.exitCode = 1;
}).finally(async () => {
  if (browser) await browser.close().catch(() => {});
});
