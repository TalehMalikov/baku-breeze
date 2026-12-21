import { Color, Group, Mesh, ShapeUtils, Vector2, type MeshStandardMaterial } from 'three';
import { addLandmarkLamps } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import type { DrapeBuilder } from '../drape';
import { GROUND_KIND } from '../groundDetail';
import { clearProps } from '../propClearings';
import { roadOverlays } from '../roads';
import { areaCuts } from '../surfaces';
import type { Terrain } from '../terrain';
import { plantTrees, type TreeSpot } from '../trees';
import { buildFountains } from './fountains';
import { addFountainPaving, PAVING, PAVING_BASE } from './fountainPaving';
import { BACK_GARDEN, BEDS, CHANNEL, EAST_PASSAGE, FORECOURT, HIPPO_FOUNTAIN, MAIN_FOUNTAIN, MUSEUM, PATHS, ROUND_POOLS, SQUARE, WEST_PASSAGE } from './fountainSquareData';
import { MeshBuilder, offsetRing, toV2, type V2 } from './meshBuilder';
import { rod } from './metroPyramid';
import { nearOnly } from './nearOnly';
import { createNizamiMuseum } from './nizamiMuseum';
import { ccw, groundRange, prof, sharp } from './squareKit';
import { compact, paint, squareMaterial, SURF } from './squareMaterial';
import { FxBuilder, waterFxMesh } from './waterFx';

/**
 * Fountain Square (Fəvvarələr meydanı) and the Nizami Museum at its south
 * side, on the way up from the Old City's Double Gates. OpenStreetMap draws the
 * square as a park; after photos it is paved almost wall to wall, in blue-gray
 * setts framed by cream limestone into fish scales, with groves of pines,
 * cypresses and plane trees in kerbed beds at its edges, slender swan-neck lamps
 * along the paths, palms in round planters clad in glass mosaic, and its
 * fountains (fountains.ts).
 *
 * Draw calls: the paving and beds go into the roads' mesh (no call of their
 * own), everything solid into one mesh with one material (plus a near-only mesh
 * for small detail), the moving water into one more.
 */

/** Where the swan-neck lamps stand (filled while the square is laid out). */
const LAMP_SPOTS: V2[] = [];

const POOLS: [number, number, number][] = [
  [MAIN_FOUNTAIN[0], MAIN_FOUNTAIN[1], 7.6],
  [HIPPO_FOUNTAIN[0], HIPPO_FOUNTAIN[1], 6.2],
  [34.1, -579.8, 6.6],
  [18, -507.7, 3.2],
  ...ROUND_POOLS.map(([x, z, r]): [number, number, number] => [x, z, r + 1.2]),
];

/** Round planters clad in glass mosaic, each with a palm (x, z). */
const PLANTERS: V2[] = [
  [-14.5, -566.5],
  [-2.5, -580.5],
  [-48.5, -569],
  [32, -548],
  [-21, -507],
  [-88, -545],
];
const PLANTER_R = 2.5;

/** A tiny seeded random generator, so the square comes out the same every time. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function insideRing(ring: readonly number[], x: number, z: number): boolean {
  let hit = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2];
    const zi = ring[i * 2 + 1];
    const xj = ring[j * 2];
    const zj = ring[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz || 1;
  const t = Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / l2, 0), 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

/** Meters to the nearest footpath's center line. */
function pathDist(x: number, z: number): number {
  let d = Infinity;
  for (const p of PATHS) for (let i = 0; i + 3 < p.length; i += 2) d = Math.min(d, segDist(x, z, p[i], p[i + 1], p[i + 2], p[i + 3]));
  return d;
}

function poolDist(x: number, z: number): number {
  let d = Infinity;
  for (const [px, pz, r] of POOLS) d = Math.min(d, Math.hypot(x - px, z - pz) - r);
  // The channel: within its outline counts as in it.
  if (insideRing(CHANNEL, x, z)) return -1;
  let c = Infinity;
  for (let i = 0; i < CHANNEL.length; i += 2) {
    const j = (i + 2) % CHANNEL.length;
    c = Math.min(c, segDist(x, z, CHANNEL[i], CHANNEL[i + 1], CHANNEL[j], CHANNEL[j + 1]));
  }
  return Math.min(d, c);
}

