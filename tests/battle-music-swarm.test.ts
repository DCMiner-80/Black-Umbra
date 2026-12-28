// Battle music swarm: procedural looping stems layered over the pad, urgency mix, clean stop/start.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SoundSystem } from '../src/game/audio';
import { DEFAULT_SETTINGS, type GameSettings } from '../shared/types';

type Listener = (event: { type: string; isTrusted: boolean; preventDefault: () => void }) => void;

class FakeParam {
  private current = 0;
  history: { method: string; value: number; args: number[] }[] = [];
  violations: string[] = [];

  get value(): number {
    return this.current;
  }
  set value(v: number) {
    if (!Number.isFinite(v)) this.violations.push(`value=${String(v)}`);
    this.current = Number.isFinite(v) ? v : 0;
  }

  private record(method: string, value: number, args: number[]): void {
    if (!Number.isFinite(value) || args.some((a) => !Number.isFinite(a))) {
      this.violations.push(`${method}(${[value, ...args].map(String).join(', ')})`);
    }
    this.history.push({ method, value, args });
  }
  setValueAtTime(v: number, t: number): FakeParam { this.record('setValueAtTime', v, [t]); return this; }
  setTargetAtTime(v: number, t: number, tau: number): FakeParam { this.record('setTargetAtTime', v, [t, tau]); return this; }
  exponentialRampToValueAtTime(v: number, t: number): FakeParam { this.record('exponentialRampToValueAtTime', v, [t]); return this; }
  linearRampToValueAtTime(v: number, t: number): FakeParam { this.record('linearRampToValueAtTime', v, [t]); return this; }
  cancelScheduledValues(t: number): FakeParam { this.record('cancelScheduledValues', 0, [t]); return this; }

  /** Last explicit automation target (setValueAtTime/setTargetAtTime), ignoring ramps. */
  lastExplicit(): number | undefined {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const h = this.history[i];
      if (h.method === 'setTargetAtTime' || h.method === 'setValueAtTime') return h.value;
    }
    return undefined;
  }
}

class FakeNode {
  connections: unknown[] = [];
  disconnected = false;
  constructor(readonly context: FakeContext) {}
  connect(dest: unknown): unknown {
    this.connections.push(dest);
    return dest;
  }
  disconnect(): void {
    this.disconnected = true;
    this.connections = [];
  }
}

class FakeGain extends FakeNode {
  gain: FakeParam;
  constructor(ctx: FakeContext) { super(ctx); this.gain = ctx.makeParam(); }
}
class FakeCompressor extends FakeNode {
  threshold: FakeParam; knee: FakeParam; ratio: FakeParam; attack: FakeParam; release: FakeParam;
  constructor(ctx: FakeContext) {
    super(ctx);
    this.threshold = ctx.makeParam(); this.knee = ctx.makeParam(); this.ratio = ctx.makeParam();
    this.attack = ctx.makeParam(); this.release = ctx.makeParam();
  }
}
class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency: FakeParam;
  detune: FakeParam;
  started: number[] = [];
  stopped: number[] = [];
  constructor(ctx: FakeContext) { super(ctx); this.frequency = ctx.makeParam(); this.detune = ctx.makeParam(); }
  start(t = 0): void { this.started.push(t); }
  stop(t = 0): void { this.stopped.push(t); }
}
class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  started: { when: number; offset?: number }[] = [];
  stopped: number[] = [];
  start(when = 0, offset?: number): void { this.started.push({ when, offset }); }
  stop(when = 0): void { this.stopped.push(when); }
}
class FakeBiquad extends FakeNode {
  type = 'lowpass';
  frequency: FakeParam;
  Q: FakeParam;
  constructor(ctx: FakeContext) { super(ctx); this.frequency = ctx.makeParam(); this.Q = ctx.makeParam(); }
}
class FakePanner extends FakeNode {
  pan: FakeParam;
  constructor(ctx: FakeContext) { super(ctx); this.pan = ctx.makeParam(); }
}
class FakeConvolver extends FakeNode {
  normalize = false;
  buffer: FakeBuffer | null = null;
}
class FakeBuffer {
  private readonly channels: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(ch: number): Float32Array { return this.channels[ch]; }
}

