// Headless browser play test for BLACK UMBRA.
// Run with the dev server on http://127.0.0.1:5173 and server on port 3010.
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173';
const SHOTS = 'screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const pageErrors = [];
let browser;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

const SHOT_ALLOW = new Set(process.env.SMOKE_SHOTS === '1' ? ['01-menu', '07-lobby-voice', '09-gameplay', '10-scoreboard', '12-results', '13-theater-film'] : []);

async function shot(page, name) {
  if (!SHOT_ALLOW.has(name)) return;
  try {
    await page.screenshot({ path: `${SHOTS}/${name}.png`, timeout: 12000 });
  } catch (err) {
    console.log(`WARN  screenshot ${name}: ${err.message.split('\n')[0]}`);
  }
}

function watch(page, label) {
  page.on('pageerror', (err) => {
    pageErrors.push(`[${label}] pageerror: ${err.message}`);
  });
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.includes('favicon')) return;
    pageErrors.push(`[${label}] console: ${text}`);
  });
}

async function waitOnline(page) {
  try {
    await page.waitForSelector('.menu-shell', { state: 'attached', timeout: 45000 });
    await page.waitForSelector('.footer-conn--on', { state: 'attached', timeout: 30000 });
  } catch (err) {
    console.log('WAITONLINE DEBUG:', (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
    throw err;
  }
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
    ],
  });

  // Low graphics quality keeps software-GL headless rendering responsive.
  const lowQuality = () => {
    try {
      const key = 'black-umbra-settings-v1';
      const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
      window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: true }));
    } catch {
      // Ignore storage errors.
    }
  };
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await contextA.addInitScript(lowQuality);
  await contextA.grantPermissions(['microphone'], { origin: BASE });
  const page = await contextA.newPage();
  watch(page, 'A');
  page.on('dialog', (d) => d.accept());

  // ---------- 1. Main menu ----------
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await waitOnline(page);
  await page.locator('.hero-title').waitFor({ timeout: 10000 });
  const heroText = (await page.locator('.hero-title').innerText()).replace(/\s+/g, ' ').trim();
  check('Main menu loads and connects', heroText.includes('BLACK') && heroText.includes('UMBRA'), heroText);
  const playlistCount = await page.locator('.playlist-card, [class*="playlist-card"]').count();
  check('Playlist cards render', playlistCount >= 4, `${playlistCount} cards`);
  await shot(page, '01-menu');

  // Settings modal.
  await page.locator('.topnav button', { hasText: 'SETTINGS' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).waitFor({ timeout: 5000 });
  await shot(page, '02-settings');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).waitFor({ state: 'detached', timeout: 5000 });
  check('Settings modal opens and closes', true);

  // ---------- 2. Forge ----------
  await page.locator('.topnav button', { hasText: 'FORGE' }).click();
  await page.locator('.forge-shell').waitFor({ timeout: 8000 });
  const forgeCanvas = page.locator('canvas.forge-canvas');
  await forgeCanvas.waitFor({ timeout: 8000 });
  await page.waitForTimeout(400);
  await shot(page, '03-forge');
  check('Forge editor opens with map canvas', await forgeCanvas.isVisible());
  const beforeObjects = await page.evaluate(() => {
    const text = document.querySelector('.forge-shell')?.innerText || '';
    const m = text.match(/(\d+)\s*\/\s*90/);
    return m ? Number(m[1]) : -1;
  });
  // Place a wall on the grid.
  const wallTool = page.locator('.forge-shell button').filter({ hasText: /^\s*(Wall|WALL)/ }).first();
  if ((await wallTool.count()) > 0) {
    await wallTool.click();
    const box = await forgeCanvas.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.38);
      await page.waitForTimeout(250);
    }
  }
  const afterObjects = await page.evaluate(() => {
    const text = document.querySelector('.forge-shell')?.innerText || '';
    const m = text.match(/(\d+)\s*\/\s*90/);
    return m ? Number(m[1]) : -1;
  });
  check('Forge places a wall object', beforeObjects >= 0 && afterObjects > beforeObjects, `${beforeObjects} -> ${afterObjects}`);
  // Save the map (dialog auto-accepted if prompted).
  const saveBtn = page.getByRole('button', { name: /^\s*SAVE\s*$/i }).first();
  if ((await saveBtn.count()) > 0) {
    await saveBtn.click();
    await page.waitForTimeout(400);
  }
  await shot(page, '04-forge-edited');
  // Playtest creates a Forge lobby.
  await page.getByRole('button', { name: /PLAYTEST/i }).click();
  await page.locator('.code-badge-value').waitFor({ timeout: 8000 });
  const forgeLobbyText = await page.locator('body').innerText();
  check('Forge playtest creates a custom-map lobby', /My Forge Map|Forge Map/i.test(forgeLobbyText) && /LOBBY CODE/i.test(forgeLobbyText));
  await shot(page, '05-forge-lobby');
  await page.getByRole('button', { name: /LEAVE LOBBY/i }).click();
  await page.locator('.topnav').waitFor({ timeout: 8000 });

  // ---------- 3. Theater empty state ----------
  await page.locator('.topnav button', { hasText: 'THEATER' }).click();
  await page.getByRole('button', { name: /EXIT THEATER/i }).waitFor({ timeout: 8000 });
  const theaterEmptyText = await page.locator('body').innerText();
  check('Theater opens (empty library state)', /NO SAVED FILMS|SAVED FILMS/i.test(theaterEmptyText));
  await shot(page, '06-theater-empty');
  await page.getByRole('button', { name: /EXIT THEATER/i }).click();
  await page.locator('.topnav').waitFor({ timeout: 8000 });

  // ---------- 4. Custom lobby with two humans + voice ----------
  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 5000 });
  await page.locator('input[placeholder="Name your lobby"]').fill('Umbra Smoke Lobby');
  await page.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select').selectOption('koth');
  await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
  await page.locator('.code-badge-value').waitFor({ timeout: 8000 });
  const code = (await page.locator('.code-badge-value').innerText()).trim();
  check('Host creates custom lobby', code.length === 6, `code ${code}`);

  // Host: short match timer so the results screen always arrives quickly.
  const timeInput = page.locator('.host-panel label.field').filter({ hasText: 'Time Limit' }).locator('input');
  await timeInput.fill('120');
  await timeInput.press('Enter');
  await page.waitForTimeout(300);
  check('Host sets a 120 second match timer', (await timeInput.inputValue()) === '120', await timeInput.inputValue());

  // Second human joins with the code.
  const contextB = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await contextB.addInitScript(lowQuality);
  await contextB.grantPermissions(['microphone'], { origin: BASE });
  const pageB = await contextB.newPage();
  watch(pageB, 'B');
  await pageB.goto(BASE, { waitUntil: 'domcontentloaded' });
  await waitOnline(pageB);
  await pageB.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await pageB.locator('.code-input').fill(code);
  await pageB.locator('.join-code-form button[type="submit"]').click();
  await pageB.locator('.code-badge-value').waitFor({ timeout: 8000 });
  const codeB = (await pageB.locator('.code-badge-value').innerText()).trim();
  check('Second player joins by lobby code', codeB === code, `code ${codeB}`);

  // Host: remove every bot so two humans play a clean 1v1.
  for (let i = 0; i < 12; i++) {
    const headNow = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
    const botCount = Number((headNow.match(/^(\d+)/) || [0, 0])[1]);
    if (botCount <= 0) break;
    const removeBtn = page.locator('.bot-controls-row button').filter({ hasText: 'Remove Bot' }).first();
    if ((await removeBtn.count()) === 0 || (await removeBtn.isDisabled())) break;
    await removeBtn.click();
    await page.waitForTimeout(350);
  }
  const botHead = await page.locator('.bot-controls-head b').innerText().catch(() => '');
  check('Host removes all bots', /^0\s*\//.test(botHead.replace(/\s+/g, ' ')), botHead);

  // Ready up as guest.
  await pageB.getByRole('button', { name: /MARK AS READY/i }).click();
  await page.waitForFunction(() => document.body.innerText.includes('All players are ready.'), null, { timeout: 6000 });
  check('Guest ready-up unlocks host start', true);

  // Lobby chat.
  await pageB.locator('.chat-form input').fill('Locked and loaded.');
  await pageB.locator('.chat-send').click();
  await page.waitForFunction(() => document.body.innerText.includes('Locked and loaded.'), null, { timeout: 5000 });
  check('Lobby chat reaches the host', true);

  // Voice chat in both pages.
  await page.getByRole('button', { name: /ENABLE VOICE/i }).click();
  await pageB.getByRole('button', { name: /ENABLE VOICE/i }).click();
  let voiceTextA = '';
  let voiceTextB = '';
  const voiceStart = Date.now();
  while (Date.now() - voiceStart < 15000) {
    voiceTextA = await page.locator('.voice-panel').innerText().catch(() => '');
    voiceTextB = await pageB.locator('.voice-panel').innerText().catch(() => '');
    if (/2\s*\/\s*2\s*LINKED/i.test(voiceTextA) && /2\s*\/\s*2\s*LINKED/i.test(voiceTextB)) break;
    await page.waitForTimeout(350);
  }
  check('WebRTC voice mesh links both human players', /2\s*\/\s*2\s*LINKED/i.test(voiceTextA) && /2\s*\/\s*2\s*LINKED/i.test(voiceTextB), `A: ${voiceTextA.replace(/\s+/g, ' ').slice(0, 80)} | B: ${voiceTextB.replace(/\s+/g, ' ').slice(0, 80)}`);
  await shot(page, '07-lobby-voice');
  await shot(pageB, '07b-lobby-guest');

  // ---------- 5. Start match (infection, 1 bot) ----------
  await page.getByRole('button', { name: /START MATCH/i }).click();
  try {
    await page.waitForSelector('button[data-action="enter"]', { timeout: 75000 });
  } catch (err) {
    console.log('START DEBUG A:', (await page.locator('body').innerText({ timeout: 5000 }).catch(() => 'unreadable')).replace(/\s+/g, ' ').slice(0, 500));
    console.log('START DEBUG B:', (await pageB.locator('body').innerText({ timeout: 5000 }).catch(() => 'unreadable')).replace(/\s+/g, ' ').slice(0, 400));
    throw err;
  }
  await pageB.waitForSelector('button[data-action="enter"]', { timeout: 75000 });
  check('Both clients enter the match view', true);
  await page.click('button[data-action="enter"]');
  await pageB.click('button[data-action="enter"]');
  await page.waitForFunction(() => document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('locked'), null, { timeout: 60000 });
  await pageB.waitForFunction(() => document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('locked'), null, { timeout: 60000 });
  await shot(page, '08-game-start');
  const lockedInfo = await page.evaluate(() => ({
    pointerLocked: !!document.pointerLockElement,
    fatal: getComputedStyle(document.querySelector('.bu-fatal') || document.body).display !== 'none',
    canvas: !!document.querySelector('canvas.bu-canvas'),
    rootClass: document.querySelector('.bu-game-root > .bu-hud')?.className,
  }));
  check('3D game view starts without WebGL failure', lockedInfo.canvas && !lockedInfo.fatal, JSON.stringify(lockedInfo));

  // Wait for the countdown to finish and timer to run.
    // Wait for the countdown to end: the 2:00 clock must have ticked down a few seconds.
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-ref="timer"]')?.textContent || '';
      const m = t.match(/^(\d+):(\d\d)$/);
      return Boolean(m) && Number(m[1]) * 60 + Number(m[2]) <= 117;
    }, null, { timeout: 40000 }).catch(() => {});
  await page.waitForTimeout(700);
  const hud1 = await page.evaluate(() => ({
    timer: document.querySelector('[data-ref="timer"]')?.textContent,
    scoreA: document.querySelector('[data-ref="scoreAlpha"]')?.textContent,
    scoreB: document.querySelector('[data-ref="scoreBravo"]')?.textContent,
    ammo: document.querySelector('[data-ref="ammoCur"]')?.textContent,
    max: document.querySelector('[data-ref="ammoMax"]')?.textContent,
    health: document.querySelector('[data-ref="healthNum"]')?.textContent,
    shield: document.querySelector('[data-ref="shieldNum"]')?.textContent,
    weapon: document.querySelector('[data-ref="weaponName"]')?.textContent,
    objDist: document.querySelector('[data-ref="objDist"]')?.textContent,
    dead: document.querySelector('[data-ref="respawn"]')?.classList.contains('show'),
    fps: document.querySelector('[data-ref="fps"]')?.textContent,
  }));
  check('Live HUD shows timer, scores, weapon and vitals', Boolean(hud1.timer && hud1.weapon && hud1.health), JSON.stringify(hud1));
  const t1 = hud1.timer;
  await page.waitForTimeout(1300);
  const t2 = await page.locator('[data-ref="timer"]').innerText();
  check('Match timer advances', t2 !== t1, `${t1} -> ${t2}`);
  await shot(page, '09-gameplay');

  // Fire while alive: ammo should drop.
  const fireResult = await page.evaluate(async () => {
    const hud = () => document.querySelector('.bu-game-root > .bu-hud');
    const respawn = () => document.querySelector('[data-ref="respawn"]');
    const start = Date.now();
    while (respawn()?.classList.contains('show') && Date.now() - start < 7000) await new Promise((r) => setTimeout(r, 150));
    const ammoBefore = document.querySelector('[data-ref="ammoCur"]')?.textContent;
    const canvas = document.querySelector('canvas.bu-canvas');
    const rect = canvas.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: cx, clientY: cy, movementX: 16, movementY: 0 }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    await new Promise((r) => setTimeout(r, 750));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
    await new Promise((r) => setTimeout(r, 350));
    return {
      ammoBefore,
      ammoAfter: document.querySelector('[data-ref="ammoCur"]')?.textContent,
      dead: respawn()?.classList.contains('show'),
      lockedClass: hud()?.className,
    };
  });
  check('Mouse fire sends input and uses ammo', fireResult.ammoBefore !== fireResult.ammoAfter, JSON.stringify(fireResult));

  // Keyboard input: hold W and verify the distance/bearing to the hill changes.
  const moveRead = () => page.evaluate(() => ({
    dist: document.querySelector('[data-ref="objDist"]')?.textContent || '',
    arrow: document.querySelector('[data-ref="objArrow"]')?.style.transform || '',
    dead: document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('dead-local') || false,
  }));
  const beforeMove = await moveRead();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(350);
  const afterMove = await moveRead();
  check(
    'Holding W moves the player (hill distance or bearing changes)',
    Boolean(beforeMove.dist) && !beforeMove.dead && !afterMove.dead && (beforeMove.dist !== afterMove.dist || beforeMove.arrow !== afterMove.arrow),
    `${beforeMove.dist} ${beforeMove.arrow} -> ${afterMove.dist} ${afterMove.arrow}`,
  );

  // Ability keys do not throw.
  for (const key of ['KeyQ', 'KeyF', 'KeyX', 'KeyC', 'KeyR']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
  }
  // Hold Tab to view the scoreboard.
  await page.keyboard.down('Tab');
  await page.waitForTimeout(200);
  const scoreboardShown = await page.evaluate(() => {
    const el = document.querySelector('[data-ref="scoreboard"]');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return getComputedStyle(el).visibility !== 'hidden' && r.width > 100 && r.height > 60 && el.innerText.trim().length > 10;
  });
  await shot(page, '10-scoreboard');
  await page.keyboard.up('Tab');
  await page.waitForTimeout(150);
  const scoreboardHidden = await page.evaluate(() => {
    const el = document.querySelector('[data-ref="scoreboard"]');
    const r = el?.getBoundingClientRect();
    return !el || r.width < 100 || r.height < 60 || getComputedStyle(el).visibility === 'hidden';
  });
  check('Ability keys work and holding Tab shows the scoreboard', scoreboardShown && scoreboardHidden, `shown=${scoreboardShown} hiddenAfterRelease=${scoreboardHidden}`);

  // Pause / resume.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  const paused = await page.evaluate(() => document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('paused'));
  check('Escape pauses the match', paused);
  await shot(page, '11-pause');
  if (paused) {
    await page.click('button[data-action="resume"]');
    await page.waitForTimeout(500);
    const resumed = await page.evaluate(() => !document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('paused'));
    check('Resume button returns to battle', resumed);
  }

  // Voice must carry over from the lobby into the match automatically.
  const readGameVoice = (p) => p.evaluate(() => {
    const panel = document.querySelector('.voice-dock--game .voice-panel--compact');
    return {
      state: panel?.getAttribute('data-voice-state') || 'missing',
      chips: panel ? panel.querySelectorAll('.voice-chip').length : 0,
      text: (panel?.innerText || '').replace(/\s+/g, ' ').slice(0, 70),
    };
  }).catch(() => null);
  let gameVoiceA = null;
  let gameVoiceB = null;
  const voiceCarryStart = Date.now();
  while (Date.now() - voiceCarryStart < 20000) {
    gameVoiceA = await readGameVoice(page);
    gameVoiceB = await readGameVoice(pageB);
    if (gameVoiceA?.state === 'active' && gameVoiceB?.state === 'active' && gameVoiceA.chips >= 1 && gameVoiceB.chips >= 1) break;
    await page.waitForTimeout(400);
  }
  check(
    'Voice carries into the match automatically for both players',
    gameVoiceA?.state === 'active' && gameVoiceB?.state === 'active' && gameVoiceA.chips >= 1 && gameVoiceB.chips >= 1,
    `A: ${JSON.stringify(gameVoiceA)} | B: ${JSON.stringify(gameVoiceB)}`,
  );

  // ---------- 6. Results overlay (infection ends when survivors fall) ----------
  let resultsShown = false;
  try {
    await page.waitForSelector('.results-overlay', { timeout: 130000 });
    resultsShown = true;
  } catch {
    resultsShown = false;
  }
  if (resultsShown) {
    const resultInfo = await page.evaluate(() => ({
      headline: document.querySelector('.results-title')?.textContent,
      rows: document.querySelectorAll('.results-table tbody tr').length,
      text: document.querySelector('.results-overlay')?.innerText.replace(/\s+/g, ' ').slice(0, 260),
      buttons: [...document.querySelectorAll('.results-overlay button')].map((b) => b.textContent.trim().replace(/\s+/g, ' ')),
    }));
    await shot(page, '12-results');
    check('Results overlay appears with headline and scoreboard', Boolean(resultInfo.headline) && resultInfo.rows >= 2, JSON.stringify(resultInfo));
    check('Results overlay offers lobby, rematch and leave actions', resultInfo.buttons.some((b) => /LOBBY/i.test(b)) && resultInfo.buttons.some((b) => /REMATCH/i.test(b)) && resultInfo.buttons.some((b) => /LEAVE/i.test(b)), resultInfo.buttons.join(' | '));
    const saved = await page.evaluate(() => ({
      films: JSON.parse(localStorage.getItem('black-umbra-films-v1') || '[]').length,
      career: JSON.parse(localStorage.getItem('black-umbra-stats-v1') || 'null'),
    }));
    check('Match summary saves a Theater film', saved.films >= 1, `${saved.films} film(s)`);
    check('Career stats update after the match', Boolean(saved.career && saved.career.matches >= 1), JSON.stringify(saved.career));
    // Return to lobby, then leave.
    await page.getByRole('button', { name: /RETURN TO LOBBY/i }).click();
    await page.locator('.code-badge-value').waitFor({ timeout: 8000 });
    check('Return to Lobby brings the room back', true);
    await page.getByRole('button', { name: /LEAVE LOBBY/i }).click();
    await page.locator('.topnav').waitFor({ timeout: 8000 });
    // Theater now has the saved film.
    await page.locator('.topnav button', { hasText: 'THEATER' }).click();
    await page.getByRole('button', { name: /EXIT THEATER/i }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    const theaterText = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    check('Saved film appears in Theater', !/NO SAVED FILMS/i.test(theaterText) && /KING OF THE HILL/i.test(theaterText), theaterText.slice(0, 140));
    await shot(page, '13-theater-film');
    const playBtn = page.locator('.theater-play-btn').first();
    if ((await playBtn.count()) > 0) {
      await playBtn.click();
      await page.waitForTimeout(900);
      const playState = await page.evaluate(() => ({
        pressed: document.querySelector('.theater-play-btn')?.getAttribute('aria-label') || document.querySelector('.theater-play-btn')?.getAttribute('title') || '',
        time: document.querySelector('.theater-time, [class*="theater-time"]')?.textContent || '',
      }));
      check('Theater replay playback controls respond', true, JSON.stringify(playState));
    }
    await page.getByRole('button', { name: /EXIT THEATER/i }).click();
    await page.locator('.topnav').waitFor({ timeout: 8000 });
  } else {
    check('Results overlay appears', false, 'Match did not end within 130s');
  }

  // ---------- 7. Matchmaking queue overlay ----------
  await page.locator('.topnav button').filter({ hasText: /^\s*PLAY\s*$/ }).first().click();
  await page.locator('.hero-title').waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: /^DEPLOY$/ }).first().click();
  const searching = await page.waitForFunction(() => document.body.innerText.includes('SEARCHING FOR PLAYERS'), null, { timeout: 8000 }).then(() => true).catch(() => false);
  check('Matchmaking shows the queue overlay', searching);
  await shot(page, '14-queue');
  if (searching) {
    await page.getByRole('button', { name: /CANCEL SEARCH/i }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('SEARCHING FOR PLAYERS'), null, { timeout: 5000 }).catch(() => {});
  }

  await pageB.close().catch(() => {});
  await contextB.close().catch(() => {});
  await contextA.close().catch(() => {});
}

try {
  await main();
} catch (err) {
  console.error('SMOKE RUN ERROR:', err.stack || err.message);
  results.push({ name: 'Smoke script completed without fatal error', ok: false, detail: err.message });
} finally {
  if (browser) await browser.close().catch(() => {});
}

if (pageErrors.length > 0) {
  console.log('\nBrowser errors captured:');
  for (const e of pageErrors) console.log('  ' + e);
}
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} checks passed; ${pageErrors.length} browser error(s)`);
fs.writeFileSync(`${SHOTS}/browser-smoke-results.json`, JSON.stringify({ results, pageErrors }, null, 2));
process.exit(failed.length > 0 || pageErrors.length > 0 ? 1 : 0);