function free(x: number, z: number, path: number, pool: number): boolean {
  if (pathDist(x, z) < path || poolDist(x, z) < pool) return false;
  for (const [px, pz] of PLANTERS) if (Math.hypot(x - px, z - pz) < PLANTER_R + pool) return false;
  return !insideRing(MUSEUM, x, z);
}

/** Drapes a (possibly concave) flat ring as the current surface. */
function drapeRing(b: DrapeBuilder, ring: readonly number[]): void {
  const pts: Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) pts.push(new Vector2(ring[i], ring[i + 1]));
  for (const [i, j, k] of ShapeUtils.triangulateShape(pts, [])) b.triangle(pts[i].x, pts[i].y, pts[j].x, pts[j].y, pts[k].x, pts[k].y);
}

/** A disc with (along, across) = meters from its middle, for the patterns that are drawn round a center. */
function drapeDisc(b: DrapeBuilder, cx: number, cz: number, r: number, n = 32): void {
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const p0x = Math.cos(a0) * r;
    const p0z = Math.sin(a0) * r;
    const p1x = Math.cos(a1) * r;
    const p1z = Math.sin(a1) * r;
    b.roadTriangle(cx, cz, cx + p0x, cz + p0z, cx + p1x, cz + p1z, [0, 0, p0x, p0z, p1x, p1z]);
  }
}

const WHITE = new Color(1, 1, 1);
const LAWN = new Color('#6f8a55');

function pave(b: DrapeBuilder): void {
  b.setColor(WHITE);
  b.setSurface(GROUND_KIND.land, PAVING_BASE + PAVING.scales);
  for (const ring of [SQUARE, WEST_PASSAGE, EAST_PASSAGE, BACK_GARDEN]) drapeRing(b, ring);
  b.setSurface(GROUND_KIND.land, PAVING_BASE + PAVING.slabs);
  drapeRing(b, FORECOURT);
  // The children's corner round the hippopotamus fountain, and pale slabs round the planters.
  b.setSurface(GROUND_KIND.land, PAVING_BASE + PAVING.ochre);
  drapeDisc(b, HIPPO_FOUNTAIN[0], HIPPO_FOUNTAIN[1], 7.4, 40);
  b.setSurface(GROUND_KIND.land, PAVING_BASE + PAVING.pale);
  for (const [x, z] of PLANTERS) drapeDisc(b, x, z, PLANTER_R + 1.6, 24);
  // Lawns in the beds.
  b.setColor(LAWN);
  b.setSurface(GROUND_KIND.grass);
  for (const ring of bedRings()) drapeRing(b, ring.flat());
}

/** The kerbed beds: OSM's woods in the square, and the garden behind the museum, set in from their edges. */
function bedRings(): V2[][] {
  return [...BEDS, BACK_GARDEN].map((r) => offsetRing(ccw(toV2(r)), -1.2));
}

