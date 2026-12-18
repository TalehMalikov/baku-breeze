import { Group, LOD, Mesh, Object3D, ShapeUtils, Vector2 } from 'three';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { createGovernmentFlag } from './governmentFlag';
import { governmentMaterial, KIND, LEVEL, LOGGIA } from './governmentFacade';
import { MeshBuilder, offsetRing, pointedArch, ringArea, toV2, type V2, type V3 } from './meshBuilder';

/**
 * Government House (Hokumet Evi, 1936-1952, Lev Rudnev and V. Munts): a
 * U-shaped limestone block whose wings reach toward Azadliq Square, with a
 * square tower at each corner. Everything stands on a stone base two floors
 * high, with a floor-and-a-half arcade on it: round arches on clusters of
 * columns, all the way round the outside and along the courtyard's sides. Over
 * it the office floors rise to a cornice with a row of slender stone
 * pinnacles; the towers step back above the arcade and carry two tiers of
 * open loggias (pointed arches either side of a tall middle window under a
 * round arch, hexagonal windows in the corners), an attic of pointed blind
 * arches, a crest of little merlons and a finial on each corner. The courtyard
 * is a raised terrace behind a wall with two gates and a flight of steps, with
 * the flag on a pylon in the middle; tribune steps and low wings flank it.
 *
 * Sizes are measured from photos against the OSM footprint (about 104 x 68 m):
 * the towers' crest stands 51 m above the square, the office blocks' cornice
 * 42.6 m. The parts are laid out in the footprint's own frame: a along the
 * long side, b from the back toward the square.
 */

type Rect = [number, number, number, number]; // a0, b0, a1, b1
type Tag = [number, number, number, number];

const SIZE = { a: 104.2, b: 67.8 };
const STEP_RISE = 0.26;
const STEP_RUN = 0.32;

interface Tower {
  r: Rect;
  /** How far the tiers step back from the arcade's faces. */
  set: number;
  back: boolean;
}
const TOWERS: Tower[] = [
  { r: [0, 0, 19.5, 19.5], set: 1.5, back: true },
  { r: [84.7, 0, 104.2, 19.5], set: 1.5, back: true },
  { r: [0, 47.5, 21.5, 67.8], set: 1.8, back: false },
  { r: [82.7, 47.5, 104.2, 67.8], set: 1.8, back: false },
];
/** The office blocks: the back of the courtyard and the two wings, and their upper floors (which reach the towers' tiers). */
const BLOCKS: { r: Rect; upper: Rect }[] = [
  { r: [19.5, 4, 84.7, 19.5], upper: [18, 4, 86.2, 19.5] },
  { r: [3.5, 19.5, 18.5, 47.5], upper: [3.5, 18, 18.5, 49.3] },
  { r: [85.7, 19.5, 100.7, 47.5], upper: [85.7, 18, 100.7, 49.3] },
];
const TERRACE: Rect = [18.5, 19.5, 85.7, 67.8];
/** Lawns on the courtyard terrace (from OSM). */
const LAWNS: Rect[] = [
  [25, 33.4, 33, 51],
  [34.8, 33.2, 42.4, 50.9],
  [56.4, 32.8, 64.4, 50.7],
  [66.4, 32.8, 72.7, 50.8],
];
const MID = 52.1; // the courtyard's axis

/**
 * Temporary Formula 1 pit buildings and roofs on Azadliq Square, mapped in OSM
 * but standing only around the race: the square is drawn open, as it is most
 * of the year. Also the flag pylon, which is modeled here.
 */
export const GOVERNMENT_SQUARE_CLEARED = [
  1413599163, 1413599164, 1413599165, 1413599166, 1413599167, 1413599168, 1413599169, 1413599170, 822375068, 822375069, 286018691,
];

interface Frame {
  at: (a: number, b: number) => V2;
  angle: number;
  /** Unit vectors of the a and b axes in world x/z. */
  A: V2;
  B: V2;
}

/** The footprint's frame: a along its longest edge, b toward the open side of the U. */
function frameOf(ring: V2[]): Frame {
  let best = 0;
  let A: V2 = [1, 0];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len > best) {
      best = len;
      A = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
    }
  }
  let B: V2 = [-A[1], A[0]];
  const project = (dir: V2) => ring.map((p) => p[0] * dir[0] + p[1] * dir[1]);
  // The solid back block pulls the area's centroid behind the middle of the box.
  const centroidB = () => {
    let area = 0;
    let cb = 0;
    const bs = project(B);
    const as = project(A);
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const cross = as[i] * bs[j] - as[j] * bs[i];
      area += cross;
      cb += (bs[i] + bs[j]) * cross;
    }
    return cb / (3 * area);
  };
  let bs = project(B);
  if (centroidB() > (Math.min(...bs) + Math.max(...bs)) / 2) B = [-B[0], -B[1]];
  bs = project(B);
  const as = project(A);
  const minA = Math.min(...as);
  const minB = Math.min(...bs);
  const sa = (Math.max(...as) - minA) / SIZE.a;
  const sb = (Math.max(...bs) - minB) / SIZE.b;
  const ox = A[0] * minA + B[0] * minB;
  const oz = A[1] * minA + B[1] * minB;
  return {
    at: (a, b) => [ox + A[0] * a * sa + B[0] * b * sb, oz + A[1] * a * sa + B[1] * b * sb],
    angle: Math.atan2(A[1], A[0]),
    A,
    B,
  };
}