class FakeContext {
  state: 'suspended' | 'running' | 'closed' | 'interrupted';
  currentTime = 1.25;
  sampleRate = 48000;
  readonly destination: FakeNode;
  readonly params: FakeParam[] = [];
  readonly nodes: FakeNode[] = [];
  readonly oscillators: FakeOscillator[] = [];
  readonly bufferSources: FakeBufferSource[] = [];
  readonly buffers: FakeBuffer[] = [];
  readonly resumeCalls: boolean[] = [];
  closeCalls = 0;

  constructor() {
    const win = (globalThis as unknown as { window?: { __inGesture?: boolean } }).window;
    this.state = win?.__inGesture ? 'running' : 'suspended';
    this.destination = new FakeNode(this);
  }
  makeParam(initial = 0): FakeParam {
    const p = new FakeParam();
    p.value = initial;
    this.params.push(p);
    return p;
  }
  register<T extends FakeNode>(node: T): T {
    this.nodes.push(node);
    return node;
  }
  createGain(): FakeGain { return this.register(new FakeGain(this)); }
  createDynamicsCompressor(): FakeCompressor { return this.register(new FakeCompressor(this)); }
  createOscillator(): FakeOscillator {
    const osc = this.register(new FakeOscillator(this));
    this.oscillators.push(osc);
    return osc;
  }
  createBufferSource(): FakeBufferSource {
    const src = this.register(new FakeBufferSource(this));
    this.bufferSources.push(src);
    return src;
  }
  createBiquadFilter(): FakeBiquad { return this.register(new FakeBiquad(this)); }
  createStereoPanner(): FakePanner { return this.register(new FakePanner(this)); }
  createConvolver(): FakeConvolver { return this.register(new FakeConvolver(this)); }
  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    const b = new FakeBuffer(channels, length, sampleRate);
    this.buffers.push(b);
    return b;
  }
  resume(): Promise<void> {
    const win = (globalThis as unknown as { window?: { __inGesture?: boolean } }).window;
    this.resumeCalls.push(Boolean(win?.__inGesture));
    if (this.state === 'closed') return Promise.reject(new Error('closed'));
    if (win?.__inGesture) {
      this.state = 'running';
      return Promise.resolve();
    }
    return Promise.reject(new Error('NotAllowedError'));
  }
  suspend(): Promise<void> {
    if (this.state === 'closed') return Promise.reject(new Error('closed'));
    this.state = 'suspended';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.closeCalls++;
    this.state = 'closed';
    return Promise.resolve();
  }
  violations(): string[] {
    const v: string[] = [];
    for (const p of this.params) v.push(...p.violations);
    return v;
  }
}

interface Harness {
  win: {
    __inGesture: boolean;
    AudioContext: new () => FakeContext;
    addEventListener: (type: string, fn: Listener) => void;
    removeEventListener: (type: string, fn: Listener) => void;
    listeners: Map<string, Set<Listener>>;
    dispatch: (type: string) => void;
  };
  doc: {
    visibilityState: string;
    addEventListener: (type: string, fn: Listener) => void;
    removeEventListener: (type: string, fn: Listener) => void;
    dispatchVisibility: (state: string) => void;
  };
  contexts: FakeContext[];
}

const originalWindow = (globalThis as { window?: unknown }).window;
const originalDocument = (globalThis as { document?: unknown }).document;

function install(sampleRate = 48000): Harness {
  const contexts: FakeContext[] = [];
  const listeners = new Map<string, Set<Listener>>();
  const docListeners = new Map<string, Set<Listener>>();
  class TestAudioContext extends FakeContext {
    constructor() {
      super();
      this.sampleRate = sampleRate;
      contexts.push(this);
    }
  }
  const win: Harness['win'] = {
    __inGesture: false,
    AudioContext: TestAudioContext as unknown as new () => FakeContext,
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type, fn) => { listeners.get(type)?.delete(fn); },
    listeners,
    dispatch: (type) => {
      win.__inGesture = true;
      try {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, isTrusted: true, preventDefault: () => {} });
      } finally {
        win.__inGesture = false;
      }
    },
  };
  const doc: Harness['doc'] = {
    visibilityState: 'visible',
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type)!.add(fn);
    },
    removeEventListener: (type, fn) => { docListeners.get(type)?.delete(fn); },
    dispatchVisibility: (state) => {
      doc.visibilityState = state;
      for (const fn of [...(docListeners.get('visibilitychange') ?? [])]) fn({ type: 'visibilitychange', isTrusted: true, preventDefault: () => {} });
    },
  };
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
  return { win, doc, contexts };
}

