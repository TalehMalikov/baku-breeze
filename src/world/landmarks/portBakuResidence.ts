import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { type MeshBuilder, type V2 } from './meshBuilder';
import { wallFacing } from './portBakuKit';
import { PB } from './portBakuMaterial';
import { insideRing, MALL_RING, RESIDENCE_RING } from './portBakuSite';

/**
 * Port Baku Residence (Broadway Malyan, 2013; Block A 35 storeys, 135 m),
 * after "Port Baku Mall and Residence.jpg" on Wikimedia Commons: three blocks
 * of pale limestone rise behind the mall, stepping up in terraces from about
 * a dozen storeys over the mall's roof to their full height at the back on
 * Üzeyir Hacıbəyli, the east block tallest. Their fronts and outer sides are
 * banded with deep balconies with glass rails over storey-high glass; their
 * inner sides are stone with punched windows. After dark lines of white LEDs
 * run along the balconies of the top storeys.
 */

const GROUND = 5; // the lobby storey
const STOREY = 3.4;
const MALL_TOP = 14;
const BALCONY = 1.8;

/** The local frame: `A` across the blocks (east), `B` along them (north), from the west block's south-west corner. */
const O: V2 = [1884.9, -1000.5];
const A: V2 = [0.9692, -0.2463];
const B: V2 = [-0.2463, -0.9692];
const world = (a: number, b: number): V2 => [O[0] + A[0] * a + B[0] * b, O[1] + A[1] * a + B[1] * b];

/** Blocks as [a0, a1, b0, b1, storeys] in the local frame, south to north. */
const BOXES: [number, number, number, number, number][] = [
  // West block.
  [0, 26.3, 0, 26, 12], [0, 26.3, 26, 52, 16], [0, 26.3, 52, 79, 20], [0, 26.3, 79, 105.2, 24], [0, 26.3, 105.2, 146.6, 27],
  // Middle block.
  [53.4, 85.1, -11.7, 15, 13], [53.4, 85.1, 15, 43, 18], [53.4, 85.1, 43, 73, 23], [53.4, 85.1, 73, 104.7, 27], [53.4, 85.1, 104.7, 146.6, 31],
  // East block (Block A), the tallest.
  [108.5, 143.1, -23.9, 6, 14], [108.5, 143.1, 6, 36, 20], [108.5, 143.1, 36, 66, 26], [108.5, 143.1, 66, 105, 31], [108.5, 143.1, 105, 146.7, 35],
  // The low links between them at the back.
  [26.3, 53.4, 105.2, 146.6, 14], [85.1, 108.5, 104.7, 146.7, 14],
];

const topOf = (storeys: number) => GROUND + (storeys - 1) * STOREY;

