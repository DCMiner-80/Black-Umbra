import { DEFAULT_SETTINGS, type GameSettings, type MapCollider, type MapTheme, type Vec3, type WeaponId } from '../../shared/types';
import { TUNING_CONFIG } from '../../shared/tuning';
import {
  EnvironmentSampler,
  OcclusionCache,
  createEnvironmentResult,
  createOcclusionResult,
  createSpatialVoicePlan,
  createWhizPlan,
  isEnergyWeapon,
  planSpatialVoice,
  planWhiz,
  type EnvironmentResult,
  type OcclusionResult,
  type SpatialVoicePlan,
  type WhizPlan,
} from './acoustics';

type Bus = 'sfx' | 'music';

interface SpatialChain {
  input: GainNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  panner: StereoPannerNode;
}

const SPATIAL_CHAIN_COUNT = 16;
const WHIZ_MIN_ALONG = 0.75;
const VOICE_SLOT_COUNT = 128;
const VEHICLE_AUDIO_INTERVAL = 1 / 18;

// ---------------------------------------------------------------------------
// Procedural battle music synthesis (no audio files)
// ---------------------------------------------------------------------------

interface BattleStemBuffers {
  sampleRate: number;
  length: number;
  drums: AudioBuffer;
  bass: AudioBuffer;
  lead: AudioBuffer;
}

/** Battle groove tempo. Four bars loop as one seamless cycle. */
const BATTLE_BPM = 124;
const BATTLE_BARS = 4;
const BATTLE_STEPS_PER_BAR = 16;
const BATTLE_DRUMS_GAIN = 0.22;
const BATTLE_DRUMS_URGENT = 0.28;
const BATTLE_BASS_GAIN = 0.11;
const BATTLE_BASS_URGENT = 0.135;
const BATTLE_LEAD_GAIN = 0.0001;
const BATTLE_LEAD_URGENT = 0.16;
const BATTLE_FILTER_NORMAL_HZ = 6500;
const BATTLE_FILTER_URGENT_HZ = 14000;
/** D minor battle progression: Dm | Bb | F | C (bass roots D2, Bb1, F2, C2). */
const BATTLE_BASS_ROOTS = [73.42, 58.27, 87.31, 65.41];
const BATTLE_CHORDS: number[][] = [
  [293.66, 349.23, 440.0, 523.25, 587.33],
  [233.08, 293.66, 349.23, 440.0, 466.16],
  [349.23, 440.0, 523.25, 587.33, 698.46],
  [261.63, 329.63, 392.0, 440.0, 523.25],
];
const BATTLE_ARP_PATTERN = [0, 2, 4, 2, 1, 3, 4, 3, 0, 2, 4, 2, 3, 4, 2, 1];
const BATTLE_BASS_PATTERN = [0, 0, 0, 12, 0, 0, 7, 0, 0, 0, 0, 12, 0, 7, 12, 7];

/** Small deterministic PRNG so every match hears the same tight groove. */
function createBattleRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Keep at most two sample-rate stem sets cached (about 6 MB each at 48 kHz). */
const BATTLE_STEM_CACHE_LIMIT = 2;
/** Cached looping stems keyed by sample rate, shared across SoundSystem instances. */
const battleStemCache = new Map<number, BattleStemBuffers>();
/** Music stop fade time and smoothing constant. */
const BATTLE_FADE_SECONDS = 0.15;
const BATTLE_FADE_TAU = 0.03;
const WAVE_TABLE_SIZE = 2048;
const WAVE_TABLE_MASK = WAVE_TABLE_SIZE - 1;
const NOISE_TABLE_SIZE = 32768;
const NOISE_TABLE_MASK = NOISE_TABLE_SIZE - 1;
const bassWaveCache = new Map<number, Float32Array>();
const leadWaveCache = new Map<number, Float32Array>();

/** Band-limited single-cycle waveform tables so note synthesis avoids per-sample sin() calls. */
function buildWaveTable(freq: number, kind: 'bass' | 'lead'): Float32Array {
  const cache = kind === 'bass' ? bassWaveCache : leadWaveCache;
  const cached = cache.get(freq);
  if (cached) return cached;
  const table = new Float32Array(WAVE_TABLE_SIZE);
  const harmonics = kind === 'bass' ? 6 : 5;
  for (let k = 1; k <= harmonics; k++) {
    const inv = (kind === 'bass' || (k & 1) ? 1 : 0.5) / k;
    const phase = kind === 'lead' && (k & 1) === 0 ? 0.6 : 0;
    const step = (2 * Math.PI * k) / WAVE_TABLE_SIZE;
    for (let i = 0; i < WAVE_TABLE_SIZE; i++) table[i] += Math.sin(step * i + phase) * inv;
  }
  if (cache.size >= 64) cache.clear();
  cache.set(freq, table);
  return table;
}

/** Remove non-finite samples, optionally strip DC, and normalize all channels to one shared peak. */
function finalizeStems(channels: Float32Array[], targetPeak: number, removeDc = false): void {
  let peak = 0;
  for (const data of channels) {
    const n = data.length;
    if (n <= 0) continue;
    if (removeDc) {
      let sum = 0;
      for (let i = 0; i < n; i++) {
        const v = data[i];
        if (Number.isFinite(v)) sum += v;
      }
      const mean = sum / n;
      for (let i = 0; i < n; i++) data[i] -= mean;
    }
    for (let i = 0; i < n; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) {
        data[i] = 0;
        continue;
      }
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
  }
  const scale = peak > 1e-6 ? targetPeak / peak : 0;
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) {
      const v = data[i] * scale;
      data[i] = Number.isFinite(v) ? v : 0;
    }
  }
}

/** Wrap an arbitrary start offset into [0, length). */
function wrapIndex(index: number, length: number): number {
  let i = index % length;
  if (i < 0) i += length;
  return i;
}

function writeKick(data: Float32Array, start: number, sr: number, amp: number, noise: Float32Array, noiseIdx: number): number {
  const n = data.length;
  const dur = Math.floor(sr * 0.3);
  const clickSamples = Math.max(1, Math.floor(sr * 0.008));
  const twoPiOverSr = (2 * Math.PI) / sr;
  const freqDecay = Math.exp(-26 / sr);
  const bodyDecay = Math.exp(-12.5 / sr);
  const invTaper = 1 / Math.max(1, sr * 0.3);
  let freqEnv = 1;
  let bodyEnv = 1;
  let phase = 0;
  let idx = wrapIndex(start, n);
  for (let i = 0; i < dur; i++) {
    phase += (46 + 124 * freqEnv) * twoPiOverSr;
    let v = Math.sin(phase) * bodyEnv * (1 - Math.min(1, i * invTaper)) * 0.92;
    if (i < clickSamples) v += noise[(noiseIdx++) & NOISE_TABLE_MASK] * (1 - i / clickSamples) * 0.3;
    data[idx] += v * amp;
    if (++idx === n) idx = 0;
    freqEnv *= freqDecay;
    bodyEnv *= bodyDecay;
  }
  return noiseIdx;
}

function writeSnare(data: Float32Array, start: number, sr: number, amp: number, noise: Float32Array, noiseIdx: number): number {
  const n = data.length;
  const dur = Math.floor(sr * 0.2);
  const twoPiOverSr = (2 * Math.PI) / sr;
  const invTaper = 1 / Math.max(1, sr * 0.2);
  const envDecay = Math.exp(-21 / sr);
  const toneDecay = Math.exp(-32 / sr);
  const freqDecay = Math.exp(-40 / sr);
  let prev = 0;
  let hp = 0;
  let tonePhase = 0;
  let env = 1;
  let toneEnv = 1;
  let freqEnv = 1;
  let idx = wrapIndex(start, n);
  for (let i = 0; i < dur; i++) {
    const nz = noise[(noiseIdx++) & NOISE_TABLE_MASK];
    hp = 0.72 * (hp + nz - prev);
    prev = nz;
    tonePhase += (170 + 45 * freqEnv) * twoPiOverSr;
    const tone = Math.sin(tonePhase) * toneEnv * 0.5;
    data[idx] += (hp * 0.72 + tone) * env * (1 - Math.min(1, i * invTaper)) * amp;
    if (++idx === n) idx = 0;
    env *= envDecay;
    toneEnv *= toneDecay;
    freqEnv *= freqDecay;
  }
  return noiseIdx;
}

function writeHat(data: Float32Array, start: number, sr: number, amp: number, decay: number, noise: Float32Array, noiseIdx: number): number {
  const n = data.length;
  const dur = Math.max(8, Math.min(Math.floor(sr * 0.95), Math.floor(sr * Math.max(0.05, decay * 6))));
  const decayStep = Math.exp(-1 / Math.max(1, decay * sr));
  let prev = 0;
  let hp = 0;
  let env = 1;
  let idx = wrapIndex(start, n);
  for (let i = 0; i < dur; i++) {
    const nz = noise[(noiseIdx++) & NOISE_TABLE_MASK];
    hp = 0.5 * (hp + nz - prev);
    prev = nz;
    data[idx] += hp * env * amp;
    if (++idx === n) idx = 0;
    env *= decayStep;
  }
  return noiseIdx;
}

function writeTom(data: Float32Array, start: number, sr: number, amp: number, freq: number): void {
  const n = data.length;
  const dur = Math.floor(sr * 0.25);
  const twoPiOverSr = (2 * Math.PI) / sr;
  const freqDecay = Math.exp(-18 / sr);
  const ampDecay = Math.exp(-16 / sr);
  let freqEnv = 1;
  let env = 1;
  let phase = 0;
  let idx = wrapIndex(start, n);
  for (let i = 0; i < dur; i++) {
    phase += freq * (0.72 + 0.28 * freqEnv) * twoPiOverSr;
    data[idx] += Math.sin(phase) * env * amp;
    if (++idx === n) idx = 0;
    freqEnv *= freqDecay;
    env *= ampDecay;
  }
}

/** Driving bass note: band-limited saw harmonics through a decaying two-pole lowpass. */
function writeBassNote(data: Float32Array, start: number, durSamples: number, sr: number, freq: number, amp: number): void {
  const n = data.length;
  const table = buildWaveTable(freq, 'bass');
  const posStep = (freq / sr) * WAVE_TABLE_SIZE;
  const attackSamples = Math.max(1, Math.round(sr * 0.004));
  const releaseSamples = Math.max(1, Math.round(sr * 0.015));
  const decayStep = Math.exp(-12 / sr);
  const filterDecayStep = Math.exp((-16 * 32) / sr);
  let pos = 0;
  let lp1 = 0;
  let lp2 = 0;
  let decayEnv = 1;
  let filterEnv = 1;
  let coeff = 0.25;
  let idx = wrapIndex(start, n);
  for (let i = 0; i < durSamples; i++) {
    const i0 = pos | 0;
    const frac = pos - i0;
    const a = table[i0 & WAVE_TABLE_MASK];
    const b = table[(i0 + 1) & WAVE_TABLE_MASK];
    const raw = a + (b - a) * frac;
    pos += posStep;
    if (pos >= WAVE_TABLE_SIZE) pos -= WAVE_TABLE_SIZE;
    if ((i & 31) === 0) {
      const fc = 220 + 1500 * filterEnv;
      coeff = 1 - Math.exp((-2 * Math.PI * fc) / sr);
    }
    lp1 += coeff * (raw - lp1);
    lp2 += coeff * (lp1 - lp2);
    const attack = i < attackSamples ? i / attackSamples : 1;
    let release = (durSamples - i) / releaseSamples;
    if (release > 1) release = 1;
    data[idx] += lp2 * attack * release * (0.55 + 0.45 * decayEnv) * amp;
    if (++idx === n) idx = 0;
    decayEnv *= decayStep;
    if ((i & 31) === 31) filterEnv *= filterDecayStep;
  }
}

