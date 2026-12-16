import { Group, Mesh, MeshStandardMaterial } from 'three';
import type { CityData } from '../data/cityData';
import { addFloodlight } from '../render/patches';
import { MeshBuilder, type ProfilePoint, type V2 } from './landmarks/meshBuilder';
import { stoneMaterial } from './landmarks/stone';
import { orientedBox } from './landmarks/towerKit';
import type { Terrain } from './terrain';

const SINK = 0.1; // as in buildings.ts

/**
 * Domes and minarets for the mosques OSM maps as plain outlines. Inside the
 * Old City they take the Shirvan style: a stone drum dome and a round stone
 * minaret with a corbelled balcony. Elsewhere they take the Ottoman style of
 * the newer mosques: a lead-grey dome and a slender faceted minaret with a
 * pointed cap.
 */
export function createMosques(data: CityData, terrain: Terrain, skip: ReadonlySet<number>, oldCity: readonly number[] | null): Group {
  const group = new Group();
  group.name = 'mosques';
  const mosque = data.kinds.indexOf('mosque');
  if (mosque < 0) return group;
  const s = 1 / data.precision;
  const stone = new MeshBuilder();
  const marble = new MeshBuilder();
  const lead = new MeshBuilder();
  for (const [id, h, , kind, polygon] of data.buildings) {
    if (kind !== mosque || skip.has(id)) continue;
    const flat = polygon[0].map((v) => v * s);
    const ring: V2[] = [];
    for (let i = 0; i < flat.length; i += 2) ring.push([flat[i], flat[i + 1]]);
    const box = orientedBox(ring);
    const base = terrain.minHeightUnder(flat) - SINK;
    const roof = base + h * s;
    const [cx, cz] = box.center;
    const [ax, az] = box.axis;
    const shirvan = oldCity !== null && insideFlat(cx, cz, oldCity);
    const r = Math.min(Math.max(box.half[1] * 0.55, 2.2), 11);
    // Minaret at the corner of the long axis, pulled in a little.
    const corner = (u: number, v: number): V2 => [cx + ax * u - az * v, cz + az * u + ax * v];
    const [mx, mz] = corner(box.half[0] - 1.8, -(box.half[1] - 1.8));
    stone.ground = base;
    marble.ground = base;
    lead.ground = base;
    if (shirvan) {
      stone.lathe(cx, cz, [
        { r: r * 1.04, y: roof - 0.2 },
        { r: r * 1.04, y: roof + 1.2 },
        ...domeProfile(r, roof + 1.2, r * 0.9),
      ], 16, { faceted: true });
      const top = Math.max(roof + 12, base + 20);
      stone.lathe(mx, mz, shirvanMinaret(base, top), 14);
    } else {
      lead.lathe(cx, cz, [
        { r: r * 1.06, y: roof - 0.2 },
        { r: r * 1.06, y: roof + 1.6 },
        ...domeProfile(r, roof + 1.6, r * 0.85),
        { r: 0.12, y: roof + 1.6 + r * 0.85 + 0.2 },
        { r: 0.05, y: roof + 1.6 + r * 0.85 + 2 },
        { r: 0, y: roof + 1.6 + r * 0.85 + 2.1 },
      ], 24);
      const top = Math.max(roof + h * s * 1.4 + 10, base + 30);
      marble.lathe(mx, mz, ottomanShaft(base, top), 12, { faceted: true });
      lead.lathe(mx, mz, [
        { r: 1.15, y: top },
        { r: 0.06, y: top + 7 },
        { r: 0, y: top + 8.5 },
      ], 12, { faceted: true });
    }
  }
  const lime = stoneMaterial('limestone');
  const white = stoneMaterial('marble', { roughness: 0.5 });
  const leadMat = new MeshStandardMaterial({ color: 0x7f8b90, metalness: 0.55, roughness: 0.42 });
  addFloodlight(leadMat, 0.3, 14);
  for (const [builder, material, name] of [
    [stone, lime, 'mosques-stone'],
    [marble, white, 'mosques-marble'],
    [lead, leadMat, 'mosques-lead'],
  ] as const) {
    if (builder.vertexCount === 0) continue;
    const mesh = new Mesh(builder.build(), material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** A dome of radius r and the given rise, from its springing at y0 up to its crown. */
function domeProfile(r: number, y0: number, rise: number): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * (Math.PI / 2);
    out.push({ r: Math.max(r * Math.cos(t), 0), y: y0 + rise * Math.sin(t) });
  }
  return out;
}

/** A round Shirvan minaret: a tapering shaft, a corbelled balcony, a short lantern and a small cap. */
function shirvanMinaret(base: number, top: number): ProfilePoint[] {
  const balcony = base + (top - base) * 0.78;
  return [
    { r: 1.9, y: base },
    { r: 1.9, y: base + 2.2 },
    { r: 1.55, y: base + 2.6 },
    { r: 1.35, y: balcony - 1.6 },
    { r: 1.6, y: balcony - 0.9 },
    { r: 1.95, y: balcony - 0.3 },
    { r: 2.05, y: balcony },
    { r: 2.05, y: balcony + 0.9 },
    { r: 1.05, y: balcony + 0.9 },
    { r: 1.05, y: top },
    { r: 1.25, y: top + 0.3 },
    { r: 0.9, y: top + 1.4 },
    { r: 0, y: top + 2.2 },
  ];
}

/** A slender Ottoman shaft with two balconies, up to where the cap starts. */
function ottomanShaft(base: number, top: number): ProfilePoint[] {
  const h = top - base;
  const b1 = base + h * 0.62;
  const b2 = base + h * 0.86;
  const balcony = (y: number): ProfilePoint[] => [
    { r: 1.05, y: y - 1.2 },
    { r: 1.55, y: y - 0.3 },
    { r: 1.6, y },
    { r: 1.6, y: y + 0.8 },
    { r: 1.05, y: y + 0.8 },
  ];
  return [
    { r: 1.7, y: base },
    { r: 1.7, y: base + 3 },
    { r: 1.2, y: base + 3.4 },
    ...balcony(b1),
    ...balcony(b2),
    { r: 1.0, y: top - 0.4 },
    { r: 1.2, y: top },
  ];
}

function insideFlat(x: number, z: number, ring: readonly number[]): boolean {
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
