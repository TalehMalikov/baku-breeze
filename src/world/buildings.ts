import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  ShapeUtils,
  Vector2,
} from 'three';
import type { CityData } from '../data/cityData';

const TILE = 250; // meters; buildings are merged per tile so off-screen tiles get culled
const GROUND_CONTACT = 2; // buildings starting below this height block walking

/** A building footprint in meters, used for collision. */
export interface Footprint {
  rings: Float64Array[]; // flat [x0, z0, x1, z1, ...], outer first
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

class GeometryBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colors: number[] = [];

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: number): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(c, c * 0.985, c * 0.955); // faintly warm gray
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.colors, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** Small per-building brightness variation so neighbors read as separate buildings. */
function shade(id: number): number {
  const h = Math.imul(id ^ (id >>> 16), 0x45d9f3b) >>> 0;
  return 0.4 + ((h % 1000) / 1000) * 0.12;
}

function addBuilding(out: GeometryBuilder, rings: Float64Array[], height: number, minHeight: number, color: number): void {
  // Walls. Outer rings are counterclockwise in x/z and holes clockwise, so (dz, -dx) points outward.
  for (const r of rings) {
    const n = r.length / 2;
    for (let i = 0; i < n; i++) {
      const ax = r[i * 2];
      const az = r[i * 2 + 1];
      const j = (i + 1) % n;
      const bx = r[j * 2];
      const bz = r[j * 2 + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const nx = dz / len;
      const nz = -dx / len;
      // Two triangles: (a0, b1, b0) and (a0, a1, b1), counterclockwise seen from outside.
      out.vertex(ax, minHeight, az, nx, 0, nz, color);
      out.vertex(bx, height, bz, nx, 0, nz, color);
      out.vertex(bx, minHeight, bz, nx, 0, nz, color);
      out.vertex(ax, minHeight, az, nx, 0, nz, color);
      out.vertex(ax, height, az, nx, 0, nz, color);
      out.vertex(bx, height, bz, nx, 0, nz, color);
    }
  }

  // Flat roof (and a floor if the building floats, like a canopy).
  const contour: Vector2[] = [];
  const holes: Vector2[][] = [];
  rings.forEach((r, k) => {
    const pts: Vector2[] = [];
    for (let i = 0; i < r.length; i += 2) pts.push(new Vector2(r[i], r[i + 1]));
    if (k === 0) contour.push(...pts);
    else holes.push(pts);
  });
  const all = contour.concat(...holes);
  const roofColor = color * 0.86;
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) {
    const pa = all[a];
    let pb = all[b];
    let pc = all[c];
    // Make the triangle face up: the y component of (b - a) x (c - a) must be positive.
    if ((pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) < 0) [pb, pc] = [pc, pb];
    out.vertex(pa.x, height, pa.y, 0, 1, 0, roofColor);
    out.vertex(pb.x, height, pb.y, 0, 1, 0, roofColor);
    out.vertex(pc.x, height, pc.y, 0, 1, 0, roofColor);
    if (minHeight > 0) {
      out.vertex(pa.x, minHeight, pa.y, 0, -1, 0, roofColor);
      out.vertex(pc.x, minHeight, pc.y, 0, -1, 0, roofColor);
      out.vertex(pb.x, minHeight, pb.y, 0, -1, 0, roofColor);
    }
  }
}

export function createBuildings(data: CityData): { group: Group; footprints: Footprint[] } {
  const s = 1 / data.precision;
  const tiles = new Map<string, GeometryBuilder>();
  const footprints: Footprint[] = [];

  for (const [id, h, mh, , polygon] of data.buildings) {
    const rings = polygon.map((r) => Float64Array.from(r, (v) => v * s));
    const outer = rings[0];
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      minX = Math.min(minX, outer[i]);
      maxX = Math.max(maxX, outer[i]);
      minZ = Math.min(minZ, outer[i + 1]);
      maxZ = Math.max(maxZ, outer[i + 1]);
    }

    const key = `${Math.floor((minX + maxX) / 2 / TILE)},${Math.floor((minZ + maxZ) / 2 / TILE)}`;
    let tile = tiles.get(key);
    if (!tile) tiles.set(key, (tile = new GeometryBuilder()));
    addBuilding(tile, rings, h * s, mh * s, shade(id));

    if (mh * s < GROUND_CONTACT) footprints.push({ rings, minX, minZ, maxX, maxZ });
  }

  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const group = new Group();
  group.name = 'buildings';
  for (const [key, builder] of tiles) {
    const mesh = new Mesh(builder.build(), material);
    mesh.name = `buildings-${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return { group, footprints };
}
