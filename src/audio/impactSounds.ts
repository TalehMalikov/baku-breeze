/**
 * The sounds of a crash, synthesized (no recordings): a thump for the car or
 * bike hitting something (a metallic crunch on top of it when it's hard), a
 * softer thud for a person, and the horn of a traffic car that's been hit.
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
