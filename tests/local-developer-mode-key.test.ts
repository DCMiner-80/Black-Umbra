import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyLocalDeveloperModeKey, readDeveloperModeKeyFromFile } from '../server/localEnv';

const tempDirs: string[] = [];

function tempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'black-umbra-local-env-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('local Developer Mode key file', () => {
  it('loads DEVELOPER_MODE_KEY from .env.local when the environment has none', () => {
    const root = tempRoot();
    fs.writeFileSync(path.join(root, '.env.local'), 'OTHER_SETTING=value\nDEVELOPER_MODE_KEY=local-test-key\n');
    const env: NodeJS.ProcessEnv = {};
    expect(applyLocalDeveloperModeKey(root, env)).toBe(true);
    expect(env.DEVELOPER_MODE_KEY).toBe('local-test-key');
  });

  it('supports quotes and export syntax and ignores comments and other keys', () => {
    const root = tempRoot();
    const file = path.join(root, '.env.local');
    fs.writeFileSync(file, '# private local settings\nexport DEVELOPER_MODE_KEY="key with spaces"\nDEVELOPER_MODE_KEY=second-key\n');
    expect(readDeveloperModeKeyFromFile(file)).toBe('key with spaces');

    fs.writeFileSync(file, "DEVELOPER_MODE_KEY='single-quoted-key'\n");
    expect(readDeveloperModeKeyFromFile(file)).toBe('single-quoted-key');
  });

  it('never overrides a key that is already set in the process environment', () => {
    const root = tempRoot();
    fs.writeFileSync(path.join(root, '.env.local'), 'DEVELOPER_MODE_KEY=file-key\n');
    const env: NodeJS.ProcessEnv = { DEVELOPER_MODE_KEY: 'env-key' };
    expect(applyLocalDeveloperModeKey(root, env)).toBe(false);
    expect(env.DEVELOPER_MODE_KEY).toBe('env-key');
  });

  it('stays locked when the file is missing, empty, or has no non-empty key', () => {
    const root = tempRoot();
    const env: NodeJS.ProcessEnv = {};
    expect(applyLocalDeveloperModeKey(root, env)).toBe(false);
    expect(env.DEVELOPER_MODE_KEY).toBeUndefined();

    const file = path.join(root, '.env.local');
    for (const body of ['', 'DEVELOPER_MODE_KEY=\n', 'DEVELOPER_MODE_KEY=""\n', '# DEVELOPER_MODE_KEY=commented\nOTHER=1\n']) {
      fs.writeFileSync(file, body);
      expect(readDeveloperModeKeyFromFile(file)).toBeNull();
      expect(applyLocalDeveloperModeKey(root, env)).toBe(false);
      expect(env.DEVELOPER_MODE_KEY).toBeUndefined();
    }
  });
});
