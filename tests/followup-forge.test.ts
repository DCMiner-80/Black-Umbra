import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ForgeDesign } from '../shared/types';
import { FORGE_MAX_OBJECTS } from '../shared/maps';
import {
  FORGE_SHARE_MAX_CHARS,
  FORGE_SHARE_PREFIX,
  decodeForgeShare,
  encodeForgeShare,
} from '../src/forge/shareCode';

function makeDesign(overrides: Partial<ForgeDesign> = {}): ForgeDesign {
  return {
    version: 1,
    name: 'Test Arena',
    objects: [
      { id: 'wall-1', kind: 'wall', x: -4, z: 6, rot: 1 },
      { id: 'crate-1', kind: 'crate', x: 2, z: -3, rot: 2 },
      { id: 'pad-1', kind: 'weaponPad', x: 0, z: 4, rot: 0, item: 'rocket' },
    ],
    ...overrides,
  };
}

describe('Forge share codes', () => {
  it('round-trips a design with ASCII and unicode names', () => {
    for (const name of ['Test Arena', '金库 · Ωmega — Cité']) {
      const code = encodeForgeShare(makeDesign({ name }));
      expect(code.startsWith(FORGE_SHARE_PREFIX)).toBe(true);
      expect(/^[A-Za-z0-9_-]+$/.test(code.slice(FORGE_SHARE_PREFIX.length))).toBe(true);
      const decoded = decodeForgeShare(code);
      expect(decoded).toEqual(makeDesign({ name }));
    }
  });

  it('keeps weapon pad payloads and cleans hostile object data', () => {
    const design: ForgeDesign = {
      version: 1,
      name: '  Sanitize Me  ',
      objects: [
        { id: 'pad', kind: 'weaponPad', x: 1, z: 2, rot: 0, item: 'bubble' },
        { id: 'bad', kind: 'lava' as never, x: 3, z: 4, rot: 0 },
        { id: 'far', kind: 'crate', x: 999, z: -999, rot: 3 },
      ],
    };
    const decoded = decodeForgeShare(encodeForgeShare(design));
    expect(decoded).not.toBeNull();
    expect(decoded!.name).toBe('Sanitize Me');
    expect(decoded!.objects.map((o) => o.id)).toEqual(['pad', 'far']);
    expect(decoded!.objects[0].item).toBe('bubble');
    expect(decoded!.objects[1].x).toBeLessThan(100);
    expect(decoded!.objects[1].z).toBeGreaterThan(-100);
  });

  it('uses a compact payload and stays well under the code limit for a full map', () => {
    const objects = Array.from({ length: FORGE_MAX_OBJECTS }, (_, i) => ({
      id: `o-${i}`,
      kind: 'crate' as const,
      x: (i % 20) - 10,
      z: Math.floor(i / 20) - 2,
      rot: 0 as const,
    }));
    const code = encodeForgeShare({ version: 1, name: 'Full', objects });
    expect(code.length).toBeLessThan(FORGE_SHARE_MAX_CHARS);
    expect(decodeForgeShare(code)?.objects.length).toBe(FORGE_MAX_OBJECTS);
  });

  it('rejects missing or wrong prefixes, empty payloads and garbage', () => {
    expect(decodeForgeShare('')).toBeNull();
    expect(decodeForgeShare('hello world')).toBeNull();
    expect(decodeForgeShare('BU-FORGE-2:abcdef')).toBeNull();
    expect(decodeForgeShare(FORGE_SHARE_PREFIX)).toBeNull();
    expect(decodeForgeShare(`${FORGE_SHARE_PREFIX}***`)).toBeNull();
    expect(decodeForgeShare(`${FORGE_SHARE_PREFIX}A`)).toBeNull();
    expect(decodeForgeShare(`${FORGE_SHARE_PREFIX}${Buffer.from('not json').toString('base64url')}`)).toBeNull();
  });

  it('rejects invalid UTF-8 and oversized codes', () => {
    const badUtf8 = Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url');
    expect(decodeForgeShare(`${FORGE_SHARE_PREFIX}${badUtf8}`)).toBeNull();
    expect(decodeForgeShare(`${FORGE_SHARE_PREFIX}${'A'.repeat(FORGE_SHARE_MAX_CHARS)}`)).toBeNull();
    expect(decodeForgeShare(`${FORGE_SHARE_PREFIX}${'A'.repeat(25)}`)).toBeNull();
  });

  it('rejects malformed JSON shapes and too many objects', () => {
    const encodeJson = (value: unknown) =>
      `${FORGE_SHARE_PREFIX}${Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')}`;
    expect(decodeForgeShare(encodeJson(null))).toBeNull();
    expect(decodeForgeShare(encodeJson([]))).toBeNull();
    expect(decodeForgeShare(encodeJson({ n: 42, o: [] }))).toBeNull();
    expect(decodeForgeShare(encodeJson({ n: 'No objects array', o: {} }))).toBeNull();
    const tooMany = Array.from({ length: FORGE_MAX_OBJECTS + 1 }, (_, i) => ({
      i: `o-${i}`,
      k: 'wall',
      x: 0,
      z: 0,
      r: 0,
    }));
    expect(decodeForgeShare(encodeJson({ n: 'Too many', o: tooMany }))).toBeNull();
  });
});

describe('Forge share UI wiring', () => {
  it('has Share and Import Code controls with saving and clipboard feedback', () => {
    const src = readFileSync(join(process.cwd(), 'src/forge/ForgeView.tsx'), 'utf8');
    expect(src).toContain('encodeForgeShare');
    expect(src).toContain('decodeForgeShare');
    expect(src).toContain('copyText');
    expect(src).toContain('> SHARE');
    expect(src).toContain('IMPORT CODE');
    expect(src).toContain('IMPORT MAP');
    expect(src).toContain('persistEntry(id, next, true)');
    expect(src).toContain('Unsaved changes to the current layout will be lost.');
  });

  it('keeps the default Forge export for lazy loading', () => {
    const src = readFileSync(join(process.cwd(), 'src/forge/ForgeView.tsx'), 'utf8');
    expect(src).toMatch(/export default function ForgeView\(/);
  });

  it('styles the share panel and prevents horizontal overflow at 1024px', () => {
    const css = readFileSync(join(process.cwd(), 'src/styles/forge.css'), 'utf8');
    expect(css).toContain('.forge-share-panel');
    expect(css).toContain('.forge-share-input');
    expect(css).toContain('.forge-share-error');
    expect(css).toMatch(/@media \(max-width: 1060px\)/);
    expect(css).toContain('overflow-x: hidden');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(css).toContain('width: min(100%, 64vh)');
  });
});
