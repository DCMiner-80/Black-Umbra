// Tactical background score for BLACK UMBRA (Settings, Lobby and in-game pause).
// An original 32-bar form at 92 BPM (about 83.5 seconds) in eight 4-bar sections:
// approach, signal, deployment, main theme, pressure, break, rebuild and full charge.
// It uses only WebAudio, so no audio files load, and follows Music Volume x Master Volume.

import { useEffect, useRef, useState } from 'react';

export const TACTICAL_MUSIC_BPM = 92;
const STEPS_PER_BAR = 16;
export const TACTICAL_MUSIC_BARS_PER_SECTION = 4;
export const TACTICAL_MUSIC_SECTION_COUNT = 8;
export const TACTICAL_MUSIC_BARS = TACTICAL_MUSIC_BARS_PER_SECTION * TACTICAL_MUSIC_SECTION_COUNT;
const STEP_SECONDS = 60 / TACTICAL_MUSIC_BPM / 4;
const BAR_SECONDS = STEP_SECONDS * STEPS_PER_BAR;
export const TACTICAL_MUSIC_CYCLE_SECONDS = BAR_SECONDS * TACTICAL_MUSIC_BARS;

const SCHEDULER_INTERVAL_MS = 60;
const SCHEDULE_AHEAD_SECONDS = 0.24;
const SILENCE = 0.0001;

const midiToHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

interface TacticalMusicChord {
  name: string;
  /** Bass root in Hz. */
  bassHz: number;
  /** Sub pulse root in Hz. */
  subHz: number;
  /** Five chord tones, low to high. */
  tonesHz: number[];
}

const CHORDS: Record<string, TacticalMusicChord> = {
  // D minor key with a raised leading tone (C#) on the A major chord.
  Dm: { name: 'Dm', bassHz: midiToHz(38), subHz: midiToHz(26), tonesHz: [midiToHz(50), midiToHz(53), midiToHz(57), midiToHz(62), midiToHz(64)] },
  Bb: { name: 'Bb', bassHz: midiToHz(34), subHz: midiToHz(34), tonesHz: [midiToHz(46), midiToHz(50), midiToHz(53), midiToHz(57), midiToHz(62)] },
  F: { name: 'F', bassHz: midiToHz(41), subHz: midiToHz(29), tonesHz: [midiToHz(53), midiToHz(57), midiToHz(60), midiToHz(64), midiToHz(67)] },
  C: { name: 'C', bassHz: midiToHz(36), subHz: midiToHz(36), tonesHz: [midiToHz(48), midiToHz(52), midiToHz(55), midiToHz(60), midiToHz(62)] },
  Gm: { name: 'Gm', bassHz: midiToHz(43), subHz: midiToHz(31), tonesHz: [midiToHz(55), midiToHz(58), midiToHz(62), midiToHz(65), midiToHz(67)] },
  Asus: { name: 'Asus', bassHz: midiToHz(33), subHz: midiToHz(33), tonesHz: [midiToHz(57), midiToHz(62), midiToHz(64), midiToHz(69), midiToHz(71)] },
  A: { name: 'A', bassHz: midiToHz(33), subHz: midiToHz(33), tonesHz: [midiToHz(57), midiToHz(61), midiToHz(64), midiToHz(69), midiToHz(73)] },
};

/** One chord per bar for the 16-bar progression; the form plays it twice with different layers. */
export const TACTICAL_MUSIC_PROGRESSION: readonly string[] = [
  'Dm', 'Dm', 'Bb', 'Bb',
  'F', 'F', 'C', 'C',
  'Dm', 'Dm', 'Bb', 'Bb',
  'Gm', 'Gm', 'Asus', 'A',
];

export type TacticalMusicSectionId =
  | 'approach'
  | 'signal'
  | 'deployment'
  | 'main-theme'
  | 'pressure'
  | 'break'
  | 'rebuild'
  | 'full-charge';

export interface TacticalMusicSectionPlan {
  index: number;
  id: TacticalMusicSectionId;
  label: string;
  /** Start bar and count of bars (4). */
  startBar: number;
  bars: number;
  /** Layer levels (0 = silent). */
  pad: number;
  sub: number;
  bass: number;
  arp: number;
  lead: number;
  drums: number;
  padCutoffHz: number;
}

