/**
 * Building blocks for the Palace of the Shirvanshahs, modeled after photos of
 * the complex: pishtaq portals with nested carved borders, muqarnas hoods and
 * fluted conches, ribbed and patterned domes, latticed (shebeke) windows,
 * pointed arcades, wall lanterns, and plan helpers for OSM footprints.
 */
import { BufferAttribute, type BufferGeometry } from 'three';
import { MeshBuilder, normalize, offsetRing, pointedArch, ringArea, type Arch, type ProfilePoint, type V2, type V3 } from './meshBuilder';

export type Ring = V2[];

export interface Edge {
  a: V2;
  b: V2;
  len: number;
  /** Outward normal (for a counterclockwise ring). */
  n: V2;
  /** Unit direction from a to b. */
  t: V2;
  mid: V2;
}

/** Below-ground depth of walls, so they never float on uneven ground. */
export const SINK = 0.6;

export const centroid = (r: Ring): V2 => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];

export function edgesOf(r: Ring): Edge[] {
  return r.map((a, i) => {
    const b = r[(i + 1) % r.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
    const t: V2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    return { a, b, len, t, n: [t[1], -t[0]], mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  });
}

/** The longest edge facing most toward a direction. */
export function edgeToward(r: Ring, dir: V2): Edge {
  const l = Math.hypot(dir[0], dir[1]) || 1;
  let best = edgesOf(r)[0];
  let score = -Infinity;
  for (const e of edgesOf(r)) {
    const s = ((e.n[0] * dir[0] + e.n[1] * dir[1]) / l) * Math.sqrt(e.len);
    if (s > score) {
      score = s;
      best = e;
    }
  }
  return best;
}

export function inside(p: V2, r: Ring): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i];
    const [xj, zj] = r[j];
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

export function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/** A point `u` along an edge and `d` out from it. */
export const along = (e: Edge, u: number, d = 0): V2 => [e.a[0] + e.t[0] * u + e.n[0] * d, e.a[1] + e.t[1] * u + e.n[1] * d];

/** A frame on a wall face: `u` across (along t), `d` out of the wall (along n), y up. */
export class Frame {
  readonly t: V2;
  constructor(
    readonly at: V2,
    readonly n: V2,
  ) {
    this.t = [-n[1], n[0]];
  }
  p(u: number, d: number): V2 {
    return [this.at[0] + this.t[0] * u + this.n[0] * d, this.at[1] + this.t[1] * u + this.n[1] * d];
  }
  q(u: number, y: number, d: number): V3 {
    return [this.at[0] + this.t[0] * u + this.n[0] * d, y, this.at[1] + this.t[1] * u + this.n[1] * d];
  }
  get N(): V3 {
    return [this.n[0], 0, this.n[1]];
  }
  get T(): V3 {
    return [this.t[0], 0, this.t[1]];
  }
  get angle(): number {
    return Math.atan2(this.t[1], this.t[0]);
  }
}

/** A box in a frame: u0..u1 across, d0..d1 out of the wall, y0..y1 up (all six faces but the back and bottom). */
export function frameBox(b: MeshBuilder, f: Frame, u0: number, u1: number, d0: number, d1: number, y0: number, y1: number, back = false): void {
  const q = (u: number, y: number, d: number) => f.q(u, y, d);
  const N = f.N;
  const T = f.T;
  b.face([q(u0, y0, d1), q(u1, y0, d1), q(u1, y1, d1), q(u0, y1, d1)], N, [[u0, y0], [u1, y0], [u1, y1], [u0, y1]]);
  b.face([q(u0, y1, d0), q(u1, y1, d0), q(u1, y1, d1), q(u0, y1, d1)], [0, 1, 0], [[u0, d0], [u1, d0], [u1, d1], [u0, d1]]);
  b.face([q(u0, y0, d0), q(u0, y0, d1), q(u0, y1, d1), q(u0, y1, d0)], [-T[0], 0, -T[2]], [[d0, y0], [d1, y0], [d1, y1], [d0, y1]]);
  b.face([q(u1, y0, d0), q(u1, y0, d1), q(u1, y1, d1), q(u1, y1, d0)], T, [[d0, y0], [d1, y0], [d1, y1], [d0, y1]]);
  if (back) b.face([q(u0, y0, d0), q(u1, y0, d0), q(u1, y1, d0), q(u0, y1, d0)], [-N[0], 0, -N[2]], [[u0, y0], [u1, y0], [u1, y1], [u0, y1]]);
}

/**
 * Revolves a profile about a vertical axis between two angles, with an
 * optional radius factor by angle (ribs, melon lobes). Normals come from the
 * surface itself, so ribbed shapes shade correctly; any degenerate normal
 * (an apex) falls back to straight up.
 */
export function revolve(
  b: MeshBuilder,
  cx: number,
  cz: number,
  profile: ProfilePoint[],
  segments: number,
  opts: { a0?: number; a1?: number; radial?: (a: number) => number; uvScale?: [number, number] } = {},
): void {
  const a0 = opts.a0 ?? 0;
  const a1 = opts.a1 ?? Math.PI * 2;
  const full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
  const f = opts.radial ?? (() => 1);
  const ang = (i: number) => a0 + ((a1 - a0) * i) / segments;
  const P = (i: number, k: number): V3 => {
    const a = ang(i);
    const r = profile[k].r * f(a);
    return [cx + r * Math.cos(a), profile[k].y, cz + r * Math.sin(a)];
  };
  const pv: number[] = [0];
  for (let k = 1; k < profile.length; k++) pv.push(pv[k - 1] + Math.hypot(profile[k].r - profile[k - 1].r, profile[k].y - profile[k - 1].y));
  const [su, sv] = opts.uvScale ?? [1, 1];
  const R = Math.max(...profile.map((p) => p.r));
  const nrm = (i: number, k: number): V3 => {
    const i0 = full ? i - 1 : Math.max(i - 1, 0);
    const i1 = full ? i + 1 : Math.min(i + 1, segments);
    const k0 = Math.max(k - 1, 0);
    const k1 = Math.min(k + 1, profile.length - 1);
    const da = P(i1, k);
    const db = P(i0, k);
    const ta: V3 = [da[0] - db[0], da[1] - db[1], da[2] - db[2]];
    const pa = P(i, k1);
    const pb = P(i, k0);
    const tk: V3 = [pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]];
    // Outward for a profile running bottom to top, angles increasing.
    const c: V3 = [tk[1] * ta[2] - tk[2] * ta[1], tk[2] * ta[0] - tk[0] * ta[2], tk[0] * ta[1] - tk[1] * ta[0]];
    const l = Math.hypot(c[0], c[1], c[2]);
    if (!(l > 1e-9)) return [0, 1, 0];
    return [c[0] / l, c[1] / l, c[2] / l];
  };
  for (let i = 0; i < segments; i++) {
    for (let k = 0; k + 1 < profile.length; k++) {
      if (profile[k].r < 1e-6 && profile[k + 1].r < 1e-6) continue;
      const A = P(i, k);
      const B = P(i + 1, k);
      const C = P(i + 1, k + 1);
      const D = P(i, k + 1);
      const nA = nrm(i, k);
      const nB = nrm(i + 1, k);
      const nC = nrm(i + 1, k + 1);
      const nD = nrm(i, k + 1);
      const uA: V2 = [ang(i) * R * su, pv[k] * sv];
      const uB: V2 = [ang(i + 1) * R * su, pv[k] * sv];
      const uC: V2 = [ang(i + 1) * R * su, pv[k + 1] * sv];
      const uD: V2 = [ang(i) * R * su, pv[k + 1] * sv];
      const out = normalize([nA[0] + nB[0] + nC[0] + nD[0], nA[1] + nB[1] + nC[1] + nD[1], nA[2] + nB[2] + nC[2] + nD[2]]);
      const facing: V3 = out[0] || out[1] || out[2] ? out : [0, 1, 0];
      if (profile[k].r > 1e-6) b.triangle(A, B, C, nA, nB, nC, uA, uB, uC, facing);
      if (profile[k + 1].r > 1e-6) b.triangle(A, C, D, nA, nC, nD, uA, uC, uD, facing);
    }
  }
}

