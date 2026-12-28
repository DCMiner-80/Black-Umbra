import type {
  GameMode,
  MapCollider,
  MapTheme,
  ReplayData,
  ReplayEvent,
  ReplayFrame,
  ReplayPlayerFrame,
  Team,
} from '../../shared/types';

export const FILMS_KEY = 'black-umbra-films-v1';
const MAX_FILMS = 12;
const MAX_BYTES = 3_500_000;
const MAX_FRAME_PLAYERS = 32;
const MAX_FRAMES = 6000;
const MAX_EVENTS = 3000;
/** Largest imported replay file accepted from disk (5 MB). */
export const MAX_IMPORT_BYTES = 5_000_000;

const MODES: GameMode[] = ['slayer', 'oddball', 'ctf', 'koth', 'infection'];
const THEMES: MapTheme[] = ['canyon', 'citadel', 'frost', 'forge', 'desert', 'harbor'];
const EVENT_TYPES: ReplayEvent['type'][] = [
  'kill',
  'flag',
  'ball',
  'medal',
  'announce',
  'moab',
  'explosion',
  'vehicle',
];
const COLLIDER_STYLES: NonNullable<MapCollider['style']>[] = [
  'wall',
  'rock',
  'tower',
  'crate',
  'cover',
  'building',
  'ice',
  'metal',
];

/** Used when localStorage is unavailable or full. */
let memoryFilms: ReplayData[] = [];
let usingMemory = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function team(value: unknown): Team {
  return value === 'bravo' ? 'bravo' : 'alpha';
}

function sanitizeVec3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return fallback;
  return [num(value[0], fallback[0]), num(value[1], fallback[1]), num(value[2], fallback[2])];
}

function sanitizePlayerFrame(raw: unknown): ReplayPlayerFrame | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  return {
    id: id.slice(0, 80),
    x: num(raw.x),
    y: num(raw.y),
    z: num(raw.z),
    yaw: num(raw.yaw),
    alive: raw.alive !== false,
    team: team(raw.team),
    shield: Math.max(0, num(raw.shield)),
    health: Math.max(0, num(raw.health)),
    hasBall: raw.hasBall === true,
    hasFlag: raw.hasFlag === 'alpha' || raw.hasFlag === 'bravo' ? raw.hasFlag : null,
    vehicleId: typeof raw.vehicleId === 'string' && raw.vehicleId ? raw.vehicleId.slice(0, 60) : null,
  };
}

function sanitizeEvent(raw: unknown): ReplayEvent | null {
  if (!isRecord(raw)) return null;
  if (!EVENT_TYPES.includes(raw.type as ReplayEvent['type'])) return null;
  const type = raw.type as ReplayEvent['type'];
  const event: ReplayEvent = {
    t: Math.max(0, num(raw.t)),
    type,
    text: str(raw.text).slice(0, 300),
  };
  if (raw.team === 'alpha' || raw.team === 'bravo') event.team = raw.team;
  if (typeof raw.x === 'number' && Number.isFinite(raw.x)) event.x = raw.x;
  if (typeof raw.z === 'number' && Number.isFinite(raw.z)) event.z = raw.z;
  return event;
}

function sanitizeFrame(raw: unknown): ReplayFrame | null {
  if (!isRecord(raw)) return null;
  const rawPlayers = Array.isArray(raw.players) ? raw.players.slice(0, MAX_FRAME_PLAYERS) : [];
  const players: ReplayPlayerFrame[] = [];
  for (const p of rawPlayers) {
    const clean = sanitizePlayerFrame(p);
    if (clean) players.push(clean);
  }
  const rawBall = isRecord(raw.ball) ? raw.ball : null;
  const ball = rawBall ? { x: num(rawBall.x), z: num(rawBall.z), state: str(rawBall.state, 'home').slice(0, 20) } : null;

  let flags: ReplayFrame['flags'] = null;
  if (isRecord(raw.flags)) {
    const f = raw.flags;
    const pick = (side: unknown): { x: number; z: number; state: string } => {
      const r = isRecord(side) ? side : {};
      return { x: num(r.x), z: num(r.z), state: str(r.state, 'home').slice(0, 20) };
    };
    flags = { alpha: pick(f.alpha), bravo: pick(f.bravo) };
  }

  return {
    t: Math.max(0, num(raw.t)),
    scoreAlpha: num(raw.scoreAlpha),
    scoreBravo: num(raw.scoreBravo),
    players,
    ball,
    flags,
    hillIndex: Math.max(0, Math.floor(num(raw.hillIndex))),
  };
}