export const TACTICAL_MUSIC_SECTIONS: readonly TacticalMusicSectionPlan[] = [
  { index: 0, id: 'approach', label: 'APPROACH', startBar: 0, bars: 4, pad: 0.62, sub: 0.52, bass: 0, arp: 0.4, lead: 0, drums: 0, padCutoffHz: 760 },
  { index: 1, id: 'signal', label: 'SIGNAL', startBar: 4, bars: 4, pad: 0.62, sub: 0.56, bass: 0.44, arp: 0.46, lead: 0, drums: 0.42, padCutoffHz: 900 },
  { index: 2, id: 'deployment', label: 'DEPLOYMENT', startBar: 8, bars: 4, pad: 0.55, sub: 0.52, bass: 0.7, arp: 0.5, lead: 0, drums: 0.8, padCutoffHz: 1150 },
  { index: 3, id: 'main-theme', label: 'MAIN THEME', startBar: 12, bars: 4, pad: 0.5, sub: 0.46, bass: 0.72, arp: 0.46, lead: 0.86, drums: 0.85, padCutoffHz: 1250 },
  { index: 4, id: 'pressure', label: 'PRESSURE', startBar: 16, bars: 4, pad: 0.46, sub: 0.46, bass: 0.78, arp: 0.58, lead: 0.92, drums: 0.95, padCutoffHz: 1450 },
  { index: 5, id: 'break', label: 'BREAK', startBar: 20, bars: 4, pad: 0.78, sub: 0.55, bass: 0, arp: 0.42, lead: 0.52, drums: 0.24, padCutoffHz: 1100 },
  { index: 6, id: 'rebuild', label: 'REBUILD', startBar: 24, bars: 4, pad: 0.6, sub: 0.52, bass: 0.62, arp: 0.5, lead: 0.52, drums: 0.65, padCutoffHz: 1200 },
  { index: 7, id: 'full-charge', label: 'FULL CHARGE', startBar: 28, bars: 4, pad: 0.52, sub: 0.52, bass: 0.8, arp: 0.58, lead: 1, drums: 1, padCutoffHz: 1600 },
];

const positiveMod = (value: number, divisor: number) => ((value % divisor) + divisor) % divisor;

export function tacticalMusicSectionAt(bar: number): number {
  return Math.floor(positiveMod(bar, TACTICAL_MUSIC_BARS) / TACTICAL_MUSIC_BARS_PER_SECTION);
}

export function tacticalMusicChordAt(bar: number): TacticalMusicChord {
  const index = positiveMod(bar, TACTICAL_MUSIC_PROGRESSION.length);
  return CHORDS[TACTICAL_MUSIC_PROGRESSION[index]];
}

export function tacticalMusicPlanAt(bar: number): TacticalMusicSectionPlan {
  return TACTICAL_MUSIC_SECTIONS[tacticalMusicSectionAt(bar)];
}

interface LeadNote {
  bar: number;
  step: number;
  lenSteps: number;
  midi: number;
  vel: number;
  bell?: boolean;
}

/** Build a lead note from quarter-note beats so the melody reads like a score. */
const note = (bar: number, beat: number, beats: number, midi: number, vel: number, bell = false): LeadNote => ({
  bar,
  step: Math.round(beat * 4),
  lenSteps: Math.round(beats * 4),
  midi,
  vel,
  bell,
});

// Phrase A over Gm | Gm | Asus | A (sections 3 and 7).
const PHRASE_A: LeadNote[] = [
  note(0, 0, 1.5, 74, 0.9), note(0, 1.5, 0.5, 72, 0.72), note(0, 2, 1, 70, 0.84), note(0, 3, 1, 67, 0.78),
  note(1, 0, 1, 69, 0.78), note(1, 1, 1, 70, 0.8), note(1, 2, 2, 74, 0.9),
  note(2, 0, 1.5, 76, 0.88), note(2, 1.5, 0.5, 74, 0.72), note(2, 2, 1, 69, 0.8), note(2, 3, 1, 71, 0.78),
  note(3, 0, 1, 73, 0.9), note(3, 1, 1, 71, 0.76), note(3, 2, 2, 69, 0.88),
];

// Phrase B over Dm | Dm | Bb | Bb (section 4).
const PHRASE_B: LeadNote[] = [
  note(0, 0, 1.5, 69, 0.88), note(0, 1.5, 0.5, 67, 0.7), note(0, 2, 1, 65, 0.8), note(0, 3, 1, 62, 0.74),
  note(1, 0, 1, 64, 0.78), note(1, 1, 1, 65, 0.8), note(1, 2, 2, 69, 0.88),
  note(2, 0, 1.5, 70, 0.9), note(2, 1.5, 0.5, 69, 0.72), note(2, 2, 1, 65, 0.8), note(2, 3, 1, 62, 0.74),
  note(3, 0, 1, 65, 0.8), note(3, 1, 1, 67, 0.82), note(3, 2, 2, 69, 0.86),
];

