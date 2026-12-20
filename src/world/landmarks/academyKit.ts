import { ShapeUtils, Vector2 } from 'three';
import { AK } from './academyMaterial';
import { MeshBuilder, pointedArch, type V2, type V3 } from './meshBuilder';

/**
 * Facade geometry for the Academy and its street, in the frame of one wall:
 * u meters along it from `a` toward `b`, o meters out from its face, y world
 * height. Openings are cut into the wall, with reveals and the glass set back;
 * surrounds, pediments, sills and cornices stand out from it.
 */

export type Tag = [number, number, number, number];

export class Wall {
  readonly len: number;
  /** Unit direction a -> b and the outward normal (to its right, as MeshBuilder.wall faces). */
  readonly dir: V2;
  readonly out: V2;

  constructor(
    readonly a: V2,
    readonly b: V2,
    /** Texture u at a, so masonry runs on round corners. */
    readonly s0 = 0,
  ) {
    this.len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    this.dir = [(b[0] - a[0]) / this.len, (b[1] - a[1]) / this.len];
    this.out = [this.dir[1], -this.dir[0]];
  }

  /** World x/z of the point u along the wall, o out from it. */
  at(u: number, o = 0): V2 {
    return [this.a[0] + this.dir[0] * u + this.out[0] * o, this.a[1] + this.dir[1] * u + this.out[1] * o];
  }

  p3(u: number, y: number, o = 0): V3 {
    const p = this.at(u, o);
    return [p[0], y, p[1]];
  }

  get n3(): V3 {
    return [this.out[0], 0, this.out[1]];
  }

  get d3(): V3 {
    return [this.dir[0], 0, this.dir[1]];
  }
}

/**
 * A window or door opening: u0..u1 along the wall, y0..y1 up; a pointed head of
 * `rise` above y1 if set (round when the rise is half the width), or a
 * segmental one (a flat arc) with `segment`.
 */
export interface Opening {
  u0: number;
  u1: number;
  y0: number;
  y1: number;
  rise?: number;
  segment?: boolean;
}

/** Points along a segmental arch (an arc of one circle) from (-width/2, 0) over (0, rise) to (width/2, 0). */
export function segmentalArch(width: number, rise: number, steps: number): V2[] {
  const h = width / 2;
  const r = (h * h + rise * rise) / (2 * rise);
  const cy = rise - r;
  const half = Math.asin(Math.min(h / r, 1));
  const out: V2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 + half - (2 * half * i) / steps;
    out.push([r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  out[0] = [-h, 0];
  out[steps] = [h, 0];
  return out;
}

/** The head of an arched opening, from its left springing point to its right. */
export function headArc(op: Opening, steps = 12): V2[] {
  const w = op.u1 - op.u0;
  return op.segment ? segmentalArch(w, op.rise!, Math.max(4, Math.round(steps / 2))) : pointedArch(w, op.rise!, steps);
}

const UP: V3 = [0, 1, 0];
const DOWN: V3 = [0, -1, 0];
const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];

/** The outline of an opening in (u, y), counterclockwise. */
function outline(op: Opening): Vector2[] {
  const pts = [new Vector2(op.u0, op.y0), new Vector2(op.u1, op.y0), new Vector2(op.u1, op.y1)];
  if (op.rise) {
    const arc = headArc(op);
    const mid = (op.u0 + op.u1) / 2;
    for (let i = arc.length - 2; i >= 1; i--) pts.push(new Vector2(mid + arc[i][0], op.y1 + arc[i][1]));
  }
  pts.push(new Vector2(op.u0, op.y1));
  return pts;
}

/** A flat wall face from u0 to u1, y0 to y1 (y0 may differ at the two ends), with openings cut out. */
export function wallFace(mb: MeshBuilder, w: Wall, u0: number, u1: number, y0: number, y1: number, holes: Opening[], tag: Tag, o = 0, y0b = y0): void {
  mb.tag = tag;
  const contour = [new Vector2(u0, y0), new Vector2(u1, y0b), new Vector2(u1, y1), new Vector2(u0, y1)];
  const hs = holes.map(outline);
  const all = contour.concat(...hs);
  const n = w.n3;
  for (const [i, j, k] of ShapeUtils.triangulateShape(contour, hs)) {
    const A = all[i];
    const B = all[j];
    const C = all[k];
    mb.triangle(w.p3(A.x, A.y, o), w.p3(B.x, B.y, o), w.p3(C.x, C.y, o), n, n, n, [w.s0 + A.x, A.y], [w.s0 + B.x, B.y], [w.s0 + C.x, C.y], n);
  }
}

/** A flat polygon on the wall's plane (offset o), from (u, y) points, any simple shape. */
export function wallPolygon(mb: MeshBuilder, w: Wall, pts: V2[], tag: Tag, o = 0, uv?: (u: number, y: number) => V2, facing?: V3): void {
  mb.tag = tag;
  const contour = pts.map(([u, y]) => new Vector2(u, y));
  const n = facing ?? w.n3;
  const map = uv ?? ((u: number, y: number): V2 => [w.s0 + u, y]);
  for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
    const A = contour[i];
    const B = contour[j];
    const C = contour[k];
    mb.triangle(w.p3(A.x, A.y, o), w.p3(B.x, B.y, o), w.p3(C.x, C.y, o), n, n, n, map(A.x, A.y), map(B.x, B.y), map(C.x, C.y), n);
  }
}

