// Repeatable GPU/CPU performance benchmark for BLACK UMBRA.
// Usage: node scripts/browser-perf.mjs
// Env: PERF_QUALITY=low|medium|high|ultra, PERF_VIEWPORT=1280x720, PERF_BOTS=0,
//      PERF_IDLE_MS=6000, PERF_ACTION_MS=8000, PERF_WARMUP_MS=3000, PERF_PORT=3011
// Starts its own temporary server on a free port (never port 3010), runs a zero-bot
// Slayer match on Umbra Basin, and saves JSON under screenshots/perf/.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const QUALITY = (process.env.PERF_QUALITY || 'low').toLowerCase();
const BOTS = Math.max(0, Number(process.env.PERF_BOTS || 0));
const IDLE_MS = Math.max(2000, Number(process.env.PERF_IDLE_MS || 6000));
const ACTION_MS = Math.max(2000, Number(process.env.PERF_ACTION_MS || 8000));
const WARMUP_MS = Math.max(500, Number(process.env.PERF_WARMUP_MS || 3000));
const [vwRaw, vhRaw] = (process.env.PERF_VIEWPORT || '1280x720').split('x');
const VIEWPORT = { width: Math.max(320, Number(vwRaw) || 1280), height: Math.max(240, Number(vhRaw) || 720) };
const OUT_DIR = process.env.PERF_OUT_DIR || path.join('screenshots', 'perf');
const ALLOWED_QUALITIES = new Set(['low', 'medium', 'high', 'ultra']);
if (!ALLOWED_QUALITIES.has(QUALITY)) throw new Error(`PERF_QUALITY must be low, medium, high or ultra (got ${QUALITY})`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (n, places = 2) => (Number.isFinite(n) ? Number(n.toFixed(places)) : null);

let browser = null;
let serverProc = null;
let serverPort = null;
let baseUrl = '';
let serverStderr = '';
let serverStdout = '';
let serverPid = null;
const CHROME_NAMES = 'chrome-headless-shell,chrome,headless_shell,chromium';

function powershell(script, timeoutMs = 12000) {
  const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

function getHardwareInfo() {
  const script = [
    '$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors;',
    '$gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object { @{ name=$_.Name; driver=$_.DriverVersion } });',
    '@{ cpu=$cpu; gpus=$gpu; os=[System.Environment]::OSVersion.VersionString; totalRamGB=[math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory/1GB,1) } | ConvertTo-Json -Depth 4 -Compress',
  ].join(' ');
  const res = powershell(script);
  if (!res.ok) return { error: res.stderr.slice(0, 200) };
  try { return JSON.parse(res.stdout); } catch { return { error: 'parse failed' }; }
}

function chromeProcessMap() {
  const script = `Get-Process -Name ${CHROME_NAMES} -ErrorAction SilentlyContinue | ForEach-Object { @{ id=$_.Id; cpu=[double]$_.CPU } } | ConvertTo-Json -Compress`;
  const res = powershell(script);
  if (!res.ok || !res.stdout) return {};
  try {
    const parsed = JSON.parse(res.stdout);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const map = {};
    for (const item of list) if (item && Number.isFinite(item.id)) map[String(item.id)] = Number(item.cpu) || 0;
    return map;
  } catch {
    return {};
  }
}

function getListenerPid(port) {
  const res = powershell(`@(Get-NetTCPConnection -LocalPort ${Number(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess) | Select-Object -First 1`);
  const pid = Number(res.stdout.trim());
  return Number.isFinite(pid) && pid > 0 ? pid : null;
}

function cpuSnapshot() {
  const pid = serverPid;
  const script = [
    `$chrome = @(Get-Process -Name ${CHROME_NAMES} -ErrorAction SilentlyContinue | ForEach-Object { @{ id=$_.Id; cpu=[double]$_.CPU } });`,
    pid ? `$listener = ${Number(pid)}; $server = [double](Get-Process -Id ${Number(pid)} -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty CPU);` : '$listener = $null; $server = 0;',
    '@{ chrome=$chrome; serverPid=$listener; serverCpu=$server; at=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() } | ConvertTo-Json -Depth 4 -Compress',
  ].join(' ');
  const res = powershell(script);
  if (!res.ok || !res.stdout) return { chrome: {}, serverPid: pid, serverCpu: 0, at: Date.now() };
  try {
    const parsed = JSON.parse(res.stdout);
    let chromeList = parsed.chrome || [];
    if (!Array.isArray(chromeList)) chromeList = [chromeList];
    const map = {};
    for (const item of chromeList) if (item && Number.isFinite(item.id)) map[String(item.id)] = Number(item.cpu) || 0;
    return { chrome: map, serverPid: parsed.serverPid ?? pid, serverCpu: Number(parsed.serverCpu) || 0, at: Number(parsed.at) || Date.now() };
  } catch {
    return { chrome: {}, serverPid: pid, serverCpu: 0, at: Date.now() };
  }
}

function cpuDelta(start, end, preexistingChrome) {
  let browserSeconds = 0;
  for (const [pid, cpuEnd] of Object.entries(end.chrome)) {
    if (preexistingChrome && Object.prototype.hasOwnProperty.call(preexistingChrome, pid)) continue;
    const cpuStart = Object.prototype.hasOwnProperty.call(start.chrome, pid) ? start.chrome[pid] : 0;
    browserSeconds += Math.max(0, cpuEnd - cpuStart);
  }
  const sameServer = start.serverPid && end.serverPid && String(start.serverPid) === String(end.serverPid);
  const serverSeconds = sameServer ? Math.max(0, end.serverCpu - start.serverCpu) : 0;
  const wallSeconds = Math.max(0.001, (end.at - start.at) / 1000);
  return {
    wallSeconds: round(wallSeconds, 2),
    webglProcessCpuSeconds: round(browserSeconds, 2),
    serverCpuSeconds: round(serverSeconds, 2),
    totalCpuSeconds: round(browserSeconds + serverSeconds, 2),
    avgCpuCores: round((browserSeconds + serverSeconds) / wallSeconds, 2),
    browserProcessCount: Object.keys(end.chrome).filter((pid) => !preexistingChrome || !Object.prototype.hasOwnProperty.call(preexistingChrome, pid)).length,
    serverPid: end.serverPid ?? null,
  };
}

async function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolve(true)));
  });
}

