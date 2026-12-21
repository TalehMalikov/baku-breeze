import type { BufferGeometry } from 'three';
import { normalize, SurfaceBuilder } from './denizKit';
import type { V2, V3 } from './meshBuilder';

/**
 * Deniz Mall's lotus: eight white shell petals round a central bud, fitted
 * to the star the mall's roof draws in the map (tips about 88 m from the
 * middle, the notches between petals about 64 m out). Each petal is a vault
 * running out from the bud: arched across, highest along its spine (about
 * 43 m up), and cut at its outer end by a pointed, rounded nose, so seen from
 * the front its edge is a broad arch rising from the notches (28.5 m) to the
 * tip (39 m), and seen from the side the tip reaches out like a horn. Glass
 * walls stand under the petals, set far back, with white piers under the
 * notches. Heights are read off photos (see the module notes in denizMall.ts).
 */

export const PETALS = 8;
/** Half a petal's angular width. */
export const HALF = Math.PI / PETALS;

/** Heights above the deck, meters. */
export const PODIUM_TOP = 12;
const VALLEY_OUT = 28.5; // the notches between petals at the outer edge
const VALLEY_RISE = 5; // the gutters rise this much toward the bud
const RIDGE = 42.2; // highest point of a petal's spine
const TIP = 39.3; // the petal tips
const SHELL = 1.1; // shell thickness
/** How far the glass walls' foot stands from the middle (the apothem of its octagon). */
const GLASS_AT = 57;
/** How far the glass's top edge stays in from a petal's rim, and the farthest out it reaches (share of the tip radius). */
const GLASS_SET = 3.2;
const GLASS_REACH = 0.9;
/** Width the piers take from each glass wall at their foot, how far they stand out there, and half their front. */
const PIER_FOOT = 7.5;
const PIER_OUT = 5.2;
const PIER_FRONT = 3.4;
/** How far the ridge of a pier's two-facet prow stands out of its front. */
const PIER_PROW = 1.4;

/** Where the mall stands and how its petals are turned, from the map outline. */
export interface MallLayout {
  cx: number;
  cz: number;
  /** The deck the mall stands on. */
  y0: number;
  /** Direction (cos, sin in x/z) of petal 0's spine, the one facing the sea. */
  phase: number;
  /** Radii of the petal tips and of the notches between petals. */
  tip: number;
  valley: number;
  /** Horizontal scale against the 88 m tips the model was drawn for. */
  sc: number;
}

/** A petal's outline: radius at angle `a` from its spine (|a| <= HALF). */
export class PetalShape {
  private readonly k: number;
  private readonly lineB: number;
  private readonly lineD: number;
  readonly rIn: number;

  constructor(private readonly L: MallLayout) {
    // Two straight edges from the notches meet beyond the tip; a soft minimum
    // of the two rounds the nose back to the tip radius.
    this.k = 14 * L.sc;
    const apex = L.tip + this.k * Math.LN2;
    const vx = L.valley * Math.cos(HALF);
    const vz = L.valley * Math.sin(HALF);
    this.lineB = Math.atan2(apex - vx, vz);
    this.lineD = (apex * vz) / Math.hypot(apex - vx, vz);
    this.rIn = 13 * L.sc;
  }

  outline(a: number): number {
    const r1 = this.lineD / Math.cos(a - this.lineB);
    const r2 = this.lineD / Math.cos(a + this.lineB);
    const m = Math.min(r1, r2);
    return m - this.k * Math.log(Math.exp(-(r1 - m) / this.k) + Math.exp(-(r2 - m) / this.k));
  }

