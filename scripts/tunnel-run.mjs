// Runs BLACK UMBRA on 127.0.0.1:3010 behind the fixed named Cloudflare tunnel.
// Used by scripts/tunnel-stay.ps1 for the permanent public link:
//   https://black-umbra.dcminer80.dpdns.org
// Manual foreground use: npm run tunnel:start
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = 3010;
const toolsDir = join(root, '.tools');
const exeName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
const cfPath = join(toolsDir, exeName);
const cfgPath = join(root, 'scripts', 'named-tunnel.json');

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

// Rebuild the client when dist is missing or older than the source.
const build = spawnSync(process.execPath, [join(root, 'scripts', 'ensure-build.mjs')], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) fail('The game build failed. Fix the build error, then run "npm run tunnel:stay" again.');

// Locate or download the Cloudflare tunnel client.
if (!existsSync(cfPath)) {
  if (process.platform === 'darwin') fail('Install the tunnel client first: brew install cloudflared');
  const asset = process.platform === 'win32' ? 'cloudflared-windows-amd64.exe' : 'cloudflared-linux-amd64';
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  console.log('Downloading the Cloudflare tunnel client (cloudflared) ...');
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    fail(`Tunnel client download failed: ${err.message}`);
  }
  if (!res.ok) fail(`Tunnel client download failed (HTTP ${res.status}).`);
  mkdirSync(toolsDir, { recursive: true });
  writeFileSync(cfPath, Buffer.from(await res.arrayBuffer()));
  if (process.platform !== 'win32') chmodSync(cfPath, 0o755);
  console.log('Tunnel client downloaded.');
}

if (!existsSync(cfgPath)) fail('Missing scripts/named-tunnel.json. Run "npm run tunnel:setup" first.');
let cfg;
try {
  cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
} catch {
  fail('scripts/named-tunnel.json is not valid JSON.');
}
if (!cfg.hostname || !cfg.tunnel || !cfg.uuid) {
  fail('The fixed tunnel is not set up yet. Run "npm run tunnel:setup" once.');
}
const credFile = join(homedir(), '.cloudflared', `${cfg.uuid}.json`);
if (!existsSync(credFile)) {
  fail(`Missing Cloudflare tunnel credentials: ${credFile}. Run "npm run tunnel:setup" again.`);
}
const tsxCli = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (!existsSync(tsxCli)) fail('Missing tsx. Run "npm install" first.');

// cloudflared maps the public hostname to the local game server.
mkdirSync(toolsDir, { recursive: true });
const cfgYml = join(toolsDir, 'cloudflared-named.yml');
writeFileSync(
  cfgYml,
  `tunnel: ${cfg.uuid}\ncredentials-file: ${credFile.replace(/\\/g, '/')}\ningress:\n  - hostname: ${cfg.hostname}\n    service: http://127.0.0.1:${PORT}\n  - service: http_status:404\n`,
);
const fixedUrl = `https://${cfg.hostname}`;

// 1. Local game server (loopback only; the tunnel connects to it).
const server = spawn(process.execPath, [tsxCli, 'server/index.ts'], {
  cwd: root,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1' },
});

// 2. Cloudflare named tunnel.
const tunnel = spawn(cfPath, ['tunnel', '--config', cfgYml, '--no-autoupdate', 'run'], {
  cwd: root,
  stdio: ['ignore', 'inherit', 'inherit'],
});

let stopping = false;
let announced = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  try { server.kill(); } catch { /* already gone */ }
  try { tunnel.kill(); } catch { /* already gone */ }
  setTimeout(() => process.exit(code), 300);
}

function announce() {
  if (announced) return;
  announced = true;
  console.log('');
  console.log('==========================================================');
  console.log(' BLACK UMBRA is online at:');
  console.log(`   ${fixedUrl}`);
  console.log('==========================================================');
  console.log(`GAME_URL=${fixedUrl}`);
}

announce();

tunnel.on('exit', (code) => {
  if (stopping) return;
  console.error(`The Cloudflare tunnel stopped (code ${code}). Restart it with "npm run tunnel:stay".`);
  stop(1);
});
tunnel.on('error', (err) => {
  console.error(`Could not start the Cloudflare tunnel: ${err.message}`);
  stop(1);
});
server.on('exit', (code) => {
  if (stopping) return;
  console.error(`The local game server stopped (code ${code}). Restart it with "npm run tunnel:stay".`);
  stop(1);
});
server.on('error', (err) => {
  console.error(`Could not start the local game server: ${err.message}`);
  stop(1);
});

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
