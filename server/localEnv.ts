import fs from 'node:fs';
import path from 'node:path';

/** Environment keys that can be loaded from `.env.local` for the voice relay. */
export const VOICE_RELAY_ENV_KEYS = [
  'TURN_KEY_ID',
  'TURN_KEY_API_TOKEN',
  'TURN_URLS',
  'TURN_USERNAME',
  'TURN_CREDENTIAL',
  'TURN_TTL_SECONDS',
] as const;

function unquoteEnvValue(raw: string): string {
  let value = raw.trim();
  if (
    value.length >= 2
    && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

/**
 * Read DEVELOPER_MODE_KEY from a local env file. Only the first non-empty
 * DEVELOPER_MODE_KEY line is used. Values may be wrapped in single or double quotes.
 */
export function readDeveloperModeKeyFromFile(filePath: string): string | null {
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^(?:export\s+)?DEVELOPER_MODE_KEY\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const value = unquoteEnvValue(match[1]);
      if (value.length > 0) return value;
    }
  } catch {
    // Missing or unreadable local key file: Developer Mode stays locked.
  }
  return null;
}

/** Read simple KEY=VALUE lines from an env file. The first non-empty value per key wins. */
export function readLocalEnv(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const key = match[1];
      if (key in out) continue;
      const value = unquoteEnvValue(match[2]);
      if (value.length > 0) out[key] = value;
    }
  } catch {
    // Missing or unreadable local env file: no local settings.
  }
  return out;
}

/**
 * Load DEVELOPER_MODE_KEY from `<rootDir>/.env.local` only when the process
 * environment does not already set it. An explicit environment variable wins.
 * This is meant for the server entry point, not library tests.
 */
export function applyLocalDeveloperModeKey(rootDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.DEVELOPER_MODE_KEY ?? '').trim().length > 0) return false;
  const value = readDeveloperModeKeyFromFile(path.join(rootDir, '.env.local'));
  if (!value) return false;
  env.DEVELOPER_MODE_KEY = value;
  return true;
}

/**
 * Load TURN voice relay settings from `<rootDir>/.env.local` when the process
 * environment does not already set them. Returns the keys that were loaded.
 */
export function applyLocalVoiceRelayEnv(rootDir: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const loaded = readLocalEnv(path.join(rootDir, '.env.local'));
  const applied: string[] = [];
  for (const key of VOICE_RELAY_ENV_KEYS) {
    if ((env[key] ?? '').trim().length > 0) continue;
    const value = loaded[key];
    if (!value) continue;
    env[key] = value;
    applied.push(key);
  }
  return applied;
}