  /** Height of the petal's top above the deck at radius r, at t = angle / HALF across it. */
  height(r: number, t: number): number {
    const sc = this.L.sc;
    const f = Math.min(Math.max((r - 18 * sc) / (46 * sc), 0), 1);
    const valley = VALLEY_OUT + VALLEY_RISE * (1 - f) * (1 - f);
    const m = 45 * sc;
    const ridge = r < m ? RIDGE - 3.5 * ((m - r) / (28 * sc)) ** 2 : RIDGE - (RIDGE - TIP) * Math.max((r - m) / (this.L.tip - m), 0) ** 1.5;
    // Across the petal: full and rounded over most of its length, closing to a
    // plain arch toward the tip, so the front edge rises from the notches to the
    // tip in one broad curve.
    const g = Math.min((r - 50 * sc) / (24 * sc), 1);
    const q = 3.2 - 1.2 * (g <= 0 ? 0 : g * g * (3 - 2 * g));
    return valley + (ridge - valley) * (1 - Math.min(Math.abs(t), 1.2) ** q);
  }

  /** Top surface point of petal `p` at s (0 at the bud, 1 at the edge) and t (-1..1 across). */
  point(p: number, s: number, t: number): V3 {
    const L = this.L;
    const a = t * HALF;
    const r = this.rIn + s * (this.outline(a) - this.rIn);
    const th = L.phase + p * 2 * HALF + a;
    return [L.cx + r * Math.cos(th), L.y0 + this.height(r, t), L.cz + r * Math.sin(th)];
  }

  /** Height of the petal's top at a point given in a petal's own frame (u along the spine, v across). */
  heightLocal(u: number, v: number): number {
    return this.height(Math.hypot(u, v), Math.atan2(v, u) / HALF);
  }

  /** Height of the petal's underside below a point in a petal's frame. */
  undersideLocal(u: number, v: number): number {
    const e = 0.05;
    const gu = (this.heightLocal(u + e, v) - this.heightLocal(u - e, v)) / (2 * e);
    const gv = (this.heightLocal(u, v + e) - this.heightLocal(u, v - e)) / (2 * e);
    return this.heightLocal(u, v) - SHELL * Math.sqrt(1 + gu * gu + gv * gv);
  }
}

