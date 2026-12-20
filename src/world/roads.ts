import { Color, type Mesh, type MeshStandardMaterial } from 'three';
import type { CityData } from '../data/cityData';
import { addLampLight } from '../render/lampLight';
import { DrapeBuilder } from './drape';
import { addGroundDetail, GROUND_KIND } from './groundDetail';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from './surfaces';
import type { Terrain } from './terrain';

/**
 * Ground a landmark paves itself (Fountain Square), drawn over the roads in
 * their mesh so it costs no draw call of its own, with the shader patch its
 * patterns need. Filled in while the landmarks are built, before the roads.
 */
export const roadOverlays: { draw(builder: DrapeBuilder): void; patch?(material: MeshStandardMaterial): void }[] = [];

/** Gray-box road colors: dark asphalt for traffic, pale paving for people. */
const PAVING = new Color('#c4bcae');
const ASPHALT = new Color('#56585c');
const SERVICE = new Color('#6a6c70');
const FOOT_CLASSES = new Set(['footway', 'pedestrian', 'steps', 'path', 'cycleway', 'bridleway', 'living_street', 'track']);

const ONEWAY = 0.25; // added to a road's surface kind so the markings know it's one-way
const MAX_MITER = 2.5; // limit on how far a sharp corner's miter may stick out, in half-widths

function insideRing(x: number, z: number, ring: readonly number[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i];
    const zi = ring[i + 1];
    const xj = ring[j];
    const zj = ring[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
  }
  return hit;
}

/** A polyline moved sideways by `d` (to the right of its point order), mitered at the corners. */
export function offsetLine(line: readonly number[], d: number): number[] {
  const n = line.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.max(i - 1, 0);
    const b = Math.min(i + 1, n - 1);
    let dx0 = line[i * 2] - line[a * 2];
    let dz0 = line[i * 2 + 1] - line[a * 2 + 1];
    let dx1 = line[b * 2] - line[i * 2];
    let dz1 = line[b * 2 + 1] - line[i * 2 + 1];
    const l0 = Math.hypot(dx0, dz0) || 1;
    const l1 = Math.hypot(dx1, dz1) || 1;
    [dx0, dz0, dx1, dz1] = [dx0 / l0, dz0 / l0, dx1 / l1, dz1 / l1];
    if (i === 0) [dx0, dz0] = [dx1, dz1];
    if (i === n - 1) [dx1, dz1] = [dx0, dz0];
    let tx = dx0 + dx1;
    let tz = dz0 + dz1;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    const cos = Math.max(-tz * -dz1 + tx * dx1, 0.4);
    out.push(line[i * 2] - (tz * d) / cos, line[i * 2 + 1] + (tx * d) / cos);
  }
  return out;
}

/** Ground that is already paved, where footpaths aren't drawn: a point test, and a quick box test for being anywhere near it. */
export interface PavedGround {
  contains(x: number, z: number): boolean;
  near(x0: number, z0: number, x1: number, z1: number): boolean;
}

/**
 * The pieces of a footpath (stored units) that lie outside the paved ground:
 * near it the line is checked every couple of meters and cut where it crosses in.
 */
function outsidePieces(line: readonly number[], s: number, paved: PavedGround): number[][] {
  const pieces: number[][] = [];
  let piece: number[] = [];
  const visit = (x: number, z: number) => {
    if (paved.contains(x * s, z * s)) {
      if (piece.length >= 4) pieces.push(piece);
      piece = [];
    } else {
      piece.push(x, z);
    }
  };
  visit(line[0], line[1]);
  for (let i = 2; i < line.length; i += 2) {
    const [ax, az, bx, bz] = [line[i - 2], line[i - 1], line[i], line[i + 1]];
    if (!paved.near(Math.min(ax, bx) * s, Math.min(az, bz) * s, Math.max(ax, bx) * s, Math.max(az, bz) * s)) {
      visit(bx, bz);
      continue;
    }
    const steps = Math.max(Math.ceil((Math.hypot(bx - ax, bz - az) * s) / 2), 1);
    for (let k = 1; k <= steps; k++) visit(ax + ((bx - ax) * k) / steps, az + ((bz - az) * k) / steps);
  }
  if (piece.length >= 4) pieces.push(piece);
  return pieces;
}

/**
 * Road centerlines as ribbons draped on the terrain, one mesh. Roads arrive widest first, so paths draw on top.
 * Streets inside the Old City ring (closed, flat x/z) are cobbled. Footpaths are left out where `paved`
 * says the ground is already paving (the Boulevard's promenade).
 */