async function ephemeralPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

async function choosePort() {
  const preferred = Number(process.env.PERF_PORT || 3011);
  if (preferred === 3010) throw new Error('PERF_PORT must not be 3010 (the user server)');
  if (Number.isInteger(preferred) && preferred > 1024 && await isPortFree(preferred)) return preferred;
  return ephemeralPort();
}

async function startTempServer() {
  serverPort = await choosePort();
  const tsxCli = path.join(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const env = { ...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(serverPort) };
  // This benchmark never sends a developer key. Unset the env key; the server may
  // still load a gitignored .env.local, which does not affect the benchmark client.
  delete env.DEVELOPER_MODE_KEY;
  serverProc = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
    cwd: process.cwd(),
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
  serverProc.stdout?.on('data', (d) => { serverStdout += String(d); });
  serverProc.stderr?.on('data', (d) => { serverStderr += String(d); });
  serverProc.on('error', (err) => { serverStderr += String(err); });
  baseUrl = `http://127.0.0.1:${serverPort}`;
  for (let i = 0; i < 100; i++) {
    if (serverProc.exitCode !== null) throw new Error(`temp server exited early (${serverProc.exitCode}): ${serverStderr.slice(0, 400)}`);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        serverPid = getListenerPid(serverPort);
        return baseUrl;
      }
    } catch {
      // Keep polling until the temp server listens.
    }
    await sleep(150);
  }
  throw new Error(`temp server did not become ready on port ${serverPort}: ${serverStderr.slice(0, 400)}`);
}

