import { BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, ShapeUtils, Vector2 } from 'three';
import { FACADE_STYLES, type CityData, type FacadeStyle } from '../data/cityData';
import { createFacadeMaterial } from './facades/material';
import { STYLE_SPECS, type StyleSpec } from './facades/styles';
import { RooftopClutter } from './rooftops';
import type { Terrain } from './terrain';

const TILE = 250; // meters; buildings are merged per tile so off-screen tiles get culled
const GROUND_CONTACT = 2; // buildings starting below this height block walking
const SINK = 0.1; // meters: walls start a little below the lowest ground under them
const CORNER = Math.cos((35 * Math.PI) / 180); // edges turning more than this start a new facade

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
  readonly facade: number[] = [];
  readonly facade2: number[] = [];
  readonly tint: number[] = [];

  vertex(x: number, y: number, z: number, n: readonly number[], f: readonly number[], f2: readonly number[], c: Color): void {
    this.positions.push(x, y, z);
    this.normals.push(n[0], n[1], n[2]);
    this.facade.push(f[0], f[1], f[2], f[3]);
    this.facade2.push(f2[0], f2[1], f2[2], f2[3]);
    this.tint.push(c.r, c.g, c.b);
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.normals, 3));
    g.setAttribute('facade', new Float32BufferAttribute(this.facade, 4));
    g.setAttribute('facade2', new Float32BufferAttribute(this.facade2, 4));
    g.setAttribute('tint', new Float32BufferAttribute(this.tint, 3));
    g.computeBoundingSphere();
    return g;
  }
}

function hash(id: number): number {
  return Math.imul(id ^ (id >>> 16), 0x45d9f3b) >>> 0;
}

function pick<T>(list: T[], id: number, salt: number): T {
  return list[hash(id * 7 + salt) % list.length];
}

/** Wall and roof colors for one building: a palette color with a little brightness jitter. */
function colors(spec: StyleSpec, id: number): { wall: Color; roof: Color } {
  const jitter = 0.95 + ((hash(id * 13) % 1000) / 1000) * 0.1;
  return {
    wall: new Color(pick(spec.walls, id, 1)).multiplyScalar(jitter),
    roof: new Color(pick(spec.roofs, id, 2)),
  };
}

/** Storey layout above the ground: ground floor, storey height, start of the top band, wall top. */
function storeys(spec: StyleSpec, above: number): [number, number, number, number] {
  const top = Math.min(spec.top, above * 0.15);
  const avail = above - top;
  if (avail < spec.ground * 1.3) return [Math.max(avail, 0.01), spec.floor, avail, above];
  const floors = Math.max(Math.round((avail - spec.ground) / spec.floor), 1);
  return [spec.ground, (avail - spec.ground) / floors, avail, above];
}

/**
 * Splits a ring into runs of edges that continue in roughly the same direction,
 * so a curved facade drawn as many short edges still gets whole window bays.
 */
function runs(r: Float64Array): number[][] {
  const n = r.length / 2;
  const dir = (i: number) => {
    const j = (i + 1) % n;
    const dx = r[j * 2] - r[i * 2];
    const dz = r[j * 2 + 1] - r[i * 2 + 1];
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  const corner = (i: number) => {
    const a = dir((i - 1 + n) % n);
    const b = dir(i);
    return a[0] * b[0] + a[1] * b[1] < CORNER;
  };
  let start = 0;
  while (start < n && !corner(start)) start++;
  if (start === n) start = 0; // a smooth closed curve (a round building): one run all the way around
  const out: number[][] = [];
  let current: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (k > 0 && corner(i)) {
      out.push(current);
      current = [];
    }
    current.push(i);
  }
  out.push(current);
  return out;
}

