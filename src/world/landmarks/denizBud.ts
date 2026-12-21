import type { BufferGeometry } from 'three';
import { normalize, SurfaceBuilder } from './denizKit';
import type { MallLayout } from './denizPetals';
import type { V3 } from './meshBuilder';

/**
 * The bud in the middle of Deniz Mall's lotus: a glass ogive rising out of the
 * petals to about 67 m, wrapped by three broad copper sepals that taper to
 * points near the top (one faces the sea, so from the Boulevard a glass slot
 * opens between two of them), with silver lattice ribs up the sepals' edges
 * gathering at a ribbed metal lantern on top.
 */

/** The glass core's profile: radius and height above the deck, meters. */
const CORE: [number, number][] = [
  [16.8, 29],
  [16.9, 34],
  [16.4, 41],
  [15.5, 46.6],
  [13.9, 52],
  [12.0, 56],
  [9.8, 59.3],
  [7.4, 62.2],
  [5.2, 64.4],
  [3.7, 65.8],
  [3.1, 66.6],
];
const SEPALS = 3;
/** A sepal's angular half-width at its foot, and where it rises from and ends. */
const SEPAL_HALF = (42 * Math.PI) / 180;
/** The sepals narrow to this share of their foot's width before closing. */
const SEPAL_TOP_RATIO = 0.68;
/** Width of the steel lattice up each slot, meters. */
const LATTICE_WIDTH = 5.6;
const SEPAL_FOOT = 34;
const SEPAL_TIP = 61.5;
/** The leading edge of each sepal tops out this much lower than its trailing tip, so the top edge sweeps up across it. */
const SEPAL_SLANT = 13;
const SEPAL_GAP = 0.7; // stands this far off the glass
const SEPAL_THICK = 0.3;
/** The sepals wrap round the bud as they rise (radians turned by the tip), so their top edges slant, as in photos;
 * centred on mid-height, so each still faces where it did (one toward the sea). */
const SEPAL_TWIST = 0.42;
const twist = (f: number) => SEPAL_TWIST * (Math.min(Math.max(f, 0), 1.25) ** 2 - 0.3);
const LANTERN: { r: number; y0: number; y1: number } = { r: 2.4, y0: 66.6, y1: 69.6 };

/** A sepal's angular half-width at f (0 at its foot, 1 at its tip): narrowing up the bud, closing in a rounded point. */
function sepalHalf(f: number): number {
  const base = SEPAL_HALF * (1 - (1 - SEPAL_TOP_RATIO) * Math.min(f / 0.85, 1));
  const c = f > 0.8 ? Math.sqrt(Math.max(0, 1 - ((f - 0.8) / 0.2) ** 2)) : 1;
  return base * c;
}

/** Radius of the core at height y (linear between profile points), and its slope dr/dy. */
function core(y: number, sc: number): { r: number; dr: number } {
  if (y <= CORE[0][1]) return { r: CORE[0][0] * sc, dr: 0 };
  for (let k = 1; k < CORE.length; k++) {
    const [r1, y1] = CORE[k];
    const [r0, y0] = CORE[k - 1];
    if (y <= y1) {
      const f = (y - y0) / (y1 - y0);
      return { r: (r0 + (r1 - r0) * f) * sc, dr: ((r1 - r0) * sc) / (y1 - y0) };
    }
  }
  return { r: CORE[CORE.length - 1][0] * sc, dr: 0 };
}

/** Smooth profile normal (radial component, up component) at profile point k. */
function profileNormal(k: number, sc: number): [number, number] {
  const a = CORE[Math.max(k - 1, 0)];
  const b = CORE[Math.min(k + 1, CORE.length - 1)];
  const dr = (b[0] - a[0]) * sc;
  const dy = b[1] - a[1];
  const l = Math.hypot(dr, dy) || 1;
  return [dy / l, -dr / l];
}

export interface BudGeometry {
  glass: BufferGeometry;
  copper: BufferGeometry;
  metal: BufferGeometry;
}

