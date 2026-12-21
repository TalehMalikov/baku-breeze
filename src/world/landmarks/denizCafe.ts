import { Group, Mesh, MeshStandardMaterial, type BufferGeometry } from 'three';
import type { Terrain } from '../terrain';
import { MeshBuilder, type ProfilePoint } from './meshBuilder';
import type { MallLayout } from './denizPetals';

/**
 * The café terraces along Deniz Mall's seaward front, as in photos from the
 * sea: rows of small round tables with chairs between the shop glass and the
 * pier's edge, tall red market umbrellas furled for the winter, and long
 * planters of clipped shrubs closing each café off from the promenade. Laid
 * in the band the Boulevard's own benches, lamps and bins leave free (82 to
 * 91 m from the middle, between 16 degrees north and 36 degrees south of due
 * east). Desktop only.
 */

/** World angles (radians, atan2 of z and x from the middle) bounding each café. */
const CAFES: [number, number][] = [
  [-16, -2],
  [2.5, 16.5],
  [21, 35.5],
].map(([a, b]) => [(a * Math.PI) / 180, (b * Math.PI) / 180]);
const ROWS = [83.9, 87.3];
const TABLE_STEP = 3.1;
const PLANTER_R = 90.2;

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

export function createDenizCafes(L: MallLayout, terrain: Terrain): Group {
  const cloth = new MeshBuilder();
  const metal = new MeshBuilder();
  const tops = new MeshBuilder();
  const planters = new MeshBuilder();
  const shrubs = new MeshBuilder();
  for (const b of [cloth, metal, tops, planters, shrubs]) b.floodlit = false;
  const R = L.sc;
  const at = (r: number, a: number): [number, number] => [L.cx + r * R * Math.cos(a), L.cz + r * R * Math.sin(a)];
  let n = 0;
  for (const [a0, a1] of CAFES) {
    for (const [row, r] of ROWS.entries()) {
      const count = Math.max(1, Math.floor(((a1 - a0) * r) / TABLE_STEP));
      for (let k = 0; k < count; k++) {
        const a = a0 + ((k + 0.5 + (row ? 0.5 : 0)) / (count + (row ? 0.5 : 0))) * (a1 - a0);
        const [x, z] = at(r, a);
        const y = terrain.heightAt(x, z);
        const h = hash(++n);
        table(tops, metal, x, z, y);
        // Two to four chairs round it, turned a little at random.
        const chairs = 2 + Math.floor(h * 3);
        const turn = a + h * 1.3;
        for (let c = 0; c < chairs; c++) {
          const ca = turn + (c * Math.PI * 2) / (chairs === 3 ? 3 : chairs) + (hash(n * 7 + c) - 0.5) * 0.4;
          chair(metal, tops, x + Math.cos(ca) * 0.68, z + Math.sin(ca) * 0.68, y, ca + Math.PI);
        }
        // A furled umbrella over every other table.
        if ((k + row) % 2 === 0) umbrella(cloth, metal, x, z, y);
      }
    }
    // Planters of clipped shrubs along the café's outer edge, with a gap in the middle to walk in.
    const span = (a1 - a0) * PLANTER_R;
    const boxes = Math.max(2, Math.round(span / 2.3));
    for (let k = 0; k < boxes; k++) {
      if (Math.abs(k - (boxes - 1) / 2) < 0.6) continue;
      const a = a0 + ((k + 0.5) / boxes) * (a1 - a0);
      const [x, z] = at(PLANTER_R, a);
      const y = terrain.heightAt(x, z);
      const len = Math.min(1.9, span / boxes - 0.35);
      planters.box(x, z, y, y + 0.55, 0.5, len, a, false);
      shrubs.box(x, z, y + 0.55, y + 1.05, 0.44, len - 0.08, a, false);
    }
  }
  const group = new Group();
  group.name = 'deniz-cafes';
  const add = (name: string, g: BufferGeometry, m: MeshStandardMaterial, shadow: boolean) => {
    const mesh = new Mesh(g, m);
    mesh.name = name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add('deniz-cafe-umbrellas', cloth.build(), new MeshStandardMaterial({ color: 0x8c1a17, roughness: 0.9, metalness: 0 }), true);
  add('deniz-cafe-metal', metal.build(), new MeshStandardMaterial({ color: 0x2c2b2a, roughness: 0.55, metalness: 0.4 }), false);
  add('deniz-cafe-tops', tops.build(), new MeshStandardMaterial({ color: 0xbdb7ad, roughness: 0.5, metalness: 0 }), false);
  add('deniz-cafe-planters', planters.build(), new MeshStandardMaterial({ color: 0x55575a, roughness: 0.7, metalness: 0.1 }), true);
  add('deniz-cafe-shrubs', shrubs.build(), new MeshStandardMaterial({ color: 0x3d5a2c, roughness: 0.95, metalness: 0 }), true);
  return group;
}

/** A bistro table: a round stone top on a slim pedestal and a cast foot. */
export function table(tops: MeshBuilder, metal: MeshBuilder, x: number, z: number, y: number): void {
  const top: ProfilePoint[] = [
    { r: 0.4, y: y + 0.71 },
    { r: 0.4, y: y + 0.75 },
    { r: 0, y: y + 0.75 },
  ];
  tops.lathe(x, z, top, 12);
  metal.lathe(x, z, [
    { r: 0.24, y: y + 0.01 },
    { r: 0.22, y: y + 0.05 },
    { r: 0.035, y: y + 0.08 },
    { r: 0.03, y: y + 0.71 },
  ], 8);
}

/** A café chair: seat, back and legs, facing `face` (radians in x/z). */
export function chair(metal: MeshBuilder, seat: MeshBuilder, x: number, z: number, y: number, face: number): void {
  const c = Math.cos(face);
  const s = Math.sin(face);
  // Seat, its legs as two thin side frames, and the back behind it.
  seat.box(x, z, y + 0.43, y + 0.47, 0.42, 0.42, face + Math.PI / 2, true);
  for (const side of [-1, 1]) {
    metal.box(x - s * 0.19 * side, z + c * 0.19 * side, y, y + 0.43, 0.42, 0.03, face, false);
  }
  metal.box(x - c * 0.2, z - s * 0.2, y + 0.47, y + 0.86, 0.03, 0.42, face, false);
}

/** A tall market umbrella furled round its pole, on a weighted base. */
function umbrella(cloth: MeshBuilder, metal: MeshBuilder, x: number, z: number, y: number): void {
  metal.lathe(x, z, [
    { r: 0.026, y: y + 0.75 },
    { r: 0.026, y: y + 1.35 },
  ], 6);
  cloth.lathe(x, z, [
    { r: 0.03, y: y + 1.3 },
    { r: 0.1, y: y + 1.45 },
    { r: 0.17, y: y + 1.95 },
    { r: 0.18, y: y + 2.35 },
    { r: 0.13, y: y + 2.75 },
    { r: 0.05, y: y + 3.0 },
    { r: 0, y: y + 3.08 },
  ], 8, { faceted: true });
}
