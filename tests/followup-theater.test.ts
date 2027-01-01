import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ReplayData } from '../shared/types';
import {
  MAX_IMPORT_BYTES,
  parseImportedFilm,
  sanitizeReplay,
  serializeFilm,
} from '../src/theater/filmStore';

function fixture(): ReplayData {
  return {
    id: 'film-test-1',
    mode: 'slayer',
    mapId: 'umbra_basin',
    mapName: 'Umbra Basin',
    date: 1_800_000_000_000,
    duration: 90,
    score: [25, 19],
    winner: 'alpha',
    players: [
      {
        id: 'p1',
        name: 'Vesper',
        team: 'alpha',
        color: '#4cc9f0',
        emblem: '▲',
        kills: 12,
        deaths: 4,
        assists: 3,
        score: 1400,
        isBot: false,
      },
    ],
    frames: [
      {
        t: 0,
        scoreAlpha: 0,
        scoreBravo: 0,
        players: [
          {
            id: 'p1',
            x: 0,
            y: 0,
            z: 0,
            yaw: 0,
            alive: true,
            team: 'alpha',
            shield: 70,
            health: 70,
            hasBall: false,
            hasFlag: null,
            vehicleId: null,
          },
        ],
        ball: null,
        flags: null,
        hillIndex: 0,
      },
      {
        t: 90,
        scoreAlpha: 25,
        scoreBravo: 19,
        players: [],
        ball: null,
        flags: null,
        hillIndex: 0,
      },
    ],
    events: [
      { t: 12, type: 'moab', text: 'M.O.A.B. INBOUND', team: 'alpha', x: 4, z: -6 },
      { t: 14, type: 'explosion', text: 'M.O.A.B. detonated', team: 'alpha', x: 4, z: -6 },
      { t: 22, type: 'vehicle', text: 'Raider destroyed', team: 'bravo', x: -10, z: 8 },
    ],
    halfSize: 86,
    theme: 'canyon',
    colliders: [],
  };
}

describe('Theater replay events', () => {
  it('keeps moab, explosion and vehicle events and drops unknown types', () => {
    const raw = fixture();
    (raw.events as unknown[]).push({ t: 30, type: 'mystery', text: 'unknown' }, { t: 31, type: '' });
    const clean = sanitizeReplay(raw);
    expect(clean).not.toBeNull();
    expect(clean!.events.map((ev) => ev.type)).toEqual(['moab', 'explosion', 'vehicle']);
    expect(clean!.events[0]).toMatchObject({ x: 4, z: -6, team: 'alpha', text: 'M.O.A.B. INBOUND' });
    expect(clean!.events[2]).toMatchObject({ x: -10, z: 8, team: 'bravo' });
  });

  it('round-trips through export JSON and import parsing', () => {
    const clean = sanitizeReplay(fixture())!;
    const json = serializeFilm(clean);
    expect(json).toContain('"type": "moab"');
    const parsed = parseImportedFilm(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.film.id).toBe(clean.id);
      expect(parsed.film.mapName).toBe('Umbra Basin');
      expect(parsed.film.events).toHaveLength(3);
      expect(parsed.film.frames).toHaveLength(2);
      expect(parsed.film.players[0].emblem).toBe('▲');
    }
  });

  it('rejects empty, invalid, frameless and oversized replay payloads', () => {
    expect(parseImportedFilm('')).toMatchObject({ ok: false });
    expect(parseImportedFilm('   ')).toMatchObject({ ok: false });
    expect(parseImportedFilm('{bad json')).toMatchObject({ ok: false });
    expect(parseImportedFilm('{"id":"only-an-id"}')).toMatchObject({ ok: false });
    expect(parseImportedFilm(JSON.stringify({ ...fixture(), frames: [] }))).toMatchObject({ ok: false });
    expect(parseImportedFilm('x'.repeat(MAX_IMPORT_BYTES + 1))).toMatchObject({ ok: false });
  });
});

describe('Theater vector emblems, blast markers and sharing UI', () => {
  const view = readFileSync(new URL('../src/theater/TheaterView.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/styles/theater.css', import.meta.url), 'utf8');

  it('draws blast rings for moab and explosion events and a vehicle marker', () => {
    expect(view).toContain("ev.type === 'moab' || ev.type === 'explosion'");
    expect(view).toContain('M.O.A.B.');
    expect(view).toContain('targetR');
    expect(view).toContain("ev.type === 'vehicle'");
    expect(view).toContain('ctx.arc(tx, ty, radius');
  });

  it('draws the vector crest for canvas player markers', () => {
    expect(view).toContain('emblemCanvasImage');
    expect(view).toContain('emblemSvg(emblem');
    expect(view).toContain('data:image/svg+xml');
    expect(view).toContain('ctx.drawImage(crest');
    expect(view).toContain('subscribeEmblemLoads');
  });

  it('provides export, import and copy-summary controls', () => {
    expect(view).toContain('serializeFilm(selected)');
    expect(view).toContain('parseImportedFilm(text)');
    expect(view).toContain('saveFilmToLibrary(result.film)');
    expect(view).toContain('copyText(lines.join');
    expect(view).toContain('EXPORT FILM');
    expect(view).toContain('IMPORT FILM');
    expect(view).toContain('COPY SUMMARY');
    expect(view).toContain('type="file"');
    expect(view).toContain('accept=".json,application/json"');
  });

  it('styles new markers, legend entries and notices', () => {
    expect(css).toContain('.theater-marker--moab');
    expect(css).toContain('.theater-marker--explosion');
    expect(css).toContain('.theater-marker--vehicle');
    expect(css).toContain('.theater-legend-moab');
    expect(css).toContain('.theater-toast');
    expect(css).toContain('.theater-library-actions');
  });
});