export function bud(L: MallLayout): BudGeometry {
  const sc = L.sc;
  const at = (r: number, a: number, y: number): V3 => [L.cx + r * Math.cos(a), L.y0 + y, L.cz + r * Math.sin(a)];

  // The glass core, a lathe with towerKit's facade attribute (columns 1.6 m apart at the widest).
  const glass = new SurfaceBuilder(true);
  const SEG = 72;
  const cols = (2 * Math.PI * CORE[0][0] * sc) / 2.6;
  glass.grid(CORE.length - 1, SEG, (k, j) => {
    const a = L.phase + (j / SEG) * Math.PI * 2;
    const [r, y] = CORE[k];
    const [nr, ny] = profileNormal(k, sc);
    return glass.vertex(at(r * sc, a, y), normalize([nr * Math.cos(a), ny, nr * Math.sin(a)]), 0, y, [(j / SEG) * cols, y - 12, cols, 40]);
  });

  // Copper sepals: broad leaves following the core, tapering to a rounded point.
  const copper = new SurfaceBuilder();
  const NY = 28;
  const NA = 18;
  for (let m = 0; m < SEPALS; m++) {
    const centre = L.phase + (m * 2 * Math.PI) / SEPALS;
    const pt = (i: number, j: number, off: number): { p: V3; n: V3; u: number; y: number } => {
      const f = Math.min(i / NY, 0.995);
      const c = -1 + (2 * j) / NA;
      const tipAt = SEPAL_TIP - SEPAL_SLANT * ((1 - c) / 2) ** 1.4;
      const y = SEPAL_FOOT + f * (tipAt - SEPAL_FOOT);
      const half = sepalHalf(f * 0.75);
      const a = centre + c * half + twist(f);
      const { r, dr } = core(y, sc);
      const l = Math.hypot(1, dr);
      return { p: at(r + off, a, y), n: [Math.cos(a) / l, -dr / l, Math.sin(a) / l], u: c * half * r, y };
    };
    copper.grid(NY, NA, (i, j) => {
      const q = pt(i, j, SEPAL_GAP + SEPAL_THICK);
      return copper.vertex(q.p, q.n, q.u, q.y);
    });
    copper.grid(NY, NA, (i, j) => {
      const q = pt(i, j, SEPAL_GAP);
      return copper.vertex(q.p, [-q.n[0], -q.n[1], -q.n[2]], q.u, q.y);
    });
    // The edges: both sides, the foot and the tip, as thin strips facing out of the leaf.
    const side = (j: number, sign: number) => {
      const a: number[] = [];
      const b: number[] = [];
      for (let i = 0; i <= NY; i++) {
        const q = pt(i, j, SEPAL_GAP + SEPAL_THICK);
        const t = pt(i, j, SEPAL_GAP);
        const ang = Math.atan2(q.p[2] - L.cz, q.p[0] - L.cx);
        const n: V3 = [-Math.sin(ang) * sign, 0, Math.cos(ang) * sign];
        a.push(copper.vertex(q.p, n, q.y, 0));
        b.push(copper.vertex(t.p, n, q.y, SEPAL_THICK));
      }
      copper.strip(a, b);
    };
    side(0, -1);
    side(NA, 1);
  }

  // Steel lattices up the slots between the sepals to the lantern: two layers of rails,
  // crossed diagonals on the outer one, ties between them at every node.
  const metal = new SurfaceBuilder();
  const ROWS = 15;
  for (let m = 0; m < SEPALS; m++) {
    const mid = L.phase + ((m + 0.5) * 2 * Math.PI) / SEPALS;
    const node = (i: number, side: number, layer: number): V3 => {
      const y = SEPAL_FOOT + (i / ROWS) * (LANTERN.y0 - 0.3 - SEPAL_FOOT);
      const { r } = core(y, sc);
      const f = (y - SEPAL_FOOT) / (SEPAL_TIP - SEPAL_FOOT);
      const slot = f < 1 ? (2 * Math.PI) / SEPALS - 2 * sepalHalf(f) : (2 * Math.PI) / SEPALS;
      const w = Math.min(LATTICE_WIDTH * sc, 0.75 * slot * r);
      return at(r + 0.35 + layer * 0.95 * Math.min(1, (LANTERN.y0 - y) / 3), mid + twist(f) + (side * w) / 2 / r, y);
    };
    const tangent: V3 = [-Math.sin(mid), 0, Math.cos(mid)];
    const radial: V3 = [Math.cos(mid), 0, Math.sin(mid)];
    for (let i = 0; i <= ROWS; i++) {
      for (const side of [-1, 1]) {
        metal.beam(node(i, side, 0), node(i, side, 1), 0.14, tangent);
        if (i < ROWS) {
          metal.beam(node(i, side, 0), node(i + 1, side, 0), 0.22, tangent);
          metal.beam(node(i, side, 1), node(i + 1, side, 1), 0.22, tangent);
          metal.beam(node(i, side, 1), node(i + 1, -side, 1), 0.15, radial);
        }
      }
      metal.beam(node(i, -1, 1), node(i, 1, 1), 0.15, radial);
    }
  }
  // The lantern: a ribbed drum with a cap and a short spike.
  const SEG_L = 24;
  const ring = (r: number, y: number) => Array.from({ length: SEG_L + 1 }, (_, j) => at(r, L.phase + (j / SEG_L) * Math.PI * 2, y));
  const lathe = (pts: [number, number][]) => {
    metal.grid(pts.length - 1, SEG_L, (k, j) => {
      const a = L.phase + (j / SEG_L) * Math.PI * 2;
      const [r, y] = pts[k];
      const prev = pts[Math.max(k - 1, 0)];
      const next = pts[Math.min(k + 1, pts.length - 1)];
      const dr = next[0] - prev[0];
      const dy = next[1] - prev[1];
      const l = Math.hypot(dr, dy) || 1;
      return metal.vertex(at(r, a, y), normalize([(dy / l) * Math.cos(a), -dr / l, (dy / l) * Math.sin(a)]), (j / SEG_L) * 2 * Math.PI * r, y);
    });
  };
  const { r: rTop } = core(66.6, sc);
  // Profiles run so their normals face out: a disc listed inward faces up, outward faces down.
  lathe([
    [rTop + 0.1, 66.62],
    [0.01, 66.62],
  ]);
  lathe([
    [LANTERN.r * sc, LANTERN.y0],
    [LANTERN.r * sc, LANTERN.y1],
  ]);
  lathe([
    [LANTERN.r * sc, LANTERN.y1],
    [LANTERN.r * sc + 0.5, LANTERN.y1],
  ]);
  lathe([
    [LANTERN.r * sc + 0.5, LANTERN.y1],
    [LANTERN.r * sc + 0.5, LANTERN.y1 + 0.45],
  ]);
  lathe([
    [LANTERN.r * sc + 0.5, LANTERN.y1 + 0.45],
    [0.6, LANTERN.y1 + 0.75],
    [0.12, LANTERN.y1 + 2.2],
  ]);
  const fins = ring(LANTERN.r * sc + 0.18, LANTERN.y0);
  const finsTop = ring(LANTERN.r * sc + 0.18, LANTERN.y1);
  for (let j = 0; j < SEG_L; j += 2) {
    const a = L.phase + (j / SEG_L) * Math.PI * 2;
    metal.beam(fins[j], finsTop[j], 0.22, [Math.cos(a), 0, Math.sin(a)]);
  }
  return { glass: glass.build(), copper: copper.build(), metal: metal.build() };
}