/** The reveals of an opening, from the wall face back `depth` meters (jambs, head or arch soffit, sill). */
export function reveal(mb: MeshBuilder, w: Wall, op: Opening, depth: number, tag: Tag, sill = true): void {
  mb.tag = tag;
  const d = w.d3;
  const q = (u: number, y: number, o: number) => w.p3(u, y, o);
  mb.face([q(op.u0, op.y0, 0), q(op.u0, op.y0, -depth), q(op.u0, op.y1, -depth), q(op.u0, op.y1, 0)], d, [[0, op.y0], [depth, op.y0], [depth, op.y1], [0, op.y1]]);
  mb.face([q(op.u1, op.y0, 0), q(op.u1, op.y0, -depth), q(op.u1, op.y1, -depth), q(op.u1, op.y1, 0)], neg(d), [[0, op.y0], [depth, op.y0], [depth, op.y1], [0, op.y1]]);
  if (sill) mb.face([q(op.u0, op.y0, 0), q(op.u1, op.y0, 0), q(op.u1, op.y0, -depth), q(op.u0, op.y0, -depth)], UP, [[op.u0, 0], [op.u1, 0], [op.u1, depth], [op.u0, depth]]);
  if (!op.rise) {
    mb.face([q(op.u0, op.y1, 0), q(op.u1, op.y1, 0), q(op.u1, op.y1, -depth), q(op.u0, op.y1, -depth)], DOWN, [[op.u0, 0], [op.u1, 0], [op.u1, depth], [op.u0, depth]]);
    return;
  }
  const arc = headArc(op);
  const mid = (op.u0 + op.u1) / 2;
  for (let i = 0; i + 1 < arc.length; i++) {
    const [ua, ya] = arc[i];
    const [ub, yb] = arc[i + 1];
    // Facing down and in, toward the middle of the opening.
    const nu = yb - ya;
    const ny = -(ub - ua);
    const l = Math.hypot(nu, ny) || 1;
    const n: V3 = [d[0] * (nu / l), ny / l, d[2] * (nu / l)];
    mb.face([q(mid + ua, op.y1 + ya, 0), q(mid + ub, op.y1 + yb, 0), q(mid + ub, op.y1 + yb, -depth), q(mid + ua, op.y1 + ya, -depth)], n, [[0, 0], [1, 0], [1, depth], [0, depth]]);
  }
}

let windowId = 1;

/** Added to a window's id for dark brown frames (doors: dark brown leaves) instead of white; the shader reads the half. */
export const BROWN_FRAMES = 0.5;

/** The glass of an opening, `depth` back from the face: a window (framed in the shader), with the arched head as a fanlight. */
export function glass(mb: MeshBuilder, w: Wall, op: Opening, depth: number, kind: number = AK.glass, grille = false, brown = false): void {
  const id = grille ? -windowId++ : windowId++ + (brown ? BROWN_FRAMES : 0);
  const W = op.u1 - op.u0;
  const H = op.y1 - op.y0;
  const floodlit = mb.floodlit;
  mb.floodlit = false;
  mb.tag = [kind, id, W, H];
  const n = w.n3;
  mb.face([w.p3(op.u0, op.y0, -depth), w.p3(op.u1, op.y0, -depth), w.p3(op.u1, op.y1, -depth), w.p3(op.u0, op.y1, -depth)], n, [[0, 0], [W, 0], [W, H], [0, H]]);
  if (op.rise) {
    const arc = headArc(op);
    mb.tag = [AK.fanlight, id, W, op.rise];
    const mid = (op.u0 + op.u1) / 2;
    const pts: V2[] = arc.map(([u, y]) => [mid + u, op.y1 + y]);
    wallPolygon(mb, w, pts, [AK.fanlight, id, W, op.rise], -depth, (u, y) => [u - op.u0, y - op.y1]);
  }
  mb.floodlit = floodlit;
}