/** A granite kerb along a ring, 15 cm proud of the paving, following the ground. */
function kerb(mb: MeshBuilder, terrain: Terrain, ring: V2[]): void {
  paint(mb, 0x77787a, SURF.polished);
  const outer = offsetRing(ring, 0.2);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const n = Math.max(1, Math.ceil(Math.hypot(ring[j][0] - ring[i][0], ring[j][1] - ring[i][1]) / 2));
    for (let k = 0; k < n; k++) {
      const t0 = k / n;
      const t1 = (k + 1) / n;
      const L = (p: V2[], t: number): V2 => [p[i][0] + (p[j][0] - p[i][0]) * t, p[i][1] + (p[j][1] - p[i][1]) * t];
      const a = L(outer, t0);
      const b = L(outer, t1);
      const c = L(ring, t0);
      const d = L(ring, t1);
      const ga = terrain.heightAt(a[0], a[1]);
      const gb = terrain.heightAt(b[0], b[1]);
      const gc = terrain.heightAt(c[0], c[1]);
      const gd = terrain.heightAt(d[0], d[1]);
      mb.ground = ga;
      mb.wall(a[0], a[1], b[0], b[1], ga - 0.1, ga + 0.15, gb - 0.1, gb + 0.15);
      mb.quad([a[0], ga + 0.15, a[1]], [b[0], gb + 0.15, b[1]], [d[0], gd + 0.15, d[1]], [c[0], gc + 0.15, c[1]], [[0, 0], [1, 0], [1, 0.2], [0, 0.2]]);
      mb.wall(d[0], d[1], c[0], c[1], gd - 0.1, gd + 0.15, gc - 0.1, gc + 0.15);
    }
  }
}

/** A planter: a drum clad in glass mosaic under a granite coping, full of flowers. */
function planter(mb: MeshBuilder, terrain: Terrain, x: number, z: number): number {
  const g = terrain.heightAt(x, z);
  const R = PLANTER_R;
  mb.ground = g;
  paint(mb, 0xffffff, SURF.mosaic);
  mb.lathe(x, z, prof(g, [[R, -0.4], [R, 0.66]]), 32);
  paint(mb, 0x8e8f8c, SURF.polished);
  mb.lathe(x, z, sharp(prof(g, [[R + 0.08, 0.66], [R + 0.08, 0.76], [R - 0.25, 0.76], [R - 0.25, 0.68]])), 32);
  paint(mb, 0xffffff, SURF.flowers, false);
  mb.lathe(x, z, prof(g, [[R - 0.25, 0.7], [0.6, 0.82], [0, 0.84]]), 24);
  return g + 0.8;
}

/** The swan-neck lamp of the square's paths: a slim gray-green post whose top curls over a hanging bell lantern. */
function lamp(mb: MeshBuilder, x: number, z: number, g: number, heading: number, low: boolean): void {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const seg = low ? 5 : 8;
  mb.ground = g;
  paint(mb, 0x4f5a53, SURF.polished);
  mb.lathe(x, z, sharp(prof(g, [[0.17, -0.1], [0.17, 0.35], [0.11, 0.45]])).concat(prof(g, [[0.08, 0.6], [0.055, 4.1]])), seg);
  // The neck: a quarter circle over and down to the lantern.
  const R = 0.42;
  let prev: [number, number, number] = [x, g + 4.1, z];
  const n = low ? 3 : 7;
  for (let i = 1; i <= n; i++) {
    const a = (i / n) * Math.PI * 0.75;
    const f = R - Math.cos(a) * R;
    const up = Math.sin(a) * R;
    const p: [number, number, number] = [x + c * f, g + 4.1 + up, z + s * f];
    rod(mb, prev, p, 0.04, low ? 4 : 5);
    prev = p;
  }
  const lx = x + c * (R + R * 0.7);
  const lz = z + s * (R + R * 0.7);
  rod(mb, prev, [lx, g + 4.25, lz], 0.04, low ? 4 : 5);
  mb.lathe(lx, lz, prof(g, [[0.03, 4.25], [0.05, 4.15], [0.24, 3.98], [0.25, 3.93], [0.2, 3.93]]), seg + 2);
  paint(mb, 0xfff2d8, SURF.lamp, false);
  mb.lathe(lx, lz, prof(g, [[0.2, 3.93], [0.17, 3.7], [0.08, 3.62], [0, 3.6]]), seg + 2);
}

