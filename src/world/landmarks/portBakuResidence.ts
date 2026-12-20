import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { type MeshBuilder, type V2, type V3 } from './meshBuilder';
import { wallFacing } from './portBakuKit';
import { PB } from './portBakuMaterial';
import { insideRing, MALL_RING, RESIDENCE_RING } from './portBakuSite';

/**
 * Port Baku Residence (Broadway Malyan, 2013; Block A 35 storeys, 135 m),
 * after "Port Baku Mall and Residence.jpg" on Wikimedia Commons: three blocks
 * of pale limestone rise behind the mall, stepping up in terraces from about
 * a dozen storeys over the mall's roof to their full height at the back on
 * Üzeyir Hacıbəyli, the east block tallest. Their fronts and outer sides are
 * banded all round with deep balconies with glass rails over storey-high
 * glass, wrapping the corners, broken here and there by a stone pier with
 * punched windows; each step ends in a dark band standing out over its top
 * storey, a planted terrace on it. After dark lines of white LEDs run along
 * the balconies of the top storeys.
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
  const angle = Math.atan2(A[1], A[0]);
  const toW = (v: [number, number]): V2 => [A[0] * v[0] + B[0] * v[1], A[1] * v[0] + B[1] * v[1]];

  BOXES.forEach(([a0, a1, b0, b1, n], index) => {
    const top = g + topOf(n);
    // Faces: south, east, north, west (local), each running on from the last one's end.
    const faces = [
      { p: [a0, b0], q: [a1, b0], out: [0, -1] },
      { p: [a1, b0], q: [a1, b1], out: [1, 0] },
      { p: [a1, b1], q: [a0, b1], out: [0, 1] },
      { p: [a0, b1], q: [a0, b0], out: [-1, 0] },
    ].map((f) => {
      const p = f.p as [number, number];
      const q = f.q as [number, number];
      const out = f.out as [number, number];
      // What stands in front of this face, sampled along it: the face shows above that.
      let below = Infinity;
      for (let k = 1; k < 8; k++) {
        const t = k / 8;
        below = Math.min(below, heightAt(p[0] + (q[0] - p[0]) * t + out[0] * 1.5, p[1] + (q[1] - p[1]) * t + out[1] * 1.5));
      }
      const pw = world(p[0], p[1]);
      const qw = world(q[0], q[1]);
      const len = Math.hypot(qw[0] - pw[0], qw[1] - pw[1]);
      return { pw, qw, len, out: toW(out), along: [(qw[0] - pw[0]) / len, (qw[1] - pw[1]) / len] as V2, below, y0: g + below, shows: below < topOf(n) - 1 };
    });
    // The first storey of balconies a face carries (above what stands in front of it, or above the lobby).
    const firstBalcony = (f: (typeof faces)[number]) => (f.below < 1 ? firstStorey + STOREY : firstStorey + Math.ceil((f.y0 + 0.5 - firstStorey) / STOREY) * STOREY);
    faces.forEach((f, i) => {
      if (!f.shows) return;
      const { pw, qw, out, along, len } = f;
      let y0 = f.y0;
      if (f.below < 1) {
        // The lobby storey along the street: glass under a stone fascia.
        b.tag = [PB.shop, GROUND - 1.4, g, 0];
        wallFacing(b, pw, qw, g, g + GROUND - 1, out);
        b.tag = [PB.stone, 0.6, 0, 0];
        wallFacing(b, pw, qw, g + GROUND - 1, g + GROUND, out);
        y0 = g + GROUND;
      }
      b.tag = [PB.front, STOREY, firstStorey, top];
      wallFacing(b, pw, qw, y0, top, out);
      // Stone piers with punched windows stand out through the balconies on the longer faces.
      const piers = len > 34 ? [1 / 3, 2 / 3] : len > 20 ? [0.5] : [];
      b.tag = [PB.side, STOREY, firstStorey, top];
      for (const t of piers) {
        const d = BALCONY + 0.25;
        b.box(pw[0] + (qw[0] - pw[0]) * t + out[0] * d * 0.5, pw[1] + (qw[1] - pw[1]) * t + out[1] * d * 0.5, y0, top, 4.2, d, Math.atan2(along[1], along[0]));
      }
      // A balcony slab with a glass rail on every storey; they wrap round the corners where the next face has them too.
      const next = faces[(i + 1) % 4];
      const prev = faces[(i + 3) % 4];
      const from = firstBalcony(f);
      for (let y = from; y < top - 2; y += STOREY) {
        const wrapQ = next.shows && y >= firstBalcony(next) - 0.01;
        const wrapP = prev.shows && y >= firstBalcony(prev) - 0.01;
        const e0 = pw;
        const e1: V2 = wrapQ ? [qw[0] + along[0] * BALCONY, qw[1] + along[1] * BALCONY] : qw;
        const f0: V2 = [e0[0] + out[0] * BALCONY, e0[1] + out[1] * BALCONY];
        const f1: V2 = [e1[0] + out[0] * BALCONY, e1[1] + out[1] * BALCONY];
        const led = crowns.has(index) && y > top - 4.5 * STOREY ? 1 : 0;
        b.tag = [PB.slab, led, 0, 0];
        const quad = (yy: number): V3[] => [[e0[0], yy, e0[1]], [e1[0], yy, e1[1]], [f1[0], yy, f1[1]], [f0[0], yy, f0[1]]];
        const uvs: V2[] = [e0, e1, f1, f0].map(([x, z]): V2 => [x, z]);
        b.face(quad(y), [0, 1, 0], uvs);
        b.face(quad(y - 0.3), [0, -1, 0], uvs);
        wallFacing(b, f0, f1, y - 0.3, y, out);
        if (!wrapP) wallFacing(b, e0, f0, y - 0.3, y, [-along[0], -along[1]]);
        if (!wrapQ) wallFacing(b, e1, f1, y - 0.3, y, along);
        b.tag = [PB.rail, 0, 0, 0];
        const inset = BALCONY - 0.05;
        const r0: V2 = [pw[0] + out[0] * inset - (wrapP ? along[0] * inset : 0), pw[1] + out[1] * inset - (wrapP ? along[1] * inset : 0)];
        const r1: V2 = [qw[0] + out[0] * inset + (wrapQ ? along[0] * inset : 0), qw[1] + out[1] * inset + (wrapQ ? along[1] * inset : 0)];
        wallFacing(b, r0, r1, y, y + 1.1, out);
        wallFacing(b, r0, r1, y, y + 1.1, [-out[0], -out[1]]);
      }
    });
    // The roof: a dark band standing out over the top storey's balconies, a paved terrace on it.
    const c = world((a0 + a1) / 2, (b0 + b1) / 2);
    const HAT = BALCONY + 0.4;
    b.tag = [PB.dark, 0, 0, 0];
    b.box(c[0], c[1], top, top + 0.9, a1 - a0 + HAT * 2, b1 - b0 + HAT * 2, angle, true);
    b.tag = [PB.roof, 0, 0, 0];
    b.box(c[0], c[1], top + 0.9, top + 0.95, a1 - a0, b1 - b0, angle);
    if (crowns.has(index)) {
      // Plant rooms behind a dark screen.
      b.tag = [PB.dark, 0, 0, 0];
      b.box(c[0], c[1], top + 0.9, top + 4.6, (a1 - a0) * 0.6, (b1 - b0) * 0.5, angle);
    } else if (faces[0].shows) {
      // A planter along the terrace's open south edge.
      const s0 = world(a0 - HAT + 0.3, b0 - HAT + 0.3);
      const s1 = world(a1 + HAT - 0.3, b0 - HAT + 0.3);
      const s2 = world(a1 + HAT - 0.3, b0 + 1.2);
      const s3 = world(a0 - HAT + 0.3, b0 + 1.2);
      const yp = top + 1.45;
      b.tag = [PB.planting, 0, 0, 0];
      b.face([s0, s1, s2, s3].map(([x, z]): V3 => [x, yp, z]), [0, 1, 0], [s0, s1, s2, s3]);
      b.tag = [PB.stone, 1, 0, 0];
      wallFacing(b, s0, s1, top + 0.9, yp, faces[0].out);
    }
  });
  return [footprintFromRing(RESIDENCE_RING.slice().reverse())];
}