/** A rectangle's corners in world space, counterclockwise in x/z (so its walls face out). */
function corners(f: Frame, r: Rect): V2[] {
  const ring = [f.at(r[0], r[1]), f.at(r[2], r[1]), f.at(r[2], r[3]), f.at(r[0], r[3])];
  if (ringArea(ring) < 0) ring.reverse();
  return ring;
}

function insideRect(r: Rect, a: number, b: number): boolean {
  return a > r[0] && a < r[2] && b > r[1] && b < r[3];
}

/** A wall face: from p along dir for L meters, facing n (outward). Its middle in frame coordinates too. */
interface Face {
  p: V2;
  dir: V2;
  n: V2;
  L: number;
  mid: [number, number];
  /** Frame direction it faces, as a unit step in (a, b). */
  out: [number, number];
}

/** The four faces of a frame rectangle, each facing out. */
function facesOf(f: Frame, r: Rect): Face[] {
  const [a0, b0, a1, b1] = r;
  return [
    faceAt(f, [a0, b0], [a1, b0], [0, -1]),
    faceAt(f, [a1, b0], [a1, b1], [1, 0]),
    faceAt(f, [a1, b1], [a0, b1], [0, 1]),
    faceAt(f, [a0, b1], [a0, b0], [-1, 0]),
  ];
}

/** A face between two frame points, turned to face the frame direction `out`. */
function faceAt(f: Frame, s: [number, number], e: [number, number], out: [number, number]): Face {
  let p = f.at(s[0], s[1]);
  let q = f.at(e[0], e[1]);
  const want: V2 = [f.A[0] * out[0] + f.B[0] * out[1], f.A[1] * out[0] + f.B[1] * out[1]];
  let L = Math.hypot(q[0] - p[0], q[1] - p[1]);
  let dir: V2 = [(q[0] - p[0]) / L, (q[1] - p[1]) / L];
  let n: V2 = [dir[1], -dir[0]];
  if (n[0] * want[0] + n[1] * want[1] < 0) {
    [p, q] = [q, p];
    dir = [-dir[0], -dir[1]];
    n = [-n[0], -n[1]];
  }
  L = Math.hypot(q[0] - p[0], q[1] - p[1]);
  return { p, dir, n, L, mid: [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], out };
}

/** Whether something else covers a face: a point just outside its middle lies in one of `rects`. */
function covered(face: Face, rects: Rect[], self: Rect): boolean {
  const a = face.mid[0] + face.out[0] * 1.2;
  const b = face.mid[1] + face.out[1] * 1.2;
  return rects.some((r) => r !== self && insideRect(r, a, b));
}

/** A point `u` along a face and `o` out from it. */
function along(face: Face, u: number, o = 0): V2 {
  return [face.p[0] + face.dir[0] * u + face.n[0] * o, face.p[1] + face.dir[1] * u + face.n[1] * o];
}

/** A plain wall over a whole face. */
function faceWall(b: MeshBuilder, face: Face, y0: number, y1: number, tag: Tag): void {
  const q = along(face, face.L);
  b.tag = tag;
  b.wall(face.p[0], face.p[1], q[0], q[1], y0, y1, y0, y1);
}

/** A box standing against a face: u0..u1 along it, o0..o1 out from it; the front gets its own tag. */
function slab(
  b: MeshBuilder,
  face: Face,
  u0: number,
  u1: number,
  o0: number,
  o1: number,
  y0: number,
  y1: number,
  front: Tag,
  rest: Tag,
  top: Tag = rest,
  back = false,
): void {
  const a = along(face, u0, o1);
  const c = along(face, u1, o1);
  const a0 = along(face, u0, o0);
  const c0 = along(face, u1, o0);
  b.tag = front;
  b.wall(a[0], a[1], c[0], c[1], y0, y1, y0, y1, u0);
  b.tag = rest;
  b.wall(c[0], c[1], c0[0], c0[1], y0, y1, y0, y1);
  b.wall(a0[0], a0[1], a[0], a[1], y0, y1, y0, y1);
  if (back) b.wall(c0[0], c0[1], a0[0], a0[1], y0, y1, y0, y1);
  b.tag = top;
  b.cap([a0, c0, c, a], y1, true);
}

/** A band around a ring: walls on its outer edge and caps above and below (a cornice or a ledge). */
function band(b: MeshBuilder, ring: V2[], out: number, y0: number, y1: number, tag: Tag): void {
  const outer = offsetRing(ring, out);
  b.tag = tag;
  b.prism(outer, y0, y1);
  b.cap(outer, y1, true, [ring]);
  b.cap(outer, y0, false, [ring]);
}

