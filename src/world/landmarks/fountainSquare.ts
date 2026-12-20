import { Color, Group, Mesh, ShapeUtils, Vector2, type MeshStandardMaterial } from 'three';
import { addLandmarkLamps } from '../../render/lampLight';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import type { DrapeBuilder } from '../drape';
import { GROUND_KIND } from '../groundDetail';
import { clearProps } from '../propClearings';
import { roadOverlays } from '../roads';
import type { Terrain } from '../terrain';
import { plantTrees, type TreeSpot } from '../trees';
import { buildFountains } from './fountains';
import { addFountainPaving, PAVING, PAVING_BASE } from './fountainPaving';
import { BACK_GARDEN, BEDS, CHANNEL, EAST_PASSAGE, FORECOURT, HIPPO_FOUNTAIN, MAIN_FOUNTAIN, MUSEUM, PATHS, ROUND_POOLS, SQUARE, WEST_PASSAGE } from './fountainSquareData';
import { MeshBuilder, offsetRing, toV2, type V2 } from './meshBuilder';
import { rod } from './metroPyramid';
import { nearOnly } from './nearOnly';
import { createNizamiMuseum } from './nizamiMuseum';
import { ccw, prof, sharp } from './squareKit';
import { paint, squareMaterial, SURF } from './squareMaterial';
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
  const seg = low ? 6 : 8;
  mb.ground = g;
  paint(mb, 0x4f5a53, SURF.polished);
  mb.lathe(x, z, sharp(prof(g, [[0.17, -0.1], [0.17, 0.35], [0.11, 0.45]])).concat(prof(g, [[0.08, 0.6], [0.055, 4.1]])), seg);
  // The neck: a quarter circle over and down to the lantern.
  const R = 0.42;
  let prev: [number, number, number] = [x, g + 4.1, z];
  const n = low ? 4 : 7;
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

/** Lamps along the paths, about every 16 m and to alternate sides, and round the main fountain. */
function layLamps(): void {
  const placed: V2[] = [];
  const tryAt = (x: number, z: number) => {
    if (poolDist(x, z) < 1.2 || insideRing(MUSEUM, x, z)) return;
    if (!insideRing(SQUARE, x, z) && !insideRing(WEST_PASSAGE, x, z) && !insideRing(EAST_PASSAGE, x, z) && !insideRing(FORECOURT, x, z)) return;
    if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 7)) return;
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
        s += 16;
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
function trees(planterTops: number[]): TreeSpot[] {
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
  row([-100, -459.2], [18.7, -498.2], 9, -3.4, 'broadleaf', 1.0);
  row([23.5, -503.6], [63.8, -612.1], 9, 3.4, 'broadleaf', 1.0);
  // The west end: a grove of pines and cypresses between the edge and the fountain.
  for (let i = 0; i < 70; i++) {
    const x = -128 + r() * 50;
    const z = -560 + r() * 95;
    if (!insideRing(SQUARE, x, z) || !free(x, z, 3.2, 3.5)) continue;
    if (Math.hypot(x - MAIN_FOUNTAIN[0], z - MAIN_FOUNTAIN[1]) < 20) continue;
    if (spots.some((t) => Math.hypot(t.x - x, t.z - z) < 5.5)) continue;
    const k = r();
    spots.push({ species: k < 0.5 ? 'pine' : k < 0.8 ? 'cypress' : 'broadleaf', x, z, scale: 0.8 + r() * 0.4 });
  }
  // Fan palms by the east fountains.
  for (const [x, z] of [
    [24, -572],
    [43, -588],
    [10, -594],
    [27, -560],
  ] as V2[]) {
    if (free(x, z, 1.5, 1.2)) spots.push({ species: 'palm', x, z, scale: 0.9 + r() * 0.2 });
  }
  PLANTERS.forEach(([x, z], i) => spots.push({ species: 'palm', x, z, y: planterTops[i], scale: 1.05 + r() * 0.15 }));
  return spots;
}

export function createFountainSquare(terrain: Terrain): { group: Group; footprints: Footprint[] } {
  const low = QUALITY.low;
  const group = new Group();
  group.name = 'fountain-square';

  // The square lays out its own trees and lamps.
  for (const ring of [SQUARE, WEST_PASSAGE, EAST_PASSAGE, BACK_GARDEN, FORECOURT]) clearProps(ring, { trees: true, lamps: true });
  // Paving and lawns ride in the roads' mesh, drawn over the paths OSM maps here.
  roadOverlays.push({ draw: pave, patch: (m: MeshStandardMaterial) => addFountainPaving(m) });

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
  addLandmarkLamps(LAMP_SPOTS.map(([x, z]) => ({ x, z, kind: 0, heading: 0 })));
  plantTrees(trees(tops));

  const material = squareMaterial();
  const solidMesh = new Mesh(solid.build(), material);
  solidMesh.name = 'fountain-square-solid';
  solidMesh.castShadow = !low;
  solidMesh.receiveShadow = true;
  const detailMesh = new Mesh(detail.build(), material);
  detailMesh.name = 'fountain-square-detail';
  detailMesh.castShadow = true;
  detailMesh.receiveShadow = true;
  group.add(solidMesh, nearOnly(detailMesh, 220, 90), waterFxMesh(fx, 'fountain-square-water'));
  return { group, footprints: [museum] };
}
