// Procedural non-looping FPS arena battle score for BLACK UMBRA's main menu.
// Twelve original 8-bar chapters at 138 BPM (about 2:47) play once, then endless
// generated 8-bar blocks keep evolving with hashed progressions, grooves, riffs,
// stabs and lead motifs. Nothing resets to bar 0 except a new play() after stop().

export const ARENA_MUSIC_BPM = 138;
export const ARENA_MUSIC_CHAPTER_BARS = 8;
export const ARENA_MUSIC_CHAPTER_COUNT = 12;
export const ARENA_MUSIC_SCRIPTED_BARS = ARENA_MUSIC_CHAPTER_BARS * ARENA_MUSIC_CHAPTER_COUNT;
export const ARENA_MUSIC_GENERATION_BARS = 8;
const STEPS_PER_BAR = 16;
const STEP_SECONDS = 60 / ARENA_MUSIC_BPM / 4;
const BAR_SECONDS = STEP_SECONDS * STEPS_PER_BAR;
export const ARENA_MUSIC_STEP_SECONDS = STEP_SECONDS;
export const ARENA_MUSIC_BAR_SECONDS = BAR_SECONDS;
const SCHEDULER_INTERVAL_MS = 55;
const SCHEDULE_AHEAD_SECONDS = 0.24;
const SILENCE = 0.0001;
const MAX_VOICES = 96;
const NOISE_SECONDS = 2.0;

const midiToHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const round3 = (value: number) => Math.round(value * 1000) / 1000;

export type ArenaChordName = 'Dm' | 'Bb' | 'F' | 'C' | 'Gm' | 'A' | 'Eb';
export type ArenaDrumPatternId = 'K1' | 'K2' | 'K3' | 'K4';
export type ArenaBassRiffId = 'A' | 'B' | 'C' | 'D';
export type ArenaStabPatternId = 'S1' | 'S2' | 'S3' | 'S4';
export type ArenaMotifId = 'alpha' | 'beta' | 'gamma' | 'delta';

interface ChordDef {
  name: ArenaChordName;
  bassHz: number;
  tonesHz: number[];
  stabHz: number[];
}

const makeChord = (name: ArenaChordName, bassMidi: number, tonesMidi: number[], stabMidi: number[]): ChordDef => ({
  name,
  bassHz: midiToHz(bassMidi),
  tonesHz: tonesMidi.map(midiToHz),
  stabHz: stabMidi.map(midiToHz),
});

// D minor with Phrygian Eb and a raised C# on the A chord.
const CHORDS: Record<ArenaChordName, ChordDef> = {
  Dm: makeChord('Dm', 38, [50, 53, 57, 62, 65, 69], [50, 57, 62]),
  Bb: makeChord('Bb', 34, [46, 50, 53, 58, 62, 65], [46, 53, 58]),
  F: makeChord('F', 41, [53, 57, 60, 65, 69, 72], [53, 60, 65]),
  C: makeChord('C', 36, [48, 52, 55, 60, 64, 67], [48, 55, 60]),
  Gm: makeChord('Gm', 43, [55, 58, 62, 67, 70, 74], [55, 62, 67]),
  A: makeChord('A', 33, [57, 61, 64, 69, 73, 76], [57, 64, 69]),
  Eb: makeChord('Eb', 39, [51, 55, 58, 63, 67, 70], [51, 58, 63]),
};

export interface ArenaMusicLayers {
  drums: number;
  bass: number;
  stab: number;
  lead: number;
  arp: number;
  pad: number;
}

export interface ArenaMusicChapter {
  index: number;
  id: string;
  label: string;
  startBar: number;
  bars: number;
  progression: readonly ArenaChordName[];
  drumPattern: ArenaDrumPatternId;
  bassRiff: ArenaBassRiffId;
  stabPattern: ArenaStabPatternId;
  leadMotif: ArenaMotifId | null;
  leadTranspose: number;
  arpVariant: number;
  fillShape: number;
  intensity: readonly number[];
  levels: ArenaMusicLayers;
}

interface DrumPatternDef {
  kick: number[];
  snare: number[];
  hats: 'quarters' | 'eighths' | 'sixteenths';
  open: number[];
}

const DRUM_PATTERNS: Record<ArenaDrumPatternId, DrumPatternDef> = {
  K1: { kick: [0, 4, 8, 12], snare: [4, 12], hats: 'eighths', open: [14] },
  K2: { kick: [0, 4, 7, 8, 12, 14], snare: [4, 12], hats: 'sixteenths', open: [6, 14] },
  K3: { kick: [0, 4, 6, 8, 12, 14], snare: [4, 12], hats: 'sixteenths', open: [2, 10] },
  K4: { kick: [0, 10], snare: [8], hats: 'quarters', open: [6, 14] },
};

const BASS_RIFFS: Record<ArenaBassRiffId, readonly number[]> = {
  A: [0, 0, 12, 0, -1, 0, 0, 7, 0, 0, 12, 0, 7, -1, 12, 7],
  B: [0, 0, 12, 0, 0, 12, 0, 7, 0, 0, 12, 0, 12, 7, 12, 10],
  C: [0, -1, 0, 0, 12, -1, 0, 7, 0, -1, 0, 0, 12, 0, 7, 12],
  D: [0, -1, 0, -1, 0, -1, 7, -1, 0, -1, 0, -1, 12, -1, 10, 7],
};

const STAB_PATTERNS: Record<ArenaStabPatternId, readonly number[]> = {
  S1: [0, 3, 6, 8, 11, 14],
  S2: [0, 2, 6, 8, 10, 14],
  S3: [2, 4, 6, 10, 12, 14],
  S4: [0, 8],
};

const STAB_GATES: Record<ArenaStabPatternId, number> = { S1: 1.3, S2: 1.3, S3: 1.6, S4: 5 };

const ARP_PATTERNS: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 4, 3, 2, 1, 2],
  [1, 2, 3, 2, 1, 2, 3, 4, 2, 1, 2, 3, 2, 3, 4, 3],
  [2, 3, 4, 3, 2, 3, 4, 5, 3, 2, 3, 4, 3, 4, 5, 4],
  [0, 2, 1, 3, 2, 4, 3, 5, 4, 3, 2, 1, 0, 1, 2, 3],
  [4, 3, 2, 1, 2, 3, 4, 5, 3, 4, 2, 3, 1, 2, 3, 4],
];

interface MotifNote {
  bar: number;
  step: number;
  len: number;
  midi: number;
  vel: number;
}

const motifNote = (bar: number, step: number, len: number, midi: number, vel = 0.82): MotifNote => ({ bar, step, len, midi, vel });