// Bells over F | F | C | C (section 5, the break).
const BREAK_BELLS: LeadNote[] = [
  note(0, 0, 2, 72, 0.85, true), note(0, 2, 2, 69, 0.75, true),
  note(1, 0, 2, 76, 0.85, true), note(1, 2, 2, 72, 0.75, true),
  note(2, 0, 2, 74, 0.85, true), note(2, 2, 2, 67, 0.72, true),
  note(3, 0, 2, 76, 0.82, true), note(3, 2, 2, 74, 0.78, true),
];

// The Bb pickup from phrase B enters at the end of the rebuild (section 6).
const REBUILD_PICKUP: LeadNote[] = PHRASE_B.filter((item) => item.bar >= 2).map((item) => ({
  ...item,
  vel: item.vel * 0.82,
}));

const LEAD_PATTERNS: Partial<Record<number, LeadNote[]>> = {
  3: PHRASE_A,
  4: PHRASE_B,
  5: BREAK_BELLS,
  6: REBUILD_PICKUP,
  7: PHRASE_A,
};

const LEAD_LOOKUP = new Map<string, LeadNote[]>();
for (const [section, notes] of Object.entries(LEAD_PATTERNS)) {
  for (const item of notes ?? []) {
    const key = `${section}:${item.bar}:${item.step}`;
    const list = LEAD_LOOKUP.get(key) ?? [];
    list.push(item);
    LEAD_LOOKUP.set(key, list);
  }
}

interface BassHit {
  step: number;
  offset: number;
  vel: number;
  len: number;
}

const BASS_QUARTER: BassHit[] = [
  { step: 0, offset: 0, vel: 0.8, len: 3 },
  { step: 4, offset: 0, vel: 0.62, len: 3 },
  { step: 8, offset: 0, vel: 0.75, len: 3 },
  { step: 12, offset: 0, vel: 0.62, len: 3 },
];

const BASS_EIGHTHS: BassHit[] = [
  { step: 0, offset: 0, vel: 0.9, len: 1.7 },
  { step: 2, offset: 0, vel: 0.58, len: 1.6 },
  { step: 4, offset: 12, vel: 0.76, len: 1.7 },
  { step: 6, offset: 0, vel: 0.62, len: 1.6 },
  { step: 8, offset: 0, vel: 0.86, len: 1.7 },
  { step: 10, offset: 7, vel: 0.62, len: 1.6 },
  { step: 12, offset: 0, vel: 0.76, len: 1.7 },
  { step: 14, offset: 12, vel: 0.66, len: 1.6 },
];

const BASS_DRIVE: BassHit[] = [
  { step: 0, offset: 0, vel: 0.92, len: 1.7 },
  { step: 2, offset: 0, vel: 0.6, len: 1.5 },
  { step: 4, offset: 12, vel: 0.8, len: 1.7 },
  { step: 6, offset: 0, vel: 0.66, len: 1.5 },
  { step: 8, offset: 0, vel: 0.88, len: 1.7 },
  { step: 10, offset: 7, vel: 0.64, len: 1.5 },
  { step: 12, offset: 12, vel: 0.8, len: 1.7 },
  { step: 14, offset: 0, vel: 0.68, len: 1.5 },
];

interface ArpHit {
  step: number;
  idx: number;
  vel: number;
}

const arp8 = (indexes: number[], even: number, odd: number): ArpHit[] =>
  indexes.map((idx, entry) => ({ step: entry * 2, idx, vel: entry % 2 === 0 ? even : odd }));

const ARP_PATTERNS: Partial<Record<number, ArpHit[]>> = {
  0: [
    { step: 0, idx: 2, vel: 0.74 },
    { step: 6, idx: 3, vel: 0.62 },
    { step: 10, idx: 4, vel: 0.7 },
  ],
  1: arp8([1, 2, 3, 4, 3, 2, 3, 2], 0.66, 0.5),
  2: arp8([2, 3, 4, 3, 2, 4, 3, 2], 0.72, 0.55),
  3: arp8([2, 4, 3, 4, 2, 3, 4, 2], 0.75, 0.58),
  4: arp8([3, 4, 3, 2, 4, 3, 2, 3], 0.78, 0.6),
  5: [
    { step: 2, idx: 3, vel: 0.5 },
    { step: 6, idx: 4, vel: 0.55 },
    { step: 10, idx: 2, vel: 0.5 },
    { step: 14, idx: 3, vel: 0.55 },
  ],
  6: arp8([1, 2, 3, 2, 1, 2, 3, 4], 0.66, 0.5),
  7: arp8([2, 4, 3, 4, 2, 3, 4, 3], 0.8, 0.62),
};

export interface TacticalMusicOptions {
  /** Effective volume (Master Volume x Music Volume), 0..1. */
  volume?: number;
  /** Test seam. Defaults to the browser AudioContext. */
  createAudioContext?: () => AudioContext;
}