/** A pointed dome profile from the springing (radius R at y) to the apex, `steps` points. */
export function domeProfile(R: number, rise: number, y: number, steps = 14): ProfilePoint[] {
  const arch = pointedArch(2 * R, rise, steps * 2);
  const half = arch.slice(Math.floor(arch.length / 2)).reverse();
  const out = half.map(([u, v]) => ({ r: Math.max(u, 0), y: y + v }));
  out[out.length - 1].r = 0;
  // No two points alike (a zero-length profile segment has no normal).
  return out.filter((p, i) => i === 0 || Math.hypot(p.r - out[i - 1].r, p.y - out[i - 1].y) > 1e-4);
}

/** A small finial: a stem, a ball and a point. */
export function finial(b: MeshBuilder, x: number, z: number, y: number, s = 1): void {
  b.lathe(x, z, [{ r: 0.09 * s, y: y - 0.1 }, { r: 0.09 * s, y: y + 0.3 * s }, { r: 0.17 * s, y: y + 0.38 * s }, { r: 0.17 * s, y: y + 0.5 * s }, { r: 0.05 * s, y: y + 0.6 * s }, { r: 0.0, y: y + 0.85 * s }], 8);
}

/**
 * The muqarnas of a niche: tiers of little corbelled cells stepping out from
 * the niche's back as they rise, each tier's cells hanging a pointed pendant,
 * so the hood reads as a honeycomb of shadows. Built across the niche's width
 * `w` centered on `f`'s origin, from y0 up to y1, between depths d0 (the back)
 * and d1.
 */