export function buildPortBakuResidence(b: MeshBuilder, terrain: Terrain): Footprint[] {
  const g = terrain.minHeightUnder(RESIDENCE_RING.flat()) - 0.2;
  b.ground = g;
  b.floodlit = false;
  const firstStorey = g + GROUND;
  // The highest roof (meters above g) at a local point: a block's, the mall's, or the ground.
  const heightAt = (a: number, bb: number): number => {
    let h = 0;
    for (const [a0, a1, b0, b1, n] of BOXES) if (a > a0 && a < a1 && bb > b0 && bb < b1) h = Math.max(h, topOf(n));
    if (h === 0) {
      const p = world(a, bb);
      if (insideRing(p[0], p[1], MALL_RING)) h = MALL_TOP;
    }
    return h;
  };
  // Which blocks are the tops of their block (their balconies carry the LED lines).
  const crowns = new Set([4, 9, 14]);

  BOXES.forEach(([a0, a1, b0, b1, n], index) => {
    const top = topOf(n);
    const corners: V2[] = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
    // Faces: south, east, north, west (local), each with its outward direction.
    const faces: { p: [number, number]; q: [number, number]; out: [number, number] }[] = [
      { p: [a0, b0], q: [a1, b0], out: [0, -1] },
      { p: [a1, b0], q: [a1, b1], out: [1, 0] },
      { p: [a1, b1], q: [a0, b1], out: [0, 1] },
      { p: [a0, b1], q: [a0, b0], out: [-1, 0] },
    ];
    for (const f of faces) {
      const len = Math.hypot(f.q[0] - f.p[0], f.q[1] - f.p[1]);
      // What stands in front of this face, sampled along it.
      let below = Infinity;
      for (let k = 1; k < 8; k++) {
        const t = k / 8;
        const a = f.p[0] + (f.q[0] - f.p[0]) * t + f.out[0] * 1.5;
        const bb = f.p[1] + (f.q[1] - f.p[1]) * t + f.out[1] * 1.5;
        below = Math.min(below, heightAt(a, bb));
      }
      if (below >= top - 1) continue;
      const pw = world(f.p[0], f.p[1]);
      const qw = world(f.q[0], f.q[1]);
      const outW: V2 = [A[0] * f.out[0] + B[0] * f.out[1], A[1] * f.out[0] + B[1] * f.out[1]];
      // Balconies on the fronts, the backs and the outer sides; punched windows on the inner sides.
      const outer = (f.out[0] === -1 && a0 === 0) || (f.out[0] === 1 && a1 > 143) || f.out[0] === 0;
      const kind = outer ? PB.front : PB.side;
      let y0 = g + below;
      if (below < 1) {
        // The lobby storey along the street: glass under a stone fascia.
        b.tag = [PB.shop, GROUND - 1.4, g, 0];
        wallFacing(b, pw, qw, g, g + GROUND - 1, outW);
        b.tag = [PB.stone, 0.6, 0, 0];
        wallFacing(b, pw, qw, g + GROUND - 1, g + GROUND, outW);
        y0 = g + GROUND;
      }
      b.tag = [kind, STOREY, firstStorey, g + top];
      wallFacing(b, pw, qw, y0, g + top, outW);
      // The parapet.
      b.tag = [PB.stone, 0.8, 0, 0];
      wallFacing(b, pw, qw, g + top, g + top + 1.1, outW);
      if (!outer) continue;
      // A balcony slab with a glass rail on every storey above what stands in front.
      const along: V2 = [(qw[0] - pw[0]) / len, (qw[1] - pw[1]) / len];
      const e0: V2 = [pw[0] + along[0] * 0.4, pw[1] + along[1] * 0.4];
      const e1: V2 = [qw[0] - along[0] * 0.4, qw[1] - along[1] * 0.4];
      const f0: V2 = [e0[0] + outW[0] * BALCONY, e0[1] + outW[1] * BALCONY];
      const f1: V2 = [e1[0] + outW[0] * BALCONY, e1[1] + outW[1] * BALCONY];
      for (let s = 1; s < n; s++) {
        const y = firstStorey + s * STOREY - STOREY;
        if (y < y0 + 0.5 || y > g + top - 2) continue;
        const led = crowns.has(index) && y > g + top - 4.5 * STOREY ? 1 : 0;
        b.tag = [PB.slab, led, 0, 0];
        b.face([[e0[0], y, e0[1]], [e1[0], y, e1[1]], [f1[0], y, f1[1]], [f0[0], y, f0[1]]], [0, 1, 0], [[e0[0], e0[1]], [e1[0], e1[1]], [f1[0], f1[1]], [f0[0], f0[1]]]);
        b.face([[e0[0], y - 0.3, e0[1]], [e1[0], y - 0.3, e1[1]], [f1[0], y - 0.3, f1[1]], [f0[0], y - 0.3, f0[1]]], [0, -1, 0], [[e0[0], e0[1]], [e1[0], e1[1]], [f1[0], f1[1]], [f0[0], f0[1]]]);
        wallFacing(b, f0, f1, y - 0.3, y, outW);
        wallFacing(b, e0, f0, y - 0.3, y, [-along[0], -along[1]]);
        wallFacing(b, e1, f1, y - 0.3, y, along);
        b.tag = [PB.rail, 0, 0, 0];
        const r0: V2 = [f0[0] - outW[0] * 0.05, f0[1] - outW[1] * 0.05];
        const r1: V2 = [f1[0] - outW[0] * 0.05, f1[1] - outW[1] * 0.05];
        wallFacing(b, r0, r1, y, y + 1.1, outW);
        wallFacing(b, r0, r1, y, y + 1.1, [-outW[0], -outW[1]]);
      }
    }
    // The roof: a terrace where a taller block rises beside it, planted along its edge.
    const ring = corners.map(([a, bb]) => world(a, bb));
    const ccwRing = ring.slice().reverse();
    b.tag = [PB.roof, 0, 0, 0];
    b.cap(ringArea2(ring) > 0 ? ring : ccwRing, g + top, true);
    if (crowns.has(index)) {
      // The crown: a dark metal frame standing above the roof, and plant rooms.
      const c = world((a0 + a1) / 2, (b0 + b1) / 2);
      const angle = Math.atan2(A[1], A[0]);
      b.tag = [PB.dark, 0, 0, 0];
      b.box(c[0], c[1], g + top, g + top + 4.2, (a1 - a0) * 0.55, (b1 - b0) * 0.45, angle);
      const frame = corners.map(([a, bb]) => world(a + (a < (a0 + a1) / 2 ? -0.6 : 0.6), bb + (bb < (b0 + b1) / 2 ? -0.6 : 0.6)));
      for (let i = 0; i < 4; i++) {
        const p = frame[i];
        const q = frame[(i + 1) % 4];
        const out: V2 = [(p[0] + q[0]) / 2 - c[0], (p[1] + q[1]) / 2 - c[1]];
        wallFacing(b, p, q, g + top + 3.0, g + top + 4.6, out);
        wallFacing(b, p, q, g + top + 3.0, g + top + 4.6, [-out[0], -out[1]]);
      }
    } else {
      // Planters along the terrace's open edges.
      b.tag = [PB.planting, 0, 0, 0];
      const inset = corners.map(([a, bb]): V2 => [a + (a === a0 ? 0.5 : -0.5), bb + (bb === b0 ? 0.5 : -0.5)]);
      const strip = (p: V2, q: V2, out: V2) => {
        const pi: V2 = [p[0] - out[0] * 1.4, p[1] - out[1] * 1.4];
        const qi: V2 = [q[0] - out[0] * 1.4, q[1] - out[1] * 1.4];
        const P = [world(p[0], p[1]), world(q[0], q[1]), world(qi[0], qi[1]), world(pi[0], pi[1])];
        b.face(P.map(([x, z]) => [x, g + top + 0.7, z]), [0, 1, 0], P.map(([x, z]) => [x, z] as V2));
      };
      strip(inset[0], inset[1], [0, -1]);
    }
  });
  return [footprintFromRing(RESIDENCE_RING.slice().reverse())];
}

function ringArea2(ring: V2[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}