/** Lamps along the paths, about every 13 m and to alternate sides, and round the main fountain. */
function layLamps(): void {
  const placed: V2[] = [];
  const tryAt = (x: number, z: number) => {
    if (poolDist(x, z) < 1.2 || insideRing(MUSEUM, x, z)) return;
    if (!insideRing(SQUARE, x, z) && !insideRing(WEST_PASSAGE, x, z) && !insideRing(EAST_PASSAGE, x, z) && !insideRing(FORECOURT, x, z)) return;
    if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 6)) return;
    placed.push([x, z]);
  };
  PATHS.forEach((p, n) => {
    let carry = 6;
    let side = n % 2 ? 1 : -1;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i];
      const az = p[i + 1];
      const dx = p[i + 2] - ax;
      const dz = p[i + 3] - az;
      const len = Math.hypot(dx, dz);
      let s = carry;
      while (s < len) {
        const x = ax + (dx / len) * s + (dz / len) * 2.1 * side;
        const z = az + (dz / len) * s - (dx / len) * 2.1 * side;
        tryAt(x, z);
        side = -side;
        s += 13;
      }
      carry = s - len;
    }
  });
  // Along the museum's west side, between the plane trees.
  for (let u = 6.5; u < 46; u += 9) {
    const t = u / 45.7;
    tryAt(-75.8 + (-90.5 + 75.8) * t - 0.947 * 6.2, -393.2 + (-436.5 + 393.2) * t + 0.321 * 6.2);
  }
  LAMP_SPOTS.push(...placed);
}

/** The square's trees: groves in the beds, rows along its edges and the museum, palms in the planters. */
function trees(planterTops: number[], beds: RaisedBed[]): TreeSpot[] {
  const r = rng(271);
  const spots: TreeSpot[] = [];
  const ok = (x: number, z: number) => free(x, z, 2.4, 2.2) && !LAMP_SPOTS.some(([lx, lz]) => Math.hypot(lx - x, lz - z) < 2.2);
  // Beds: plane trees, Eldar pines and cypresses on a loose 6 m grid.
  for (const ring of bedRings()) {
    const flat = ring.flat();
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (const [x, z] of ring) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    }
    for (let x = x0 + 2; x < x1; x += 6) {
      for (let z = z0 + 2; z < z1; z += 6) {
        const jx = x + (r() - 0.5) * 3;
        const jz = z + (r() - 0.5) * 3;
        if (!insideRing(flat, jx, jz) || !ok(jx, jz)) continue;
        const k = r();
        spots.push({ species: k < 0.45 ? 'broadleaf' : k < 0.75 ? 'pine' : 'cypress', x: jx, z: jz, scale: 0.85 + r() * 0.35 });
      }
    }
  }
  // Big plane trees along the museum's west side.
  for (let u = 2; u < 46; u += 6.5) {
    const t = u / 45.7;
    const x = -75.8 + (-90.5 + 75.8) * t - 0.947 * 4.6;
    const z = -393.2 + (-436.5 + 393.2) * t + 0.321 * 4.6;
    spots.push({ species: 'broadleaf', x, z, scale: 1.25 + r() * 0.15, bed: 'grate' });
  }
  // Rows along the square's long edges and its west side, in grates.
  const row = (a: V2, b: V2, every: number, off: number, species: TreeSpot['species'], scale: number) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ux = (b[0] - a[0]) / len;
    const uz = (b[1] - a[1]) / len;
    for (let s = every / 2; s < len; s += every) {
      const x = a[0] + ux * s + uz * off;
      const z = a[1] + uz * s - ux * off;
      if (!insideRing(SQUARE, x, z) || !ok(x, z)) continue;
      spots.push({ species, x, z, scale: scale * (0.9 + r() * 0.2), bed: 'grate', bedTurn: Math.atan2(uz, ux) });
    }
  };
  row([-131, -557.6], [-101.4, -464.3], 8, 4, 'broadleaf', 1.1);
  row([-131, -557.6], [-101.4, -464.3], 8, -3.5, 'broadleaf', 1.0);
  row([-81.9, -573.5], [-19.8, -593.8], 8, -3.2, 'broadleaf', 1.05);
  row([-19.8, -593.8], [0.2, -600.3], 8, -3.2, 'broadleaf', 1.0);
  row([23.5, -503.6], [63.8, -612.1], 9, 3.4, 'broadleaf', 1.0);
  // Fan palms by the east fountains (not on phones, where palms would add draw calls of their own).
  for (const [x, z] of QUALITY.low ? [] : [
    [24, -572],
    [43, -588],
    [10, -594],
    [27, -560],
  ] as V2[]) {
    if (free(x, z, 1.5, 1.2)) spots.push({ species: 'palm', x, z, scale: 0.9 + r() * 0.2 });
  }
  // Palms in the planters; on phones a clipped box, a form the city draws anyway.
  PLANTERS.forEach(([x, z], i) => spots.push({ species: QUALITY.low ? 'shrub' : 'palm', x, z, y: planterTops[i], scale: QUALITY.low ? 1.4 : 1.05 + r() * 0.15 }));
  // The raised beds: mostly tall Eldar pines, some plane trees and cypresses.
  for (const bed of beds) {
    for (const [x, z] of bed.trees) {
      const k = r();
      const species = k < 0.6 ? 'pine' : k < 0.85 ? 'broadleaf' : 'cypress';
      spots.push({ species, x, z, y: bed.top - 0.06, scale: species === 'pine' ? 1.0 + r() * 0.35 : 0.9 + r() * 0.25 });
    }
  }
  return spots;
}