/** The eight petal shells, with their thickness, rounded front edges and smooth normals (`low`: fewer rows, for phones). */
export function petalShells(L: MallLayout, shape: PetalShape, low = false): BufferGeometry {
  const b = new SurfaceBuilder();
  const NS = low ? 22 : 34;
  const NT = low ? 32 : 48;
  const RIM = 6;
  const e = 1e-3;
  for (let p = 0; p < PETALS; p++) {
    const P = (s: number, t: number) => shape.point(p, s, t);
    const top: V3[][] = [];
    const nrm: V3[][] = [];
    const out: V3[][] = [];
    for (let i = 0; i <= NS; i++) {
      const s = i / NS;
      const pr: V3[] = [];
      const nr: V3[] = [];
      const or: V3[] = [];
      for (let j = 0; j <= NT; j++) {
        const t = -1 + (2 * j) / NT;
        const ds = sub3(P(s + e, t), P(s - e, t));
        const dt = sub3(P(s, t + e), P(s, t - e));
        let n = normalize(cross3(dt, ds));
        if (n[1] < 0) n = [-n[0], -n[1], -n[2]];
        pr.push(P(s, t));
        nr.push(n);
        // Outward along the surface, square to the edge (for the rounded front edge).
        let o = normalize(cross3(dt, n));
        if (o[0] * ds[0] + o[1] * ds[1] + o[2] * ds[2] < 0) o = [-o[0], -o[1], -o[2]];
        or.push(o);
      }
      top.push(pr);
      nrm.push(nr);
      out.push(or);
    }
    const uv = (i: number, j: number): V2 => {
      const s = i / NS;
      const t = -1 + (2 * j) / NT;
      const r = shape.rIn + s * (shape.outline(t * HALF) - shape.rIn);
      return [r * t * HALF, r];
    };
    const under = (i: number, j: number): V3 => {
      const q = top[i][j];
      const n = nrm[i][j];
      return [q[0] - n[0] * SHELL, q[1] - n[1] * SHELL, q[2] - n[2] * SHELL];
    };
    // Top and underside.
    b.grid(NS, NT, (i, j) => b.vertex(top[i][j], nrm[i][j], ...uv(i, j)));
    b.grid(NS, NT, (i, j) => {
      const n = nrm[i][j];
      return b.vertex(under(i, j), [-n[0], -n[1], -n[2]], ...uv(i, j));
    });
    // The rounded front edge: a half round from the top over to the underside.
    const rim: number[][] = [];
    for (let m = 0; m <= RIM; m++) {
      const phi = (Math.PI * m) / RIM;
      const c = Math.cos(phi);
      const sn = Math.sin(phi);
      const row: number[] = [];
      for (let j = 0; j <= NT; j++) {
        const q = top[NS][j];
        const n = nrm[NS][j];
        const o = out[NS][j];
        const h = SHELL / 2;
        const pos: V3 = [
          q[0] - n[0] * h + n[0] * h * c + o[0] * h * 0.85 * sn,
          q[1] - n[1] * h + n[1] * h * c + o[1] * h * 0.85 * sn,
          q[2] - n[2] * h + n[2] * h * c + o[2] * h * 0.85 * sn,
        ];
        const [u, v] = uv(NS, j);
        row.push(b.vertex(pos, normalize([n[0] * c + o[0] * sn, n[1] * c + o[1] * sn, n[2] * c + o[2] * sn]), u, v + (SHELL * m) / RIM));
      }
      rim.push(row);
    }
    for (let m = 0; m < RIM; m++) b.strip(rim[m], rim[m + 1]);
    // The sides along the gutters between petals, and the inner end inside the bud.
    for (const j of [0, NT]) {
      const side = j === 0 ? -1 : 1;
      const th = L.phase + p * 2 * HALF + side * HALF;
      const n: V3 = [-Math.sin(th) * side, 0, Math.cos(th) * side];
      const a: number[] = [];
      const c: number[] = [];
      for (let i = 0; i <= NS; i++) {
        const [u, v] = uv(i, j);
        a.push(b.vertex(top[i][j], n, u, v));
        c.push(b.vertex(under(i, j), n, u + SHELL, v));
      }
      b.strip(a, c);
    }
    {
      const th = L.phase + p * 2 * HALF;
      const n: V3 = [-Math.cos(th), 0, -Math.sin(th)];
      const a: number[] = [];
      const c: number[] = [];
      for (let j = 0; j <= NT; j++) {
        const [u, v] = uv(0, j);
        a.push(b.vertex(top[0][j], n, u, v));
        c.push(b.vertex(under(0, j), n, u, v - SHELL));
      }
      b.strip(a, c);
    }
  }
  return b.build();
}

/** A petal's frame: unit spine direction d and across direction e (toward +t). */
function frame(L: MallLayout, p: number): { d: V2; e: V2 } {
  const th = L.phase + p * 2 * HALF;
  return { d: [Math.cos(th), Math.sin(th)], e: [-Math.sin(th), Math.cos(th)] };
}

/**
 * The glass walls under the petals, shared by the glass and the piers. Each
 * is a warped (ruled) sheet: its foot runs straight across the podium roof
 * between two piers, its top follows the petal's arch a few meters in from
 * the rim, so it stands upright by the piers and leans far out under the
 * middle of the petal, the "crystal" look of the real walls.
 */
export class GlassWalls {
  /** Apothem of the octagon the glass stands on, the half-width of its sides, and of the glass's foot between the piers. */
  readonly at: number;
  readonly vTop: number;
  readonly vFoot: number;
  private readonly rc: number;
  constructor(
    private readonly L: MallLayout,
    private readonly shape: PetalShape,
  ) {
    this.at = GLASS_AT * L.sc;
    this.vTop = this.at * Math.tan(HALF);
    this.vFoot = this.vTop - PIER_FOOT * L.sc;
    this.rc = this.at / Math.cos(HALF);
  }

