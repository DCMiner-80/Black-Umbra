// Browser audio QA for BLACK UMBRA.
// Verifies that the procedural WebAudio sound system actually reaches a running
// AudioContext in both pointer-lock and free-cursor (fallback) play, under a
// strict autoplay policy that requires real user gestures.
//
// Usage: node scripts/browser-audio.mjs   (BASE_URL defaults to http://127.0.0.1:3010)
import { chromium } from 'playwright';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3010';
const HEADLESS = process.env.HEADFUL !== '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let browser = null;

function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function waitFor(pred, timeoutMs, intervalMs = 100) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await pred();
      if (v) return { ok: true, elapsed: Date.now() - start, value: v };
    } catch {
      // Keep polling while the page transitions.
    }
    await sleep(intervalMs);
  }
  return { ok: false, elapsed: Date.now() - start, value: null };
}

function makeInitScript() {
  return ({ blockPointerLock, traceAudio }) => {
    try {
      const key = 'black-umbra-settings-v1';
      const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
      window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: 'low', showFps: false }));
    } catch {
      // Ignore storage errors.
    }

    // Minimal WebSocket probe for match phase / local player state.
    const NativeSocket = window.WebSocket;
    window.__buAudioProbe = {
      phase: null,
      me: null,
      snapshots: 0,
    };
    class ProbeSocket extends NativeSocket {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', (event) => {
          try {
            if (typeof event.data !== 'string') return;
            const msg = JSON.parse(event.data);
            if (msg.type !== 'snapshot' || !msg.snapshot) return;
            const s = msg.snapshot;
            const p = window.__buAudioProbe;
            p.snapshots++;
            p.phase = s.phase ?? null;
            p.me = Array.isArray(s.players) ? (s.players.find((x) => x.id === s.youId) ?? null) : null;
          } catch {
            // Ignore malformed frames.
          }
        });
      }
    }
    Object.defineProperty(window, 'WebSocket', { value: ProbeSocket, configurable: true, writable: true });

    window.__audioProbe = {
      contexts: [],
      resumeCalls: [],
      oscillatorCount: 0,
      bufferSourceCount: 0,
      ensureGestureLog: [],
      error: null,
      outputPeak: 0,
      outputRms: 0,
      outputTap: false,
      outputNan: 0,
      maxOutputPeak: 0,
      nanParams: [],
      badValueSets: [],
      nanEvents: [],
      traceNodes: [],
      traceEdges: [],
      nanNodes: [],
      nanSeen: {},
      refreshOutputPeak() {
        this.outputPeak = 0;
        this.outputNan = 0;
      },
    };

    // Tap the final output with an AnalyserNode so we can prove real signal
    // (not just scheduled nodes) reaches ctx.destination.
    const nativeConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function probeConnect(dest, ...rest) {
      try {
        const ctx = this.context;
        if (dest === ctx?.destination && ctx) {
          if (!ctx.__probeAnalyser) {
            const an = ctx.createAnalyser();
            an.fftSize = 2048;
            an.smoothingTimeConstant = 0;
            nativeConnect.call(an, ctx.destination);
            ctx.__probeAnalyser = an;
            window.__audioProbe.outputTap = true;
          }
          return nativeConnect.call(this, ctx.__probeAnalyser, ...rest);
        }
        // Optional deep trace (TRACE_AUDIO=1): tap every connection to find which
        // node introduces non-finite samples.
        if (traceAudio && dest instanceof AudioNode && ctx && this.__traceSource) {
          if (this.__nodeId && dest.__nodeId) {
            window.__audioProbe.traceEdges.push({ f: this.__nodeId, fk: this.__nodeKind, t: dest.__nodeId, tk: dest.__nodeKind });
          }
          if (!this.__traceAn) {
            const an = ctx.createAnalyser();
            an.fftSize = 512;
            an.smoothingTimeConstant = 0;
            this.__traceAn = an;
            window.__audioProbe.traceNodes.push({ id: this.__nodeId, kind: this.__nodeKind, stack: this.__nodeStack, an, ctx });
            nativeConnect.call(this, an);
          }
        }
      } catch {
        // Fall through to the native connection.
      }
      return nativeConnect.call(this, dest, ...rest);
    };
    window.addEventListener('load', () => {
      const buf = new Float32Array(2048);
      window.setInterval(() => {
        const p = window.__audioProbe;
        // Deep trace: find the first audio nodes that emit non-finite samples.
        for (const tn of p.traceNodes) {
          if (p.nanNodes.length >= 24 || tn.ctx.state !== 'running') continue;
          try {
            const tb = new Float32Array(tn.an.fftSize);
            tn.an.getFloatTimeDomainData(tb);
            let nans = 0;
            let peak = 0;
            for (let i = 0; i < tb.length; i++) {
              if (!Number.isFinite(tb[i])) nans++;
              else peak = Math.max(peak, Math.abs(tb[i]));
            }
            if (nans > 0) {
              const key = `${tn.id}@${Math.round(tn.ctx.currentTime * 10)}`;
              if (!p.nanSeen[key]) {
                p.nanSeen[key] = true;
                p.nanNodes.push({ id: tn.id, kind: tn.kind, nans, peak: Number(peak.toFixed(4)), ctxTime: Number(tn.ctx.currentTime.toFixed(3)), stack: tn.stack });
              }
            }
          } catch {
            // Ignore.
          }
        }
        for (const rec of p.contexts) {
          const an = rec.ctx?.__probeAnalyser;
          if (!an || rec.ctx.state !== 'running') continue;
          try {
            an.getFloatTimeDomainData(buf);
            let peak = 0;
            let sum = 0;
            let nan = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = buf[i];
              if (!Number.isFinite(v)) {
                nan++;
                continue;
              }
              const a = Math.abs(v);
              if (a > peak) peak = a;
              sum += v * v;
            }
            if (nan > p.outputNan) p.outputNan = nan;
            if (nan > 0 && p.nanEvents.length < 8) {
              p.nanEvents.push({ t: Date.now(), nan, ctxTime: Number(rec.ctx.currentTime.toFixed(3)), osc: p.oscillatorCount, noise: p.bufferSourceCount, state: rec.ctx.state, peak: Number(peak.toFixed(4)) });
            }
            if (peak > p.outputPeak) p.outputPeak = peak;
            if (peak > p.maxOutputPeak) p.maxOutputPeak = peak;
            if (nan === 0) p.outputRms = Math.sqrt(sum / buf.length);
          } catch {
            // Ignore analyser errors.
          }
        }
      }, 40);
    });

    if (blockPointerLock) {
      // Simulate an embedded frame / browser that rejects pointer lock. This
      // forces the engine into its free-cursor fallback path.
      HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockBlocked() {
        return Promise.reject(new DOMException('Pointer lock blocked for audio QA', 'NotAllowedError'));
      };
    }

    // Catch any non-finite value written into an AudioParam (that poisons the WebAudio graph).
    for (const method of ['setValueAtTime', 'setTargetAtTime', 'exponentialRampToValueAtTime', 'linearRampToValueAtTime']) {
      const orig = AudioParam.prototype[method];
      if (typeof orig !== 'function') continue;
      AudioParam.prototype[method] = function probeParam(v, ...rest) {
        if (!Number.isFinite(v)) {
          const p = window.__audioProbe;
          if (p && p.nanParams.length < 12) {
            p.nanParams.push({ method, value: String(v), stack: new Error().stack?.split('\n').slice(1, 7).join(' | ') ?? '' });
          }
        }
        return orig.call(this, v, ...rest);
      };
    }
    try {
      const desc = Object.getOwnPropertyDescriptor(AudioParam.prototype, 'value');
      if (desc?.set) {
        Object.defineProperty(AudioParam.prototype, 'value', {
          configurable: true,
          get: desc.get,
          set(v) {
            if (!Number.isFinite(v)) {
              const p = window.__audioProbe;
              if (p && p.badValueSets.length < 12) {
                p.badValueSets.push({ value: String(v), stack: new Error().stack?.split('\n').slice(1, 7).join(' | ') ?? '' });
              }
            }
            return desc.set.call(this, v);
          },
        });
      }
    } catch {
      // Ignore if value is not interceptable.
    }

    const Native = window.AudioContext || window.webkitAudioContext;
    if (!Native) return;
    if (traceAudio) {
      let nodeSeq = 0;
      for (const method of ['createGain', 'createOscillator', 'createBiquadFilter', 'createBufferSource', 'createConvolver', 'createDynamicsCompressor', 'createStereoPanner', 'createAnalyser', 'createConstantSource', 'createDelay', 'createWaveShaper']) {
        const orig = Native.prototype[method];
        if (typeof orig !== 'function') continue;
        Native.prototype[method] = function tracedCreate(...args) {
          const node = orig.apply(this, args);
          try {
            node.__nodeId = ++nodeSeq;
            node.__nodeKind = method.replace('create', '');
            node.__nodeStack = new Error().stack?.split('\n').slice(2, 7).join(' | ') ?? '';
            node.__traceSource = true;
          } catch {
            // Ignore.
          }
          return node;
        };
      }
    }
    const nativeResume = Native.prototype.resume;
    const nativeCreateOscillator = Native.prototype.createOscillator;
    const nativeCreateBufferSource = Native.prototype.createBufferSource;

    class ProbeAudioContext extends Native {
      constructor(...args) {
        super(...args);
        const rec = { ctx: this, stateAtCreate: this.state, stateChanges: [this.state], createdAt: Date.now() };
        window.__audioProbe.contexts.push(rec);
        this.__audioRec = rec;
        try {
          this.addEventListener('statechange', () => {
            rec.stateChanges.push(this.state);
          });
        } catch {
          // Ignore.
        }
      }
      resume() {
        window.__audioProbe.resumeCalls.push({
          t: Date.now(),
          state: this.state,
          active: navigator.userActivation ? navigator.userActivation.isActive : null,
          trustedEvent: window.__buLastTrustedGesture || null,
        });
        return nativeResume.call(this);
      }
      createOscillator() {
        window.__audioProbe.oscillatorCount++;
        return nativeCreateOscillator.call(this);
      }
      createBufferSource() {
        window.__audioProbe.bufferSourceCount++;
        return nativeCreateBufferSource.call(this);
      }
    }
    Object.defineProperty(window, 'AudioContext', { value: ProbeAudioContext, configurable: true, writable: true });
    if (window.webkitAudioContext) {
      Object.defineProperty(window, 'webkitAudioContext', { value: ProbeAudioContext, configurable: true, writable: true });
    }

    // Record whether audio-touching events are genuine (trusted) user gestures.
    for (const type of ['pointerdown', 'mousedown', 'click', 'keydown', 'touchstart']) {
      window.addEventListener(type, (e) => {
        window.__buLastTrustedGesture = `${type}:${e.isTrusted ? 'trusted' : 'synthetic'}`;
      }, true);
    }
  };
}