// Original D minor lead motifs. Each is a 4-bar phrase; chapters play them twice.
const LEAD_MOTIFS: Record<ArenaMotifId, MotifNote[]> = {
  // Heroic charge.
  alpha: [
    motifNote(0, 0, 3, 69, 0.86), motifNote(0, 4, 3, 74, 0.9), motifNote(0, 8, 2, 76, 0.84), motifNote(0, 10, 4, 77, 0.92), motifNote(0, 14, 2, 76, 0.8),
    motifNote(1, 0, 6, 74, 0.9), motifNote(1, 8, 2, 72, 0.8), motifNote(1, 10, 4, 69, 0.84), motifNote(1, 14, 2, 72, 0.8),
    motifNote(2, 0, 3, 70, 0.86), motifNote(2, 4, 3, 74, 0.9), motifNote(2, 8, 3, 77, 0.9), motifNote(2, 12, 2, 76, 0.82), motifNote(2, 14, 2, 74, 0.82),
    motifNote(3, 0, 4, 72, 0.86), motifNote(3, 6, 2, 69, 0.8), motifNote(3, 8, 2, 67, 0.78), motifNote(3, 10, 4, 69, 0.86), motifNote(3, 14, 2, 73, 0.86),
  ],
  // Answer phrase that climbs higher.
  beta: [
    motifNote(0, 0, 4, 77, 0.88), motifNote(0, 4, 2, 76, 0.8), motifNote(0, 6, 2, 74, 0.8), motifNote(0, 8, 4, 69, 0.84), motifNote(0, 12, 2, 72, 0.8), motifNote(0, 14, 2, 74, 0.82),
    motifNote(1, 0, 3, 77, 0.88), motifNote(1, 4, 3, 79, 0.9), motifNote(1, 8, 2, 77, 0.84), motifNote(1, 10, 2, 76, 0.8), motifNote(1, 12, 4, 74, 0.86),
    motifNote(2, 0, 3, 76, 0.86), motifNote(2, 4, 3, 79, 0.9), motifNote(2, 8, 4, 82, 0.92), motifNote(2, 12, 2, 81, 0.84), motifNote(2, 14, 2, 79, 0.84),
    motifNote(3, 0, 2, 81, 0.88), motifNote(3, 2, 2, 79, 0.82), motifNote(3, 4, 4, 76, 0.86), motifNote(3, 8, 2, 72, 0.8), motifNote(3, 10, 2, 74, 0.8), motifNote(3, 12, 4, 69, 0.84),
  ],
  // Staccato alarm hook.
  gamma: [
    motifNote(0, 0, 1, 69, 0.82), motifNote(0, 2, 1, 69, 0.72), motifNote(0, 4, 2, 74, 0.9), motifNote(0, 6, 1, 69, 0.76), motifNote(0, 8, 1, 72, 0.82), motifNote(0, 10, 1, 69, 0.72), motifNote(0, 12, 2, 74, 0.88), motifNote(0, 14, 2, 69, 0.78),
    motifNote(1, 0, 1, 65, 0.8), motifNote(1, 2, 1, 65, 0.7), motifNote(1, 4, 2, 70, 0.88), motifNote(1, 6, 1, 65, 0.74), motifNote(1, 8, 1, 69, 0.8), motifNote(1, 10, 1, 65, 0.7), motifNote(1, 12, 2, 70, 0.86), motifNote(1, 14, 2, 69, 0.78),
    motifNote(2, 0, 1, 69, 0.82), motifNote(2, 2, 1, 69, 0.72), motifNote(2, 4, 2, 74, 0.9), motifNote(2, 6, 1, 69, 0.76), motifNote(2, 8, 1, 76, 0.86), motifNote(2, 10, 1, 74, 0.78), motifNote(2, 12, 2, 72, 0.84), motifNote(2, 14, 2, 74, 0.82),
    motifNote(3, 0, 1, 67, 0.8), motifNote(3, 2, 1, 67, 0.7), motifNote(3, 4, 2, 72, 0.88), motifNote(3, 6, 1, 67, 0.74), motifNote(3, 8, 1, 64, 0.78), motifNote(3, 10, 1, 67, 0.7), motifNote(3, 12, 2, 72, 0.84), motifNote(3, 14, 2, 64, 0.76),
  ],
  // Sparse Phrygian threat with the Eb colour.
  delta: [
    motifNote(0, 0, 6, 74, 0.88), motifNote(0, 8, 6, 72, 0.8), motifNote(0, 14, 2, 75, 0.82),
    motifNote(1, 0, 4, 74, 0.86), motifNote(1, 4, 4, 72, 0.78), motifNote(1, 8, 8, 69, 0.84),
    motifNote(2, 0, 6, 75, 0.86), motifNote(2, 8, 4, 74, 0.8), motifNote(2, 12, 4, 72, 0.8),
    motifNote(3, 0, 4, 70, 0.82), motifNote(3, 4, 4, 69, 0.8), motifNote(3, 8, 4, 72, 0.82), motifNote(3, 12, 4, 69, 0.84),
  ],
};