function sanitizeCollider(raw: unknown, index: number): MapCollider | null {
  if (!isRecord(raw)) return null;
  const size = sanitizeVec3(raw.size, [0, 0, 0]);
  if (size[0] <= 0 || size[2] <= 0) return null;
  const style = COLLIDER_STYLES.includes(raw.style as NonNullable<MapCollider['style']>)
    ? (raw.style as MapCollider['style'])
    : undefined;
  return {
    id: str(raw.id, `collider-${index}`).slice(0, 60) || `collider-${index}`,
    pos: sanitizeVec3(raw.pos, [0, 0, 0]),
    size: [Math.min(size[0], 200), Math.min(Math.max(size[1], 0.1), 200), Math.min(size[2], 200)],
    ...(style ? { style } : {}),
  };
}

/** Defensively validates and copies a replay from storage or from the server. */
export function sanitizeReplay(raw: unknown): ReplayData | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id).slice(0, 100);
  if (!id) return null;

  const rawFrames = Array.isArray(raw.frames) ? raw.frames.slice(0, MAX_FRAMES) : [];
  const frames: ReplayFrame[] = [];
  for (const f of rawFrames) {
    const clean = sanitizeFrame(f);
    if (clean) frames.push(clean);
  }
  frames.sort((a, b) => a.t - b.t);

  const rawEvents = Array.isArray(raw.events) ? raw.events.slice(0, MAX_EVENTS) : [];
  const events: ReplayEvent[] = [];
  for (const e of rawEvents) {
    const clean = sanitizeEvent(e);
    if (clean) events.push(clean);
  }
  events.sort((a, b) => a.t - b.t);

  const players: ReplayData['players'] = [];
  if (Array.isArray(raw.players)) {
    for (const p of raw.players.slice(0, MAX_FRAME_PLAYERS)) {
      if (!isRecord(p)) continue;
      const pid = str(p.id);
      if (!pid) continue;
      players.push({
        id: pid.slice(0, 80),
        name: (str(p.name, 'OPERATOR').trim() || 'OPERATOR').slice(0, 24),
        team: team(p.team),
        color: /^#[0-9a-fA-F]{6}$/.test(str(p.color)) ? str(p.color) : team(p.team) === 'alpha' ? '#4cc9f0' : '#ff7b54',
        emblem: (str(p.emblem, '◆') || '◆').slice(0, 4),
        kills: Math.max(0, Math.round(num(p.kills))),
        deaths: Math.max(0, Math.round(num(p.deaths))),
        assists: Math.max(0, Math.round(num(p.assists))),
        score: Math.max(0, num(p.score)),
        isBot: p.isBot === true,
      });
    }
  }

  const colliders: MapCollider[] = [];
  if (Array.isArray(raw.colliders)) {
    raw.colliders.slice(0, 200).forEach((c, i) => {
      const clean = sanitizeCollider(c, i);
      if (clean) colliders.push(clean);
    });
  }

  const lastT = frames.length ? frames[frames.length - 1].t : 0;
  const rawScore = Array.isArray(raw.score) ? raw.score : [];
  const score: [number, number] = [num(rawScore[0]), num(rawScore[1])];
  const mode: GameMode = MODES.includes(raw.mode as GameMode) ? (raw.mode as GameMode) : 'slayer';
  const theme: MapTheme = THEMES.includes(raw.theme as MapTheme) ? (raw.theme as MapTheme) : 'citadel';
  const winner: Team | null = raw.winner === 'alpha' || raw.winner === 'bravo' ? raw.winner : null;

  return {
    id,
    mode,
    mapId: str(raw.mapId, 'custom').slice(0, 60) || 'custom',
    mapName: (str(raw.mapName, 'Unknown Arena').trim() || 'Unknown Arena').slice(0, 64),
    date: Math.max(0, num(raw.date, Date.now())),
    duration: Math.max(0.1, num(raw.duration, lastT), lastT),
    score,
    winner,
    players,
    frames,
    events,
    halfSize: Math.min(120, Math.max(10, num(raw.halfSize, 44))),
    theme,
    colliders,
  };
}

function cloneReplay(replay: ReplayData): ReplayData {
  return sanitizeReplay(replay) ?? replay;
}

function cloneFilms(films: ReplayData[]): ReplayData[] {
  return films.map(cloneReplay);
}

function normalizeOrder(list: ReplayData[]): ReplayData[] {
  const seen = new Set<string>();
  const out: ReplayData[] = [];
  for (const film of list) {
    if (seen.has(film.id)) continue;
    seen.add(film.id);
    out.push(film);
  }
  return out.sort((a, b) => b.date - a.date).slice(0, MAX_FILMS);
}

function downsampleReplay(replay: ReplayData, factor: number): ReplayData {
  if (factor <= 1) return replay;
  const frames = replay.frames.filter((_, index) => index % factor === 0 || index === replay.frames.length - 1);
  return { ...replay, frames };
}