export class TacticalMusic {
  private readonly createContext: () => AudioContext;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private padGain: GainNode | null = null;
  private subGain: GainNode | null = null;
  private bassGain: GainNode | null = null;
  private arpGain: GainNode | null = null;
  private leadGain: GainNode | null = null;
  private drumGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly voices = new Set<AudioScheduledSourceNode>();
  private active = false;
  private suppressed = false;
  private disposed = false;
  private requestId = 0;
  private stepIndex = 0;
  private nextStepTime = 0;
  private volume: number;

  constructor(options: TacticalMusicOptions = {}) {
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
      if (this.suppressed) {
        this.fadeTo(SILENCE, 0.05);
      } else {
        this.fadeTo(this.volume, 0.45);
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

  /** Hold the music while the trailer overlay is open, then restart it when the overlay closes. */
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
      this.fadeTo(this.volume, 0.35);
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
    this.padGain = null;
    this.subGain = null;
    this.bassGain = null;
    this.arpGain = null;
    this.leadGain = null;
    this.drumGain = null;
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

  /** Track several oscillators; shared nodes disconnect once when the first one ends. */
  private trackVoices(sources: AudioScheduledSourceNode[], extra: AudioNode[]): void {
    sources.forEach((source, index) => this.trackVoice(source, index === 0 ? extra : []));
  }

  private ensureGraph(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = this.createContext();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = SILENCE;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 16;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.02;
    compressor.release.value = 0.25;
    master.connect(compressor);
    compressor.connect(ctx.destination);
    this.master = master;

    const makeLayer = () => {
      const layer = ctx.createGain();
      layer.gain.value = SILENCE;
      layer.connect(master);
      return layer;
    };
    this.padGain = makeLayer();
    this.subGain = makeLayer();
    this.bassGain = makeLayer();
    this.arpGain = makeLayer();
    this.leadGain = makeLayer();
    this.drumGain = makeLayer();

    // A soft feedback delay widens the arpeggio and lead notes.
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = (60 / TACTICAL_MUSIC_BPM) * 0.75;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const wet = ctx.createGain();
    wet.gain.value = 0.3;
    const send = ctx.createGain();
    send.gain.value = 0.5;
    this.arpGain.connect(send);
    this.leadGain.connect(send);
    send.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(master);

    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.5));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return ctx;
  }

  private startScheduler(): void {
    const ctx = this.ctx;
    if (!ctx || this.timer !== null) return;
    this.stepIndex = 0;
    this.nextStepTime = ctx.currentTime + 0.12;
    this.tick();
    this.timer = setInterval(() => this.tick(), SCHEDULER_INTERVAL_MS);
  }