export const ARENA_MUSIC_CHAPTERS: readonly ArenaMusicChapter[] = [
  {
    index: 0, id: 'drop-in', label: 'DROP IN', startBar: 0, bars: 8,
    progression: ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'F', 'A'],
    drumPattern: 'K1', bassRiff: 'A', stabPattern: 'S1', leadMotif: null, leadTranspose: 0, arpVariant: 1, fillShape: 0,
    intensity: [2, 2, 3, 3, 4, 4, 5, 5],
    levels: { drums: 0.78, bass: 0.7, stab: 0.45, lead: 0, arp: 0.3, pad: 0.62 },
  },
  {
    index: 1, id: 'first-blood', label: 'FIRST BLOOD', startBar: 8, bars: 8,
    progression: ['Dm', 'F', 'Bb', 'C', 'Dm', 'F', 'Gm', 'A'],
    drumPattern: 'K1', bassRiff: 'A', stabPattern: 'S1', leadMotif: 'alpha', leadTranspose: 0, arpVariant: 0, fillShape: 1,
    intensity: [4, 4, 4, 4, 4, 4, 5, 5],
    levels: { drums: 0.9, bass: 0.85, stab: 0.6, lead: 0.8, arp: 0, pad: 0.25 },
  },
  {
    index: 2, id: 'contact-front', label: 'CONTACT FRONT', startBar: 16, bars: 8,
    progression: ['Bb', 'C', 'Dm', 'Dm', 'Bb', 'C', 'F', 'A'],
    drumPattern: 'K2', bassRiff: 'B', stabPattern: 'S2', leadMotif: 'gamma', leadTranspose: 0, arpVariant: 1, fillShape: 2,
    intensity: [4, 4, 4, 4, 4, 4, 5, 5],
    levels: { drums: 0.9, bass: 0.85, stab: 0.6, lead: 0.7, arp: 0.35, pad: 0.2 },
  },
  {
    index: 3, id: 'arena-lock', label: 'ARENA LOCK', startBar: 24, bars: 8,
    progression: ['Dm', 'Eb', 'Dm', 'C', 'Bb', 'C', 'Dm', 'A'],
    drumPattern: 'K1', bassRiff: 'A', stabPattern: 'S1', leadMotif: 'delta', leadTranspose: 0, arpVariant: 2, fillShape: 3,
    intensity: [4, 4, 5, 5, 4, 4, 5, 5],
    levels: { drums: 0.92, bass: 0.88, stab: 0.62, lead: 0.78, arp: 0.35, pad: 0.25 },
  },
  {
    index: 4, id: 'breach', label: 'BREACH', startBar: 32, bars: 8,
    progression: ['Gm', 'Gm', 'Bb', 'C', 'Dm', 'Dm', 'Eb', 'A'],
    drumPattern: 'K3', bassRiff: 'B', stabPattern: 'S2', leadMotif: 'alpha', leadTranspose: 0, arpVariant: 2, fillShape: 1,
    intensity: [2, 3, 3, 4, 4, 4, 5, 5],
    levels: { drums: 0.85, bass: 0.78, stab: 0.55, lead: 0.72, arp: 0.3, pad: 0.3 },
  },
  {
    index: 5, id: 'overrun', label: 'OVERRUN', startBar: 40, bars: 8,
    progression: ['Dm', 'C', 'Bb', 'A', 'Dm', 'C', 'Eb', 'A'],
    drumPattern: 'K3', bassRiff: 'C', stabPattern: 'S2', leadMotif: 'beta', leadTranspose: 0, arpVariant: 3, fillShape: 0,
    intensity: [5, 5, 5, 5, 5, 5, 5, 5],
    levels: { drums: 0.95, bass: 0.9, stab: 0.65, lead: 0.82, arp: 0.4, pad: 0.18 },
  },
  {
    index: 6, id: 'half-time-threat', label: 'HALF-TIME THREAT', startBar: 48, bars: 8,
    progression: ['Dm', 'Dm', 'F', 'F', 'Gm', 'Gm', 'A', 'A'],
    drumPattern: 'K4', bassRiff: 'D', stabPattern: 'S4', leadMotif: 'gamma', leadTranspose: 0, arpVariant: 0, fillShape: 2,
    intensity: [2, 2, 3, 3, 3, 3, 4, 4],
    levels: { drums: 0.7, bass: 0.6, stab: 0.45, lead: 0.55, arp: 0, pad: 0.5 },
  },
  {
    index: 7, id: 'counter-push', label: 'COUNTER PUSH', startBar: 56, bars: 8,
    progression: ['F', 'F', 'C', 'C', 'Gm', 'Gm', 'Bb', 'A'],
    drumPattern: 'K1', bassRiff: 'A', stabPattern: 'S3', leadMotif: 'alpha', leadTranspose: 3, arpVariant: 4, fillShape: 3,
    intensity: [4, 4, 4, 4, 4, 4, 5, 5],
    levels: { drums: 0.88, bass: 0.84, stab: 0.58, lead: 0.78, arp: 0.38, pad: 0.22 },
  },
  {
    index: 8, id: 'kill-zone', label: 'KILL ZONE', startBar: 64, bars: 8,
    progression: ['Dm', 'Dm', 'Eb', 'Eb', 'Dm', 'C', 'Bb', 'A'],
    drumPattern: 'K2', bassRiff: 'B', stabPattern: 'S1', leadMotif: 'gamma', leadTranspose: 0, arpVariant: 3, fillShape: 1,
    intensity: [3, 3, 4, 4, 5, 5, 5, 5],
    levels: { drums: 0.9, bass: 0.86, stab: 0.6, lead: 0.74, arp: 0.35, pad: 0.22 },
  },
  {
    index: 9, id: 'final-stand', label: 'FINAL STAND', startBar: 72, bars: 8,
    progression: ['Bb', 'Bb', 'C', 'C', 'Dm', 'Dm', 'Eb', 'A'],
    drumPattern: 'K3', bassRiff: 'C', stabPattern: 'S1', leadMotif: 'beta', leadTranspose: 0, arpVariant: 4, fillShape: 0,
    intensity: [5, 5, 5, 5, 5, 5, 5, 5],
    levels: { drums: 0.96, bass: 0.92, stab: 0.68, lead: 0.86, arp: 0.4, pad: 0.16 },
  },
  {
    index: 10, id: 'umbral-rise', label: 'UMBRAL RISE', startBar: 80, bars: 8,
    progression: ['Dm', 'F', 'Gm', 'A', 'Bb', 'C', 'Dm', 'A'],
    drumPattern: 'K1', bassRiff: 'A', stabPattern: 'S1', leadMotif: 'alpha', leadTranspose: 0, arpVariant: 5, fillShape: 2,
    intensity: [4, 4, 4, 5, 4, 4, 5, 5],
    levels: { drums: 0.9, bass: 0.86, stab: 0.64, lead: 0.82, arp: 0.44, pad: 0.24 },
  },
  {
    index: 11, id: 'full-sweep', label: 'FULL SWEEP', startBar: 88, bars: 8,
    progression: ['Bb', 'C', 'Dm', 'F', 'Bb', 'C', 'A', 'A'],
    drumPattern: 'K3', bassRiff: 'B', stabPattern: 'S1', leadMotif: 'beta', leadTranspose: 0, arpVariant: 5, fillShape: 3,
    intensity: [5, 5, 5, 5, 5, 5, 5, 5],
    levels: { drums: 1, bass: 0.95, stab: 0.72, lead: 0.9, arp: 0.42, pad: 0.18 },
  },
];

const PROGRESSION_CELLS: readonly (readonly ArenaChordName[])[] = [
  ['Dm', 'Dm', 'Bb', 'C'],
  ['Dm', 'F', 'Gm', 'A'],
  ['Bb', 'C', 'Dm', 'Eb'],
  ['Gm', 'Bb', 'C', 'A'],
  ['F', 'C', 'Dm', 'A'],
  ['Dm', 'Eb', 'Bb', 'A'],
];

const DRUM_IDS: readonly ArenaDrumPatternId[] = ['K1', 'K2', 'K3', 'K4'];
const BASS_IDS: readonly ArenaBassRiffId[] = ['A', 'B', 'C', 'D'];
const STAB_IDS: readonly ArenaStabPatternId[] = ['S1', 'S2', 'S3', 'S4'];
const MOTIF_IDS: readonly ArenaMotifId[] = ['alpha', 'beta', 'gamma', 'delta'];

function normalizeBar(bar: number): number {
  if (!Number.isFinite(bar)) return 0;
  return Math.max(0, Math.floor(bar));
}

const D_MINOR_SCALE_PCS = new Set([0, 2, 4, 5, 7, 9, 10]);