async function stopTempServer() {
  // Only ever clean up the temp server port chosen by this script; never port 3010.
  if (serverPort && serverPort !== 3010) {
    powershell(`$c = Get-NetTCPConnection -LocalPort ${Number(serverPort)} -State Listen -ErrorAction SilentlyContinue; foreach ($x in $c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId = $($x.OwningProcess)" -ErrorAction SilentlyContinue; if ($p -and $p.CommandLine -match 'server[\\\\/]index\\.ts') { Stop-Process -Id $x.OwningProcess -Force -ErrorAction SilentlyContinue } }`, 6000);
  }
  if (serverProc && serverProc.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(serverProc.pid), '/T', '/F'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    } else {
      try { process.kill(-serverProc.pid, 'SIGTERM'); } catch { try { serverProc.kill('SIGTERM'); } catch { /* ignore */ } }
    }
    serverProc = null;
  }
}

function frameStats(deltas, drawDeltas, triDeltas) {
  const d = deltas.filter((v) => Number.isFinite(v) && v > 0);
  if (d.length === 0) {
    return { frames: 0, avgFps: 0, medianMs: null, p95Ms: null, p99Ms: null, maxMs: null };
  }
  const sorted = [...d].sort((a, b) => a - b);
  const sum = d.reduce((a, b) => a + b, 0);
  const avg = sum / d.length;
  const pick = (arr, q) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor((arr.length - 1) * q)))];
  const sd = [...drawDeltas].filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const st = [...triDeltas].filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  const avgOf = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
  return {
    frames: d.length,
    durationMs: round(sum, 1),
    avgFps: round(1000 / avg, 2),
    avgFrameMs: round(avg, 2),
    medianMs: round(pick(sorted, 0.5), 2),
    p95Ms: round(pick(sorted, 0.95), 2),
    p99Ms: round(pick(sorted, 0.99), 2),
    maxMs: round(sorted[sorted.length - 1], 2),
    minMs: round(sorted[0], 2),
    framesOver33ms: d.filter((v) => v > 33.4).length,
    framesOver50ms: d.filter((v) => v > 50).length,
    framesOver100ms: d.filter((v) => v > 100).length,
    stallsOver250ms: d.filter((v) => v > 250).length,
    drawCallsPerFrameAvg: round(avgOf(sd), 1),
    drawCallsPerFrameP95: round(sd.length ? pick(sd, 0.95) : 0, 1),
    trianglesPerFrameAvg: Math.round(avgOf(st)),
    trianglesPerFrameP95: Math.round(st.length ? pick(st, 0.95) : 0),
  };
}

