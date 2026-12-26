// Sound-system regression guard: the open-air reverb impulse must stay finite,
// autoplay unlock must resume from real gestures, and no NaN may reach AudioParams.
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
  readonly sampleRate = 48000;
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
  createOscillator(): FakeOscillator { const osc = this.register(new FakeOscillator(this)); this.oscillators.push(osc); return osc; }
  createBufferSource(): FakeBufferSource { const src = this.register(new FakeBufferSource(this)); this.bufferSources.push(src); return src; }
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
    setTimeout: (fn: () => void, ms: number) => number;
    listeners: Map<string, Set<Listener>>;
    dispatch: (type: string) => void;
    listenerCount: () => number;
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

function install(): Harness {
  const contexts: FakeContext[] = [];
  const listeners = new Map<string, Set<Listener>>();
  const docListeners = new Map<string, Set<Listener>>();
  class TestAudioContext extends FakeContext {
    constructor() {
      super();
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
    setTimeout: (fn, ms) => Number(globalThis.setTimeout(fn, ms)),
    listeners,
    dispatch: (type) => {
      win.__inGesture = true;
      try {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, isTrusted: true, preventDefault: () => {} });
      } finally {
        win.__inGesture = false;
      }
    },
    listenerCount: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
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

function internals(sound: SoundSystem): {
  ctx: FakeContext | null;
  sfxBus: FakeGain | null;
  musicBus: FakeGain | null;
  masterIn: FakeGain | null;
  wetOpenGain: FakeGain | null;
  wetCorridorGain: FakeGain | null;
  engine: unknown;
  musicNodes: unknown;
  musicOn: boolean;
} {
  return sound as unknown as ReturnType<typeof internals>;
}

function scanFinitePeak(buf: FakeBuffer): { nonFinite: number; peak: number; nonzero: number } {
  let nonFinite = 0;
  let peak = 0;
  let nonzero = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      if (!Number.isFinite(v)) nonFinite++;
      else {
        const a = Math.abs(v);
        if (a > peak) peak = a;
        if (a > 1e-7) nonzero++;
      }
    }
  }
  return { nonFinite, peak, nonzero };
}

/** Create a SoundSystem whose context is unlocked by a real (trusted) gesture. */
function unlocked(settings: GameSettings = makeSettings()): { harness: Harness; sound: SoundSystem; ctx: FakeContext } {
  const harness = install();
  const sound = new SoundSystem(settings);
  harness.win.dispatch('click');
  const ctx = harness.contexts[harness.contexts.length - 1];
  if (!ctx) throw new Error('gesture did not create an AudioContext');
  return { harness, sound, ctx };
}