/** An opening cut up from the bottom of a wall: u0..u1 along it, springing and rise above hb; flat-topped if `flat`. */
interface Opening {
  u0: number;
  u1: number;
  spring: number;
  rise: number;
  depth: number;
  type: number;
  flat?: boolean;
}

/** A wall over a face from hb to ht with openings cut up from its bottom. */
function openingWall(b: MeshBuilder, face: Face, hb: number, ht: number, ops: Opening[], tag: Tag): void {
  const eps = 1e-3;
  const contour: Vector2[] = [];
  let u = 0;
  for (const o of ops) {
    if (o.u0 > u + eps) contour.push(new Vector2(u, hb), new Vector2(o.u0, hb));
    contour.push(new Vector2(o.u0, hb + o.spring));
    if (!o.flat) {
      for (const [au, av] of pointedArch(o.u1 - o.u0, o.rise, 14).slice(1, -1)) {
        contour.push(new Vector2((o.u0 + o.u1) / 2 + au, hb + o.spring + av));
      }
    }
    contour.push(new Vector2(o.u1, hb + o.spring));
    u = o.u1;
  }
  if (face.L > u + eps) contour.push(new Vector2(u, hb), new Vector2(face.L, hb));
  contour.push(new Vector2(face.L, ht), new Vector2(0, ht));
  const to3 = (v: Vector2): V3 => {
    const [x, z] = along(face, v.x);
    return [x, v.y, z];
  };
  const n: V3 = [face.n[0], 0, face.n[1]];
  b.tag = tag;
  for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
    const p = contour[i];
    const q = contour[j];
    const r = contour[k];
    b.triangle(to3(p), to3(q), to3(r), n, n, n, [p.x, p.y], [q.x, q.y], [r.x, r.y], n);
  }
}

/** The inside of an opening: jambs, head, floor and its back wall (`hb` in world height, `level` above the square). */
function openingInside(b: MeshBuilder, face: Face, hb: number, level: number, o: Opening): void {
  const d = o.depth;
  const out = (u: number, y: number): V3 => {
    const [x, z] = along(face, u);
    return [x, y, z];
  };
  const inn = (u: number, y: number): V3 => {
    const [x, z] = along(face, u, -d);
    return [x, y, z];
  };
  const dir: V3 = [face.dir[0], 0, face.dir[1]];
  const ys = hb + o.spring;
  b.tag = [KIND.reveal, 0, 0, 0];
  b.face([out(o.u0, hb), inn(o.u0, hb), inn(o.u0, ys), out(o.u0, ys)], dir, [[0, hb], [d, hb], [d, ys], [0, ys]]);
  b.face([out(o.u1, hb), inn(o.u1, hb), inn(o.u1, ys), out(o.u1, ys)], [-dir[0], 0, -dir[2]], [[0, hb], [d, hb], [d, ys], [0, ys]]);
  b.face([out(o.u0, hb), out(o.u1, hb), inn(o.u1, hb), inn(o.u0, hb)], [0, 1, 0], [[o.u0, 0], [o.u1, 0], [o.u1, d], [o.u0, d]]);
  if (o.flat) {
    b.face([out(o.u0, ys), out(o.u1, ys), inn(o.u1, ys), inn(o.u0, ys)], [0, -1, 0], [[o.u0, 0], [o.u1, 0], [o.u1, d], [o.u0, d]]);
  } else {
    const curve = pointedArch(o.u1 - o.u0, o.rise, 14);
    const mid = (o.u0 + o.u1) / 2;
    for (let m = 0; m + 1 < curve.length; m++) {
      const [u0, v0] = curve[m];
      const [u1, v1] = curve[m + 1];
      const nu = v1 - v0;
      const nv = -(u1 - u0);
      const l = Math.hypot(nu, nv) || 1;
      const ext = Math.hypot(u1 - u0, v1 - v0);
      b.face(
        [out(mid + u0, ys + v0), out(mid + u1, ys + v1), inn(mid + u1, ys + v1), inn(mid + u0, ys + v0)],
        [(dir[0] * nu) / l, nv / l, (dir[2] * nu) / l],
        [[0, 0], [ext, 0], [ext, d], [0, d]],
      );
    }
  }
  const hw = (o.u1 - o.u0) / 2 + 0.3;
  const c = (o.u0 + o.u1) / 2;
  const A = inn(c - hw, 0);
  const B = inn(c + hw, 0);
  const top = ys + (o.flat ? 0 : o.rise) + 0.3;
  b.tag = [KIND.loggia, o.u1 - o.u0, level, o.type];
  b.wall(A[0], A[2], B[0], B[2], hb, top, hb, top, -hw);
}

