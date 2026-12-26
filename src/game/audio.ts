import type { GameSettings, MapTheme, WeaponId } from '../../shared/types';

type Bus = 'sfx' | 'music';

/**
 * Fully procedural WebAudio soundscape. No audio files are loaded.
 * AudioContext creation is delayed until the first user gesture.
 */
export class SoundSystem {
  private ctx: AudioContext | null = null;
  private masterIn: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private settings: GameSettings;
  private muted = false;
  private voices = 0;
  private musicOn = false;
  private musicNodes: { stop: () => void; filter?: BiquadFilterNode; pulseGain?: GainNode } | null = null;
  private urgent = false;
  private engine: { osc1: OscillatorNode; osc2: OscillatorNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private stepFlip = false;

  constructor(settings: GameSettings) {
    this.settings = { ...settings };
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get ready(): boolean {
    return this.ctx !== null;
  }

  /** Must be called from a click/keydown gesture. */
  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 20;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      comp.connect(ctx.destination);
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

      this.applyGains();
      if (ctx.state === 'suspended') void ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGains();
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setSettings(settings: GameSettings): void {
    this.settings = { ...settings };
    this.applyGains();
  }

  private applyGains(): void {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || !this.musicBus) return;
    const t = ctx.currentTime;
    const master = this.muted ? 0 : Math.max(0, Math.min(1, this.settings.masterVolume));
    this.sfxBus.gain.setTargetAtTime(master * Math.max(0, Math.min(1, this.settings.sfxVolume)), t, 0.03);
    this.musicBus.gain.setTargetAtTime(master * Math.max(0, Math.min(1, this.settings.musicVolume)), t, 0.08);
  }

  private bus(name: Bus): GainNode | null {
    return name === 'music' ? this.musicBus : this.sfxBus;
  }

  private canPlay(priority = false): boolean {
    if (!this.ctx || this.muted) return false;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (!priority && this.voices > 34) return false;
    return true;
  }

  private noteEnded(dur: number): void {
    this.voices++;
    window.setTimeout(() => {
      this.voices = Math.max(0, this.voices - 1);
    }, Math.max(30, dur * 1000 + 40));
  }

  // -------------------------------------------------------------------------
  // Low level synth helpers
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
  ): void {
    const ctx = this.ctx;
    const out = this.bus(bus);
    if (!ctx || !out) return;
    const t0 = ctx.currentTime + delay;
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
  ): void {
    const ctx = this.ctx;
    const out = this.bus(bus);
    if (!ctx || !out || !this.noiseBuf) return;
    const t0 = ctx.currentTime + delay;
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

  // -------------------------------------------------------------------------
  // Game sounds
  // -------------------------------------------------------------------------

  shot(weapon: WeaponId, local: boolean, volume = 1): void {
    if (!this.canPlay()) return;
    const v = (local ? 1 : 0.62) * volume;
    switch (weapon) {
      case 'pulse': {
        for (let i = 0; i < 3; i++) {
          const d = i * 0.058;
          this.noise(0.075, 0.34 * v, 'bandpass', 1900 - i * 160, 900, 1.1, d);
          this.tone('triangle', 210 - i * 18, 72, 0.085, 0.2 * v, d);
          this.tone('square', 1350, 640, 0.024, 0.045 * v, d);
        }
        this.tone('sine', 90, 48, 0.14, 0.22 * v);
        break;
      }
      case 'sidearm': {
        this.noise(0.07, 0.36 * v, 'bandpass', 2500, 1100, 1.3);
        this.tone('square', 320, 95, 0.065, 0.16 * v);
        this.tone('sine', 120, 55, 0.12, 0.2 * v);
        break;
      }
      case 'shotgun': {
        this.noise(0.24, 0.6 * v, 'lowpass', 1700, 260, 0.8);
        this.noise(0.06, 0.35 * v, 'highpass', 1600, 900, 0.8);
        this.tone('sine', 120, 36, 0.24, 0.5 * v);
        break;
      }
      case 'sniper': {
        this.noise(0.32, 0.55 * v, 'highpass', 700, 500, 0.7);
        this.noise(0.18, 0.35 * v, 'bandpass', 2800, 600, 0.9);
        this.tone('sawtooth', 560, 62, 0.17, 0.28 * v);
        this.tone('sine', 95, 40, 0.3, 0.4 * v);
        this.noise(0.25, 0.15 * v, 'bandpass', 1200, 400, 0.6, 0.13);
        break;
      }
      case 'rocket': {
        this.noise(0.55, 0.42 * v, 'bandpass', 280, 1400, 0.8);
        this.tone('sawtooth', 74, 240, 0.36, 0.24 * v);
        this.noise(0.35, 0.25 * v, 'lowpass', 500, 130, 0.7, 0.06);
        break;
      }
      case 'voidblade': {
        this.tone('sawtooth', 170, 680, 0.13, 0.13 * v);
        this.tone('sine', 520, 240, 0.16, 0.08 * v);
        this.noise(0.11, 0.18 * v, 'highpass', 2200, 3400, 0.9);
        break;
      }
      case 'turret': {
        this.noise(0.055, 0.3 * v, 'bandpass', 950, 520, 1.2);
        this.tone('square', 150, 70, 0.065, 0.15 * v);
        this.tone('sine', 88, 44, 0.1, 0.18 * v);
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
    if (!this.ctx || this.muted) return;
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

  explosion(volume = 1): void {
    if (!this.canPlay(true)) return;
    const v = Math.max(0.12, Math.min(1, volume));
    this.noise(0.7, 0.72 * v, 'lowpass', 1000, 70, 0.6);
    this.noise(0.14, 0.4 * v, 'bandpass', 2400, 700, 0.7);
    this.tone('sine', 92, 26, 0.6, 0.6 * v);
    this.tone('sawtooth', 140, 42, 0.24, 0.18 * v);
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
    if (!ctx || !out || this.engine) return;
    try {
      const t = ctx.currentTime;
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
    } catch {
      this.engine = null;
    }
  }

  vehicleUpdate(speed: number, boosting: boolean): void {
    const ctx = this.ctx;
    const e = this.engine;
    if (!ctx || !e) return;
    const t = ctx.currentTime;
    const s = Math.max(0, Math.min(26, Math.abs(speed)));
    e.osc1.frequency.setTargetAtTime(52 + s * 3.4 + (boosting ? 18 : 0), t, 0.07);
    e.osc2.frequency.setTargetAtTime(26 + s * 1.7 + (boosting ? 9 : 0), t, 0.07);
    e.filter.frequency.setTargetAtTime(250 + s * 24 + (boosting ? 420 : 0), t, 0.08);
    e.gain.gain.setTargetAtTime(this.muted ? 0.0001 : 0.045 + s * 0.0022 + (boosting ? 0.02 : 0), t, 0.08);
  }

  vehicleStop(): void {
    const ctx = this.ctx;
    const e = this.engine;
    if (!ctx || !e) return;
    this.engine = null;
    try {
      const t = ctx.currentTime;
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
    if (!ctx || !out || this.musicOn) return;
    this.musicOn = true;
    try {
      const t = ctx.currentTime;
      const padGain = ctx.createGain();
      padGain.gain.value = 0.0001;
      padGain.gain.setTargetAtTime(0.055, t, 2.5);
      const filter = ctx.createBiquadFilter();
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
        o.type = spec.type;
        o.frequency.value = spec.f;
        o.detune.value = spec.det;
        const g = ctx.createGain();
        g.gain.value = spec.g;
        o.connect(g);
        g.connect(padGain);
        o.start(t);
        oscs.push(o);
      }
      // Slow filter sweep.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.055;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 130;
      lfo.connect(lfoGain);
      lfoGain.connect(filter.frequency);
      lfo.start(t);
      oscs.push(lfo);

      // Urgent pulse layer (silent until activated).
      const pulse = ctx.createOscillator();
      pulse.type = 'sawtooth';
      pulse.frequency.value = 36.71;
      const pulseFilter = ctx.createBiquadFilter();
      pulseFilter.type = 'lowpass';
      pulseFilter.frequency.value = 180;
      const pulseGain = ctx.createGain();
      pulseGain.gain.value = 0.0001;
      const pulseLfo = ctx.createOscillator();
      pulseLfo.type = 'sine';
      pulseLfo.frequency.value = 3.2;
      const pulseLfoGain = ctx.createGain();
      pulseLfoGain.gain.value = 0.035;
      pulseLfo.connect(pulseLfoGain);
      pulseLfoGain.connect(pulseGain.gain);
      pulse.connect(pulseFilter);
      pulseFilter.connect(pulseGain);
      pulseGain.connect(out);
      pulse.start(t);
      pulseLfo.start(t);
      oscs.push(pulse, pulseLfo);

      this.musicNodes = { filter, pulseGain, stop: () => oscs.forEach((o) => { try { o.stop(); } catch { /* noop */ } }) };
      if (this.urgent) {
        filter.frequency.setTargetAtTime(720, t, 0.4);
        pulseGain.gain.setTargetAtTime(0.055, t, 0.4);
      }
    } catch {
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
    const t = ctx.currentTime;
    if (m.filter) m.filter.frequency.setTargetAtTime(urgent ? 720 : 380, t, 1.2);
    if (m.pulseGain) m.pulseGain.gain.setTargetAtTime(urgent ? 0.055 : 0.0001, t, 1.5);
  }

  stopMusic(): void {
    const ctx = this.ctx;
    const m = this.musicNodes;
    if (!ctx || !m) return;
    this.musicNodes = null;
    this.musicOn = false;
    try {
      m.stop();
    } catch {
      // Ignore.
    }
    try {
      m.filter?.disconnect();
      void ctx;
    } catch {
      // Ignore.
    }
  }

  dispose(): void {
    this.vehicleStop();
    this.stopMusic();
    this.engine = null;
    try {
      this.compressor?.disconnect();
      this.sfxBus?.disconnect();
      this.musicBus?.disconnect();
      this.masterIn?.disconnect();
    } catch {
      // Ignore.
    }
    this.ctx = null;
    this.noiseBuf = null;
  }
}
