import type { CarDynamics } from '../player/carDynamics';
import { mediaPlayback } from './session';

/**
 * The player's car: its engine, from recorded loops ("racing car engine sound loops" by domasx2, CC0)
 * crossfaded and pitched by the revs, opened up by the throttle, with the high note of the exhaust
 * synthesized over them; the tires' squeal ("Car tire squeal skid loop" by audible-edge, CC BY 3.0)
 * as hard as they slide; wind at speed; and a synthesized horn. Only while the sound is on (the
 * speaker button's choice) and someone is driving: nothing is downloaded before that, and the audio
 * sleeps when the car is parked. It starts with the first gesture anywhere, as all sound here does.
 */

/** The loops' own notes, Hz, low revs to high. */
const LOOPS = [42.9, 64.8, 76.3];
const VOLUME = 0.42;
const HORN = [415, 523]; // Hz

export class CarSounds {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private tone!: BiquadFilterNode;
  private loops: { source: AudioBufferSourceNode; gain: GainNode }[] = [];
  private squeal: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private note!: OscillatorNode;
  private noteGain!: GainNode;
  private wind!: GainNode;
  private hornGain!: GainNode;
  private loading = false;
  private quiet = 0;
  private gesture = false;

  constructor(
    private readonly base: string,
    private readonly allowed: () => boolean,
  ) {
    const unlock = () => {
      this.gesture = true;
      if (this.ctx?.state === 'suspended' && this.quiet === 0 && this.allowed()) this.ctx.resume().catch(() => undefined);
    };
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click'] as const) window.addEventListener(type, unlock, { capture: true, passive: true });
  }

  /** What is playing now (for the record). */
  get state(): { audio: string; loops: number[]; squeal: number; master: number } {
    return {
      audio: this.ctx?.state ?? 'none',
      loops: this.loops.map((l) => l.gain.gain.value),
      squeal: this.squeal?.gain.gain.value ?? 0,
      master: this.ctx ? this.master.gain.value : 0,
    };
  }

  private start(): AudioContext | null {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    mediaPlayback();
    const ctx = (this.ctx = new Ctx());
    const gain = (v: number, to: AudioNode) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    this.master = gain(0, ctx.destination);
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 600;
    this.tone.Q.value = 0.6;
    this.tone.connect(this.master);
    // The flat-plane V8's firing note.
    this.note = ctx.createOscillator();
    this.note.type = 'sawtooth';
    this.note.frequency.value = 60;
    this.noteGain = gain(0, this.tone);
    this.note.connect(this.noteGain);
    this.note.start();
    // Wind: soft noise.
    const n = ctx.sampleRate * 2;
    const noise = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let low = 0;
    for (let i = 0; i < n; i++) d[i] = low = low * 0.92 + (Math.random() * 2 - 1) * 0.2;
    for (let i = 0; i < 2000; i++) d[i] = (d[i] * i + d[n - 2000 + i] * (2000 - i)) / 2000; // no click where it loops
    const air = ctx.createBufferSource();
    air.buffer = noise;
    air.loop = true;
    air.loopEnd = (n - 2000) / ctx.sampleRate;
    this.wind = gain(0, this.master);
    air.connect(this.wind);
    air.start();
    // The horn: two notes.
    const reed = ctx.createBiquadFilter();
    reed.type = 'lowpass';
    reed.frequency.value = 2200;
    this.hornGain = gain(0, this.master);
    reed.connect(this.hornGain);
    for (const hz of HORN) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(reed);
      o.start();
    }
    return ctx;
  }

  private async load(ctx: AudioContext): Promise<void> {
    this.loading = true;
    const get = async (name: string) => {
      const res = await fetch(`${this.base}${name}.wav`);
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return ctx.decodeAudioData(await res.arrayBuffer());
    };
    const play = (buffer: AudioBuffer, to: AudioNode) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(to);
      source.start();
      return { source, gain };
    };
    try {
      const [squeal, ...engine] = await Promise.all(['squeal', ...LOOPS.map((_, i) => `engine-${i}`)].map(get));
      this.loops = engine.map((b) => play(b, this.tone));
      this.squeal = play(squeal, this.master);
    } catch (err) {
      console.warn('The car stays quiet:', err);
    }
  }

  /** Every frame. `car`: the car being driven, or null. */
  update(dt: number, car: CarDynamics | null, speed: number, horn: boolean): void {
    const on = car !== null && this.allowed();
    if (!on) {
      if (!this.ctx || this.ctx.state !== 'running') return;
      // Fades out, then sleeps.
      this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
      this.quiet += dt;
      if (this.quiet > 0.6) this.ctx.suspend().catch(() => undefined);
      return;
    }
    if (!this.gesture) return;
    const ctx = this.ctx ?? this.start();
    if (!ctx) return;
    if (!this.loading) void this.load(ctx);
    this.quiet = 0;
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => undefined);
      return;
    }
    const t = ctx.currentTime;
    const set = (p: AudioParam, v: number, ease = 0.04) => p.setTargetAtTime(v, t, ease);
    set(this.master.gain, VOLUME, 0.1);
    const revs = Math.max(0, (car.rpm - 950) / 8050);
    const pull = car.shifting > 0 ? 0.15 : car.throttle;
    // The loops' note: about two octaves and a bit from idle to the red line.
    const hz = 38 * (car.rpm / 950) ** 0.72;
    const at = hz < 62 ? 0 : hz < 105 ? (hz - 62) / 43 : 1 + Math.min(1, (hz - 105) / 40);
    const level = (0.34 + 0.3 * revs) * (0.55 + 0.45 * pull);
    for (let i = 0; i < this.loops.length; i++) {
      const l = this.loops[i];
      set(l.gain.gain, level * Math.sqrt(Math.max(0, 1 - Math.abs(at - i))));
      set(l.source.playbackRate, hz / LOOPS[i], 0.02);
    }
    set(this.tone.frequency, 480 + 1500 * revs + 4200 * pull * (0.35 + revs));
    set(this.note.frequency, (car.rpm / 60) * 4, 0.02);
    set(this.noteGain.gain, (0.012 + 0.075 * revs * revs) * (0.3 + 0.7 * pull));
    if (this.squeal) {
      const slip = Math.max(car.slipFront * 0.8, car.slipRear);
      const v = Math.abs(speed);
      set(this.squeal.gain.gain, slip > 0.2 ? 0.55 * (slip - 0.2) * Math.min(1, v / 5) : 0, 0.06);
      set(this.squeal.source.playbackRate, 0.82 + 0.22 * slip + Math.min(v, 40) * 0.003, 0.08);
    }
    set(this.wind.gain, 0.5 * Math.min(1, (speed / 65) ** 2), 0.2);
    set(this.hornGain.gain, horn ? 0.2 : 0, 0.012);
  }
}