function uninstall(): void {
  if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window;
  else Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
  if (originalDocument === undefined) delete (globalThis as { document?: unknown }).document;
  else Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
}

function makeSettings(overrides: Record<string, unknown> = {}): GameSettings {
  return { ...DEFAULT_SETTINGS, ...overrides } as GameSettings;
}

interface BattleNodes {
  filter?: FakeBiquad;
  pulseGain?: FakeGain;
  battleFilter?: FakeBiquad;
  drumsGain?: FakeGain;
  bassGain?: FakeGain;
  leadGain?: FakeGain;
  stop: (immediate?: boolean) => void;
}

interface Internals {
  ctx: FakeContext | null;
  musicBus: FakeGain | null;
  musicNodes: BattleNodes | null;
  musicOn: boolean;
}

function internals(sound: SoundSystem): Internals {
  return sound as unknown as Internals;
}

/** Create a SoundSystem whose context is unlocked by a real (trusted) gesture. */
function unlocked(
  settings: GameSettings = makeSettings(),
  sampleRate = 48000,
): { harness: Harness; sound: SoundSystem; ctx: FakeContext } {
  const harness = install(sampleRate);
  const sound = new SoundSystem(settings);
  harness.win.dispatch('click');
  const ctx = harness.contexts[harness.contexts.length - 1];
  if (!ctx) throw new Error('gesture did not create an AudioContext');
  return { harness, sound, ctx };
}

/** True when `start` reaches `target` by following node connections. */
function reaches(start: FakeNode, target: FakeNode): boolean {
  const seen = new Set<FakeNode>();
  const stack: FakeNode[] = [start];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === target) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of node.connections) {
      if (next instanceof FakeNode) stack.push(next);
    }
  }
  return false;
}

function scanBuffer(buf: FakeBuffer): { nonFinite: number; peak: number; nonzero: number; rms: number } {
  let nonFinite = 0;
  let peak = 0;
  let nonzero = 0;
  let sumSquares = 0;
  let total = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      total++;
      if (!Number.isFinite(v)) {
        nonFinite++;
      } else {
        const a = Math.abs(v);
        if (a > peak) peak = a;
        if (a > 1e-5) nonzero++;
        sumSquares += v * v;
      }
    }
  }
  return { nonFinite, peak, nonzero, rms: total > 0 ? Math.sqrt(sumSquares / total) : 0 };
}

function channelPeak(data: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    const a = Math.abs(data[i]);
    if (a > peak) peak = a;
  }
  return peak;
}

function channelRms(data: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / data.length);
}

/** Stem buffers created by the most recent startMusic call, in drums, bass, lead order. */
function recentStemBuffers(ctx: FakeContext): FakeBuffer[] {
  return ctx.bufferSources.slice(-3).map((src) => src.buffer as FakeBuffer);
}

