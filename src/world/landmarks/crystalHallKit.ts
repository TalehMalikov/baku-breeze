import { BufferGeometry, Color, Float32BufferAttribute } from 'three';
import { orientedBox } from './towerKit';
import type { V2, V3 } from './meshBuilder';

/**
 * Geometry helpers for Baku Crystal Hall: the hall's plan (a rounded rectangle
 * fitted to its OSM outline, walked by distance along it) and a builder for
 * the one mesh the whole hall is drawn with.
 */

/** What a triangle is made of, for the hall's material (crystalHallMaterial.ts). */
export const KIND = { solid: 0, membrane: 1, glass: 2, lamp: 3, louvre: 4 } as const;

/**
 * The hall's plan: a rounded rectangle, `a` by `b` meters from its middle to
 * its sides with corners of radius `r`. Points are found by distance `s` along
 * the outline (from the middle of its north side, clockwise seen from above)
 * and `d` meters in from it.
 */
export class HallPlan {
  readonly center: V2;
  /** Unit vectors in x/z along the long axis (u) and across it (v, pointing south of the long axis). */
  readonly u: V2;
  readonly v: V2;
  readonly a: number;
  readonly b: number;
  readonly r: number;
  readonly perimeter: number;
  private readonly segs: { len: number; at: (t: number) => [number, number, number, number] }[];

  constructor(ring: V2[]) {
    const box = orientedBox(ring);
    this.center = box.center;
    // Long axis pointing east (+x), so that v (across) points south and s runs clockwise from the north side.
    const ax: V2 = box.axis[0] >= 0 ? box.axis : [-box.axis[0], -box.axis[1]];
    this.u = ax;
    this.v = [-ax[1], ax[0]];
    this.a = box.half[0];
    this.b = box.half[1];
    // The corner radius that fits the outline best.
    let best = Infinity;
    let bestR = 20;
    for (let r = 4; r < Math.min(this.a, this.b) - 1; r += 0.5) {
      let err = 0;
      for (const p of ring) err += this.distance(p, r) ** 2;
      if (err < best) {
        best = err;
        bestR = r;
      }
    }
    this.r = bestR;
    const { a, b, r } = this;
    const ap = a - r;
    const bp = b - r;
    // Local (lu, lv, nu, nv): a point and its outward normal. lv < 0 is north.
    const arc = (cu: number, cv: number, t0: number) => (t: number): [number, number, number, number] => {
      const th = t0 + t / r;
      return [cu + r * Math.cos(th), cv + r * Math.sin(th), Math.cos(th), Math.sin(th)];
    };
    const q = (Math.PI / 2) * r;
    this.segs = [
      { len: ap, at: (t) => [t, -b, 0, -1] },
      { len: q, at: arc(ap, -bp, -Math.PI / 2) },
      { len: 2 * bp, at: (t) => [a, -bp + t, 1, 0] },
      { len: q, at: arc(ap, bp, 0) },
      { len: 2 * ap, at: (t) => [ap - t, b, 0, 1] },
      { len: q, at: arc(-ap, bp, Math.PI / 2) },
      { len: 2 * bp, at: (t) => [-a, bp - t, -1, 0] },
      { len: q, at: arc(-ap, -bp, Math.PI) },
      { len: ap, at: (t) => [-ap + t, -b, 0, -1] },
    ];
    this.perimeter = this.segs.reduce((sum, seg) => sum + seg.len, 0);
  }

  /** Distance from a point to the outline with corner radius r (for fitting). */
  private distance(p: V2, r: number): number {
    const dx = p[0] - this.center[0];
    const dz = p[1] - this.center[1];
    const lu = Math.abs(dx * this.u[0] + dz * this.u[1]);
    const lv = Math.abs(dx * this.v[0] + dz * this.v[1]);
    const qu = lu - (this.a - r);
    const qv = lv - (this.b - r);
    const outside = Math.hypot(Math.max(qu, 0), Math.max(qv, 0));
    return Math.abs(outside + Math.min(Math.max(qu, qv), 0) - r);
  }

  /** Local point and outward normal at distance s along the outline. */
  private local(s: number): [number, number, number, number] {
    let t = ((s % this.perimeter) + this.perimeter) % this.perimeter;
    for (const seg of this.segs) {
      if (t <= seg.len) return seg.at(t);
      t -= seg.len;
    }
    return this.segs[this.segs.length - 1].at(this.segs[this.segs.length - 1].len);
  }

  /** The point s along the outline and d in from it, in world x/z. */
  at(s: number, d: number): V2 {
    const [lu, lv, nu, nv] = this.local(s);
    return this.toWorld(lu - nu * d, lv - nv * d);
  }

  /** The outward normal at s, in world x/z. */
  normal(s: number): V2 {
    const [, , nu, nv] = this.local(s);
    return [nu * this.u[0] + nv * this.v[0], nu * this.u[1] + nv * this.v[1]];
  }

  toWorld(lu: number, lv: number): V2 {
    return [this.center[0] + lu * this.u[0] + lv * this.v[0], this.center[1] + lu * this.u[1] + lv * this.v[1]];
  }

