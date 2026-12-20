import { CanvasTexture, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, SRGBColorSpace, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CrescentData } from '../../data/crescentData';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { plantTrees, type TreeSpot } from '../trees';
import { byteColors, nightGlow } from './crescentKit';
import { MeshBuilder, offsetRing, ringArea, toV2, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { glassMaterial } from './towerKit';

/**
 * The Crescent Mall (opened 2024), from the photographs on Wikimedia Commons
 * ("Crescent Mall", "Crescent Mall 2", "Dənizçilər evi və Crescent Mall",
 * 2024–25). A five-level box: over a ground floor of dark stone piers and shop
 * glass, four bands of taupe fiber-cement panels, each band with clusters of
 * pale vertical fins set at random along it, a light line between the bands.
 * Its north front on Neftçilər prospekti has a block of large beige panels at
 * the east corner, with two LED screens and a column of dark horizontal
 * louvres, then a tall glazed slot between dark vertical louvres, the pale
 * "CRESCENT MALL" letters on the top band, a copper-colored entrance panel
 * with dark rods over a glass canopy, and a pylon of shop signs. The east
 * front is all beige panels, with two louvre columns, a tall window and a
 * copper middle carrying the crescent logo and the name over the main doors.
 * The south front onto the plaza repeats the taupe and fins over shop glass,
 * with two copper entrances. On the roof, east of Crescent Place's tower,
 * two levels of townhouses: dark glass between white slabs and timber fins.
 */

const GF = 7; // the ground floor's top above the base
const SET = 0.9; // how far the shop glass is set back under the cladding
const TH_FLOOR = 3.6; // the townhouses' floor height...
const TH_SET = 3.2; // ...and their set back from the mall's edge

/** Cladding zones (the shader's `tag.x`). */
const Z = { taupe: 0, beige: 1, louvre: 2, copper: 3, slats: 4, stone: 6, soffit: 7, glass: -1 } as const;

interface Part {
  /** Heights above the mall's base. */
  y0: number;
  y1: number;
  zone: number;
}
interface Column {
  /** Meters along the facade from its reference corner. */
  d0: number;
  d1: number;
  parts: Part[];
}
interface Ground {
  d0: number;
  d1: number;
  kind: 'glass' | 'stone' | 'door';
}
interface Facade {
  /** Ring segments (after the ring is made counterclockwise), in order. */
  segs: number[];
  /** Measure d from the end of the segments (the north front's d runs from its east corner, against the ring). */
  fromEnd: boolean;
  columns: Column[];
  ground: Ground[];
}

export function createCrescentMall(site: CrescentData, terrain: Terrain, tower: V2[]): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crescent-mall';
  let ring = toV2(site.mall.ring);
  if (ringArea(ring) < 0) ring = ring.reverse();
  const base = terrain.minHeightUnder(site.mall.ring) - 0.3;
  const H = site.mall.height + 0.3; // the box's height above the base
  const top = base + H;
  const BAND = (H - GF) / 4;
  const by = (k: number) => GF + k * BAND; // the bottom of band k (0..3)

  // Ring lengths, and the segments of each front (identified by the way they face).
  const segS: number[] = [];
  let perimeter = 0;
  for (let i = 0; i < ring.length; i++) {
    segS.push(perimeter);
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const facing = (i: number): V2 => {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l];
  };
  const pick = (test: (n: V2) => boolean) => ring.map((_, i) => i).filter((i) => test(facing(i)));
  // Consecutive runs (the ring starts at the north-east corner, so each front is one run, possibly wrapping).
  const run = (ids: number[]) => {
    const set = new Set(ids);
    const start = ids.find((i) => !set.has((i - 1 + ring.length) % ring.length)) ?? ids[0];
    const out: number[] = [];
    for (let i = start; set.has(i) && out.length < ring.length; i = (i + 1) % ring.length) out.push(i);
    return out;
  };
  const north = run(pick((n) => n[1] < -0.7));
  const south = run(pick((n) => n[1] > 0.7));
  const east = run(pick((n) => n[0] > 0.7));
  const west = run(pick((n) => n[0] < -0.7));

  const full = (zone: number): Part[] => [{ y0: GF, y1: H, zone }];
  const upTo = (y: number, zone: number): Part[] => [
    { y0: GF, y1: y, zone },
    { y0: y, y1: H, zone: Z.taupe },
  ];
  const fronts: Facade[] = [
    {
      // North, from the east corner westward.
      segs: north,
      fromEnd: true,
      columns: [
        { d0: 0, d1: 10.5, parts: full(Z.beige) },
        { d0: 10.5, d1: 14.5, parts: full(Z.louvre) },
        { d0: 14.5, d1: 23.5, parts: upTo(by(3), Z.beige) },
        { d0: 23.5, d1: 26.5, parts: upTo(by(3), Z.slats) },
        { d0: 26.5, d1: 31.5, parts: [{ y0: GF, y1: by(2) + 1.5, zone: Z.glass }, { y0: by(2) + 1.5, y1: by(3), zone: Z.slats }, { y0: by(3), y1: H, zone: Z.taupe }] },
        { d0: 31.5, d1: 37.5, parts: upTo(by(3), Z.slats) },
        { d0: 57.5, d1: 62, parts: upTo(by(2) + 1, Z.copper) },
      ],
      ground: [
        { d0: 0, d1: 24, kind: 'glass' },
        { d0: 24, d1: 56.5, kind: 'stone' },
        { d0: 56.5, d1: 63, kind: 'door' },
        { d0: 63, d1: 120, kind: 'glass' },
        { d0: 120, d1: 128, kind: 'stone' },
      ],
    },
    {
      // East, from the north corner southward.
      segs: east,
      fromEnd: false,
      columns: [
        { d0: 0, d1: 3.4, parts: full(Z.beige) },
        { d0: 3.4, d1: 9.1, parts: [{ y0: GF, y1: GF + 1, zone: Z.beige }, { y0: GF + 1, y1: H - 2.8, zone: Z.glass }, { y0: H - 2.8, y1: H, zone: Z.beige }] },
        { d0: 9.1, d1: 14.4, parts: full(Z.beige) },
        { d0: 14.4, d1: 19.6, parts: full(Z.louvre) },
        { d0: 19.6, d1: 23.7, parts: full(Z.beige) },
        { d0: 23.7, d1: 33.7, parts: full(Z.copper) },
        { d0: 33.7, d1: 37.7, parts: full(Z.beige) },
        { d0: 37.7, d1: 42.1, parts: full(Z.louvre) },
        { d0: 42.1, d1: 999, parts: full(Z.beige) },
      ],
      ground: [
        { d0: 0, d1: 14, kind: 'stone' },
        { d0: 14, d1: 23, kind: 'glass' },
        { d0: 23, d1: 34.5, kind: 'door' },
        { d0: 34.5, d1: 43, kind: 'glass' },
        { d0: 43, d1: 999, kind: 'stone' },
      ],
    },
    {
      // South, onto the plaza, from the east corner westward.
      segs: south,
      fromEnd: false,
      columns: [
        { d0: 0, d1: 9, parts: full(Z.beige) },
        { d0: 9, d1: 13, parts: full(Z.louvre) },
        { d0: 62, d1: 68, parts: upTo(by(2) + 1, Z.copper) },
        { d0: 148, d1: 154, parts: upTo(by(2) + 1, Z.copper) },
      ],
      ground: [
        { d0: 61, d1: 69, kind: 'door' },
        { d0: 147, d1: 155, kind: 'door' },
      ],
    },
    { segs: west, fromEnd: false, columns: [], ground: [{ d0: 0, d1: 999, kind: 'stone' }] },
  ];

  const clad = new MeshBuilder();
  clad.floodlit = false;
  const shop = new MeshBuilder();
  shop.floodlit = false;
  const curtain = new MeshBuilder();
  curtain.floodlit = false;
  // Trim: tag.x 0 white slabs, 1 timber fins, 2 dark steel, 3 canopy glass.
  const trim = new MeshBuilder();
  trim.floodlit = false;
  const signs = new MeshBuilder(); // the screens and the shop-sign pylon (one canvas)
  signs.floodlit = false;
  const letters = new MeshBuilder();
  letters.floodlit = false;

  /** A front's polyline, its length, and where on the ring it starts. */
  const frontLine = (f: Facade) => {
    const pts: V2[] = f.segs.map((i) => ring[i]);
    pts.push(ring[(f.segs[f.segs.length - 1] + 1) % ring.length]);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, cum, L: cum[cum.length - 1], s0: segS[f.segs[0]] };
  };
  type Line = ReturnType<typeof frontLine>;
  /** The point, direction (along the ring) and outward normal at t meters along a front. */
  const at = (ln: Line, t: number): { p: V2; dir: V2; n: V2 } => {
    let i = 0;
    while (i < ln.pts.length - 2 && ln.cum[i + 1] < t) i++;
    const [a, b] = [ln.pts[i], ln.pts[i + 1]];
    const l = ln.cum[i + 1] - ln.cum[i];
    const k = Math.max(0, Math.min(1, (t - ln.cum[i]) / l));
    const dir: V2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], dir, n: [dir[1], -dir[0]] };
  };
  /** Calls `fn` for each straight piece of a front between d0 and d1 (in ring order). */
  const pieces = (ln: Line, f: Facade, d0: number, d1: number, fn: (a: V2, b: V2, s: number, n: V2) => void) => {
    let t0 = f.fromEnd ? ln.L - d1 : d0;
    let t1 = f.fromEnd ? ln.L - d0 : d1;
    t0 = Math.max(0, t0);
    t1 = Math.min(ln.L, t1);
    for (let i = 0; i + 1 < ln.pts.length; i++) {
      const a = Math.max(t0, ln.cum[i]);
      const b = Math.min(t1, ln.cum[i + 1]);
      if (b - a < 0.01) continue;
      const [p, q] = [ln.pts[i], ln.pts[i + 1]];
      const l = ln.cum[i + 1] - ln.cum[i];
      const lerp = (t: number): V2 => [p[0] + ((q[0] - p[0]) * (t - ln.cum[i])) / l, p[1] + ((q[1] - p[1]) * (t - ln.cum[i])) / l];
      fn(lerp(a), lerp(b), ln.s0 + a, [(q[1] - p[1]) / l, -(q[0] - p[0]) / l]);
    }
  };
  /** Fills the gaps between a front's columns (sorted) with taupe, and between its ground runs with shop glass. */
  const filled = <T extends { d0: number; d1: number }>(list: T[], L: number, make: (d0: number, d1: number) => T): T[] => {
    const out: T[] = [];
    let d = 0;
    for (const c of [...list].sort((a, b) => a.d0 - b.d0)) {
      if (c.d0 > d + 0.01) out.push(make(d, c.d0));
      out.push({ ...c, d1: Math.min(c.d1, L) });
      d = Math.min(c.d1, L);
    }
    if (d < L - 0.01) out.push(make(d, L));
    return out.filter((c) => c.d1 - c.d0 > 0.01);
  };

  const g0 = base - 0.6; // below the lowest ground round the mall
  const entrances: { ln: Line; f: Facade; d0: number; d1: number; door: boolean; top: number }[] = [];
  for (const f of fronts) {
    if (!f.segs.length) continue;
    const ln = frontLine(f);
    // Cladding and curtain glass above the ground floor.
    for (const c of filled(f.columns, ln.L, (d0, d1) => ({ d0, d1, parts: full(Z.taupe) }))) {
      pieces(ln, f, c.d0, c.d1, (a, b, s) => {
        for (const p of c.parts) {
          if (p.zone === Z.glass) curtain.wall(a[0], a[1], b[0], b[1], base + p.y0, base + p.y1, base + p.y0, base + p.y1, s);
          else {
            clad.tag = [p.zone, s, Math.hypot(b[0] - a[0], b[1] - a[1]), 0];
            clad.wall(a[0], a[1], b[0], b[1], base + p.y0, base + p.y1, base + p.y0, base + p.y1, s);
          }
        }
      });
      const copper = c.parts.find((p) => p.zone === Z.copper);
      if (copper) entrances.push({ ln, f, d0: c.d0, d1: c.d1, door: false, top: copper.y1 });
    }
    // The ground floor: dark stone, or shop glass set back between stone piers under a soffit.
    for (const g of filled(f.ground, ln.L, (d0, d1) => ({ d0, d1, kind: 'glass' as const }))) {
      pieces(ln, f, g.d0, g.d1, (a, b, s, n) => {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (g.kind === 'stone') {
          clad.tag = [Z.stone, s, len, 0];
          clad.wall(a[0], a[1], b[0], b[1], g0, base + GF, g0, base + GF, s);
          return;
        }
        const ia: V2 = [a[0] - n[0] * SET, a[1] - n[1] * SET];
        const ib: V2 = [b[0] - n[0] * SET, b[1] - n[1] * SET];
        shop.wall(ia[0], ia[1], ib[0], ib[1], g0, base + GF, g0, base + GF, s);
        clad.tag = [Z.soffit, s, len, 0];
        clad.face([[a[0], base + GF, a[1]], [b[0], base + GF, b[1]], [ib[0], base + GF, ib[1]], [ia[0], base + GF, ia[1]]], [0, -1, 0], [[s, 0], [s + len, 0], [s + len, SET], [s, SET]]);
        // Stone piers, about every 7.5 m, one at each end.
        const k = Math.max(1, Math.round(len / (QUALITY.low ? 11 : 7.5)));
        const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
        for (let j = 0; j <= k; j++) {
          const t = Math.min(Math.max(j / k, 0.4 / len), 1 - 0.4 / len);
          const cx = a[0] + (b[0] - a[0]) * t - n[0] * SET * 0.5;
          const cz = a[1] + (b[1] - a[1]) * t - n[1] * SET * 0.5;
          clad.tag = [Z.stone, s + len * t, 0.8, 0];
          clad.box(cx, cz, g0, base + GF, 0.8, SET + 0.02, angle);
        }
      });
      if (g.kind === 'door') entrances.push({ ln, f, d0: g.d0, d1: g.d1, door: true, top: GF });
    }
  }

  // Entrances: dark rods in front of the copper panels, glass canopies over the doors.
  for (const e of entrances) {
    const t0 = e.f.fromEnd ? e.ln.L - e.d1 : e.d0;
    const t1 = e.f.fromEnd ? e.ln.L - e.d0 : e.d1;
    const mid = at(e.ln, (t0 + t1) / 2);
    const w = t1 - t0;
    const angle = Math.atan2(mid.dir[1], mid.dir[0]);
    const ground = terrain.heightAt(mid.p[0] + mid.n[0] * 3, mid.p[1] + mid.n[1] * 3);
    if (e.door) {
      // The canopy: a glass slab in a steel frame, 3.4 m out, hung on two ties.
      const cy = Math.min(base + GF - 0.6, ground + 5.2);
      const out = 3.4;
      const c: V2 = [mid.p[0] + mid.n[0] * out * 0.5, mid.p[1] + mid.n[1] * out * 0.5];
      trim.tag = [3, 0, 0, 0];
      trim.box(c[0], c[1], cy - 0.06, cy, w + 1.2, out, angle, true);
      trim.tag = [2, 0, 0, 0];
      for (const side of [-1, 1]) {
        const e0: V2 = [c[0] + mid.dir[0] * side * (w / 2 + 0.6), c[1] + mid.dir[1] * side * (w / 2 + 0.6)];
        trim.box(e0[0], e0[1], cy - 0.22, cy + 0.04, 0.12, out, angle, true);
        // The tie from the canopy's outer corner up to the wall.
        const lo: V3 = [e0[0] + mid.n[0] * out * 0.5, cy, e0[1] + mid.n[1] * out * 0.5];
        const hi: V3 = [e0[0] - mid.n[0] * out * 0.5, cy + 3.2, e0[1] - mid.n[1] * out * 0.5];
        rod(trim, lo, hi, 0.035);
      }
      const front: V2 = [mid.p[0] + mid.n[0] * out, mid.p[1] + mid.n[1] * out];
      trim.box(front[0], front[1], cy - 0.22, cy + 0.04, w + 1.2, 0.12, angle, true);
    } else {
      // Rods 0.35 m proud of the copper, from the canopy up half its height.
      const n = Math.max(3, Math.round(w / 1.15));
      const ry0 = base + GF - 0.4;
      const ry1 = base + GF + 0.55 * (e.top - GF);
      trim.tag = [2, 0, 0, 0];
      for (let j = 0; j < n; j++) {
        const tt = t0 + (w * (j + 0.5)) / n;
        const q = at(e.ln, tt);
        trim.box(q.p[0] + q.n[0] * 0.35, q.p[1] + q.n[1] * 0.35, ry0, ry1, 0.11, 0.11, angle);
      }
    }
  }

  // Letters and the logo (canvas, cream on transparent; lit warm white at night).
  const sign = (ln: Line, f: Facade, d: number, y: number, w: number, h: number, uv: readonly [number, number, number, number], mesh: MeshBuilder, out = 0.14) => {
    const t = f.fromEnd ? ln.L - d : d;
    const q = at(ln, t);
    // The viewer's right, facing the wall, runs against the ring.
    const r: V2 = [-q.dir[0], -q.dir[1]];
    const c: V2 = [q.p[0] + q.n[0] * out, q.p[1] + q.n[1] * out];
    const L: V3 = [c[0] - (r[0] * w) / 2, 0, c[1] - (r[1] * w) / 2];
    const R: V3 = [c[0] + (r[0] * w) / 2, 0, c[1] + (r[1] * w) / 2];
    const [u0, v0, u1, v1] = uv;
    mesh.face([[L[0], y - h / 2, L[2]], [R[0], y - h / 2, R[2]], [R[0], y + h / 2, R[2]], [L[0], y + h / 2, L[2]]], [q.n[0], 0, q.n[1]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
    return { q, c, r };
  };
  const nl = frontLine(fronts[0]);
  const el = frontLine(fronts[1]);
  sign(nl, fronts[0], 21, base + by(3) + BAND * 0.5, 10.4, 3.9, ART.letters, letters);
  sign(el, fronts[1], 28.7, base + by(2) + BAND * 0.62, 7.4, 2.85, ART.letters, letters);
  sign(el, fronts[1], 28.7, base + by(3) + BAND * 0.45, 2.9, 2.9, ART.logo, letters);

  // The LED screens on the north-east block and the shop-sign pylon, in dark frames.
  const screens: [number, number, number, number, readonly [number, number, number, number]][] = [
    // d (middle), y (middle, above base), width, height, uv
    [5.4, by(1) + 1.5, 9.8, 4.9, ART.screen1],
    [19, by(1) + 1.4, 8.4, 4.7, ART.screen2],
    [88, by(1) + 1.2, 3.4, 6.6, ART.pylon],
  ];
  for (const [d, y, w, h, uv] of screens) {
    const { r, q } = sign(nl, fronts[0], d, base + y, w, h, uv, signs, 0.36);
    trim.tag = [2, 0, 0, 0];
    trim.box(q.p[0] + q.n[0] * 0.17, q.p[1] + q.n[1] * 0.17, base + y - h / 2 - 0.15, base + y + h / 2 + 0.15, w + 0.3, 0.3, Math.atan2(r[1], r[0]), true);
  }

  // On the pavement out front: a low hedge along the north-east block, and orange bollards on the
  // drop-off lane's curb by the north entrance (the lane: OSM way 1312270600, two lanes one way).
  {
    const hedge: TreeSpot[] = [];
    for (let d = 1.2; d < 23.5; d += 1.05) {
      const q = at(nl, nl.L - d);
      const x = q.p[0] + q.n[0] * 1.25;
      const z = q.p[1] + q.n[1] * 1.25;
      hedge.push({ species: 'shrub', x, z, y: terrain.heightAt(x, z) + 0.3, scale: 0.3 + 0.06 * Math.sin(d * 7.3), bed: 'ground' });
    }
    if (!QUALITY.low) plantTrees(hedge);
    const q0 = at(nl, nl.L - 0.6);
    const q1 = at(nl, nl.L - 23.8);
    const mid: V2 = [(q0.p[0] + q1.p[0]) / 2 + q0.n[0] * 1.25, (q0.p[1] + q1.p[1]) / 2 + q0.n[1] * 1.25];
    trim.tag = [5, 0, 0, 0];
    const hy = terrain.heightAt(mid[0], mid[1]);
    trim.box(mid[0], mid[1], hy - 0.3, hy + 0.32, Math.hypot(q1.p[0] - q0.p[0], q1.p[1] - q0.p[1]), 1.5, Math.atan2(q0.dir[1], q0.dir[0]));
    const [la, lb]: [V2, V2] = [[1884, -914], [2013, -940]];
    trim.tag = [4, 0, 0, 0];
    for (let d = 52; d <= 68; d += 1.6) {
      const q = at(nl, nl.L - d);
      // Where the normal from the facade meets the lane's south edge (3.6 m from its middle line).
      const ex = lb[0] - la[0];
      const ez = lb[1] - la[1];
      const el = Math.hypot(ex, ez);
      const cross = (u: V2, v: V2) => u[0] * v[1] - u[1] * v[0];
      const t = cross([la[0] - q.p[0], la[1] - q.p[1]], [ex / el, ez / el]) / cross(q.n, [ex / el, ez / el]);
      const out = t - 3.6 / Math.abs(cross(q.n, [ex / el, ez / el])) - 0.35;
      if (!(out > 2 && out < 16)) continue;
      const x = q.p[0] + q.n[0] * out;
      const z = q.p[1] + q.n[1] * out;
      const y = terrain.heightAt(x, z);
      trim.box(x, z, y - 0.1, y + 0.8, 0.16, 0.16, 0);
    }
  }

  // The roof: a parapet round the edge, the flat roof behind it.
  const roof = new MeshBuilder();
  roof.floodlit = false;
  const parapet = offsetRing(ring, -0.45);
  roof.prism(parapet.slice().reverse(), top - 1.1, top);
  roof.cap(ring, top, true, [parapet.slice().reverse()]);
  roof.cap(parapet, top - 1.1, true);

  // The townhouses: east of the tower, set back from the edge.
  const towerEast = Math.max(...tower.map((p) => p[0])) + 4;
  const th = clipX(offsetRing(ring, -TH_SET), towerEast);
  const townGlass = new MeshBuilder();
  townGlass.floodlit = false;
  if (th.length >= 3) {
    const y0 = top - 1.1;
    townGlass.prism(th, y0, top + TH_FLOOR * 2);
    // White slabs at each floor, 0.7 m proud.
    trim.tag = [0, 0, 0, 0];
    for (let k = 1; k <= 2; k++) {
      const slab = offsetRing(th, 0.7);
      const y = top + TH_FLOOR * k;
      trim.prism(slab, y - 0.35, y);
      trim.cap(slab, y, true);
      trim.cap(slab, y - 0.35, false);
    }
    roof.cap(th, top + TH_FLOOR * 2 - 0.35, true);
    // Timber fins in pairs along the glass, about every 4.8 m.
    trim.tag = [1, 0, 0, 0];
    for (let i = 0; i < th.length; i++) {
      const [a, b] = [th[i], th[(i + 1) % th.length]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 3) continue;
      const n: V2 = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
      const angle = Math.atan2(n[1], n[0]);
      const k = Math.max(1, Math.round(len / 4.8));
      for (let j = 0; j < k; j++) {
        for (const off of QUALITY.low ? [0] : [-0.45, 0.45]) {
          const t = (j + 0.5) / k + off / len;
          const x = a[0] + (b[0] - a[0]) * t + n[0] * 0.35;
          const z = a[1] + (b[1] - a[1]) * t + n[1] * 0.35;
          trim.box(x, z, top, top + TH_FLOOR * 2 - 0.35, 0.6, 0.16, angle);
        }
      }
    }
    // Plant rooms on the townhouses' roof.
    const xs = th.map((p) => p[0]);
    const zs = th.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const ang = Math.atan2(ring[2][1] - ring[3][1], ring[2][0] - ring[3][0]);
    roof.box(cx - 30, cz - 2, top + TH_FLOOR * 2 - 0.35, top + TH_FLOOR * 2 + 2.4, 14, 8, ang);
    roof.box(cx + 35, cz + 6, top + TH_FLOOR * 2 - 0.35, top + TH_FLOOR * 2 + 2.0, 10, 7, ang);
  }

  // --- Materials ---
  const cladMat = mallCladding(base, BAND);
  const shopMat = glassMaterial({ tint: 0x262e32, floor: GF, occupancy: 1, warmth: 0.85, frame: [0.09, 0.09, 0.1], band: 0.05, mullion: 0.018 });
  const curtainMat = glassMaterial({ tint: 0x40565e, floor: BAND, occupancy: 0.7, warmth: 0.7, frame: [0.16, 0.17, 0.18], band: 0.05, mullion: 0.025 });
  const townMat = glassMaterial({ tint: 0x252d33, floor: TH_FLOOR, occupancy: 0.55, warmth: 0.8, frame: [0.12, 0.12, 0.12], band: 0.08, mullion: 0.03 });
  const roofMat = new MeshStandardMaterial({ color: 0x8a8883, roughness: 0.9 });
  const trimMat = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  patchMaterial(trimMat, 'crescent-mall-trim', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying float vTrim;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTrim = tag.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTrim;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
	diffuseColor.rgb = vTrim < 0.5 ? vec3( 0.78, 0.77, 0.74 ) : vTrim < 1.5 ? vec3( 0.42, 0.25, 0.15 ) : vTrim < 2.5 ? vec3( 0.12, 0.125, 0.13 ) : vTrim < 3.5 ? vec3( 0.45, 0.55, 0.53 ) : vTrim < 4.5 ? vec3( 0.8, 0.24, 0.08 ) : vec3( 0.24, 0.24, 0.25 );`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = vTrim > 3.5 ? 0.55 : vTrim > 2.5 ? 0.12 : vTrim > 1.5 ? 0.35 : 0.6;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = vTrim > 1.5 && vTrim < 3.5 ? 0.6 : 0.0;');
  });
  const art = mallArt();
  const letterMat = nightGlow(new MeshStandardMaterial({ map: art, alphaTest: 0.5, roughness: 0.45, metalness: 0.2 }), 'mall-letters', [1.0, 0.93, 0.8], 1.4);
  const signMat = new MeshBasicMaterial({ map: art });
  patchMaterial(signMat, 'crescent-mall-screens', (shader) => {
    // LED screens: a touch dimmer by day than at night, when they light their surroundings.
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb *= 0.8 + 0.5 * cityLights;');
  });

  const add = (b: MeshBuilder, mat: MeshStandardMaterial | MeshBasicMaterial, name: string, facade?: { column: number; y0: number }, cast = true) => {
    const g: BufferGeometry = b.build();
    if (facade) {
      const uv = g.getAttribute('uv');
      const fac = new Float32Array(uv.count * 4);
      for (let i = 0; i < uv.count; i++) {
        fac[i * 4] = uv.getX(i) / facade.column;
        fac[i * 4 + 1] = Math.max(0, uv.getY(i) - facade.y0);
        fac[i * 4 + 3] = 77;
      }
      g.setAttribute('facade', new Float32BufferAttribute(fac, 4));
    }
    const mesh = new Mesh(g, mat);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  add(clad, cladMat, 'crescent-mall');
  add(shop, shopMat, 'crescent-mall-shops', { column: 2.5, y0: base }, !QUALITY.low);
  add(curtain, curtainMat, 'crescent-mall-curtain', { column: 1.55, y0: base + GF }, !QUALITY.low);
  add(townGlass, townMat, 'crescent-mall-townhouses', { column: 1.5, y0: top - 1.1 }, !QUALITY.low);
  if (QUALITY.low) {
    // Phones: the trim in the roof's mesh, colored per vertex (one draw call fewer, no small shadows).
    const parts = [roof.build(), trim.build()];
    const trimColors = [0xc7c4bd, 0x6b4026, 0x1f2022, 0x7c8d8a, 0xc83f15, 0x3d3d40].map((h) => new Color(h));
    parts.forEach((g, k) => {
      const tag = g.getAttribute('tag');
      const n = g.getAttribute('position').count;
      g.setAttribute('color', byteColors(n, (i) => (k === 0 ? roofMat.color : trimColors[Math.min(Math.round(tag.getX(i)), 5)])));
      for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal' && a !== 'color') g.deleteAttribute(a);
    });
    const merged = new MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    const mesh = new Mesh(mergeGeometries(parts) ?? parts[0], merged);
    mesh.name = 'crescent-mall-roof';
    mesh.castShadow = false; // the cladding casts the mall's shadow
    mesh.receiveShadow = true;
    group.add(mesh);
  } else {
    add(roof, roofMat, 'crescent-mall-roof');
    add(trim, trimMat, 'crescent-mall-trim');
  }
  const lettersMesh = add(letters, letterMat, 'crescent-mall-letters', undefined, false);
  const signsMesh = add(signs, signMat, 'crescent-mall-screens', undefined, false);
  if (QUALITY.low) {
    group.remove(lettersMesh, signsMesh);
    group.add(nearOnly(lettersMesh, 900, 320), nearOnly(signsMesh, 900, 320));
  }
  return { group, footprints: [footprintFromRing(ring)] };
}

/** A square rod between two points (for ties and hangers). */
function rod(b: MeshBuilder, p: V3, q: V3, r: number): void {
  const d: V3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  const u: V3 = [d[0] / l, d[1] / l, d[2] / l];
  // Two sides perpendicular to the rod.
  let a: V3 = Math.abs(u[1]) < 0.9 ? [-u[2], 0, u[0]] : [1, 0, 0];
  const al = Math.hypot(a[0], a[1], a[2]);
  a = [(a[0] / al) * r, (a[1] / al) * r, (a[2] / al) * r];
  const c: V3 = [(u[1] * a[2] - u[2] * a[1]), (u[2] * a[0] - u[0] * a[2]), (u[0] * a[1] - u[1] * a[0])];
  const corners = [
    [a[0] + c[0], a[1] + c[1], a[2] + c[2]],
    [-a[0] + c[0], -a[1] + c[1], -a[2] + c[2]],
    [-a[0] - c[0], -a[1] - c[1], -a[2] - c[2]],
    [a[0] - c[0], a[1] - c[1], a[2] - c[2]],
  ];
  for (let i = 0; i < 4; i++) {
    const [m, n] = [corners[i], corners[(i + 1) % 4]];
    const nrm: V3 = [m[0] + n[0], m[1] + n[1], m[2] + n[2]];
    b.face(
      [
        [p[0] + m[0], p[1] + m[1], p[2] + m[2]],
        [p[0] + n[0], p[1] + n[1], p[2] + n[2]],
        [q[0] + n[0], q[1] + n[1], q[2] + n[2]],
        [q[0] + m[0], q[1] + m[1], q[2] + m[2]],
      ],
      nrm,
      [[0, 0], [1, 0], [1, l], [0, l]],
    );
  }
}

/** The part of a ring east of x = cut (Sutherland–Hodgman against one half-plane). */
function clipX(ring: V2[], cut: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const ina = a[0] >= cut;
    const inb = b[0] >= cut;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = (cut - a[0]) / (b[0] - a[0]);
      out.push([cut, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/**
 * The cladding, drawn in the shader from the wall's (meters along, height) and
 * its zone: taupe panels with clusters of pale fins, beige panels, louvre
 * columns, copper, dark vertical slats, the ground floor's dark stone with
 * recessed strips (lit from below at night) and the soffits' downlights.
 */
function mallCladding(base: number, band: number): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, metalness: 0.12 });
  const B = band.toFixed(3);
  patchMaterial(m, 'crescent-mall-cladding-2', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec2 vMallUv;\nvarying vec4 vMallTag;\nvarying float vMallUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMallUv = uv;\nvMallTag = tag;\nvMallUp = normal.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vMallUv;
varying vec4 vMallTag;
varying float vMallUp;
float mHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float mNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mHash( i ), mHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( mHash( i + vec2( 0.0, 1.0 ) ), mHash( i + 1.0 ), f.x ), f.y );
}
// 1 on a line of half width w at distance d, antialiased over f.
float mLine( float d, float w, float f ) { return 1.0 - smoothstep( w, w + f, d ); }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 mBump = vec2( 0.0 );
	float mGlow = 0.0;
	float mRough = 0.62;
	{
		vec2 p = vMallUv;
		vec2 fw = max( fwidth( p ), vec2( 1e-4 ) );
		float zone = vMallTag.x;
		float y = p.y - ${base.toFixed(3)};
		float yb = ( y - ${GF.toFixed(1)} ) / ${B};
		float bandK = floor( yb );
		float bh = ( yb - bandK ) * ${B};
		float fine = 1.0 - smoothstep( 0.04, 0.16, max( fw.x, fw.y ) );
		vec3 c = vec3( 0.3 );
		if ( zone > 6.5 ) {
			// Soffit over the shop glass, with downlights every 2.5 m.
			c = vec3( 0.14, 0.14, 0.145 );
			vec2 q = vec2( fract( p.x / 2.5 ) - 0.5, ( p.y - ${(SET / 2).toFixed(2)} ) / 2.5 );
			float spot = mLine( length( q ) * 2.5, 0.07, fw.x );
			c = mix( c, vec3( 0.85 ), spot );
			mGlow = spot * 3.0;
		} else if ( zone > 5.5 ) {
			// Dark stone with recessed strips 1.5 m apart; the strips are lit from the ground after dark.
			c = vec3( 0.2, 0.2, 0.21 ) * ( 0.9 + 0.14 * mNoise( p * vec2( 1.5, 0.6 ) ) );
			float sx = fract( p.x / 1.5 );
			float strip = smoothstep( 0.72, 0.725 + fw.x / 1.5, sx ) * ( 1.0 - smoothstep( 0.97, 0.975 + fw.x / 1.5, sx ) );
			c = mix( c, vec3( 0.085, 0.09, 0.095 ), strip );
			float jy = abs( fract( p.y / 1.2 + 0.5 ) - 0.5 ) * 1.2;
			c *= 1.0 - 0.3 * mLine( jy, 0.004, fw.y ) * fine * ( 1.0 - strip );
			mBump.x += ( mLine( abs( sx - 0.72 ), 0.01, fw.x / 1.5 ) - mLine( abs( sx - 0.97 ), 0.01, fw.x / 1.5 ) ) * 0.6 * fine;
			mGlow = strip * exp( - max( y - 1.4, 0.0 ) * 0.6 ) * 0.45;
			mRough = 0.45;
		} else if ( zone > 3.5 ) {
			// Dark vertical slats, framed.
			c = vec3( 0.16, 0.17, 0.185 );
			float sx = fract( p.x / 0.16 );
			c *= mix( mix( 0.72, 1.22, sx ), 1.0, 1.0 - fine );
			mBump.x += ( sx - 0.5 ) * 1.1 * fine;
			float u = p.x - vMallTag.y;
			float fr = min( u, vMallTag.z - u );
			c = mix( c, vec3( 0.26, 0.27, 0.28 ), mLine( fr, 0.05, fw.x ) );
			c = mix( c, vec3( 0.42, 0.42, 0.41 ), mLine( abs( bh - 0.1 ), 0.09, fw.y ) );
		} else if ( zone > 2.5 ) {
			// Copper-colored laminate in fine vertical grooves, washed with light from below at night.
			c = vec3( 0.46, 0.265, 0.16 ) * ( 0.9 + 0.16 * mNoise( vec2( p.x * 2.6, y * 0.18 ) ) );
			float g = abs( fract( p.x / 0.11 + 0.5 ) - 0.5 ) * 0.11;
			c *= 1.0 - 0.28 * mLine( g, 0.007, fw.x ) * fine;
			mRough = 0.5;
			mGlow = exp( - max( y - ${GF.toFixed(1)}, 0.0 ) * 0.22 ) * 0.07;
		} else if ( zone > 1.5 ) {
			// Dark horizontal louvres in two framed columns.
			c = vec3( 0.19, 0.2, 0.215 );
			float sy = fract( y / 0.14 );
			c *= mix( mix( 0.68, 1.3, sy ), 1.0, 1.0 - fine );
			mBump.y += ( sy - 0.5 ) * 1.2 * fine;
			float u = p.x - vMallTag.y;
			float fr = min( min( u, vMallTag.z - u ), abs( u - vMallTag.z * 0.5 ) );
			c = mix( c, vec3( 0.27, 0.28, 0.29 ), mLine( fr, 0.06, fw.x ) );
		} else if ( zone > 0.5 ) {
			// Large beige panels, two to a band.
			float pc = floor( p.x / 2.05 );
			float row = bh < ${B} * 0.72 ? 0.0 : 1.0;
			c = vec3( 0.6, 0.565, 0.515 ) * ( 0.95 + 0.07 * mHash( vec2( pc, bandK * 2.0 + row ) ) );
			float jx = abs( fract( p.x / 2.05 + 0.5 ) - 0.5 ) * 2.05;
			float jy = min( min( bh, abs( bh - ${B} * 0.72 ) ), ${B} - bh );
			c *= 1.0 - 0.45 * max( mLine( jx, 0.008, fw.x ), mLine( jy, 0.008, fw.y ) ) * fine;
			mRough = 0.55;
		} else {
			// Taupe panels 1.25 m wide, with clusters of pale fins at random along each band.
			float pc = floor( p.x / 1.25 );
			c = vec3( 0.335, 0.305, 0.275 ) * ( 0.965 + 0.05 * mHash( vec2( pc, bandK ) ) );
			float jx = abs( fract( p.x / 1.25 + 0.5 ) - 0.5 ) * 1.25;
			c *= 1.0 - 0.35 * mLine( jx, 0.006, fw.x ) * fine;
			float cs = p.x + bandK * 2.9;
			float ci = floor( cs / 6.8 );
			float cf = cs - ci * 6.8;
			float w = 1.4 + 1.8 * mHash( vec2( ci, bandK + 11.0 ) );
			float x0 = 0.3 + ( 6.1 - w ) * mHash( vec2( ci, bandK + 23.0 ) );
			float on = step( 0.22, mHash( vec2( ci, bandK + 37.0 ) ) ) * step( x0, cf ) * step( cf, x0 + w ) * step( 0.22, bh ) * step( bh, ${B} - 0.08 );
			float fx = ( fract( ( cf - x0 ) / 0.19 ) - 0.5 ) * 0.19;
			float fin = mLine( abs( fx ), 0.032, fw.x );
			float cover = mix( 0.34, fin, fine );
			c = mix( c, mix( c * 0.55, vec3( 0.7, 0.69, 0.66 ), cover ), on );
			mBump.x += on * fin * clamp( fx / 0.032, -1.0, 1.0 ) * 0.8 * fine;
			c = mix( c, vec3( 0.5, 0.5, 0.48 ), mLine( abs( bh - 0.1 ), 0.09, fw.y ) * step( 0.5, yb ) );
		}
		diffuseColor.rgb = c;
	}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mRough;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
	if ( abs( vMallUp ) < 0.5 ) {
		vec3 mUpV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
		vec3 mAlong = normalize( cross( normal, mUpV ) );
		normal = normalize( normal + mAlong * mBump.x + mUpV * mBump.y );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\tif ( cityLights > 0.0 ) totalEmissiveRadiance += vec3( 1.0, 0.8, 0.56 ) * mGlow * cityLights;',
      );
  });
  addSkyReflection(m, 0.45);
  return m;
}

/** Where each piece of artwork lies on the mall's one canvas, as [u0, v0, u1, v1]. */
const ART = {
  letters: [0, 0.609, 1, 1],
  logo: [0, 0.359, 0.25, 0.609],
  screen1: [0.25, 0.422, 0.625, 0.609],
  screen2: [0.625, 0.422, 1, 0.609],
  pylon: [0.25, 0, 0.465, 0.414],
} as const satisfies Record<string, readonly [number, number, number, number]>;

/**
 * The lettering and screens, drawn once on one canvas (see ART): "CRESCENT
 * MALL" and the crescent logo in cream on transparent; two LED screens (a warm
 * interior, a deep blue advertisement) and a pylon of shop signs as plain
 * colored tiles.
 */
function mallArt(): CanvasTexture {
  // (Phones: half the size, a quarter of the memory; it's drawn in box units, so only sharpness changes.)
  const S = QUALITY.low ? 512 : 1024;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const g = cv.getContext('2d')!;
  /** Draws into an ART region, in a box of w x h units. */
  const region = (r: readonly [number, number, number, number], w: number, h: number, draw: () => void) => {
    const [u0, v0, u1, v1] = r;
    g.save();
    g.translate(u0 * S, (1 - v1) * S);
    g.scale(((u1 - u0) * S) / w, ((v1 - v0) * S) / h);
    draw();
    g.restore();
  };
  const font = (px: number) => `600 ${px}px "Optima", "Candara", "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
  // The name, two lines, as wide as fits.
  region(ART.letters, 1024, 512, () => {
    g.fillStyle = '#f6eedf';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const line = (text: string, y: number, px: number) => {
      g.font = font(px);
      (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${Math.round(px * 0.08)}px`;
      const w = g.measureText(text).width;
      const k = Math.min(1, 980 / w);
      g.save();
      g.translate(512, y);
      g.scale(k, 1);
      g.fillText(text, 0, 0);
      g.restore();
    };
    line('CRESCENT', 120, 190);
    line('MALL', 360, 190);
  });
  // The logo: a disc with the hotel's arch cut from it and a sweep across.
  region(ART.logo, 512, 512, () => {
    const [cx, cy, R] = [256, 256, 220];
    g.fillStyle = '#f6eedf';
    g.strokeStyle = '#000';
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.ellipse(cx, cy + R * 0.55, R * 0.42, R * 0.62, 0, Math.PI, 0);
    g.lineTo(cx + R * 0.42, cy + R);
    g.lineTo(cx - R * 0.42, cy + R);
    g.closePath();
    g.fill();
    g.lineWidth = R * 0.07;
    g.beginPath();
    g.ellipse(cx, cy + R * 0.25, R * 1.1, R * 0.32, 0, Math.PI * 1.08, Math.PI * 1.92);
    g.stroke();
    g.globalCompositeOperation = 'source-over';
  });
  // Screen 1: a warm interior with a window, a sofa and armchairs.
  region(ART.screen1, 512, 512, () => {
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, '#e9dccb');
    gr.addColorStop(1, '#c9ad92');
    g.fillStyle = gr;
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#f7f1e6';
    g.fillRect(300, 60, 170, 250);
    g.fillStyle = '#d9c7b1';
    g.fillRect(383, 60, 6, 250);
    g.fillStyle = '#b98f78';
    g.fillRect(0, 380, 512, 132);
    g.fillStyle = '#d7a48c';
    for (const [x, w] of [[40, 200], [270, 90], [380, 90]]) {
      g.beginPath();
      g.roundRect(x, 300, w, 95, 26);
      g.fill();
    }
    g.fillStyle = '#efe6da';
    g.fillRect(175, 380, 120, 18);
    g.fillStyle = '#8c6a55';
    g.fillRect(60, 120, 120, 120);
  });
  // Screen 2: deep blue with a pale emblem and lines of small text.
  region(ART.screen2, 512, 512, () => {
    g.fillStyle = '#1d4f6b';
    g.fillRect(0, 0, 512, 512);
    g.strokeStyle = '#e7e0cf';
    g.fillStyle = '#e7e0cf';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(256, 170, 42, 0, Math.PI * 2);
    g.stroke();
    g.fillRect(148, 240, 216, 14);
    g.fillRect(178, 266, 156, 10);
    for (let k = 0; k < 4; k++) g.fillRect(88, 340 + k * 22, 336 - (k % 2) * 60, 6);
    g.fillRect(188, 440, 120, 16);
  });
  // The pylon: two columns of shop signs.
  region(ART.pylon, 358, 512, () => {
    g.fillStyle = '#3a3d40';
    g.fillRect(0, 0, 358, 512);
    const tiles = ['#ffffff', '#e30613', '#ffffff', '#ffffff', '#ffffff', '#111111', '#ffffff', '#ffffff', '#c8102e', '#ffffff', '#1d1d1b', '#ffffff'];
    const marks = ['#111111', '#ffffff', '#c8102e', '#111111', '#2b2b2b', '#ffffff', '#111111', '#555555', '#ffffff', '#1b3f8b', '#ffffff', '#111111'];
    for (let k = 0; k < 12; k++) {
      const x = 14 + (k % 2) * 172;
      const y = 14 + Math.floor(k / 2) * 82;
      g.fillStyle = tiles[k];
      g.fillRect(x, y, 158, 66);
      g.fillStyle = marks[k];
      g.fillRect(x + 22, y + 26, 114 - (k % 3) * 18, 16);
    }
  });
  const map = new CanvasTexture(cv);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