export function muqarnas(b: MeshBuilder, f: Frame, w: number, y0: number, y1: number, d0: number, d1: number, tiers = 4): void {
  const th = (y1 - y0) / tiers;
  for (let k = 0; k < tiers; k++) {
    // Tiers get narrower toward the top (the niche's arch closes in) and stand farther out.
    const shrink = 1 - (k / tiers) * 0.55;
    const tw = w * shrink;
    const count = Math.max(3, Math.round(tw / 0.42)) | 1;
    const cw = tw / count;
    const yb = y0 + k * th;
    const depth = d0 + (d1 - d0) * ((k + 1) / tiers);
    for (let i = 0; i < count; i++) {
      const u0 = -tw / 2 + i * cw;
      const u1 = u0 + cw;
      const stagger = (i + k) % 2 ? 0.12 : 0;
      // The cell's flat face, set back a little, and its pointed pendant below.
      frameBox(b, f, u0 + 0.02, u1 - 0.02, d0, depth - stagger, yb + th * 0.45, yb + th);
      const uc = (u0 + u1) / 2;
      const tip = f.q(uc, yb + th * 0.05, depth - stagger - 0.04);
      const l = f.q(u0 + 0.03, yb + th * 0.45, depth - stagger);
      const r = f.q(u1 - 0.03, yb + th * 0.45, depth - stagger);
      const lb = f.q(u0 + 0.03, yb + th * 0.45, d0);
      const rb = f.q(u1 - 0.03, yb + th * 0.45, d0);
      const N = f.N;
      b.triangle(l, r, tip, N, N, N, [0, 0], [cw, 0], [cw / 2, th], N);
      const down = normalize([N[0] * 0.2, -1, N[2] * 0.2]);
      b.triangle(lb, l, tip, down, down, down, [0, 0], [0.2, 0], [0.1, 0.3], down);
      b.triangle(r, rb, tip, down, down, down, [0, 0], [0.2, 0], [0.1, 0.3], down);
      b.triangle(rb, lb, tip, down, down, down, [0, 0], [0.2, 0], [0.1, 0.3], down);
    }
  }
}

/**
 * A fluted half-dome (conch) closing the top of a niche: ribs radiate from
 * the back like a shell. `f`'s origin is the middle of the niche's back wall;
 * the conch spans u = -r..r and leans out to depth r * lean.
 */
export function conch(b: MeshBuilder, f: Frame, r: number, y: number, rise: number, flutes = 9): void {
  // A quarter-sphere about the back wall's center line, flattened to `rise`, opening toward +n.
  const rows = 6;
  const cols = flutes * 2;
  const pt = (i: number, k: number): V3 => {
    const a = (i / cols) * Math.PI; // 0..pi across
    const e = (k / rows) * (Math.PI / 2); // 0 springing .. pi/2 top
    const flute = 1 - 0.07 * Math.abs(Math.sin((i / cols) * Math.PI * flutes)) * Math.cos(e);
    const u = -Math.cos(a) * Math.cos(e) * r * flute;
    const d = Math.sin(a) * Math.cos(e) * r * 0.75 * flute;
    return f.q(u, y + Math.sin(e) * rise, d);
  };
  const center = f.q(0, y + rise * 0.3, 0);
  for (let i = 0; i < cols; i++) {
    for (let k = 0; k < rows; k++) {
      const A = pt(i, k);
      const B = pt(i + 1, k);
      const C = pt(i + 1, k + 1);
      const D = pt(i, k + 1);
      // Faces point into the niche (toward the axis, down and out).
      const inward = (p: V3): V3 => normalize([center[0] - p[0] + f.n[0] * 0.6, center[1] - p[1] - 0.4, center[2] - p[2] + f.n[1] * 0.6]);
      const nA = inward(A);
      const nB = inward(B);
      const nC = inward(C);
      const nD = inward(D);
      const facing = normalize([nA[0] + nC[0], nA[1] + nC[1], nA[2] + nC[2]]);
      b.triangle(A, B, C, nA, nB, nC, [i * 0.3, k * 0.3], [(i + 1) * 0.3, k * 0.3], [(i + 1) * 0.3, (k + 1) * 0.3], facing);
      if (k + 1 < rows) b.triangle(A, C, D, nA, nC, nD, [i * 0.3, k * 0.3], [(i + 1) * 0.3, (k + 1) * 0.3], [i * 0.3, (k + 1) * 0.3], facing);
    }
  }
}