  /** The glass's top edge at c (-1..1 across the petal), in the petal's frame: [u, v, height above the deck]. */
  top(c: number): V3 {
    const a = c * HALF;
    const rim = Math.min(this.shape.outline(a), GLASS_REACH * this.L.tip) - GLASS_SET * this.L.sc;
    const r = this.rc + (rim - this.rc) * (1 - Math.abs(c) ** 3);
    const u = r * Math.cos(a);
    const v = r * Math.sin(a);
    return [u, v, this.shape.undersideLocal(u, v) - 0.15];
  }

  /** A point on the glass at c across and w up (0 at the foot, 1 at the top), in the petal's frame. */
  local(c: number, w: number): V3 {
    const t = this.top(c);
    const u0 = this.at;
    const v0 = c * this.vFoot;
    return [u0 + (t[0] - u0) * w, v0 + (t[1] - v0) * w, PODIUM_TOP + (t[2] - PODIUM_TOP) * w];
  }

  world(p: number, q: V3): V3 {
    const { d, e } = frame(this.L, p);
    return [this.L.cx + d[0] * q[0] + e[0] * q[1], this.L.y0 + q[2], this.L.cz + d[1] * q[0] + e[1] * q[1]];
  }

  /** The glass's outward normal at (c, w) on petal p. */
  normal(p: number, c: number, w: number): V3 {
    const h = 1e-3;
    const a = this.world(p, this.local(Math.max(c - h, -1), w));
    const b = this.world(p, this.local(Math.min(c + h, 1), w));
    const lo = this.world(p, this.local(c, Math.max(w - h, 0)));
    const hi = this.world(p, this.local(c, Math.min(w + h, 1)));
    let n = normalize(cross3(sub3(b, a), sub3(hi, lo)));
    const m = this.world(p, this.local(c, w));
    if ((m[0] - this.L.cx) * n[0] + (m[2] - this.L.cz) * n[2] < 0) n = [-n[0], -n[1], -n[2]];
    return n;
  }

  /**
   * Curtain walls under the petals, with towerKit's facade attribute: a
   * column every 3.6 m across the foot, meters up from the podium roof.
   */
  glass(rows = 14, cols = 32): BufferGeometry {
    const b = new SurfaceBuilder(true);
    const nc = (2 * this.vTop) / 3.6;
    for (let p = 0; p < PETALS; p++) {
      b.grid(rows, cols, (i, j) => {
        const c = -1 + (2 * j) / cols;
        const w = i / rows;
        const q = this.local(c, w);
        return b.vertex(this.world(p, q), this.normal(p, c, w), q[1], q[2], [((c + 1) / 2) * nc, q[2] - PODIUM_TOP, nc, 30 + p]);
      });
    }
    return b.build();
  }