/** A box in the wall's frame: u0..u1, y0..y1, o0..o1 (its back face against the wall is left out unless `back`). */
export function fbox(mb: MeshBuilder, w: Wall, u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, tag: Tag, back = false): void {
  mb.tag = tag;
  const q = (u: number, y: number, o: number) => w.p3(u, y, o);
  const n = w.n3;
  const d = w.d3;
  const du = u1 - u0;
  const dv = y1 - y0;
  const dd = o1 - o0;
  mb.face([q(u0, y0, o1), q(u1, y0, o1), q(u1, y1, o1), q(u0, y1, o1)], n, [[w.s0 + u0, y0], [w.s0 + u1, y0], [w.s0 + u1, y1], [w.s0 + u0, y1]]);
  mb.face([q(u0, y1, o0), q(u1, y1, o0), q(u1, y1, o1), q(u0, y1, o1)], UP, [[0, 0], [du, 0], [du, dd], [0, dd]]);
  mb.face([q(u0, y0, o0), q(u1, y0, o0), q(u1, y0, o1), q(u0, y0, o1)], DOWN, [[0, 0], [du, 0], [du, dd], [0, dd]]);
  mb.face([q(u0, y0, o0), q(u0, y0, o1), q(u0, y1, o1), q(u0, y1, o0)], neg(d), [[0, y0], [dd, y0], [dd, y1], [0, y1]]);
  mb.face([q(u1, y0, o0), q(u1, y0, o1), q(u1, y1, o1), q(u1, y1, o0)], d, [[0, y0], [dd, y0], [dd, y1], [0, y1]]);
  if (back) mb.face([q(u0, y0, o0), q(u1, y0, o0), q(u1, y1, o0), q(u0, y1, o0)], neg(n), [[0, 0], [du, 0], [du, dv], [0, dv]]);
}

/** A triangular pediment: base from uc - hw to uc + hw at y, apex `h` above, from o0 to o1 out. */
export function pediment(mb: MeshBuilder, w: Wall, uc: number, hw: number, y: number, h: number, o0: number, o1: number, tag: Tag): void {
  mb.tag = tag;
  const q = (u: number, yy: number, o: number) => w.p3(u, yy, o);
  const L: [number, number] = [uc - hw, y];
  const R: [number, number] = [uc + hw, y];
  const T: [number, number] = [uc, y + h];
  mb.face([q(L[0], L[1], o1), q(R[0], R[1], o1), q(T[0], T[1], o1)], w.n3, [[w.s0 + L[0], L[1]], [w.s0 + R[0], R[1]], [w.s0 + T[0], T[1]]]);
  const slope = Math.hypot(hw, h);
  const nl = [-w.dir[0] * (h / slope), hw / slope, -w.dir[1] * (h / slope)] as V3;
  const nr = [w.dir[0] * (h / slope), hw / slope, w.dir[1] * (h / slope)] as V3;
  const dd = o1 - o0;
  mb.face([q(L[0], L[1], o0), q(L[0], L[1], o1), q(T[0], T[1], o1), q(T[0], T[1], o0)], nl, [[0, 0], [dd, 0], [dd, slope], [0, slope]]);
  mb.face([q(R[0], R[1], o0), q(R[0], R[1], o1), q(T[0], T[1], o1), q(T[0], T[1], o0)], nr, [[0, 0], [dd, 0], [dd, slope], [0, slope]]);
  mb.face([q(L[0], L[1], o0), q(R[0], R[1], o0), q(R[0], R[1], o1), q(L[0], L[1], o1)], DOWN, [[0, 0], [2 * hw, 0], [2 * hw, dd], [0, dd]]);
}

/**
 * A classical window pediment: a tympanum `o0` out, framed by raking cornices
 * and a horizontal cornice standing `o1` out (base from uc - hw to uc + hw at y, apex h above).
 */
