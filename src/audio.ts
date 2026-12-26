// Fully procedural Web Audio sound effects and ambience. No audio files.
export class AudioSys {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambientNodes: AudioNode[] = [];
  private ambientStarted = false;
  private volume = 0.8;
  private lastStep = 0;
  private lastGroan = 0;
  private lastHurt = 0;

  /** Must be called from a user gesture (button click). */
  unlock(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      const AC: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      const ctx = new AC();
      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.volume;
      // gentle limiter so stacked gunshots do not clip
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.18;
      this.master.connect(comp);
      comp.connect(ctx.destination);
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.9;
      this.sfxBus.connect(this.master);
      this.ambBus = ctx.createGain();
      this.ambBus.gain.value = 0.85;
      this.ambBus.connect(this.master);
      // 2 s white-noise buffer shared by all noisy sounds
      const len = Math.floor(ctx.sampleRate * 2);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
      return ctx;
    } catch {
      return null;
    }
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  // --------------------------------------------------------------- primitives
  private noise(dur: number, opts: { type?: BiquadFilterType; f0: number; f1?: number; q?: number; gain: number; attack?: number; bus?: GainNode | null; when?: number }): AudioBufferSourceNode | null {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf) return null;
    const t = (opts.when ?? 0) + ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filt = ctx.createBiquadFilter();
    filt.type = opts.type ?? 'lowpass';
    filt.frequency.setValueAtTime(opts.f0, t);
    if (opts.f1 !== undefined) filt.frequency.exponentialRampToValueAtTime(Math.max(20, opts.f1), t + dur);
    filt.Q.value = opts.q ?? 0.8;
    const g = ctx.createGain();
    const atk = opts.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(opts.gain, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(opts.bus ?? this.sfxBus!);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
    return src;
  }