/** A column of `height` from y: base, slender shaft, a flaring bell capital and an abacus. */
function column(b: MeshBuilder, x: number, z: number, y: number, height: number, r: number): void {
  const cap = Math.min(1.0, height * 0.14);
  b.lathe(
    x,
    z,
    [
      { r: r * 1.5, y },
      { r: r * 1.5, y: y + 0.32 },
      { r: r * 1.25, y: y + 0.45 },
      { r: r, y: y + 0.58 },
      { r: r * 0.88, y: y + height - cap - 0.3 },
      { r: r * 1.0, y: y + height - cap - 0.22 },
      { r: r * 0.9, y: y + height - cap - 0.12 },
      { r: r * 1.15, y: y + height - cap * 0.6 },
      { r: r * 1.65, y: y + height - 0.3 },
      { r: r * 1.8, y: y + height - 0.3 },
      { r: r * 1.8, y: y + height },
      { r: 0, y: y + height },
    ],
    8,
  );
}

/** A box in the frame from y0 to y1, its side facing the square tagged apart. */
function frameBox(b: MeshBuilder, f: Frame, r: Rect, y0: number, y1: number, tags: { front: Tag; sides: Tag; top: Tag }): void {
  for (const face of facesOf(f, r)) {
    faceWall(b, face, y0, y1, face.out[1] > 0.5 ? [tags.front[0], face.L, tags.front[2], tags.front[3]] : tags.sides);
  }
  b.tag = tags.top;
  b.cap(corners(f, r), y1, true);
}

/** Steps down from `top` at frame line b = b0 toward +b (or -b), each STEP_RUN deep, over a0..a1. */
function steps(b: MeshBuilder, f: Frame, a0: number, a1: number, b0: number, top: number, yb: number, y0: number, rise = STEP_RISE, run = STEP_RUN, dirB = 1): void {
  const n = Math.round(top / rise);
  for (let k = 0; k + 1 < n; k++) {
    const s0 = b0 + dirB * k * run;
    const s1 = b0 + dirB * (k + 1) * run;
    const face = faceAt(f, [a0, s1], [a1, s1], [0, dirB]);
    const y1 = y0 + top - (k + 1) * rise;
    slab(b, face, 0, face.L, -(Math.abs(s1 - s0) + 0.02), 0, yb, y1, [KIND.trim, 0, 0, 0], [KIND.trim, 0, 0, 0], [KIND.paving, 0, 0, 0]);
  }
}

