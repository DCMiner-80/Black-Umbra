// Browser QA for Raider vehicle drivability.
// Runs against an already-running production server (default http://127.0.0.1:3010).
// Creates a zero-bot custom lobby, walks to the nearest vehicle, enters with E, drives
// with keyboard and mouse steering, verifies the HUD/state, and exits again.
//
// Usage: BASE_URL=http://127.0.0.1:3010 node scripts/browser-vehicles.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3010').replace(/\/$/, '');
const SHOTS = process.env.SHOTS_DIR || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const pageErrors = [];
let browser = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function wrap(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 20000 }).catch(() => {});
}

async function waitFor(pred, timeoutMs, intervalMs = 100) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await pred();
    if (v) return { ok: true, elapsed: Date.now() - start, value: v };
    await sleep(intervalMs);
  }
  return { ok: false, elapsed: Date.now() - start, value: null };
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
  window.__vehProbe = {
    phase: null,
    me: null,
    vehicles: [],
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
              const i = msg.input;
              window.__vehProbe.lastInput = {
                steer: i.steer ?? 0,
                yaw: i.yaw ?? 0,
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
          if (msg.type !== 'snapshot' || !msg.snapshot) return;
          const s = msg.snapshot;
          const p = window.__vehProbe;
          p.phase = s.phase ?? null;
          p.vehicles = Array.isArray(s.vehicles)
            ? s.vehicles.map((v) => ({
                id: v.id,
                x: v.x,
                z: v.z,
                yaw: v.yaw,
                speed: v.speed,
                steer: v.steer ?? 0,
                boost: v.boost,
                driverId: v.driverId ?? null,
                destroyedAt: v.destroyedAt ?? null,
              }))
            : [];
          if (Array.isArray(s.players)) {
            const me = s.players.find((x) => x.id === s.youId) ?? null;
            p.me = me
              ? {
                  x: me.x,
                  z: me.z,
                  yaw: me.yaw,
                  pitch: me.pitch,
                  alive: Boolean(me.alive),
                  vehicleId: me.vehicleId ?? null,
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

async function readProbe(page) {
  return page.evaluate(() => {
    const p = window.__vehProbe || {};
    return {
      phase: p.phase ?? null,
      me: p.me ? { ...p.me } : null,
      vehicles: Array.isArray(p.vehicles) ? p.vehicles.map((v) => ({ ...v })) : [],
      lastInput: p.lastInput ? { ...p.lastInput } : null,
    };
  });
}

async function readHud(page) {
  return page.evaluate(() => {
    const root = document.querySelector('.bu-game-root > .bu-hud');
    const panel = document.querySelector('.bu-vehicle-panel');
    const prompt = document.querySelector('[data-ref="vehiclePrompt"]');
    const vis = (el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && r.width > 0 && r.height > 0;
    };
    return {
      hudClass: root?.className ?? '',
      driving: Boolean(root?.classList.contains('driving')),
      panelVisible: vis(panel),
      panelText: (panel?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      prompt: {
        exists: Boolean(prompt),
        visible: vis(prompt),
        text: (prompt?.textContent ?? '').replace(/\s+/g, ' ').trim(),
      },
      speed: document.querySelector('[data-ref="vehSpeed"]')?.textContent ?? '',
    };
  });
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

async function dispatchMouseSteer(page, totalDx) {
  await page.evaluate((dx) => {
    let left = dx;
    let guard = 0;
    while (Math.abs(left) > 0.01 && guard++ < 40) {
      const step = Math.max(-120, Math.min(120, left));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, movementX: step, movementY: 0 }));
      left -= step;
    }
  }, totalDx);
}

async function pressFor(page, keys, ms) {
  for (const k of keys) await page.keyboard.down(k);
  await sleep(ms);
  for (const k of keys) await page.keyboard.up(k).catch(() => {});
}

async function main() {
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
  const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
  await context.addInitScript(initScript);
  const page = await context.newPage();
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().toLowerCase().includes('favicon')) pageErrors.push(`console: ${msg.text()}`);
  });

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });

  // Create a zero-bot Slayer lobby through the real UI.
  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
  await page.locator('input[placeholder="Name your lobby"]').fill(`Vehicle QA ${Date.now() % 100000}`);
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
  await shot(page, '01-briefing');
  await page.locator('button[data-action="enter"]').click();
  await page.waitForSelector('canvas.bu-canvas', { timeout: 30000 });
  const playing = await waitFor(async () => {
    const p = await readProbe(page);
    return p.phase === 'playing' && p.me ? p : null;
  }, 30000, 150);
  check('Zero-bot match reaches playing phase', playing.ok, playing.ok ? '' : 'timeout');
  if (!playing.ok) throw new Error('match did not start');

  // In case pointer lock was rejected (embedded/free-cursor fallback), a canvas click restores input.
  await page.locator('canvas.bu-canvas').click({ position: { x: 480, y: 300 }, timeout: 6000 }).catch(() => {});
  await sleep(500);

  // Find the nearest vehicle and walk to it.
  const initial = await readProbe(page);
  const me0 = initial.me;
  const candidates = initial.vehicles.filter((v) => !v.destroyedAt && !v.driverId);
  check('Vehicles are present in the map snapshot', candidates.length > 0, `count=${initial.vehicles.length}`);
  if (!candidates.length || !me0) throw new Error('no vehicle or no local player');
  candidates.sort((a, b) => Math.hypot(a.x - me0.x, a.z - me0.z) - Math.hypot(b.x - me0.x, b.z - me0.z));
  const targetV = candidates[0];
  console.log(`INFO  nearest vehicle ${targetV.id} at (${targetV.x.toFixed(1)}, ${targetV.z.toFixed(1)}), spawn near (${me0.x.toFixed(1)}, ${me0.z.toFixed(1)})`);

  let reached = false;
  let lastPos = { x: me0.x, z: me0.z };
  let stuckCount = 0;
  let sidestepFlip = false;
  const walkDeadline = Date.now() + 105000;
  while (Date.now() < walkDeadline) {
    const p = await readProbe(page);
    const me = p.me;
    if (!me || !me.alive) {
      await sleep(400);
      continue;
    }
    if (me.vehicleId) break;
    const v = p.vehicles.find((x) => x.id === targetV.id);
    if (!v) break;
    const dx = v.x - me.x;
    const dz = v.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d <= 3.6) {
      reached = true;
      break;
    }
    // Check immediate prompt when close.
    const desiredYaw = Math.atan2(-dx, -dz);
    await dispatchLook(page, desiredYaw, 0);
    await popAim(page, p, desiredYaw);
    await pressFor(page, ['KeyW'], 650);
    await sleep(120);
    const after = await readProbe(page);
    if (after.me) {
      const moved = Math.hypot(after.me.x - lastPos.x, after.me.z - lastPos.z);
      if (moved < 0.12) stuckCount++;
      else stuckCount = 0;
      lastPos = { x: after.me.x, z: after.me.z };
      if (stuckCount >= 2) {
        // Sidestep around cover (alternating sides), then re-aim at the vehicle.
        sidestepFlip = !sidestepFlip;
        await pressFor(page, [sidestepFlip ? 'KeyD' : 'KeyA'], 700);
        await sleep(150);
        stuckCount = 0;
      }
    }
  }
  // Final close-range E press.
  for (let i = 0; i < 8; i++) {
    const p = await readProbe(page);
    if (p.me?.vehicleId) break;
    const v = p.vehicles.find((x) => x.id === targetV.id);
    if (!p.me || !v) break;
    const dx = v.x - p.me.x;
    const dz = v.z - p.me.z;
    if (Math.hypot(dx, dz) > 4.2) {
      await dispatchLook(page, Math.atan2(-dx, -dz), 0);
      await popAim(page, p, Math.atan2(-dx, -dz));
      await pressFor(page, ['KeyW'], 500);
      await sleep(120);
      continue;
    }
    reached = true;
    // Give the HUD a few frames to show the enter prompt.
    await sleep(1000);
    const hudNear = await readHud(page);
    check('Enter-vehicle prompt appears when on foot near a Raider', hudNear.prompt.exists && hudNear.prompt.visible, `text="${hudNear.prompt.text}" hud=${hudNear.hudClass}`);
    await shot(page, '02-near-vehicle');
    await page.keyboard.press('KeyE');
    const entered = await waitFor(async () => {
      const q = await readProbe(page);
      return q.me?.vehicleId === targetV.id ? q : null;
    }, 3500, 150);
    if (!entered.ok) {
      // Sometimes the engine needs another frame to flush the edge.
      await page.keyboard.press('KeyE');
      await sleep(900);
    }
  }
  const afterEnter = await readProbe(page);
  const entered = afterEnter.me?.vehicleId === targetV.id;
  check('Walked to the Raider and entered it with E', entered, `reached=${reached} dist=${afterEnter.me && afterEnter.vehicles.find((v) => v.id === targetV.id) ? Math.hypot(afterEnter.vehicles.find((v) => v.id === targetV.id).x - afterEnter.me.x, afterEnter.vehicles.find((v) => v.id === targetV.id).z - afterEnter.me.z).toFixed(2) : 'n/a'} vehicleId=${afterEnter.me?.vehicleId ?? null}`);
  if (!entered) {
    await shot(page, '03-enter-failed');
    throw new Error('could not enter vehicle');
  }

  await sleep(700);
  const hudDrive = await readHud(page);
  check('Driving HUD panel is visible after entering', hudDrive.driving && hudDrive.panelVisible, `hud=${hudDrive.hudClass} text="${hudDrive.panelText.slice(0, 80)}"`);
  check('Enter prompt is hidden while driving', !hudDrive.prompt.visible, `visible=${hudDrive.prompt.visible}`);
  const hintFit = await page.evaluate(() => {
    const hint = document.querySelector('.bu-veh-hint');
    const panel = document.querySelector('.bu-vehicle-panel');
    if (!hint || !panel) return null;
    const hr = hint.getBoundingClientRect();
    const pr = panel.getBoundingClientRect();
    return {
      scrollWidth: hint.scrollWidth,
      clientWidth: hint.clientWidth,
      hintLeft: hr.left,
      hintRight: hr.right,
      panelRight: pr.right,
      viewport: window.innerWidth,
      text: (hint.textContent ?? '').replace(/\s+/g, ' ').trim(),
    };
  });
  check(
    'Driving HUD hint fits inside the panel and viewport',
    Boolean(hintFit)
      && hintFit.scrollWidth <= hintFit.clientWidth + 1
      && hintFit.hintRight <= hintFit.panelRight + 1
      && hintFit.hintLeft >= -1
      && hintFit.hintRight <= hintFit.viewport + 1,
    hintFit ? `width=${hintFit.scrollWidth}/${hintFit.clientWidth} left=${hintFit.hintLeft.toFixed(0)} right=${hintFit.hintRight.toFixed(0)} panel=${hintFit.panelRight.toFixed(0)} viewport=${hintFit.viewport}` : 'hint missing',
  );
  await shot(page, '04-driving');

  // Drive forward with W (sample while the key is still held).
  const vStart = (await readProbe(page)).vehicles.find((v) => v.id === targetV.id);
  await page.keyboard.down('KeyW');
  await sleep(1400);
  const vAfterW = (await readProbe(page)).vehicles.find((v) => v.id === targetV.id);
  if (vAfterW && vStart && Math.hypot(vAfterW.x - vStart.x, vAfterW.z - vStart.z) < 2) {
    // Slow software frames may need a bit longer to flush held-key input.
    await sleep(1200);
  }
  const vWEnd = (await readProbe(page)).vehicles.find((v) => v.id === targetV.id);
  await page.keyboard.up('KeyW');
  await sleep(200);
  const moved = vStart && vWEnd ? Math.hypot(vWEnd.x - vStart.x, vWEnd.z - vStart.z) : 0;
  check('Holding W drives the Raider forward', moved > 3 && Math.abs(vWEnd?.speed ?? 0) > 2.5, `moved=${moved.toFixed(2)}m speed=${vWEnd?.speed?.toFixed?.(2) ?? 'n/a'}`);

  // Steer with D while driving; right turn means negative yaw.
  const yaw0 = vWEnd?.yaw ?? 0;
  await page.keyboard.down('KeyW');
  await page.keyboard.down('KeyD');
  const dSteered = await waitFor(async () => {
    const q = await readProbe(page);
    const v = q.vehicles.find((x) => x.id === targetV.id);
    if (!v) return null;
    return wrap(v.yaw - yaw0) < -0.08 ? v : null;
  }, 3000, 80);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyW');
  await sleep(150);
  const vAfterD = dSteered.ok ? dSteered.value : null;
  const yawDelta = vAfterD ? wrap(vAfterD.yaw - yaw0) : 0;
  check('Holding D steers the Raider right (negative yaw)', dSteered.ok && yawDelta < -0.08, `yawDelta=${yawDelta.toFixed(3)} elapsed=${dSteered.elapsed}ms`);

  // Boost with Space + W (sample while held so a wall stop afterwards cannot mask it).
  await page.keyboard.down('KeyW');
  await page.keyboard.down('Space');
  await sleep(1000);
  const vBoost = (await readProbe(page)).vehicles.find((v) => v.id === targetV.id);
  const hudBoost = await readHud(page);
  await page.keyboard.up('Space');
  await page.keyboard.up('KeyW');
  await sleep(200);
  check(
    'Boost is reported in the vehicle snapshot/HUD',
    (vBoost?.boost ?? 0) > 0.1 || Math.abs(vBoost?.speed ?? 0) > 15.5,
    `boost=${vBoost?.boost?.toFixed?.(2)} speed=${vBoost?.speed?.toFixed?.(2)} hudSpeed=${hudBoost.speed}`,
  );
  await shot(page, '05-driving-fast');

  // Mouse steering: move the mouse right while driving forward; the Raider must turn right,
  // then straighten out once the mouse stops moving. Poll instead of fixed sleeps so slow
  // software-rendered frames cannot sample a stale snapshot.
  await page.keyboard.down('KeyW');
  await sleep(200);
  const vMouseStart = (await readProbe(page)).vehicles.find((v) => v.id === targetV.id);
  const yawM0 = vMouseStart?.yaw ?? 0;
  await dispatchMouseSteer(page, 160);
  const mouseSteer = await waitFor(async () => {
    const q = await readProbe(page);
    const v = q.vehicles.find((x) => x.id === targetV.id);
    if (!v) return null;
    const delta = wrap(v.yaw - yawM0);
    return (q.lastInput?.steer ?? 0) > 0.08 && (v.steer ?? 0) > 0.05 && delta < -0.02 ? { q, v, delta } : null;
  }, 2500, 80);
  check(
    'Mouse X steers the Raider while driving',
    mouseSteer.ok,
    mouseSteer.ok
      ? `inputSteer=${(mouseSteer.value.q.lastInput?.steer ?? 0).toFixed(2)} snapSteer=${(mouseSteer.value.v.steer ?? 0).toFixed(2)} yawDelta=${mouseSteer.value.delta.toFixed(3)} elapsed=${mouseSteer.elapsed}ms`
      : `timeout lastInput=${JSON.stringify((await readProbe(page)).lastInput)}`,
  );
  await page.keyboard.up('KeyW');
  await sleep(120);

  const centered = await waitFor(async () => {
    const q = await readProbe(page);
    const v = q.vehicles.find((x) => x.id === targetV.id);
    if (!v) return null;
    return Math.abs(q.lastInput?.steer ?? 0) < 0.05 && Math.abs(v.steer ?? 0) < 0.1 ? { q, v } : null;
  }, 4000, 100);
  check(
    'Mouse steering self-centers after mouse stops',
    centered.ok,
    centered.ok
      ? `inputSteer=${(centered.value.q.lastInput?.steer ?? 0).toFixed(3)} snapSteer=${(centered.value.v.steer ?? 0).toFixed(3)} elapsed=${centered.elapsed}ms`
      : `timeout inputSteer=${(await readProbe(page)).lastInput?.steer ?? 'n/a'}`,
  );

  await sleep(300);
  const settle0 = await readProbe(page);
  const vSettle0 = settle0.vehicles.find((v) => v.id === targetV.id);
  const yawSettle0 = vSettle0?.yaw ?? 0;
  await sleep(500);
  const mouseSettled = await readProbe(page);
  const vSettled = mouseSettled.vehicles.find((v) => v.id === targetV.id);
  const settleDelta = Math.abs(wrap((vSettled?.yaw ?? yawSettle0) - yawSettle0));
  check(
    'Yaw stops winding after mouse steering centers',
    centered.ok && settleDelta < 0.04,
    `yawDelta=${settleDelta.toFixed(3)} snapSteer=${(vSettled?.steer ?? 0).toFixed(3)}`,
  );

  // Left mouse movement must steer the other way.
  await page.keyboard.down('KeyW');
  await sleep(150);
  const vLeft0 = (await readProbe(page)).vehicles.find((v) => v.id === targetV.id);
  const yawL0 = vLeft0?.yaw ?? 0;
  await dispatchMouseSteer(page, -160);
  const mouseLeft = await waitFor(async () => {
    const q = await readProbe(page);
    const v = q.vehicles.find((x) => x.id === targetV.id);
    if (!v) return null;
    const delta = wrap(v.yaw - yawL0);
    return (q.lastInput?.steer ?? 0) < -0.08 && (v.steer ?? 0) < -0.05 && delta > 0.02 ? { q, v, delta } : null;
  }, 2500, 80);
  await page.keyboard.up('KeyW');
  await sleep(150);
  check(
    'Mouse X steers left as well',
    mouseLeft.ok,
    mouseLeft.ok
      ? `inputSteer=${(mouseLeft.value.q.lastInput?.steer ?? 0).toFixed(2)} snapSteer=${(mouseLeft.value.v.steer ?? 0).toFixed(2)} yawDelta=${mouseLeft.value.delta.toFixed(3)} elapsed=${mouseLeft.elapsed}ms`
      : `timeout lastInput=${JSON.stringify((await readProbe(page)).lastInput)}`,
  );

  // Exit with E.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('KeyE');
    const out = await waitFor(async () => {
      const q = await readProbe(page);
      return q.me && !q.me.vehicleId ? q : null;
    }, 1500, 120);
    if (out.ok) break;
  }
  const afterExit = await readProbe(page);
  check('Pressing E exits the Raider', Boolean(afterExit.me && !afterExit.me.vehicleId), `vehicleId=${afterExit.me?.vehicleId ?? null}`);
  const hudFoot = await readHud(page);
  check('Driving HUD hides after exiting', !hudFoot.driving && !hudFoot.panelVisible, `hud=${hudFoot.hudClass}`);
  await shot(page, '06-exited');

  check('No uncaught page errors during vehicle QA', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
}

main()
  .catch((err) => {
    check('Vehicle browser QA completed without throwing', false, String(err?.message || err).slice(0, 500));
  })
  .finally(async () => {
    try {
      if (browser) await browser.close();
    } catch {
      // Ignore.
    }
    const failed = results.filter((r) => !r.ok);
    console.log(`\nSUMMARY  ${results.length - failed.length}/${results.length} passed`);
    process.exit(failed.length ? 1 : 0);
  });

/** Re-aim after movement if the server yaw drifted from the desired heading. */
async function popAim(page, p, desiredYaw) {
  const cur = p.lastInput?.yaw ?? p.me?.yaw ?? 0;
  if (Math.abs(wrap(desiredYaw - cur)) < 0.12) return;
  await dispatchLook(page, desiredYaw, 0);
  await sleep(120);
}