function addBuilding(
  out: GeometryBuilder,
  rings: Float64Array[],
  height: number,
  minHeight: number,
  floating: boolean,
  ground: number,
  id: number,
  style: FacadeStyle,
): number {
  const spec = STYLE_SPECS[style];
  const styleIndex = FACADE_STYLES.indexOf(style);
  const { wall: wallColor, roof: roofColor } = colors(spec, id);
  const above = height - ground;
  const layout = storeys(spec, above);
  // A parapet hides the roof, except on small or floating structures.
  const parapet = !floating && above > 4 ? Math.min(spec.parapet, above * 0.2) : 0;
  const roofY = height - parapet;

  // Walls. Outer rings are counterclockwise in x/z and holes clockwise, so (dz, -dx) points outward.
  // u counts bays from the right end of each run as seen from outside, so tiles aren't mirrored.
  let runIndex = 0;
  for (const r of rings) {
    const n = r.length / 2;
    for (const run of runs(r)) {
      const lengths = run.map((i) => {
        const j = (i + 1) % n;
        return Math.hypot(r[j * 2] - r[i * 2], r[j * 2 + 1] - r[i * 2 + 1]);
      });
      const total = lengths.reduce((a, b) => a + b, 0);
      const bays = total >= spec.bay * 0.6 ? Math.max(Math.round(total / spec.bay), 1) : 0;
      const unit = bays ? total / bays : spec.bay;
      const seed = (hash(id * 31 + runIndex++) % 9973) / 9973;
      const code = styleIndex + 8 * bays;
      let s = 0;
      run.forEach((i, k) => {
        const j = (i + 1) % n;
        const ax = r[i * 2];
        const az = r[i * 2 + 1];
        const bx = r[j * 2];
        const bz = r[j * 2 + 1];
        const len = lengths[k];
        if (len < 1e-6) return;
        const nrm = [(bz - az) / len, 0, -(bx - ax) / len];
        const ua = (total - s) / unit;
        const ub = (total - s - len) / unit;
        s += len;
        const v0 = minHeight - ground;
        // Two triangles: (a0, b1, b0) and (a0, a1, b1), counterclockwise seen from outside.
        out.vertex(ax, minHeight, az, nrm, [ua, v0, seed, code], layout, wallColor);
        out.vertex(bx, height, bz, nrm, [ub, above, seed, code], layout, wallColor);
        out.vertex(bx, minHeight, bz, nrm, [ub, v0, seed, code], layout, wallColor);
        out.vertex(ax, minHeight, az, nrm, [ua, v0, seed, code], layout, wallColor);
        out.vertex(ax, height, az, nrm, [ua, above, seed, code], layout, wallColor);
        out.vertex(bx, height, bz, nrm, [ub, above, seed, code], layout, wallColor);
        if (parapet > 0) {
          // The back of the parapet, facing the roof: a blank wall (no bays, low in the ground zone).
          const inward = [-nrm[0], 0, -nrm[2]];
          const pa0 = [(ua * unit) / spec.bay, 0.01, seed, styleIndex];
          const pb0 = [(ub * unit) / spec.bay, 0.01, seed, styleIndex];
          const pa1 = [pa0[0], 0.01 + Math.min(parapet, layout[0] * 0.9), seed, styleIndex];
          const pb1 = [pb0[0], pa1[1], seed, styleIndex];
          out.vertex(ax, roofY, az, inward, pa0, layout, wallColor);
          out.vertex(bx, roofY, bz, inward, pb0, layout, wallColor);
          out.vertex(bx, height, bz, inward, pb1, layout, wallColor);
          out.vertex(ax, roofY, az, inward, pa0, layout, wallColor);
          out.vertex(bx, height, bz, inward, pb1, layout, wallColor);
          out.vertex(ax, height, az, inward, pa1, layout, wallColor);
        }
      });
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
  const up = [0, 1, 0];
  const down = [0, -1, 0];
  const roofFacade = [0, -1, 0, styleIndex];
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, holes)) {
    const pa = all[a];
    let pb = all[b];
    let pc = all[c];
    // Make the triangle face up: the y component of (b - a) x (c - a) must be positive.
    if ((pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) < 0) [pb, pc] = [pc, pb];
    out.vertex(pa.x, roofY, pa.y, up, roofFacade, layout, roofColor);
    out.vertex(pb.x, roofY, pb.y, up, roofFacade, layout, roofColor);
    out.vertex(pc.x, roofY, pc.y, up, roofFacade, layout, roofColor);
    if (floating) {
      out.vertex(pa.x, minHeight, pa.y, down, roofFacade, layout, roofColor);
      out.vertex(pc.x, minHeight, pc.y, down, roofFacade, layout, roofColor);
      out.vertex(pb.x, minHeight, pb.y, down, roofFacade, layout, roofColor);
    }
  }
  return parapet > 0 ? roofY : Number.NaN;
}

/** Builds every building except those in `skip` (drawn elsewhere, like the landmarks). */
export function createBuildings(
  data: CityData,
  terrain: Terrain,
  skip: ReadonlySet<number> = new Set(),
): { group: Group; footprints: Footprint[] } {
  const s = 1 / data.precision;
  const tiles = new Map<string, GeometryBuilder>();
  const footprints: Footprint[] = [];
  const rooftops = new RooftopClutter();

  for (const [id, h, mh, , polygon, styleIndex] of data.buildings) {
    if (skip.has(id)) continue;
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
    // Heights are above the ground, measured from its lowest point under the footprint.
    const base = terrain.minHeightUnder(outer) - SINK;
    const style = FACADE_STYLES[styleIndex] ?? 'classic';
    const roofY = addBuilding(tile, rings, base + h * s, base + mh * s, mh > 0, base + SINK, id, style);
    if (!Number.isNaN(roofY)) rooftops.add(rings, roofY, h * s - SINK, style, id);

    if (mh * s < GROUND_CONTACT) footprints.push({ rings, minX, minZ, maxX, maxZ });
  }

  const material = createFacadeMaterial();
  const group = new Group();
  group.name = 'buildings';
  for (const [key, builder] of tiles) {
    const mesh = new Mesh(builder.build(), material);
    mesh.name = `buildings-${key}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.add(rooftops.build());
  return { group, footprints };
}