/** Aggressive synth ostinato note with ping-pong delay taps written into the stereo buffer. */
function writeLeadNote(
  left: Float32Array,
  right: Float32Array,
  start: number,
  durSamples: number,
  sr: number,
  freq: number,
  amp: number,
  delaySamples: number,
): void {
  const n = left.length;
  const table = buildWaveTable(freq, 'lead');
  const posStep = (freq / sr) * WAVE_TABLE_SIZE;
  const attackSamples = Math.max(1, Math.round(sr * 0.003));
  const releaseSamples = Math.max(1, Math.round(sr * 0.012));
  const decayStep = Math.exp(-11 / sr);
  const filterDecayStep = Math.exp((-14 * 32) / sr);
  let pos = 0;
  let lp = 0;
  let decayEnv = 1;
  let filterEnv = 1;
  let coeff = 0.4;
  let iMain = wrapIndex(start, n);
  let iTap1 = wrapIndex(start + delaySamples, n);
  let iTap2 = wrapIndex(start + delaySamples * 2, n);
  let iTap3 = wrapIndex(start + delaySamples * 3, n);
  let iTap4 = wrapIndex(start + delaySamples * 4, n);
  for (let i = 0; i < durSamples; i++) {
    const i0 = pos | 0;
    const frac = pos - i0;
    const a = table[i0 & WAVE_TABLE_MASK];
    const b = table[(i0 + 1) & WAVE_TABLE_MASK];
    const raw = a + (b - a) * frac;
    pos += posStep;
    if (pos >= WAVE_TABLE_SIZE) pos -= WAVE_TABLE_SIZE;
    if ((i & 31) === 0) {
      const fc = 520 + 3200 * filterEnv;
      coeff = 1 - Math.exp((-2 * Math.PI * fc) / sr);
    }
    lp += coeff * (raw - lp);
    const attack = i < attackSamples ? i / attackSamples : 1;
    let release = (durSamples - i) / releaseSamples;
    if (release > 1) release = 1;
    const s = lp * attack * release * (0.4 + 0.6 * decayEnv) * amp;
    // Ping-pong echoes alternate right, left, right, left with equal energy per side.
    left[iMain] += s * 0.72;
    right[iMain] += s * 0.72;
    right[iTap1] += s * 0.34;
    left[iTap2] += s * 0.34;
    right[iTap3] += s * 0.18;
    left[iTap4] += s * 0.18;
    if (++iMain === n) iMain = 0;
    if (++iTap1 === n) iTap1 = 0;
    if (++iTap2 === n) iTap2 = 0;
    if (++iTap3 === n) iTap3 = 0;
    if (++iTap4 === n) iTap4 = 0;
    decayEnv *= decayStep;
    if ((i & 31) === 31) filterEnv *= filterDecayStep;
  }
}

function buildBattleStems(ctx: AudioContext, sr: number, length: number): BattleStemBuffers {
  const stepSamples = length / (BATTLE_BARS * BATTLE_STEPS_PER_BAR);
  const drumsBuf = ctx.createBuffer(1, length, sr);
  const bassBuf = ctx.createBuffer(1, length, sr);
  const leadBuf = ctx.createBuffer(2, length, sr);
  const drums = drumsBuf.getChannelData(0);
  const bass = bassBuf.getChannelData(0);
  const leadL = leadBuf.getChannelData(0);
  const leadR = leadBuf.getChannelData(1);
  const rng = createBattleRng(0x51f15e);
  const noise = new Float32Array(NOISE_TABLE_SIZE);
  const noiseRng = createBattleRng(0xc0ffee);
  for (let i = 0; i < NOISE_TABLE_SIZE; i++) noise[i] = noiseRng() * 2 - 1;
  let noiseIdx = 0;
  const at = (bar: number, step: number): number => Math.round((bar * BATTLE_STEPS_PER_BAR + step) * stepSamples);

  // Drums: four-on-floor kick, backbeat snare, 16th hats, crash, tom fill.
  for (let bar = 0; bar < BATTLE_BARS; bar++) {
    if (bar === 0 || bar === 2) noiseIdx = writeHat(drums, at(bar, 0), sr, 0.36, 0.16, noise, noiseIdx);
    for (let beat = 0; beat < 4; beat++) {
      noiseIdx = writeKick(drums, at(bar, beat * 4), sr, beat === 0 ? 1 : 0.86, noise, noiseIdx);
      for (let sub = 0; sub < 4; sub++) {
        const s = beat * 4 + sub;
        const accent = sub === 0 ? 0.19 : sub === 2 ? 0.15 : 0.085;
        if (bar % 2 === 1 && s === 14) noiseIdx = writeHat(drums, at(bar, s), sr, 0.2, 0.055, noise, noiseIdx);
        else noiseIdx = writeHat(drums, at(bar, s), sr, accent, 0.018 + (sub === 2 ? 0.01 : 0), noise, noiseIdx);
      }
    }
    noiseIdx = writeSnare(drums, at(bar, 4), sr, 0.95, noise, noiseIdx);
    noiseIdx = writeSnare(drums, at(bar, 12), sr, 1, noise, noiseIdx);
    if (bar === BATTLE_BARS - 1) {
      noiseIdx = writeKick(drums, at(bar, 14), sr, 0.72, noise, noiseIdx);
      writeTom(drums, at(bar, 13), sr, 0.62, 196);
      writeTom(drums, at(bar, 14), sr, 0.7, 156);
      writeTom(drums, at(bar, 15), sr, 0.76, 118);
    } else if (bar === 1) {
      writeTom(drums, at(bar, 15), sr, 0.3, 150);
    }
  }
  finalizeStems([drums], 0.82);

  // Bass: 16th-note D minor riff with octave and fifth jumps.
  for (let bar = 0; bar < BATTLE_BARS; bar++) {
    const root = BATTLE_BASS_ROOTS[bar % BATTLE_BASS_ROOTS.length];
    for (let s = 0; s < BATTLE_STEPS_PER_BAR; s++) {
      const semi = BATTLE_BASS_PATTERN[s];
      const freq = root * Math.pow(2, semi / 12);
      const gate = Math.max(64, Math.round(stepSamples * (s % 4 === 0 ? 0.82 : 0.66)));
      writeBassNote(bass, at(bar, s), gate, sr, freq, s % 4 === 0 ? 1 : 0.76);
    }
  }
  finalizeStems([bass], 0.78, true);

  // Lead: fast chord arpeggio with stereo delay, brought in by urgency.
  for (let bar = 0; bar < BATTLE_BARS; bar++) {
    const chord = BATTLE_CHORDS[bar % BATTLE_CHORDS.length];
    for (let s = 0; s < BATTLE_STEPS_PER_BAR; s++) {
      const tone = chord[BATTLE_ARP_PATTERN[s] % chord.length];
      const gate = Math.max(64, Math.round(stepSamples * 0.62));
      const accent = (s % 4 === 0 ? 1 : s % 2 === 0 ? 0.82 : 0.7) * (0.92 + rng() * 0.12);
      writeLeadNote(leadL, leadR, at(bar, s), gate, sr, tone, accent, Math.round(stepSamples * 3));
    }
  }
  // One shared peak across both channels keeps the stereo image balanced.
  finalizeStems([leadL, leadR], 0.72);

  return { sampleRate: sr, length, drums: drumsBuf, bass: bassBuf, lead: leadBuf };
}

/** Build or reuse the looping battle stems for this sample rate (bounded module-level cache). */
function getBattleStems(ctx: AudioContext): BattleStemBuffers {
  const rawSr = ctx.sampleRate;
  const sr = clampNumber(Number.isFinite(rawSr) ? rawSr : 48000, 8000, 96000, 48000);
  const expectedLength = Math.max(1, Math.round((sr * BATTLE_BARS * 4 * 60) / BATTLE_BPM));
  const cached = battleStemCache.get(sr);
  if (cached && cached.sampleRate === sr && cached.length === expectedLength) {
    // Refresh insertion order so the least recently used sample rate is evicted first.
    battleStemCache.delete(sr);
    battleStemCache.set(sr, cached);
    return cached;
  }
  const built = buildBattleStems(ctx, sr, expectedLength);
  battleStemCache.set(sr, built);
  while (battleStemCache.size > BATTLE_STEM_CACHE_LIMIT) {
    const oldest = battleStemCache.keys().next();
    if (oldest.done) break;
    battleStemCache.delete(oldest.value);
  }
  return built;
}

function clampNumber(v: number, lo: number, hi: number, fallback = lo): number {
  if (!Number.isFinite(v)) return fallback;
  return v < lo ? lo : v > hi ? hi : v;
}

/** Clamp a stored volume; missing/NaN/Infinity settings fall back to the defaults. */
function safeVolume(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : fallback;
}

const UNLOCK_EVENTS = ['pointerdown', 'mousedown', 'click', 'keydown', 'touchstart'] as const;

/**
 * Fully procedural WebAudio soundscape. No audio files are loaded.
 * AudioContext creation is delayed until the first user gesture.
 *
 * Spatial layer:
 * - Throttled/cached raycast occlusion between emitters and the listener camera.
 * - Pooled spatial voice chains: synth -> low-pass -> panner -> sfx bus (+ reverb send).
 * - Procedural convolver reverb crossfaded between open canyon slapback and tight
 *   metallic corridor tails by a throttled enclosure sampler.
 * - Ballistic / plasma near-miss whiz cues driven by closest-approach geometry.
 */