export function createGovernmentHouse(data: { ring: number[] }, terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const ring = toV2(data.ring);
  const f = frameOf(ring);
  const ground = terrain.minHeightUnder(data.ring);
  // The square in front sets the level of the terrace and the steps.
  const front = f.at(MID, SIZE.b + 12);
  const y0 = Math.min(terrain.heightAt(front[0], front[1]), ground + 2);
  const yb = Math.min(ground, y0) - 1.5;
  const Y = (level: number) => y0 + level;
  const main = new MeshBuilder();
  const detail = new MeshBuilder();
  main.floodlit = detail.floodlit = false; // lit by the facade shader instead
  main.ground = detail.ground = y0;

  const allLow = [...TOWERS.map((t) => t.r), ...BLOCKS.map((k) => k.r)];
  const upperOf = (t: Tower): Rect => [t.r[0] + t.set, t.r[1] + t.set, t.r[2] - t.set, t.r[3] - t.set];
  const allHigh = [...TOWERS.map(upperOf), ...BLOCKS.map((k) => k.upper)];
  const facesCourtyard = (face: Face) => insideRect(TERRACE, face.mid[0] + face.out[0] * 1.2, face.mid[1] + face.out[1] * 1.2);
  const bottomOf = (face: Face) => (facesCourtyard(face) ? Y(LEVEL.terrace) - 0.05 : yb);
  const plain: Tag = [KIND.trim, 0, 0, 0];

  /** One tier of a tower's face: pointed loggias either side of the tall middle window, pilasters, a balustrade on the upper one. */
  const tier = (m: MeshBuilder, d: MeshBuilder, face: Face, type: 1 | 2, base: number, top: number): void => {
    const L = face.L;
    const ops: Opening[] = [];
    const narrow = (c: number, w: number, spring: number, rise: number, depth: number) =>
      ops.push({ u0: c - w / 2, u1: c + w / 2, spring, rise, depth, type: LOGGIA.narrow });
    if (type === 1) {
      narrow(3.4, 2.6, 4.7, 1.55, 1.8);
    } else {
      narrow(1.95, 1.55, 4.9, 1.0, 1.6);
      narrow(5.0, 1.55, 4.9, 1.0, 1.6);
    }
    const mirrored = ops.map((o) => ({ ...o, u0: L - o.u1, u1: L - o.u0 }));
    ops.push({ u0: L / 2 - 1.45, u1: L / 2 + 1.45, spring: 6.4, rise: 0, depth: 0.45, type: LOGGIA.middle, flat: true });
    ops.push(...mirrored);
    ops.sort((p, q) => p.u0 - q.u0);
    openingWall(m, face, Y(base), Y(top), ops, [KIND.tier, L, base, type]);
    for (const o of ops) openingInside(m, face, Y(base), base, o);
    // Pilasters with capitals beside every opening and at the corners.
    const at = [0.32, L - 0.32];
    for (const o of ops) at.push(o.u0 - 0.27, o.u1 + 0.27);
    for (const u of at) {
      slab(m, face, u - 0.22, u + 0.22, 0, 0.2, Y(base), Y(base + 6.4), [KIND.column, 0, base, 0], [KIND.column, 0, base, 0]);
      slab(m, face, u - 0.31, u + 0.31, 0, 0.32, Y(base + 6.4), Y(base + 6.9), plain, plain);
    }
    if (type === 2) {
      slab(d, face, 0.55, L - 0.55, 0, 0.22, Y(base), Y(base + 0.95), [KIND.balustrade, L, base, 0], plain, plain);
    }
  };

  // --- The towers: base, arcade, two tiers of loggias, attic and crest.
  for (const t of TOWERS) {
    const up = upperOf(t);
    for (const face of facesOf(f, t.r)) {
      faceWall(main, face, bottomOf(face), Y(LEVEL.podium), [KIND.podium, face.L, 0, 0]);
      if (covered(face, allLow, t.r)) {
        faceWall(main, face, Y(LEVEL.podium), Y(LEVEL.arcadeTop), plain);
        continue;
      }
      // The arcade: three round arches on clusters of columns.
      const w = Math.min(4.75, (face.L - 4 * 1.75) / 3);
      const pier = (face.L - 3 * w) / 4;
      const ops: Opening[] = [0, 1, 2].map((k) => ({ u0: pier + k * (w + pier), u1: pier + k * (w + pier) + w, spring: 7.4, rise: w / 2, depth: 3, type: LOGGIA.arcade }));
      openingWall(main, face, Y(LEVEL.podium), Y(LEVEL.arcadeTop), ops, plain);
      for (const o of ops) openingInside(main, face, Y(LEVEL.podium), LEVEL.podium, o);
      detail.tag = [KIND.column, 0, LEVEL.podium, 0];
      for (let k = 0; k <= 3; k++) {
        const c = pier / 2 + k * (w + pier);
        for (const s of [-0.62, 0, 0.62]) {
          const u = Math.min(Math.max(c + s, 0.42), face.L - 0.42);
          const [x, z] = along(face, u, 0.34);
          column(detail, x, z, Y(LEVEL.podium), 7.4, 0.24);
        }
      }
    }
    const low = corners(f, t.r);
    band(main, low, 0.35, Y(LEVEL.podium) - 0.45, Y(LEVEL.podium), plain);
    band(main, low, 0.8, Y(LEVEL.arcadeTop), Y(LEVEL.cornice), [KIND.cornice, 0, LEVEL.arcadeTop, LEVEL.cornice]);
    main.tag = [KIND.roof, 0, 0, 0];
    main.cap(low, Y(LEVEL.cornice), true);

    // The tiers, stepped back.
    const high = corners(f, up);
    for (const face of facesOf(f, up)) {
      if (covered(face, allHigh, up)) {
        faceWall(main, face, Y(LEVEL.cornice), Y(LEVEL.tier2Top), [KIND.tier, face.L, LEVEL.cornice, 0]);
      } else {
        tier(main, detail, face, 1, LEVEL.cornice, LEVEL.tier1Top);
        faceWall(main, face, Y(LEVEL.tier1Top), Y(LEVEL.tier2), plain);
        tier(main, detail, face, 2, LEVEL.tier2, LEVEL.tier2Top);
      }
      faceWall(main, face, Y(LEVEL.tier2Top), Y(LEVEL.attic), plain);
      faceWall(main, face, Y(LEVEL.attic), Y(LEVEL.atticTop), [KIND.attic, face.L, LEVEL.attic, 0]);
      // The crest: little stepped merlons with balls.
      const count = Math.max(Math.round(face.L / 1.35), 4);
      detail.tag = [KIND.crown, 0, 0, 0];
      for (let k = 1; k < count; k++) {
        const [x, z] = along(face, (k * face.L) / count, -0.28);
        detail.lathe(
          x,
          z,
          [
            { r: 0.32, y: Y(LEVEL.atticTop) + 0.2 },
            { r: 0.32, y: Y(LEVEL.atticTop) + 0.32 },
            { r: 0.12, y: Y(LEVEL.atticTop) + 0.72 },
            { r: 0.06, y: Y(LEVEL.atticTop) + 0.76 },
            { r: 0.14, y: Y(LEVEL.atticTop) + 0.88 },
            { r: 0.12, y: Y(LEVEL.atticTop) + 0.98 },
            { r: 0, y: Y(LEVEL.atticTop) + 1.06 },
          ],
          4,
          { faceted: true, phase: Math.PI / 4 + f.angle },
        );
      }
    }
    band(main, high, 0.32, Y(LEVEL.cornice) + 6.9, Y(LEVEL.cornice) + 7.6, plain);
    band(main, high, 0.45, Y(LEVEL.tier1Top), Y(LEVEL.tier2), plain);
    band(main, high, 0.32, Y(LEVEL.tier2) + 6.9, Y(LEVEL.tier2) + 7.6, plain);
    band(main, high, 0.75, Y(LEVEL.tier2Top), Y(LEVEL.attic), [KIND.cornice, 0, LEVEL.tier2Top, LEVEL.attic]);
    band(main, high, 0.18, Y(LEVEL.atticTop) - 0.05, Y(LEVEL.atticTop) + 0.2, plain);
    main.tag = [KIND.roof, 0, 0, 0];
    main.cap(high, Y(LEVEL.atticTop) + 0.2, true);
    // Corner pedestals with a melon-shaped ball and a slender spike.
    const cx = high.reduce((s, q) => s + q[0], 0) / 4;
    const cz = high.reduce((s, q) => s + q[1], 0) / 4;
    for (const p of high) {
      const d = Math.hypot(cx - p[0], cz - p[1]);
      const x = p[0] + ((cx - p[0]) / d) * 0.75;
      const z = p[1] + ((cz - p[1]) / d) * 0.75;
      const y = Y(LEVEL.atticTop) + 0.2;
      main.tag = [KIND.crown, 0, 0, 0];
      main.box(x, z, y, y + 1.3, 1.15, 1.15, f.angle);
      detail.tag = [KIND.crown, 0, 0, 0];
      detail.lathe(x, z, [{ r: 0.68, y: y + 1.3 }, { r: 0.68, y: y + 1.45 }, { r: 0.3, y: y + 1.5 }, { r: 0.5, y: y + 1.68 }, { r: 0.6, y: y + 1.98 }, { r: 0.52, y: y + 2.32 }, { r: 0.28, y: y + 2.52 }, { r: 0.2, y: y + 2.6 }], 10);
      detail.lathe(x, z, [{ r: 0.22, y: y + 2.6 }, { r: 0.16, y: y + 5.2 }, { r: 0, y: y + 6.1 }], 4, { faceted: true, phase: Math.PI / 4 + f.angle });
    }
    if (t.back) {
      // A green glass pyramid over the stair.
      detail.tag = [KIND.green, 0, 0, 0];
      detail.lathe(cx, cz, [{ r: 2.1, y: Y(LEVEL.atticTop) + 0.2 }, { r: 2.1, y: Y(LEVEL.atticTop) + 0.9 }, { r: 0, y: Y(LEVEL.atticTop) + 3.4 }], 8, { faceted: true, phase: Math.PI / 8 + f.angle });
    }
  }

  // --- The office blocks: base, arcade (or the courtyard front's tall windows), office floors and pinnacles.
  for (const k of BLOCKS) {
    for (const face of facesOf(f, k.r)) {
      if (covered(face, allLow, k.r)) continue;
      const arches = Math.max(Math.round(face.L / 6), 2);
      const P = face.L / arches;
      faceWall(main, face, bottomOf(face), Y(LEVEL.podium), [KIND.podium, face.L, 1, P]);
      if (facesCourtyard(face) && face.out[1] > 0.5) {
        // The back of the courtyard: no arcade, two floors of windows, the upper ones round-headed.
        faceWall(main, face, Y(LEVEL.podium), Y(LEVEL.arcadeTop), [KIND.court, 0, P / 2, arches * 2]);
        continue;
      }
      const w = P - 1.9;
      const ops: Opening[] = [];
      for (let m = 0; m < arches; m++) ops.push({ u0: m * P + 0.95, u1: (m + 1) * P - 0.95, spring: 7.0, rise: w / 2, depth: 3, type: LOGGIA.gallery });
      openingWall(main, face, Y(LEVEL.podium), Y(LEVEL.arcadeTop), ops, plain);
      for (const o of ops) openingInside(main, face, Y(LEVEL.podium), LEVEL.podium, o);
      detail.tag = [KIND.column, 0, LEVEL.podium, 0];
      for (let m = 0; m <= arches; m++) {
        for (const s of [-0.42, 0.42]) {
          const u = Math.min(Math.max(m * P + s, 0.4), face.L - 0.4);
          const [x, z] = along(face, u, 0.32);
          column(detail, x, z, Y(LEVEL.podium), 7.0, 0.22);
        }
      }
    }
    const low = corners(f, k.r);
    band(main, low, 0.35, Y(LEVEL.podium) - 0.45, Y(LEVEL.podium), plain);
    band(main, low, 0.8, Y(LEVEL.arcadeTop), Y(LEVEL.cornice), [KIND.cornice, 0, LEVEL.arcadeTop, LEVEL.cornice]);

    // The office floors, the cornice, a low parapet and the row of pinnacles.
    const high = corners(f, k.upper);
    for (const face of facesOf(f, k.upper)) {
      if (covered(face, allHigh, k.upper)) continue;
      // Line the bays up with the arches below (both are centered on the same middle).
      const span = face.out[0] !== 0 ? k.r[3] - k.r[1] : k.r[2] - k.r[0];
      const bays = Math.max(Math.round(span / 6), 2) * 2;
      const pitch = span / bays;
      const s0 = (face.L - bays * pitch) / 2;
      faceWall(main, face, Y(LEVEL.cornice), Y(LEVEL.blockCornice), [KIND.block, s0, pitch, bays]);
      detail.tag = [KIND.crown, 0, 0, 0];
      for (let m = 0; m <= bays * 2; m++) {
        const [x, z] = along(face, s0 + (m * pitch) / 2, 0.28);
        detail.lathe(
          x,
          z,
          [
            { r: 0.36, y: Y(LEVEL.parapet) },
            { r: 0.36, y: Y(LEVEL.parapet) + 0.1 },
            { r: 0.13, y: Y(LEVEL.parapet) + 0.52 },
            { r: 0.11, y: Y(LEVEL.parapet) + 2.15 },
            { r: 0, y: Y(LEVEL.parapet) + 2.65 },
          ],
          4,
          { faceted: true, phase: Math.PI / 4 + f.angle },
        );
      }
    }
    band(main, high, 0.55, Y(LEVEL.blockCornice), Y(LEVEL.blockTop), [KIND.cornice, 0, LEVEL.blockCornice, LEVEL.blockTop]);
    // The parapet: a low wall with its inside face, so the roof doesn't show through it from above.
    const outer = offsetRing(high, 0.42);
    const inner = offsetRing(high, 0.08);
    main.tag = plain;
    main.prism(outer, Y(LEVEL.blockTop), Y(LEVEL.parapet));
    main.prism([...inner].reverse(), Y(LEVEL.blockTop), Y(LEVEL.parapet));
    main.cap(outer, Y(LEVEL.parapet), true, [inner]);
    main.tag = [KIND.roof, 0, 0, 0];
    main.cap(high, Y(LEVEL.blockTop), true);
  }

  // --- The courtyard terrace, its wall and gates, the steps and the flag pylon.
  main.tag = [KIND.paving, 0, 0, 0];
  main.cap(corners(f, TERRACE), Y(LEVEL.terrace), true);
  for (const r of LAWNS) {
    for (const face of facesOf(f, r)) faceWall(main, face, Y(LEVEL.terrace), Y(LEVEL.terrace) + 0.12, plain);
    main.tag = [KIND.lawn, 0, 0, 0];
    main.cap(corners(f, r), Y(LEVEL.terrace) + 0.12, true);
  }
  const wallFace = faceAt(f, [TOWERS[2].r[2], SIZE.b], [TOWERS[3].r[0], SIZE.b], [0, 1]);
  faceWall(main, wallFace, yb, Y(LEVEL.terrace + 1), [KIND.terrace, wallFace.L, 0, 0]);
  {
    // The parapet's inside face and its top.
    const pa = along(wallFace, 0, -0.45);
    const pb = along(wallFace, wallFace.L, -0.45);
    main.tag = plain;
    main.wall(pb[0], pb[1], pa[0], pa[1], Y(LEVEL.terrace), Y(LEVEL.terrace + 1), Y(LEVEL.terrace), Y(LEVEL.terrace + 1));
    main.cap([wallFace.p, along(wallFace, wallFace.L), pb, pa], Y(LEVEL.terrace + 1), true);
  }
  slab(main, wallFace, -0.1, wallFace.L + 0.1, 0, 0.12, Y(LEVEL.terrace + 0.85), Y(LEVEL.terrace + 1.05), plain, plain);
  // The frieze under the terrace's edge stands out a little from the wall.
  slab(main, wallFace, 0, wallFace.L, 0, 0.16, Y(7.55), Y(8.12), [KIND.terrace, wallFace.L, 0, 0], plain);
  // A landing along the wall, the broad flight down to the square, and the platform under the pylon.
  const gateEnd = TOWERS[2].r[2] + 6.9;
  const gateEnd2 = TOWERS[3].r[0] - 6.9;
  const landing = faceAt(f, [gateEnd, SIZE.b + 2], [gateEnd2, SIZE.b + 2], [0, 1]);
  slab(main, landing, 0, landing.L, -2.02, 0, yb, Y(LEVEL.steps), [KIND.trim, 0, 0, 0], plain, [KIND.paving, 0, 0, 0]);
  steps(main, f, gateEnd, gateEnd2, SIZE.b + 2, LEVEL.steps, yb, y0);
  const platform: Rect = [MID - 10.5, SIZE.b - 2, MID + 10.5, SIZE.b + 7.2];
  frameBox(main, f, platform, yb, Y(LEVEL.platform), { front: [KIND.pavilion, 0, 2, 0], sides: [KIND.pavilion, 0, 0, 0], top: [KIND.paving, 0, 0, 0] });
  // Short flights up from the landing to the platform, either side.
  for (const side of [-1, 1]) {
    const rise = (LEVEL.platform - LEVEL.steps) / 6;
    for (let k = 0; k < 5; k++) {
      const a = MID + side * (10.5 + (k + 1) * 0.33);
      const face = faceAt(f, [a, SIZE.b], [a, SIZE.b + 2], [side, 0]);
      slab(main, face, 0, face.L, -0.35, 0, Y(LEVEL.steps), Y(LEVEL.platform - (k + 1) * rise), plain, plain, [KIND.paving, 0, 0, 0]);
    }
  }
  // The pylon: its shaft with the emblem, a cornice, the pedestal of the flagpole, and two wings behind the wall.
  const shaft: Rect = [MID - 5.1, SIZE.b - 1.8, MID + 5.1, SIZE.b + 4.2];
  frameBox(main, f, shaft, Y(LEVEL.platform), Y(11.8), { front: [KIND.pylon, 0, LEVEL.platform, 0], sides: plain, top: [KIND.roof, 0, 0, 0] });
  band(main, corners(f, shaft), 0.35, Y(11.6), Y(12.3), [KIND.cornice, 0, 11.6, 12.3]);
  {
    // Two pilasters with louvred panels stand out from the shaft either side of the emblem.
    const face = faceAt(f, [shaft[0], shaft[3]], [shaft[2], shaft[3]], [0, 1]);
    for (const c of [face.L / 2 - 3.75, face.L / 2 + 3.75]) {
      slab(main, face, c - 0.9, c + 0.9, 0, 0.3, Y(LEVEL.platform), Y(11.6), [KIND.pylon, face.L, LEVEL.platform, 0], plain);
    }
  }
  const pedestal: Rect = [MID - 2.1, SIZE.b - 0.4, MID + 2.1, SIZE.b + 2.8];
  frameBox(main, f, pedestal, Y(12.3), Y(15.8), { front: plain, sides: plain, top: plain });
  band(main, corners(f, pedestal), 0.2, Y(15.6), Y(16.1), plain);
  main.tag = plain;
  main.cap(corners(f, pedestal), Y(16.1), true);
  for (const side of [-1, 1]) {
    const a0 = MID + side * 5.1;
    const a1 = MID + side * 8.9;
    frameBox(main, f, [Math.min(a0, a1), SIZE.b - 5.3, Math.max(a0, a1), SIZE.b - 0.8], Y(LEVEL.terrace), Y(12.0), {
      front: [KIND.pavilion, 0, 0, 0],
      sides: plain,
      top: plain,
    });
  }

  // --- In front of the towers: a lower base with tribune steps, and a low wing beside each.
  const lowParts: Rect[] = [];
  for (const t of TOWERS.filter((t) => !t.back)) {
    const outerSide = t.r[0] < MID ? -1 : 1;
    const wing: Rect = outerSide < 0 ? [t.r[0] - 16, 56, t.r[0], SIZE.b + 3.5] : [t.r[2], 56, t.r[2] + 16, SIZE.b + 3.5];
    const strip: Rect = [t.r[0], SIZE.b, t.r[2], SIZE.b + 3.5];
    lowParts.push(wing, strip);
    for (const r of [wing, strip]) {
      for (const face of facesOf(f, r)) {
        if (covered(face, [t.r, wing, strip], r)) continue;
        const openings = r === wing && (face.out[1] > 0.5 || face.out[0] === outerSide);
        faceWall(main, face, yb, Y(LEVEL.lowPodium), [KIND.pavilion, face.L, openings ? 1 : 0, 0]);
      }
      const c = corners(f, r);
      band(main, c, 0.15, Y(LEVEL.lowPodium) - 0.22, Y(LEVEL.lowPodium), plain);
      main.tag = [KIND.paving, 0, 0, 0];
      main.cap(c, Y(LEVEL.lowPodium), true);
    }
    steps(main, f, t.r[0] + 0.6, t.r[2] - 0.6, SIZE.b + 3.5, 2.8, yb, y0, 0.35, 0.45);
  }

  // --- Collision: the building, the low wings and the tribune, the steps and the platform.
  const footprints: Footprint[] = [footprintFromRing(ring)];
  for (const r of [...lowParts, [gateEnd, SIZE.b, gateEnd2, SIZE.b + 2 + 10 * STEP_RUN] as Rect, platform]) footprints.push(footprintFromRing(corners(f, r)));
  for (const t of TOWERS.filter((t) => !t.back)) footprints.push(footprintFromRing(corners(f, [t.r[0], SIZE.b + 3.5, t.r[2], SIZE.b + 3.5 + 8 * 0.45])));

  const material = governmentMaterial(y0);
  const group = new Group();
  group.name = 'government-house';
  const mesh = new Mesh(main.build(), material);
  mesh.name = 'government-house';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  // Columns, merlons, finials and pinnacles: only within a few hundred meters, where they are more than a pixel or two.
  const [cx, cz] = f.at(MID, SIZE.b / 2);
  const lod = new LOD();
  lod.name = 'government-house-detail';
  lod.position.set(cx, y0 + 25, cz);
  const near = new Mesh(detail.build(), material);
  near.name = 'government-house-ornament';
  near.position.set(-cx, -(y0 + 25), -cz);
  near.castShadow = true;
  near.receiveShadow = true;
  const holder = new Object3D();
  holder.add(near);
  lod.addLevel(holder, 0);
  lod.addLevel(new Object3D(), 520);
  group.add(lod);
  group.add(createGovernmentFlag(f.at(MID, SIZE.b + 1.2), Y(16.1), f.A, f.B));
  return { group, footprints };
}
