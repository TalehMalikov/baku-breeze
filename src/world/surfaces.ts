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
import { AREA_KINDS, type AreaKind, type CityData, type Polygon } from '../data/cityData';

/**
 * Flat layers lying on the ground (sea, parks, plazas, roads) are drawn after
 * the ground and buildings, in a fixed order, without writing depth. Each layer
 * simply paints over the previous one, so overlapping layers never z-fight.
 */
export const SURFACE_Y = 0.05; // lifted slightly; the ground also has a polygon offset

export const LAYER = { sea: 1, areas: 2, roads: 3 } as const;

/** Gray-box palette for flat layers (placeholder until the style pass). */
const AREA_COLORS: Record<AreaKind, string> = {
  sea: '#3f6a86',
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

export function surfaceMesh(geometry: BufferGeometry, material: Material, layer: number, name: string): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.renderOrder = layer;
  mesh.receiveShadow = true;
  return mesh;
}

/** Triangulates polygons in order into one flat, up-facing geometry with per-vertex colors. */
function flatGeometry(polygons: { polygon: Polygon; color: Color }[], scale: number): BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const { polygon, color } of polygons) {
    const rings = polygon.map((r) => {
      const pts: Vector2[] = [];
      for (let i = 0; i < r.length; i += 2) pts.push(new Vector2(r[i] * scale, r[i + 1] * scale));
      return pts;
    });
    const all = rings.flat();
    for (const [a, b, c] of ShapeUtils.triangulateShape(rings[0], rings.slice(1))) {
      const pa = all[a];
      let pb = all[b];
      let pc = all[c];
      if ((pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) < 0) [pb, pc] = [pc, pb];
      for (const p of [pa, pb, pc]) {
        positions.push(p.x, SURFACE_Y, p.y);
        colors.push(color.r, color.g, color.b);
      }
    }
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

/** The sea, and the smaller areas (water, green, plazas), as two meshes. */
export function createSurfaces(data: CityData): Mesh[] {
  const s = 1 / data.precision;
  const palette = Object.fromEntries(AREA_KINDS.map((k) => [k, new Color(AREA_COLORS[k])])) as Record<AreaKind, Color>;
  const sea: { polygon: Polygon; color: Color }[] = [];
  const rest: { polygon: Polygon; color: Color }[] = [];
  // Areas arrive largest first, so smaller ones draw on top within each mesh.
  for (const [kind, polygon] of data.areas) {
    const k = AREA_KINDS[kind];
    (k === 'sea' ? sea : rest).push({ polygon, color: palette[k] });
  }
  return [
    // The sea gets a smoother material so it picks up a soft sky reflection.
    surfaceMesh(flatGeometry(sea, s), surfaceMaterial({ roughness: 0.5 }), LAYER.sea, 'sea'),
    surfaceMesh(flatGeometry(rest, s), surfaceMaterial(), LAYER.areas, 'areas'),
  ];
}