  private tone(freq: number, freqEnd: number, dur: number, type: OscillatorType, gain: number, opts: { attack?: number; filter?: number; filterEnd?: number; delay?: number; vibrato?: number; vibratoRate?: number; bus?: GainNode | null } = {}): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + (opts.delay ?? 0);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(10, freqEnd), t + dur);
    if (opts.vibrato) {
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = opts.vibratoRate ?? 6;
      lg.gain.value = opts.vibrato;
      lfo.connect(lg);
      lg.connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.05);
    }
    const g = ctx.createGain();
    const atk = opts.attack ?? 0.008;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node: AudioNode = osc;
    if (opts.filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(opts.filter, t);
      if (opts.filterEnd !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(30, opts.filterEnd), t + dur);
      f.Q.value = 1.2;
      osc.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(opts.bus ?? this.sfxBus!);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  // --------------------------------------------------------------- weapons
  shoot(): void {
    this.noise(0.16, { type: 'bandpass', f0: 1900, f1: 380, q: 0.7, gain: 0.85 });
    this.noise(0.05, { type: 'highpass', f0: 3200, gain: 0.5 });
    this.tone(190, 46, 0.16, 'triangle', 0.85, { filter: 600 });
    this.tone(92, 34, 0.24, 'sine', 0.6);
    // mechanical click
    this.tone(1400, 900, 0.025, 'square', 0.06, { delay: 0.01 });
  }

  dryFire(): void {
    this.tone(1500, 700, 0.03, 'square', 0.1);
    this.noise(0.03, { type: 'highpass', f0: 2400, gain: 0.12 });
  }

  reloadStart(): void {
    this.tone(520, 300, 0.05, 'square', 0.08);
    this.noise(0.07, { type: 'bandpass', f0: 1500, q: 2.5, gain: 0.18 });
    this.tone(300, 240, 0.06, 'square', 0.07, { delay: 0.55 });
    this.noise(0.08, { type: 'bandpass', f0: 900, q: 2, gain: 0.2, when: 0.55 });
  }

  reloadEnd(): void {
    this.tone(880, 1300, 0.05, 'square', 0.09);
    this.noise(0.06, { type: 'bandpass', f0: 2300, q: 3, gain: 0.25 });
    this.tone(420, 260, 0.05, 'square', 0.1, { delay: 0.07 });
  }

  meleeSwing(): void {
    this.noise(0.24, { type: 'bandpass', f0: 380, f1: 1700, q: 1.2, gain: 0.35, attack: 0.05 });
  }

  meleeHit(): void {
    this.noise(0.14, { type: 'lowpass', f0: 700, f1: 160, gain: 0.5 });
    this.tone(150, 60, 0.12, 'sawtooth', 0.3, { filter: 400 });
  }

  hit(head: boolean): void {
    this.noise(0.08, { type: 'bandpass', f0: head ? 1500 : 800, q: 1.5, gain: 0.3 });
    this.tone(head ? 220 : 130, 70, 0.09, 'triangle', 0.25);
  }

  // --------------------------------------------------------------- zombies
  groan(kind: string, vol: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastGroan < 0.45) return;
    this.lastGroan = now;
    const v = Math.max(0.05, Math.min(1, vol));
    const base = kind === 'brute' ? 52 : kind === 'runner' ? 128 : 82;
    const f = base * (0.82 + Math.random() * 0.4);
    const dur = (kind === 'runner' ? 0.55 : 0.95) + Math.random() * 0.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.2 * v, now + 0.14);
    g.gain.setValueAtTime(0.16 * v, now + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    g.connect(this.sfxBus!);
    for (const [mul, gain] of [
      [1, 0.7],
      [1.51, 0.32],
      [2.02, 0.14],
    ] as [number, number][]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f * mul * 1.15, now);
      osc.frequency.linearRampToValueAtTime(f * mul * 0.88, now + dur * 0.55);
      osc.frequency.linearRampToValueAtTime(f * mul * 0.7, now + dur);
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 4.5 + Math.random() * 3;
      lg.gain.value = f * mul * 0.06;
      lfo.connect(lg);
      lg.connect(osc.frequency);
      lfo.start(now);
      lfo.stop(now + dur + 0.05);
      const og = ctx.createGain();
      og.gain.value = gain;
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(kind === 'brute' ? 420 : 760, now);
      filt.frequency.linearRampToValueAtTime(kind === 'brute' ? 260 : 520, now + dur);
      filt.Q.value = 2.5;
      osc.connect(filt);
      filt.connect(og);
      og.connect(g);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    }
    // breathy noise layer
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf!;
    src.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = kind === 'brute' ? 320 : 560;
    nf.Q.value = 1.2;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(0.09 * v, now + 0.15);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(nf);
    nf.connect(ng);
    ng.connect(g);
    src.start(now, Math.random());
    src.stop(now + dur + 0.05);
  }

  zombieAttack(kind: string, vol: number): void {
    const v = Math.max(0.05, Math.min(1, vol));
    this.noise(0.3, { type: 'bandpass', f0: 900, f1: 350, q: 1.1, gain: 0.32 * v, attack: 0.03 });
    this.tone(kind === 'brute' ? 120 : 180, kind === 'brute' ? 60 : 90, 0.3, 'sawtooth', 0.22 * v, { filter: 700, vibrato: 25, vibratoRate: 22 });
  }

  death(vol: number): void {
    this.tone(210, 48, 0.55, 'sawtooth', 0.24 * vol, { filter: 800, filterEnd: 200, vibrato: 14, vibratoRate: 13 });
    this.noise(0.35, { type: 'lowpass', f0: 900, f1: 200, gain: 0.3 * vol, attack: 0.03 });
  }

  // --------------------------------------------------------------- player
  step(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastStep < 0.16) return;
    this.lastStep = now;
    const f = 420 + Math.random() * 260;
    this.noise(0.1, { type: 'bandpass', f0: f, f1: f * 0.6, q: 1.1, gain: 0.2 + Math.random() * 0.05, attack: 0.012 });
    this.noise(0.035, { type: 'highpass', f0: 2600, gain: 0.05 });
  }

  hurt(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastHurt < 0.12) return;
    this.lastHurt = now;
    this.noise(0.22, { type: 'lowpass', f0: 520, f1: 140, gain: 0.55 });
    this.tone(170, 70, 0.2, 'triangle', 0.45);
    this.tone(240, 110, 0.14, 'sawtooth', 0.12, { filter: 500, delay: 0.03 });
  }

  playerDeath(): void {
    this.tone(300, 36, 1.6, 'sawtooth', 0.4, { filter: 900, filterEnd: 90, vibrato: 10, vibratoRate: 5 });
    this.noise(1.2, { type: 'lowpass', f0: 1200, f1: 90, gain: 0.4, attack: 0.05 });
  }

  pickup(med: boolean): void {
    if (med) {
      this.tone(440, 660, 0.1, 'sine', 0.22);
      this.tone(660, 880, 0.14, 'sine', 0.2, { delay: 0.09 });
    } else {
      this.tone(720, 940, 0.07, 'square', 0.1, { filter: 2000 });
      this.tone(940, 1240, 0.09, 'square', 0.09, { filter: 2200, delay: 0.06 });
    }
    this.noise(0.05, { type: 'highpass', f0: 3000, gain: 0.08 });
  }

  levelUp(): void {
    this.tone(523, 784, 0.12, 'sine', 0.22);
    this.tone(784, 1046, 0.14, 'sine', 0.2, { delay: 0.1 });
    this.tone(1046, 1318, 0.18, 'sine', 0.18, { delay: 0.22 });
    this.noise(0.06, { type: 'highpass', f0: 2500, gain: 0.06 });
  }

  waveHorn(): void {
    this.tone(98, 96, 1.7, 'sawtooth', 0.3, { filter: 520, filterEnd: 900, attack: 0.35, vibrato: 2.5, vibratoRate: 4.5 });
    this.tone(146.8, 144, 1.7, 'sawtooth', 0.2, { filter: 600, filterEnd: 1000, attack: 0.4, vibrato: 3, vibratoRate: 5 });
    this.tone(196, 194, 1.5, 'triangle', 0.14, { filter: 900, attack: 0.45, delay: 0.1 });
  }

  uiClick(): void {
    this.tone(700, 520, 0.05, 'triangle', 0.12);
  }

  // --------------------------------------------------------------- ambience
  startAmbience(): void {
    const ctx = this.ensure();
    if (!ctx || !this.noiseBuf || this.ambientStarted) {
      this.resume();
      return;
    }
    this.ambientStarted = true;
    const now = ctx.currentTime;
    const bus = this.ambBus!;

    // wind: slowly modulated low-passed noise
    for (const [freq, gain, rate, detune] of [
      [320, 0.16, 0.07, 0],
      [620, 0.07, 0.11, 1.7],
      [140, 0.12, 0.05, 3.1],
    ] as [number, number, number, number][]) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = freq;
      f.Q.value = 0.6;
      const g = ctx.createGain();
      g.gain.value = gain;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const lg = ctx.createGain();
      lg.gain.value = gain * 0.7;
      lfo.connect(lg);
      lg.connect(g.gain);
      src.connect(f);
      f.connect(g);
      g.connect(bus);
      src.start(now, detune);
      lfo.start(now);
      this.ambientNodes.push(src, lfo);
    }

    // rain hiss
    {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1500;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 5200;
      const g = ctx.createGain();
      g.gain.value = 0.035;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.13;
      const lg = ctx.createGain();
      lg.gain.value = 0.012;
      lfo.connect(lg);
      lg.connect(g.gain);
      src.connect(hp);
      hp.connect(lp);
      lp.connect(g);
      g.connect(bus);
      src.start(now, 0.7);
      lfo.start(now);
      this.ambientNodes.push(src, lfo);
    }

    // low drone
    for (const [f, gv] of [
      [43.65, 0.05],
      [65.4, 0.032],
      [87.3, 0.018],
    ] as [number, number][]) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = gv;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.06 + Math.random() * 0.05;
      const lg = ctx.createGain();
      lg.gain.value = gv * 0.5;
      lfo.connect(lg);
      lg.connect(g.gain);
      osc.connect(g);
      g.connect(bus);
      osc.start(now);
      lfo.start(now);
      this.ambientNodes.push(osc, lfo);
    }
  }
}
