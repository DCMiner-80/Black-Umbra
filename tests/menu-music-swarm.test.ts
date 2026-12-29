// Main-menu music: a long procedural score with evolving sections.
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MENU_MUSIC_BARS,
  MENU_MUSIC_BARS_PER_SECTION,
  MENU_MUSIC_BPM,
  MENU_MUSIC_CYCLE_SECONDS,
  MENU_MUSIC_PROGRESSION,
  MENU_MUSIC_SECTION_COUNT,
  MENU_MUSIC_SECTIONS,
  MenuMusic,
  menuMusicChordAt,
  menuMusicPlanAt,
  menuMusicSectionAt,
} from '../src/app/menuMusic';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('menu music arrangement', () => {
  it('runs a long 32-bar form instead of repeating one short loop', () => {
    expect(MENU_MUSIC_BPM).toBe(92);
    expect(MENU_MUSIC_BARS).toBe(32);
    expect(MENU_MUSIC_SECTION_COUNT).toBe(8);
    expect(MENU_MUSIC_SECTIONS).toHaveLength(8);
    expect(MENU_MUSIC_BARS % MENU_MUSIC_BARS_PER_SECTION).toBe(0);
    expect(MENU_MUSIC_CYCLE_SECONDS).toBeGreaterThan(80);
    expect(MENU_MUSIC_CYCLE_SECONDS).toBeLessThan(90);
    // Every bar maps to a section in order, and each section has its own label and id.
    expect(new Set(MENU_MUSIC_SECTIONS.map((section) => section.label)).size).toBe(8);
    expect(new Set(MENU_MUSIC_SECTIONS.map((section) => section.id)).size).toBe(8);
    for (let bar = 0; bar < MENU_MUSIC_BARS; bar++) {
      expect(menuMusicSectionAt(bar)).toBe(Math.floor(bar / MENU_MUSIC_BARS_PER_SECTION));
      expect(menuMusicPlanAt(bar).index).toBe(menuMusicSectionAt(bar));
      expect(MENU_MUSIC_SECTIONS[menuMusicSectionAt(bar)].startBar).toBe(menuMusicSectionAt(bar) * MENU_MUSIC_BARS_PER_SECTION);
    }
    // The form repeats only after all 32 bars.
    expect(menuMusicSectionAt(32)).toBe(0);
    expect(menuMusicSectionAt(31)).toBe(7);
  });

  it('adds and removes layers across the sections so the music evolves', () => {
    const byId = Object.fromEntries(MENU_MUSIC_SECTIONS.map((section) => [section.id, section]));
    // The opening is sparse: pad, sub pulse and bells only.
    expect(byId.approach.drums).toBe(0);
    expect(byId.approach.bass).toBe(0);
    expect(byId.approach.lead).toBe(0);
    expect(byId.approach.arp).toBeGreaterThan(0);
    // The signal adds bass and light drums, still without the lead theme.
    expect(byId.signal.bass).toBeGreaterThan(0);
    expect(byId.signal.drums).toBeGreaterThan(0);
    expect(byId.signal.lead).toBe(0);
    // Deployment adds the full groove before the theme enters.
    expect(byId.deployment.lead).toBe(0);
    expect(byId.deployment.drums).toBeGreaterThan(byId.signal.drums);
    // Main theme, pressure and full charge have lead, bass, arps and drums.
    for (const id of ['main-theme', 'pressure', 'full-charge'] as const) {
      expect(byId[id].lead).toBeGreaterThan(0.5);
      expect(byId[id].bass).toBeGreaterThan(0.5);
      expect(byId[id].arp).toBeGreaterThan(0.3);
      expect(byId[id].drums).toBeGreaterThan(0.5);
    }
    // The break drops bass and most drums, then the rebuild adds them back.
    expect(byId.break.bass).toBe(0);
    expect(byId.break.drums).toBeLessThan(0.4);
    expect(byId.break.lead).toBeLessThan(byId['full-charge'].lead);
    expect(byId.rebuild.bass).toBeGreaterThan(0.5);
    expect(byId.rebuild.drums).toBeGreaterThan(byId.break.drums);
    // Full charge is the loudest arrangement, and pad brightness grows across the form.
    expect(byId['full-charge'].drums).toBe(1);
    expect(byId['full-charge'].padCutoffHz).toBeGreaterThan(byId.approach.padCutoffHz);
    // Each section changes at least one layer level from the previous one.
    const levels = ['pad', 'sub', 'bass', 'arp', 'lead', 'drums'] as const;
    for (let i = 1; i < MENU_MUSIC_SECTIONS.length; i++) {
      const previous = MENU_MUSIC_SECTIONS[i - 1];
      const current = MENU_MUSIC_SECTIONS[i];
      expect(levels.some((key) => current[key] !== previous[key])).toBe(true);
    }
  });

  it('walks an 8-chord D minor progression twice per form with valid chords', () => {
    expect(MENU_MUSIC_PROGRESSION).toHaveLength(16);
    const chords = new Set(MENU_MUSIC_PROGRESSION);
    expect([...chords]).toEqual(expect.arrayContaining(['Dm', 'Bb', 'F', 'C', 'Gm', 'Asus', 'A']));
    for (let bar = 0; bar < MENU_MUSIC_BARS; bar++) {
      const chord = menuMusicChordAt(bar);
      expect(chord.tonesHz).toHaveLength(5);
      for (let i = 1; i < chord.tonesHz.length; i++) {
        expect(chord.tonesHz[i]).toBeGreaterThan(chord.tonesHz[i - 1]);
      }
      expect(chord.bassHz).toBeGreaterThan(30);
      expect(chord.subHz).toBeGreaterThan(30);
      expect(chord.name).toBe(MENU_MUSIC_PROGRESSION[bar % 16]);
    }
    // Wrapped and negative bar numbers stay in range.
    expect(menuMusicChordAt(32).name).toBe(menuMusicChordAt(0).name);
    expect(menuMusicChordAt(-1).name).toBe('A');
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
  start(time: number) {
    this.startedAt = time;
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
  constructor(public numberOfChannels: number, public length: number, public sampleRate: number) {
    this.data = new Float32Array(length);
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

describe('menu music player', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resumes audio in play, schedules notes, pauses for the trailer and stops cleanly', async () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    const music = new MenuMusic({ volume: 0.36, createAudioContext: () => ctx as unknown as AudioContext });
    const started = await music.play();
    expect(started).toBe(true);
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('running');
    expect(music.isPlaying).toBe(true);
    // The opening bar schedules pad, sub pulse and bells.
    expect(ctx.gains.length).toBeGreaterThan(5);
    const master = ctx.gains[0];
    expect(master.gain.calls).toContain('target');
    expect(master.gain.value).toBeCloseTo(0.36, 3);
    ctx.currentTime = 1.4;
    vi.advanceTimersByTime(500);
    expect(ctx.oscillators.length).toBeGreaterThan(8);
    expect(ctx.oscillators.every((osc) => osc.startedAt !== null)).toBe(true);
    expect(ctx.bufferSources.length).toBe(0);
    // Volume changes ramp the master gain.
    music.setVolume(0.2);
    expect(master.gain.value).toBeCloseTo(0.2, 3);
    // Trailer open: music goes silent and stops scheduling new notes.
    music.setSuppressed(true);
    expect(music.isPlaying).toBe(false);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    const pausedCount = ctx.oscillators.length;
    ctx.currentTime = 4;
    vi.advanceTimersByTime(500);
    expect(ctx.oscillators.length).toBe(pausedCount);
    // Trailer close: music resumes.
    music.setSuppressed(false);
    expect(music.isPlaying).toBe(true);
    vi.advanceTimersByTime(100);
    expect(ctx.oscillators.length).toBeGreaterThan(pausedCount);
    // Stop fades out, stops all scheduled voices and keeps the context for the next play.
    const stopAt = ctx.currentTime;
    music.stop();
    expect(music.isPlaying).toBe(false);
    expect(master.gain.value).toBeCloseTo(0.0001, 4);
    for (const source of [...ctx.oscillators, ...ctx.bufferSources]) {
      expect(source.stoppedAt).not.toBeNull();
      expect(source.stoppedAt as number).toBeLessThanOrEqual(stopAt + 0.09);
    }
    const stoppedCount = ctx.oscillators.length;
    ctx.currentTime = 6;
    vi.advanceTimersByTime(500);
    expect(ctx.oscillators.length).toBe(stoppedCount);
    music.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
    music.dispose();
    expect(ctx.close).toHaveBeenCalledTimes(1);
  });

  it('schedules every section across the full form and loops without stopping', async () => {
    vi.useFakeTimers();
    const ctx = new FakeAudioContext();
    const music = new MenuMusic({ volume: 0.36, createAudioContext: () => ctx as unknown as AudioContext });
    await music.play();
    // The opening approach has no drums.
    expect(ctx.bufferSources.length).toBe(0);
    // Step through the whole cycle plus a few bars, keeping the fake clock in sync.
    const seconds = MENU_MUSIC_CYCLE_SECONDS + 3;
    for (let elapsed = 0; elapsed < seconds; elapsed += 0.5) {
      ctx.currentTime += 0.5;
      vi.advanceTimersByTime(500);
    }
    // Drums, noise hits and the lead layers arrive in later sections and repeat after the wrap.
    expect(ctx.bufferSources.length).toBeGreaterThan(100);
    expect(ctx.bufferSources.every((source) => source.startedAt !== null && source.stoppedAt !== null)).toBe(true);
    expect(ctx.oscillators.length).toBeGreaterThan(400);
    expect(music.isPlaying).toBe(true);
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
    const music = new MenuMusic({ createAudioContext: () => ctx as unknown as AudioContext });
    const pending = music.play();
    music.stop();
    release();
    await expect(pending).resolves.toBe(false);
    expect(music.isPlaying).toBe(false);
    expect(ctx.oscillators.length).toBe(0);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.0001, 4);
    music.dispose();
  });

  it('returns false when the browser has no usable audio context', async () => {
    const broken = new MenuMusic({
      createAudioContext: () => {
        throw new Error('no web audio');
      },
    });
    await expect(broken.play()).resolves.toBe(false);
    expect(broken.isPlaying).toBe(false);
    broken.dispose();
  });
});

describe('main menu music wiring', () => {
  const mainMenu = read('src/app/MainMenu.tsx');
  const app = read('src/App.tsx');
  const css = read('src/styles/app.css');

  it('connects the score to the menu and keeps the background video muted', () => {
    expect(mainMenu).toContain("import { MenuMusic } from './menuMusic';");
    expect(mainMenu).toContain('new MenuMusic()');
    expect(mainMenu).toContain('music.play()');
    expect(mainMenu).toContain('musicRef.current?.stop()');
    expect(mainMenu).toContain('musicAttemptRef');
    expect(mainMenu).toContain('musicRef.current?.setSuppressed(trailerCinema)');
    expect(mainMenu).toContain('data-menu-music={musicOn ? (trailerCinema ? \'paused\' : \'on\') : \'off\'}');
    expect(mainMenu).toContain('className={`menu-music-toggle${musicOn && !trailerCinema ? \' is-on\' : \'\'}`}');
    expect(mainMenu).toContain('TAP FOR SOUND');
    expect(mainMenu).toContain('MENU MUSIC OFF');
    expect(mainMenu).toContain('MENU MUSIC ON');
    const videoStart = mainMenu.indexOf('<video');
    const video = mainMenu.slice(videoStart, mainMenu.indexOf('/>', videoStart));
    expect(video).toContain('src="/video/menu-loop.mp4"');
    expect(video).toContain('autoPlay');
    expect(video).toContain('muted');
    expect(video).toContain('loop');
    expect(video).toContain('playsInline');
    expect(video).not.toContain('muted={');
  });

  it('uses Master Volume x Music Volume and pauses for the trailer modal', () => {
    expect(mainMenu).toContain('musicVolume = DEFAULT_SETTINGS.musicVolume');
    expect(mainMenu).toContain('masterVolume = DEFAULT_SETTINGS.masterVolume');
    expect(mainMenu).toContain('const effectiveMusicVolume = musicVolume * masterVolume;');
    expect(app).toContain('musicVolume={settings.musicVolume}');
    expect(app).toContain('masterVolume={settings.masterVolume}');
    expect(mainMenu).toContain('onTrailerOpenChange={setTrailerCinema}');
    expect(css).toMatch(/\.menu-music-hint \{[^}]*position: fixed;[^}]*pointer-events: none;/s);
    expect(css).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.menu-music-hint \{/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.menu-music-hint \{ animation: none; \}/);
  });
});
