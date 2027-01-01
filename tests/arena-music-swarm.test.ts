// Main-page arena music: a non-looping FPS battle score with endless generated variation.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ARENA_MUSIC_BAR_SECONDS,
  ARENA_MUSIC_BPM,
  ARENA_MUSIC_CHAPTER_BARS,
  ARENA_MUSIC_CHAPTERS,
  ARENA_MUSIC_GENERATION_BARS,
  ARENA_MUSIC_SCRIPTED_BARS,
  ArenaMusic,
  arenaBarPlanAt,
  arenaBarSignature,
  arenaSectionAt,
} from '../src/app/arenaMusic';

describe('arena music arrangement', () => {
  it('uses 138 BPM, 12 unique 8-bar chapters and 96 scripted bars', () => {
    expect(ARENA_MUSIC_BPM).toBe(138);
    expect(ARENA_MUSIC_CHAPTER_BARS).toBe(8);
    expect(ARENA_MUSIC_CHAPTERS).toHaveLength(12);
    expect(ARENA_MUSIC_SCRIPTED_BARS).toBe(96);
    expect(ARENA_MUSIC_GENERATION_BARS).toBe(8);
    expect(ARENA_MUSIC_BAR_SECONDS * 96).toBeGreaterThan(160);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.id)).size).toBe(12);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.label)).size).toBe(12);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.progression.join('-'))).size).toBe(12);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => JSON.stringify(chapter.levels))).size).toBe(12);
    const chords = new Set(['Dm', 'Bb', 'F', 'C', 'Gm', 'A', 'Eb']);
    for (const [index, chapter] of ARENA_MUSIC_CHAPTERS.entries()) {
      expect(chapter.index).toBe(index);
      expect(chapter.bars).toBe(8);
      expect(chapter.startBar).toBe(index * 8);
      expect(chapter.progression).toHaveLength(8);
      expect(chapter.intensity).toHaveLength(8);
      for (const chord of chapter.progression) expect(chords.has(chord)).toBe(true);
      for (const value of chapter.intensity) {
        expect(value).toBeGreaterThanOrEqual(1);
        expect(value).toBeLessThanOrEqual(5);
      }
    }
    // All chord colours and pattern families are used somewhere in the score.
    expect(ARENA_MUSIC_CHAPTERS.filter((chapter) => chapter.arpVariant > 0).length).toBeGreaterThan(4);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.drumPattern)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.bassRiff)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.stabPattern)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => chapter.leadMotif).filter(Boolean)).size).toBe(4);
    expect(new Set(ARENA_MUSIC_CHAPTERS.flatMap((chapter) => [...chapter.progression])).size).toBe(7);
  });

  it('plays 96 scripted bars once, then stays in generated blocks that never return to the opening', () => {
    for (let bar = 0; bar < ARENA_MUSIC_SCRIPTED_BARS; bar++) {
      const section = arenaSectionAt(bar);
      const plan = arenaBarPlanAt(bar);
      const chapter = ARENA_MUSIC_CHAPTERS[Math.floor(bar / 8)];
      expect(section.scripted).toBe(true);
      expect(section.chapterIndex).toBe(chapter.index);
      expect(section.label).toBe(chapter.label);
      expect(plan.scripted).toBe(true);
      expect(plan.chapterIndex).toBe(chapter.index);
      expect(plan.bar).toBe(bar);
      expect(plan.barInBlock).toBe(bar % 8);
      expect(plan.blockIndex).toBe(Math.floor(bar / 8));
      expect(plan.chordName).toBe(chapter.progression[bar % 8]);
      expect(plan.chordHz).toHaveLength(6);
      for (let i = 1; i < plan.chordHz.length; i++) {
        expect(plan.chordHz[i]).toBeGreaterThan(plan.chordHz[i - 1]);
      }
      expect(plan.bassHz).toBeGreaterThan(30);
      expect(plan.stabHz).toHaveLength(3);
      expect(plan.fillBar).toBe(bar % 8 === 7);
    }
    for (const blockIndex of [12, 13, 40, 267, 5000]) {
      const bar = blockIndex * 8;
      const section = arenaSectionAt(bar);
      const plan = arenaBarPlanAt(bar);
      expect(section.scripted).toBe(false);
      expect(section.id).toBe('endless-ops');
      expect(section.chapterIndex).toBeNull();
      expect(section.blockIndex).toBe(blockIndex);
      expect(section.startBar).toBe(bar);
      expect(plan.scripted).toBe(false);
      expect(plan.chapterIndex).toBeNull();
      expect(plan.blockIndex).toBe(blockIndex);
      expect(plan.label).toBe('ENDLESS OPS');
      expect(Number.isFinite(plan.bassHz)).toBe(true);
      expect(plan.chordHz).toHaveLength(6);
      expect(plan.layers.drums).toBeGreaterThan(0);
      expect(plan.leadMotif).not.toBeNull();
      expect(plan.blockSignature).toBe(arenaBarSignature(bar));
      for (const chapter of ARENA_MUSIC_CHAPTERS) expect(section.label).not.toBe(chapter.label);
    }
    // Far-future and odd inputs stay finite and deterministic.
    for (const bar of [999999, 10_000_000]) {
      const plan = arenaBarPlanAt(bar);
      expect(Number.isFinite(plan.bassHz)).toBe(true);
      expect(Number.isFinite(plan.seed)).toBe(true);
      expect(plan.chordHz.every((freq) => Number.isFinite(freq) && freq > 50)).toBe(true);
      expect(plan.blockIndex).toBe(Math.floor(bar / 8));
    }
    expect(arenaBarPlanAt(-5).bar).toBe(0);
    expect(arenaBarPlanAt(Number.NaN).bar).toBe(0);
    expect(arenaBarPlanAt(96.9).bar).toBe(96);
  });

  it('generates unique musical blocks for hours and never settles into a fixed loop', () => {
    const scriptedSignatures = new Set(ARENA_MUSIC_CHAPTERS.map((chapter) => arenaBarSignature(chapter.startBar)));
    const signatures: string[] = [];
    const fingerprints: string[] = [];
    for (let blockIndex = 12; blockIndex < 524; blockIndex++) {
      const bar = blockIndex * 8;
      const signature = arenaBarSignature(bar);
      expect(arenaBarSignature(bar + 7)).toBe(signature);
      expect(arenaBarSignature(bar)).toBe(signature);
      expect(scriptedSignatures.has(signature)).toBe(false);
      signatures.push(signature);
      // Fingerprint only the musical output of all 8 bars, with no seed or block index.
      const bars = Array.from({ length: 8 }, (_, i) => arenaBarPlanAt(bar + i));
      fingerprints.push(JSON.stringify(bars.map((plan) => [
        plan.chordName, plan.intensity, plan.layers.drums, plan.layers.bass, plan.layers.stab,
        plan.layers.lead, plan.layers.arp, plan.layers.pad, plan.drumPattern, plan.bassRiff,
        plan.stabPattern, plan.arpVariant, plan.leadMotif, plan.leadTranspose, plan.leadOctave,
        plan.fillShape, plan.fillBar, plan.riserBar,
      ])));
    }
    // 512 generated blocks (about two hours of music) all differ by their musical plan, not a seed.
    expect(new Set(signatures).size).toBe(512);
    expect(new Set(fingerprints).size).toBe(512);
    // No short period repeats in the generated phase.
    for (const periodBlocks of [1, 2, 3, 4, 5, 8, 16, 32, 64, 128]) {
      let repeats = 0;
      for (let blockIndex = 12; blockIndex <= 140; blockIndex++) {
        if (arenaBarSignature(blockIndex * 8) === arenaBarSignature((blockIndex + periodBlocks) * 8)) repeats += 1;
      }
      expect(repeats).toBe(0);
    }
    // The generator uses real musical variety, not only a changing seed.
    const blocks = Array.from({ length: 64 }, (_, i) => Array.from({ length: 8 }, (_, bar) => arenaBarPlanAt((12 + i) * 8 + bar)));
    for (const bars of blocks) {
      expect(bars.filter((plan) => plan.fillBar)).toHaveLength(1);
      expect(bars.filter((plan) => plan.riserBar)).toHaveLength(1);
    }
    // Fills and risers move around the block instead of always landing on the last bar.
    expect(new Set(blocks.map((bars) => bars.findIndex((plan) => plan.fillBar))).size).toBeGreaterThan(1);
    expect(new Set(blocks.map((bars) => bars.findIndex((plan) => plan.riserBar))).size).toBeGreaterThan(1);
    const generated = blocks.map((bars) => bars[0]);
    expect(new Set(generated.map((plan) => plan.drumPattern)).size).toBeGreaterThan(1);
    expect(new Set(generated.map((plan) => plan.bassRiff)).size).toBeGreaterThan(1);
    expect(new Set(generated.map((plan) => plan.stabPattern)).size).toBeGreaterThan(1);
    expect(new Set(generated.map((plan) => plan.leadMotif)).size).toBeGreaterThan(1);
    expect(new Set(generated.map((plan) => plan.leadTranspose)).size).toBeGreaterThan(3);
    expect(new Set(generated.map((plan) => plan.chordName)).size).toBeGreaterThan(3);
  });
});