  private tick = (): void => {
    const ctx = this.ctx;
    if (!ctx || !this.active || this.suppressed || this.disposed) return;
    const now = ctx.currentTime;
    const totalSteps = TACTICAL_MUSIC_BARS * STEPS_PER_BAR;
    if (this.nextStepTime < now - 0.25) {
      // Background tabs slow timers. Skip whole steps so the form stays aligned.
      const skip = Math.ceil((now + 0.06 - this.nextStepTime) / STEP_SECONDS);
      this.stepIndex = (this.stepIndex + skip) % totalSteps;
      this.nextStepTime += skip * STEP_SECONDS;
    }
    const horizon = now + SCHEDULE_AHEAD_SECONDS;
    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.stepIndex, this.nextStepTime);
      this.stepIndex = (this.stepIndex + 1) % totalSteps;
      this.nextStepTime += STEP_SECONDS;
    }
  };

  private applySectionMix(plan: TacticalMusicSectionPlan, when: number): void {
    const set = (node: GainNode | null, value: number) => {
      if (node) node.gain.setTargetAtTime(Math.max(SILENCE, value), when, 0.12);
    };
    set(this.padGain, plan.pad);
    set(this.subGain, plan.sub);
    set(this.bassGain, plan.bass);
    set(this.arpGain, plan.arp);
    set(this.leadGain, plan.lead);
    set(this.drumGain, plan.drums);
  }

  private scheduleStep(step: number, when: number): void {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const stepInBar = step % STEPS_PER_BAR;
    const barInCycle = bar % TACTICAL_MUSIC_BARS;
    const plan = tacticalMusicPlanAt(barInCycle);
    const barInSection = barInCycle % TACTICAL_MUSIC_BARS_PER_SECTION;
    const barInProgression = barInCycle % TACTICAL_MUSIC_PROGRESSION.length;
    const chord = tacticalMusicChordAt(barInCycle);

    if (stepInBar === 0) {
      this.applySectionMix(plan, when);
      if (plan.sub > 0) this.playSub(when, BAR_SECONDS * 0.94, chord.subHz);
      const chordChange = barInProgression % 2 === 0 || barInProgression === 15;
      if (chordChange && plan.pad > 0) {
        const bars = barInProgression === 14 || barInProgression === 15 ? 1 : 2;
        this.playPad(when, BAR_SECONDS * bars, chord.tonesHz, plan.padCutoffHz);
      }
      if (barInSection === 0 && plan.drums > 0 && (plan.id === 'deployment' || plan.id === 'pressure' || plan.id === 'full-charge')) {
        this.playNoise(when, 1.0, 'highpass', 4200, 0.6, 0.16, 0.01);
      }
      if (barInSection === 3 && plan.drums > 0 && (plan.id === 'signal' || plan.id === 'rebuild')) {
        this.playRiser(when, BAR_SECONDS, 0.4);
      }
    }

    if (plan.bass > 0) this.scheduleBass(plan.id, barInSection, stepInBar, when, chord.bassHz);
    if (plan.arp > 0) this.scheduleArp(plan, barInSection, stepInBar, when, chord.tonesHz);
    if (plan.drums > 0) this.scheduleDrums(plan, barInSection, stepInBar, when);
    if (plan.lead > 0) this.scheduleLead(plan, barInSection, stepInBar, when);
  }

  private scheduleBass(id: TacticalMusicSectionId, barInSection: number, stepInBar: number, when: number, rootHz: number): void {
    let pattern: BassHit[];
    if (id === 'signal') pattern = BASS_QUARTER;
    else if (id === 'deployment') pattern = BASS_EIGHTHS;
    else if (id === 'main-theme' || id === 'pressure' || id === 'full-charge') pattern = BASS_DRIVE;
    else if (id === 'rebuild') pattern = barInSection < 2 ? BASS_QUARTER : BASS_EIGHTHS;
    else return;
    for (const hit of pattern) {
      if (hit.step !== stepInBar) continue;
      const freq = rootHz * Math.pow(2, hit.offset / 12);
      this.playBass(when, hit.len * STEP_SECONDS * 0.92, freq, hit.vel);
    }
    const oddBar = barInSection % 2 === 1;
    if (oddBar && stepInBar === 15 && (id === 'pressure' || id === 'full-charge')) {
      this.playBass(when, STEP_SECONDS * 0.85, rootHz * 2, 0.5);
    }
  }

  private scheduleArp(plan: TacticalMusicSectionPlan, barInSection: number, stepInBar: number, when: number, tones: number[]): void {
    const hit = ARP_PATTERNS[plan.index]?.find((item) => item.step === stepInBar);
    if (!hit) return;
    const octave = plan.index === 1 || plan.index === 2 ? 1 : 2;
    const freq = tones[hit.idx % tones.length] * octave;
    let vel = hit.vel;
    if (plan.id === 'rebuild') vel *= 0.62 + barInSection * 0.12;
    const pan = (barInSection + hit.idx) % 2 === 0 ? -0.4 : 0.4;
    const decay = plan.index === 0 ? 0.75 : plan.index === 5 ? 0.55 : 0.34;
    this.playArp(when, freq, vel, pan, decay);
  }

  private scheduleLead(plan: TacticalMusicSectionPlan, barInSection: number, stepInBar: number, when: number): void {
    const notes = LEAD_LOOKUP.get(`${plan.index}:${barInSection}:${stepInBar}`);
    if (!notes) return;
    for (const item of notes) {
      const freq = midiToHz(item.midi);
      const dur = item.lenSteps * STEP_SECONDS * 0.92;
      if (item.bell) {
        this.playBell(when, freq, dur, item.vel);
      } else {
        this.playLead(when, freq, dur, item.vel, false);
        if (plan.id === 'full-charge') this.playLead(when, freq * 2, dur, item.vel, true);
      }
    }
  }

  private scheduleDrums(plan: TacticalMusicSectionPlan, barInSection: number, s: number, when: number): void {
    const oddBar = barInSection % 2 === 1;
    const lastBar = barInSection === TACTICAL_MUSIC_BARS_PER_SECTION - 1;

    let kickVel = 0;
    if (plan.id === 'signal') {
      if (s === 0) kickVel = 0.55;
      else if (s === 8) kickVel = 0.45;
    } else if (plan.id === 'deployment') {
      if (s === 0) kickVel = 0.8;
      else if (s === 8) kickVel = 0.7;
      else if (oddBar && s === 14) kickVel = 0.5;
    } else if (plan.id === 'main-theme') {
      if (s === 0 || s === 8) kickVel = 0.85;
      else if (s === 4 || s === 12) kickVel = 0.68;
    } else if (plan.id === 'pressure') {
      if (s === 0 || s === 8) kickVel = 0.9;
      else if (s === 4 || s === 12) kickVel = 0.72;
      else if (oddBar && s === 10) kickVel = 0.5;
    } else if (plan.id === 'break') {
      if (s === 0) kickVel = 0.32;
      else if (lastBar && s === 8) kickVel = 0.26;
    } else if (plan.id === 'rebuild') {
      if (barInSection < 2) {
        if (s === 0 || s === 8) kickVel = 0.62;
      } else if (s === 0 || s === 8) kickVel = 0.8;
      else if (s === 4 || s === 12) kickVel = 0.6;
    } else if (plan.id === 'full-charge') {
      if (s === 0 || s === 8) kickVel = 0.95;
      else if (s === 4 || s === 12) kickVel = 0.76;
      else if (!oddBar && s === 14) kickVel = 0.55;
      else if (oddBar && s === 6) kickVel = 0.5;
    }
    if (kickVel > 0) this.playKick(when, kickVel);

    let snareVel = 0;
    if (plan.id === 'deployment' && oddBar && s === 12) snareVel = 0.6;
    else if (plan.id === 'main-theme' && (s === 4 || s === 12)) snareVel = s === 12 ? 0.7 : 0.62;
    else if (plan.id === 'pressure' && (s === 4 || s === 12)) snareVel = 0.74;
    else if (plan.id === 'rebuild' && barInSection >= 2 && (s === 4 || s === 12)) snareVel = 0.62;
    else if (plan.id === 'full-charge' && (s === 4 || s === 12)) snareVel = 0.82;
    if (snareVel > 0) this.playSnare(when, snareVel);

    let hatVel = 0;
    if (plan.id === 'signal') {
      if (s % 4 === 0) hatVel = 0.5;
    } else if (plan.id === 'deployment') {
      if (s % 2 === 0) hatVel = s % 4 === 0 ? 0.55 : 0.38;
    } else if (plan.id === 'main-theme') {
      hatVel = s % 2 === 0 ? (s % 4 === 0 ? 0.62 : 0.42) : 0.2;
    } else if (plan.id === 'pressure') {
      hatVel = s % 2 === 0 ? (s % 4 === 0 ? 0.66 : 0.46) : 0.28;
    } else if (plan.id === 'break') {
      if (s === 4 || s === 12) hatVel = 0.32;
    } else if (plan.id === 'rebuild') {
      if (s % 2 === 0) hatVel = s % 4 === 0 ? 0.56 : 0.4;
      else if (barInSection >= 2) hatVel = 0.22;
    } else if (plan.id === 'full-charge') {
      hatVel = s % 2 === 0 ? (s % 4 === 0 ? 0.7 : 0.5) : 0.34;
    }
    if (hatVel > 0) {
      const open = plan.id === 'full-charge' && oddBar && s === 14;
      if (open) this.playNoise(when, 0.16, 'highpass', 6800, 0.6, 0.3 * hatVel, 0.004);
      else this.playNoise(when, 0.045, 'highpass', 7400, 0.7, 0.3 * hatVel, 0.003);
    }

    if (lastBar && (plan.id === 'pressure' || plan.id === 'full-charge')) {
      const fill = plan.id === 'full-charge' ? [12, 13, 14, 15] : [10, 12, 13, 14, 15];
      const index = fill.indexOf(s);
      if (index >= 0) {
        const freqs = [180, 160, 140, 118, 100];
        this.playTom(when, 0.62 + index * 0.05, freqs[Math.min(index, freqs.length - 1)]);
      }
    }
  }

  private playSub(t: number, dur: number, freq: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.subGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.72, t + 0.35);
    env.gain.setValueAtTime(0.72, t + Math.max(0.4, dur - 0.35));
    env.gain.linearRampToValueAtTime(SILENCE, t + dur + 0.35);
    osc.connect(env);
    env.connect(this.subGain);
    osc.start(t);
    osc.stop(t + dur + 0.45);
    this.trackVoice(osc, [env]);
  }

  private playPad(t: number, dur: number, tones: number[], cutoffHz: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.padGain) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, t);
    filter.Q.setValueAtTime(0.6, t);
    const env = ctx.createGain();
    const attack = Math.min(1.3, dur * 0.4);
    const release = 1.2;
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.55, t + attack);
    env.gain.setValueAtTime(0.55, t + dur);
    env.gain.linearRampToValueAtTime(SILENCE, t + dur + release);
    filter.connect(env);
    env.connect(this.padGain);
    const end = t + dur + release + 0.1;
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [filter, env];
    tones.slice(0, 4).forEach((freq, index) => {
      const tri = ctx.createOscillator();
      tri.type = 'triangle';
      tri.frequency.setValueAtTime(freq, t);
      tri.detune.setValueAtTime((index - 1.5) * 3, t);
      const triGain = ctx.createGain();
      triGain.gain.value = 0.19;
      tri.connect(triGain);
      triGain.connect(filter);
      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(freq, t);
      saw.detune.setValueAtTime(-7 + index * 2, t);
      const sawGain = ctx.createGain();
      sawGain.gain.value = 0.045;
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

  private playBass(t: number, dur: number, freq: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.bassGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    const tone = ctx.createOscillator();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(freq, t);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(2.2, t);
    filter.frequency.setValueAtTime(Math.min(1200, 520 + freq * 2.2), t);
    filter.frequency.exponentialRampToValueAtTime(220, t + Math.max(0.08, dur));
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.42;
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0.38;
    const env = ctx.createGain();
    const peak = 0.62 * Math.max(0.05, vel);
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.012);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + Math.max(0.07, dur));
    osc.connect(oscGain);
    tone.connect(toneGain);
    oscGain.connect(filter);
    toneGain.connect(filter);
    filter.connect(env);
    env.connect(this.bassGain);
    const end = t + Math.max(0.07, dur) + 0.04;
    osc.start(t);
    tone.start(t);
    osc.stop(end);
    tone.stop(end);
    this.trackVoices([osc, tone], [filter, env, oscGain, toneGain]);
  }

  private playArp(t: number, freq: number, vel: number, pan: number, decay: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.arpGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.setValueAtTime(freq * 2.005, t);
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.25;
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.22 * Math.max(0.05, vel), t + 0.006);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + decay);
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t);
    osc.connect(env);
    shimmer.connect(shimmerGain);
    shimmerGain.connect(env);
    env.connect(panner);
    panner.connect(this.arpGain);
    osc.start(t);
    shimmer.start(t);
    osc.stop(t + decay + 0.05);
    shimmer.stop(t + decay + 0.05);
    this.trackVoices([osc, shimmer], [shimmerGain, env, panner]);
  }

  private playBell(t: number, freq: number, dur: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.leadGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    const over = ctx.createOscillator();
    over.type = 'triangle';
    over.frequency.setValueAtTime(freq * 2, t);
    const overGain = ctx.createGain();
    overGain.gain.value = 0.22;
    const env = ctx.createGain();
    const decay = Math.max(0.9, dur + 0.7);
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.34 * Math.max(0.05, vel), t + 0.006);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + decay);
    osc.connect(env);
    over.connect(overGain);
    overGain.connect(env);
    env.connect(this.leadGain);
    osc.start(t);
    over.start(t);
    osc.stop(t + decay + 0.05);
    over.stop(t + decay + 0.05);
    this.trackVoices([osc, over], [overGain, env]);
  }

  private playLead(t: number, freq: number, dur: number, vel: number, quiet: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.leadGain) return;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.setValueAtTime(0.8, t);
    filter.frequency.setValueAtTime(quiet ? 2000 : 2500, t);
    const env = ctx.createGain();
    const peak = (quiet ? 0.075 : 0.16) * Math.max(0.05, vel);
    const attack = 0.05;
    const release = 0.22;
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(peak, t + attack);
    env.gain.setValueAtTime(peak, t + Math.max(attack + 0.02, dur - 0.1));
    env.gain.linearRampToValueAtTime(SILENCE, t + dur + release);
    filter.connect(env);
    env.connect(this.leadGain);
    const end = t + dur + release + 0.05;
    const voices: { type: OscillatorType; mult: number; detune: number; gain: number }[] = [
      { type: 'sawtooth', mult: 1, detune: -5, gain: 0.5 },
      { type: 'sawtooth', mult: 1, detune: 6, gain: 0.45 },
      { type: 'triangle', mult: 0.5, detune: 0, gain: 0.4 },
    ];
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [filter, env];
    for (const voice of voices) {
      const osc = ctx.createOscillator();
      osc.type = voice.type;
      osc.frequency.setValueAtTime(freq * voice.mult, t);
      osc.detune.setValueAtTime(voice.detune, t);
      const voiceGain = ctx.createGain();
      voiceGain.gain.value = voice.gain;
      osc.connect(voiceGain);
      voiceGain.connect(filter);
      osc.start(t);
      osc.stop(end);
      oscs.push(osc);
      nodes.push(voiceGain);
    }
    this.trackVoices(oscs, nodes);
  }

  private playKick(t: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.drumGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(128, t);
    osc.frequency.exponentialRampToValueAtTime(44, t + 0.14);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.9 * Math.max(0.05, vel), t + 0.004);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + 0.26);
    osc.connect(env);
    env.connect(this.drumGain);
    osc.start(t);
    osc.stop(t + 0.3);
    this.trackVoice(osc, [env]);
  }

  private playSnare(t: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || !this.drumGain) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900, t);
    filter.Q.setValueAtTime(0.7, t);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.3 * Math.max(0.05, vel), t + 0.004);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + 0.17);
    source.connect(filter);
    filter.connect(env);
    env.connect(this.drumGain);
    source.start(t, (t * 3.7) % 0.3);
    source.stop(t + 0.22);
    this.trackVoice(source, [filter, env]);

    const body = ctx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(190, t);
    body.frequency.exponentialRampToValueAtTime(120, t + 0.09);
    const bodyEnv = ctx.createGain();
    bodyEnv.gain.setValueAtTime(SILENCE, t);
    bodyEnv.gain.linearRampToValueAtTime(0.18 * Math.max(0.05, vel), t + 0.004);
    bodyEnv.gain.exponentialRampToValueAtTime(SILENCE, t + 0.11);
    body.connect(bodyEnv);
    bodyEnv.connect(this.drumGain);
    body.start(t);
    body.stop(t + 0.14);
    this.trackVoice(body, [bodyEnv]);
  }

  private playTom(t: number, vel: number, freq: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.drumGain) return;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.16);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(0.5 * Math.max(0.05, vel), t + 0.004);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + 0.22);
    osc.connect(env);
    env.connect(this.drumGain);
    osc.start(t);
    osc.stop(t + 0.26);
    this.trackVoice(osc, [env]);
  }

  private playNoise(t: number, dur: number, type: BiquadFilterType, freq: number, q: number, peak: number, attack: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || !this.drumGain) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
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
    source.start(t, (t * 7.13) % 0.4);
    source.stop(t + dur + 0.05);
    this.trackVoice(source, [filter, env]);
  }

  private playRiser(t: number, dur: number, peak: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer || !this.drumGain) return;
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.1, t);
    filter.frequency.setValueAtTime(280, t);
    filter.frequency.exponentialRampToValueAtTime(3400, t + dur * 0.95);
    const env = ctx.createGain();
    env.gain.setValueAtTime(SILENCE, t);
    env.gain.linearRampToValueAtTime(Math.max(SILENCE, peak), t + dur * 0.92);
    env.gain.exponentialRampToValueAtTime(SILENCE, t + dur * 1.03);
    source.connect(filter);
    filter.connect(env);
    env.connect(this.drumGain);
    source.start(t, 0.05);
    source.stop(t + dur * 1.06);
    this.trackVoice(source, [filter, env]);
  }
}