/**
 * The raised beds the square's trees grow in (after photos): rounded islands
 * about half a meter high, clad in the same glass mosaic as the planters under a
 * granite coping, lawn inside, each with one to three trees uplit at night.
 */
interface RaisedBed {
  ring: V2[];
  top: number;
  trees: V2[];
}
const BED_W = 1.75;

/** A stadium (two half circles joined by straight sides) around (cx, cz), its axis at `ang`, straight part 2h long. */
function stadium(cx: number, cz: number, ang: number, h: number, w: number, n = QUALITY.low ? 5 : 9): V2[] {
  const out: V2[] = [];
  for (const end of [1, -1]) {
    const ex = cx + Math.cos(ang) * h * end;
    const ez = cz + Math.sin(ang) * h * end;
    for (let i = 0; i <= n; i++) {
      const a = ang + (end > 0 ? -Math.PI / 2 : Math.PI / 2) + (i / n) * Math.PI;
      out.push([ex + Math.cos(a) * w, ez + Math.sin(a) * w]);
    }
  }
  return ccw(out);
}

/** The direction of the nearest footpath at (x, z), radians. */
function pathHeading(x: number, z: number): number {
  let best = Infinity;
  let heading = 0;
  for (const p of PATHS) {
    for (let i = 0; i + 3 < p.length; i += 2) {
      const d = segDist(x, z, p[i], p[i + 1], p[i + 2], p[i + 3]);
      if (d < best) {
        best = d;
        heading = Math.atan2(p[i + 3] - p[i + 1], p[i + 2] - p[i]);
      }
    }
  }
  return heading;
}

