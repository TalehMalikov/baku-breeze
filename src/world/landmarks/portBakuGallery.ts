import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { type MeshBuilder, ringArea, type V2 } from './meshBuilder';
import { wallFacing } from './portBakuKit';
import { PB } from './portBakuMaterial';
import { GALLERY_RING, hash1, segDist } from './portBakuSite';

/**
 * The Port Baku gallery of shops (three storeys) wrapped round the South
 * Tower, its long front on Fashion Avenue facing the park, after
 * "Port Baku Towers.jpg" (night) and "Port Baku Mall and Residence.jpg":
 * two storeys of bright shop windows between slender white columns, here and
 * there a boutique box in black glass or cream stone, a stone fascia over
 * them and a thin flat roof edge; the corner toward Neftçilər is rounded.
 */

const SHOPS = 11; // two storeys of windows
const FASCIA = 15.4;
const ROOF = 16.2;
const BAY = 7.5;

export function buildPortBakuGallery(b: MeshBuilder, terrain: Terrain): Footprint[] {
  const g = terrain.minHeightUnder(GALLERY_RING.flat()) - 0.2;
  b.ground = g;
  b.floodlit = true;
  // Round the corner toward Neftçilər (OSM's short chamfer at the ring's start).
  const ring = roundCorner(GALLERY_RING);
  const ccwRing = ringArea(ring) < 0 ? ring.slice().reverse() : ring;
  const c: V2 = [ccwRing.reduce((s, p) => s + p[0], 0) / ccwRing.length, ccwRing.reduce((s, p) => s + p[1], 0) / ccwRing.length];
  // The north side stands against the office block next door: no shops there.
  const [na, nb] = [GALLERY_RING[4], GALLERY_RING[5]];
  const offNorth = (p: V2) => segDist(p[0], p[1], na, nb);
  const hidden = (p: V2, q: V2) => offNorth(p) < 3 && offNorth(q) < 3;
  let s = 0;
  for (let i = 0; i < ccwRing.length; i++) {
    const p = ccwRing[i];
    const q = ccwRing[(i + 1) % ccwRing.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const mid: V2 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const nx = (q[1] - p[1]) / len;
    const nz = -(q[0] - p[0]) / len;
    const out: V2 = nx * (mid[0] - c[0]) + nz * (mid[1] - c[1]) >= 0 ? [nx, nz] : [-nx, -nz];
    if (hidden(p, q)) {
      s += len;
      continue;
    }
    // Bays along the edge, a white column between each.
    const bays = Math.max(1, Math.round(len / BAY));
    for (let k = 0; k < bays; k++) {
      const a: V2 = [p[0] + ((q[0] - p[0]) * k) / bays, p[1] + ((q[1] - p[1]) * k) / bays];
      const e: V2 = [p[0] + ((q[0] - p[0]) * (k + 1)) / bays, p[1] + ((q[1] - p[1]) * (k + 1)) / bays];
      const s0 = s + (len * k) / bays;
      const h = hash1(Math.round(a[0] * 7 + a[1] * 13));
      const boxKind = len > 20 && h < 0.16 ? PB.black : len > 20 && h < 0.3 ? PB.stone : -1;
      if (boxKind >= 0) {
        // A boutique's own box: a display window low down, cladding up to the fascia.
        b.tag = [PB.shop, 4.6, g, 0];
        wallFacing(b, a, e, g, g + 4.6, out, s0);
        b.tag = boxKind === PB.stone ? [PB.stone, 1, 0, 0] : [PB.black, 0, 0, 0];
        const pa: V2 = [a[0] + out[0] * 0.5, a[1] + out[1] * 0.5];
        const pe: V2 = [e[0] + out[0] * 0.5, e[1] + out[1] * 0.5];
        wallFacing(b, pa, pe, g + 4.6, g + FASCIA, out, s0);
        b.face([[a[0], g + 4.6, a[1]], [e[0], g + 4.6, e[1]], [pe[0], g + 4.6, pe[1]], [pa[0], g + 4.6, pa[1]]], [0, -1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      } else {
        b.tag = [PB.shop, 5.2, g, 0];
        wallFacing(b, a, e, g, g + 5.5, out, s0);
        b.tag = [PB.white, 0, 0, 0];
        wallFacing(b, a, e, g + 5.5, g + 6.0, out, s0);
        b.tag = [PB.shop, 4.6, g + 6.0, 0];
        wallFacing(b, a, e, g + 6.0, g + SHOPS, out, s0);
      }
      // The column (on bay boundaries).
      b.tag = [PB.white, 0, 0, 0];
      const along: V2 = [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
      const cx = a[0] + out[0] * 0.35;
      const cz = a[1] + out[1] * 0.35;
      b.box(cx, cz, g, g + FASCIA, 0.55, 0.7, Math.atan2(along[1], along[0]));
    }
    // The fascia above the windows and the roof's thin edge, standing out over the street.
    b.tag = [PB.stone, 1, 0, 0];
    wallFacing(b, p, q, g + SHOPS, g + FASCIA, out, s);
    const po: V2 = [p[0] + out[0] * 2.2, p[1] + out[1] * 2.2];
    const qo: V2 = [q[0] + out[0] * 2.2, q[1] + out[1] * 2.2];
    b.tag = [PB.white, 0, 0, 0];
    wallFacing(b, po, qo, g + FASCIA, g + ROOF, out, s);
    b.face([[p[0], g + ROOF, p[1]], [q[0], g + ROOF, q[1]], [qo[0], g + ROOF, qo[1]], [po[0], g + ROOF, po[1]]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    b.tag = [PB.soffit, 0, 2.5, 0];
    b.face([[p[0], g + FASCIA, p[1]], [q[0], g + FASCIA, q[1]], [qo[0], g + FASCIA, qo[1]], [po[0], g + FASCIA, po[1]]], [0, -1, 0], [[s, 0], [s + len, 0], [s + len, 2.2], [s, 2.2]]);
    s += len;
  }
  b.tag = [PB.roof, 0, 0, 0];
  b.cap(ccwRing, g + ROOF, true);
  return [footprintFromRing(ccwRing)];
}

/** OSM's ring with its first edge (the chamfered corner) swept into a curve. */
function roundCorner(ring: V2[]): V2[] {
  const n = ring.length;
  const p0 = ring[n - 1]; // the corner's start, on the west side
  const p1 = ring[0]; // its end, on Fashion Avenue
  const before = ring[n - 2];
  const after = ring[1];
  const towards = (a: V2, b: V2, d: number): V2 => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [a[0] + ((b[0] - a[0]) * d) / l, a[1] + ((b[1] - a[1]) * d) / l];
  };
  const a = towards(p0, before, 8);
  const d = towards(p1, after, 8);
  const curve: V2[] = [];
  for (let k = 0; k <= 10; k++) {
    const t = k / 10;
    const u = 1 - t;
    curve.push([
      u * u * u * a[0] + 3 * u * u * t * p0[0] + 3 * u * t * t * p1[0] + t * t * t * d[0],
      u * u * u * a[1] + 3 * u * u * t * p0[1] + 3 * u * t * t * p1[1] + t * t * t * d[1],
    ]);
  }
  return [...curve, ...ring.slice(1, n - 1)].filter((p, i, arr) => i === 0 || Math.hypot(p[0] - arr[i - 1][0], p[1] - arr[i - 1][1]) > 0.5);
}
