import fs from 'node:fs';
import path from 'node:path';

/**
 * Read DEVELOPER_GOD_KEY from a local env file. Only the first non-empty
 * DEVELOPER_GOD_KEY line is used. Values may be wrapped in single or double quotes.
 */
export function readDeveloperGodKeyFromFile(filePath: string): string | null {
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^(?:export\s+)?DEVELOPER_GOD_KEY\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      let value = match[1].trim();
      if (
        value.length >= 2
        && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1).trim();
      }
      if (value.length > 0) return value;
    }
  } catch {
    // Missing or unreadable local key file: god mode stays locked.
  }
  return null;
}

/**
 * Load DEVELOPER_GOD_KEY from `<rootDir>/.env.local` only when the process
 * environment does not already set it. An explicit environment variable wins.
 * This is meant for the server entry point, not library tests.
 */
export function applyLocalGodKey(rootDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.DEVELOPER_GOD_KEY ?? '').trim().length > 0) return false;
  const value = readDeveloperGodKeyFromFile(path.join(rootDir, '.env.local'));
  if (!value) return false;
  env.DEVELOPER_GOD_KEY = value;
  return true;
}