/** Keep transposed lead notes inside D minor, with Eb on Eb chords and C# on A chords. */
function fitLeadToChord(midi: number, chordName: ArenaChordName): number {
  let m = midi;
  let pc = ((m % 12) + 12) % 12;
  if (chordName === 'A' && pc === 0) m += 1;
  else if (chordName === 'Eb' && pc === 4) m -= 1;
  pc = ((m % 12) + 12) % 12;
  if (D_MINOR_SCALE_PCS.has(pc) || (chordName === 'Eb' && pc === 3) || (chordName === 'A' && pc === 1)) return m;
  let down = 1;
  while (down < 12 && !D_MINOR_SCALE_PCS.has((pc - down + 12) % 12)) down += 1;
  let up = 1;
  while (up < 12 && !D_MINOR_SCALE_PCS.has((pc + up) % 12)) up += 1;
  return down <= up ? m - down : m + up;
}

/** Deterministic 32-bit avalanche mix for endless block variation. */
function hash32(value: number, salt: number): number {
  let x = (((Math.floor(value) % 0x100000000) + salt) >>> 0);
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

interface GeneratedBlock {
  progression: ArenaChordName[];
  intensity: number[];
  layers: ArenaMusicLayers;
  drumPattern: ArenaDrumPatternId;
  bassRiff: ArenaBassRiffId;
  stabPattern: ArenaStabPatternId;
  arpVariant: number;
  leadMotif: ArenaMotifId;
  leadTranspose: number;
  leadOctave: number;
  fillShape: number;
  fillBarInBlock: number;
  riserBarInBlock: number;
  seed: number;
}

function generatedBlock(blockIndex: number): GeneratedBlock {
  // Each musical choice draws from its own hashed salt so fields vary independently.
  const pick = (salt: number, size: number) => hash32(blockIndex, salt) % size;
  const rotate = pick(0x3c6ef372, ARENA_MUSIC_GENERATION_BARS);
  let progression = [
    ...PROGRESSION_CELLS[pick(0x1a2b3c4d, PROGRESSION_CELLS.length)],
    ...PROGRESSION_CELLS[pick(0x2f8e4b1d, PROGRESSION_CELLS.length)],
  ];
  if (rotate > 0) progression = [...progression.slice(rotate), ...progression.slice(0, rotate)];
  const baseIntensity = 3 + pick(0x4f1bbcdc, 3);
  const spark = hash32(blockIndex, 0x5bd1e995);
  const intensity = Array.from({ length: ARENA_MUSIC_GENERATION_BARS }, (_, b) => {
    let value = baseIntensity;
    if (b === 0) value = Math.max(3, baseIntensity - 1);
    if (((spark >>> (b * 3)) & 7) === 0) value -= 1;
    return Math.max(2, Math.min(5, value));
  });
  return {
    progression,
    intensity,
    layers: {
      drums: round3(0.81 + pick(0x68e31da4, 4) * 0.06),
      bass: round3(0.72 + pick(0x70f4f1a7, 4) * 0.07),
      stab: round3(0.46 + pick(0x7a1c9d3b, 4) * 0.07),
      lead: round3(0.62 + pick(0x85ebca6b, 4) * 0.08),
      arp: round3(0.24 + pick(0x91e10da5, 4) * 0.07),
      pad: round3(0.16 + pick(0x9e3779b1, 4) * 0.07),
    },
    drumPattern: DRUM_IDS[pick(0xa511e9b3, DRUM_IDS.length)],
    bassRiff: BASS_IDS[pick(0xb5297a4d, BASS_IDS.length)],
    stabPattern: STAB_IDS[pick(0xc2b2ae35, STAB_IDS.length)],
    arpVariant: 1 + pick(0xd01f1237, ARP_PATTERNS.length),
    leadMotif: MOTIF_IDS[pick(0xdd7a5b91, MOTIF_IDS.length)],
    leadTranspose: -5 + pick(0xe6c7e2b3, 11),
    leadOctave: pick(0xf0c8b3a5, 8) === 0 ? 1 : 0,
    fillShape: pick(0xfb1b2c3d, 4),
    fillBarInBlock: pick(0x0d4e5f61, ARENA_MUSIC_GENERATION_BARS),
    riserBarInBlock: pick(0x1f7a8b9c, ARENA_MUSIC_GENERATION_BARS),
    seed: hash32(blockIndex, 0x51ed270b),
  };
}

function barLayers(base: ArenaMusicLayers, intensity: number): ArenaMusicLayers {
  const factor = 0.55 + 0.09 * intensity;
  return {
    drums: round3(base.drums * factor),
    bass: round3(intensity >= 2 ? base.bass * factor : 0),
    stab: round3(base.stab * factor * (intensity >= 3 ? 1 : 0.55)),
    lead: round3(base.lead * factor * (intensity >= 3 ? 1 : 0)),
    arp: round3(base.arp * factor * (intensity >= 3 ? 1 : 0)),
    pad: round3(base.pad * (intensity <= 2 ? 1 : 0.8)),
  };
}

function layerKey(layers: ArenaMusicLayers): string {
  return [layers.drums, layers.bass, layers.stab, layers.lead, layers.arp, layers.pad]
    .map((value) => value.toFixed(3))
    .join('/');
}

function scriptedBlockSignature(chapter: ArenaMusicChapter): string {
  return `S${chapter.index}:${chapter.id}:${chapter.progression.join('')}:${chapter.drumPattern}:${chapter.bassRiff}:${chapter.stabPattern}:${chapter.arpVariant}:${chapter.leadMotif ?? 'none'}:${chapter.leadTranspose}:${chapter.intensity.join('')}:${chapter.fillShape}:${layerKey(chapter.levels)}`;
}

function generatedBlockInfo(blockIndex: number): { block: GeneratedBlock; signature: string } {
  const block = generatedBlock(blockIndex);
  const signature = `G:${block.progression.join('')}:${block.drumPattern}:${block.bassRiff}:${block.stabPattern}:${block.arpVariant}:${block.leadMotif}:${block.leadTranspose}:${block.leadOctave}:${block.intensity.join('')}:${block.fillShape}:f${block.fillBarInBlock}:r${block.riserBarInBlock}:${layerKey(block.layers)}`;
  return { block, signature };
}

export interface ArenaSectionInfo {
  id: string;
  label: string;
  scripted: boolean;
  chapterIndex: number | null;
  blockIndex: number;
  startBar: number;
}

export function arenaSectionAt(bar: number): ArenaSectionInfo {
  const absoluteBar = normalizeBar(bar);
  const blockIndex = Math.floor(absoluteBar / ARENA_MUSIC_CHAPTER_BARS);
  if (absoluteBar < ARENA_MUSIC_SCRIPTED_BARS) {
    const chapter = ARENA_MUSIC_CHAPTERS[blockIndex];
    return {
      id: chapter.id,
      label: chapter.label,
      scripted: true,
      chapterIndex: chapter.index,
      blockIndex,
      startBar: chapter.startBar,
    };
  }
  return {
    id: 'endless-ops',
    label: 'ENDLESS OPS',
    scripted: false,
    chapterIndex: null,
    blockIndex,
    startBar: blockIndex * ARENA_MUSIC_GENERATION_BARS,
  };
}

export interface ArenaBarPlan {
  bar: number;
  barInBlock: number;
  blockIndex: number;
  scripted: boolean;
  chapterIndex: number | null;
  id: string;
  label: string;
  section: ArenaSectionInfo;
  chordName: ArenaChordName;
  bassHz: number;
  chordHz: number[];
  stabHz: number[];
  intensity: number;
  layers: ArenaMusicLayers;
  drumPattern: ArenaDrumPatternId;
  bassRiff: ArenaBassRiffId;
  stabPattern: ArenaStabPatternId;
  arpVariant: number;
  leadMotif: ArenaMotifId | null;
  leadTranspose: number;
  leadOctave: number;
  fillBar: boolean;
  riserBar: boolean;
  fillShape: number;
  seed: number;
  blockSignature: string;
}

/** Signature of the 8-bar block that contains this bar. Generated blocks never include their index. */
export function arenaBarSignature(bar: number): string {
  const absoluteBar = normalizeBar(bar);
  const blockIndex = Math.floor(absoluteBar / ARENA_MUSIC_CHAPTER_BARS);
  if (absoluteBar < ARENA_MUSIC_SCRIPTED_BARS) return scriptedBlockSignature(ARENA_MUSIC_CHAPTERS[blockIndex]);
  return generatedBlockInfo(blockIndex).signature;
}

export function arenaBarPlanAt(bar: number): ArenaBarPlan {
  const absoluteBar = normalizeBar(bar);
  const blockIndex = Math.floor(absoluteBar / ARENA_MUSIC_CHAPTER_BARS);
  const barInBlock = absoluteBar % ARENA_MUSIC_CHAPTER_BARS;
  const section = arenaSectionAt(absoluteBar);
  if (absoluteBar < ARENA_MUSIC_SCRIPTED_BARS) {
    const chapter = ARENA_MUSIC_CHAPTERS[blockIndex];
    const intensity = chapter.intensity[barInBlock] ?? 4;
    const chord = CHORDS[chapter.progression[barInBlock] ?? 'Dm'];
    return {
      bar: absoluteBar,
      barInBlock,
      blockIndex,
      scripted: true,
      chapterIndex: chapter.index,
      id: chapter.id,
      label: chapter.label,
      section,
      chordName: chord.name,
      bassHz: chord.bassHz,
      chordHz: [...chord.tonesHz],
      stabHz: [...chord.stabHz],
      intensity,
      layers: barLayers(chapter.levels, intensity),
      drumPattern: chapter.drumPattern,
      bassRiff: chapter.bassRiff,
      stabPattern: chapter.stabPattern,
      arpVariant: chapter.arpVariant,
      leadMotif: chapter.leadMotif,
      leadTranspose: chapter.leadTranspose,
      leadOctave: 0,
      fillBar: barInBlock === ARENA_MUSIC_CHAPTER_BARS - 1,
      riserBar: barInBlock === ARENA_MUSIC_CHAPTER_BARS - 1,
      fillShape: chapter.fillShape,
      seed: hash32(chapter.index + 1, 0x2f6e2b1),
      blockSignature: scriptedBlockSignature(chapter),
    };
  }
  const { block, signature } = generatedBlockInfo(blockIndex);
  const intensity = block.intensity[barInBlock] ?? 4;
  const chord = CHORDS[block.progression[barInBlock] ?? 'Dm'];
  return {
    bar: absoluteBar,
    barInBlock,
    blockIndex,
    scripted: false,
    chapterIndex: null,
    id: 'endless-ops',
    label: 'ENDLESS OPS',
    section,
    chordName: chord.name,
    bassHz: chord.bassHz,
    chordHz: [...chord.tonesHz],
    stabHz: [...chord.stabHz],
    intensity,
    layers: barLayers(block.layers, intensity),
    drumPattern: block.drumPattern,
    bassRiff: block.bassRiff,
    stabPattern: block.stabPattern,
    arpVariant: block.arpVariant,
    leadMotif: block.leadMotif,
    leadTranspose: block.leadTranspose,
    leadOctave: block.leadOctave,
    fillBar: barInBlock === block.fillBarInBlock,
    riserBar: barInBlock === block.riserBarInBlock,
    fillShape: block.fillShape,
    seed: block.seed,
    blockSignature: signature,
  };
}

export interface ArenaMusicOptions {
  /** Effective volume (Master Volume x Music Volume), 0..1. */
  volume?: number;
  /** Test seam. Defaults to the browser AudioContext. */
  createAudioContext?: () => AudioContext;
}

export class ArenaMusic {
  private readonly createContext: () => AudioContext;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private drumGain: GainNode | null = null;
  private bassGain: GainNode | null = null;
  private stabGain: GainNode | null = null;
  private leadGain: GainNode | null = null;
  private arpGain: GainNode | null = null;
  private padGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private noiseDuration = NOISE_SECONDS;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly voices = new Set<AudioScheduledSourceNode>();
  private active = false;
  private suppressed = false;
  private disposed = false;
  private requestId = 0;
  private stepIndex = 0;
  private nextStepTime = 0;
  private volume: number;

  constructor(options: ArenaMusicOptions = {}) {
    this.volume = clamp01(options.volume ?? 0.36);
    this.createContext = options.createAudioContext ?? (() => {
      const Ctor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio is not supported');
      return new Ctor();
    });
  }

  get isPlaying(): boolean {
    return this.active && !this.suppressed;
  }

  async play(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.active) return true;
    const requestId = ++this.requestId;
    try {
      const ctx = this.ensureGraph();
      const resumed = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
      await resumed;
      if (this.disposed || requestId !== this.requestId) return false;
      if ((ctx.state as string) === 'closed') return false;
      this.active = true;
      this.stepIndex = 0;
      if (this.suppressed) {
        this.fadeTo(SILENCE, 0.05);
      } else {
        this.fadeTo(this.volume, 0.35);
        this.startScheduler();
      }
      return true;
    } catch {
      if (requestId === this.requestId) this.active = false;
      return false;
    }
  }

  /** Fade out, stop scheduled voices and start again from the top on the next play(). */
  stop(): void {
    this.requestId += 1;
    this.active = false;
    this.clearTimer();
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.fadeTo(SILENCE, 0.05);
    this.stopVoices(now + 0.08);
  }

  /** Silence and pause scheduling while keeping the current step, then resume mid-stream. */
  setSuppressed(suppressed: boolean): void {
    if (this.suppressed === suppressed) return;
    this.suppressed = suppressed;
    if (!this.active || !this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    if (suppressed) {
      this.clearTimer();
      this.fadeTo(SILENCE, 0.03);
      this.stopVoices(now + 0.1);
    } else {
      this.fadeTo(this.volume, 0.3);
      this.startScheduler();
    }
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    if (this.active && !this.suppressed) this.fadeTo(this.volume, 0.08);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    this.requestId += 1;
    this.clearTimer();
    this.voices.clear();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.drumGain = null;
    this.bassGain = null;
    this.stabGain = null;
    this.leadGain = null;
    this.arpGain = null;
    this.padGain = null;
    this.noiseBuffer = null;
    if (ctx) {
      try {
        const closing = ctx.close();
        if (closing && typeof closing.catch === 'function') closing.catch(() => {});
      } catch {
        // The context may already be closed.
      }
    }
  }

  private fadeTo(target: number, timeConstant: number): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(Math.max(SILENCE, target), now, timeConstant);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private stopVoices(at: number): void {
    for (const source of this.voices) {
      try {
        source.stop(at);
      } catch {
        // The source already ended.
      }
    }
    // Fade-out stopped every voice; clear stale entries so they do not hold the voice cap.
    this.voices.clear();
  }

  private disconnectNodes(nodes: AudioNode[]): void {
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected.
      }
    }
  }

  private trackVoice(source: AudioScheduledSourceNode, extra: AudioNode[] = []): void {
    this.voices.add(source);
    source.onended = () => {
      this.voices.delete(source);
      this.disconnectNodes([source, ...extra]);
    };
  }

  private trackVoices(sources: AudioScheduledSourceNode[], extra: AudioNode[]): void {
    sources.forEach((source, index) => this.trackVoice(source, index === 0 ? extra : []));
  }

  private hasVoiceBudget(needed = 1): boolean {
    return this.voices.size + needed <= MAX_VOICES;
  }

  private ensureGraph(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = this.createContext();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = SILENCE;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.18;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    this.master = master;

    const makeLayer = () => {
      const layer = ctx.createGain();
      layer.gain.value = SILENCE;
      layer.connect(master);
      return layer;
    };
    this.drumGain = makeLayer();
    this.bassGain = makeLayer();
    this.stabGain = makeLayer();
    this.leadGain = makeLayer();
    this.arpGain = makeLayer();
    this.padGain = makeLayer();

    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = (60 / ARENA_MUSIC_BPM) * 0.75;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.26;
    const send = ctx.createGain();
    send.gain.value = 0.42;
    this.leadGain.connect(send);
    this.arpGain.connect(send);
    send.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(master);

    const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    this.noiseBuffer = buffer;
    this.noiseDuration = length / ctx.sampleRate;
    return ctx;
  }

  private startScheduler(): void {
    const ctx = this.ctx;
    if (!ctx || this.timer !== null) return;
    this.nextStepTime = ctx.currentTime + 0.12;
    this.tick();
    this.timer = setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
  }

  private tick = (): void => {
    const ctx = this.ctx;
    if (!ctx || !this.active || this.suppressed || this.disposed) return;
    const now = ctx.currentTime;
    if (this.nextStepTime < now - 0.25) {
      // Hidden tabs slow timers: skip forward, never wrap or replay missed bars.
      const skip = Math.ceil((now + 0.06 - this.nextStepTime) / STEP_SECONDS);
      this.stepIndex += skip;
      this.nextStepTime += skip * STEP_SECONDS;
    }
    const horizon = now + SCHEDULE_AHEAD_SECONDS;
    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.stepIndex, this.nextStepTime);
      this.stepIndex += 1;
      this.nextStepTime += STEP_SECONDS;
    }
  };

  private applyMix(layers: ArenaMusicLayers, when: number): void {
    const set = (node: GainNode | null, value: number) => {
      if (node) node.gain.setTargetAtTime(Math.max(SILENCE, value), when, 0.1);
    };
    set(this.drumGain, layers.drums);
    set(this.bassGain, layers.bass);
    set(this.stabGain, layers.stab);
    set(this.leadGain, layers.lead);
    set(this.arpGain, layers.arp);
    set(this.padGain, layers.pad);
  }

  private scheduleStep(step: number, when: number): void {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const stepInBar = step % STEPS_PER_BAR;
    const plan = arenaBarPlanAt(bar);

    if (stepInBar === 0) {
      this.applyMix(plan.layers, when);
      if (plan.layers.pad > 0.01 && (plan.intensity <= 3 || plan.id === 'half-time-threat')) {
        this.playPad(when, BAR_SECONDS, plan.chordHz, plan.id === 'half-time-threat' ? 1450 : 1100);
      }
      if (plan.barInBlock === 0 && plan.intensity >= 4) this.playCrash(when, 0.9);
      if (plan.riserBar && plan.intensity >= 3) {
        this.playRiser(when, BAR_SECONDS * 0.95, 0.24);
      }
    }

    if (plan.layers.drums > 0.01) this.scheduleDrums(plan, stepInBar, when);
    if (plan.layers.bass > 0.01) this.scheduleBass(plan, stepInBar, when);
    if (plan.layers.stab > 0.01) this.scheduleStab(plan, stepInBar, when);
    if (plan.layers.arp > 0.01 && plan.arpVariant > 0) this.scheduleArp(plan, stepInBar, when);
    if (plan.layers.lead > 0.01 && plan.leadMotif) this.scheduleLead(plan, stepInBar, when);
  }

  private scheduleDrums(plan: ArenaBarPlan, stepInBar: number, when: number): void {
    const pattern = DRUM_PATTERNS[plan.drumPattern];
    const oddBar = plan.barInBlock % 2 === 1;
    const s = stepInBar;
    if (plan.intensity <= 1) {
      if (s % 4 === 0) this.playHat(when, 0.45, false);
      return;
    }

    let kick = pattern.kick.includes(s);
    if (!kick && oddBar && plan.drumPattern !== 'K4') {
      if (plan.drumPattern === 'K1' && s === 14) kick = true;
      if ((plan.drumPattern === 'K2' || plan.drumPattern === 'K3') && s === 10) kick = true;
    }
    if (plan.fillBar && plan.drumPattern === 'K3' && (s === 14 || s === 15)) kick = true;
    if (kick) this.playKick(when, s === 0 || s === 8 ? 0.95 : 0.8);

    let snare = pattern.snare.includes(s);
    if (!snare && plan.fillBar && s === 15) snare = true;
    if (!snare && plan.intensity >= 4 && (plan.drumPattern === 'K2' || plan.drumPattern === 'K3') && s === 15 && (plan.seed & 1) === 1) snare = true;
    if (snare) this.playSnare(when, s === 4 || s === 8 ? 0.92 : 0.7);

    let hatVel = 0;
    let open = false;
    const openAllowed = plan.drumPattern === 'K4' || plan.intensity >= 4;
    if (openAllowed && pattern.open.includes(s)) {
      open = true;
      hatVel = plan.drumPattern === 'K4' ? 0.62 : 0.75;
    } else if (pattern.hats === 'quarters') {
      if (s % 4 === 0) hatVel = 0.55;
    } else if (pattern.hats === 'eighths') {
      if (s % 2 === 0) hatVel = s % 4 === 0 ? 0.62 : 0.4;
    } else if (s % 2 === 0) {
      hatVel = s % 4 === 0 ? 0.62 : 0.42;
    } else if (plan.intensity >= 4) {
      hatVel = 0.22;
    }
    if (hatVel > 0) this.playHat(when, hatVel, open);

    if (plan.fillBar && s >= 12) {
      const shapes = [
        [196, 156, 118, 98],
        [220, 176, 132, 99],
        [180, 140, 110, 82],
        [208, 156, 124, 104],
      ];
      const shape = shapes[plan.fillShape % shapes.length];
      const index = s - 12;
      this.playTom(when, 0.6 + index * 0.06, shape[index]);
    } else if (plan.fillBar && plan.fillShape === 1 && s === 10) {
      this.playTom(when, 0.5, 176);
    }
  }

  private scheduleBass(plan: ArenaBarPlan, stepInBar: number, when: number): void {
    const offset = BASS_RIFFS[plan.bassRiff][stepInBar] ?? -1;
    if (offset < 0) return;
    const freq = plan.bassHz * Math.pow(2, offset / 12);
    const accent = stepInBar % 4 === 0 ? 1 : 0.86;
    const seedLift = ((plan.seed >>> (stepInBar % 29)) & 3) === 0 ? 1.06 : 1;
    this.playBass(when, STEP_SECONDS * 0.92, freq, Math.min(1.05, 0.78 * accent * seedLift));
  }

  private scheduleStab(plan: ArenaBarPlan, stepInBar: number, when: number): void {
    if (!STAB_PATTERNS[plan.stabPattern].includes(stepInBar)) return;
    const dur = STAB_GATES[plan.stabPattern] * STEP_SECONDS * 0.85;
    const vel = (stepInBar === 0 || stepInBar === 8 ? 0.88 : 0.74) * (0.9 + 0.1 * (plan.intensity / 5));
    this.playStab(when, plan.stabHz, dur, vel);
  }

  private scheduleArp(plan: ArenaBarPlan, stepInBar: number, when: number): void {
    const pattern = ARP_PATTERNS[(plan.arpVariant - 1) % ARP_PATTERNS.length];
    const index = pattern[stepInBar] ?? 0;
    const tones = plan.chordHz;
    const freq = (tones[index % tones.length] ?? tones[0]) * 2;
    const pan = (stepInBar + (plan.seed & 1)) % 2 === 0 ? -0.42 : 0.42;
    const vel = (stepInBar % 4 === 0 ? 0.6 : 0.46) * (0.85 + 0.15 * (plan.intensity / 5));
    this.playArp(when, freq, vel, pan, 0.11);
  }

  private scheduleLead(plan: ArenaBarPlan, stepInBar: number, when: number): void {
    if (!plan.leadMotif) return;
    const motif = LEAD_MOTIFS[plan.leadMotif];
    const motifBar = plan.barInBlock % 4;
    for (let i = 0; i < motif.length; i++) {
      const item = motif[i];
      if (item.bar !== motifBar || item.step !== stepInBar) continue;
      if (((plan.seed >>> (i % 29)) & 31) === 0) continue;
      let midi = item.midi + plan.leadTranspose + plan.leadOctave * 12;
      while (midi > 88) midi -= 12;
      while (midi < 57) midi += 12;
      midi = fitLeadToChord(midi, plan.chordName);
      const dur = item.len * STEP_SECONDS * 0.9;
      const vel = item.vel * (plan.barInBlock >= 4 ? 1 : 0.92);
      this.playLead(when, midiToHz(midi), dur, vel, false);
      // True octave harmony only: skip the doubling when the octave would leave the register.
      if (plan.intensity >= 5 && (plan.seed & 3) === 0 && midi + 12 <= 92 && this.hasVoiceBudget(3)) {
        this.playLead(when, midiToHz(fitLeadToChord(midi + 12, plan.chordName)), dur, vel * 0.4, true);
      }
    }
  }

  private playKick(t: number, vel: number): void {
    if (!this.hasVoiceBudget(1)) return;
    const ctx = this.ctx;
    if (!ctx || !this.drumGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.88 * Math.max(0.05, vel), t + 0.004);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + 0.22);
    osc.connect(env);
    env.connect(this.drumGain);
    osc.start(t);
    osc.stop(t + 0.26);
    this.trackVoice(osc, [env]);
  }

  private playSnare(t: number, vel: number): void {
    if (!this.hasVoiceBudget(2)) return;
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || !this.drumGain) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900, t);
    filter.Q.setValueAtTime(0.8, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.28 * Math.max(0.05, vel), t + 0.004);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + 0.16);
    source.connect(filter);
    filter.connect(env);
    env.connect(this.drumGain);
    source.start(t, (t * 3.7) % 0.3);
    source.stop(t + 0.21);
    this.trackVoice(source, [filter, env]);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(185, t);
    body.frequency.exponentialRampToValueAtTime(112, t + 0.09);
    const bodyEnv = ctx.createGain();
    bodyEnv.gain.setValueAtTime(SILENCE, t);
    bodyEnv.gain.linearRampToValueAtTime(0.15 * Math.max(0.05, vel), t + 0.004);
    bodyEnv.gain.exponentialRampToValueAtTime(SILENCE, t + 0.11);
    body.connect(bodyEnv);
    bodyEnv.connect(this.drumGain);
    body.start(t);
    body.stop(t + 0.14);
    this.trackVoice(body, [bodyEnv]);
  }

  private playHat(t: number, vel: number, open: boolean): void {
    if (open) this.playNoise(t, 0.15, 'highpass', 6800, 0.7, 0.13 * vel, 0.003);
    else this.playNoise(t, 0.045, 'highpass', 7600, 0.7, 0.1 * vel, 0.002);
  }

  private playTom(t: number, vel: number, freq: number): void {
    if (!this.hasVoiceBudget(1)) return;
    const ctx = this.ctx;
    if (!ctx || !this.drumGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.16);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.45 * Math.max(0.05, vel), t + 0.004);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + 0.2);
    osc.connect(env);
    env.connect(this.drumGain);
    osc.start(t);
    osc.stop(t + 0.24);
    this.trackVoice(osc, [env]);
  }

  private playNoise(t: number, dur: number, type: BiquadFilterType, freq: number, q: number, peak: number, attack: number): void {
    if (!this.hasVoiceBudget(1)) return;
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || !this.drumGain) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t);
    filter.Q.setValueAtTime(q, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(Math.max(SILENCE, peak), t + Math.max(0.002, attack));
    env.gain.exponentialRampToValueAtTime(SILENCE, t + Math.max(attack + 0.02, dur));
    source.connect(filter);
    filter.connect(env);
    env.connect(this.drumGain);
    const offset = dur >= 0.5 ? 0 : (t * 7.13) % Math.max(0.01, this.noiseDuration - dur - 0.06);
    source.start(t, offset);
    source.stop(t + dur + 0.05);
    this.trackVoice(source, [filter, env]);
  }

  private playCrash(t: number, vel: number): void {
    this.playNoise(t, 0.9, 'highpass', 4200, 0.6, 0.14 * vel, 0.008);
  }

  private playRiser(t: number, dur: number, peak: number): void {
    if (!this.hasVoiceBudget(1)) return;
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || !this.drumGain) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.1, t);
    filter.frequency.setValueAtTime(280, t);
    filter.frequency.exponentialRampToValueAtTime(3600, t + dur * 0.95);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(Math.max(SILENCE, peak), t + dur * 0.9);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + dur * 1.02);
    source.connect(filter);
    filter.connect(env);
    env.connect(this.drumGain);
    source.start(t, 0);
    source.stop(t + dur * 1.05);
    this.trackVoice(source, [filter, env]);
  }

  private playBass(t: number, dur: number, freq: number, vel: number): void {
    if (!this.hasVoiceBudget(2)) return;
    const ctx = this.ctx;
    if (!ctx || !this.bassGain) return;
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, t);
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, t);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(2, t);
    filter.frequency.setValueAtTime(Math.min(1500, 560 + freq * 2.2), t);
    filter.frequency.exponentialRampToValueAtTime(220, t + Math.max(0.07, dur));
    const sawGain = ctx.createGain();
    sawGain.gain.value = 0.42;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.4;
    const env = ctx.createGain();
    const peak = 0.52 * Math.max(0.05, vel);
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.008);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + Math.max(0.07, dur));
    saw.connect(sawGain);
    sub.connect(subGain);
    sawGain.connect(filter);
    subGain.connect(filter);
    filter.connect(env);
    env.connect(this.bassGain);
    const end = t + Math.max(0.07, dur) + 0.03;
    saw.start(t);
    sub.start(t);
    saw.stop(end);
    sub.stop(end);
    this.trackVoices([saw, sub], [filter, env, sawGain, subGain]);
  }

  private playStab(t: number, freqs: number[], dur: number, vel: number): void {
    if (!this.hasVoiceBudget(3) || freqs.length < 3) return;
    const ctx = this.ctx;
    if (!ctx || !this.stabGain) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(0.9, t);
    filter.frequency.setValueAtTime(2600, t);
    filter.frequency.exponentialRampToValueAtTime(800, t + Math.max(0.08, dur));
    const env = ctx.createGain();
    const peak = 0.2 * Math.max(0.05, vel);
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.005);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + Math.max(0.09, dur));
    filter.connect(env);
    env.connect(this.stabGain);
    const end = t + Math.max(0.09, dur) + 0.04;
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [filter, env];
    const specs: { type: OscillatorType; freq: number; detune: number; gain: number }[] = [
      { type: 'sawtooth', freq: freqs[0], detune: -4, gain: 0.5 },
      { type: 'sawtooth', freq: freqs[1], detune: 5, gain: 0.42 },
      { type: 'square', freq: freqs[2], detune: 0, gain: 0.3 },
    ];
    for (const spec of specs) {
      const osc = ctx.createOscillator();
      osc.type = spec.type;
      osc.frequency.setValueAtTime(spec.freq, t);
      osc.detune.setValueAtTime(spec.detune, t);
      const gain = ctx.createGain();
      gain.gain.value = spec.gain;
      osc.connect(gain);
      gain.connect(filter);
      osc.start(t);
      osc.stop(end);
      oscs.push(osc);
      nodes.push(gain);
    }
    this.trackVoices(oscs, nodes);
  }

  private playArp(t: number, freq: number, vel: number, pan: number, decay: number): void {
    if (!this.hasVoiceBudget(1)) return;
    const ctx = this.ctx;
    if (!ctx || !this.arpGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.14 * Math.max(0.05, vel), t + 0.005);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + decay);
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t);
    osc.connect(env);
    env.connect(panner);
    panner.connect(this.arpGain);
    osc.start(t);
    osc.stop(t + decay + 0.04);
    this.trackVoice(osc, [env, panner]);
  }

  private playPad(t: number, dur: number, tones: number[], cutoffHz: number): void {
    if (!this.hasVoiceBudget(8) || tones.length < 4) return;
    const ctx = this.ctx;
    if (!ctx || !this.padGain) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, t);
    filter.Q.setValueAtTime(0.6, t);
    const env = ctx.createGain();
    const release = 0.7;
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.42, t + 0.28);
    env.gain.setValueAtTime(0.42, t + dur);
    env.gain.linearRampToValueAtTime(SILENCE, t + dur + release);
    filter.connect(env);
    env.connect(this.padGain);
    const end = t + dur + release + 0.08;
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [filter, env];
    tones.slice(0, 4).forEach((freq, index) => {
      const tri = ctx.createOscillator();
      tri.type = 'triangle';
      tri.frequency.setValueAtTime(freq, t);
      tri.detune.setValueAtTime((index - 1.5) * 3, t);
      const triGain = ctx.createGain();
      triGain.gain.value = 0.17;
      tri.connect(triGain);
      triGain.connect(filter);
      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(freq, t);
      saw.detune.setValueAtTime(-6 + index * 2, t);
      const sawGain = ctx.createGain();
      sawGain.gain.value = 0.04;
      saw.connect(sawGain);
      sawGain.connect(filter);
      tri.start(t);
      saw.start(t);
      tri.stop(end);
      saw.stop(end);
      oscs.push(tri, saw);
      nodes.push(triGain, sawGain);
    });
    this.trackVoices(oscs, nodes);
  }

  private playLead(t: number, freq: number, dur: number, vel: number, quiet: boolean): void {
    if (!this.hasVoiceBudget(3)) return;
    const ctx = this.ctx;
    if (!ctx || !this.leadGain) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(1, t);
    filter.frequency.setValueAtTime(quiet ? 2000 : 3000, t);
    const env = ctx.createGain();
    const peak = (quiet ? 0.055 : 0.14) * Math.max(0.05, vel);
    const attack = 0.03;
    const release = 0.16;
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(peak, t + attack);
    env.gain.setValueAtTime(peak, t + Math.max(attack + 0.02, dur - 0.08));
    env.gain.linearRampToValueAtTime(SILENCE, t + dur + release);
    filter.connect(env);
    env.connect(this.leadGain);
    const end = t + dur + release + 0.04;
    const specs: { type: OscillatorType; mult: number; detune: number; gain: number }[] = [
      { type: 'sawtooth', mult: 1, detune: 5, gain: 0.48 },
      { type: 'sawtooth', mult: 1, detune: -6, gain: 0.42 },
      { type: 'square', mult: 0.5, detune: 0, gain: 0.3 },
    ];
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [filter, env];
    for (const spec of specs) {
      const osc = ctx.createOscillator();
      osc.type = spec.type;
      osc.frequency.setValueAtTime(freq * spec.mult, t);
      osc.detune.setValueAtTime(spec.detune, t);
      const gain = ctx.createGain();
      gain.gain.value = spec.gain;
      osc.connect(gain);
      gain.connect(filter);
      osc.start(t);
      osc.stop(end);
      oscs.push(osc);
      nodes.push(gain);
    }
    this.trackVoices(oscs, nodes);
  }
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
