import { BufferGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial, ShapeUtils, Vector2, type Object3D } from 'three';
import type { Polygon } from '../data/cityData';
import { addLampLight } from '../render/lampLight';
import { DrapeBuilder } from './drape';
import type { PromenadeSite } from './boulevard';
import { addEmbankmentStone, ShoreRailing } from './embankment';
import { addGroundDetail } from './groundDetail';
import type { Terrain } from './terrain';

const EMBANKMENT_BOTTOM = -1.5; // meters; the shore wall reaches below the water
const GROUND_COLOR = 0xa29e94; // gray-beige: warmer read as dust from above
const EMBANKMENT_COLOR = 0x9a9282;

/** Part of a land ring inside one terrain cell. */
interface Chain {
  pts: number[]; // flat x, z
  closed: boolean; // a whole ring inside the cell
}

interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/**
 * The land surface draped over the terrain, cut exactly along the coastline,
 * plus a low embankment wall where the land meets the sea, with a promenade
 * railing along it near the center.
 *
 * Cells entirely on land become two triangles. Cells the coastline passes
 * through get their land part rebuilt from the coastline pieces inside them.
 */
export function createLand(
  terrain: Terrain,
  land: Polygon[],
  scale: number,
  context: { minX: number; maxX: number; minZ: number; maxZ: number },
  site: PromenadeSite | null = null,
): Object3D[] {
  const { xs, zs, nx, nz } = terrain;
  const cells = new Map<number, Chain[]>();
  const edges: number[] = []; // ax, az, bx, bz for every ring edge
  const wall = new WallBuilder(terrain);
  const railing = new ShoreRailing(terrain, site);

  // Is a segment along the context box's edge (the land's artificial boundary, not a shore)?
  const onBox = (ax: number, az: number, bx: number, bz: number) => {
    const e = 0.06;
    return (
      (Math.abs(ax - context.minX) < e && Math.abs(bx - context.minX) < e) ||
      (Math.abs(ax - context.maxX) < e && Math.abs(bx - context.maxX) < e) ||
      (Math.abs(az - context.minZ) < e && Math.abs(bz - context.minZ) < e) ||
      (Math.abs(az - context.maxZ) < e && Math.abs(bz - context.maxZ) < e)
    );
  };

  // 1. Cut every ring into per-cell chains.
  const ts: number[] = [];
  for (const polygon of land) {
    for (const stored of polygon) {
      const n = stored.length / 2;
      const px = (k: number) => stored[(k % n) * 2] * scale;
      const pz = (k: number) => stored[(k % n) * 2 + 1] * scale;
      let current: Chain | null = null;
      let currentKey = -1;
      let first: Chain | null = null;
      let firstKey = -1;
      for (let k = 0; k < n; k++) {
        const ax = px(k);
        const az = pz(k);
        const bx = px(k + 1);
        const bz = pz(k + 1);
        edges.push(ax, az, bx, bz);
        const box = onBox(ax, az, bx, bz);

        // Where the edge crosses grid lines.
        ts.length = 0;
        ts.push(0, 1);
        crossings(xs, ax, bx, ts);
        crossings(zs, az, bz, ts);
        ts.sort((a, b) => a - b);
        for (let s = 0; s + 1 < ts.length; s++) {
          const t0 = ts[s];
          const t1 = ts[s + 1];
          if (t1 - t0 < 1e-12) continue;
          const x0 = ax + (bx - ax) * t0;
          const z0 = az + (bz - az) * t0;
          const x1 = ax + (bx - ax) * t1;
          const z1 = az + (bz - az) * t1;
          const i = terrain.col((x0 + x1) / 2);
          const j = terrain.row((z0 + z1) / 2);
          const key = j * nx + i;
          if (key !== currentKey || !current) {
            current = { pts: [x0, z0], closed: false };
            currentKey = key;
            let list = cells.get(key);
            if (!list) cells.set(key, (list = []));
            list.push(current);
            if (!first) {
              first = current;
              firstKey = key;
            }
          }
          current.pts.push(x1, z1);
          if (!box) {
            wall.segment(i, j, x0, z0, x1, z1);
            railing.segment(i, j, x0, z0, x1, z1);
          }
        }
      }
      if (!first || !current) continue;
      if (first === current) {
        first.closed = true; // the whole ring is inside one cell
      } else if (firstKey === currentKey) {
        // The ring started mid-cell: join its last piece onto its first.
        first.pts = current.pts.concat(first.pts.slice(2));
        const list = cells.get(currentKey)!;
        list.splice(list.indexOf(current), 1);
      }
    }
  }

  // 2. Classify every cell and emit the land surface.
  const ground = new DrapeBuilder(terrain, 0, false);
  const rowEdges: number[] = [];
  const hits: number[] = [];
  for (let j = 0; j < nz - 1; j++) {
    const zc = (zs[j] + zs[j + 1]) / 2;
    // Edges crossing this row's center line, and where.
    hits.length = 0;
    rowEdges.length = 0;
    for (let e = 0; e < edges.length; e += 4) {
      const az = edges[e + 1];
      const bz = edges[e + 3];
      if (az > zc === bz > zc) continue;
      hits.push(edges[e] + ((zc - az) / (bz - az)) * (edges[e + 2] - edges[e]));
    }
    hits.sort((a, b) => a - b);
    let h = 0;
    for (let i = 0; i < nx - 1; i++) {
      // Land if an odd number of shore crossings lie to the left of the cell's left edge.
      while (h < hits.length && hits[h] < xs[i]) h++;
      const leftIsLand = h % 2 === 1;
      const chains = cells.get(j * nx + i);
      if (!chains) {
        // No shore inside: the whole cell is like its left edge.
        if (leftIsLand) ground.fullCell(i, j);
        continue;
      }
      const rect = { x0: xs[i], z0: zs[j], x1: xs[i + 1], z1: zs[j + 1] };
      for (const poly of cellLand(chains, rect, leftIsLand)) {
        const contour = toVectors(poly[0]);
        const holes = poly.slice(1).map(toVectors);
        const all = contour.concat(...holes);
        for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) {
          ground.triangle(all[a].x, all[a].y, all[b].x, all[b].y, all[c].x, all[c].y);
        }
      }
    }
  }

  const groundMaterial = new MeshStandardMaterial({
    color: GROUND_COLOR,
    roughness: 0.95,
    metalness: 0,
    // Pushed back in depth so the roads and areas draped on it never z-fight.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });
  addGroundDetail(groundMaterial);
  addLampLight(groundMaterial);
  const groundMesh = new Mesh(ground.build(), groundMaterial);
  groundMesh.name = 'land';
  groundMesh.receiveShadow = true;

  const wallMaterial = new MeshStandardMaterial({ color: EMBANKMENT_COLOR, roughness: 0.9, metalness: 0 });
  addEmbankmentStone(wallMaterial);
  const wallMesh = new Mesh(wall.build(), wallMaterial);
  wallMesh.name = 'embankment';
  wallMesh.receiveShadow = true;
  wallMesh.castShadow = true;
  return [groundMesh, wallMesh, railing.build()];
}

/** Adds the parameters where segment a-b crosses any of the grid lines. */
function crossings(lines: Float32Array, a: number, b: number, out: number[]): void {
  if (a === b) return;
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  // First line above lo, by binary search.
  let l = 0;
  let r = lines.length;
  while (l < r) {
    const m = (l + r) >> 1;
    if (lines[m] <= lo) l = m + 1;
    else r = m;
  }
  for (let k = l; k < lines.length && lines[k] < hi; k++) out.push((lines[k] - a) / (b - a));
}

function toVectors(ring: number[]): Vector2[] {
  const out: Vector2[] = [];
  for (let k = 0; k < ring.length; k += 2) out.push(new Vector2(ring[k], ring[k + 1]));
  return out;
}

function ringArea(ring: number[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  return a / 2;
}

function pointInRing(x: number, z: number, ring: number[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * The land inside one cell, as polygons (outer ring, then holes). Land lies to
 * the left of the chains, so following a chain to where it leaves the cell and
 * then walking the cell's edge counterclockwise to the next chain traces the
 * land's outline.
 */
function cellLand(chains: Chain[], r: Rect, leftIsLand: boolean): number[][][] {
  const w = r.x1 - r.x0;
  const h = r.z1 - r.z0;
  const perimeter = 2 * (w + h);
  const pos = (x: number, z: number) => {
    const d = [z - r.z0, r.x1 - x, r.z1 - z, x - r.x0];
    const edge = d.indexOf(Math.min(...d));
    if (edge === 0) return x - r.x0;
    if (edge === 1) return w + (z - r.z0);
    if (edge === 2) return w + h + (r.x1 - x);
    return 2 * w + h + (r.z1 - z);
  };
  const corners: [number, number, number][] = [
    [0, r.x0, r.z0],
    [w, r.x1, r.z0],
    [w + h, r.x1, r.z1],
    [2 * w + h, r.x0, r.z1],
  ];

  const open = chains.filter((c) => !c.closed);
  const loops = chains.filter((c) => c.closed);
  const polygons: number[][][] = [];

  if (open.length) {
    const entries = open.map((c) => pos(c.pts[0], c.pts[1]));
    const exits = open.map((c) => pos(c.pts[c.pts.length - 2], c.pts[c.pts.length - 1]));
    const used = new Array<boolean>(open.length).fill(false);
    for (let start = 0; start < open.length; start++) {
      if (used[start]) continue;
      const ring: number[] = [];
      let i = start;
      for (let guard = 0; guard <= open.length; guard++) {
        used[i] = true;
        ring.push(...open[i].pts);
        const from = exits[i];
        let next = -1;
        let best = Infinity;
        for (let k = 0; k < open.length; k++) {
          const d = (entries[k] - from + perimeter) % perimeter;
          if (d < best) {
            best = d;
            next = k;
          }
        }
        const passed = corners
          .map(([t, x, z]) => [(t - from + perimeter) % perimeter, x, z])
          .filter(([d]) => d > 0 && d < best)
          .sort((a, b) => a[0] - b[0]);
        for (const [, x, z] of passed) ring.push(x, z);
        if (next === start || next < 0 || used[next]) break;
        i = next;
      }
      if (ring.length >= 6 && ringArea(ring) > 0) polygons.push([ring]);
    }
  } else if (leftIsLand) {
    polygons.push([[r.x0, r.z0, r.x1, r.z0, r.x1, r.z1, r.x0, r.z1]]);
  }

  // Rings wholly inside the cell: islands stand alone, lakes are holes.
  for (const loop of loops) {
    const ring = loop.pts.slice(0, -2); // drop the repeated closing point
    if (ring.length < 6) continue;
    if (ringArea(ring) > 0) polygons.push([ring]);
  }
  for (const loop of loops) {
    const ring = loop.pts.slice(0, -2);
    if (ring.length < 6 || ringArea(ring) > 0) continue;
    polygons.find((p) => p[0] !== ring && pointInRing(ring[0], ring[1], p[0]))?.push(ring);
  }
  return polygons;
}

/** Vertical shore walls under the land's edge, following the draped surface. */
class WallBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly uvs: number[] = []; // along the wall, height
  private along = 0;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;

  constructor(private readonly terrain: Terrain) {}

  /** A wall under a coastline piece inside cell (i, j). Land is on the left, so the wall faces right. */
  segment(i: number, j: number, ax: number, az: number, bx: number, bz: number): void {
    const t = this.terrain;
    // Split where the piece crosses the cell's diagonal, so the top follows the surface exactly.
    const dx = t.xs[i + 1] - t.xs[i];
    const dz = t.zs[j + 1] - t.zs[j];
    const fa = (ax - t.xs[i]) / dx - (az - t.zs[j]) / dz;
    const fb = (bx - t.xs[i]) / dx - (bz - t.zs[j]) / dz;
    if (fa > 0 !== fb > 0 && Math.abs(fa - fb) > 1e-9) {
      const s = fa / (fa - fb);
      const mx = ax + (bx - ax) * s;
      const mz = az + (bz - az) * s;
      this.quad(i, j, ax, az, mx, mz);
      this.quad(i, j, mx, mz, bx, bz);
    } else {
      this.quad(i, j, ax, az, bx, bz);
    }
  }

  private quad(i: number, j: number, ax: number, az: number, bx: number, bz: number): void {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const nx = dz / len;
    const nz = -dx / len;
    const ta = this.terrain.heightIn(i, j, ax, az);
    const tb = this.terrain.heightIn(i, j, bx, bz);
    const y0 = EMBANKMENT_BOTTOM;
    // Counterclockwise seen from the sea: (a0, b1, b0), (a0, a1, b1).
    this.positions.push(ax, y0, az, bx, tb, bz, bx, y0, bz, ax, y0, az, ax, ta, az, bx, tb, bz);
    for (let k = 0; k < 6; k++) this.normals.push(nx, 0, nz);
    // Seen from the sea, the wall runs from b (left) to a (right).
    if (Math.abs(ax - this.lastX) > 0.01 || Math.abs(az - this.lastZ) > 0.01) this.along = 0;
    this.lastX = bx;
    this.lastZ = bz;
    const ua = -this.along;
    const ub = -(this.along + len);
    this.along += len;
    this.uvs.push(ua, y0, ub, tb, ub, y0, ua, y0, ua, ta, ub, tb);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    g.setAttribute('wallUv', new Float32BufferAttribute(this.uvs, 2));
    g.computeBoundingSphere();
    return g;
  }
}
