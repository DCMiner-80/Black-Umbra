// Builds the client when dist/index.html is missing or older than the source files.
// Runs automatically before "npm start" through the prestart script.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_INDEX = path.join(ROOT, 'dist', 'index.html');
const SOURCE_DIRS = ['src', 'shared', 'public'];
const SOURCE_FILES = ['index.html', 'package.json', 'tsconfig.json', 'vite.config.ts'];

function collectFiles(dir, files) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, files);
    else if (entry.isFile()) files.push(full);
  }
}

function newestSourceTime() {
  const files = [];
  for (const name of SOURCE_FILES) {
    const full = path.join(ROOT, name);
    if (fs.existsSync(full)) files.push(full);
  }
  for (const name of SOURCE_DIRS) {
    const full = path.join(ROOT, name);
    if (fs.existsSync(full)) collectFiles(full, files);
  }
  let newest = 0;
  for (const file of files) {
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (mtime > newest) newest = mtime;
    } catch {
      // Ignore files that disappear while scanning.
    }
  }
  return newest;
}

function isFresh() {
  try {
    const distTime = fs.statSync(DIST_INDEX).mtimeMs;
    return distTime >= newestSourceTime();
  } catch {
    return false;
  }
}

if (!isFresh()) {
  console.log('[BLACK UMBRA] Building the game...');
  const result = spawnSync('npm run build', {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
  });
  if (result.error) {
    console.error('[BLACK UMBRA] Could not start the build:', result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