function layBeds(terrain: Terrain, edgeTrees: TreeSpot[]): RaisedBed[] {
  const r = rng(913);
  const beds: { cx: number; cz: number; h: number; ang: number; ring: V2[] }[] = [];
  const lawns = [...BEDS, BACK_GARDEN];
  const clear = (ring: V2[]) =>
    ring.every(
      ([x, z]) =>
        insideRing(SQUARE, x, z) &&
        pathDist(x, z) > 2.3 &&
        poolDist(x, z) > 2.0 &&
        !insideRing(MUSEUM, x, z) &&
        !lawns.some((l) => insideRing(l, x, z)) &&
        !PLANTERS.some(([px, pz]) => Math.hypot(px - x, pz - z) < PLANTER_R + 1.8) &&
        !LAMP_SPOTS.some(([px, pz]) => Math.hypot(px - x, pz - z) < 0.9) &&
        !edgeTrees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.6),
    );
  for (let gx = -136; gx < 76; gx += 10) {
    for (let gz = -630; gz < -446; gz += 10) {
      const cx = gx + (r() - 0.5) * 5;
      const cz = gz + (r() - 0.5) * 5;
      const ang = pathHeading(cx, cz) + (r() - 0.5) * 0.5;
      for (const h of [0.7 + r() * 2.3, 0.5]) {
        if (beds.some((b) => Math.hypot(b.cx - cx, b.cz - cz) < b.h + h + BED_W * 2 + 1.4)) break;
        const ring = stadium(cx, cz, ang, h, BED_W);
        if (!clear(ring)) continue;
        beds.push({ cx, cz, h, ang, ring });
        break;
      }
    }
  }
  return beds.map(({ cx, cz, h, ang, ring }) => {
    // Phones: one tree a bed.
    const n = QUALITY.low ? 1 : h < 1.2 ? 1 : h < 2.2 ? 2 : 3;
    const trees: V2[] = [];
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : (i / (n - 1) - 0.5) * 2 * h * 0.95;
      trees.push([cx + Math.cos(ang) * t, cz + Math.sin(ang) * t]);
    }
    const [, hi] = groundRange(terrain, ring);
    return { ring, top: hi + 0.42, trees };
  });
}

function raisedBed(mb: MeshBuilder, terrain: Terrain, bed: RaisedBed): void {
  const [lo] = groundRange(terrain, bed.ring);
  const top = bed.top;
  mb.ground = lo;
  paint(mb, 0xffffff, SURF.mosaic);
  mb.prism(bed.ring, lo - 0.2, top);
  paint(mb, 0x8e8f8c, SURF.polished);
  const lip = offsetRing(bed.ring, 0.03);
  const inner = offsetRing(bed.ring, -0.24);
  mb.prism(lip, top, top + 0.07);
  mb.cap(lip, top + 0.07, true, [inner]);
  mb.prism([...inner].reverse(), top - 0.08, top + 0.07);
  paint(mb, 0xffffff, SURF.lawn, false);
  mb.cap(inner, top - 0.06, true);
  // An uplight beside each trunk.
  paint(mb, 0xfff4e0, SURF.lamp, false);
  for (const [x, z] of bed.trees) mb.lathe(x + 0.55, z, prof(top - 0.06, [[0.1, 0], [0.1, 0.03], [0, 0.04]]), 6);
}

/** What stands on the square once it's laid out (the raised beds' outlines, the trees), for the New Year fair to keep clear of. */
const LAYOUT: { beds: number[][]; boxes: number[][]; trees: V2[] } = { beds: [], boxes: [], trees: [] };

/**
 * Whether (x, z) is open paving on the square, at least `margin` meters from its
 * edge, the pools and channel, the planters, lawns and raised beds, lamps and
 * trees (false everywhere until the square is built).
 */
export function squareClear(x: number, z: number, margin: number): boolean {
  if (!LAYOUT.trees.length || !insideRing(SQUARE, x, z) || insideRing(MUSEUM, x, z)) return false;
  for (let i = 0; i < SQUARE.length; i += 2) {
    const j = (i + 2) % SQUARE.length;
    if (segDist(x, z, SQUARE[i], SQUARE[i + 1], SQUARE[j], SQUARE[j + 1]) < margin) return false;
  }
  if (poolDist(x, z) < margin) return false;
  for (const [px, pz] of PLANTERS) if (Math.hypot(x - px, z - pz) < PLANTER_R + margin) return false;
  for (const [lx, lz] of LAMP_SPOTS) if (Math.hypot(x - lx, z - lz) < 0.25 + margin) return false;
  for (const [tx, tz] of LAYOUT.trees) if (Math.hypot(x - tx, z - tz) < 0.5 + margin) return false;
  for (const [i, ring] of [...BEDS, ...LAYOUT.beds].entries()) {
    const box = LAYOUT.boxes[i];
    if (x < box[0] - margin || x > box[2] + margin || z < box[1] - margin || z > box[3] + margin) continue;
    if (insideRing(ring, x, z)) return false;
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      if (segDist(x, z, ring[i], ring[i + 1], ring[j], ring[j + 1]) < margin) return false;
    }
  }
  return true;
}

