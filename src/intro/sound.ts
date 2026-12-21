/*
 * The journey's sound, synthesized in the browser (no recordings): the
 * rhythm of the rails and the carriage's low rumble, a slow warm pad with a
 * few bell notes over it, the khazri wind, a shimmering chime when the window
 * turns to light and a rush of air as we pass through it. The pieces are
 * rendered ahead into buffers in an offline audio context (off the main
 * thread), then played as loops and one-shots scheduled ahead, so they keep
 * going while the city is being built.
 */

import { JOINT_SECONDS } from './overlay';

const KEY = 'baku-music'; // the city's sound switch (FestiveMusic) is remembered under the same key
const RATE = 22050;
const VOLUME = 0.8;

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

function noiseBuffer(ctx: BaseAudioContext, seconds: number, seed = 1): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  const d = b.getChannelData(0);
  let s = seed;
  for (let i = 0; i < d.length; i++) {
    s = (s * 16807) % 2147483647;
    d[i] = (s / 2147483647) * 2 - 1;
  }
  return b;
}

/** A short room reverb's impulse: decaying noise, a little darker as it fades. */
function reverbImpulse(ctx: BaseAudioContext, seconds: number, decay: number): AudioBuffer {
  const n = Math.floor(seconds * ctx.sampleRate);
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let s = 7 + c * 101;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      s = (s * 16807) % 2147483647;
      const t = i / ctx.sampleRate;
      const white = (s / 2147483647) * 2 - 1;
      const k = Math.min(0.9, 0.25 + t * 0.4);
      lp = lp * k + white * (1 - k);
      d[i] = lp * Math.exp(-t / decay) * 1.6;
    }
  }
  return b;
}

/** Cuts a rendered buffer to `seconds` and folds the tail past it back over the start, so it loops seamlessly. */
function trim(b: AudioBuffer, seconds: number): AudioBuffer {
  const n = Math.floor(seconds * b.sampleRate);
  const out = new AudioBuffer({ length: n, numberOfChannels: b.numberOfChannels, sampleRate: b.sampleRate });
  for (let c = 0; c < b.numberOfChannels; c++) {
    const src = b.getChannelData(c);
    const dst = out.getChannelData(c);
    dst.set(src.subarray(0, n));
    for (let i = n; i < src.length && i - n < dst.length; i++) dst[i - n] += src[i];
  }
  return out;
}

/** The rails: two bogies over each joint ("ta-dum ... ta-dum"), muffled through the floor, over a low rumble. */
async function renderRails(): Promise<AudioBuffer> {
  const seconds = JOINT_SECONDS * 2;
  const ctx = new OfflineAudioContext(1, Math.floor((seconds + 0.6) * RATE), RATE);
  const out = ctx.createGain();
  out.gain.value = 0.9;
  out.connect(ctx.destination);
  // The rumble: noise through a low band. Periodic over the loop, so it joins up.
  const noise = ctx.createBufferSource();
  const nb = noiseBuffer(ctx, seconds, 3);
  noise.buffer = nb;
  noise.loop = true;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = 150;
  low.Q.value = 0.7;
  const rumble = ctx.createGain();
  rumble.gain.value = 0.6;
  noise.connect(low).connect(rumble).connect(out);
  noise.start(0);
  // The clacks: a thump and a little metallic tick per wheel, wheels in pairs.
  const click = (t: number, vel: number) => {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, 0.12, Math.floor(t * 1000) + 11);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 850;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel * 0.4, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    src.connect(bp).connect(g).connect(out);
    src.start(t);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(92, t);
    thump.frequency.exponentialRampToValueAtTime(46, t + 0.12);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0, t);
    tg.gain.linearRampToValueAtTime(vel * 0.9, t + 0.004);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    thump.connect(tg).connect(out);
    thump.start(t);
    thump.stop(t + 0.2);
  };
  for (const j of [0, JOINT_SECONDS]) {
    click(j + 0.0, 0.8);
    click(j + 0.13, 0.62);
    click(j + 0.42, 0.72);
    click(j + 0.55, 0.58);
  }
  return trim(await ctx.startRendering(), seconds);
}

/**
 * The music: a slow progression in D minor on a warm pad (detuned triangles, low-passed), a low drone,
 * and a few soft bell notes, in a small room. Four chords of 8 s; loops.
 */