export class SoundSystem {
  private ctx: AudioContext | null = null;
  private masterIn: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbSend: GainNode | null = null;
  private convOpen: ConvolverNode | null = null;
  private convCorridor: ConvolverNode | null = null;
  private wetOpenGain: GainNode | null = null;
  private wetCorridorGain: GainNode | null = null;
  private impulseOpen: AudioBuffer | null = null;
  private impulseCorridor: AudioBuffer | null = null;
  private spatialChains: SpatialChain[] = [];
  private spatialCursor = 0;
  private noiseBuf: AudioBuffer | null = null;
  private settings: GameSettings;
  private muted = false;
  private disposed = false;
  private voices = 0;
  private readonly voiceEnds = new Float64Array(VOICE_SLOT_COUNT);
  private voiceSlotCursor = 0;
  private musicOn = false;
  private unlockAttached = false;
  private unlockListeners: { target: EventTarget; type: string; fn: EventListener; capture: boolean }[] = [];
  private visibilityHandler: (() => void) | null = null;
  private focusHandler: (() => void) | null = null;
  private musicNodes: {
    stop: (immediate?: boolean) => void;
    filter?: BiquadFilterNode;
    pulseGain?: GainNode;
    battleFilter?: BiquadFilterNode;
    drumsGain?: GainNode;
    bassGain?: GainNode;
    leadGain?: GainNode;
  } | null = null;
  private urgent = false;
  private engine: { osc1: OscillatorNode; osc2: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private vehicleAudioAt = -Infinity;
  private vehicleAudioSpeed = -1;
  private vehicleAudioBoost = false;
  private stepFlip = false;

  // Spatial state (number fields only, updated every frame with zero allocations).
  private colliders: MapCollider[] = [];
  private halfSize = 40;
  private worldReady = false;
  private listenerReady = false;
  private listenerX = 0;
  private listenerY = 0;
  private listenerZ = 0;
  private listenerYaw = 0;
  private lastWhizAt = -Infinity;
  private lastShellBounceAt = -Infinity;
  private lastEnvTargetAt = -Infinity;
  private readonly occlusionCache = new OcclusionCache(64);
  private readonly envSampler = new EnvironmentSampler();
  private readonly occOut: OcclusionResult = createOcclusionResult();
  private readonly envOut: EnvironmentResult = createEnvironmentResult();
  private readonly voicePlan: SpatialVoicePlan = createSpatialVoicePlan();
  private readonly whizPlan: WhizPlan = createWhizPlan();

  constructor(settings: GameSettings) {
    this.settings = { ...settings };
    this.attachUnlockListeners();
  }

  /**
   * Browsers only allow an AudioContext to start/resume inside a real user
   * gesture. The engine can call ensure() from asynchronous paths (pointer-lock
   * rejection fallback, visibility changes), so keep passive global gesture
   * listeners armed. They create the context on the first gesture and resume it
   * after any suspension (tab switch, audio device change, interrupted state).
   */
  private attachUnlockListeners(): void {
    if (this.unlockAttached || typeof window === 'undefined') return;
    this.unlockAttached = true;
    const onGesture = () => {
      this.ensure();
    };
    for (const type of UNLOCK_EVENTS) {
      try {
        window.addEventListener(type, onGesture, { passive: true, capture: true });
        this.unlockListeners.push({ target: window, type, fn: onGesture, capture: true });
      } catch {
        // Ignore unsupported listener targets.
      }
    }
    if (typeof document !== 'undefined') {
      this.visibilityHandler = () => {
        if (document.visibilityState === 'visible') this.resume();
      };
      try {
        document.addEventListener('visibilitychange', this.visibilityHandler);
      } catch {
        this.visibilityHandler = null;
      }
    }
    this.focusHandler = () => this.resume();
    try {
      window.addEventListener('focus', this.focusHandler);
    } catch {
      this.focusHandler = null;
    }
  }

  private detachUnlockListeners(): void {
    for (const l of this.unlockListeners) {
      try {
        l.target.removeEventListener(l.type, l.fn, { capture: l.capture });
      } catch {
        // Ignore.
      }
    }
    this.unlockListeners = [];
    if (this.visibilityHandler && typeof document !== 'undefined') {
      try {
        document.removeEventListener('visibilitychange', this.visibilityHandler);
      } catch {
        // Ignore.
      }
    }
    if (this.focusHandler && typeof window !== 'undefined') {
      try {
        window.removeEventListener('focus', this.focusHandler);
      } catch {
        // Ignore.
      }
    }
    this.visibilityHandler = null;
    this.focusHandler = null;
    this.unlockAttached = false;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get ready(): boolean {
    return this.ctx !== null;
  }

  // -------------------------------------------------------------------------
  // Spatial world / listener API
  // -------------------------------------------------------------------------

  /** Store map colliders/bounds for occlusion and reverb rays. Called after world init. */
  setAcousticWorld(colliders: MapCollider[], halfSize: number): void {
    this.colliders = colliders;
    this.halfSize = Number.isFinite(halfSize) && halfSize > 0 ? halfSize : 40;
    this.worldReady = true;
    this.occlusionCache.reset();
    this.envSampler.reset();
    this.lastEnvTargetAt = -Infinity;
  }

  /** Update listener (camera) pose. Stores plain numbers only. */
  setListener(x: number, y: number, z: number, yaw: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(yaw)) return;
    this.listenerX = x;
    this.listenerY = y;
    this.listenerZ = z;
    this.listenerYaw = yaw;
    this.listenerReady = true;
  }

  /**
   * Create (or resume) the audio graph. Safe to call repeatedly and safe to call
   * from non-gesture paths: gesture listeners attached in the constructor will
   * unlock/resume the context on the next real pointer/key/touch event.
   */
  ensure(): void {
    if (this.disposed) return;
    if (this.ctx) {
      if (this.ctx.state === 'closed') {
        this.clearGraph();
      } else {
        this.resume();
        return;
      }
    }
    if (typeof window === 'undefined') return;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    let ctx: AudioContext | null = null;
    try {
      ctx = new Ctor();
      this.attachUnlockListeners();

      const audioTune = TUNING_CONFIG.audio;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = audioTune.compressorThresholdDb;
      comp.knee.value = 20;
      comp.ratio.value = Math.max(1, audioTune.compressorRatio);
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      comp.connect(ctx.destination);
      this.ctx = ctx;
      this.compressor = comp;

      const master = ctx.createGain();
      master.gain.value = 1;
      master.connect(comp);
      this.masterIn = master;

      const sfx = ctx.createGain();
      sfx.connect(master);
      this.sfxBus = sfx;

      const music = ctx.createGain();
      music.connect(master);
      this.musicBus = music;

      // 1 second white-noise buffer.
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;

      this.buildSpatialGraph(ctx, sfx, master);
      this.applyGains();
      this.resume();
      // Sample the acoustic space right away so reverb settles before the first shot.
      this.lastEnvTargetAt = -Infinity;
    } catch {
      // Never leave a half-built graph or a silent broken context behind;
      // the next gesture retries cleanly from scratch.
      if (ctx) {
        try {
          const maybe = ctx.close() as unknown as Promise<void> | undefined;
          if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
        } catch {
          // Ignore.
        }
      }
      this.clearGraph();
    }
  }

  /** Resume suspended/interrupted contexts without ever letting a rejection escape. */
  private tryResume(ctx: AudioContext | null): void {
    if (!ctx) return;
    const state = ctx.state as string;
    if (state !== 'suspended' && state !== 'interrupted') return;
    try {
      const maybe = ctx.resume() as unknown as Promise<void> | undefined;
      if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
    } catch {
      // The next user gesture or visibility change retries.
    }
  }

  /** Reset all graph references without closing the context (caller closes it). */
  private clearGraph(): void {
    this.ctx = null;
    this.masterIn = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.compressor = null;
    this.reverbSend = null;
    this.convOpen = null;
    this.convCorridor = null;
    this.wetOpenGain = null;
    this.wetCorridorGain = null;
    this.impulseOpen = null;
    this.impulseCorridor = null;
    this.spatialChains = [];
    this.spatialCursor = 0;
    this.noiseBuf = null;
    this.engine = null;
    this.vehicleAudioAt = -Infinity;
    this.vehicleAudioSpeed = -1;
    this.vehicleAudioBoost = false;
    this.musicNodes = null;
    this.musicOn = false;
    this.voices = 0;
    this.voiceEnds.fill(0);
    this.voiceSlotCursor = 0;
  }

  private buildSpatialGraph(ctx: AudioContext, sfx: GainNode, master: GainNode): void {
    // Pooled spatial voice chains.
    this.spatialChains = [];
    this.spatialCursor = 0;
    for (let i = 0; i < SPATIAL_CHAIN_COUNT; i++) {
      try {
        if (typeof ctx.createStereoPanner !== 'function') break;
        const input = ctx.createGain();
        input.gain.value = 1;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = TUNING_CONFIG.audio.occlusion.openCutoffHz;
        filter.Q.value = TUNING_CONFIG.audio.occlusion.filterQ;
        const gain = ctx.createGain();
        gain.gain.value = 1;
        const panner = ctx.createStereoPanner();
        panner.pan.value = 0;
        input.connect(filter);
        filter.connect(gain);
        gain.connect(panner);
        panner.connect(sfx);
        this.spatialChains.push({ input, filter, gain, panner });
      } catch {
        // Spatial panning is optional; dry non-panned voices still work.
        break;
      }
    }

    // Procedural reverb: sfx send -> open/corridor convolvers -> crossfaded wet gains -> master.
    try {
      if (typeof ctx.createConvolver !== 'function') return;
      const send = ctx.createGain();
      send.gain.value = 0.5;
      sfx.connect(send);
      this.reverbSend = send;

      const bufOpen = this.buildImpulse(ctx, 'open');
      const bufCorr = this.buildImpulse(ctx, 'corridor');
      this.impulseOpen = bufOpen;
      this.impulseCorridor = bufCorr;
      if (!bufOpen || !bufCorr) return;

      const convOpen = ctx.createConvolver();
      convOpen.normalize = true;
      convOpen.buffer = bufOpen;
      const convCorr = ctx.createConvolver();
      convCorr.normalize = true;
      convCorr.buffer = bufCorr;
      const wetOpen = ctx.createGain();
      wetOpen.gain.value = 0.02;
      const wetCorr = ctx.createGain();
      wetCorr.gain.value = 0.0001;

      send.connect(convOpen);
      send.connect(convCorr);
      convOpen.connect(wetOpen);
      convCorr.connect(wetCorr);
      wetOpen.connect(master);
      wetCorr.connect(master);

      this.convOpen = convOpen;
      this.convCorridor = convCorr;
      this.wetOpenGain = wetOpen;
      this.wetCorridorGain = wetCorr;
    } catch {
      // Reverb is optional. Spatial dry voices continue to work without it.
      this.convOpen = null;
      this.convCorridor = null;
      this.wetOpenGain = null;
      this.wetCorridorGain = null;
    }
  }

  /**
   * Build a procedural stereo impulse response. Both buffers are allocated once
   * on ensure(); updateAcoustics only crossfades their wet gains.
   */
  private buildImpulse(ctx: AudioContext, kind: 'open' | 'corridor'): AudioBuffer | null {
    const rev = TUNING_CONFIG.audio.reverb;
    const sr = ctx.sampleRate;
    const seconds = kind === 'corridor'
      ? clampNumber(rev.corridorDecay, 0.35, 3.5)
      : clampNumber(rev.openDecay, 0.25, 2.5);
    const cutoff = kind === 'corridor'
      ? clampNumber(rev.corridorCutoffHz, 250, sr * 0.42)
      : clampNumber(rev.openCutoffHz, 400, sr * 0.42);
    const length = Math.max(1, Math.floor(sr * seconds));
    const buffer = ctx.createBuffer(2, length, sr);
    const lpCoeff = Math.exp((-2 * Math.PI * cutoff) / sr);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      if (kind === 'corridor') {
        // Dense, dark tail with metallic flutter taps.
        let lp = 0;
        for (let i = 0; i < length; i++) {
          const p = i / length;
          const n = Math.random() * 2 - 1;
          lp = n * (1 - lpCoeff) + lp * lpCoeff;
          const env = Math.pow(1 - p, 1.9) * Math.exp(-p * 2.2);
          data[i] = lp * env * 0.72;
        }
        const flutter = [0.011, 0.023, 0.037, 0.055, 0.079, 0.113];
        for (let k = 0; k < flutter.length; k++) {
          const start = Math.floor((flutter[k] + ch * 0.0017) * sr);
          const width = Math.max(4, Math.floor(sr * 0.004));
          const amp = 0.55 / (1 + k * 0.85);
          for (let j = 0; j < width && start + j < length; j++) {
            const e = 1 - j / width;
            data[start + j] += (Math.random() * 2 - 1) * amp * e * e;
          }
        }
      } else {
        // Open canyon: mostly dry, a few distinct slapback echoes plus a faint tail.
        let lp = 0;
        for (let i = 0; i < length; i++) {
          const p = i / length;
          const n = Math.random() * 2 - 1;
          lp = n * (1 - lpCoeff) + lp * lpCoeff;
          data[i] = lp * Math.pow(1 - p, 2.6) * 0.11;
        }
        const echoes = [0.095, 0.19, 0.31, 0.47, 0.68];
        // Bright slapback one-pole. This coefficient MUST stay below 1: an earlier
        // revision used lpCoeff * 3 (> 1 for open-air cutoffs), which made the IIR
        // explode to Infinity, turn the normalisation scale into 0 and leave NaNs
        // in the impulse buffer. A NaN impulse poisons the convolver and master
        // bus, causing crackles or total silence.
        const slapCutoff = Math.min(sr * 0.42, cutoff * 2.5);
        const slapCoeff = clampNumber(Math.exp((-2 * Math.PI * slapCutoff) / sr), 0.02, 0.92, 0.5);
        for (let k = 0; k < echoes.length; k++) {
          const start = Math.floor((echoes[k] + ch * 0.017 + k * 0.004) * sr);
          if (start >= length) continue;
          const width = Math.max(8, Math.floor(sr * (0.035 + k * 0.01)));
          const amp = 0.52 / (1 + k * 0.9);
          let slapLp = 0;
          for (let j = 0; j < width && start + j < length; j++) {
            const e = Math.pow(1 - j / width, 2.2);
            const n = (Math.random() * 2 - 1) * 0.7 + (Math.random() < 0.12 ? 0.4 : 0);
            slapLp = n * (1 - slapCoeff) + slapLp * slapCoeff;
            data[start + j] += slapLp * amp * e;
          }
        }
      }
      // Sanitize non-finite samples, then normalise peaks conservatively so wet
      // crossfades never clip the compressor and never contain NaN/Infinity.
      let peak = 0;
      for (let i = 0; i < length; i++) {
        const a = Math.abs(data[i]);
        if (!Number.isFinite(data[i])) {
          data[i] = 0;
        } else if (a > peak) {
          peak = a;
        }
      }
      if (peak > 0.98) {
        const scale = 0.98 / peak;
        for (let i = 0; i < length; i++) {
          const v = data[i] * scale;
          data[i] = Number.isFinite(v) ? v : 0;
        }
      } else if (peak > 0 && peak < 0.02) {
        // Keep the procedural tail audible even on quiet random seeds.
        const scale = 0.2 / peak;
        for (let i = 0; i < length; i++) {
          const v = data[i] * scale;
          data[i] = Number.isFinite(v) ? v : 0;
        }
      }
    }
    return buffer;
  }

