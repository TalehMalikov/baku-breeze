import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  ShapeUtils,
  Vector2,
  type Material,
} from 'three';
import { addLampLight } from '../render/lampLight';
import { AREA_KINDS, type AreaKind, type CityData, type Polygon } from '../data/cityData';
import { DrapeBuilder } from './drape';
import { addGroundDetail, GROUND_KIND } from './groundDetail';
import { addSeaWaves } from './sea';
import type { Terrain } from './terrain';

/**
 * Layers lying on the ground (sea, parks, plazas, roads) are drawn after the
 * land and buildings, in a fixed order, without writing depth. Each layer
 * simply paints over the previous one, so overlapping layers never z-fight.
 * Parks, plazas and roads are draped over the terrain; the sea is flat, with
 * waves in its shading.
 */
export const SURFACE_Y = 0.05; // the sea's surface, just above the flat ground outside the terrain
export const DRAPE_LIFT = 0.03; // draped layers float this far above the land, which also has a polygon offset

export const LAYER = { sea: 1, areas: 2, roads: 3 } as const;

/** Gray-box palette for flat layers (placeholder until the style pass). */
const AREA_COLORS: Record<AreaKind, string> = {
  // The Caspian off Baku is a turbid, slate blue-gray, not a clear ocean blue: photos of the bay
  // read about (110, 135, 160) by day.
  sea: '#52708c',
  water: '#4a7894',
  green: '#7d9568',
  plaza: '#bdb6a8',
};

export function surfaceMaterial(options: { roughness?: number; vertexColors?: boolean; color?: string } = {}): MeshStandardMaterial {
  return new MeshStandardMaterial({
    color: options.color ?? '#ffffff',
    vertexColors: options.vertexColors ?? true,
    roughness: options.roughness ?? 0.95,
    metalness: 0,
    depthWrite: false,
  });
}

function groundMaterial(): MeshStandardMaterial {
  const material = surfaceMaterial();
  addGroundDetail(material);
  addLampLight(material);
  return material;
}

function seaMaterial(): MeshStandardMaterial {
  const material = surfaceMaterial({ roughness: 0.045 });
  material.userData.snow = 0; // the Caspian doesn't freeze (render/snowCover.ts)
  addSeaWaves(material);
  return material;
}

export function surfaceMesh(geometry: BufferGeometry, material: Material, layer: number, name: string): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.renderOrder = layer;
  mesh.receiveShadow = true;
  return mesh;
}

function triangulate(polygon: Polygon, scale: number, out: (a: Vector2, b: Vector2, c: Vector2) => void): void {
  const rings = polygon.map((r) => {
    const pts: Vector2[] = [];
    for (let i = 0; i < r.length; i += 2) pts.push(new Vector2(r[i] * scale, r[i + 1] * scale));
    return pts;
  });
  const all = rings.flat();
  for (const [a, b, c] of ShapeUtils.triangulateShape(rings[0], rings.slice(1))) out(all[a], all[b], all[c]);
}

/** Triangulates polygons in order and drapes them over the terrain, with per-vertex colors. */
function drapedGeometry(polygons: { polygon: Polygon; color: Color; kind: number }[], scale: number, terrain: Terrain): BufferGeometry {
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, true);
  for (const { polygon, color, kind } of polygons) {
    builder.setColor(color);
    builder.setSurface(kind);
    triangulate(polygon, scale, (a, b, c) => builder.triangle(a.x, a.y, b.x, b.y, c.x, c.y));
  }
  return builder.build();
}

/** Triangulates polygons in order into one flat, up-facing geometry with per-vertex colors. */
/**
 * The sea is cut into tiles at most this many meters across. Its two polygons span tens of
 * kilometers, and depth interpolated across triangles that long (clipped far behind the
 * camera) is too coarse to keep the sea 5 cm above the flat ground: near the camera the
 * ground broke through in flat beige patches that came and went as you moved, worst on
 * phone GPUs. The ground is tiled the same way (ground.ts).
 */
const SEA_TILE = 500;

