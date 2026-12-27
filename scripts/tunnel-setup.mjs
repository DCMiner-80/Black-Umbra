// One-time setup for the permanent Cloudflare link:
//   https://black-umbra.dcminer80.dpdns.org
//
// Run it after the domain dcminer80.dpdns.org is Active in Cloudflare:
//   npm run tunnel:setup
// It signs in to Cloudflare when needed, finds or creates the named tunnel,
// points the hostname at it, and saves the tunnel UUID in scripts/named-tunnel.json.
// Check what is missing without changing anything:
//   node scripts/tunnel-setup.mjs --check
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const checkOnly = process.argv.includes('--check');
const cfDir = join(homedir(), '.cloudflared');
const toolsDir = join(root, '.tools');
const exeName = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
const cfHome = join(toolsDir, exeName);

function fail(msg) {
  console.error(msg);
  process.exit(1);
}

function run(args) {
  return spawnSync(cfHome, args, { cwd: root, encoding: 'utf8' });
}

async function ensureClient() {
  if (existsSync(cfHome)) return;
  if (process.platform === 'darwin') fail('Install the tunnel client first: brew install cloudflared');
  const asset = process.platform === 'win32' ? 'cloudflared-windows-amd64.exe' : 'cloudflared-linux-amd64';
  const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
  console.log('Downloading the Cloudflare tunnel client (cloudflared) ...');
  const res = await fetch(url);
  if (!res.ok) fail(`Tunnel client download failed (HTTP ${res.status}).`);
  mkdirSync(toolsDir, { recursive: true });
  writeFileSync(cfHome, Buffer.from(await res.arrayBuffer()));
  if (process.platform !== 'win32') chmodSync(cfHome, 0o755);
  console.log('Tunnel client downloaded.');
}

const cfgPath = join(root, 'scripts', 'named-tunnel.json');
if (!existsSync(cfgPath)) fail('Missing scripts/named-tunnel.json.');
let cfg;
try {
  cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
} catch {
  fail('scripts/named-tunnel.json is not valid JSON.');
}
if (!cfg.hostname || !cfg.tunnel) fail('scripts/named-tunnel.json needs "hostname" and "tunnel".');

const certFile = join(cfDir, 'cert.pem');
const credFile = cfg.uuid ? join(cfDir, `${cfg.uuid}.json`) : '';

if (checkOnly) {
  console.log(JSON.stringify({
    cloudflared: cfHome,
    cloudflaredPresent: existsSync(cfHome),
    hostname: cfg.hostname,
    tunnel: cfg.tunnel,
    uuid: cfg.uuid || null,
    signedIn: existsSync(certFile),
    credentials: Boolean(credFile) && existsSync(credFile),
  }, null, 2));
  process.exit(0);
}

await ensureClient();

// 1. Sign in to Cloudflare (opens the browser) and pick the domain.
if (!existsSync(certFile)) {
  console.log(`Opening Cloudflare sign-in in your browser. Pick ${cfg.hostname} and allow access.`);
  const login = spawnSync(cfHome, ['tunnel', 'login'], { cwd: root, stdio: 'inherit' });
  if (login.status !== 0 || !existsSync(certFile)) {
    fail('Cloudflare sign-in did not finish. Check that the domain is Active in Cloudflare, then run "npm run tunnel:setup" again.');
  }
}

// 2. Find the tunnel by name, or create it.
let uuid = '';
const list = run(['tunnel', 'list', '--output', 'json']);
if (list.status === 0) {
  try {
    const tunnels = JSON.parse(list.stdout);
    const found = tunnels.find((t) => t.name === cfg.tunnel);
    if (found) uuid = found.id;
  } catch {
    // Create it below.
  }
}
if (!uuid) {
  const created = run(['tunnel', 'create', cfg.tunnel]);
  const text = `${created.stdout || ''}\n${created.stderr || ''}`;
  const m = text.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (created.status !== 0 || !m) fail('Could not create the tunnel:\n' + text.trim());
  uuid = m[0];
}
if (!existsSync(join(cfDir, `${uuid}.json`))) {
  fail(`Tunnel credentials file is missing: ${join(cfDir, `${uuid}.json`)}`);
}
cfg.uuid = uuid;
writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');

// 3. Point the hostname at the tunnel (adds or updates the Cloudflare DNS record).
const route = run(['tunnel', 'route', 'dns', '--overwrite-dns', uuid, cfg.hostname]);
const rtext = `${route.stdout || ''}\n${route.stderr || ''}`.trim();
if (route.status !== 0) fail(`Could not set the DNS route for ${cfg.hostname}:\n${rtext}`);

console.log(`Permanent link is ready: https://${cfg.hostname}`);
console.log('Run "npm run tunnel:stay" to start it in the background.');