async function audioSnapshot(page) {
  return page.evaluate(() => {
    const p = window.__audioProbe || { contexts: [] };
    const rec = p.contexts[p.contexts.length - 1] || null;
    const ctx = rec?.ctx || null;
    return {
      contextCount: p.contexts.length,
      state: ctx ? ctx.state : null,
      stateAtCreate: rec ? rec.stateAtCreate : null,
      stateChanges: rec ? [...rec.stateChanges] : [],
      currentTime: ctx ? Number(ctx.currentTime.toFixed(3)) : null,
      sampleRate: ctx ? ctx.sampleRate : null,
      oscillators: p.oscillatorCount,
      bufferSources: p.bufferSourceCount,
      resumeCalls: p.resumeCalls ? p.resumeCalls.map((r) => ({ ...r })) : [],
      outputPeak: p.outputPeak ?? 0,
      maxOutputPeak: p.maxOutputPeak ?? 0,
      outputNan: p.outputNan ?? 0,
      nanParams: p.nanParams ? p.nanParams.map((x) => ({ ...x })) : [],
      badValueSets: p.badValueSets ? p.badValueSets.map((x) => ({ ...x })) : [],
      nanEvents: p.nanEvents ? p.nanEvents.map((x) => ({ ...x })) : [],
      nanNodes: p.nanNodes ? p.nanNodes.map((x) => ({ ...x })) : [],
      nanInputs: (() => {
        if (!p.nanNodes || !p.traceEdges) return [];
        const ids = new Set(p.nanNodes.map((n) => n.id));
        return p.traceEdges.filter((e) => ids.has(e.t)).slice(0, 40);
      })(),
      outputRms: p.outputRms ?? 0,
      outputTap: Boolean(p.outputTap),
      phase: window.__buAudioProbe?.phase ?? null,
      me: window.__buAudioProbe?.me ? { alive: window.__buAudioProbe.me.alive, x: window.__buAudioProbe.me.x, z: window.__buAudioProbe.me.z } : null,
      locked: Boolean(document.pointerLockElement),
      hudClass: document.querySelector('.bu-game-root > .bu-hud')?.className ?? '',
      lastGesture: window.__buLastTrustedGesture || null,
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
    await sleep(260);
  }
}

async function enterMatch(page, label) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });

  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
  await page.locator('input[placeholder="Name your lobby"]').fill(`Audio QA ${label}`);
  const modeSelect = page.locator('label.field').filter({ hasText: 'Game Mode' }).locator('select');
  if (await modeSelect.count()) await modeSelect.selectOption('slayer').catch(() => {});
  await page.locator('label.field').filter({ hasText: 'Arena' }).locator('select').selectOption('citadel_nine');
  const diffSelect = page.locator('label.field').filter({ hasText: 'Bot Difficulty' }).locator('select');
  if (await diffSelect.count()) await diffSelect.selectOption('recruit').catch(() => {});
  await page.getByRole('button', { name: /CREATE LOBBY/i }).click();
  await page.locator('.code-badge-value').waitFor({ timeout: 10000 });
  await removeAllBots(page);
  await page.getByRole('button', { name: /START MATCH/i }).click();
  await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });

  // Real (trusted) click on ENTER BATTLE, like a player.
  await page.locator('button[data-action="enter"]').click({ timeout: 8000 });
  await page.waitForSelector('canvas.bu-canvas', { timeout: 30000 });

  const play = await waitFor(async () => {
    const p = await audioSnapshot(page);
    return p.phase === 'playing' && p.me ? p : null;
  }, 30000, 150);
  if (!play.ok) throw new Error(`match never reached playing phase (${label})`);
  await sleep(350);
  return audioSnapshot(page);
}