/** Clips triangle (a, b, c) to each grid tile it overlaps and emits the pieces as triangles. */
function clipToTiles(a: Vector2, b: Vector2, c: Vector2, tile: number, out: (a: Vector2, b: Vector2, c: Vector2) => void): void {
  const x0 = Math.floor(Math.min(a.x, b.x, c.x) / tile);
  const x1 = Math.floor(Math.max(a.x, b.x, c.x) / tile);
  const y0 = Math.floor(Math.min(a.y, b.y, c.y) / tile);
  const y1 = Math.floor(Math.max(a.y, b.y, c.y) / tile);
  if (x0 === x1 && y0 === y1) {
    out(a, b, c);
    return;
  }
  // Keeps the part of a polygon on one side of an axis-aligned line (Sutherland-Hodgman).
  const clip = (poly: Vector2[], axis: 'x' | 'y', at: number, keepBelow: boolean): Vector2[] => {
    const res: Vector2[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const pIn = keepBelow ? p[axis] <= at : p[axis] >= at;
      const qIn = keepBelow ? q[axis] <= at : q[axis] >= at;
      if (pIn) res.push(p);
      if (pIn !== qIn) {
        // Interpolate from the lower endpoint, so both triangles sharing an edge split it at the same point.
        const [lo, hi] = p[axis] < q[axis] ? [p, q] : [q, p];
        const t = (at - lo[axis]) / (hi[axis] - lo[axis]);
        res.push(new Vector2(lo.x + (hi.x - lo.x) * t, lo.y + (hi.y - lo.y) * t));
      }
    }
    return res;
  };
  for (let ix = x0; ix <= x1; ix++) {
    const strip = clip(clip([a, b, c], 'x', ix * tile, false), 'x', (ix + 1) * tile, true);
    if (strip.length < 3) continue;
    for (let iy = y0; iy <= y1; iy++) {
      const piece = clip(clip(strip, 'y', iy * tile, false), 'y', (iy + 1) * tile, true);
      for (let k = 1; k + 1 < piece.length; k++) out(piece[0], piece[k], piece[k + 1]);
    }
  }
}

function flatGeometry(polygons: { polygon: Polygon; color: Color }[], scale: number): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const { polygon, color } of polygons) {
    triangulate(polygon, scale, (ta, tb, tc) => {
      if ((tb.y - ta.y) * (tc.x - ta.x) - (tb.x - ta.x) * (tc.y - ta.y) < 0) [tb, tc] = [tc, tb];
      clipToTiles(ta, tb, tc, SEA_TILE, (pa, pb, pc) => {
        for (const p of [pa, pb, pc]) {
          positions.push(p.x, SURFACE_Y, p.y);
          colors.push(color.r, color.g, color.b);
        }
      });
    });
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const normals = new Float32Array(positions.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  g.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  g.computeBoundingSphere();
  return g;
}

/**
 * Ground a landmark paves over completely (Fountain Square): areas lying wholly
 * inside one of these flat x/z rings are left out (they would be drawn and then
 * hidden). Filled in while the landmarks are built, before the surfaces.
 */
export const areaCuts: number[][] = [];

function insideFlat(ring: readonly number[], x: number, z: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    if (ring[i + 1] > z !== ring[j + 1] > z && x < ((ring[j] - ring[i]) * (z - ring[i + 1])) / (ring[j + 1] - ring[i + 1]) + ring[i]) hit = !hit;
  }
  return hit;
}

/** Whether every point of an area's outline lies in one of the cuts. */
function paved(polygon: Polygon, scale: number): boolean {
  const r = polygon[0];
  return areaCuts.some((cut) => {
    for (let i = 0; i < r.length; i += 2) if (!insideFlat(cut, r[i] * scale, r[i + 1] * scale)) return false;
    return true;
  });
}

/** The sea, and the smaller areas (water, green, plazas) draped on the terrain, as two meshes. */
export function createSurfaces(data: CityData, terrain: Terrain): Mesh[] {
  const s = 1 / data.precision;
  const palette = Object.fromEntries(AREA_KINDS.map((k) => [k, new Color(AREA_COLORS[k])])) as Record<AreaKind, Color>;
  const sea: { polygon: Polygon; color: Color }[] = [];
  const rest: { polygon: Polygon; color: Color; kind: number }[] = [];
  const kinds: Record<AreaKind, number> = { sea: GROUND_KIND.water, water: GROUND_KIND.water, green: GROUND_KIND.grass, plaza: GROUND_KIND.plaza };
  // Areas arrive largest first, so smaller ones draw on top within each mesh.
  for (const [kind, polygon] of data.areas) {
    const k = AREA_KINDS[kind];
    if (k === 'sea') sea.push({ polygon, color: palette[k] });
    else if (areaCuts.length && paved(polygon, s)) continue;
    else rest.push({ polygon, color: palette[k], kind: kinds[k] });
  }
  return [
    // The sea is smoother and wavy: it reflects the sky and breaks a path of light toward a low sun.
    surfaceMesh(flatGeometry(sea, s), seaMaterial(), LAYER.sea, 'sea'),
    surfaceMesh(drapedGeometry(rest, s, terrain), groundMaterial(), LAYER.areas, 'areas'),
  ];
}
