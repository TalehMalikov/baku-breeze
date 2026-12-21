import type { WebGLRenderer } from 'three';

/**
 * Keeps the frame rate up on graphics chips that can't draw the city at full resolution (the
 * integrated GPUs in most laptops), by drawing fewer pixels. It times every frame on the GPU (timer
 * queries) and, when the GPU is what holds the frame rate back, lowers the render resolution in
 * one step sized to the overrun. (A GPU timing also counts the GPU waiting for the CPU to send the
 * frame, so it only counts as GPU-bound when it clearly outlasts the CPU's part.) It lowers it
 * only when two windows in a row run over, so a passing load (textures and shaders arriving) isn't
 * taken for a slow GPU, and it's held off entirely while the city is still loading (`hold`). It
 * raises it again after a spell in which the next step up would still fit with room to spare, and
 * never back to a resolution that recently proved too slow, so the picture doesn't pump.
 * Each change reallocates the render targets (a brief hitch), so changes are rare.
 * Without GPU timer queries (Safari, most phones) it changes nothing.
 */

const WINDOW = 40; // frames judged at once
const SKIP_AFTER_CHANGE = 6; // frames ignored after a resolution change (they pay for the reallocation)
const TARGET = 14; // ms of GPU time a frame should stay under (60 fps, with room for the CPU)
const ROOM = 0.8; // a step up must keep the slowest frames under this share of TARGET
const STEP = 0.1;
const UP_AFTER = 4000; // ms of room before stepping up
const REMEMBER = 60000; // ms a too-slow resolution stays off limits
const MIN_SCALE = 0.5;

interface TimerExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

export class FrameGovernor {
  /** Fraction of the full render resolution, per axis. */
  scale = 1;
  /** Median GPU and CPU time of the last judged window, ms. */
  gpu = 0;
  cpu = 0;

  private readonly gl: WebGL2RenderingContext;
  private readonly ext: TimerExt | null;
  private readonly free: WebGLQuery[] = [];
  private readonly pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  private readonly samples: number[] = [];
  private readonly cpuSamples: number[] = [];
  private cpuStart = 0;
  private skip = 0;
  private lastChange = 0;
  private roomSince = 0;
  private tooSlow = 1.01; // lowest scale known to be too slow
  private tooSlowAt = 0;
  private over = 0; // windows in a row over the target
  private holdUntil = 0;

  constructor(
    renderer: WebGLRenderer,
    private readonly applyScale: (scale: number) => void,
    enabled = true,
    private readonly minScale = MIN_SCALE,
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ext = enabled ? (this.gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null) : null;
  }

  get enabled(): boolean {
    return this.ext !== null;
  }

  /**
   * Judges nothing for `ms` from now (Infinity: until told otherwise), as while the city is still
   * loading: those frames pay for uploads and compiles, not for what the GPU can draw. `replace`
   * sets the hold outright, which is how an open-ended one is ended.
   */
  hold(ms: number, replace = false): void {
    const until = performance.now() + ms;
    this.holdUntil = replace ? until : Math.max(this.holdUntil, until);
    this.over = 0;
    this.roomSince = 0;
  }

  /** Call first thing in the animation loop. */
  begin(): void {
    if (!this.ext) return;
    this.cpuStart = performance.now();
    this.collect();
    const q = this.free.pop() ?? this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  /** Call once the frame's GPU commands are issued. */
  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
    if (this.skip === 0) this.cpuSamples.push(performance.now() - this.cpuStart);
    if (this.cpuSamples.length > WINDOW) this.cpuSamples.shift();
  }

  /** Reads back finished GPU timings (a frame or two late) and recycles their queries. */
  private collect(): void {
    const gl = this.gl;
    const ext = this.ext as TimerExt;
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    while (this.pending.length) {
      const q = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      this.pending.shift();
      this.free.push(q);
      if (disjoint) continue;
      if (this.skip > 0) this.skip--;
      else this.samples.push(ns / 1e6);
    }
    // A driver that never answers: don't pile up queries.
    while (this.pending.length > 8) this.free.push(this.pending.shift() as WebGLQuery);
    if (this.samples.length >= WINDOW) this.judge();
  }

  private judge(): void {
    if (performance.now() < this.holdUntil) {
      this.samples.length = 0;
      return;
    }
    const sorted = this.samples.sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1];
    const p90 = sorted[Math.floor(sorted.length * 0.9)];
    this.samples.length = 0;
    this.gpu = median;
    const cpu = [...this.cpuSamples].sort((a, b) => a - b)[this.cpuSamples.length >> 1] ?? 0;
    this.cpu = cpu;
    const now = performance.now();
    if (now - this.tooSlowAt > REMEMBER) this.tooSlow = 1.01;

    if (median > TARGET && median > cpu * 1.3 + 2 && this.scale > this.minScale + 1e-3) {
      // Once could be a passing load; twice in a row is the GPU.
      if (++this.over < 2) return;
      this.over = 0;
      // GPU time is part fixed, part per pixel; aim the pixel count at the target and let the
      // next window correct what's left.
      this.tooSlow = Math.min(this.tooSlow, this.scale);
      this.tooSlowAt = now;
      const want = this.scale * Math.sqrt(TARGET / median);
      this.set(Math.max(this.minScale, Math.min(this.scale - STEP, Math.round(want * 20) / 20)));
      return;
    }
    this.over = 0;
    const up = Math.min(1, Math.round((this.scale + STEP) * 20) / 20);
    // The slowest frames, scaled up to the next step's pixel count (pessimistic: as if all the time were per pixel).
    const atUp = p90 * (up / this.scale) ** 2;
    if (this.scale < 1 - 1e-3 && atUp < TARGET * ROOM && up < this.tooSlow - 1e-3) {
      if (!this.roomSince) this.roomSince = now;
      if (now - this.roomSince > UP_AFTER && now - this.lastChange > UP_AFTER) this.set(up);
    } else {
      this.roomSince = 0;
    }
  }

  private set(scale: number): void {
    if (Math.abs(scale - this.scale) < 1e-3) return;
    this.scale = scale;
    this.lastChange = performance.now();
    this.roomSince = 0;
    this.skip = SKIP_AFTER_CHANGE + this.pending.length;
    this.samples.length = 0;
    this.cpuSamples.length = 0;
    this.applyScale(scale);
  }
}
