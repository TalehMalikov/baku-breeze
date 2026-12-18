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
const RIDGE = 43.5; // highest point of a petal's spine
const TIP = 39; // the petal tips
const SHELL = 1.1; // shell thickness
/** How far the glass walls stand from the middle (the apothem of their octagon), and their bulge. */
const GLASS_AT = 57;
const GLASS_BULGE = 1.8;
/** Width of a pier's face at its foot, along each glass wall. */
const PIER_FOOT = 7.5;
const PIER_PROUD = 0.45;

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

/** The eight petal shells, with their thickness, rounded front edges and smooth normals. */
export function petalShells(L: MallLayout, shape: PetalShape): BufferGeometry {
  const b = new SurfaceBuilder();
  const NS = 34;
  const NT = 48;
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

/** The glass walls' geometry, shared by the glass and the piers. */
export class GlassWalls {
  readonly at: number;
  readonly vTop: number;
  readonly vFoot: number;
  constructor(
    private readonly L: MallLayout,
    private readonly shape: PetalShape,
  ) {
    this.at = GLASS_AT * L.sc;
    this.vTop = this.at * Math.tan(HALF);
    this.vFoot = this.vTop - PIER_FOOT * L.sc;
  }

  /** Distance of the (gently bulging) glass from the middle along a petal's spine, at v across. */
  u(v: number): number {
    const f = v / this.vTop;
    return this.at + GLASS_BULGE * (1 - f * f);
  }

  /** Height (above the deck) where the glass meets the petal's underside, at v across. */
  topAt(v: number): number {
    return this.shape.undersideLocal(this.u(v), v) - 0.12;
  }

  world(p: number, u: number, v: number, y: number): V3 {
    const { d, e } = frame(this.L, p);
    return [this.L.cx + d[0] * u + e[0] * v, this.L.y0 + y, this.L.cz + d[1] * u + e[1] * v];
  }

  normal(p: number, v: number): V3 {
    const { d, e } = frame(this.L, p);
    const du = (-2 * GLASS_BULGE * v) / (this.vTop * this.vTop);
    return normalize([d[0] - du * e[0], 0, d[1] - du * e[1]]);
  }

  /** Curtain walls under the petals, with towerKit's facade attribute (columns 1.5 m, meters up). */
  glass(): BufferGeometry {
    const b = new SurfaceBuilder(true);
    const NC = 30;
    const NW = 12;
    const cols = (2 * this.vTop) / 3.2;
    for (let p = 0; p < PETALS; p++) {
      const tops: number[] = [];
      for (let j = 0; j <= NC; j++) tops.push(this.topAt((-1 + (2 * j) / NC) * this.vTop));
      b.grid(NW, NC, (i, j) => {
        const c = -1 + (2 * j) / NC;
        const w = i / NW;
        const v = c * (this.vFoot + (this.vTop - this.vFoot) * w);
        const y = PODIUM_TOP + w * (tops[j] - PODIUM_TOP);
        return b.vertex(this.world(p, this.u(v), v, y), this.normal(p, v), v, y, [(v + this.vTop) / 3.2, y - PODIUM_TOP, cols, 30 + p]);
      });
    }
    return b.build();
  }

  /**
   * White piers under the notches: two faces standing proud of the glass
   * walls either side, wide at the podium and narrowing to the notch, folded
   * along the corner of the glass octagon.
   */
  piers(): { white: BufferGeometry; dark: BufferGeometry } {
    const b = new SurfaceBuilder();
    const dark = new SurfaceBuilder();
    const corner = this.topAt(this.vTop);
    const vOut = (this.at + PIER_PROUD) * Math.tan(HALF);
    for (let p = 0; p < PETALS; p++) {
      for (const side of [1, -1]) {
        // The face of petal p's wall at v = side * (edge .. vOut).
        const n = this.normal(p, side * this.vTop);
        const NW = 6;
        const rows: number[][] = [];
        const edge: { g: V3; f: V3 }[] = [];
        for (let i = 0; i <= NW; i++) {
          const w = i / NW;
          const y = PODIUM_TOP + w * (corner - PODIUM_TOP);
          const vEdge = this.vFoot + (this.vTop - this.vFoot) * w;
          const row: number[] = [];
          for (let j = 0; j <= 2; j++) {
            const v = side * (vEdge + ((vOut - vEdge) * j) / 2);
            row.push(b.vertex(this.world(p, this.u(v) + PIER_PROUD, v, y), n, Math.abs(v), y));
          }
          rows.push(row);
          edge.push({ g: this.world(p, this.u(side * vEdge), side * vEdge, y), f: this.world(p, this.u(side * vEdge) + PIER_PROUD, side * vEdge, y) });
        }
        for (let i = 0; i < NW; i++) for (let j = 0; j < 2; j++) b.quad(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]);
        // The return from the face back to the glass, along the glass's edge.
        const a0 = edge[0];
        const a1 = edge[NW];
        const along = sub3(a1.g, a0.g);
        let rn = normalize(cross3(along, sub3(a0.f, a0.g)));
        const { e } = frame(this.L, p);
        if (rn[0] * e[0] * side + rn[2] * e[1] * side > 0) rn = [-rn[0], -rn[1], -rn[2]];
        const ga = edge.map((q) => b.vertex(q.g, rn, 0, q.g[1]));
        const fa = edge.map((q) => b.vertex(q.f, rn, PIER_PROUD, q.f[1]));
        b.strip(ga, fa);
        // A dark slot up the corner, and a dark window across the pier's foot.
        const slot = (v0: number, v1: number, y0: number, y1: number) => {
          const pts: V3[] = [
            this.world(p, this.u(side * v0) + PIER_PROUD + 0.03, side * v0, y0),
            this.world(p, this.u(side * v1) + PIER_PROUD + 0.03, side * v1, y0),
            this.world(p, this.u(side * v1) + PIER_PROUD + 0.03, side * v1, y1),
            this.world(p, this.u(side * v0) + PIER_PROUD + 0.03, side * v0, y1),
          ];
          dark.flat(pts, n, (q) => [q[0] + q[2], q[1]]);
        };
        slot(vOut - 0.25, vOut, PODIUM_TOP + 0.2, PODIUM_TOP + 7.5);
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
