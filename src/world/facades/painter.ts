/**
 * Draws one facade tile in meters (origin at the bottom left, y up) onto three
 * canvases at once: albedo, height (for the normal map) and a material mask
 * (glass, how much the building's wall color applies, roughness).
 */
export const TILE_SIZE = 256;

export type Path = (c: CanvasRenderingContext2D) => void;

export interface Mat {
  color: string;
  /** Height in 0..1; 0.5 is the wall plane, lower is recessed, higher stands out. Omit to leave it. */
  h?: number;
  /** 1 for window glass (reflective, lit at night). */
  glass?: number;
  /** How much the building's wall color tints this (1 for stone and render, 0 for frames). */
  tint?: number;
  rough?: number;
}

export const GLASS: Mat = { color: '#27313a', h: 0.26, glass: 1, tint: 0, rough: 0.06 };

function canvas(): CanvasRenderingContext2D {
  const c = document.createElement('canvas');
  c.width = c.height = TILE_SIZE;
  return c.getContext('2d', { willReadFrequently: true })!;
}

export class Painter {
  readonly albedo = canvas();
  readonly height = canvas();
  readonly mask = canvas();

  /** Tile size in meters. */
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    for (const c of [this.albedo, this.height, this.mask]) {
      c.setTransform(TILE_SIZE / w, 0, 0, -TILE_SIZE / h, 0, TILE_SIZE);
    }
  }

  rect(x: number, y: number, w: number, h: number): Path {
    return (c) => {
      c.beginPath();
      c.rect(x, y, w, h);
    };
  }

  /** A rectangle with an arched top: round (rise = half the width), segmental, or pointed. */
  arch(x: number, y: number, w: number, h: number, rise: number, pointed = false): Path {
    return (c) => {
      const spring = y + h - rise;
      const cx = x + w / 2;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x, spring);
      if (pointed) {
        // Two-centered arch: each side is an arc centered on the spring line past the middle.
        const d = Math.max((rise * rise - (w * w) / 4) / w, 0);
        const r = w / 2 + d;
        c.arc(cx + d, spring, r, Math.PI, Math.atan2(rise, -d), true);
        c.arc(cx - d, spring, r, Math.atan2(rise, d), 0, true);
      } else {
        c.ellipse(cx, spring, w / 2, rise, 0, Math.PI, 0, true);
      }
      c.lineTo(x + w, y);
      c.closePath();
    };
  }

  poly(points: [number, number][]): Path {
    return (c) => {
      c.beginPath();
      points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
    };
  }

  ellipse(cx: number, cy: number, rx: number, ry: number): Path {
    return (c) => {
      c.beginPath();
      c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    };
  }

  fill(path: Path, m: Mat): void {
    path(this.albedo);
    this.albedo.fillStyle = m.color;
    this.albedo.fill();
    if (m.h !== undefined) {
      const v = Math.round(Math.min(Math.max(m.h, 0), 1) * 255);
      path(this.height);
      this.height.fillStyle = `rgb(${v},${v},${v})`;
      this.height.fill();
    }
    path(this.mask);
    const g = Math.round((m.glass ?? 0) * 255);
    const t = Math.round((m.tint ?? 1) * 255);
    const r = Math.round((m.rough ?? 0.85) * 255);
    this.mask.fillStyle = `rgb(${g},${t},${r})`;
    this.mask.fill();
  }

  /** Changes only the height (for carving or raising detail without recoloring). */
  carve(path: Path, h: number): void {
    const v = Math.round(Math.min(Math.max(h, 0), 1) * 255);
    path(this.height);
    this.height.fillStyle = `rgb(${v},${v},${v})`;
    this.height.fill();
  }

  /** Darkens the albedo (shadows, grime) with a vertical gradient from `bottom` to `top` opacity. */
  shade(x: number, y: number, w: number, h: number, bottom: number, top: number, color = '#3a3026'): void {
    const c = this.albedo;
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, withAlpha(color, bottom));
    g.addColorStop(1, withAlpha(color, top));
    c.save();
    c.globalCompositeOperation = 'multiply';
    c.fillStyle = g;
    c.fillRect(x, y, w, h);
    c.restore();
  }

  /** Thin horizontal and staggered vertical joints, adjusted to tile exactly. */
  ashlar(course: number, block: number, color: string, joint: number, y0 = 0, y1 = this.h, depth = 0.44): void {
    const rows = Math.max(Math.round((y1 - y0) / course), 1);
    const ch = (y1 - y0) / rows;
    const cols = Math.max(Math.round(this.w / block), 1);
    const bw = this.w / cols;
    const m: Mat = { color, h: depth, tint: 1, rough: 0.9 };
    for (let r = 0; r <= rows; r++) this.fill(this.rect(0, y0 + r * ch - joint / 2, this.w, joint), m);
    for (let r = 0; r < rows; r++) {
      const off = r % 2 ? bw / 2 : 0;
      for (let k = 0; k <= cols; k++) {
        const x = (k * bw + off) % this.w;
        this.fill(this.rect(x - joint / 2, y0 + r * ch, joint, ch), m);
        if (x < joint) this.fill(this.rect(this.w - joint / 2, y0 + r * ch, joint, ch), m);
      }
    }
  }

  /**
   * A window: deep reveal, frame, glass panes split by a mullion and a transom.
   * `rise` gives it an arched head. Returns nothing; draws in place.
   */
  window(
    x: number,
    y: number,
    w: number,
    h: number,
    opts: { frame: string; rise?: number; pointed?: boolean; reveal?: number; bar?: number; mullions?: number; transom?: number; revealColor?: string },
  ): void {
    const rise = opts.rise ?? 0;
    const shape = (inset: number, top = inset) =>
      rise > 0
        ? this.arch(x + inset, y, w - 2 * inset, h - top, Math.max(rise - inset, 0.01), opts.pointed)
        : this.rect(x + inset, y, w - 2 * inset, h - top);
    const reveal = opts.reveal ?? 0.07;
    const bar = opts.bar ?? 0.055;
    this.fill(shape(0), { color: opts.revealColor ?? '#8a8a8a', h: 0.22, tint: 1, rough: 0.9 });
    this.fill(shape(reveal), { color: opts.frame, h: 0.3, tint: 0, rough: 0.5 });
    this.fill(shape(reveal + bar), GLASS);
    const frame: Mat = { color: opts.frame, h: 0.3, tint: 0, rough: 0.5 };
    const inner = w - 2 * reveal;
    const mullions = opts.mullions ?? 1;
    for (let k = 1; k <= mullions; k++) {
      const mx = x + reveal + (inner * k) / (mullions + 1);
      this.fill(this.rect(mx - bar / 2, y, bar, h - reveal - (rise > 0 ? rise * 0.2 : 0)), frame);
    }
    if (opts.transom !== undefined) this.fill(this.rect(x + reveal, y + opts.transom - bar / 2, inner, bar), frame);
    // The head of the reveal throws a soft shadow onto the glass.
    this.shade(x, y + h * 0.7, w, h * 0.3, 0, 0.35);
  }
}