  resume(): void {
    this.tryResume(this.ctx);
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyGains();
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setSettings(settings: GameSettings): void {
    this.settings = { ...this.settings, ...settings };
    this.applyGains();
  }

  private applyGains(): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.musicBus) return;
    const now = ctx.currentTime;
    const t = Number.isFinite(now) ? Math.max(0, now) : 0;
    const master = this.muted ? 0 : safeVolume(this.settings?.masterVolume, DEFAULT_SETTINGS.masterVolume);
    const sfx = master * safeVolume(this.settings?.sfxVolume, DEFAULT_SETTINGS.sfxVolume);
    const music = master * safeVolume(this.settings?.musicVolume, DEFAULT_SETTINGS.musicVolume);
    const sfxGain = Number.isFinite(sfx) ? sfx : 0;
    const musicGain = Number.isFinite(music) ? music : 0;
    try {
      this.sfxBus.gain.setTargetAtTime(sfxGain, t, 0.03);
      this.musicBus.gain.setTargetAtTime(musicGain, t, 0.08);
    } catch {
      // Ignore automation failures on a closing context.
    }
  }

  private bus(name: Bus): GainNode | null {
    return name === 'music' ? this.musicBus : this.sfxBus;
  }

  /** Reclaim expired voice slots without timers or allocations. */
  private pruneVoices(now: number): void {
    let active = 0;
    for (let i = 0; i < this.voiceEnds.length; i++) {
      const end = this.voiceEnds[i];
      if (end <= 0) continue;
      if (end <= now) this.voiceEnds[i] = 0;
      else active++;
    }
    this.voices = active;
  }

  private canPlay(priority = false): boolean {
    if (!this.ctx || this.ctx.state === 'closed' || this.muted) return false;
    if (this.ctx.state !== 'running') this.tryResume(this.ctx);
    this.pruneVoices(performance.now());
    const audioTune = TUNING_CONFIG.audio;
    const maxVoices = Math.max(4, Math.round(audioTune.maxVoices));
    const priorityLimit = Math.max(maxVoices, Math.round(audioTune.priorityVoiceLimit));
    if (!priority && this.voices >= maxVoices) return false;
    if (priority && this.voices >= priorityLimit) return false;
    return true;
  }

  private noteEnded(dur: number): void {
    const now = performance.now();
    this.pruneVoices(now);
    let slot = -1;
    for (let i = 0; i < this.voiceEnds.length; i++) {
      const idx = (this.voiceSlotCursor + i) % this.voiceEnds.length;
      if (this.voiceEnds[idx] <= 0) {
        slot = idx;
        break;
      }
    }
    if (slot < 0) return;
    this.voiceEnds[slot] = now + Math.max(30, dur * 1000 + 40);
    this.voiceSlotCursor = (slot + 1) % this.voiceEnds.length;
    this.voices++;
  }

  // -------------------------------------------------------------------------
  // Low level synth helpers. `dest` optionally routes into a spatial voice chain.
  // -------------------------------------------------------------------------

  private tone(
    type: OscillatorType,
    f0: number,
    f1: number,
    dur: number,
    gainVal: number,
    delay = 0,
    bus: Bus = 'sfx',
    lp?: number,
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const out: AudioNode | null = dest ?? this.bus(bus);
    if (!ctx || !out || ctx.state === 'closed') return;
    const baseT = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    const t0 = baseT + (Number.isFinite(delay) ? delay : 0);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(10, f0), t0);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainVal), t0 + Math.min(0.012, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    if (lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = lp;
      osc.connect(f);
      f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(out);
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
    this.noteEnded(dur + delay);
  }

  private noise(
    dur: number,
    gainVal: number,
    filterType: BiquadFilterType,
    f0: number,
    f1: number,
    q = 1,
    delay = 0,
    bus: Bus = 'sfx',
    dest?: AudioNode,
  ): void {
    const ctx = this.ctx;
    const out: AudioNode | null = dest ?? this.bus(bus);
    if (!ctx || !out || !this.noiseBuf || ctx.state === 'closed') return;
    const baseT = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    const t0 = baseT + (Number.isFinite(delay) ? delay : 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(20, f0), t0);
    if (f1 !== f0) filter.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = ctx.createGain();
    const peak = Math.max(0.0002, gainVal);
    const atk = Math.min(0.008, dur * 0.2);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(out);
    const start = Math.random() * 0.5;
    src.start(t0, start);
    src.stop(t0 + dur + 0.03);
    this.noteEnded(dur + delay);
  }

  private routeNoise(dest: AudioNode | null, dur: number, gainVal: number, filterType: BiquadFilterType, f0: number, f1: number, q = 1, delay = 0): void {
    this.noise(dur, gainVal, filterType, f0, f1, q, delay, 'sfx', dest ?? undefined);
  }

  private routeTone(dest: AudioNode | null, type: OscillatorType, f0: number, f1: number, dur: number, gainVal: number, delay = 0, lp?: number): void {
    this.tone(type, f0, f1, dur, gainVal, delay, 'sfx', lp, dest ?? undefined);
  }

  // -------------------------------------------------------------------------
  // Spatial routing
  // -------------------------------------------------------------------------

  /**
   * Borrow the next pooled spatial chain and configure its filter, gain and pan.
   * Returns null when audio has not been unlocked yet.
   */
  private acquireSpatialChain(cutoffHz: number, pan: number, cutoffSmooth = 0.018): SpatialChain | null {
    const ctx = this.ctx;
    if (!ctx || this.spatialChains.length === 0) return null;
    const chain = this.spatialChains[this.spatialCursor];
    this.spatialCursor = (this.spatialCursor + 1) % this.spatialChains.length;
    const rawT = ctx.currentTime;
    const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
    const occ = TUNING_CONFIG.audio.occlusion;
    const cutoff = clampNumber(cutoffHz, occ.minCutoffHz, occ.maxCutoffHz, occ.openCutoffHz);
    const smooth = clampNumber(cutoffSmooth, 0.004, 0.2, 0.018);
    try {
      chain.filter.Q.setTargetAtTime(Math.max(0.1, clampNumber(occ.filterQ, 0.1, 8, 0.7)), t, 0.02);
      chain.filter.frequency.cancelScheduledValues(t);
      chain.filter.frequency.setTargetAtTime(cutoff, t, smooth);
      chain.gain.gain.cancelScheduledValues(t);
      chain.gain.gain.setTargetAtTime(1, t, 0.01);
      chain.panner.pan.cancelScheduledValues(t);
      chain.panner.pan.setTargetAtTime(clampNumber(pan, -1, 1, 0), t, 0.014);
    } catch {
      // Ignore automation failures on a closing context.
    }
    return chain;
  }

  /** Cached occlusion for an emitter -> listener path. Zero allocations. */
  private occlude(ox: number, oy: number, oz: number, nowMs: number): OcclusionResult {
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    return this.occlusionCache.query(
      ox, oy, oz,
      this.listenerX, this.listenerY, this.listenerZ,
      this.colliders, this.halfSize, now, this.occOut,
    );
  }

  /**
   * Called once per frame. Only samples the enclosure (bounded ray fan) when
   * reverb.rayIntervalMs has elapsed, then smoothly re-targets the two wet gains.
   * Allocation-free hot path.
   */
  updateAcoustics(dt: number, nowMs: number): void {
    void dt;
    this.pruneVoices(performance.now());
    const ctx = this.ctx;
    if (!ctx || !this.worldReady || !this.listenerReady) return;
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    const sampled = this.envSampler.update(
      this.listenerX, this.listenerY, this.listenerZ,
      this.colliders, this.halfSize, now, this.envOut,
    );
    if (!sampled) return;
    const rev = TUNING_CONFIG.audio.reverb;
    const blend = clampNumber(rev.blendSpeed, 0.25, 12, 3.2);
    const tau = 1 / blend;
    const rawT = ctx.currentTime;
    const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
    const wetOpen = clampNumber(this.envOut.wetOpen, 0, 1.5, 0);
    const wetCorridor = clampNumber(this.envOut.wetCorridor, 0, 1.5, 0);
    try {
      if (this.wetOpenGain) this.wetOpenGain.gain.setTargetAtTime(wetOpen, t, tau);
      if (this.wetCorridorGain) this.wetCorridorGain.gain.setTargetAtTime(wetCorridor, t, tau);
    } catch {
      // Ignore automation failures on a closing context.
    }
    this.lastEnvTargetAt = now;
  }

  // -------------------------------------------------------------------------
  // Game sounds
  // -------------------------------------------------------------------------

  /** Direct gunfire (compatibility path + local shots). */
  shot(weapon: WeaponId, local: boolean, volume = 1): void {
    if (!this.canPlay()) return;
    const v = Math.max(0.0002, (local ? 1 : 0.62) * volume);
    this.synthShot(weapon, v, null, !local);
  }

  /**
   * Spatialized gunfire. Local shots bypass occlusion and stay centered at full
   * level. Remote shots use cached occlusion rays, distance rolloff and stereo pan.
   */
  shotAt(weapon: WeaponId, local: boolean, origin: Vec3, nowMs: number): void {
    if (local) {
      this.shot(weapon, true, 1);
      return;
    }
    if (!this.ctx || !this.canPlay()) return;
    if (!this.worldReady || !this.listenerReady) {
      this.shot(weapon, false, 1);
      return;
    }
    if (!origin || origin.length < 3) return;
    const ox = origin[0];
    const oy = origin[1];
    const oz = origin[2];
    const occ = this.occlude(ox, oy, oz, nowMs);
    const plan = planSpatialVoice(ox, oy, oz, this.listenerX, this.listenerY, this.listenerZ, this.listenerYaw, occ, this.voicePlan);
    if (!Number.isFinite(plan.gain) || plan.gain < 0.012) return;
    const chain = this.acquireSpatialChain(plan.cutoffHz, plan.pan, occ.occluded ? 0.012 : 0.02);
    const v = clampNumber(plan.gain * 0.92, 0.04, 0.95, 0.5);
    this.synthShot(weapon, v, chain ? chain.input : null, true);
  }

  private synthShot(weapon: WeaponId, v: number, dest: AudioNode | null, remote = false): void {
    switch (weapon) {
      case 'pulse': {
        for (let i = 0; i < 3; i++) {
          const d = i * 0.058;
          this.routeNoise(dest, 0.075, 0.34 * v, 'bandpass', 1900 - i * 160, 900, 1.1, d);
          this.routeTone(dest, 'triangle', 210 - i * 18, 72, 0.085, 0.2 * v, d);
          // Distant pulse fire drops the bright transient click that is masked by range/occlusion.
          if (!remote) this.routeTone(dest, 'square', 1350, 640, 0.024, 0.045 * v, d);
        }
        this.routeTone(dest, 'sine', 90, 48, 0.14, 0.22 * v);
        break;
      }
      case 'sidearm': {
        this.routeNoise(dest, 0.07, 0.36 * v, 'bandpass', 2500, 1100, 1.3);
        this.routeTone(dest, 'square', 320, 95, 0.065, 0.16 * v);
        this.routeTone(dest, 'sine', 120, 55, 0.12, 0.2 * v);
        break;
      }
      case 'shotgun': {
        this.routeNoise(dest, 0.24, 0.6 * v, 'lowpass', 1700, 260, 0.8);
        if (!remote) this.routeNoise(dest, 0.06, 0.35 * v, 'highpass', 1600, 900, 0.8);
        this.routeTone(dest, 'sine', 120, 36, 0.24, 0.5 * v);
        break;
      }
      case 'sniper': {
        this.routeNoise(dest, 0.32, 0.55 * v, 'highpass', 700, 500, 0.7);
        this.routeNoise(dest, 0.18, 0.35 * v, 'bandpass', 2800, 600, 0.9);
        this.routeTone(dest, 'sawtooth', 560, 62, 0.17, 0.28 * v);
        this.routeTone(dest, 'sine', 95, 40, 0.3, 0.4 * v);
        if (!remote) this.routeNoise(dest, 0.25, 0.15 * v, 'bandpass', 1200, 400, 0.6, 0.13);
        break;
      }
      case 'rocket': {
        this.routeNoise(dest, 0.55, 0.42 * v, 'bandpass', 280, 1400, 0.8);
        this.routeTone(dest, 'sawtooth', 74, 240, 0.36, 0.24 * v);
        if (!remote) this.routeNoise(dest, 0.35, 0.25 * v, 'lowpass', 500, 130, 0.7, 0.06);
        break;
      }
      case 'voidblade': {
        this.routeTone(dest, 'sawtooth', 170, 680, 0.13, 0.13 * v);
        this.routeTone(dest, 'sine', 520, 240, 0.16, 0.08 * v);
        this.routeNoise(dest, 0.11, 0.18 * v, 'highpass', 2200, 3400, 0.9);
        break;
      }
      case 'turret': {
        this.routeNoise(dest, 0.055, 0.3 * v, 'bandpass', 950, 520, 1.2);
        this.routeTone(dest, 'square', 150, 70, 0.065, 0.15 * v);
        this.routeTone(dest, 'sine', 88, 44, 0.1, 0.18 * v);
        break;
      }
      case 'smg': {
        // MP-7V Viper: crisp suppressed PDW snap + tight subsonic bolt pop.
        this.routeNoise(dest, 0.048, 0.28 * v, 'bandpass', 2400, 1150, 1.6);
        this.routeTone(dest, 'triangle', 260, 115, 0.045, 0.14 * v);
        if (!remote) this.routeTone(dest, 'square', 1600, 820, 0.018, 0.04 * v);
        break;
      }
      case 'dmr': {
        // M14-EBR Marksman: sharp 7.62mm supersonic crack + resonant punch.
        this.routeNoise(dest, 0.16, 0.48 * v, 'highpass', 1100, 620, 0.9);
        this.routeNoise(dest, 0.12, 0.36 * v, 'bandpass', 2400, 850, 1.1);
        this.routeTone(dest, 'sawtooth', 390, 78, 0.11, 0.24 * v);
        this.routeTone(dest, 'sine', 110, 44, 0.18, 0.32 * v);
        break;
      }
      case 'lmg': {
        // M249-S Sawtooth: heavy booming belt-fed thump + metallic action clack.
        this.routeNoise(dest, 0.11, 0.44 * v, 'bandpass', 1400, 520, 0.95);
        this.routeTone(dest, 'sawtooth', 180, 64, 0.095, 0.22 * v);
        this.routeTone(dest, 'sine', 96, 42, 0.15, 0.28 * v);
        if (!remote) this.routeNoise(dest, 0.032, 0.14 * v, 'highpass', 2600, 1900, 1.4, 0.012);
        break;
      }
      case 'gl': {
        // M32-X Thumper: unmistakable hollow pneumatic 40mm thoomp.
        this.routeTone(dest, 'sine', 210, 62, 0.19, 0.42 * v);
        this.routeTone(dest, 'triangle', 140, 48, 0.14, 0.24 * v);
        this.routeNoise(dest, 0.13, 0.28 * v, 'bandpass', 580, 240, 2.2);
        if (!remote) this.routeTone(dest, 'square', 340, 180, 0.035, 0.07 * v, 0.02);
        break;
      }
    }
  }

  reload(duration = 1.8): void {
    if (!this.canPlay()) return;
    const d = Math.min(3, Math.max(0.8, duration));
    this.noise(0.035, 0.16, 'bandpass', 2400, 1700, 3, 0.04);
    this.tone('square', 460, 300, 0.025, 0.05, 0.04);
    this.noise(0.05, 0.2, 'bandpass', 1600, 1100, 3, d * 0.52);
    this.tone('square', 320, 220, 0.03, 0.06, d * 0.52);
    this.noise(0.04, 0.22, 'bandpass', 2900, 1900, 3, d * 0.9);
    this.tone('square', 620, 380, 0.03, 0.07, d * 0.9);
  }

  empty(): void {
    if (!this.canPlay()) return;
    this.noise(0.025, 0.14, 'highpass', 2200, 1600, 2);
    this.tone('square', 1400, 900, 0.025, 0.05);
  }

  swap(): void {
    if (!this.canPlay()) return;
    this.noise(0.05, 0.14, 'bandpass', 1300, 2000, 2);
    this.tone('triangle', 420, 560, 0.05, 0.05);
  }

  hitmarker(kind: 'hit' | 'shield' | 'head' | 'kill'): void {
    if (!this.ctx || this.ctx.state === 'closed' || this.muted) return;
    if (kind === 'kill') {
      this.tone('triangle', 880, 900, 0.06, 0.14, 0, 'sfx');
      this.tone('triangle', 1320, 1760, 0.12, 0.14, 0.055);
      return;
    }
    if (!this.canPlay()) return;
    if (kind === 'shield') {
      this.noise(0.055, 0.16, 'bandpass', 3100, 2400, 2.2);
      this.tone('sine', 1500, 1200, 0.05, 0.07);
      return;
    }
    const base = kind === 'head' ? 1650 : 1150;
    this.tone('square', base, base * 0.76, 0.045, 0.085);
    this.noise(0.025, 0.1, 'highpass', 3200, 2800, 1);
  }

  shieldBreak(): void {
    if (!this.canPlay()) return;
    this.noise(0.3, 0.34, 'bandpass', 3000, 1200, 1.6);
    [1760, 2340, 2960].forEach((f, i) => this.tone('sine', f, f * 0.62, 0.22, 0.1, i * 0.03));
    this.tone('sine', 160, 60, 0.25, 0.24);
  }

  hurt(): void {
    if (!this.canPlay()) return;
    this.tone('sine', 125, 54, 0.15, 0.34);
    this.noise(0.1, 0.22, 'lowpass', 520, 180, 1);
  }

  /** Direct explosion (compatibility path). */
  explosion(volume = 1): void {
    if (!this.canPlay(true)) return;
    const v = Math.max(0.12, Math.min(1, volume));
    this.synthExplosion(v, null);
  }

  /** Spatialized explosion with cached occlusion and distance rolloff (priority voice). */
  explosionAt(x: number, y: number, z: number, nowMs: number): void {
    if (!this.ctx) return;
    if (!this.worldReady || !this.listenerReady) {
      this.explosion(1);
      return;
    }
    if (!this.canPlay(true)) return;
    const occ = this.occlude(x, y, z, nowMs);
    const plan = planSpatialVoice(x, y, z, this.listenerX, this.listenerY, this.listenerZ, this.listenerYaw, occ, this.voicePlan);
    if (!Number.isFinite(plan.gain)) return;
    const chain = this.acquireSpatialChain(plan.cutoffHz, plan.pan, occ.occluded ? 0.015 : 0.03);
    const v = clampNumber(plan.gain * 1.25, 0.08, 1.15, 0.5);
    this.synthExplosion(v, chain ? chain.input : null);
  }

  private synthExplosion(v: number, dest: AudioNode | null): void {
    this.routeNoise(dest, 0.7, 0.72 * v, 'lowpass', 1000, 70, 0.6);
    this.routeNoise(dest, 0.14, 0.4 * v, 'bandpass', 2400, 700, 0.7);
    this.routeTone(dest, 'sine', 92, 26, 0.6, 0.6 * v);
    this.routeTone(dest, 'sawtooth', 140, 42, 0.24, 0.18 * v);
  }

  /** Skybike M.O.A.B. release: heavy latch clunk and a long falling bomb whoosh. */
  moabLaunch(x: number, y: number, z: number, nowMs: number): void {
    if (!this.ctx) return;
    if (!this.worldReady || !this.listenerReady) {
      if (!this.canPlay(true)) return;
      this.synthMoabLaunch(0.85, null);
      return;
    }
    if (!this.canPlay(true)) return;
    const occ = this.occlude(x, y, z, nowMs);
    const plan = planSpatialVoice(x, y, z, this.listenerX, this.listenerY, this.listenerZ, this.listenerYaw, occ, this.voicePlan);
    if (!Number.isFinite(plan.gain)) return;
    const chain = this.acquireSpatialChain(Math.max(2200, plan.cutoffHz), plan.pan, 0.02);
    const v = clampNumber(plan.gain * 1.1, 0.28, 0.9, 0.5);
    this.synthMoabLaunch(v, chain ? chain.input : null);
  }

  private synthMoabLaunch(v: number, dest: AudioNode | null): void {
    this.routeNoise(dest, 0.09, 0.42 * v, 'bandpass', 900, 260, 1.8);
    this.routeTone(dest, 'sine', 120, 38, 0.22, 0.55 * v);
    this.routeNoise(dest, 1.35, 0.32 * v, 'bandpass', 1500, 180, 1.2, 0.05);
    this.routeTone(dest, 'sine', 520, 110, 1.25, 0.16 * v, 0.06);
    this.routeTone(dest, 'triangle', 260, 54, 1.45, 0.2 * v, 0.08);
  }

  /** M.O.A.B. nuclear detonation: the loudest and longest sound in the game. */
  moabAt(x: number, y: number, z: number, nowMs: number): void {
    if (!this.ctx) return;
    if (!this.worldReady || !this.listenerReady) {
      if (!this.canPlay(true)) return;
      this.synthMoab(1, null);
      return;
    }
    if (!this.canPlay(true)) return;
    const occ = this.occlude(x, y, z, nowMs);
    const plan = planSpatialVoice(x, y, z, this.listenerX, this.listenerY, this.listenerZ, this.listenerYaw, occ, this.voicePlan);
    if (!Number.isFinite(plan.gain)) return;
    // Blast bass carries through walls and terrain; keep the low-pass open so the boom stays huge at range.
    const chain = this.acquireSpatialChain(Math.max(3200, plan.cutoffHz), plan.pan, 0.02);
    const v = clampNumber(plan.gain * 1.6, 0.34, 1.2, 0.8);
    this.synthMoab(v, chain ? chain.input : null);
  }

  private synthMoab(v: number, dest: AudioNode | null): void {
    // Bright thermal flash crack, then a wall of low noise.
    this.routeNoise(dest, 0.09, 0.85 * v, 'highpass', 3200, 1200, 0.7);
    this.routeNoise(dest, 0.55, 1.0 * v, 'lowpass', 1800, 120, 0.6, 0.015);
    // Sub-bass pressure wave: layered detuned boom.
    this.routeTone(dest, 'sine', 64, 22, 1.9, 1.05 * v);
    this.routeTone(dest, 'triangle', 42, 16, 2.6, 0.9 * v, 0.02);
    this.routeTone(dest, 'sawtooth', 110, 28, 0.5, 0.32 * v, 0.01, 260);
    // Crackling fireball and tearing pressure front.
    this.routeNoise(dest, 0.42, 0.5 * v, 'bandpass', 2200, 800, 0.9, 0.08);
    this.routeNoise(dest, 1.1, 0.38 * v, 'lowpass', 700, 90, 0.8, 0.18);
    // Rolling rumble tail that carries across the whole map.
    this.routeNoise(dest, 3.4, 0.55 * v, 'lowpass', 260, 42, 0.9, 0.32);
    this.routeTone(dest, 'sine', 48, 18, 3.8, 0.62 * v, 0.28);
    this.routeNoise(dest, 2.8, 0.4 * v, 'lowpass', 190, 32, 0.7, 1.15);
    this.routeTone(dest, 'triangle', 34, 15, 3.2, 0.45 * v, 1.2);
    // Late mushroom-cloud rumble, drifting low drone and debris crackle.
    this.routeNoise(dest, 2.4, 0.3 * v, 'lowpass', 130, 30, 0.8, 2.4);
    this.routeTone(dest, 'sine', 30, 20, 4.5, 0.32 * v, 2.2);
    this.routeNoise(dest, 0.8, 0.16 * v, 'bandpass', 900, 240, 1.4, 1.6);
    this.routeNoise(dest, 0.6, 0.12 * v, 'bandpass', 1400, 500, 1.6, 3.0);
    this.routeNoise(dest, 1.8, 0.18 * v, 'lowpass', 160, 38, 0.9, 4.2);
  }

  /**
   * Small brass casing tinkle when a shell hits the deck. Spatialized and
   * occluded like other world sounds, with a short cooldown so bursts stay clean.
   */
  shellBounceAt(x: number, y: number, z: number, nowMs: number): void {
    if (!this.canPlay()) return;
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    if (now - this.lastShellBounceAt < 32) return;
    this.lastShellBounceAt = now;
    let dest: AudioNode | null = null;
    let v = 0.16;
    if (this.worldReady && this.listenerReady) {
      const occ = this.occlude(x, y, z, now);
      const plan = planSpatialVoice(x, y, z, this.listenerX, this.listenerY, this.listenerZ, this.listenerYaw, occ, this.voicePlan);
      if (!Number.isFinite(plan.gain) || plan.gain <= 0.015) return;
      const chain = this.acquireSpatialChain(Math.min(plan.cutoffHz, 7000), plan.pan, 0.008);
      dest = chain ? chain.input : null;
      v = clampNumber(plan.gain * 0.42, 0.015, 0.38, 0.12);
    }
    this.synthShellBounce(v, dest);
  }

  private synthShellBounce(v: number, dest: AudioNode | null): void {
    // Bright metallic click with two tiny inharmonic pings, like thin brass hitting concrete.
    this.routeNoise(dest, 0.045, 0.38 * v, 'bandpass', 4200, 2600, 2.2);
    this.routeTone(dest, 'sine', 2950, 2480, 0.11, 0.22 * v, 0.004);
    this.routeTone(dest, 'triangle', 4380, 4010, 0.075, 0.13 * v, 0.018);
  }

  /**
   * Supersonic bullet crack / plasma sizzle when an enemy round passes close to
   * the listener. Closest-approach test is pure; panned to the miss side. Whiz
   * cues bypass wall occlusion but run through a low-pass set by whiz.lowpassHz.
   */
  bulletWhiz(origin: Vec3, dir: Vec3, weapon: WeaponId, local: boolean, nowMs: number): void {
    if (local || weapon === 'rocket' || weapon === 'voidblade' || weapon === 'gl') return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed' || this.muted) return;
    if (!this.listenerReady) return;
    const whiz = TUNING_CONFIG.audio.whiz;
    if (!whiz.enabled) return;
    const now = Number.isFinite(nowMs) ? nowMs : 0;
    if (now - this.lastWhizAt < Math.max(0, whiz.cooldownMs)) return;
    if (!origin || origin.length < 3 || !dir || dir.length < 3) return;

    const energy = isEnergyWeapon(weapon);
    const wt = TUNING_CONFIG.weapons[weapon];
    const speed = wt && wt.tracerSpeed > 0 ? wt.tracerSpeed : 300;
    if (speed < whiz.minSpeed) return;
    const radius = Math.max(0.5, whiz.radius * (energy ? Math.max(0.25, whiz.plasmaRadiusMultiplier) : 1));

    const plan = planWhiz(
      origin[0], origin[1], origin[2],
      dir[0], dir[1], dir[2],
      this.listenerX, this.listenerY, this.listenerZ,
      this.listenerYaw, radius, this.whizPlan,
    );
    if (!plan.hit || plan.along < WHIZ_MIN_ALONG) return;
    this.pruneVoices(performance.now());
    if (this.voices >= Math.round(TUNING_CONFIG.audio.maxVoices)) return;
    this.tryResume(ctx);

    this.lastWhizAt = now;
    const chain = this.acquireSpatialChain(whiz.lowpassHz, plan.pan, 0.004);
    const dest = chain ? chain.input : null;
    if (energy) {
      const g = Math.max(0.02, whiz.sizzleGain);
      // Plasma sizzle: fast crack + sweeping band-passed energy burn + short whine.
      this.routeNoise(dest, 0.042, 0.34 * g, 'highpass', 3200, 4200, 0.9);
      this.routeNoise(dest, 0.15, 0.5 * g, 'bandpass', 1800, 4300, 2.4, 0.012);
      this.routeTone(dest, 'sawtooth', 2600, 880, 0.13, 0.16 * g, 0.012);
      this.routeNoise(dest, 0.06, 0.22 * g, 'bandpass', 2400, 1500, 2.8, 0.085);
    } else {
      const g = Math.max(0.02, whiz.crackGain);
      // Supersonic crack: very short transient, pitch-dropping snap and a small thump.
      this.routeNoise(dest, 0.03, 0.52 * g, 'highpass', 3600, 2800, 0.8);
      this.routeNoise(dest, 0.055, 0.34 * g, 'bandpass', 1900, 700, 1.1, 0.006);
      this.routeTone(dest, 'triangle', 1900, 520, 0.052, 0.28 * g, 0.004);
      this.routeNoise(dest, 0.085, 0.2 * g, 'lowpass', 420, 160, 0.9, 0.012);
    }
  }

  pickup(): void {
    if (!this.canPlay()) return;
    this.tone('triangle', 620, 680, 0.07, 0.1);
    this.tone('triangle', 930, 980, 0.1, 0.11, 0.07);
    this.noise(0.08, 0.06, 'highpass', 4000, 5500, 1);
  }

  flag(action: 'taken' | 'dropped' | 'returned' | 'captured'): void {
    if (!this.canPlay()) return;
    if (action === 'taken' || action === 'dropped') {
      this.tone('triangle', 420, 520, 0.09, 0.11);
      this.tone('triangle', 520, 620, 0.1, 0.1, 0.08);
    } else if (action === 'returned') {
      this.tone('triangle', 560, 660, 0.1, 0.11);
      this.tone('triangle', 660, 780, 0.12, 0.11, 0.09);
    } else {
      [440, 554, 659, 880].forEach((f, i) => {
        this.tone('triangle', f, f, 0.2, 0.13, i * 0.11);
        this.tone('square', f * 2, f * 2, 0.12, 0.03, i * 0.11);
      });
    }
  }

  announceTone(tone: 'info' | 'good' | 'warn' | 'bad' = 'info'): void {
    if (!this.canPlay()) return;
    if (tone === 'bad') {
      this.tone('sawtooth', 300, 180, 0.25, 0.1);
      this.tone('sawtooth', 220, 140, 0.3, 0.1, 0.18);
    } else if (tone === 'good') {
      this.tone('triangle', 523, 523, 0.13, 0.1);
      this.tone('triangle', 784, 784, 0.2, 0.1, 0.11);
    } else if (tone === 'warn') {
      this.tone('square', 370, 370, 0.12, 0.07);
      this.tone('square', 370, 370, 0.12, 0.07, 0.16);
    } else {
      this.tone('sine', 660, 720, 0.12, 0.08);
      this.tone('sine', 880, 940, 0.16, 0.08, 0.09);
    }
  }

  countdownBeep(final: boolean): void {
    if (!this.canPlay()) return;
    if (final) {
      this.tone('sawtooth', 98, 98, 0.75, 0.2, 0, 'sfx', 700);
      this.tone('sawtooth', 147, 147, 0.75, 0.15, 0, 'sfx', 900);
      this.tone('sine', 294, 294, 0.65, 0.16, 0.03);
      this.noise(0.5, 0.1, 'bandpass', 900, 1800, 0.8);
    } else {
      this.tone('sine', 880, 880, 0.14, 0.2);
      this.tone('square', 440, 440, 0.1, 0.05);
    }
  }

  spawn(): void {
    if (!this.canPlay()) return;
    this.noise(0.32, 0.16, 'bandpass', 420, 2700, 1.1);
    this.tone('sine', 260, 880, 0.28, 0.1);
    this.tone('triangle', 520, 1040, 0.2, 0.06, 0.05);
  }

  bubbleDeploy(): void {
    if (!this.canPlay()) return;
    this.tone('sine', 96, 58, 1.1, 0.22);
    this.tone('triangle', 390, 620, 0.5, 0.08);
    this.noise(0.35, 0.15, 'bandpass', 500, 1400, 1.2);
  }

  melee(hit: boolean, lunge = false): void {
    if (!this.canPlay()) return;
    this.noise(0.13, 0.2, 'bandpass', lunge ? 600 : 850, 1900, 1.4);
    this.tone('sine', lunge ? 150 : 190, 85, 0.14, 0.14);
    if (hit) {
      this.tone('sine', 150, 52, 0.18, 0.36, 0.02);
      this.noise(0.1, 0.32, 'lowpass', 1000, 250, 1, 0.02);
    }
  }

  jump(): void {
    if (!this.canPlay()) return;
    this.noise(0.09, 0.1, 'lowpass', 500, 900, 1);
    this.tone('sine', 190, 290, 0.1, 0.05);
  }

  land(): void {
    if (!this.canPlay()) return;
    this.noise(0.1, 0.2, 'lowpass', 280, 110, 1);
    this.tone('sine', 105, 60, 0.1, 0.14);
  }

  /** Heavy touchdown thud and dust-settle hiss for a landing Skybike or Gunship. */
  vehicleLand(volume = 1): void {
    if (!this.canPlay()) return;
    const v = clampNumber(volume, 0, 1, 1);
    if (v <= 0.01) return;
    this.noise(0.28, 0.34 * v, 'lowpass', 420, 95, 1);
    this.noise(0.14, 0.12 * v, 'bandpass', 1100, 420, 1.3, 0.02);
    this.tone('sine', 92, 42, 0.3, 0.4 * v);
    this.tone('triangle', 58, 34, 0.42, 0.24 * v, 0.02);
    this.tone('sine', 1240, 920, 0.08, 0.03 * v, 0.05);
  }

  /** Radio-style wreck alert when a vehicle is destroyed. `near` is 0..1 proximity. */
  vehicleDestroyedCue(near = 1): void {
    if (!this.canPlay()) return;
    const v = clampNumber(near, 0, 1, 1);
    if (v <= 0.01) return;
    this.noise(0.3, 0.17 * v, 'lowpass', 360, 120, 1);
    this.tone('sawtooth', 180, 82, 0.22, 0.11 * v);
    this.tone('square', 470, 330, 0.08, 0.05 * v, 0.04);
    this.tone('square', 470, 330, 0.08, 0.045 * v, 0.15);
  }

  /** Rising confirmation beeps when a wrecked vehicle rebuilds at its pad. */
  vehicleRespawnCue(near = 1): void {
    if (!this.canPlay()) return;
    const v = clampNumber(near, 0, 1, 1);
    if (v <= 0.01) return;
    this.tone('triangle', 330, 440, 0.1, 0.09 * v);
    this.tone('triangle', 550, 660, 0.12, 0.09 * v, 0.09);
    this.tone('sine', 880, 990, 0.18, 0.06 * v, 0.2);
    this.noise(0.1, 0.035 * v, 'highpass', 2600, 3400, 1, 0.2);
  }

  footstep(theme: MapTheme): void {
    if (!this.canPlay()) return;
    this.stepFlip = !this.stepFlip;
    const p = this.stepFlip ? 1 : 0.86;
    if (theme === 'citadel' || theme === 'forge') {
      this.noise(0.045, 0.065, 'bandpass', 900 * p, 500, 2.2);
      this.tone('square', 170 * p, 120, 0.025, 0.024);
    } else if (theme === 'frost') {
      this.noise(0.085, 0.085, 'highpass', 1500 * p, 900, 1.2);
      this.noise(0.06, 0.045, 'lowpass', 380, 200, 1);
    } else if (theme === 'harbor') {
      // Wet rain-slicked dock asphalt: crisp boot tap with faint water hiss.
      this.noise(0.05, 0.072, 'bandpass', 1200 * p, 700, 1.8);
      this.noise(0.04, 0.042, 'highpass', 2600 * p, 1800, 1.0);
    } else if (theme === 'desert') {
      // Gritty runway concrete and windblown sand crunch.
      this.noise(0.068, 0.078, 'bandpass', 1350 * p, 620, 1.4);
      this.noise(0.055, 0.055, 'lowpass', 460 * p, 190, 1.1);
    } else {
      this.noise(0.06, 0.075, 'lowpass', 420 * p, 170, 1.1);
      this.noise(0.03, 0.03, 'bandpass', 1600 * p, 1100, 2);
    }
  }

  // -------------------------------------------------------------------------
  // Loop layers: vehicle engine + ambient music
  // -------------------------------------------------------------------------

  vehicleStart(): void {
    const ctx = this.ctx;
    const out = this.sfxBus;
    if (!ctx || !out || this.engine || ctx.state === 'closed') return;
    try {
      const rawT = ctx.currentTime;
      const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 58;
      const osc2 = ctx.createOscillator();
      osc2.type = 'square';
      osc2.frequency.value = 29;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 280;
      filter.Q.value = 2;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      gain.gain.setTargetAtTime(0.05, t, 0.15);
      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc1.start();
      osc2.start();
      this.engine = { osc1, osc2, filter, gain };
      this.vehicleAudioAt = -Infinity;
      this.vehicleAudioSpeed = -1;
      this.vehicleAudioBoost = false;
    } catch {
      this.engine = null;
    }
  }

  vehicleUpdate(speed: number, boosting: boolean): void {
    const ctx = this.ctx;
    const e = this.engine;
    if (!ctx || !e || ctx.state === 'closed') return;
    const rawT = ctx.currentTime;
    const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
    const s = clampNumber(Math.abs(speed), 0, 26, 0);
    const boostNow = Boolean(boosting);
    const boostChanged = boostNow !== this.vehicleAudioBoost;
    const speedChanged = Math.abs(s - this.vehicleAudioSpeed) > 0.7;
    if (!boostChanged && !speedChanged && t - this.vehicleAudioAt < VEHICLE_AUDIO_INTERVAL) return;
    this.vehicleAudioAt = t;
    this.vehicleAudioSpeed = s;
    this.vehicleAudioBoost = boostNow;
    try {
      e.osc1.frequency.setTargetAtTime(52 + s * 3.4 + (boostNow ? 18 : 0), t, 0.07);
      e.osc2.frequency.setTargetAtTime(26 + s * 1.7 + (boostNow ? 9 : 0), t, 0.07);
      e.filter.frequency.setTargetAtTime(250 + s * 24 + (boostNow ? 420 : 0), t, 0.08);
      e.gain.gain.setTargetAtTime(this.muted ? 0.0001 : 0.045 + s * 0.0022 + (boostNow ? 0.02 : 0), t, 0.08);
    } catch {
      // Ignore automation failures on a closing context.
    }
  }

  vehicleStop(): void {
    const ctx = this.ctx;
    const e = this.engine;
    this.engine = null;
    this.vehicleAudioAt = -Infinity;
    this.vehicleAudioSpeed = -1;
    this.vehicleAudioBoost = false;
    if (!ctx || !e || ctx.state === 'closed') return;
    try {
      const rawT = ctx.currentTime;
      const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
      e.gain.gain.cancelScheduledValues(t);
      e.gain.gain.setTargetAtTime(0.0001, t, 0.06);
      e.osc1.stop(t + 0.35);
      e.osc2.stop(t + 0.35);
    } catch {
      // Ignore nodes already stopped.
    }
  }

  startMusic(): void {
    const ctx = this.ctx;
    const out = this.musicBus;
    if (!ctx || !out || this.musicOn || ctx.state === 'closed') return;
    this.musicOn = true;
    const startedOscs: OscillatorNode[] = [];
    const startedSources: AudioBufferSourceNode[] = [];
    const createdNodes: AudioNode[] = [];
    try {
      // Build (or reuse) the battle stems before taking the start time so the pad
      // oscillators, stem sources and fade-ins all begin at the same instant.
      const stems = getBattleStems(ctx);
      const rawT = ctx.currentTime;
      const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
      const padGain = ctx.createGain();
      createdNodes.push(padGain);
      padGain.gain.value = 0.0001;
      padGain.gain.setTargetAtTime(0.055, t, 2.5);
      const filter = ctx.createBiquadFilter();
      createdNodes.push(filter);
      filter.type = 'lowpass';
      filter.frequency.value = 380;
      filter.Q.value = 1.2;
      padGain.connect(filter);
      filter.connect(out);

      const freqs: { f: number; type: OscillatorType; g: number; det: number }[] = [
        { f: 73.42, type: 'triangle', g: 0.5, det: 0 },
        { f: 110.0, type: 'sawtooth', g: 0.2, det: 5 },
        { f: 146.83, type: 'triangle', g: 0.34, det: -4 },
        { f: 174.61, type: 'sawtooth', g: 0.13, det: 7 },
        { f: 220.0, type: 'sine', g: 0.18, det: 0 },
      ];
      const oscs: OscillatorNode[] = [];
      for (const spec of freqs) {
        const o = ctx.createOscillator();
        createdNodes.push(o);
        o.type = spec.type;
        o.frequency.value = spec.f;
        o.detune.value = spec.det;
        const g = ctx.createGain();
        createdNodes.push(g);
        g.gain.value = spec.g;
        o.connect(g);
        g.connect(padGain);
        o.start(t);
        oscs.push(o);
        startedOscs.push(o);
      }
      // Slow filter sweep.
      const lfo = ctx.createOscillator();
      createdNodes.push(lfo);
      lfo.frequency.value = 0.055;
      const lfoGain = ctx.createGain();
      createdNodes.push(lfoGain);
      lfoGain.gain.value = 130;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start(t);
      oscs.push(lfo);
      startedOscs.push(lfo);

      // Urgent pulse layer (silent until activated).
      const pulse = ctx.createOscillator();
      createdNodes.push(pulse);
      pulse.type = 'sawtooth';
      pulse.frequency.value = 36.71;
      const pulseFilter = ctx.createBiquadFilter();
      createdNodes.push(pulseFilter);
      pulseFilter.type = 'lowpass';
      pulseFilter.frequency.value = 180;
      const pulseGain = ctx.createGain();
      createdNodes.push(pulseGain);
      pulseGain.gain.value = 0.0001;
      const pulseLfo = ctx.createOscillator();
      createdNodes.push(pulseLfo);
      pulseLfo.type = 'sine';
      pulseLfo.frequency.value = 3.2;
      const pulseLfoGain = ctx.createGain();
      createdNodes.push(pulseLfoGain);
      pulseLfoGain.gain.value = 0.035;
      pulseLfo.connect(pulseLfoGain);
      pulseLfoGain.connect(pulseGain.gain);
      pulse.connect(pulseFilter);
      pulseFilter.connect(pulseGain);
      pulseGain.connect(out);
      pulse.start(t);
      pulseLfo.start(t);
      oscs.push(pulse, pulseLfo);
      startedOscs.push(pulse, pulseLfo);

      // Battle groove: looping drums, bass and (urgency) lead stems.
      const loopEnd = stems.length / stems.sampleRate;
      const drumsSrc = ctx.createBufferSource();
      createdNodes.push(drumsSrc);
      drumsSrc.buffer = stems.drums;
      drumsSrc.loop = true;
      drumsSrc.loopStart = 0;
      drumsSrc.loopEnd = loopEnd;
      const bassSrc = ctx.createBufferSource();
      createdNodes.push(bassSrc);
      bassSrc.buffer = stems.bass;
      bassSrc.loop = true;
      bassSrc.loopStart = 0;
      bassSrc.loopEnd = loopEnd;
      const leadSrc = ctx.createBufferSource();
      createdNodes.push(leadSrc);
      leadSrc.buffer = stems.lead;
      leadSrc.loop = true;
      leadSrc.loopStart = 0;
      leadSrc.loopEnd = loopEnd;

      const battleFilter = ctx.createBiquadFilter();
      createdNodes.push(battleFilter);
      battleFilter.type = 'lowpass';
      battleFilter.frequency.value = this.urgent ? BATTLE_FILTER_URGENT_HZ : BATTLE_FILTER_NORMAL_HZ;
      battleFilter.Q.value = 0.7;
      const drumsGain = ctx.createGain();
      createdNodes.push(drumsGain);
      drumsGain.gain.value = 0.0001;
      const bassGain = ctx.createGain();
      createdNodes.push(bassGain);
      bassGain.gain.value = 0.0001;
      const leadGain = ctx.createGain();
      createdNodes.push(leadGain);
      leadGain.gain.value = 0.0001;

      drumsSrc.connect(drumsGain);
      bassSrc.connect(bassGain);
      drumsGain.connect(battleFilter);
      bassGain.connect(battleFilter);
      battleFilter.connect(out);
      leadSrc.connect(leadGain);
      leadGain.connect(out);

      drumsSrc.start(t);
      bassSrc.start(t);
      leadSrc.start(t);
      const sources = [drumsSrc, bassSrc, leadSrc];
      startedSources.push(drumsSrc, bassSrc, leadSrc);

      drumsGain.gain.setTargetAtTime(this.urgent ? BATTLE_DRUMS_URGENT : BATTLE_DRUMS_GAIN, t, 0.35);
      bassGain.gain.setTargetAtTime(this.urgent ? BATTLE_BASS_URGENT : BATTLE_BASS_GAIN, t, 0.35);
      leadGain.gain.setTargetAtTime(this.urgent ? BATTLE_LEAD_URGENT : BATTLE_LEAD_GAIN, t, this.urgent ? 0.4 : 0.9);

      const fadeParams: AudioParam[] = [padGain.gain, pulseGain.gain, pulseLfoGain.gain, drumsGain.gain, bassGain.gain, leadGain.gain];
      const disconnectAll = () => {
        for (const node of createdNodes) {
          try { node.disconnect(); } catch { /* noop */ }
        }
      };
      const stopAllNow = () => {
        for (const o of oscs) { try { o.stop(); } catch { /* noop */ } }
        for (const src of sources) { try { src.stop(); } catch { /* noop */ } }
        disconnectAll();
      };
      const stop = (immediate = false) => {
        if (immediate) {
          stopAllNow();
          return;
        }
        try {
          const rawNow = ctx.currentTime;
          const now = Number.isFinite(rawNow) ? Math.max(0, rawNow) : 0;
          for (const param of fadeParams) {
            try {
              param.cancelScheduledValues(now);
              param.setTargetAtTime(0.0001, now, BATTLE_FADE_TAU);
            } catch { /* noop */ }
          }
          const end = now + BATTLE_FADE_SECONDS;
          for (const o of oscs) { try { o.stop(end); } catch { /* noop */ } }
          for (const src of sources) { try { src.stop(end); } catch { /* noop */ } }
        } catch {
          stopAllNow();
          return;
        }
        // Detach this faded-out node set after the fade. A restarted track uses fresh nodes.
        const timer = globalThis.setTimeout(() => {
          disconnectAll();
        }, (BATTLE_FADE_SECONDS + 0.08) * 1000);
        const maybeTimer = timer as unknown as { unref?: () => void };
        if (maybeTimer && typeof maybeTimer.unref === 'function') maybeTimer.unref();
      };

      this.musicNodes = {
        filter,
        pulseGain,
        battleFilter,
        drumsGain,
        bassGain,
        leadGain,
        stop,
      };
      if (this.urgent) {
        filter.frequency.setTargetAtTime(720, t, 0.4);
        pulseGain.gain.setTargetAtTime(0.055, t, 0.4);
      }
    } catch {
      // Stop anything already started and detach created nodes so a failed start leaves no stuck audio.
      for (const o of startedOscs) { try { o.stop(); } catch { /* noop */ } }
      for (const src of startedSources) { try { src.stop(); } catch { /* noop */ } }
      for (const node of createdNodes) { try { node.disconnect(); } catch { /* noop */ } }
      this.musicOn = false;
      this.musicNodes = null;
    }
  }

  setUrgent(urgent: boolean): void {
    if (this.urgent === urgent) return;
    this.urgent = urgent;
    const ctx = this.ctx;
    const m = this.musicNodes;
    if (!ctx || !m) return;
    const rawT = ctx.currentTime;
    const t = Number.isFinite(rawT) ? Math.max(0, rawT) : 0;
    try {
      if (m.filter) m.filter.frequency.setTargetAtTime(urgent ? 720 : 380, t, 1.2);
      if (m.pulseGain) m.pulseGain.gain.setTargetAtTime(urgent ? 0.055 : 0.0001, t, 1.5);
      if (m.battleFilter) {
        m.battleFilter.frequency.setTargetAtTime(urgent ? BATTLE_FILTER_URGENT_HZ : BATTLE_FILTER_NORMAL_HZ, t, 0.8);
      }
      if (m.drumsGain) m.drumsGain.gain.setTargetAtTime(urgent ? BATTLE_DRUMS_URGENT : BATTLE_DRUMS_GAIN, t, 0.5);
      if (m.bassGain) m.bassGain.gain.setTargetAtTime(urgent ? BATTLE_BASS_URGENT : BATTLE_BASS_GAIN, t, 0.5);
      if (m.leadGain) m.leadGain.gain.setTargetAtTime(urgent ? BATTLE_LEAD_URGENT : BATTLE_LEAD_GAIN, t, urgent ? 0.45 : 0.8);
    } catch {
      // Ignore automation failures on a closing context.
    }
  }

  stopMusic(immediate = false): void {
    const m = this.musicNodes;
    this.musicNodes = null;
    this.musicOn = false;
    if (!m) return;
    try {
      m.stop(immediate);
    } catch {
      // Ignore.
    }
  }

  dispose(): void {
    this.disposed = true;
    this.detachUnlockListeners();
    this.vehicleStop();
    this.stopMusic(true);
    const ctx = this.ctx;
    try {
      for (const chain of this.spatialChains) {
        chain.input.disconnect();
        chain.filter.disconnect();
        chain.gain.disconnect();
        chain.panner.disconnect();
      }
    } catch {
      // Ignore.
    }
    try {
      this.reverbSend?.disconnect();
      this.convOpen?.disconnect();
      this.convCorridor?.disconnect();
      this.wetOpenGain?.disconnect();
      this.wetCorridorGain?.disconnect();
    } catch {
      // Ignore.
    }
    try {
      this.compressor?.disconnect();
      this.sfxBus?.disconnect();
      this.musicBus?.disconnect();
      this.masterIn?.disconnect();
    } catch {
      // Ignore.
    }
    if (ctx) {
      try {
        if (ctx.state !== 'closed') {
          const maybe = ctx.close() as unknown as Promise<void> | undefined;
          if (maybe && typeof maybe.catch === 'function') maybe.catch(() => {});
        }
      } catch {
        // Ignore.
      }
    }
    this.clearGraph();
    this.worldReady = false;
    this.listenerReady = false;
    this.occlusionCache.reset();
    this.envSampler.reset();
    this.lastWhizAt = -Infinity;
    this.lastShellBounceAt = -Infinity;
  }
}
