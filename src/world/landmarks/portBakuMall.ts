import { footprintFromRing } from '../collision';
import type { Footprint } from '../buildings';
import type { Terrain } from '../terrain';
import { type MeshBuilder, offsetRing, ringArea, type V2, type V3 } from './meshBuilder';
import { sampleLine, smooth, strut, wallFacing } from './portBakuKit';
import { PB } from './portBakuMaterial';
import { MALL_FRONT, MALL_RING } from './portBakuSite';
import type { TreeSpot } from '../trees';

/**
 * Port Baku Mall (2013), after "Port Baku Mall and Residence.jpg" and the
 * panoramio photos on Wikimedia Commons: its rounded front on Neftçilər is a
 * broad white canopy, an oval slab with a thin edge, carried on white
 * Y-shaped columns over the drop-off lane. Under it stand a glossy black
 * boutique box crossed by lines of light, two storeys of glass onto the bright
 * atrium, and a glass drum lit with bars of pink LEDs; east of the canopy the
 * front is bronze fins over a band of shop windows. OSM's outline of the front
 * is the canopy's edge; the walls stand back under it.
 */

const CANOPY_TOP = 14;
const CANOPY_DEPTH = 1.2;
const UNDER = CANOPY_TOP - CANOPY_DEPTH;
/** Where along the front (0 west .. 1 east) the canopy ends and the fins begin. */
const CANOPY_END = 0.63;
const SET_BACK = 7.5;
const SHOP = 5.5;