describe('SoundSystem battle music', () => {
  beforeEach(() => {
    uninstall();
  });
  afterEach(() => {
    uninstall();
  });

  it('adds three looping battle stems under the music bus while keeping the eight-oscillator pad', () => {
    const { sound, ctx } = unlocked();
    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.bufferSources.length;

    sound.startMusic();

    // Pad/pulse layer contract stays intact.
    expect(ctx.oscillators.length - oscBefore).toBe(8);

    const musicBus = internals(sound).musicBus!;
    const sources = ctx.bufferSources.slice(srcBefore);
    expect(sources).toHaveLength(3);
    for (const src of sources) {
      expect(src.loop).toBe(true);
      expect(src.loopStart).toBe(0);
      expect(src.started).toHaveLength(1);
      expect(Number.isFinite(src.started[0].when)).toBe(true);
      expect(src.started[0].when).toBe(ctx.currentTime);
      expect(src.buffer).toBeInstanceOf(FakeBuffer);
      expect(src.loopEnd).toBeGreaterThan(6);
      // Every stem is routed through the music bus, never straight to the master/output.
      expect(reaches(src, musicBus)).toBe(true);
      expect(reaches(src, ctx.destination)).toBe(true);
      expect(src.connections[0]).not.toBe(ctx.destination);
    }
    // Distinct stems (drums, bass, lead).
    expect(new Set(sources.map((s) => s.buffer)).size).toBe(3);

    const nodes = internals(sound).musicNodes!;
    expect(nodes.drumsGain).toBeInstanceOf(FakeGain);
    expect(nodes.bassGain).toBeInstanceOf(FakeGain);
    expect(nodes.leadGain).toBeInstanceOf(FakeGain);
    expect(nodes.battleFilter).toBeInstanceOf(FakeBiquad);
    // The two rhythm stems share the battle filter; the lead has its own gain to the music bus.
    const gainTargets = new Set<unknown>();
    for (const src of sources) gainTargets.add(src.connections[0]);
    expect(gainTargets.has(nodes.drumsGain)).toBe(true);
    expect(gainTargets.has(nodes.bassGain)).toBe(true);
    expect(gainTargets.has(nodes.leadGain)).toBe(true);
    expect(nodes.battleFilter!.connections).toContain(musicBus);
    expect(nodes.leadGain!.connections).toContain(musicBus);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('synthesizes finite, non-silent, equal-length stems with safe peaks and clean loop seams', () => {
    const { sound, ctx } = unlocked();
    sound.startMusic();
    const [drumsBuf, bassBuf, leadBuf] = recentStemBuffers(ctx);
    expect(drumsBuf).toBeInstanceOf(FakeBuffer);

    const stems: [string, FakeBuffer, number, number][] = [
      ['drums', drumsBuf, 1, 0.82],
      ['bass', bassBuf, 1, 0.78],
      ['lead', leadBuf, 2, 0.72],
    ];
    for (const [name, buf, channels, targetPeak] of stems) {
      expect(buf.numberOfChannels, name).toBe(channels);
      expect(buf.length, name).toBe(drumsBuf.length);
      expect(buf.sampleRate, name).toBe(ctx.sampleRate);
      // Whole-bar loop length at a battle tempo (roughly 7-12 seconds for four bars).
      expect(buf.length, name).toBeGreaterThan(ctx.sampleRate * 6);
      expect(buf.length, name).toBeLessThan(ctx.sampleRate * 13);
      const scan = scanBuffer(buf);
      expect(scan.nonFinite, `${name} non-finite samples`).toBe(0);
      expect(scan.peak, `${name} peak near target`).toBeGreaterThan(targetPeak - 0.02);
      expect(scan.peak, `${name} peak`).toBeLessThanOrEqual(targetPeak + 0.001);
      expect(scan.nonzero, `${name} audible samples`).toBeGreaterThan(buf.length * channels * 0.05);
      expect(scan.rms, `${name} rms`).toBeGreaterThan(0.01);
      for (let ch = 0; ch < channels; ch++) {
        const data = buf.getChannelData(ch);
        const seam = Math.abs(data[0] - data[data.length - 1]);
        expect(seam, `${name} ch${ch} loop seam`).toBeLessThan(0.15);
      }
    }
    // Lead stereo: shared peak normalization across both channels and balanced channel energy.
    const leadL = leadBuf.getChannelData(0);
    const leadR = leadBuf.getChannelData(1);
    const combinedPeak = Math.max(channelPeak(leadL), channelPeak(leadR));
    expect(combinedPeak).toBeCloseTo(0.72, 3);
    const rmsRatio = channelRms(leadR) / channelRms(leadL);
    expect(rmsRatio).toBeGreaterThan(0.9);
    expect(rmsRatio).toBeLessThan(1.1);
    let diff = 0;
    for (let i = 0; i < leadL.length; i += 97) diff += Math.abs(leadL[i] - leadR[i]);
    expect(diff).toBeGreaterThan(1);
    // Bass stem is DC-free.
    const bass = bassBuf.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < bass.length; i++) sum += bass[i];
    expect(Math.abs(sum / bass.length)).toBeLessThan(1e-4);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('startMusic is idempotent and stopMusic stops every oscillator and stem once', () => {
    const { sound, ctx } = unlocked();
    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.bufferSources.length;

    sound.startMusic();
    const musicOscs = ctx.oscillators.slice(oscBefore);
    const musicSrcs = ctx.bufferSources.slice(srcBefore);
    expect(musicOscs).toHaveLength(8);
    expect(musicSrcs).toHaveLength(3);

    // Second call is a no-op: no extra oscillators, sources or generated buffers.
    const bufAfterFirst = ctx.buffers.length;
    sound.startMusic();
    expect(ctx.oscillators.length - oscBefore).toBe(8);
    expect(ctx.bufferSources.length - srcBefore).toBe(3);
    expect(ctx.buffers.length).toBe(bufAfterFirst);

    sound.stopMusic();
    expect(internals(sound).musicOn).toBe(false);
    expect(internals(sound).musicNodes).toBeNull();
    expect(musicOscs.every((o) => o.stopped.length === 1)).toBe(true);
    expect(musicSrcs.every((s) => s.stopped.length === 1)).toBe(true);

    // Restart reuses the cached stem buffers and creates fresh nodes.
    sound.startMusic();
    expect(ctx.buffers.length).toBe(bufAfterFirst);
    const restartedSrcs = ctx.bufferSources.slice(srcBefore + 3);
    expect(restartedSrcs).toHaveLength(3);
    expect(restartedSrcs.every((s) => s.loop && s.started.length === 1 && s.loopStart === 0)).toBe(true);
    expect(restartedSrcs.map((s) => s.buffer)).toEqual(musicSrcs.map((s) => s.buffer));
    sound.stopMusic();
    expect(restartedSrcs.every((s) => s.stopped.length === 1)).toBe(true);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('setUrgent pushes the battle mix: louder drums and bass, open filter, lead layer in', () => {
    const { sound, ctx } = unlocked();
    sound.startMusic();
    const nodes = internals(sound).musicNodes!;
    const drums = nodes.drumsGain!.gain;
    const bass = nodes.bassGain!.gain;
    const lead = nodes.leadGain!.gain;
    const battleFreq = nodes.battleFilter!.frequency;

    const normalDrums = drums.lastExplicit()!;
    const normalBass = bass.lastExplicit()!;
    const normalLead = lead.lastExplicit()!;
    const normalCutoff = battleFreq.lastExplicit() ?? battleFreq.value;
    expect(normalDrums).toBeCloseTo(0.22, 5);
    expect(normalBass).toBeCloseTo(0.11, 5);
    expect(normalLead).toBeLessThan(0.01);
    expect(normalCutoff).toBeGreaterThan(1000);
    // Normal mix fades in smoothly toward its target instead of jumping.
    expect(drums.history[0].method).toBe('setTargetAtTime');
    expect(drums.history[0].value).toBeCloseTo(0.22, 5);
    expect(drums.history[0].args[1]).toBeGreaterThan(0);

    sound.setUrgent(true);
    expect(drums.lastExplicit()!).toBeCloseTo(0.28, 5);
    expect(bass.lastExplicit()!).toBeCloseTo(0.135, 5);
    expect(lead.lastExplicit()!).toBeCloseTo(0.16, 5);
    expect(battleFreq.lastExplicit()!).toBeGreaterThan(normalCutoff);
    // Pad urgency behavior is preserved.
    expect(nodes.filter!.frequency.lastExplicit()).toBe(720);
    expect(nodes.pulseGain!.gain.lastExplicit()).toBe(0.055);

    sound.setUrgent(false);
    expect(drums.lastExplicit()).toBeCloseTo(normalDrums, 5);
    expect(bass.lastExplicit()).toBeCloseTo(normalBass, 5);
    expect(lead.lastExplicit()).toBeCloseTo(normalLead, 5);
    expect(battleFreq.lastExplicit()).toBeCloseTo(normalCutoff, 5);
    expect(nodes.filter!.frequency.lastExplicit()).toBe(380);
    expect(nodes.pulseGain!.gain.lastExplicit()).toBe(0.0001);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('applies the urgent battle mix right away when the flag is set before startMusic', () => {
    const { sound, ctx } = unlocked();
    sound.setUrgent(true);
    sound.startMusic();
    const nodes = internals(sound).musicNodes!;
    expect(nodes.drumsGain!.gain.lastExplicit()).toBeCloseTo(0.28, 5);
    expect(nodes.bassGain!.gain.lastExplicit()).toBeCloseTo(0.135, 5);
    expect(nodes.leadGain!.gain.lastExplicit()).toBeCloseTo(0.16, 5);
    expect(nodes.battleFilter!.frequency.lastExplicit() ?? nodes.battleFilter!.frequency.value).toBe(14000);
    expect(nodes.filter!.frequency.lastExplicit()).toBe(720);
    expect(nodes.pulseGain!.gain.lastExplicit()).toBe(0.055);
    sound.setUrgent(false);
    expect(nodes.drumsGain!.gain.lastExplicit()).toBeCloseTo(0.22, 5);
    expect(nodes.leadGain!.gain.lastExplicit()).toBeCloseTo(0.0001, 5);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('fades music out on stopMusic, detaches the old nodes after the fade, and keeps a restarted track alive', async () => {
    const { sound, ctx } = unlocked();
    sound.startMusic();
    const oldNodes = internals(sound).musicNodes!;
    const oldSrcs = ctx.bufferSources.slice(-3);
    const oldOscs = ctx.oscillators.slice(-8);
    expect(oldSrcs.every((s) => !s.disconnected)).toBe(true);

    sound.stopMusic();
    expect(internals(sound).musicOn).toBe(false);
    expect(internals(sound).musicNodes).toBeNull();

    // Gains are faded toward silence and stops are scheduled slightly in the future.
    const fadeEnd = ctx.currentTime + 0.15;
    for (const gain of [oldNodes.drumsGain!, oldNodes.bassGain!, oldNodes.leadGain!]) {
      const last = gain.gain.history[gain.gain.history.length - 1];
      expect(last.method).toBe('setTargetAtTime');
      expect(last.value).toBeCloseTo(0.0001, 5);
      expect(last.args[0]).toBe(ctx.currentTime);
      expect(last.args[1]).toBeGreaterThan(0);
    }
    expect(oldSrcs.every((s) => s.stopped.length === 1 && s.stopped[0] >= fadeEnd - 1e-6)).toBe(true);
    expect(oldOscs.every((o) => o.stopped.length === 1 && o.stopped[0] >= fadeEnd - 1e-6)).toBe(true);
    // Nodes stay connected during the fade so the tail is not cut off.
    expect(oldNodes.drumsGain!.disconnected).toBe(false);
    expect(oldNodes.battleFilter!.disconnected).toBe(false);

    // Restarting before the fade timer fires uses fresh nodes that stay connected.
    sound.startMusic();
    const newNodes = internals(sound).musicNodes!;
    const newSrcs = ctx.bufferSources.slice(-3);
    expect(newNodes).not.toBe(oldNodes);
    expect(newSrcs.every((s) => !s.disconnected && s.started.length === 1)).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 280));
    // Only the old node set was detached; the new track is untouched.
    expect(oldNodes.drumsGain!.disconnected).toBe(true);
    expect(oldNodes.bassGain!.disconnected).toBe(true);
    expect(oldNodes.leadGain!.disconnected).toBe(true);
    expect(oldNodes.battleFilter!.disconnected).toBe(true);
    expect(oldNodes.filter!.disconnected).toBe(true);
    expect(oldSrcs.every((s) => s.disconnected)).toBe(true);
    expect(newNodes.drumsGain!.disconnected).toBe(false);
    expect(newNodes.leadGain!.disconnected).toBe(false);
    expect(newSrcs.every((s) => !s.disconnected)).toBe(true);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('cleans up with no stuck nodes when startMusic fails before the pad starts', () => {
    // Use an unused sample rate so the stem build really calls createBuffer.
    const { sound, ctx } = unlocked(makeSettings(), 40000);
    const buffersBefore = ctx.buffers.length;
    ctx.createBuffer = (() => {
      throw new Error('createBuffer failed');
    }) as FakeContext['createBuffer'];

    expect(() => sound.startMusic()).not.toThrow();
    expect(internals(sound).musicOn).toBe(false);
    expect(internals(sound).musicNodes).toBeNull();
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.bufferSources).toHaveLength(0);
    expect(ctx.buffers.length).toBe(buffersBefore);

    // A later successful start at the same rate still works.
    const fresh = unlocked(makeSettings(), 40000);
    fresh.sound.startMusic();
    expect(internals(fresh.sound).musicOn).toBe(true);
    expect(fresh.ctx.bufferSources.slice(-3).every((s) => s.loop && s.started.length === 1)).toBe(true);
    fresh.sound.dispose();
    sound.dispose();
  });

  it('stops started oscillators and disconnects created nodes when startMusic fails partway', () => {
    // Unused sample rate so the stems build cleanly; the third biquad is the battle filter.
    const { sound, ctx } = unlocked(makeSettings(), 42000);
    const nodesBefore = ctx.nodes.length;
    const oscBefore = ctx.oscillators.length;
    const originalCreateBiquad = ctx.createBiquadFilter.bind(ctx);
    let biquads = 0;
    ctx.createBiquadFilter = () => {
      biquads++;
      if (biquads === 3) throw new Error('battle filter failed');
      return originalCreateBiquad();
    };

    expect(() => sound.startMusic()).not.toThrow();
    expect(biquads).toBe(3);
    expect(internals(sound).musicOn).toBe(false);
    expect(internals(sound).musicNodes).toBeNull();
    const startedOscs = ctx.oscillators.slice(oscBefore);
    // The pad oscillators (8) were already started before the failure.
    expect(startedOscs.length).toBe(8);
    expect(startedOscs.every((o) => o.stopped.length === 1)).toBe(true);
    const createdNodes = ctx.nodes.slice(nodesBefore);
    expect(createdNodes.length).toBeGreaterThan(8);
    expect(createdNodes.every((n) => n.disconnected)).toBe(true);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('reuses the shared stem cache across SoundSystem instances and bounds it by sample rate', () => {
    const make = (rate: number) => {
      const { sound, ctx } = unlocked(makeSettings(), rate);
      const buffersBefore = ctx.buffers.length;
      sound.startMusic();
      const stemBuffers = ctx.buffers.slice(buffersBefore);
      const sources = ctx.bufferSources.slice(-3);
      return { sound, ctx, stemBuffers, sources };
    };

    // 44100 is not used elsewhere in this file: first use builds three stems.
    const first = make(44100);
    expect(first.stemBuffers).toHaveLength(3);
    expect(first.stemBuffers.every((b) => b.sampleRate === 44100)).toBe(true);
    const firstBuffers = first.sources.map((s) => s.buffer);
    first.sound.stopMusic();
    first.sound.dispose();

    // A new SoundSystem at the same rate reuses the cached buffers (no new stem buffers).
    const second = make(44100);
    expect(second.stemBuffers).toHaveLength(0);
    expect(second.sources.map((s) => s.buffer)).toEqual(firstBuffers);
    expect(second.sources.every((s) => s.loop && s.loopStart === 0)).toBe(true);
    second.sound.dispose();

    // A different sample rate gets its own stem length.
    const third = make(32000);
    expect(third.stemBuffers).toHaveLength(3);
    expect(third.stemBuffers.every((b) => b.sampleRate === 32000 && b.length < first.stemBuffers[0].length)).toBe(true);
    third.sound.dispose();

    // Cache holds at most two sample rates: a third rate evicts the least recently used one.
    const fourth = make(22050);
    expect(fourth.stemBuffers).toHaveLength(3);
    fourth.sound.dispose();

    // 44100 was evicted above, so it is rebuilt; 32000 was evicted by this build.
    const fifth = make(44100);
    expect(fifth.stemBuffers).toHaveLength(3);
    fifth.sound.dispose();
  });

  it('keeps urgency changes safe under rapid toggles and after stop or dispose', () => {
    const { sound, ctx } = unlocked();
    sound.startMusic();
    for (let i = 0; i < 5; i++) {
      sound.setUrgent(true);
      sound.setUrgent(false);
    }
    const nodes = internals(sound).musicNodes!;
    expect(Number.isFinite(nodes.drumsGain!.gain.lastExplicit()!)).toBe(true);
    expect(nodes.drumsGain!.gain.lastExplicit()).toBeCloseTo(0.22, 5);
    expect(ctx.violations()).toEqual([]);

    sound.setUrgent(true);
    sound.stopMusic();
    expect(() => {
      sound.setUrgent(false);
      sound.setUrgent(true);
      sound.setUrgent(false);
    }).not.toThrow();
    expect(internals(sound).musicNodes).toBeNull();

    sound.dispose();
    expect(() => {
      sound.setUrgent(true);
      sound.setUrgent(false);
    }).not.toThrow();
    expect(ctx.violations()).toEqual([]);
  });

  it('routes the battle layer through the music bus so musicVolume and mute apply', () => {
    const { sound, ctx } = unlocked(makeSettings({ masterVolume: 0.5, sfxVolume: 0.4, musicVolume: 0.2 }));
    sound.startMusic();
    const nodes = internals(sound).musicNodes!;
    const musicBus = internals(sound).musicBus!;
    expect(musicBus.gain.lastExplicit()).toBeCloseTo(0.1, 5);
    expect(reaches(nodes.drumsGain!, musicBus)).toBe(true);
    expect(reaches(nodes.bassGain!, musicBus)).toBe(true);
    expect(reaches(nodes.leadGain!, musicBus)).toBe(true);
    expect(nodes.drumsGain!.connections).not.toContain(ctx.destination);
    expect(nodes.leadGain!.connections).not.toContain(ctx.destination);

    sound.toggleMuted();
    expect(musicBus.gain.lastExplicit()).toBe(0);
    sound.toggleMuted();
    expect(musicBus.gain.lastExplicit()).toBeCloseTo(0.1, 5);
    sound.setSettings(makeSettings({ masterVolume: 0.3, sfxVolume: 0.4, musicVolume: 0.5 }));
    expect(musicBus.gain.lastExplicit()).toBeCloseTo(0.15, 5);
    // Stem gains stay at their mix targets; the music bus owns volume and mute.
    expect(nodes.drumsGain!.gain.lastExplicit()).toBeCloseTo(0.22, 5);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('dispose stops the battle stems immediately and keeps the shared stem cache', () => {
    const { sound, ctx } = unlocked();
    const oscBefore = ctx.oscillators.length;
    const srcBefore = ctx.bufferSources.length;
    sound.startMusic();
    const musicOscs = ctx.oscillators.slice(oscBefore);
    const musicSrcs = ctx.bufferSources.slice(srcBefore);
    const nodes = internals(sound).musicNodes!;
    expect(musicOscs).toHaveLength(8);
    expect(musicSrcs).toHaveLength(3);

    sound.dispose();
    expect(musicOscs.every((o) => o.stopped.length === 1)).toBe(true);
    expect(musicSrcs.every((s) => s.stopped.length === 1)).toBe(true);
    expect(nodes.drumsGain!.disconnected).toBe(true);
    expect(nodes.battleFilter!.disconnected).toBe(true);
    expect(nodes.leadGain!.disconnected).toBe(true);
    expect(internals(sound).musicNodes).toBeNull();
    expect(internals(sound).musicOn).toBe(false);

    // The module-level stem cache survives dispose and a new SoundSystem reuses it.
    const next = unlocked(makeSettings(), ctx.sampleRate);
    const buffersBefore = next.ctx.buffers.length;
    next.sound.startMusic();
    expect(next.ctx.buffers.length).toBe(buffersBefore);
    expect(next.ctx.bufferSources.slice(-3).every((s) => s.loop && s.started.length === 1)).toBe(true);
    expect(ctx.violations()).toEqual([]);
    next.sound.dispose();
  });

  it('does not generate or play music before the context is unlocked', () => {
    const harness = install();
    const sound = new SoundSystem(makeSettings());
    sound.startMusic();
    expect(harness.contexts).toHaveLength(0);
    expect(internals(sound).musicOn).toBe(false);
    expect(internals(sound).musicNodes).toBeNull();
    sound.stopMusic();
    sound.dispose();
  });
});