/** A raised strip on a wall face (a carved band or border). */
export function strip(b: MeshBuilder, f: Frame, u0: number, u1: number, y0: number, y1: number, d: number, proud = 0.07): void {
  frameBox(b, f, u0, u1, d, d + proud, y0, y1);
}

/** A raised molding following a pointed arch (between two arch outlines), standing `proud` off a face at depth d. */
export function archMolding(b: MeshBuilder, f: Frame, width: number, rise: number, spring: number, band: number, d: number, proud = 0.06): void {
  const inner = pointedArch(width, rise, 16);
  const outer = pointedArch(width + band * 2, rise + band * 1.1, 16);
  const N = f.N;
  for (let i = 0; i + 1 < inner.length; i++) {
    const a = f.q(inner[i][0], spring + inner[i][1], d + proud);
    const bb = f.q(inner[i + 1][0], spring + inner[i + 1][1], d + proud);
    const c = f.q(outer[i + 1][0], spring + outer[i + 1][1], d + proud);
    const e = f.q(outer[i][0], spring + outer[i][1], d + proud);
    b.face([a, bb, c, e], N, [[inner[i][0], inner[i][1]], [inner[i + 1][0], inner[i + 1][1]], [outer[i + 1][0], outer[i + 1][1]], [outer[i][0], outer[i][1]]]);
    // The molding's outer edge, facing up and out.
    const e0 = f.q(outer[i][0], spring + outer[i][1], d);
    const e1 = f.q(outer[i + 1][0], spring + outer[i + 1][1], d);
    const du = outer[i + 1][0] - outer[i][0];
    const dv = outer[i + 1][1] - outer[i][1];
    const side = normalize([f.t[0] * dv, -du, f.t[1] * dv]);
    b.face([e0, e1, c, e], [-side[0], -side[1], -side[2]], [[0, 0], [1, 0], [1, proud], [0, proud]]);
  }
  // Short legs down to the springing.
  strip(b, f, -width / 2 - band, -width / 2, spring - 0.25, spring, d, proud);
  strip(b, f, width / 2, width / 2 + band, spring - 0.25, spring, d, proud);
}

/** A flat pointed-arch panel (a door or a blind niche) on a face at depth d, `w` wide, standing `h` tall. */
export function archPanel(b: MeshBuilder, f: Frame, u: number, w: number, y0: number, h: number, d: number, rise = w * 0.62): void {
  const spring = h - rise;
  const curve = pointedArch(w, rise, 14).map(([x, v]): V3 => f.q(u + x, y0 + spring + v, d));
  const pts: V3[] = [f.q(u - w / 2, y0, d), ...curve, f.q(u + w / 2, y0, d)];
  const mid = f.q(u, y0, d);
  b.face([mid, ...pts], f.N, [[0.5, 0], ...pts.map((p, i): V2 => [i / pts.length, (p[1] - y0) / h])]);
}

export interface PishtaqOptions {
  width: number;
  height: number;
  /** How far the frame stands out of the wall. */
  depth?: number;
  nicheDepth?: number;
  /** Niche width as a share of the frame's. */
  niche?: number;
  /** A gateway: the passage continues through, no back wall or door. */
  through?: boolean;
  /** A fluted conch above the muqarnas (Murad's Gate, the Divankhana). */
  conch?: boolean;
  /** Muqarnas tiers (0 for a plain pointed vault). */
  tiers?: number;
  /** Door leaf height (wooden doors); 0 for none. */
  door?: number;
  /** Rosettes either side of the inscription band. */
  rosettes?: boolean;
  /** Stone frame top (without a coping) relative to `base`. */
  backDepth?: number;
}

/**
 * A pishtaq: a tall rectangular stone frame standing out of a wall, with two
 * nested carved borders, an inscription band, a pointed niche with a raised
 * molding round its arch, a muqarnas hood (and optionally a fluted conch),
 * and wooden doors at the back. `at` is the middle of its base on the wall
 * face, `n` points out of the wall. Doors go into `wood`, deep shadows into
 * `holes`.
 */