export function createRoads(
  data: CityData,
  terrain: Terrain,
  oldCity: readonly number[] | null = null,
  paved: PavedGround | null = null,
  /** Drawn over the roads in the same mesh (the junctions' markings, crossroads.ts). */
  decorate: ((builder: DrapeBuilder) => void) | null = null,
): Mesh {
  const s = 1 / data.precision;
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT, true);
  const edge: number[] = []; // left x, z, right x, z per centerline point

  for (const [cls, widthDm, stored, oneway, shiftDm] of data.roads) {
    const name = data.roadClasses[cls];
    const whole = shiftDm ? offsetLine(stored, shiftDm) : stored;
    const lines = paved && FOOT_CLASSES.has(name) ? outsidePieces(whole, s, paved) : [whole];
    for (const line of lines) {
      const color = FOOT_CLASSES.has(name) ? PAVING : name === 'service' ? SERVICE : ASPHALT;
      const half = (widthDm * s) / 2;
      const n = line.length / 2;
      const mid = Math.floor(n / 2) * 2;
      const cobbled = oldCity !== null && insideRing(line[mid] * s, line[mid + 1] * s, oldCity);
      const kind = cobbled ? GROUND_KIND.cobbles : FOOT_CLASSES.has(name) ? GROUND_KIND.paving : name === 'service' ? GROUND_KIND.service : GROUND_KIND.asphalt;
      builder.setColor(color);
      builder.setSurface(kind + (oneway ? ONEWAY : 0), half);
      edge.length = 0;
      let along = 0;
      let prevAlong = 0;

      for (let i = 0; i < n; i++) {
        const x = line[i * 2] * s;
        const z = line[i * 2 + 1] * s;
        // Unit directions of the segments before and after this point.
        let dx0 = 0;
        let dz0 = 0;
        let dx1 = 0;
        let dz1 = 0;
        if (i > 0) {
          dx0 = x - line[(i - 1) * 2] * s;
          dz0 = z - line[(i - 1) * 2 + 1] * s;
          const l = Math.hypot(dx0, dz0) || 1;
          dx0 /= l;
          dz0 /= l;
        }
        if (i < n - 1) {
          dx1 = line[(i + 1) * 2] * s - x;
          dz1 = line[(i + 1) * 2 + 1] * s - z;
          const l = Math.hypot(dx1, dz1) || 1;
          dx1 /= l;
          dz1 /= l;
        }
        if (i === 0) [dx0, dz0] = [dx1, dz1];
        if (i === n - 1) [dx1, dz1] = [dx0, dz0];

        // Miter: the left normal of the averaged direction, stretched to keep the width.
        let tx = dx0 + dx1;
        let tz = dz0 + dz1;
        const tl = Math.hypot(tx, tz);
        if (tl < 1e-6) {
          tx = dx1;
          tz = dz1;
        } else {
          tx /= tl;
          tz /= tl;
        }
        const nx = -tz;
        const nz = tx;
        const cos = nx * -dz1 + nz * dx1; // between the miter normal and the segment normal
        const miter = Math.min(half / Math.max(cos, 1e-3), half * MAX_MITER);

        edge.push(x + nx * miter, z + nz * miter, x - nx * miter, z - nz * miter);
        if (i > 0) {
          along += Math.hypot(x - line[(i - 1) * 2] * s, z - line[(i - 1) * 2 + 1] * s);
          // Quad between the previous left/right pair and this one, with (along, across) at its corners.
          const [l0x, l0z, r0x, r0z, l1x, l1z, r1x, r1z] = edge.slice(-8);
          builder.roadTriangle(l0x, l0z, l1x, l1z, r0x, r0z, [prevAlong, 1, along, 1, prevAlong, -1]);
          builder.roadTriangle(r0x, r0z, l1x, l1z, r1x, r1z, [prevAlong, -1, along, 1, along, -1]);
          prevAlong = along;
        }
      }
    }
  }

  decorate?.(builder);
  for (const overlay of roadOverlays) overlay.draw(builder);
  const material = surfaceMaterial({ roughness: 0.9 });
  addGroundDetail(material);
  for (const overlay of roadOverlays) overlay.patch?.(material);
  addLampLight(material);
  return surfaceMesh(builder.build(), material, LAYER.roads, 'roads');
}