class FakeParam {
  value = 0;
  calls: string[] = [];
  setValueAtTime(value: number) {
    this.value = value;
    this.calls.push('set');
    return this;
  }
  linearRampToValueAtTime(value: number) {
    this.value = value;
    this.calls.push('linear');
    return this;
  }
  exponentialRampToValueAtTime(value: number) {
    this.value = value;
    this.calls.push('exp');
    return this;
  }
  setTargetAtTime(value: number) {
    this.value = value;
    this.calls.push('target');
    return this;
  }
  cancelScheduledValues() {
    this.calls.push('cancel');
    return this;
  }
}

class FakeNode {
  outputs: FakeNode[] = [];
  connect(destination: FakeNode) {
    this.outputs.push(destination);
    return destination;
  }
  disconnect() {
    this.outputs = [];
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam();
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam();
  detune = new FakeParam();
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  ended = false;
  start(time: number) {
    this.startedAt = time;
  }
  stop(time: number) {
    this.stoppedAt = time;
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;
  offset = 0;
  ended = false;
  start(time: number, offset = 0) {
    this.startedAt = time;
    this.offset = offset;
  }
  stop(time: number) {
    this.stoppedAt = time;
  }
}

class FakeFilter extends FakeNode {
  type = 'lowpass';
  frequency = new FakeParam();
  Q = new FakeParam();
}

class FakePanner extends FakeNode {
  pan = new FakeParam();
}

class FakeDelay extends FakeNode {
  delayTime = new FakeParam();
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
}

class FakeBuffer {
  data: Float32Array;
  duration: number;
  constructor(public numberOfChannels: number, public length: number, public sampleRate: number) {
    this.data = new Float32Array(length);
    this.duration = length / sampleRate;
  }
  getChannelData() {
    return this.data;
  }
}

class FakeAudioContext {
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  currentTime = 1;
  sampleRate = 1000;
  destination = new FakeNode();
  oscillators: FakeOscillator[] = [];
  bufferSources: FakeBufferSource[] = [];
  gains: FakeGain[] = [];
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  createGain() {
    const node = new FakeGain();
    this.gains.push(node);
    return node;
  }
  createOscillator() {
    const node = new FakeOscillator();
    this.oscillators.push(node);
    return node;
  }
  createBufferSource() {
    const node = new FakeBufferSource();
    this.bufferSources.push(node);
    return node;
  }
  createBiquadFilter() {
    return new FakeFilter();
  }
  createStereoPanner() {
    return new FakePanner();
  }
  createDelay() {
    return new FakeDelay();
  }
  createDynamicsCompressor() {
    return new FakeCompressor();
  }
  createBuffer(channels: number, length: number, sampleRate: number) {
    return new FakeBuffer(channels, length, sampleRate);
  }
}

function settle(ctx: FakeAudioContext): void {
  for (const source of [...ctx.oscillators, ...ctx.bufferSources]) {
    if (!source.ended && source.stoppedAt !== null && source.stoppedAt <= ctx.currentTime) {
      source.ended = true;
      source.onended?.();
    }
  }
}

function runFor(ctx: FakeAudioContext, seconds: number, step = 0.25): void {
  for (let elapsed = 0; elapsed < seconds; elapsed += step) {
    ctx.currentTime = Math.round((ctx.currentTime + step) * 1000) / 1000;
    vi.advanceTimersByTime(step * 1000);
    settle(ctx);
  }
}

describe('arena music player', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resumes audio, schedules arena layers, clamps volume, pauses mid-stream and stops cleanly', async () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    const music = new ArenaMusic({ volume: 0.36, createAudioContext: () => ctx as unknown as AudioContext });
    const internals = music as unknown as { stepIndex: number; voices: Set<unknown> };
    expect(await music.play()).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('running');
    expect(music.isPlaying).toBe(true);
    expect(ctx.gains.length).toBeGreaterThan(5);
    const master = ctx.gains[0];
    expect(master.gain.calls).toContain('target');
    expect(master.gain.value).toBeCloseTo(0.36, 3);
    // The opening bar already schedules pad, kick, hats, bass and stabs.
    expect(ctx.oscillators.length).toBeGreaterThan(8);
    expect(ctx.bufferSources.length).toBeGreaterThan(0);
    expect(ctx.oscillators.every((osc) => osc.startedAt !== null)).toBe(true);
    expect(ctx.bufferSources.every((source) => source.loop === false)).toBe(true);
    runFor(ctx, 1);
    expect(ctx.oscillators.length).toBeGreaterThan(8);

    // Volume clamps including NaN, 0, negative and above 1.
    music.setVolume(0.2);
    expect(master.gain.value).toBeCloseTo(0.2, 3);
    music.setVolume(0);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    music.setVolume(Number.NaN);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    music.setVolume(-4);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    music.setVolume(5);
    expect(master.gain.value).toBeCloseTo(1, 3);
    music.setVolume(0.36);

    // Suppress keeps the current step and stops scheduling.
    const stepBefore = internals.stepIndex;
    expect(stepBefore).toBeGreaterThan(8);
    music.setSuppressed(true);
    expect(music.isPlaying).toBe(false);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    const pausedOsc = ctx.oscillators.length;
    const pausedBuf = ctx.bufferSources.length;
    runFor(ctx, 1.5);
    expect(ctx.oscillators.length).toBe(pausedOsc);
    expect(ctx.bufferSources.length).toBe(pausedBuf);
    expect(internals.stepIndex).toBe(stepBefore);

    // Resume continues from the paused step instead of restarting at bar 0.
    music.setSuppressed(false);
    expect(music.isPlaying).toBe(true);
    expect(master.gain.value).toBeCloseTo(0.36, 3);
    expect(ctx.oscillators.length).toBeGreaterThan(pausedOsc);
    expect(internals.stepIndex).toBeGreaterThan(stepBefore);

    // Stop fades out and stops every scheduled voice early.
    const stopAt = ctx.currentTime;
    music.stop();
    expect(music.isPlaying).toBe(false);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    for (const source of [...ctx.oscillators, ...ctx.bufferSources]) {
      expect(source.stoppedAt).not.toBeNull();
      expect(source.stoppedAt as number).toBeLessThanOrEqual(stopAt + 0.09);
    }
    const stoppedOsc = ctx.oscillators.length;
    runFor(ctx, 1);
    expect(ctx.oscillators.length).toBe(stoppedOsc);

    // Stop clears the voice tracking set so stale sources cannot hold the voice cap.
    expect(internals.voices.size).toBe(0);

    // A fresh play() after stop() starts again at the opening bar.
    expect(await music.play()).toBe(true);
    expect(internals.stepIndex).toBeLessThan(4);
    music.stop();
    expect(internals.voices.size).toBe(0);
    music.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    music.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('survives rapid stop and play cycles without exhausting the voice budget', async () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    const music = new ArenaMusic({ createAudioContext: () => ctx as unknown as AudioContext });
    const internals = music as unknown as { voices: Set<unknown> };
    for (let i = 0; i < 40; i++) {
      expect(await music.play()).toBe(true);
      runFor(ctx, 0.2, 0.1);
      music.stop();
      expect(internals.voices.size).toBe(0);
    }
    expect(await music.play()).toBe(true);
    const before = ctx.oscillators.length;
    runFor(ctx, 1.5);
    // Scheduled sources are still created after 40 rapid cycles.
    expect(ctx.oscillators.length).toBeGreaterThan(before + 8);
    expect(internals.voices.size).toBeLessThanOrEqual(96);
    music.stop();
    music.dispose();
  });

  it('plays past the 96 scripted bars into generated blocks with a bounded voice count and no looped buffers', async () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    const music = new ArenaMusic({ volume: 0.36, createAudioContext: () => ctx as unknown as AudioContext });
    const internals = music as unknown as { stepIndex: number; voices: Set<unknown> };
    await music.play();
    // Run about three minutes: past the full scripted form (about 167 s) into generated ENDLESS OPS blocks.
    runFor(ctx, ARENA_MUSIC_BAR_SECONDS * ARENA_MUSIC_SCRIPTED_BARS + 10);
    expect(music.isPlaying).toBe(true);
    expect(internals.stepIndex).toBeGreaterThan(ARENA_MUSIC_SCRIPTED_BARS * 16);
    expect(internals.stepIndex).toBeLessThan((ARENA_MUSIC_SCRIPTED_BARS + 30) * 16);
    expect(ctx.oscillators.length).toBeGreaterThan(500);
    expect(ctx.bufferSources.length).toBeGreaterThan(100);
    expect(ctx.oscillators.every((osc) => osc.startedAt !== null)).toBe(true);
    expect(ctx.bufferSources.every((source) => source.loop === false && source.startedAt !== null)).toBe(true);
    for (const source of ctx.bufferSources) {
      expect(source.offset).toBeGreaterThanOrEqual(0);
      expect(source.offset).toBeLessThan(2);
    }
    expect(internals.voices.size).toBeLessThanOrEqual(96);
    music.stop();
    music.dispose();
  });

  it('cancels a pending play when stopped before audio resumes', async () => {
    const ctx = new FakeAudioContext();
    let release: () => void = () => {};
    ctx.resume.mockImplementation(() => new Promise<void>((resolve) => {
      release = () => {
        ctx.state = 'running';
        resolve();
      };
    }));
    const music = new ArenaMusic({ createAudioContext: () => ctx as unknown as AudioContext });
    const pending = music.play();
    music.stop();
    release();
    await expect(pending).resolves.toBe(false);
    expect(music.isPlaying).toBe(false);
    expect(ctx.oscillators.length).toBe(0);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.0001, 4);
    music.dispose();
  });

  it('fails soft when Web Audio is unavailable and dispose is idempotent', async () => {
    const broken = new ArenaMusic({
      createAudioContext: () => {
        throw new Error('no web audio');
      },
    });
    await expect(broken.play()).resolves.toBe(false);
    expect(broken.isPlaying).toBe(false);
    broken.dispose();
    broken.dispose();
  });
});