export function pishtaq(b: MeshBuilder, holes: MeshBuilder, wood: MeshBuilder, at: V2, n: V2, base: number, o: PishtaqOptions): void {
  const W = o.width;
  const H = o.height;
  const D = o.depth ?? 0.6;
  const ND = o.nicheDepth ?? 1.2;
  const BD = o.backDepth ?? 0.4; // how far it reaches back into the wall
  const f = new Frame(at, n);
  const top = base + H;
  const bottom = base - SINK;
  const nw = W * (o.niche ?? 0.56);
  const rise = nw * 0.66;
  const springY = base + H * 0.8 - rise; // the niche's arch springs here
  const arch: Arch = { u0: (W - nw) / 2, u1: (W + nw) / 2, spring: springY - bottom, rise };
  // The frame: front face with the niche cut out, sides, top with a thin coping.
  b.archedWall(f.p(-W / 2, D), f.p(W / 2, D), bottom, top, top, [arch], f.N);
  b.face([f.q(-W / 2, bottom, -BD), f.q(-W / 2, bottom, D), f.q(-W / 2, top, D), f.q(-W / 2, top, -BD)], [-f.t[0], 0, -f.t[1]], [[0, bottom], [D + BD, bottom], [D + BD, top], [0, top]]);
  b.face([f.q(W / 2, bottom, -BD), f.q(W / 2, bottom, D), f.q(W / 2, top, D), f.q(W / 2, top, -BD)], f.T, [[0, bottom], [D + BD, bottom], [D + BD, top], [0, top]]);
  frameBox(b, f, -W / 2 - 0.08, W / 2 + 0.08, -BD, D + 0.1, top, top + 0.22);
  // Two nested borders and the inscription band over the arch.
  const B1 = Math.max(0.22, W * 0.055);
  strip(b, f, -W / 2 + 0.12, -W / 2 + 0.12 + B1, base, top - 0.12, D, 0.08);
  strip(b, f, W / 2 - 0.12 - B1, W / 2 - 0.12, base, top - 0.12, D, 0.08);
  strip(b, f, -W / 2 + 0.12, W / 2 - 0.12, top - 0.12 - B1, top - 0.12, D, 0.08);
  const inset = 0.12 + B1 + 0.22;
  const B2 = B1 * 0.6;
  const bandTop = top - inset;
  strip(b, f, -W / 2 + inset, -W / 2 + inset + B2, base + 0.3, bandTop, D, 0.05);
  strip(b, f, W / 2 - inset - B2, W / 2 - inset, base + 0.3, bandTop, D, 0.05);
  strip(b, f, -W / 2 + inset, W / 2 - inset, bandTop - B2, bandTop, D, 0.05);
  const apex = springY + rise;
  const bandH = Math.min(0.75, (bandTop - B2 - apex - 0.25) * 0.8);
  if (bandH > 0.2) {
    // The inscription: a sunken panel with blocks of raised "script" along it.
    const y0 = bandTop - B2 - 0.12 - bandH;
    const span = W - 2 * (inset + B2) - 0.3;
    strip(b, f, -span / 2, span / 2, y0, y0 + 0.06, D, 0.04);
    strip(b, f, -span / 2, span / 2, y0 + bandH - 0.06, y0 + bandH, D, 0.04);
    const glyphs = Math.max(4, Math.floor(span / 0.32));
    for (let i = 0; i < glyphs; i++) {
      const u = -span / 2 + ((i + 0.5) / glyphs) * span;
      const tall = 0.35 + 0.55 * hash(i * 7.3 + W);
      strip(b, f, u - 0.06, u + 0.06, y0 + 0.1, y0 + 0.1 + (bandH - 0.2) * tall, D, 0.035);
    }
    if (o.rosettes) {
      for (const s of [-1, 1]) {
        const [x, z] = f.p(s * (nw / 2 + (W / 2 - inset - nw / 2) * 0.5), D + 0.02);
        rosette(b, f, x, z, y0 - 0.6, Math.min(0.42, (W / 2 - inset - nw / 2) * 0.4));
      }
    }
  }
  // The molding round the arch.
  archMolding(b, f, nw, rise, springY, 0.22, D, 0.06);

  // The niche: jambs and pointed vault back to its rear wall.
  const backD = D - ND;
  b.archPassage(f.p(-W / 2, D), f.p(W / 2, D), f.p(-W / 2, backD), f.p(W / 2, backD), bottom, arch);
  const tiers = o.tiers ?? 4;
  const backF = new Frame(f.p(0, backD), n);
  if (tiers > 0) {
    const hoodBottom = springY - 0.25 - tiers * 0.38;
    muqarnas(b, backF, nw - 0.1, hoodBottom, springY + rise * (o.conch ? 0.2 : 0.55), 0, Math.min(ND * 0.6, 0.9), tiers);
    if (o.conch) conch(b, backF, nw / 2 - 0.05, springY + rise * 0.2, rise * 0.72, 9);
  }
  if (o.through) return;
  // The rear wall of the niche (a pointed outline), with wooden doors.
  const curve = pointedArch(nw, rise, 14).map(([x, v]): V3 => backF.q(x, springY + v, 0));
  const outline: V3[] = [backF.q(-nw / 2, base - 0.05, 0), ...curve, backF.q(nw / 2, base - 0.05, 0)];
  b.face([backF.q(0, base - 0.05, 0), ...outline], f.N, [[0, base], ...outline.map((p, i): V2 => [i * 0.3, p[1]])]);
  const doorH = o.door ?? Math.min(H * 0.38, 3.6);
  if (doorH > 0) {
    const dw = Math.min(nw * 0.5, 2.3);
    // A stone frame round the doorway, the doors themselves set back in shadow.
    archPanel(b, new Frame(backF.p(0, 0.05), n), 0, dw + 0.5, base, doorH + 0.35, 0);
    archPanel(holes, new Frame(backF.p(0, 0.06), n), 0, dw + 0.1, base, doorH + 0.05, 0);
    door(wood, new Frame(backF.p(0, 0.07), n), dw, base, doorH);
  }
}