describe('SoundSystem impulse + NaN safety', () => {
  beforeEach(() => {
    uninstall();
  });
  afterEach(() => {
    uninstall();
  });

  it('builds finite, non-empty, normalized reverb impulse buffers (no NaN poisoning)', () => {
    const { sound, ctx } = unlocked();
    // Buffers: [0] white noise, [1] open-air impulse, [2] corridor impulse.
    expect(ctx.buffers.length).toBeGreaterThanOrEqual(3);
    const noise = ctx.buffers[0];
    const open = ctx.buffers[1];
    const corridor = ctx.buffers[2];
    expect(noise.numberOfChannels).toBe(1);
    expect(open.numberOfChannels).toBe(2);
    expect(corridor.numberOfChannels).toBe(2);
    expect(open.length).toBe(Math.floor(ctx.sampleRate * 1.1));
    expect(corridor.length).toBe(Math.floor(ctx.sampleRate * 2.4));

    const openScan = scanFinitePeak(open);
    const corrScan = scanFinitePeak(corridor);
    // Regression: the old unstable echo coefficient overflowed, was normalized by
    // zero, and left 20k+ NaNs in the open-air impulse (peak 0 -> convolver silence).
    expect(openScan.nonFinite).toBe(0);
    expect(corrScan.nonFinite).toBe(0);
    expect(openScan.peak).toBeGreaterThan(0.05);
    expect(openScan.peak).toBeLessThanOrEqual(1.01);
    expect(corrScan.peak).toBeGreaterThan(0.05);
    expect(corrScan.peak).toBeLessThanOrEqual(1.01);
    expect(openScan.nonzero).toBeGreaterThan(open.length); // both channels have real tail content
    expect(corrScan.nonzero).toBeGreaterThan(corridor.length);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('writes only finite values into AudioParams for every major sound and loop', () => {
    const { harness, sound, ctx } = unlocked(makeSettings({ masterVolume: 0.5, sfxVolume: 0.4, musicVolume: 0.2 }));
    expect(internals(sound).sfxBus?.gain.lastExplicit()).toBeCloseTo(0.2, 5);
    expect(internals(sound).musicBus?.gain.lastExplicit()).toBeCloseTo(0.1, 5);

    sound.startMusic();
    sound.countdownBeep(false);
    sound.countdownBeep(true);
    sound.spawn();
    sound.footstep('canyon');
    sound.footstep('citadel');
    sound.footstep('frost');
    sound.shot('pulse', true, 1);
    sound.shot('sniper', true, 1);
    sound.hitmarker('hit');
    sound.hitmarker('shield');
    sound.hitmarker('head');
    sound.hitmarker('kill');
    sound.hurt();
    sound.shieldBreak();
    sound.jump();
    sound.land();
    sound.pickup();
    sound.swap();
    sound.reload(1.5);
    sound.empty();
    sound.explosion(1);
    sound.melee(true, true);
    sound.announceTone('good');
    sound.bubbleDeploy();
    sound.flag('captured');
    sound.vehicleStart();
    sound.vehicleUpdate(12, true);
    sound.vehicleStop();
    sound.startMusic();
    sound.stopMusic();
    sound.setAcousticWorld([{ id: 'w', pos: [5, 2, 0], size: [2, 4, 12], style: 'wall' }], 44);
    sound.setListener(0, 1.6, 0, 0);
    sound.updateAcoustics(0.016, 1000);
    sound.shotAt('pulse', false, [4, 1.6, 0], 1000);
    sound.explosionAt(3, 1, 2, 1000);
    sound.bulletWhiz([8, 1.6, 0], [-1, 0, 0], 'pulse', false, 1000);

    expect(ctx.oscillators.length).toBeGreaterThan(20);
    expect(ctx.bufferSources.length).toBeGreaterThan(5);
    expect(ctx.oscillators.every((o) => o.started.length === 1 && Number.isFinite(o.started[0]))).toBe(true);
    expect(ctx.bufferSources.every((s) => s.started.length === 1 && Number.isFinite(s.started[0].when))).toBe(true);
    expect(ctx.violations()).toEqual([]);
    // Every node ultimately terminates at ctx.destination through the master chain.
    const masterInputs = ctx.nodes.filter((n) => n.connections.includes(ctx.destination)).length;
    expect(masterInputs).toBe(1);
    harness.win.dispatch('keydown');
    sound.dispose();
  });

  it('sanitizes missing or non-finite volume settings instead of writing NaN', () => {
    const { sound, ctx } = unlocked(makeSettings({
      masterVolume: Number.NaN,
      sfxVolume: undefined,
      musicVolume: Number.POSITIVE_INFINITY,
    }));
    expect(ctx.violations()).toEqual([]);
    expect(internals(sound).sfxBus?.gain.lastExplicit()).toBeCloseTo(DEFAULT_SETTINGS.masterVolume * DEFAULT_SETTINGS.sfxVolume, 5);
    expect(internals(sound).musicBus?.gain.lastExplicit()).toBeCloseTo(DEFAULT_SETTINGS.masterVolume * DEFAULT_SETTINGS.musicVolume, 5);
    sound.setSettings(makeSettings({ masterVolume: 0.3, sfxVolume: 0.5, musicVolume: 0.25 }));
    expect(internals(sound).sfxBus?.gain.lastExplicit()).toBeCloseTo(0.15, 5);
    expect(internals(sound).musicBus?.gain.lastExplicit()).toBeCloseTo(0.075, 5);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });

  it('mute silences the buses and stops new voices without throwing', () => {
    const { sound, ctx } = unlocked();
    expect(sound.toggleMuted()).toBe(true);
    expect(internals(sound).sfxBus?.gain.lastExplicit()).toBe(0);
    expect(internals(sound).musicBus?.gain.lastExplicit()).toBe(0);
    const oscBefore = ctx.oscillators.length;
    const noiseBefore = ctx.bufferSources.length;
    sound.shot('pulse', true, 1);
    sound.hitmarker('kill');
    sound.pickup();
    expect(ctx.oscillators.length).toBe(oscBefore);
    expect(ctx.bufferSources.length).toBe(noiseBefore);
    expect(sound.toggleMuted()).toBe(false);
    expect(internals(sound).sfxBus?.gain.lastExplicit()).toBeCloseTo(0.64, 5);
    sound.hitmarker('hit');
    expect(ctx.oscillators.length).toBeGreaterThan(oscBefore);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });
});

describe('SoundSystem autoplay unlock', () => {
  afterEach(() => {
    uninstall();
  });

  it('resumes a context that was created outside a user gesture on the next real gesture', async () => {
    const harness = install();
    const sound = new SoundSystem(makeSettings());
    // Simulate an asynchronous engine path (fallback activation): no gesture here.
    sound.ensure();
    expect(harness.contexts).toHaveLength(1);
    const ctx = harness.contexts[0];
    expect(ctx.state).toBe('suspended');
    expect(sound.ready).toBe(true);
    const before = ctx.resumeCalls.length;
    expect(before).toBeGreaterThan(0);
    expect(ctx.resumeCalls.every((inGesture) => inGesture === false)).toBe(true);

    // A real keydown unlocks it.
    harness.win.dispatch('keydown');
    expect(ctx.state).toBe('running');
    expect(ctx.resumeCalls.some((inGesture) => inGesture === true)).toBe(true);
    sound.dispose();
  });

  it('resumes an interrupted context (Safari/iOS) on the next real gesture', () => {
    const { harness, sound, ctx } = unlocked();
    ctx.state = 'interrupted';
    const before = ctx.resumeCalls.length;
    harness.win.dispatch('keydown');
    expect(ctx.state).toBe('running');
    expect(ctx.resumeCalls.length).toBeGreaterThan(before);
    sound.dispose();
  });

  it('does not recreate a context after dispose', () => {
    const { harness, sound } = unlocked();
    sound.dispose();
    sound.ensure();
    expect(harness.contexts).toHaveLength(1);
    expect(internals(sound).ctx).toBeNull();
    expect(harness.win.listenerCount()).toBe(0);
  });

  it('recovers after the context is suspended (tab switch / audio device change) on pointerdown or click', async () => {
    const { harness, sound, ctx } = unlocked();
    expect(ctx.state).toBe('running');
    await ctx.suspend();
    expect(ctx.state).toBe('suspended');
    harness.win.dispatch('pointerdown');
    expect(ctx.state).toBe('running');
    await ctx.suspend();
    harness.win.dispatch('click');
    expect(ctx.state).toBe('running');
    await ctx.suspend();
    harness.win.dispatch('touchstart');
    expect(ctx.state).toBe('running');
    // Visibility changes attempt a resume without throwing even if the browser rejects it.
    await ctx.suspend();
    const calls = ctx.resumeCalls.length;
    harness.doc.dispatchVisibility('hidden');
    expect(ctx.resumeCalls.length).toBe(calls);
    harness.doc.dispatchVisibility('visible');
    expect(ctx.resumeCalls.length).toBeGreaterThan(calls);
    expect(() => sound.resume()).not.toThrow();
    sound.dispose();
  });

  it('ensure is idempotent and retries cleanly after a failed construction', () => {
    const harness = install();
    const goodCtor = harness.win.AudioContext;
    let fail = true;
    harness.win.AudioContext = class FailingContext {
      constructor() {
        if (fail) throw new Error('audio device unavailable');
      }
    } as unknown as new () => FakeContext;
    const sound = new SoundSystem(makeSettings());
    expect(() => sound.ensure()).not.toThrow();
    expect(harness.contexts.length).toBe(0);
    expect(sound.ready).toBe(false);

    fail = false;
    harness.win.AudioContext = goodCtor;
    harness.win.dispatch('keydown');
    expect(harness.contexts.length).toBe(1);
    expect(sound.ready).toBe(true);
    expect(harness.contexts[0].state).toBe('running');
    const firstCtx = harness.contexts[0];
    const firstResumes = firstCtx.resumeCalls.length;
    sound.ensure();
    sound.ensure();
    expect(harness.contexts.length).toBe(1);
    expect(internals(sound).ctx).toBe(firstCtx);
    // Already running: repeated ensure calls do not spam resume().
    expect(firstCtx.resumeCalls.length).toBe(firstResumes);
    sound.dispose();
  });

  it('attaches gesture listeners for pointer, mouse, click, key and touch events and removes them on dispose', () => {
    const { harness, sound, ctx } = unlocked();
    for (const type of ['pointerdown', 'mousedown', 'click', 'keydown', 'touchstart']) {
      expect(harness.win.listeners.get(type)?.size ?? 0).toBeGreaterThanOrEqual(1);
    }
    expect(harness.win.listenerCount()).toBeGreaterThanOrEqual(5);
    sound.dispose();
    expect(ctx.state).toBe('closed');
    expect(ctx.closeCalls).toBe(1);
    expect(harness.win.listenerCount()).toBe(0);
    expect(() => harness.win.dispatch('keydown')).not.toThrow();
    expect(harness.contexts.length).toBe(1);
  });

  it('start/stop loops keep their state consistent (music + vehicle engine)', () => {
    const { sound, ctx } = unlocked();
    const before = ctx.oscillators.length;
    sound.startMusic();
    const musicOsc = ctx.oscillators.length - before;
    expect(musicOsc).toBe(8);
    expect(internals(sound).musicOn).toBe(true);
    sound.startMusic();
    expect(ctx.oscillators.length - before).toBe(8);
    sound.stopMusic();
    expect(internals(sound).musicOn).toBe(false);
    expect(ctx.oscillators.slice(before).every((o) => o.stopped.length === 1)).toBe(true);

    const vBefore = ctx.oscillators.length;
    sound.vehicleStart();
    sound.vehicleUpdate(15, true);
    expect(ctx.oscillators.length - vBefore).toBe(2);
    expect(internals(sound).engine).not.toBeNull();
    sound.vehicleStop();
    expect(internals(sound).engine).toBeNull();
    expect(ctx.oscillators.slice(vBefore).every((o) => o.stopped.length === 1)).toBe(true);
    expect(ctx.violations()).toEqual([]);
    sound.dispose();
  });
});