export function fullPediment(mb: MeshBuilder, w: Wall, uc: number, hw: number, y: number, h: number, o0: number, o1: number, bar: number, tag: Tag): void {
  // The horizontal cornice under it.
  fbox(mb, w, uc - hw, uc + hw, y, y + bar, 0, o1, tag);
  const yb = y + bar;
  // The tympanum, inside the raking cornices.
  pediment(mb, w, uc, hw * (1 - bar / h), yb, h - bar, 0, o0, tag);
  const k = Math.hypot(hw, h);
  const q = (p: V2, o: number) => w.p3(p[0], p[1], o);
  mb.tag = tag;
  for (const side of [-1, 1]) {
    // The raking cornice's front: outer base corner, apex, the apex less its thickness, inner base corner.
    const t0: V2 = [uc + side * hw, yb];
    const t1: V2 = [uc, yb + h];
    const b1: V2 = [uc, yb + h - bar];
    const b0: V2 = [uc + side * hw * (1 - bar / h), yb];
    mb.face([q(t0, o1), q(t1, o1), q(b1, o1), q(b0, o1)], w.n3, [[w.s0 + t0[0], t0[1]], [w.s0 + t1[0], t1[1]], [w.s0 + b1[0], b1[1]], [w.s0 + b0[0], b0[1]]]);
    // Its top, along the roof line, and its underside over the tympanum.
    const tn = normalize2(side * h, hw);
    mb.face([q(t0, 0), q(t1, 0), q(t1, o1), q(t0, o1)], [w.dir[0] * tn[0], tn[1], w.dir[1] * tn[0]], [[0, 0], [k, 0], [k, o1], [0, o1]]);
    const bn = normalize2(-side * h, -hw);
    mb.face([q(b0, o0), q(b1, o0), q(b1, o1), q(b0, o1)], [w.dir[0] * bn[0], bn[1], w.dir[1] * bn[0]], [[0, 0], [k, 0], [k, o1], [0, o1]]);
  }
}

function normalize2(x: number, y: number): V2 {
  const l = Math.hypot(x, y) || 1;
  return [x / l, y / l];
}

/**
 * A moulding run along the wall from u0 to u1: the profile is (o, y) points
 * from its foot at the wall out and up and back to the wall, y relative to
 * `y`. Ends are square, or mitered by `m0`/`m1` (meters the end shifts per
 * meter out, + toward b) to meet a run round a corner; `caps` closes square ends.
 */
export function moulding(mb: MeshBuilder, w: Wall, u0: number, u1: number, y: number, profile: V2[], tag: Tag, m0 = 0, m1 = 0, caps = true): void {
  mb.tag = tag;
  const q = (u: number, yy: number, o: number) => w.p3(u, yy, o);
  for (let k = 0; k + 1 < profile.length; k++) {
    const [oa, ya] = profile[k];
    const [ob, yb] = profile[k + 1];
    if (Math.abs(oa - ob) < 1e-6 && Math.abs(ya - yb) < 1e-6) continue;
    // Normal in the (out, up) plane: the profile runs out and up, so the outside is to its right.
    const tn = Math.hypot(ob - oa, yb - ya);
    const no = (yb - ya) / tn;
    const ny = -(ob - oa) / tn;
    const n: V3 = [w.out[0] * no, ny, w.out[1] * no];
    const ua0 = u0 + m0 * oa;
    const ub0 = u0 + m0 * ob;
    const ua1 = u1 + m1 * oa;
    const ub1 = u1 + m1 * ob;
    mb.face([q(ua0, y + ya, oa), q(ua1, y + ya, oa), q(ub1, y + yb, ob), q(ub0, y + yb, ob)], n, [[w.s0 + ua0, y + ya + oa], [w.s0 + ua1, y + ya + oa], [w.s0 + ub1, y + yb + ob], [w.s0 + ub0, y + yb + ob]]);
  }
  if (!caps) return;
  const contour = profile.map(([o, yy]) => new Vector2(o, yy));
  const tris = ShapeUtils.triangulateShape(contour, []);
  for (const [u, m, sign] of [
    [u0, m0, -1],
    [u1, m1, 1],
  ] as const) {
    if (m !== 0) continue;
    const n: V3 = [w.dir[0] * sign, 0, w.dir[1] * sign];
    for (const [i, j, k] of tris) {
      const A = contour[i];
      const B = contour[j];
      const C = contour[k];
      mb.triangle(q(u, y + A.y, A.x), q(u, y + B.y, B.x), q(u, y + C.y, C.x), n, n, n, [A.x, y + A.y], [B.x, y + B.y], [C.x, y + C.y], n);
    }
  }
}

/** A sloping wall face whose bottom follows the ground in steps of `step` meters (the plinth meets the terrain). */
export function groundedWall(mb: MeshBuilder, w: Wall, u0: number, u1: number, ground: (u: number) => number, top: number, tag: Tag, holes: Opening[] = []): void {
  // One face from the lowest ground along it; the earth covers what is below.
  let low = Infinity;
  for (let u = u0; u <= u1 + 1e-6; u += Math.max((u1 - u0) / 12, 0.5)) low = Math.min(low, ground(Math.min(u, u1)));
  wallFace(mb, w, u0, u1, low - 0.6, top, holes, tag);
}

/** Points of a catenary-ish sag from a to b (n segments), dropping `sag` at the middle. */
export function sagLine(a: V3, b: V3, sag: number, n: number): V3[] {
  const out: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (b[2] - a[2]) * t]);
  }
  return out;
}