async function renderMusic(): Promise<AudioBuffer> {
  const bar = 8;
  const chords = [
    [50, 57, 62, 65, 69], // Dm(9)
    [46, 53, 58, 62, 69], // Bbmaj7
    [43, 50, 55, 58, 65], // Gm7
    [45, 52, 57, 61, 64], // A
  ];
  const seconds = bar * chords.length;
  const ctx = new OfflineAudioContext(2, Math.floor((seconds + 4) * RATE), RATE);
  const dry = ctx.createGain();
  dry.gain.value = 0.55;
  const verb = ctx.createConvolver();
  verb.buffer = reverbImpulse(ctx, 3.2, 1.1);
  const wet = ctx.createGain();
  wet.gain.value = 0.5;
  dry.connect(ctx.destination);
  dry.connect(verb).connect(wet).connect(ctx.destination);
  const pad = (notes: number[], t: number, dur: number) => {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(500, t);
    f.frequency.linearRampToValueAtTime(900, t + dur * 0.5);
    f.frequency.linearRampToValueAtTime(600, t + dur);
    f.Q.value = 0.3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.06, t + 2.2);
    g.gain.setValueAtTime(0.06, t + dur - 1.2);
    g.gain.linearRampToValueAtTime(0, t + dur + 1.6);
    f.connect(g).connect(dry);
    notes.forEach((m, i) => {
      for (const cents of [-6, 5]) {
        const o = ctx.createOscillator();
        o.type = 'triangle';
        o.frequency.value = hz(m);
        o.detune.value = cents;
        const p = ctx.createStereoPanner();
        p.pan.value = (i / (notes.length - 1) - 0.5) * 0.7 * (cents < 0 ? -1 : 1);
        o.connect(p).connect(f);
        o.start(t);
        o.stop(t + dur + 1.8);
      }
    });
  };
  const bell = (m: number, t: number, vel: number) => {
    const f = hz(m);
    const car = ctx.createOscillator();
    car.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f * 3;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(f * 0.9, t);
    depth.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.25);
    mod.connect(depth).connect(car.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vel, t + 0.006);
    g.gain.setTargetAtTime(0, t + 0.006, 0.9);
    const p = ctx.createStereoPanner();
    p.pan.value = ((m % 7) / 7 - 0.5) * 0.6;
    car.connect(g).connect(p).connect(dry);
    car.start(t);
    mod.start(t);
    car.stop(t + 5);
    mod.stop(t + 5);
  };
  chords.forEach((c, i) => {
    const t = i * bar;
    pad(c, t, bar);
    // The drone: the chord's root an octave down, very soft.
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = hz(c[0] - 12);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 2);
    g.gain.setValueAtTime(0.07, t + bar - 1);
    g.gain.linearRampToValueAtTime(0, t + bar + 1.5);
    o.connect(g).connect(dry);
    o.start(t);
    o.stop(t + bar + 1.6);
  });
  // A few bell notes: a falling, longing phrase over each chord.
  const phrase: [number, number, number][] = [
    [0.8, 74, 0.05], [2.4, 72, 0.04], [3.6, 69, 0.045], [6.0, 65, 0.035],
    [8.6, 74, 0.045], [10.0, 77, 0.04], [11.6, 74, 0.04], [13.8, 70, 0.035],
    [16.8, 70, 0.04], [18.2, 69, 0.04], [19.4, 67, 0.04], [21.8, 62, 0.035],
    [24.6, 64, 0.04], [26.0, 69, 0.045], [27.4, 73, 0.04], [29.6, 69, 0.035],
  ];
  for (const [t, m, v] of phrase) bell(m, t, v);
  return trim(await ctx.startRendering(), seconds);
}