  /**
   * White piers under the notches: faceted wedges standing out from the
   * corners of the glass octagon, broad on the podium and narrowing to a
   * point under the notch, with a dark slot up the front and small dark
   * windows low on the sides.
   */
  piers(): { white: BufferGeometry; dark: BufferGeometry } {
    const b = new SurfaceBuilder();
    const dark = new SurfaceBuilder();
    const L = this.L;
    const NW = 6;
    for (let p = 0; p < PETALS; p++) {
      const q = (p + 1) % PETALS;
      const th = L.phase + (2 * p + 1) * HALF;
      const R: V3 = [Math.cos(th), 0, Math.sin(th)];
      const T: V3 = [-Math.sin(th), 0, Math.cos(th)]; // toward petal q
      const apex = this.world(p, this.top(1));
      const top = apex[1] - L.y0;
      const yAt = (w: number) => PODIUM_TOP + w * (top - PODIUM_TOP);
      // The glass edges either side, and the wedge's two front corners.
      const gp = (w: number) => this.world(p, this.local(1, w));
      const gq = (w: number) => this.world(q, this.local(-1, w));
      // The front: a blunt prow of two facets, standing out from the corner and staying broad
      // right up under the notch, as in photos (not narrowing to a point).
      const out = (w: number) => PIER_OUT * L.sc * (1 - 0.5 * w);
      const half = (w: number) => PIER_FRONT * L.sc * (1 - 0.3 * w);
      const front = (w: number, side: number): V3 => [apex[0] + R[0] * out(w) + T[0] * half(w) * side, L.y0 + yAt(w), apex[2] + R[2] * out(w) + T[2] * half(w) * side];
      const prow = (w: number): V3 => {
        const o = out(w) + PIER_PROW * L.sc * (1 - 0.4 * w);
        return [apex[0] + R[0] * o, L.y0 + yAt(w), apex[2] + R[2] * o];
      };
      // A facet between two edges climbing the pier, flat-shaded with the normal of its middle.
      const facet = (a: (w: number) => V3, c: (w: number) => V3, toward: V3) => {
        const am = a(0.5);
        let n = normalize(cross3(sub3(c(0.5), am), sub3(a(0.9), a(0.1))));
        if (n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0) n = [-n[0], -n[1], -n[2]];
        const ra: number[] = [];
        const rb: number[] = [];
        for (let i = 0; i <= NW; i++) {
          const w = i / NW;
          const pa = a(w);
          const pc = c(w);
          ra.push(b.vertex(pa, n, 0, pa[1]));
          rb.push(b.vertex(pc, n, Math.hypot(pc[0] - pa[0], pc[2] - pa[2]), pc[1]));
        }
        b.strip(ra, rb);
        return n;
      };
      const sideP = facet(gp, (w) => front(w, -1), [R[0] - T[0], 0, R[2] - T[2]]);
      const nl = facet((w) => front(w, -1), prow, [R[0] - 0.4 * T[0], 0, R[2] - 0.4 * T[2]]);
      const nr = facet(prow, (w) => front(w, 1), [R[0] + 0.4 * T[0], 0, R[2] + 0.4 * T[2]]);
      const sideQ = facet((w) => front(w, 1), gq, [R[0] + T[0], 0, R[2] + T[2]]);
      // The top, tucked under the notch: dark, like the shadowed recess where the petals meet.
      {
        const pts = [apex, front(1, -1), prow(1), front(1, 1)];
        dark.flat(pts, [0, -1, 0], (v) => [v[0], v[2]]);
      }
      // Dark details, standing a few centimeters off their facets: the V of shadow under the notch,
      // a window band across the prow and small windows low on the sides.
      const decal = (pts: V3[], n: V3) => dark.flat(pts.map((v) => [v[0] + n[0] * 0.04, v[1] + n[1] * 0.04, v[2] + n[2] * 0.04] as V3), n, (v) => [v[0] + v[2], v[1]]);
      const lerp = (a: V3, c: V3, f: number): V3 => [a[0] + (c[0] - a[0]) * f, a[1] + (c[1] - a[1]) * f, a[2] + (c[2] - a[2]) * f];
      for (const [e, n] of [[(w: number) => front(w, -1), nl], [(w: number) => front(w, 1), nr]] as [(w: number) => V3, V3][]) {
        // Each prow facet runs from its outer edge e to the ridge; f = 0 at e, 1 at the ridge.
        const at = (w: number, f: number) => lerp(e(w), prow(w), f);
        decal([at(0.985, 0.08), at(0.985, 1), at(0.74, 1)], n);
        decal([at(0.34, 0.18), at(0.34, 1), at(0.4, 1), at(0.4, 0.18)], n);
        decal([at(0.16, 0.45), at(0.16, 1), at(0.2, 1), at(0.2, 0.45)], n);
      }
      for (const [g, f, n] of [[gp, (w: number) => front(w, -1), sideP], [(w: number) => front(w, 1), gq, sideQ]] as [(w: number) => V3, (w: number) => V3, V3][]) {
        decal([lerp(g(0.1), f(0.1), 0.3), lerp(g(0.1), f(0.1), 0.7), lerp(g(0.16), f(0.16), 0.7), lerp(g(0.16), f(0.16), 0.3)], n);
      }
    }
    return { white: b.build(), dark: dark.build() };
  }
}

function sub3(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross3(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