/**
 * Run the tactical background score while `active` is true.
 * Returns true once the score is playing so callers can show a data marker.
 */
export function useTacticalMusic(active: boolean, musicVolume: number, masterVolume: number): boolean {
  const musicRef = useRef<TacticalMusic | null>(null);
  const musicAttemptRef = useRef(0);
  const [playing, setPlaying] = useState(false);

  // One score instance per mounted screen; always closed on unmount.
  useEffect(() => {
    const music = new TacticalMusic();
    musicRef.current = music;
    return () => {
      musicAttemptRef.current += 1;
      music.dispose();
      musicRef.current = null;
    };
  }, []);

  // The class clamps the product 0..1, matching Settings Master x Music volume.
  useEffect(() => {
    musicRef.current?.setVolume(musicVolume * masterVolume);
  }, [musicVolume, masterVolume]);

  const startMusic = () => {
    const music = musicRef.current;
    if (!music) return;
    const attempt = ++musicAttemptRef.current;
    void music.play()
      .then((started) => {
        if (musicAttemptRef.current === attempt) setPlaying(Boolean(started));
      })
      .catch(() => {
        if (musicAttemptRef.current === attempt) setPlaying(false);
      });
  };

  // Start on mount or activation, stop when the screen hides, and invalidate stale starts.
  useEffect(() => {
    if (!active) {
      musicAttemptRef.current += 1;
      setPlaying(false);
      musicRef.current?.stop();
      return;
    }
    startMusic();
    return () => {
      musicAttemptRef.current += 1;
    };
  }, [active]);

  // Browsers block audio before the first gesture. Keep retrying on each click or key press
  // until the score is playing, so a blocked attempt never removes the retry listeners.
  useEffect(() => {
    if (!active || playing) return;
    const retry = () => startMusic();
    window.addEventListener('pointerdown', retry);
    window.addEventListener('keydown', retry);
    return () => {
      window.removeEventListener('pointerdown', retry);
      window.removeEventListener('keydown', retry);
    };
  }, [active, playing]);

  return playing;
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}