async function runPhase(page, durationMs, label) {
  const before = await page.evaluate(() => ({
    snapshots: window.__buProbe?.snapshots ?? 0,
    heap: performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null,
  }));
  const result = await page.evaluate(async (ms) => {
    const perf = window.__buPerf;
    return await new Promise((resolve) => {
      const deltas = [];
      const drawDeltas = [];
      const triDeltas = [];
      let start = 0;
      let last = 0;
      let lastCalls = perf.gl.drawCalls;
      let lastTris = perf.gl.triangles;
      function tick(now) {
        if (!start) {
          start = now;
          last = now;
          lastCalls = perf.gl.drawCalls;
          lastTris = perf.gl.triangles;
        } else {
          deltas.push(now - last);
          last = now;
          const calls = perf.gl.drawCalls;
          const tris = perf.gl.triangles;
          drawDeltas.push(calls - lastCalls);
          triDeltas.push(tris - lastTris);
          lastCalls = calls;
          lastTris = tris;
        }
        if (now - start < ms) requestAnimationFrame(tick);
        else {
          const end = performance.now();
          const longTasks = perf.longTasks.filter((t) => t.startTime >= start && t.startTime <= end);
          resolve({
            deltas,
            drawDeltas,
            triDeltas,
            longTasks: {
              count: longTasks.length,
              totalMs: Math.round(longTasks.reduce((a, t) => a + t.duration, 0)),
              maxMs: Math.round(longTasks.reduce((a, t) => Math.max(a, t.duration), 0)),
            },
            heap: performance.memory ? {
              usedMB: Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)),
              totalMB: Number((performance.memory.totalJSHeapSize / 1048576).toFixed(2)),
              limitMB: Number((performance.memory.jsHeapSizeLimit / 1048576).toFixed(2)),
            } : null,
            fpsText: document.querySelector('[data-ref="fps"]')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
            endSnapshots: window.__buProbe?.snapshots ?? 0,
            phase: window.__buProbe?.phase ?? null,
          });
        }
      }
      requestAnimationFrame(tick);
    });
  }, durationMs);
  const stats = frameStats(result.deltas, result.drawDeltas, result.triDeltas);
  const elapsedSec = Math.max(0.001, (stats.durationMs || durationMs) / 1000);
  stats.snapshotRateHz = round(Math.max(0, result.endSnapshots - before.snapshots) / elapsedSec, 1);
  stats.longTasks = result.longTasks;
  stats.hudFpsText = result.fpsText;
  stats.heapMB = result.heap;
  stats.phase = result.phase;
  return { stats, raw: result, heapBefore: before.heap };
}

async function enterZeroBotMatch(page, targetBots) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForSelector('.menu-shell', { timeout: 30000 });
  await page.waitForSelector('.footer-conn--on', { timeout: 20000 });
  await page.locator('.topnav button', { hasText: 'CUSTOM GAMES' }).click();
  await page.locator('input[placeholder="Name your lobby"]').waitFor({ timeout: 8000 });
  await page.locator('input[placeholder="Name your lobby"]').fill(`Perf Baseline ${Date.now() % 100000}`);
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

  // Remove lobby bots until the requested count remains (default 0 for a stable render baseline).
  for (let i = 0; i < 20; i++) {
    const headNow = await page.locator('.bot-controls-head b').innerText().catch(() => '0');
    const count = Number((headNow.match(/^(\d+)/) || [0, 0])[1]);
    if (count <= targetBots) break;
    const removeBtn = page.locator('.bot-controls-row button').filter({ hasText: 'Remove Bot' }).first();
    if ((await removeBtn.count()) === 0 || (await removeBtn.isDisabled())) break;
    await removeBtn.click();
    await page.waitForFunction((prev) => {
      const head = document.querySelector('.bot-controls-head b')?.textContent || '0';
      return Number((head.match(/^(\d+)/) || [0, 0])[1]) < prev;
    }, count, { timeout: 3000 }).catch(() => {});
    await sleep(100);
  }
  const botHead = (await page.locator('.bot-controls-head b').innerText().catch(() => '')).replace(/\s+/g, ' ');
  const botsLeft = Number((botHead.match(/^(\d+)/) || [0, 0])[1]);

  await page.getByRole('button', { name: /START MATCH/i }).click();
  await page.waitForSelector('button[data-action="enter"]', { state: 'visible', timeout: 45000 });
  await page.locator('button[data-action="enter"]').click();
  await page.waitForSelector('canvas.bu-canvas', { timeout: 30000 });
  await page.waitForFunction(() => {
    const p = window.__buProbe;
    return Boolean(p && p.phase === 'playing' && p.youId);
  }, null, { timeout: 30000, polling: 100 });

  // Request pointer lock if the headless click path did not hold it; gameplay still runs without it.
  for (let i = 0; i < 12; i++) {
    const locked = await page.evaluate(() => Boolean(document.querySelector('.bu-game-root > .bu-hud')?.classList.contains('locked')));
    if (locked) break;
    await page.locator('canvas.bu-canvas').click({ position: { x: Math.round(VIEWPORT.width / 2), y: Math.round(VIEWPORT.height / 2) }, timeout: 2000 }).catch(() => {});
    await sleep(350);
  }
  return { botsLeft, lobbyBots: botHead };
}