/** Double wooden doors under a pointed head: two leaves with battens and a meeting line. */
export function door(wood: MeshBuilder, f: Frame, w: number, base: number, h: number): void {
  archPanel(wood, f, 0, w, base, h, 0, w * 0.55);
  // Battens across both leaves, and a slim gap in the middle.
  for (const y of [0.35, h * 0.42, h * 0.62]) frameBox(wood, f, -w / 2 + 0.08, w / 2 - 0.08, 0, 0.04, base + y, base + y + 0.12);
  frameBox(wood, f, -0.015, 0.015, 0, 0.02, base, base + h - w * 0.55 * 0.3);
}

/** A carved rosette: a disc with a ring of petals, standing off a face. */
export function rosette(b: MeshBuilder, f: Frame, x: number, z: number, y: number, r: number): void {
  const N = f.N;
  const T = f.T;
  const pts = 16;
  const center: V3 = [x + N[0] * 0.08, y, z + N[2] * 0.08];
  for (let i = 0; i < pts; i++) {
    const a0 = (i / pts) * Math.PI * 2;
    const a1 = ((i + 1) / pts) * Math.PI * 2;
    const rr = (k: number) => r * (k % 2 ? 0.78 : 1);
    const p0: V3 = [x + T[0] * Math.cos(a0) * rr(i), y + Math.sin(a0) * rr(i), z + T[2] * Math.cos(a0) * rr(i)];
    const p1: V3 = [x + T[0] * Math.cos(a1) * rr(i + 1), y + Math.sin(a1) * rr(i + 1), z + T[2] * Math.cos(a1) * rr(i + 1)];
    b.triangle(center, p0, p1, N, N, N, [0, 0], [r, 0], [0, r], N);
  }
}

/**
 * A latticed (shebeke) window: a stone frame standing off the wall with a
 * stone-lattice panel inside it (from the lattice atlas; `lit` picks the half
 * whose gaps glow at night).
 */
export function latticeWindow(b: MeshBuilder, win: MeshBuilder, f: Frame, u: number, y: number, w: number, h: number, lit: boolean): void {
  const fr = Math.min(0.16, w * 0.18);
  frameBox(b, f, u - w / 2 - fr, u + w / 2 + fr, 0, 0.1, y - fr, y);
  frameBox(b, f, u - w / 2 - fr, u + w / 2 + fr, 0, 0.1, y + h, y + h + fr);
  frameBox(b, f, u - w / 2 - fr, u - w / 2, 0, 0.1, y, y + h);
  frameBox(b, f, u + w / 2, u + w / 2 + fr, 0, 0.1, y, y + h);
  // The lattice: u in the atlas spans 0..0.5 (unlit) or 0.5..1 (lit); v repeats per 0.45 m of height.
  const reps = Math.max(1, Math.round(h / (w * 1.0)));
  const uo = lit ? 0.5 : 0;
  win.face(
    [f.q(u - w / 2, y, 0.03), f.q(u + w / 2, y, 0.03), f.q(u + w / 2, y + h, 0.03), f.q(u - w / 2, y + h, 0.03)],
    f.N,
    [[uo, 0], [uo + 0.5, 0], [uo + 0.5, reps], [uo, reps]],
  );
}