async function driveInputAndMeasure(page, label) {
  await page.evaluate(() => { window.__audioProbe?.refreshOutputPeak?.(); });
  await sleep(600);
  const before = await audioSnapshot(page);
  // Exercise real keyboard + mouse gestures and gameplay sounds. Software WebGL
  // renders slowly, so hold movement long enough for prediction to cross a stride.
  await page.keyboard.down('KeyW');
  await sleep(3200);
  await page.mouse.down();
  await sleep(500);
  await page.mouse.up();
  await page.keyboard.up('KeyW');
  await sleep(1200);
  const after = await audioSnapshot(page);
  const running = after.state === 'running';
  const grewNodes = after.oscillators + after.bufferSources > before.oscillators + before.bufferSources;
  const signal = after.outputPeak > 0.0002;
  const moved = Boolean(before.me && after.me && (Math.abs(after.me.x - before.me.x) + Math.abs(after.me.z - before.me.z) > 0.05));
  check(`${label}: AudioContext is running after real gestures`, running, JSON.stringify({
    state: after.state,
    stateAtCreate: after.stateAtCreate,
    stateChanges: after.stateChanges,
    currentTime: after.currentTime,
    resumeCalls: after.resumeCalls,
    lastGesture: after.lastGesture,
    locked: after.locked,
    hudClass: after.hudClass,
  }));
  check(`${label}: audio nodes are scheduled while playing`, grewNodes, `osc ${before.oscillators}->${after.oscillators}, noise ${before.bufferSources}->${after.bufferSources}`);
  check(`${label}: audible signal reaches ctx.destination`, signal, `outputPeak=${after.maxOutputPeak.toFixed(5)} windowPeak=${after.outputPeak.toFixed(5)} rms=${after.outputRms.toFixed(5)} nan=${after.outputNan} tap=${after.outputTap}`);
  const noNan = after.outputNan === 0 && after.nanParams.length === 0 && after.badValueSets.length === 0;
  check(`${label}: audio graph stays finite (no NaN poisoning)`, noNan, noNan ? '' : JSON.stringify({ outputNan: after.outputNan, nanParams: after.nanParams, badValueSets: after.badValueSets, nanNodes: after.nanNodes.slice(0, 12), nanInputs: after.nanInputs.slice(0, 20) }));
  check(`${label}: Keyboard input reached the match`, moved, `me (${before.me?.x?.toFixed(2)},${before.me?.z?.toFixed(2)}) -> (${after.me?.x?.toFixed(2)},${after.me?.z?.toFixed(2)})`);
  if (running) {
    const tAdvanced = after.currentTime !== null && after.currentTime > 0.2;
    check(`${label}: Audio clock advances (audible render path)`, tAdvanced, `currentTime=${after.currentTime}`);
  }
  return { before, after };
}

