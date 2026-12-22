/**
 * The sounds of a crash, synthesized (no recordings): a thump for the car or
 * bike hitting something (a metallic crunch on top of it when it's hard), a
 * softer thud for a person, sheet metal folding and glass breaking in a crash, the
 * horn of a traffic car that's been hit, and one stuck on in a wreck for a while.
 * Quiet, short, and only while the sound is on (the speaker button's choice).
 * The audio starts with the first gesture anywhere, as the music's does.
 */
export class ImpactSounds {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private last = 0;

  constructor(private readonly allowed: () => boolean) {
    const unlock = () => this.unlock();
    for (const type of ['pointerdown', 'keydown', 'touchend', 'click'] as const) window.addEventListener(type, unlock, { capture: true, passive: true });
  }

  private unlock(): void {
    if (!this.allowed()) return;
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      this.ctx = ctx;
      this.out = ctx.createGain();
      this.out.gain.value = 0.55;
      this.out.connect(ctx.destination);
      // Half a second of white noise, for the thumps and the crunch.
      const n = Math.floor(ctx.sampleRate * 0.5);
      this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => undefined);
  }

  /** Whether a sound may play now (sound on, audio started), and how loud for something `d` meters away. */
  private ready(d: number): number {
    if (!this.ctx || !this.out || !this.allowed() || this.ctx.state !== 'running') return 0;
    return 1 / (1 + d / 10);
  }

  /** A knock: `dv` m/s of change of speed, `d` meters away; `person` for a softer thud. */
  thump(dv: number, d: number, person = false): void {
    const ctx = this.ctx;
    const level = this.ready(d) * Math.min(1, 0.25 + dv / 9);
    if (!ctx || level < 0.02) return;
    // Not a machine gun of thumps while scraping along a wall.
    if (ctx.currentTime - this.last < 0.12 && !person) return;
    this.last = ctx.currentTime;
    const t = ctx.currentTime + 0.01;
    this.burst(t, person ? 260 : 160 + dv * 30, level * (person ? 0.6 : 0.9), person ? 0.16 : 0.28);
    // The body of it: a low sine dropping in pitch.
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(person ? 120 : 75, t);
    o.frequency.exponentialRampToValueAtTime(person ? 60 : 38, t + 0.25);
    g.gain.setValueAtTime(level * 0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (person ? 0.18 : 0.3));
    o.connect(g).connect(this.out!);
    o.start(t);
    o.stop(t + 0.35);
    // A hard knock against something solid: sheet metal and plastic crunching.
    if (!person && dv > 4) this.burst(t + 0.005, 2400, level * Math.min(0.5, (dv - 4) / 12), 0.22, 'bandpass');
  }

  /** A car crashing with a change of speed of `dv` m/s, `d` meters away: the thump, then metal folding and tearing, glass, bits landing. */
  crunch(dv: number, d: number): void {
    const ctx = this.ctx;
    const level = this.ready(d);
    if (!ctx || level < 0.02) return;
    const again = ctx.currentTime - this.lastCrunch < 0.15;
    this.thump(dv, d);
    if (dv < 3 || again) return;
    this.lastCrunch = ctx.currentTime;
    const t = ctx.currentTime + 0.01;
    const hard = Math.min((dv - 3) / 11, 1);
    // The metal folds in a run of short crunches, thinning out.
    const n = 4 + Math.round(hard * 9);
    for (let i = 0; i < n; i++) {
      const at = t + (i / n) ** 1.4 * (0.18 + 0.4 * hard) + Math.random() * 0.02;
      this.burst(at, 500 + Math.random() * 1700, level * (0.3 + 0.35 * hard) * (1 - (i / n) * 0.75), 0.05 + Math.random() * 0.09, 'bandpass');
    }
    // A deep boom under a bad one.
    if (hard > 0.3) this.burst(t, 95, level * hard * 1.3, 0.55);
    if (dv > 4.5) this.glass(level * (0.35 + 0.65 * hard), t + 0.03);
  }

  private lastCrunch = 0;

  /** Glass breaking: a bright burst, then crumbs tinkling onto the road. */
  private glass(level: number, t: number): void {
    const ctx = this.ctx!;
    this.burst(t, 5200, level * 0.4, 0.16, 'highpass');
    const n = 9 + Math.round(level * 12);
    for (let i = 0; i < n; i++) {
      const at = t + 0.03 + Math.random() ** 1.6 * 0.95;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 2600 + Math.random() * 5200;
      const len = 0.03 + Math.random() * 0.09;
      g.gain.setValueAtTime(level * 0.055 * (0.4 + Math.random()), at);
      g.gain.exponentialRampToValueAtTime(0.0005, at + len);
      o.connect(g).connect(this.out!);
      o.start(at);
      o.stop(at + len + 0.01);
    }
  }

  /** A car has just become a wreck (`at` stays where it is): sometimes its horn sticks on for a while. */
  wrecked(at: { x: number; z: number }, dv: number): void {
    const ctx = this.ctx;
    if (!ctx || this.stuck || dv < 6 || Math.random() > (dv > 50 ? 0.75 : 0.35) || !this.ready(1)) return;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1500;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    f.connect(gain).connect(this.out!);
    const start = ctx.currentTime + 0.5;
    const end = start + 7 + Math.random() * 8;
    const pitch = 0.93 + Math.random() * 0.1;
    const notes = [392, 494].map((hz) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(hz * pitch, start);
      // The battery gives out.
      o.frequency.setValueAtTime(hz * pitch, end - 2.5);
      o.frequency.linearRampToValueAtTime(hz * pitch * 0.82, end);
      o.connect(f);
      o.start(start);
      o.stop(end);
      return o;
    });
    this.stuck = { at, gain, end };
    notes[0].onended = () => {
      f.disconnect();
      gain.disconnect();
      this.stuck = null;
    };
  }

  private stuck: { at: { x: number; z: number }; gain: GainNode; end: number } | null = null;

  /** Every frame: the stuck horn, by how far it is from the listener at (x, z), and only while the sound is on. */
  update(x: number, z: number): void {
    const s = this.stuck;
    if (!s || !this.ctx) return;
    const fade = Math.min(Math.max(s.end - this.ctx.currentTime, 0) / 2, 1);
    s.gain.gain.setTargetAtTime(this.ready(Math.hypot(s.at.x - x, s.at.z - z)) * 0.13 * fade, this.ctx.currentTime, 0.05);
  }

  /** A traffic car's horn, `d` meters away: two notes together, honked twice. */
  horn(d: number): void {
    const ctx = this.ctx;
    const level = this.ready(d) * 0.22;
    if (!ctx || level < 0.01) return;
    const t = ctx.currentTime + 0.02;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.value = 0;
    f.connect(g).connect(this.out!);
    for (const [at, len] of [[0, 0.16], [0.24, 0.42]]) {
      g.gain.setTargetAtTime(level, t + at, 0.01);
      g.gain.setTargetAtTime(0, t + at + len, 0.02);
    }
    for (const hz of [415, 523]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz * (0.97 + Math.random() * 0.06);
      o.connect(f);
      o.start(t);
      o.stop(t + 0.8);
    }
  }

  /** Filtered noise: a burst at `hz`, fading over `len` seconds. */
  private burst(t: number, hz: number, level: number, len: number, type: BiquadFilterType = 'lowpass'): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = type === 'bandpass' ? 1.2 : 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    src.connect(f).connect(g).connect(this.out!);
    src.start(t, Math.random() * 0.2);
    src.stop(t + len + 0.02);
  }
}