const initScript = () => {
  try {
    const key = 'black-umbra-settings-v1';
    const cur = JSON.parse(window.localStorage.getItem(key) || '{}');
    window.localStorage.setItem(key, JSON.stringify({ ...cur, quality: '__QUALITY__', showFps: true }));
  } catch {
    // Ignore storage errors.
  }

  const perfState = {
    gl: {
      drawCalls: 0,
      triangles: 0,
      drawElementsCalls: 0,
      drawArraysCalls: 0,
      instancedCalls: 0,
      clearCalls: 0,
      created: { buffers: 0, textures: 0, programs: 0, shaders: 0, framebuffers: 0 },
      live: { buffers: 0, textures: 0, programs: 0, shaders: 0, framebuffers: 0 },
    },
    longTasks: [],
  };
  window.__buPerf = perfState;

  const primCount = (mode, count) => {
    if (mode === 4) return count / 3; // TRIANGLES
    if (mode === 5) return Math.max(0, count - 2); // TRIANGLE_STRIP
    if (mode === 6) return Math.max(0, count - 2); // TRIANGLE_FAN
    return 0;
  };
  const wrapDraw = (proto) => {
    if (!proto) return;
    const g = perfState.gl;
    if (typeof proto.drawElements === 'function') {
      const orig = proto.drawElements;
      proto.drawElements = function (mode, count, type, offset) {
        g.drawCalls++;
        g.drawElementsCalls++;
        g.triangles += primCount(mode, count);
        return orig.call(this, mode, count, type, offset);
      };
    }
    if (typeof proto.drawArrays === 'function') {
      const orig = proto.drawArrays;
      proto.drawArrays = function (mode, first, count) {
        g.drawCalls++;
        g.drawArraysCalls++;
        g.triangles += primCount(mode, count);
        return orig.call(this, mode, first, count);
      };
    }
    if (typeof proto.drawElementsInstanced === 'function') {
      const orig = proto.drawElementsInstanced;
      proto.drawElementsInstanced = function (mode, count, type, offset, instanceCount) {
        g.drawCalls++;
        g.instancedCalls++;
        g.triangles += primCount(mode, count) * (instanceCount || 0);
        return orig.call(this, mode, count, type, offset, instanceCount);
      };
    }
    if (typeof proto.drawArraysInstanced === 'function') {
      const orig = proto.drawArraysInstanced;
      proto.drawArraysInstanced = function (mode, first, count, instanceCount) {
        g.drawCalls++;
        g.instancedCalls++;
        g.triangles += primCount(mode, count) * (instanceCount || 0);
        return orig.call(this, mode, first, count, instanceCount);
      };
    }
    if (typeof proto.clear === 'function') {
      const orig = proto.clear;
      proto.clear = function (mask) {
        g.clearCalls++;
        return orig.call(this, mask);
      };
    }
    const pairs = [
      ['createBuffer', 'deleteBuffer', 'buffers'],
      ['createTexture', 'deleteTexture', 'textures'],
      ['createProgram', 'deleteProgram', 'programs'],
      ['createShader', 'deleteShader', 'shaders'],
      ['createFramebuffer', 'deleteFramebuffer', 'framebuffers'],
    ];
    for (const [createName, deleteName, key] of pairs) {
      if (typeof proto[createName] === 'function') {
        const orig = proto[createName];
        proto[createName] = function () {
          const out = orig.apply(this, arguments);
          if (out) { g.created[key]++; g.live[key]++; }
          return out;
        };
      }
      if (typeof proto[deleteName] === 'function') {
        const orig = proto[deleteName];
        proto[deleteName] = function (obj) {
          if (obj) { g.live[key] = Math.max(0, g.live[key] - 1); }
          return orig.call(this, obj);
        };
      }
    }
  };
  try { wrapDraw(window.WebGL2RenderingContext?.prototype); } catch { /* ignore */ }
  try { wrapDraw(window.WebGLRenderingContext?.prototype); } catch { /* ignore */ }

  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (perfState.longTasks.length < 2000) perfState.longTasks.push({ startTime: entry.startTime, duration: entry.duration });
      }
    }).observe({ entryTypes: ['longtask'] });
  } catch {
    // Long task timing is not available in this browser.
  }

  const NativeSocket = window.WebSocket;
  window.__buProbe = { snapshots: 0, phase: null, youId: null };
  class ProbeSocket extends NativeSocket {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', (event) => {
        try {
          if (typeof event.data !== 'string') return;
          const msg = JSON.parse(event.data);
          if (msg.type !== 'snapshot' || !msg.snapshot) return;
          const p = window.__buProbe;
          p.snapshots++;
          p.phase = msg.snapshot.phase ?? null;
          p.youId = msg.snapshot.youId ?? null;
        } catch {
          // Ignore malformed frames.
        }
      });
    }
  }
  Object.defineProperty(window, 'WebSocket', { value: ProbeSocket, configurable: true, writable: true });
};