/** A slit window or a small dark opening flush with a wall. */
export function slit(holes: MeshBuilder, f: Frame, u: number, y: number, w: number, h: number): void {
  holes.face([f.q(u - w / 2, y, 0.02), f.q(u + w / 2, y, 0.02), f.q(u + w / 2, y + h, 0.02), f.q(u - w / 2, y + h, 0.02)], f.N, [[0, 0], [1, 0], [1, 1], [0, 1]]);
}

/**
 * A lantern on a bracket out of a wall (as along the palace's lanes): an iron
 * arm, a four-posted lantern with a cap, and a glowing glass core.
 */
export function wallLantern(metal: MeshBuilder, glass: MeshBuilder, f: Frame, u: number, y: number): void {
  const out = 0.42;
  frameBox(metal, f, u - 0.05, u + 0.05, 0, out, y + 0.48, y + 0.56);
  frameBox(metal, f, u - 0.08, u + 0.08, 0, 0.05, y + 0.3, y + 0.7);
  lantern(metal, glass, ...f.p(u, out), y - 0.1, f.angle);
}

/** A small iron lantern (cage, cap and finial) with a glowing core, its bottom at y. */
export function lantern(metal: MeshBuilder, glass: MeshBuilder, x: number, z: number, y: number, angle = 0): void {
  const s = 0.17;
  metal.box(x, z, y, y + 0.06, s * 2 + 0.04, s * 2 + 0.04, angle);
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    metal.box(x + (i * c - j * sn) * s, z + (i * sn + j * c) * s, y + 0.06, y + 0.5, 0.035, 0.035, angle);
  }
  metal.lathe(x, z, [{ r: s * 1.35, y: y + 0.5 }, { r: s * 1.35, y: y + 0.54 }, { r: 0.04, y: y + 0.72 }, { r: 0.0, y: y + 0.8 }], 4, { faceted: true, phase: angle + Math.PI / 4 });
  glass.box(x, z, y + 0.07, y + 0.49, s * 1.7, s * 1.7, angle, true);
}

/** Fixes any zero-length or invalid normal in a built geometry (they turn into NaN pixels in the shader). */
export function sanitizeNormals(g: BufferGeometry): BufferGeometry {
  const n = g.getAttribute('normal') as BufferAttribute | undefined;
  if (!n) return g;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i);
    const y = n.getY(i);
    const z = n.getZ(i);
    const l = Math.hypot(x, y, z);
    if (!(l > 1e-6) || !Number.isFinite(l)) n.setXYZ(i, 0, 1, 0);
    else if (Math.abs(l - 1) > 1e-3) n.setXYZ(i, x / l, y / l, z / l);
  }
  const p = g.getAttribute('position') as BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    if (!Number.isFinite(p.getX(i)) || !Number.isFinite(p.getY(i)) || !Number.isFinite(p.getZ(i))) p.setXYZ(i, 0, -1000, 0);
  }
  return g;
}

/** Plain ashlar block: walls, a plinth, a coping band and a flat roof. */
export function block(b: MeshBuilder, ring: Ring, g: number, h: number, coping = true): void {
  b.ground = g;
  b.prism(ring, g - SINK, g + h);
  b.cap(ring, g + h);
  const plinth = offsetRing(ring, 0.18);
  b.prism(plinth, g - SINK, g + 0.4);
  b.cap(plinth, g + 0.4, true, [ring]);
  if (coping) {
    const c = offsetRing(ring, 0.1);
    b.prism(c, g + h - 0.24, g + h + 0.05);
    b.cap(c, g + h + 0.05, true, [ring]);
    b.cap(c, g + h - 0.24, false, [ring]);
  }
}

export const ccw = (r: Ring): Ring => (ringArea(r) < 0 ? r.slice().reverse() : r);
export const rect = (x0: number, z0: number, x1: number, z1: number): Ring => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** An octagonal column with a base and a flared capital, from y0 to y1. */
export function column(b: MeshBuilder, x: number, z: number, y0: number, y1: number, r: number): void {
  b.lathe(x, z, [{ r: r * 1.35, y: y0 }, { r: r * 1.35, y: y0 + 0.25 }, { r, y: y0 + 0.32 }], 8, { faceted: true, phase: Math.PI / 8 });
  b.lathe(x, z, [{ r, y: y0 + 0.32 }, { r: r * 0.95, y: y1 - 0.42 }], 8, { faceted: true, phase: Math.PI / 8 });
  b.lathe(x, z, [{ r: r * 0.95, y: y1 - 0.42 }, { r: r * 1.15, y: y1 - 0.38 }, { r: r * 1.45, y: y1 - 0.1 }, { r: r * 1.45, y: y1 }], 8, { faceted: true, phase: Math.PI / 8 });
}