/** The khazri: noise through a slowly sweeping band, gusting. 8 s loop. */
async function renderWind(): Promise<AudioBuffer> {
  const seconds = 8;
  const ctx = new OfflineAudioContext(2, Math.floor((seconds + 1) * RATE), RATE);
  for (let c = 0; c < 2; c++) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(ctx, seconds + 1, 17 + c * 5);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    const p = ctx.createStereoPanner();
    p.pan.value = c ? 0.5 : -0.5;
    // Gusts periodic over the loop (whole cycles in 8 s), so the loop joins up.
    for (let t = 0; t <= seconds + 1; t += 0.25) {
      const w = (t / seconds) * Math.PI * 2;
      const k = Math.sin(w * 2 + c * 2) * 0.5 + Math.sin(w * 5 + c) * 0.2;
      bp.frequency.linearRampToValueAtTime(520 + 380 * k, t);
      g.gain.linearRampToValueAtTime(0.32 + 0.18 * Math.sin(w * 3 + c * 1.7), t);
    }
    src.connect(bp).connect(g).connect(p).connect(ctx.destination);
    src.start(0);
  }
  return trim(await ctx.startRendering(), seconds);
}

/** The magic: a rising shimmer of bells over a swelling chord, then a rush of air as we pass through. 9 s. */
async function renderChime(): Promise<AudioBuffer> {
  const seconds = 9;
  const ctx = new OfflineAudioContext(2, Math.floor(seconds * RATE), RATE);
  const verb = ctx.createConvolver();
  verb.buffer = reverbImpulse(ctx, 3.5, 1.4);
  const dry = ctx.createGain();
  dry.gain.value = 0.6;
  const wet = ctx.createGain();
  wet.gain.value = 0.7;
  dry.connect(ctx.destination);
  dry.connect(verb).connect(wet).connect(ctx.destination);
  // Bells rising through D Dorian, quickening.
  const scale = [62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 88];
  let t = 0.1;
  scale.forEach((m, i) => {
    const f = hz(m);
    const o = ctx.createOscillator();
    o.frequency.value = f;
    const mod = ctx.createOscillator();
    mod.frequency.value = f * 3.5;
    const d = ctx.createGain();
    d.gain.setValueAtTime(f * 1.2, t);
    d.gain.exponentialRampToValueAtTime(f * 0.04, t + 0.2);
    mod.connect(d).connect(o.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05 + i * 0.002, t + 0.005);
    g.gain.setTargetAtTime(0, t + 0.005, 0.7);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.sin(i * 1.7) * 0.7;
    o.connect(g).connect(p).connect(dry);
    o.start(t);
    mod.start(t);
    o.stop(t + 4);
    mod.stop(t + 4);
    t += Math.max(0.07, 0.24 - i * 0.012);
  });
  // A swelling D major chord under it (the light), then the air.
  for (const m of [50, 57, 62, 66, 69, 74]) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = hz(m);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, 0);
    g.gain.linearRampToValueAtTime(0.035, 3.2);
    g.gain.linearRampToValueAtTime(0.0, 8.5);
    o.connect(g).connect(dry);
    o.start(0);
    o.stop(seconds);
  }
  const air = ctx.createBufferSource();
  air.buffer = noiseBuffer(ctx, 5, 29);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 0.6;
  bp.frequency.setValueAtTime(300, 3.2);
  bp.frequency.exponentialRampToValueAtTime(2400, 4.4);
  bp.frequency.exponentialRampToValueAtTime(500, 7.5);
  const ag = ctx.createGain();
  ag.gain.setValueAtTime(0, 3.2);
  ag.gain.linearRampToValueAtTime(0.4, 4.3);
  ag.gain.exponentialRampToValueAtTime(0.001, 7.8);
  air.connect(bp).connect(ag).connect(ctx.destination);
  air.start(3.2);
  return ctx.startRendering();
}

type Stem = 'rails' | 'music' | 'wind' | 'chime';

export class Soundtrack {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buses: Partial<Record<'rails' | 'music' | 'wind', GainNode>> = {};
  private readonly buffers: Partial<Record<Stem, AudioBuffer>> = {};
  private readonly ready: Promise<void>;
  private wantMuted: boolean;
  private started = false;
  private readonly listeners: ((muted: boolean) => void)[] = [];