/** Builds the mall into `b` (Port Baku's facade material); returns its footprint. */
export function buildPortBakuMall(b: MeshBuilder, terrain: Terrain): Footprint[] {
  const flat = MALL_RING.flat();
  const g = terrain.minHeightUnder(flat) - 0.2;
  b.ground = g;
  b.floodlit = false;
  const front = sampleLine(MALL_FRONT, 1.5, [0, 1]);
  const L = front.length;
  const u = front.s.map((s) => s / L);
  // How far the walls stand back from the canopy's edge along the front.
  const inset = u.map((t) => 1.2 + (SET_BACK - 1.2) * smooth(0.0, 0.05, t) * (1 - smooth(CANOPY_END - 0.02, CANOPY_END + 0.05, t)));
  const wall: V2[] = front.p.map((p, k) => [p[0] - front.n[k][0] * inset[k], p[1] - front.n[k][1] * inset[k]]);

  // --- The body: the walls' line along the front, then OSM's ring round the back ---
  let body: V2[] = [...wall, ...MALL_RING.slice(14)];
  if (ringArea(body) < 0) body = body.reverse();
  b.tag = [PB.roof, 0, 0, 0];
  b.cap(body, g + CANOPY_TOP - 0.3, true);
  // The back walls all stand against the Residence's blocks: only the east end shows, in fins over shops.
  {
    // East end: from the last wall point to OSM's (2029.5, -1012.7).
    const p = wall[wall.length - 1];
    const q = MALL_RING[14];
    const out: V2 = [1, -0.25];
    b.tag = [PB.shop, SHOP - 0.3, g, 0];
    wallFacing(b, p, q, g, g + SHOP, out);
    b.tag = [PB.fins, g, 0, 0];
    wallFacing(b, p, q, g + SHOP, g + CANOPY_TOP - 1, out);
    b.tag = [PB.white, 0, 0, 0];
    wallFacing(b, p, q, g + CANOPY_TOP - 1, g + CANOPY_TOP + 1.1, out);
  }

  // --- The front's walls, zone by zone ---
  const zone = (t: number) => (t < 0.2 ? 'black' : t < 0.42 ? 'glass' : t < 0.52 ? 'drum' : t < CANOPY_END ? 'entrance' : 'fins');
  for (let k = 0; k + 1 < wall.length; k++) {
    const p = wall[k];
    const q = wall[k + 1];
    const out: V2 = [(front.n[k][0] + front.n[k + 1][0]) / 2, (front.n[k][1] + front.n[k + 1][1]) / 2];
    const t = (u[k] + u[k + 1]) / 2;
    const s0 = front.s[k];
    const z = zone(t);
    if (z === 'black') {
      // Display windows in the black box's lower part, black cladding all round them.
      const shopBay = t > 0.03 && t < 0.18 && Math.floor(s0 / 6) % 2 === 0;
      if (shopBay) {
        b.tag = [PB.shop, SHOP - 0.6, g, 0];
        wallFacing(b, p, q, g, g + SHOP - 0.6, out, s0);
        b.tag = [PB.black, 0, 0, 0];
        wallFacing(b, p, q, g + SHOP - 0.6, g + UNDER, out, s0);
      } else {
        b.tag = [PB.black, 0, 0, 0];
        wallFacing(b, p, q, g, g + UNDER, out, s0);
      }
    } else if (z === 'glass' || z === 'entrance' || z === 'drum') {
      b.tag = [PB.curtain, g, 0, 0];
      wallFacing(b, p, q, g, g + UNDER, out, s0);
    } else {
      b.tag = [PB.shop, SHOP - 0.3, g, 0];
      wallFacing(b, p, q, g, g + SHOP, out, s0);
      b.tag = [PB.fins, g, 0, 0];
      wallFacing(b, p, q, g + SHOP, g + CANOPY_TOP - 1, out, s0);
      b.tag = [PB.white, 0, 0, 0];
      wallFacing(b, p, q, g + CANOPY_TOP - 1, g + CANOPY_TOP + 1.1, out, s0);
      // The shop band's thin canopy.
      const pa: V2 = [p[0] + front.n[k][0] * 1.6, p[1] + front.n[k][1] * 1.6];
      const qa: V2 = [q[0] + front.n[k + 1][0] * 1.6, q[1] + front.n[k + 1][1] * 1.6];
      b.tag = [PB.white, 0, 0, 0];
      b.face([[p[0], g + SHOP + 0.25, p[1]], [q[0], g + SHOP + 0.25, q[1]], [qa[0], g + SHOP + 0.25, qa[1]], [pa[0], g + SHOP + 0.25, pa[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      b.tag = [PB.soffit, 0, 2.4, 0];
      b.face([[p[0], g + SHOP, p[1]], [q[0], g + SHOP, q[1]], [qa[0], g + SHOP, qa[1]], [pa[0], g + SHOP, pa[1]]], [0, -1, 0], [[s0, 0], [s0 + 1.5, 0], [s0 + 1.5, 1.6], [s0, 1.6]]);
      b.tag = [PB.white, 0, 0, 0];
      wallFacing(b, pa, qa, g + SHOP, g + SHOP + 0.25, out, s0);
    }
  }
  // The glass drum with its LED bars, standing out of the front.
  {
    const k = u.findIndex((t) => t >= 0.47);
    const c: V2 = [wall[k][0] + front.n[k][0] * 0.8, wall[k][1] + front.n[k][1] * 0.8];
    const R = 7.2;
    const drum: V2[] = [];
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      drum.push([c[0] + Math.cos(a) * R, c[1] + Math.sin(a) * R]);
    }
    const ring = ringArea(drum) < 0 ? drum.reverse() : drum;
    b.tag = [PB.led, g + 0.4, UNDER - 0.4, 0];
    b.prism(ring, g, g + UNDER);
  }

  // --- The canopy: an oval slab over the front's west part ---
  const end = u.findIndex((t) => t > CANOPY_END + 0.03);
  const edge: V2[] = [];
  const root: V2[] = [];
  for (let k = 0; k < end; k++) {
    const t = u[k];
    // The edge swells out beyond OSM's line in the middle, closing in to the wall at the east end.
    const over = 0.6 + 2.2 * Math.sin(Math.PI * Math.min(t / CANOPY_END, 1)) - 3.5 * smooth(CANOPY_END - 0.06, CANOPY_END + 0.03, t);
    edge.push([front.p[k][0] + front.n[k][0] * over, front.p[k][1] + front.n[k][1] * over]);
    root.push([wall[k][0] - front.n[k][0] * 0.5, wall[k][1] - front.n[k][1] * 0.5]);
  }
  for (let k = 0; k + 1 < edge.length; k++) {
    const e0 = edge[k];
    const e1 = edge[k + 1];
    const r0 = root[k];
    const r1 = root[k + 1];
    const s0 = front.s[k];
    b.tag = [PB.white, 0, 0, 0];
    b.face([[e0[0], g + CANOPY_TOP, e0[1]], [e1[0], g + CANOPY_TOP, e1[1]], [r1[0], g + CANOPY_TOP, r1[1]], [r0[0], g + CANOPY_TOP, r0[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    b.tag = [PB.soffit, 0, 3.0, 0];
    b.face([[e0[0], g + UNDER, e0[1]], [e1[0], g + UNDER, e1[1]], [r1[0], g + UNDER, r1[1]], [r0[0], g + UNDER, r0[1]]], [0, -1, 0], [[e0[0], e0[1]], [e1[0], e1[1]], [r1[0], r1[1]], [r0[0], r0[1]]]);
    const out: V2 = front.n[k];
    b.tag = [PB.white, 0, 0, 0];
    wallFacing(b, e0, e1, g + UNDER, g + CANOPY_TOP, out, s0);
    // A glass balustrade round the roof terrace on top.
    b.tag = [PB.rail, 0, 0, 0];
    const i0: V2 = [e0[0] - out[0] * 0.6, e0[1] - out[1] * 0.6];
    const i1: V2 = [e1[0] - front.n[k + 1][0] * 0.6, e1[1] - front.n[k + 1][1] * 0.6];
    wallFacing(b, i0, i1, g + CANOPY_TOP, g + CANOPY_TOP + 1.1, out, s0);
    wallFacing(b, i0, i1, g + CANOPY_TOP, g + CANOPY_TOP + 1.1, [-out[0], -out[1]], s0);
  }
  // A strip of planting along the terrace behind the balustrade.
  b.tag = [PB.planting, 0, 0, 0];
  for (let k = 0; k + 1 < edge.length; k++) {
    const a0: V2 = [edge[k][0] - front.n[k][0] * 1.2, edge[k][1] - front.n[k][1] * 1.2];
    const a1: V2 = [edge[k + 1][0] - front.n[k + 1][0] * 1.2, edge[k + 1][1] - front.n[k + 1][1] * 1.2];
    const c0: V2 = [a0[0] - front.n[k][0] * 2.4, a0[1] - front.n[k][1] * 2.4];
    const c1: V2 = [a1[0] - front.n[k + 1][0] * 2.4, a1[1] - front.n[k + 1][1] * 2.4];
    const y = g + CANOPY_TOP + 0.5;
    b.face([[a0[0], y, a0[1]], [a1[0], y, a1[1]], [c1[0], y, c1[1]], [c0[0], y, c0[1]]], [0, 1, 0], [[a0[0], a0[1]], [a1[0], a1[1]], [c1[0], c1[1]], [c0[0], c0[1]]]);
    b.tag = [PB.stone, 1, 0, 0];
    wallFacing(b, a0, a1, g + CANOPY_TOP, y, front.n[k]);
    b.tag = [PB.planting, 0, 0, 0];
  }

  // --- The Y columns under the canopy's middle ---
  b.tag = [PB.white, 0, 0, 0];
  for (const t of [0.21, 0.275, 0.34, 0.405, 0.555]) {
    const k = u.findIndex((v) => v >= t);
    if (k < 0) continue;
    const n = front.n[k];
    const tang: V2 = [-n[1], n[0]];
    const c: V2 = [front.p[k][0] - n[0] * 2.4, front.p[k][1] - n[1] * 2.4];
    const fork = g + 6.2;
    strut(b, [c[0], g, c[1]], [c[0], fork, c[1]], 0.42, 0.55, 10);
    for (const side of [-1, 1]) {
      const top: V3 = [c[0] + tang[0] * side * 3.6 - n[0] * 1.2, g + UNDER + 0.1, c[1] + tang[1] * side * 3.6 - n[1] * 1.2];
      strut(b, [c[0], fork - 0.4, c[1]], top, 0.45, 0.3, 10);
    }
  }

  roofGarden(b, g + CANOPY_TOP - 0.3);

  const fp: Footprint[] = [footprintFromRing(offsetRing(body, -0.3))];
  return fp;
}

/** The Residence's frame (see portBakuResidence.ts): `a` east across the blocks, `b` north along them. */
const RO: V2 = [1884.9, -1000.5];
const RA: V2 = [0.9692, -0.2463];
const RB: V2 = [-0.2463, -0.9692];
const local = (a: number, bb: number): V2 => [RO[0] + RA[0] * a + RB[0] * bb, RO[1] + RA[1] * a + RB[1] * bb];

/** Trees the mall's roof carries (planted with the city's trees by portBakuGround.ts). */
export const MALL_ROOF_TREES: TreeSpot[] = [];

/**
 * The roof over the shops: on the front an oval skylight over the atrium and
 * a terrace with pines in planters behind the canopy's rail; between the
 * Residence's blocks private gardens of lawn and shrubs in raised beds, with
 * plant rooms at the back.
 */
function roofGarden(b: MeshBuilder, roof: number): void {
  // The skylight: an oval of glass on a dark frame over the atrium behind the entrance.
  const sky: V2[] = [];
  const c: V2 = [1961, -985];
  for (let i = 0; i < 36; i++) {
    const t = (i / 36) * Math.PI * 2;
    sky.push([c[0] + Math.cos(t) * 14, c[1] + Math.sin(t) * 6.5]);
  }
  const ring = ringArea(sky) < 0 ? sky.reverse() : sky;
  b.tag = [PB.dark, 0, 0, 0];
  b.prism(ring, roof, roof + 0.9);
  b.tag = [PB.curtain, roof - 1.5, 0, 0];
  b.cap(ring, roof + 0.9, true);
  // Raised beds with pines along the front terrace, behind the canopy's planting strip.
  const bed = (p: V2, q: V2, width: number, h: number) => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n: V2 = [-(q[1] - p[1]) / len, (q[0] - p[0]) / len];
    const corners: V2[] = [
      [p[0] - n[0] * width * 0.5, p[1] - n[1] * width * 0.5],
      [q[0] - n[0] * width * 0.5, q[1] - n[1] * width * 0.5],
      [q[0] + n[0] * width * 0.5, q[1] + n[1] * width * 0.5],
      [p[0] + n[0] * width * 0.5, p[1] + n[1] * width * 0.5],
    ];
    const r = ringArea(corners) < 0 ? corners.reverse() : corners;
    b.tag = [PB.stone, 1, 0, 0];
    b.prism(r, roof, roof + h);
    b.tag = [PB.planting, 0, 0, 0];
    b.cap(r, roof + h, true);
  };
  for (const [p, q] of [
    [[1922, -985], [1934, -978]],
    [[1982, -974], [1996, -978.5]],
    [[2006, -990], [2015, -996]],
  ] as [V2, V2][]) {
    bed(p, q, 2.6, 0.6);
    for (let t = 0.15; t < 0.95; t += 0.35) {
      MALL_ROOF_TREES.push({ species: 'pine', x: p[0] + (q[0] - p[0]) * t, z: p[1] + (q[1] - p[1]) * t, y: roof + 0.6, scale: 0.55 });
    }
  }
  // The gardens between the blocks: lawn beds along a middle path, shrubs and small trees, plant rooms at the back.
  for (const [a0, a1, from, to] of [
    [26.3, 53.4, 2, 104],
    [85.1, 108.5, -8, 103],
  ]) {
    const mid = (a0 + a1) / 2;
    for (let bb = from + 3; bb + 14 < to - 12; bb += 17) {
      for (const side of [-1, 1]) {
        const x0 = side < 0 ? a0 + 2.5 : mid + 1.8;
        const x1 = side < 0 ? mid - 1.8 : a1 - 2.5;
        bed(local(x0, bb + 7), local(x1, bb + 7), 14, 0.45);
        MALL_ROOF_TREES.push({ species: (bb / 17) % 2 < 1 ? 'olive' : 'cypress', x: local((x0 + x1) / 2, bb + 7)[0], z: local((x0 + x1) / 2, bb + 7)[1], y: roof + 0.45, scale: 0.6 });
      }
    }
    b.tag = [PB.dark, 0, 0, 0];
    const pr = local(mid, to - 6);
    b.box(pr[0], pr[1], roof, roof + 3.2, (a1 - a0) * 0.6, 7, Math.atan2(RA[1], RA[0]));
  }
}