/**
 * A pointed arcade along a straight front (`from` to `to`, facing `n`):
 * arches between octagonal columns, a gallery `depth` deep behind them with
 * a flat roof at `top`, its back wall optional (if the gallery leans on a
 * wall that's built elsewhere).
 */
export function arcade(
  b: MeshBuilder,
  from: V2,
  to: V2,
  n: V2,
  floor: number,
  o: {
    bays: number;
    spring: number;
    rise: number;
    top: number;
    depth: number;
    pier: number;
    back: boolean;
    frames?: boolean;
    colR?: number;
    /** Build the gallery's roof slab and ceiling (false when one cap covers several runs). */
    roof?: boolean;
    /** Square piers with block capitals instead of octagonal columns. */
    square?: boolean;
  },
): void {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const span = len / o.bays;
  const bottom = floor - 0.02;
  const arches: Arch[] = [];
  for (let i = 0; i < o.bays; i++) arches.push({ u0: i * span + o.pier / 2, u1: (i + 1) * span - o.pier / 2, spring: o.spring, rise: o.rise });
  // The end piers are full width.
  arches[0].u0 = o.pier;
  arches[arches.length - 1].u1 = len - o.pier;
  const N: V3 = [n[0], 0, n[1]];
  b.archedWall(from, to, bottom, o.top, o.top, arches, N);
  const back = (p: V2, d: number): V2 => [p[0] - n[0] * d, p[1] - n[1] * d];
  const wall = 0.5;
  for (const a of arches) b.archPassage(from, to, back(from, wall), back(to, wall), bottom, a);
  // The front wall's inner face above the arches is hidden in the gallery's shadow; close the roof slab and ceiling.
  const fa = from;
  const fb = to;
  const ba = back(from, o.depth);
  const bb = back(to, o.depth);
  const ceil = floor + o.spring + o.rise + 0.25;
  const wa = back(from, wall);
  const wb = back(to, wall);
  if (o.roof !== false) {
    b.face([[fa[0], o.top, fa[1]], [fb[0], o.top, fb[1]], [bb[0], o.top, bb[1]], [ba[0], o.top, ba[1]]], [0, 1, 0], [fa, fb, bb, ba]);
    b.face([[wa[0], ceil, wa[1]], [wb[0], ceil, wb[1]], [bb[0], ceil, bb[1]], [ba[0], ceil, ba[1]]], [0, -1, 0], [wa, wb, bb, ba]);
  }
  // Inner face of the front wall, between the arches' crowns and the ceiling.
  b.archedWall(wa, wb, bottom, ceil, ceil, arches, [-n[0], 0, -n[1]]);
  // Coping along the front.
  const t: V2 = [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
  const fr = new Frame([from[0] + t[0] * len * 0.5, from[1] + t[1] * len * 0.5], n);
  frameBox(b, fr, -len / 2 - 0.05, len / 2 + 0.05, -0.1, 0.12, o.top - 0.22, o.top + 0.06);
  if (o.back) b.wall(bb[0], bb[1], ba[0], ba[1], bottom, o.top, bottom, o.top);
  // Columns at the piers, and a frame (alfiz) round each arch.
  const colR = o.colR ?? Math.min(o.pier * 0.55, 0.32);
  for (let i = 1; i < o.bays; i++) {
    const u = i * span;
    const x = from[0] + t[0] * u - n[0] * (wall / 2);
    const z = from[1] + t[1] * u - n[1] * (wall / 2);
    if (o.square) {
      const a = Math.atan2(t[1], t[0]);
      b.box(x, z, floor - 0.05, floor + 0.3, o.pier + 0.16, wall + 0.16, a);
      b.box(x, z, floor + o.spring - 0.28, floor + o.spring, o.pier + 0.18, wall + 0.18, a);
      b.box(x, z, floor + o.spring - 0.36, floor + o.spring - 0.28, o.pier + 0.08, wall + 0.08, a);
    } else column(b, x, z, floor, floor + o.spring, colR);
  }
  if (o.frames !== false) {
    for (let i = 0; i < o.bays; i++) {
      const uc = (i + 0.5) * span - len / 2;
      const w = span - o.pier * 0.4;
      strip(b, fr, uc - w / 2, uc - w / 2 + 0.12, floor + o.spring + 0.1, floor + o.spring + o.rise + 0.35, 0, 0.05);
      strip(b, fr, uc + w / 2 - 0.12, uc + w / 2, floor + o.spring + 0.1, floor + o.spring + o.rise + 0.35, 0, 0.05);
      strip(b, fr, uc - w / 2, uc + w / 2, floor + o.spring + o.rise + 0.35, floor + o.spring + o.rise + 0.47, 0, 0.05);
    }
  }
}