function withAlpha(hex: string, a: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Tileable value noise (period TILE_SIZE) in 0..1, summed over octaves from `big` px down to `small` px cells. */
export function tileNoise(seed: number, big: number, small: number): Float32Array {
  const S = TILE_SIZE;
  const out = new Float32Array(S * S);
  let s = seed >>> 0;
  const random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let amp = 1;
  let total = 0;
  for (let cs = big; cs >= small; cs /= 2) {
    const g = S / cs;
    const grid = Float32Array.from({ length: g * g }, random);
    for (let y = 0; y < S; y++) {
      const gy = y / cs;
      const y0 = Math.floor(gy) % g;
      const y1 = (y0 + 1) % g;
      let fy = gy - Math.floor(gy);
      fy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < S; x++) {
        const gx = x / cs;
        const x0 = Math.floor(gx) % g;
        const x1 = (x0 + 1) % g;
        let fx = gx - Math.floor(gx);
        fx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * g + x0] + (grid[y0 * g + x1] - grid[y0 * g + x0]) * fx;
        const b = grid[y1 * g + x0] + (grid[y1 * g + x1] - grid[y1 * g + x0]) * fx;
        out[y * S + x] += (a + (b - a) * fy) * amp;
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/**
 * Reads the three canvases into a layer of the albedo array (rgb + glass in
 * alpha) and the detail array (normal xy, tint mask, roughness), flipping rows
 * so the first row is the bottom of the tile.
 */
export function packLayer(p: Painter, grain: number, noise: Float32Array, map: Uint8Array, detail: Uint8Array, layer: number, depth = 0.25): void {
  const S = TILE_SIZE;
  const A = p.albedo.getImageData(0, 0, S, S).data;
  const Hd = p.height.getImageData(0, 0, S, S).data;
  const M = p.mask.getImageData(0, 0, S, S).data;
  // Heights in meters, rows flipped (row 0 at the bottom), softened by a 3x3 blur.
  const raw = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const src = (S - 1 - y) * S;
    for (let x = 0; x < S; x++) raw[y * S + x] = (Hd[(src + x) * 4] / 255) * depth;
  }
  const hgt = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = ((y + dy + S) % S) * S;
        for (let dx = -1; dx <= 1; dx++) sum += raw[row + ((x + dx + S) % S)];
      }
      hgt[y * S + x] = sum / 9;
    }
  }
  const pmx = p.w / S;
  const pmy = p.h / S;
  const base = layer * S * S * 4;
  for (let y = 0; y < S; y++) {
    const src = (S - 1 - y) * S;
    const up = ((y + 1) % S) * S;
    const down = ((y - 1 + S) % S) * S;
    for (let x = 0; x < S; x++) {
      const i = (src + x) * 4;
      const o = base + (y * S + x) * 4;
      const tint = M[i + 1] / 255;
      const n = noise[y * S + x];
      const k = 1 + (n - 0.5) * 2 * grain * tint;
      map[o] = Math.min(A[i] * k, 255);
      map[o + 1] = Math.min(A[i + 1] * k, 255);
      map[o + 2] = Math.min(A[i + 2] * k, 255);
      map[o + 3] = M[i];
      const xl = (x - 1 + S) % S;
      const xr = (x + 1) % S;
      const dx = (hgt[y * S + xr] - hgt[y * S + xl]) / (2 * pmx) + (noise[y * S + xr] - noise[y * S + xl]) * grain * 0.6;
      const dy = (hgt[up + x] - hgt[down + x]) / (2 * pmy) + (noise[up + x] - noise[down + x]) * grain * 0.6;
      const l = Math.hypot(dx, dy, 1);
      detail[o] = (-dx / l) * 127.5 + 127.5;
      detail[o + 1] = (-dy / l) * 127.5 + 127.5;
      detail[o + 2] = M[i + 1];
      detail[o + 3] = M[i + 2];
    }
  }
}