/** Meters from (x, z) to the nearest of the square's footpaths (their center lines). */
export const squarePathDist = (x: number, z: number): number => pathDist(x, z);

export function createFountainSquare(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const low = QUALITY.low;
  const group = new Group();
  group.name = 'fountain-square';

  // The square lays out its own trees and lamps.
  for (const ring of [SQUARE, WEST_PASSAGE, EAST_PASSAGE, BACK_GARDEN, FORECOURT]) clearProps(ring, { trees: true, lamps: true });
  // Paving and lawns ride in the roads' mesh, drawn over the paths OSM maps here.
  roadOverlays.push({ draw: pave, patch: (m: MeshStandardMaterial) => addFountainPaving(m) });
  // OSM's park, woods and pools under the paving are left out of the areas' mesh.
  for (const ring of [SQUARE, WEST_PASSAGE, EAST_PASSAGE, BACK_GARDEN]) areaCuts.push(offsetRing(ccw(toV2(ring)), 2).flat());

  const solid = new MeshBuilder();
  const detail = new MeshBuilder();
  const fx = new FxBuilder();
  buildFountains(terrain, { solid, detail, fx }, low);
  const museum = createNizamiMuseum(terrain, solid, detail, low);
  for (const ring of bedRings()) kerb(solid, terrain, ring);
  const tops = PLANTERS.map(([x, z]) => planter(solid, terrain, x, z));

  layLamps();
  for (const [x, z] of LAMP_SPOTS) {
    // The neck turns toward the nearest path.
    let best = Infinity;
    let heading = 0;
    for (const p of PATHS) {
      for (let i = 0; i + 3 < p.length; i += 2) {
        const d = segDist(x, z, p[i], p[i + 1], p[i + 2], p[i + 3]);
        if (d < best) {
          best = d;
          const dx = p[i + 2] - p[i];
          const dz = p[i + 3] - p[i + 1];
          const l2 = dx * dx + dz * dz || 1;
          const t = Math.min(Math.max(((x - p[i]) * dx + (z - p[i + 1]) * dz) / l2, 0), 1);
          heading = Math.atan2(p[i + 1] + dz * t - z, p[i] + dx * t - x);
        }
      }
    }
    lamp(solid, x, z, terrain.heightAt(x, z), heading, low);
  }
  // Their light is baked like the Boulevard's taller lamps': the square is bright after dark.
  addLandmarkLamps(LAMP_SPOTS.map(([x, z]) => ({ x, z, kind: 3, heading: 0 })));
  const beds = layBeds(terrain, trees(tops, []));
  for (const bed of beds) raisedBed(solid, terrain, bed);
  const planted = trees(tops, beds);
  plantTrees(planted);
  LAYOUT.beds = beds.map((b) => b.ring.flat());
  LAYOUT.boxes = [...BEDS, ...LAYOUT.beds].map((r) => {
    const xs = r.filter((_, i) => i % 2 === 0);
    const zs = r.filter((_, i) => i % 2 === 1);
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
  });
  LAYOUT.trees = planted.map((t) => [t.x, t.z]);

  const material = squareMaterial();
  const solidMesh = new Mesh(compact(solid.build()), material);
  solidMesh.name = 'fountain-square-solid';
  solidMesh.castShadow = !low;
  solidMesh.receiveShadow = true;
  group.add(solidMesh, waterFxMesh(fx, 'fountain-square-water'));
  // Small detail near the camera only, and not on phones.
  if (!low) {
    const detailMesh = new Mesh(compact(detail.build()), material);
    detailMesh.name = 'fountain-square-detail';
    detailMesh.castShadow = true;
    detailMesh.receiveShadow = true;
    group.add(nearOnly(detailMesh, 120, 0));
  }
  return { group, footprints: [museum] };
}