async function collectWebglInfo(page) {
  return await page.evaluate(() => {
    const canvas = document.querySelector('canvas.bu-canvas');
    const out = {
      canvasCss: canvas ? { width: Math.round(canvas.getBoundingClientRect().width), height: Math.round(canvas.getBoundingClientRect().height) } : null,
      devicePixelRatio: window.devicePixelRatio || 1,
      rendererInfoExposed: false,
      context: null,
      liveObjects: window.__buPerf?.gl.live ?? null,
      createdObjects: window.__buPerf?.gl.created ?? null,
      cumulative: window.__buPerf?.gl ? {
        drawCalls: window.__buPerf.gl.drawCalls,
        triangles: Math.round(window.__buPerf.gl.triangles),
        drawElementsCalls: window.__buPerf.gl.drawElementsCalls,
        drawArraysCalls: window.__buPerf.gl.drawArraysCalls,
        instancedCalls: window.__buPerf.gl.instancedCalls,
        clearCalls: window.__buPerf.gl.clearCalls,
        argumentsNote: 'WebGL draw-call wrapper counters; renderer.info is not exposed by the game.',
      } : null,
    };
    try {
      const gl = canvas ? (canvas.getContext('webgl2') || canvas.getContext('webgl')) : null;
      if (gl) {
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        const vendor = String(ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
        const attrs = gl.getContextAttributes ? gl.getContextAttributes() : null;
        out.context = {
          version: gl instanceof WebGL2RenderingContext ? 'webgl2' : 'webgl1',
          renderer,
          vendor,
          software: /swiftshader|llvmpipe|software|basic render/i.test(`${renderer} ${vendor}`),
          drawingBufferWidth: gl.drawingBufferWidth,
          drawingBufferHeight: gl.drawingBufferHeight,
          antialias: attrs ? Boolean(attrs.antialias) : null,
          alpha: attrs ? Boolean(attrs.alpha) : null,
          maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
          maxRenderbufferSize: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
          maxSamples: gl.getParameter(gl.MAX_SAMPLES),
        };
      } else {
        const testCanvas = document.createElement('canvas');
        const testGl = testCanvas.getContext('webgl2') || testCanvas.getContext('webgl');
        if (testGl) {
          const ext = testGl.getExtension('WEBGL_debug_renderer_info');
          const renderer = String(ext ? testGl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : testGl.getParameter(testGl.RENDERER));
          const vendor = String(ext ? testGl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : testGl.getParameter(testGl.VENDOR));
          out.context = { version: testGl instanceof WebGL2RenderingContext ? 'webgl2' : 'webgl1', renderer, vendor, software: /swiftshader|llvmpipe|software|basic render/i.test(`${renderer} ${vendor}`) };
        }
      }
    } catch (err) {
      out.context = { error: String(err).slice(0, 200) };
    }
    return out;
  });
}

async function main() {
  if (!fs.existsSync(path.join(process.cwd(), 'dist', 'index.html'))) throw new Error('dist/index.html missing; run npm run build first');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const preexistingChrome = chromeProcessMap();
  const hardware = getHardwareInfo();
  const base = await startTempServer();
  console.log(`INFO  temp server ready on ${base} (port ${serverPort})`);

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
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  await context.addInitScript(`(${initScript.toString()})()`.replace('__QUALITY__', QUALITY));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().toLowerCase().includes('favicon')) pageErrors.push(`console: ${msg.text()}`);
  });

  const match = await enterZeroBotMatch(page, BOTS);
  const webgl = await collectWebglInfo(page);
  const gpuKind = webgl.context?.software ? 'software' : 'hardware';
  console.log(`INFO  WebGL: ${webgl.context?.renderer ?? 'unknown'} (${gpuKind}), quality=${QUALITY}, viewport=${VIEWPORT.width}x${VIEWPORT.height}, bots=${match.botsLeft}`);

  // Let the countdown, FIGHT banner and initial effects settle.
  await sleep(WARMUP_MS);

  // CPU snapshot timing starts just before the idle sampling window.
  const idleCpuStart = cpuSnapshot();
  const idle = await runPhase(page, IDLE_MS, 'idle');
  const idleCpuEnd = cpuSnapshot();
  idle.cpu = cpuDelta(idleCpuStart, idleCpuEnd, preexistingChrome);

  // Active phase: walk forward and hold fire to exercise prediction, animation, effects and snapshots.
  const canvasBox = await page.locator('canvas.bu-canvas').boundingBox();
  const center = canvasBox ? { x: Math.round(canvasBox.x + canvasBox.width / 2), y: Math.round(canvasBox.y + canvasBox.height / 2) } : { x: Math.round(VIEWPORT.width / 2), y: Math.round(VIEWPORT.height / 2) };
  await page.mouse.move(center.x, center.y).catch(() => {});
  const actionCpuStart = cpuSnapshot();
  await page.keyboard.down('KeyW');
  await page.mouse.down({ button: 'left' }).catch(() => {});
  const action = await runPhase(page, ACTION_MS, 'action');
  await page.mouse.up({ button: 'left' }).catch(() => {});
  await page.keyboard.up('KeyW').catch(() => {});
  const actionCpuEnd = cpuSnapshot();
  action.cpu = cpuDelta(actionCpuStart, actionCpuEnd, preexistingChrome);

  const combinedDeltas = [...idle.raw.deltas, ...action.raw.deltas];
  const combinedDraws = [...idle.raw.drawDeltas, ...action.raw.drawDeltas];
  const combinedTris = [...idle.raw.triDeltas, ...action.raw.triDeltas];
  const combinedStats = frameStats(combinedDeltas, combinedDraws, combinedTris);
  combinedStats.snapshotRateHz = round(((idle.stats.snapshotRateHz || 0) + (action.stats.snapshotRateHz || 0)) / 2, 1);

  let commit = '';
  try {
    commit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
  } catch { /* ignore */ }

  const result = {
    ok: true,
    timestamp: new Date().toISOString(),
    commit,
    config: {
      baseUrl: base,
      port: serverPort,
      quality: QUALITY,
      viewport: VIEWPORT,
      deviceScaleFactor: 1,
      bots: match.botsLeft,
      lobbyBots: match.lobbyBots,
      warmupMs: WARMUP_MS,
      idleMs: IDLE_MS,
      actionMs: ACTION_MS,
      headless: true,
      flags: 'default browser scripts flags (SwiftShader allowed, ignore GPU blocklist)',
    },
    hardware,
    webgl,
    frames: {
      idle: idle.stats,
      action: action.stats,
      combined: combinedStats,
    },
    cpu: {
      idle: idle.cpu,
      action: action.cpu,
      total: {
        webglProcessCpuSeconds: round((idle.cpu.webglProcessCpuSeconds || 0) + (action.cpu.webglProcessCpuSeconds || 0), 2),
        serverCpuSeconds: round((idle.cpu.serverCpuSeconds || 0) + (action.cpu.serverCpuSeconds || 0), 2),
        totalCpuSeconds: round((idle.cpu.totalCpuSeconds || 0) + (action.cpu.totalCpuSeconds || 0), 2),
        avgCpuCores: round(((idle.cpu.totalCpuSeconds || 0) + (action.cpu.totalCpuSeconds || 0)) / Math.max(0.001, (idle.cpu.wallSeconds || 0) + (action.cpu.wallSeconds || 0)), 2),
      },
    },
    memory: {
      jsHeapAvailable: Boolean(idle.stats.heapMB),
      heapBeforeIdleMB: idle.heapBefore ? round(idle.heapBefore.used / 1048576, 2) : null,
      heapAfterIdleMB: idle.stats.heapMB?.usedMB ?? null,
      heapAfterActionMB: action.stats.heapMB?.usedMB ?? null,
      heapUsedDeltaMB: idle.heapBefore && action.stats.heapMB ? round((action.stats.heapMB.usedMB * 1048576 - idle.heapBefore.used) / 1048576, 2) : null,
      heapLimitMB: action.stats.heapMB?.limitMB ?? null,
    },
    longTasks: {
      idle: idle.stats.longTasks,
      action: action.stats.longTasks,
    },
    network: {
      idleSnapshotHz: idle.stats.snapshotRateHz,
      actionSnapshotHz: action.stats.snapshotRateHz,
      probeNote: 'snapshot counts come from a lightweight WebSocket message probe',
    },
    hudFps: {
      idle: idle.stats.hudFpsText,
      action: action.stats.hudFpsText,
    },
    pageErrors,
    serverStderrTail: serverStderr.trim().split('\n').slice(-3).join(' | '),
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outFile = path.join(OUT_DIR, `perf-${stamp}-${QUALITY}.json`);
  fs.writeFileSync(outFile, JSON.stringify(result, null, 2));
  console.log(`INFO  saved ${outFile}`);

  const short = (s) => `${s.avgFps} fps avg | median ${s.medianMs} ms | p95 ${s.p95Ms} ms | p99 ${s.p99Ms} ms | max ${s.maxMs} ms | ${s.frames} frames | draws/frame ${s.drawCallsPerFrameAvg} | tris/frame ${s.trianglesPerFrameAvg} | snapshots ${s.snapshotRateHz} Hz`;
  console.log(`SUMMARY idle:   ${short(idle.stats)}`);
  console.log(`SUMMARY action: ${short(action.stats)}`);
  console.log(`SUMMARY cpu:    idle ${idle.cpu.totalCpuSeconds}s (${idle.cpu.avgCpuCores} cores) | action ${action.cpu.totalCpuSeconds}s (${action.cpu.avgCpuCores} cores)`);
  console.log(`SUMMARY memory: heap ${result.memory.heapAfterIdleMB} MB -> ${result.memory.heapAfterActionMB} MB (delta ${result.memory.heapUsedDeltaMB} MB)`);
  console.log(`SUMMARY heap:   renderer=${webgl.context?.renderer ?? 'unknown'}; software=${Boolean(webgl.context?.software)}; liveObjects=${JSON.stringify(webgl.liveObjects)}; pageErrors=${pageErrors.length}`);
  console.log('---JSON---');
  console.log(JSON.stringify(result));
}

try {
  await main();
} catch (err) {
  console.error(`PERF_FAIL ${err?.stack || err}`);
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* ignore */ }
  await stopTempServer().catch(() => {});
}