  /** Whether local (lu, lv) is at least d inside the outline. */
  insideLocal(lu: number, lv: number, d: number): boolean {
    const r = Math.max(this.r - d, 0.01);
    const qu = Math.abs(lu) - (this.a - this.r);
    const qv = Math.abs(lv) - (this.b - this.r);
    if (qu <= 0 || qv <= 0) return Math.abs(lu) <= this.a - d && Math.abs(lv) <= this.b - d;
    return Math.hypot(qu, qv) <= r;
  }

  /** A closed ring d in from the outline, n points, counterclockwise in x/z (outward-facing order). */
  ring(d: number, n: number): V2[] {
    const out: V2[] = [];
    for (let i = 0; i < n; i++) out.push(this.at((i / n) * this.perimeter, d));
    // s runs clockwise seen from above (+y), which is counterclockwise in x/z with z south... check by area.
    let area = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) area += out[j][0] * out[i][1] - out[i][0] * out[j][1];
    return area < 0 ? out.reverse() : out;
  }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

/**
 * Triangles for the hall, with flat normals and the attributes its material
 * reads: a color (linear), `edge` (each corner's distance to the opposite
 * side, so the shader knows how far any point is from each side of its
 * triangle, in meters), and `info` (kind, meters along the stripes' side,
 * a random number per facet, and the facet's module index).
 */
export class CrystalBuilder {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly edg: number[] = [];
  private readonly inf: number[] = [];

  get triangles(): number {
    return this.pos.length / 9;
  }

  /**
   * One triangle facing `facing`. For membrane, the stripes run parallel to
   * side b-c (a is the corner across from it).
   */
  tri(a: V3, b: V3, c: V3, facing: V3, kind: number, color: Color, seed = 0, module = 0): void {
    let n = cross(sub(b, a), sub(c, a));
    const area2 = len(n);
    if (area2 < 1e-8) return;
    if (dot(n, facing) < 0) {
      [b, c] = [c, b];
      n = [-n[0], -n[1], -n[2]];
    }
    n = [n[0] / area2, n[1] / area2, n[2] / area2];
    // Heights of each corner over the opposite side: twice the area over that side's length.
    const ha = area2 / len(sub(c, b));
    const hb = area2 / len(sub(a, c));
    const hc = area2 / len(sub(b, a));
    // Along side b-c: a's projection on it, 0 at b, |bc| at c.
    const bc = sub(c, b);
    const lbc = len(bc);
    const along = [dot(sub(a, b), bc) / lbc, 0, lbc];
    const corners = [a, b, c];
    const edges = [
      [ha, 0, 0],
      [0, hb, 0],
      [0, 0, hc],
    ];
    for (let k = 0; k < 3; k++) {
      const p = corners[k];
      this.pos.push(p[0], p[1], p[2]);
      this.nor.push(n[0], n[1], n[2]);
      this.col.push(color.r, color.g, color.b);
      this.edg.push(edges[k][0], edges[k][1], edges[k][2]);
      this.inf.push(kind, along[k], seed, module);
    }
  }

  /** A quad a-b-c-d (in order around it) as two triangles. */
  quad(a: V3, b: V3, c: V3, d: V3, facing: V3, kind: number, color: Color, seed = 0): void {
    this.tri(a, b, c, facing, kind, color, seed);
    this.tri(a, c, d, facing, kind, color, seed);
  }

  /** A box from y0 to y1 centered at (x, z), w along `dir` and d across it; no bottom. */
  box(x: number, z: number, y0: number, y1: number, w: number, d: number, dir: V2, color: Color, kind: number = KIND.solid, top: Color = color): void {
    const ux = dir[0] * (w / 2);
    const uz = dir[1] * (w / 2);
    const vx = -dir[1] * (d / 2);
    const vz = dir[0] * (d / 2);
    const c: V2[] = [
      [x - ux - vx, z - uz - vz],
      [x + ux - vx, z + uz - vz],
      [x + ux + vx, z + uz + vz],
      [x - ux + vx, z - uz + vz],
    ];
    for (let i = 0; i < 4; i++) {
      const p = c[i];
      const q = c[(i + 1) % 4];
      const out: V3 = [(p[0] + q[0]) / 2 - x, 0, (p[1] + q[1]) / 2 - z];
      this.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], out, kind, color);
    }
    this.quad([c[0][0], y1, c[0][1]], [c[1][0], y1, c[1][1]], [c[2][0], y1, c[2][1]], [c[3][0], y1, c[3][1]], [0, 1, 0], kind, top);
  }

  /** A vertical wall strip from p to q (x/z), y0..y1, facing `out`. */
  wall(p: V2, q: V2, y0: number, y1: number, out: V2, kind: number, color: Color, seed = 0): void {
    this.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], [out[0], 0, out[1]], kind, color, seed);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('edge', new Float32BufferAttribute(this.edg, 3));
    g.setAttribute('info', new Float32BufferAttribute(this.inf, 4));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

/** A repeatable random number in [0, 1) for an integer seed. */
export function hash1(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}