  constructor() {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(KEY);
    } catch {
      /* private mode */
    }
    this.wantMuted = stored === '0';
    this.ready =
      typeof OfflineAudioContext === 'undefined'
        ? Promise.resolve()
        : Promise.all([
            renderRails().then((b) => (this.buffers.rails = b)),
            renderMusic().then((b) => (this.buffers.music = b)),
            renderWind().then((b) => (this.buffers.wind = b)),
            renderChime().then((b) => (this.buffers.chime = b)),
          ]).then(
            () => undefined,
            (err: unknown) => console.warn('Intro sound unavailable:', err),
          );
  }

  /** Resolves when the sound is rendered (or failed). */
  get prepared(): Promise<void> {
    return this.ready;
  }

  get muted(): boolean {
    return this.wantMuted;
  }

  onChange(fn: (muted: boolean) => void): void {
    this.listeners.push(fn);
  }

  setMuted(muted: boolean): void {
    this.wantMuted = muted;
    try {
      localStorage.setItem(KEY, muted ? '0' : '1');
    } catch {
      /* private mode */
    }
    if (this.ctx && this.master) {
      if (!muted && this.ctx.state !== 'running') void this.ctx.resume();
      this.master.gain.setTargetAtTime(muted ? 0 : VOLUME, this.ctx.currentTime, 0.2);
    }
    for (const fn of this.listeners) fn(muted);
  }

  /**
   * Starts the journey's sound. Call from the Begin click (browsers allow sound only after one).
   * `windAt`: seconds from now when the khazri line appears.
   */
  start(windAt: number): void {
    if (this.started) return;
    this.started = true;
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx({ latencyHint: 'playback' });
    this.ctx = ctx;
    void ctx.resume();
    const master = ctx.createGain();
    master.gain.value = this.wantMuted ? 0 : VOLUME;
    master.connect(ctx.destination);
    this.master = master;
    const now = ctx.currentTime;
    for (const name of ['rails', 'music', 'wind'] as const) {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(master);
      this.buses[name] = g;
    }
    const { rails, music, wind } = this.buses as Record<'rails' | 'music' | 'wind', GainNode>;
    rails.gain.setValueAtTime(0, now);
    rails.gain.linearRampToValueAtTime(0.55, now + 3);
    music.gain.setValueAtTime(0, now);
    music.gain.linearRampToValueAtTime(0.9, now + 6);
    // The khazri, when its line comes: a gust that settles to a breath.
    wind.gain.setValueAtTime(0, now);
    wind.gain.setValueAtTime(0, now + windAt);
    wind.gain.linearRampToValueAtTime(0.5, now + windAt + 2.5);
    wind.gain.linearRampToValueAtTime(0.16, now + windAt + 8);
    const play = () => {
      for (const name of ['rails', 'music', 'wind'] as const) this.loop(name);
    };
    if (this.buffers.rails) play();
    else void this.ready.then(play);
  }

  private loop(name: 'rails' | 'music' | 'wind'): void {
    const b = this.buffers[name];
    const into = this.buses[name];
    if (!b || !this.ctx || !into) return;
    const src = this.ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    src.connect(into);
    src.start();
  }

  /** Ramps a bus to `level` over `over` seconds, starting `at` seconds from now. */
  private ramp(name: 'rails' | 'music' | 'wind', level: number, at: number, over: number): void {
    const bus = this.buses[name];
    if (!bus || !this.ctx) return;
    const now = this.ctx.currentTime;
    bus.gain.cancelScheduledValues(now);
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.setValueAtTime(bus.gain.value, now + at);
    bus.gain.linearRampToValueAtTime(level, now + at + over);
  }

  /** The mist clears: the wind rises again, then settles. */
  khazri(): void {
    if (!this.ctx) return;
    this.ramp('wind', 0.55, 0, 2.5);
    const bus = this.buses.wind;
    if (bus) bus.gain.linearRampToValueAtTime(0.14, this.ctx.currentTime + 9);
  }

  /** Through my eyes: the chime and the rush of air (`delay` s from now); the rails fall away. */
  magic(delay: number): void {
    if (!this.ctx) return;
    const b = this.buffers.chime;
    if (b && this.master) {
      const src = this.ctx.createBufferSource();
      src.buffer = b;
      src.connect(this.master);
      src.start(this.ctx.currentTime + delay);
    }
    this.ramp('rails', 0, delay + 3, 2.5);
    this.ramp('music', 1.1, 0, 3);
    this.ramp('wind', 0.3, delay + 3.2, 2);
  }

  /** Landed: everything fades out, and the audio is let go. */
  land(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const name of ['rails', 'music', 'wind'] as const) this.ramp(name, 0, 0, 7);
    window.setTimeout(() => void ctx.close(), 8000);
  }
}
