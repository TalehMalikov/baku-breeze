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
  sea: '#25526d',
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
function flatGeometry(polygons: { polygon: Polygon; color: Color }[], scale: number): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const { polygon, color } of polygons) {
    triangulate(polygon, scale, (pa, pb, pc) => {
      if ((pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) < 0) [pb, pc] = [pc, pb];
      for (const p of [pa, pb, pc]) {
        positions.push(p.x, SURFACE_Y, p.y);
        colors.push(color.r, color.g, color.b);
      }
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
    else rest.push({ polygon, color: palette[k], kind: kinds[k] });
  }
  return [
    // The sea is smoother and wavy: it reflects the sky and breaks a path of light toward a low sun.
    surfaceMesh(flatGeometry(sea, s), seaMaterial(), LAYER.sea, 'sea'),
    surfaceMesh(drapedGeometry(rest, s, terrain), groundMaterial(), LAYER.areas, 'areas'),
  ];
}
