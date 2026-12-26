// Graphics preview: launches a solo KOTH match on a chosen map/quality and
// captures several first-person angles. Usage: node scripts/gfx-preview.mjs [quality] [mapId] [tag]
import { chromium } from 'playwright';
import fs from 'node:fs';

const QUALITY = process.argv[2] || 'high';
const MAP = process.argv[3] || 'umbra_basin';
const TAG = process.argv[4] || QUALITY;
const OUT = 'screenshots';
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-unsafe-swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await context.addInitScript((q) => {
  try {
    const key = 'black-umbra-settings-v1';
    const cur = JSON.parse(localStorage.getItem(key) || '{}');
    localStorage.setItem(key, JSON.stringify({ ...cur, quality: q, showFps: true }));
  } catch {}
}, QUALITY);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => { errors.push('pageerror: ' + e.message); console.log('PAGEERROR', e.message.slice(0, 300)); });
page.on('console', (m) => {
  if (m.type() === 'error') { errors.push('console: ' + m.text()); console.log('CONSOLE ERROR', m.text().slice(0, 300)); }
});
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.footer-conn--on', { timeout: 30000 });
console.log('online');

await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
await page.locator('input[placeholder="Name your lobby"]').waitFor();
await page.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select').selectOption('koth');
const arenaSelect = page.locator('label.field').filter({ hasText: 'Arena' }).locator('select');
const options = await arenaSelect.locator('option').evaluateAll((els) => els.map((e) => ({ value: e.value, label: e.textContent })));
console.log('ARENAS', JSON.stringify(options));
const pick = options.find((o) => o.value === MAP) || options.find((o) => o.label.toLowerCase().includes(MAP.split('_')[0]));
if (pick) await arenaSelect.selectOption(pick.value);
console.log('arena picked', pick?.label || 'default');
await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
await page.locator('.code-badge-value').waitFor({ timeout: 10000 });

// Reduce bots to 2.
for (let i = 0; i < 12; i++) {
  const headNow = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
  const botCount = Number((headNow.match(/^(\d+)/) || [0, 0])[1]);
  if (botCount <= 2) break;
  await page.locator('.bot-controls-row button').filter({ hasText: 'Remove Bot' }).first().click();
  await page.waitForTimeout(300);
}
const t0 = Date.now();
await page.getByRole('button', { name: /START MATCH/i }).click();
await page.waitForSelector('button[data-action="enter"]', { timeout: 120000 });
console.log('match view loaded in', Date.now() - t0, 'ms');
await page.click('button[data-action="enter"]');
await page.waitForFunction(() => document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('locked'), null, { timeout: 90000 });
console.log('entered battle at', Date.now() - t0, 'ms');

const waitFrames = async (ms) => {
  await page.waitForTimeout(ms);
};
const info = async () => page.evaluate(() => {
  const fps = document.querySelector('[data-ref="fps"]')?.textContent || '';
  const w = (window).__umbraPerf;
  return { fps, phase: document.querySelector('.bu-hud')?.className || '' };
});

// Wait for countdown to finish so the HUD is in play.
await page.waitForFunction(() => {
  const t = document.querySelector('[data-ref="timer"]')?.textContent || '';
  const m = t.match(/^(\d+):(\d\d)$/);
  return Boolean(m) && Number(m[1]) * 60 + Number(m[2]) <= 355;
}, null, { timeout: 60000 }).catch(() => {});
await waitFrames(1200);
console.log('after countdown', JSON.stringify(await info()));
await page.screenshot({ path: `${OUT}/gfx-${TAG}-01-spawn.png`, timeout: 30000 }).catch((e) => console.log('shot1 fail', e.message.split('\n')[0]));

const turn = async (dx) => {
  // Pointer lock is active; move the mouse in steps to turn the view.
  const steps = 12;
  for (let i = 0; i < steps; i++) {
    await page.mouse.move(640 + dx / steps, 400, { steps: 1 });
  }
  await waitFrames(500);
};
// Walk forward a bit toward the middle.
await page.keyboard.down('KeyW');
await page.waitForTimeout(1600);
await page.keyboard.up('KeyW');
await waitFrames(600);
await page.screenshot({ path: `${OUT}/gfx-${TAG}-02-forward.png`, timeout: 30000 }).catch((e) => console.log('shot2 fail', e.message.split('\n')[0]));
// Fire a burst for muzzle flash/screenshot.
await page.mouse.down();
await page.waitForTimeout(160);
await page.screenshot({ path: `${OUT}/gfx-${TAG}-03-fire.png`, timeout: 30000 }).catch((e) => console.log('shot3 fail', e.message.split('\n')[0]));
await page.mouse.up();
await waitFrames(300);

// Turn around in 90 degree steps and capture.
for (let s = 0; s < 4; s++) {
  await turn(660);
  await page.screenshot({ path: `${OUT}/gfx-${TAG}-turn-${s + 1}.png`, timeout: 30000 }).catch((e) => console.log(`turn${s + 1} fail`, e.message.split('\n')[0]));
}
console.log('final', JSON.stringify(await info()));
if (errors.length) {
  console.log('ERRORS', errors.length);
  for (const e of errors.slice(0, 8)) console.log(' ', e.slice(0, 240));
}
await browser.close();
console.log('done');