async function runScenario(name, { blockPointerLock }) {
  const context = await browser.newContext({ viewport: { width: 1024, height: 640 } });
  await context.addInitScript(makeInitScript(), { blockPointerLock, traceAudio: process.env.TRACE_AUDIO === '1' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err?.message || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().toLowerCase().includes('favicon')) errors.push(msg.text());
  });
  try {
    const enter = await enterMatch(page, name);
    check(`${name}: ENTER creates an AudioContext`, enter.contextCount >= 1, `contexts=${enter.contextCount}, stateAtCreate=${enter.stateAtCreate}`);
    const measured = await driveInputAndMeasure(page, name);
    if (blockPointerLock) {
      check('fallback: pointer lock stayed rejected (free-cursor path exercised)', measured.after.locked === false, `locked=${measured.after.locked}`);
    } else {
      check('pointer-lock: pointer lock engaged', measured.after.locked === true, `locked=${measured.after.locked}`);
    }
  } catch (err) {
    check(`${name}: flow completed`, false, `${err?.message || err}; errors=${errors.slice(-3).join(' | ')}`);
  } finally {
    await context.close().catch(() => {});
  }
}

async function main() {
  browser = await chromium.launch({
    headless: HEADLESS,
    args: [
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      // Strict policy: audio must be unlocked by real user gestures.
      '--autoplay-policy=document-user-activation-required',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
    ],
  });
  console.log(`INFO  audio QA against ${BASE_URL} (strict autoplay policy)`);
  await runScenario('pointer-lock', { blockPointerLock: false });
  await runScenario('fallback', { blockPointerLock: true });
  await browser.close();
  browser = null;
  const failed = results.filter((r) => !r.ok);
  console.log(`\nSUMMARY  ${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error('FATAL', err);
  process.exitCode = 1;
  try {
    await browser?.close();
  } catch {
    // Ignore.
  }
});