/** Reduces frame count until the JSON payload fits under the soft size limit. */
function makeItFit(films: ReplayData[]): ReplayData[] {
  let candidate = films;
  const bytes = (list: ReplayData[]) => {
    try {
      return JSON.stringify(list).length;
    } catch {
      return Infinity;
    }
  };
  for (let factor = 2; factor <= 8 && bytes(candidate) > MAX_BYTES; factor++) {
    candidate = candidate.map((film) => downsampleReplay(film, factor));
  }
  while (bytes(candidate) > MAX_BYTES && candidate.length > 1) {
    candidate = candidate.slice(0, candidate.length - 1);
  }
  if (bytes(candidate) > MAX_BYTES) {
    // Last resort: strip extra metadata while keeping the playback data intact.
    candidate = candidate.map((film) => ({
      ...film,
      events: film.events.slice(0, 200),
      frames: film.frames.filter((_, index) => index % 2 === 0 || index === film.frames.length - 1),
    }));
  }
  return candidate;
}

function storageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function persistFilms(films: ReplayData[]): void {
  const ordered = normalizeOrder(cloneFilms(films));
  if (!storageAvailable()) {
    memoryFilms = ordered;
    usingMemory = true;
    return;
  }
  let candidate = makeItFit(ordered);
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const json = JSON.stringify(candidate);
      if (json.length > MAX_BYTES && candidate.length > 1) {
        candidate = candidate.slice(0, candidate.length - 1);
        continue;
      }
      window.localStorage.setItem(FILMS_KEY, json);
      memoryFilms = candidate;
      usingMemory = false;
      return;
    } catch {
      // Quota exceeded or storage disabled. Drop the oldest film and try again.
      if (candidate.length > 1) {
        candidate = candidate.slice(0, candidate.length - 1);
      } else {
        candidate = candidate.map((film) => ({
          ...film,
          frames: film.frames.filter((_, index) => index % 2 === 0 || index === film.frames.length - 1),
          events: film.events.slice(0, 100),
        }));
        try {
          const json = JSON.stringify(candidate);
          window.localStorage.setItem(FILMS_KEY, json);
          memoryFilms = candidate;
          usingMemory = false;
          return;
        } catch {
          break;
        }
      }
    }
  }
  // Final fallback: keep the films for this tab session only.
  memoryFilms = candidate;
  usingMemory = true;
}

/** Loads the saved films. Newest first. Corrupt or missing data returns an empty list. */
export function loadFilms(): ReplayData[] {
  if (usingMemory) return cloneFilms(memoryFilms);
  if (!storageAvailable()) return cloneFilms(memoryFilms);
  try {
    const raw = window.localStorage.getItem(FILMS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const films: ReplayData[] = [];
    for (const item of parsed.slice(0, MAX_FILMS * 2)) {
      const clean = sanitizeReplay(item);
      if (clean) films.push(clean);
    }
    const ordered = normalizeOrder(films);
    memoryFilms = ordered;
    return cloneFilms(ordered);
  } catch {
    return cloneFilms(memoryFilms);
  }
}

/** Serializes a validated film as pretty JSON for download or sharing. */
export function serializeFilm(film: ReplayData): string {
  const clean = sanitizeReplay(film);
  if (!clean) throw new Error('Invalid replay data.');
  return JSON.stringify(clean, null, 2);
}

export type ImportFilmResult = { ok: true; film: ReplayData } | { ok: false; error: string };

function utf8ByteLength(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length;
  }
}

/** Parses and validates an imported film JSON file. Rejects bad, empty or oversized data. */
export function parseImportedFilm(raw: string): ImportFilmResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, error: 'The replay file is empty.' };
  }
  if (utf8ByteLength(raw) > MAX_IMPORT_BYTES) {
    return { ok: false, error: 'The replay file is larger than 5 MB.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' };
  }
  const film = sanitizeReplay(parsed);
  if (!film) return { ok: false, error: 'The file is not a BLACK UMBRA replay.' };
  if (film.frames.length === 0) return { ok: false, error: 'The replay has no frames to play.' };
  return { ok: true, film };
}

/** Saves a replay at the top of the library. Dedupes by id and keeps at most 12 films. */
export function saveFilmToLibrary(replay: ReplayData): void {
  const clean = sanitizeReplay(replay);
  if (!clean) return;
  const existing = loadFilms().filter((film) => film.id !== clean.id);
  const next = normalizeOrder([clean, ...existing]);
  persistFilms(next);
}

export function deleteFilm(id: string): void {
  const next = loadFilms().filter((film) => film.id !== id);
  if (next.length === 0) {
    clearFilms();
    return;
  }
  persistFilms(next);
}

export function clearFilms(): void {
  memoryFilms = [];
  usingMemory = false;
  if (!storageAvailable()) return;
  try {
    window.localStorage.removeItem(FILMS_KEY);
  } catch {
    usingMemory = true;
  }
}
