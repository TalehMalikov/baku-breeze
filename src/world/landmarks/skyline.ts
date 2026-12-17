import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three';
import type { LandmarkData } from '../../data/landmarkData';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import type { Terrain } from '../terrain';
import { MeshBuilder, ringArea, toV2 } from './meshBuilder';
import { chaikin, ellipseRing, glassMaterial, orientedBox, sculptedTower } from './towerKit';

/**
 * The newer skyline east of the center: Crescent City, the two Port Baku
 * Towers and the Crescent Hotel arch standing in the bay. Shapes follow the
 * OSM footprints and published heights (see CREDITS.md).
 */
export function createSkyline(data: LandmarkData, terrain: Terrain, stone: MeshStandardMaterial): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'skyline';
  const footprints: Footprint[] = [];
  // Port Baku's towers are clad in silvery-blue mirror glass, almost frameless: they read as
  // sheets reflecting the sky and the bay, not as grids.
  const portGlass = glassMaterial({ tint: 0x7aa6cf, floor: 3.9, occupancy: 0.32, warmth: 0.2, frame: [0.16, 0.2, 0.25], seamless: 0.8 });
  const cityGlass = glassMaterial({ tint: 0x87a0b4, floor: 4.0, occupancy: 0.3, warmth: 0.55, frame: [0.4, 0.44, 0.48], seamless: 0.45 });

  for (const s of data.sculpted) {
    const ring = toV2(s.ring);
    const base = terrain.minHeightUnder(s.ring) - 0.3;
    let geometry: BufferGeometry;
    let material = portGlass;
    if (s.kind === 'crescent-city') {
      // An elliptical drum that widens as it rises, its roof dipping into a
      // notch between two raised ends: the "torch".
      const box = orientedBox(ring);
      const plan = ellipseRing(box.center, box.axis, box.half[0], box.half[1], 128);
      const [cx, cz] = box.center;
      const [ax, az] = box.axis;
      const half = box.half[0] * 1.12;
      geometry = sculptedTower(plan, base, s.height - 14, {
        scale: (t) => 0.86 + 0.26 * Math.pow(t, 1.4),
        top: (x, z) => {
          const u = ((x - cx) * ax + (z - cz) * az) / half;
          return 14 * Math.min(u * u, 1) - 0.6;
        },
        rows: 48,
        column: 1.6,
      });
      material = cityGlass;
    } else {
      // Rounded triangles: the taller one narrows over its top third and both
      // end in a crown sliced at an angle.
      const plan = chaikin(ring, 3);
      const box = orientedBox(plan);
      const [cx, cz] = box.center;
      const [ax, az] = box.axis;
      const north = s.kind === 'port-baku-north';
      const slope = north ? 12 : 8;
      const taper = north ? 0.74 : 0.9;
      geometry = sculptedTower(plan, base, s.height - slope, {
        scale: (t) => 1 - (1 - taper) * smooth((t - (north ? 0.5 : 0.7)) / (north ? 0.5 : 0.3)),
        top: (x, z) => slope * (0.5 + 0.5 * Math.max(-1, Math.min(1, ((x - cx) * ax + (z - cz) * az) / box.half[0]))),
        rows: 44,
        column: 1.5,
      });
    }
    const mesh = new Mesh(geometry, material);
    mesh.name = s.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    footprints.push(footprintFromRing(ring));
  }

  const hotel = createCrescentHotel(data.crescentHotel, stone);
  group.add(hotel.group);
  footprints.push(...hotel.footprints);
  return { group, footprints };
}

function smooth(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * The Crescent Hotel: a crescent moon standing on its horns in the water.
 * Its outline in the vertical plane along the footprint's long side is a
 * half-ellipse; the opening between the two support towers is about 90 m wide
 * and 136 m high, and flares out at the bottom so the horns meet the water as
 * points. A stone island carries it.
 */
function createCrescentHotel(hotel: LandmarkData['crescentHotel'], stone: MeshStandardMaterial): { group: Group; footprints: Footprint[] } {
  const group = new Group();
  group.name = 'crescent-hotel';
  const ring = toV2(hotel.ring);
  const box = orientedBox(ring);
  const [cx, cz] = box.center;
  const [ax, az] = box.axis;
  const nx = -az;
  const nz = ax;
  const A = box.half[0];
  const depth = box.half[1] * 2;
  const H = hotel.height;
  const base = 1.2; // the island's top
  const innerHalf = 45;
  const innerTop = 136 - base;
  const tip = 8;
  const flare = A - tip - innerHalf;

  // Contour in (u, y): the outer arc from the west horn over the top, then the
  // inner arc back.
  const contour: Vector2[] = [];
  const N = 72;
  for (let i = 0; i <= N; i++) {
    const t = Math.PI * (1 - i / N);
    contour.push(new Vector2(A * Math.cos(t), (H - base) * Math.sin(t)));
  }
  for (let i = 0; i <= N; i++) {
    const t = Math.PI * (i / N);
    const y = innerTop * Math.sin(t);
    const c = Math.cos(t);
    contour.push(new Vector2(innerHalf * c + Math.sign(c) * flare * Math.exp(-y / 14), y));
  }
  // The two inner end points sit on the water line; drop exact duplicates.
  const pts = contour.filter((p, i) => i === 0 || p.distanceTo(contour[i - 1]) > 1e-3);

  const positions: number[] = [];
  const facade: number[] = [];
  const index: number[] = [];
  const column = 1.6;
  const to3 = (u: number, y: number, v: number): [number, number, number] => [cx + ax * u + nx * v, base + y, cz + az * u + nz * v];
  const push = (p: [number, number, number], col: number, y: number) => {
    positions.push(p[0], p[1], p[2]);
    facade.push(col, y, 0, H);
    return positions.length / 3 - 1;
  };
  // Front and back faces.
  const tris = ShapeUtils.triangulateShape(pts, []);
  for (const side of [1, -1]) {
    const start = positions.length / 3;
    for (const p of pts) push(to3(p.x, p.y, (side * depth) / 2), p.x / column, p.y + base);
    for (const [a, b, c] of tris) index.push(start + a, start + b, start + c);
  }
  // Sides around the contour, split at sharp corners.
  let s = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const len = a.distanceTo(b);
    const i0 = push(to3(a.x, a.y, depth / 2), s / column, a.y + base);
    const i1 = push(to3(a.x, a.y, -depth / 2), s / column, a.y + base);
    const i2 = push(to3(b.x, b.y, depth / 2), (s + len) / column, b.y + base);
    const i3 = push(to3(b.x, b.y, -depth / 2), (s + len) / column, b.y + base);
    index.push(i0, i2, i3, i0, i3, i1);
    s += len;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('facade', new Float32BufferAttribute(facade, 4));
  g.setIndex(index);
  // Flat normals per face, then the winding is fixed to point away from the
  // crescent's middle plane (front and back) or outward from the contour.
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  orientOutward(flat, (p) => {
    // Inside point: nearest spot on the mid-surface (v = 0), pulled toward the contour's interior.
    const u = (p[0] - cx) * ax + (p[2] - cz) * az;
    const v = (p[0] - cx) * nx + (p[2] - cz) * nz;
    return [u, p[1] - base, v];
  }, pts);
  smoothSides(flat);
  const material = glassMaterial({ tint: 0x7d9dbb, floor: 4.2, occupancy: 0.35, warmth: 0.85, frame: [0.36, 0.4, 0.45], seamless: 0.5 });
  const mesh = new Mesh(flat, material);
  mesh.name = 'Crescent Hotel';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // The island: a low stone platform reaching below the water.
  const island = ellipseRing(box.center, box.axis, A + 14, box.half[1] + 16, 48);
  const mb = new MeshBuilder();
  mb.floodlit = false;
  mb.prism(ringArea(island) < 0 ? island.reverse() : island, -2, base);
  mb.cap(island, base);
  const islandMesh = new Mesh(mb.build(), stone);
  islandMesh.receiveShadow = true;
  islandMesh.name = 'crescent-island';
  group.add(islandMesh);

  const footprints = [footprintFromRing(island)];
  return { group, footprints };
}

/** Flips triangles whose face normal points into the solid (front/back by v, sides by the contour). */
function orientOutward(g: BufferGeometry, local: (p: [number, number, number]) => [number, number, number], contour: Vector2[]): void {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  for (let i = 0; i < pos.count; i += 3) {
    const c: [number, number, number] = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      c[0] += pos.getX(i + k) / 3;
      c[1] += pos.getY(i + k) / 3;
      c[2] += pos.getZ(i + k) / 3;
    }
    const n: [number, number, number] = [nor.getX(i), nor.getY(i), nor.getZ(i)];
    const l = local(c);
    const lp = local([c[0] + n[0], c[1] + n[1], c[2] + n[2]]);
    const dv = lp[2] - l[2];
    let outward: boolean;
    if (Math.abs(dv) > 0.9) {
      // Front or back face: outward means away from v = 0.
      outward = dv * l[2] > 0;
    } else {
      // A side: outward means the step along the normal leaves the contour.
      outward = !insidePolygon(contour, l[0] + (lp[0] - l[0]) * 0.5, l[1] + (lp[1] - l[1]) * 0.5);
    }
    if (!outward) {
      for (const attr of [pos, g.getAttribute('facade')]) {
        const size = attr.itemSize;
        for (let k = 0; k < size; k++) {
          const t = attr.getComponent(i + 1, k);
          attr.setComponent(i + 1, k, attr.getComponent(i + 2, k));
          attr.setComponent(i + 2, k, t);
        }
      }
      for (let k = 0; k < 3; k++) nor.setXYZ(i + k, -n[0], -n[1], -n[2]);
    }
  }
}

function insidePolygon(poly: Vector2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Averages the normals of side vertices that share a position and face nearly the same way, so the curved sides read smooth. */
function smoothSides(g: BufferGeometry): void {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const key = (i: number) => `${pos.getX(i).toFixed(2)},${pos.getY(i).toFixed(2)},${pos.getZ(i).toFixed(2)}`;
  const groups = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(nor.getY(i)) > 0.999) continue;
    const k = key(i);
    const list = groups.get(k);
    if (list) list.push(i);
    else groups.set(k, [i]);
  }
  const out = new Float32Array(nor.array.length);
  out.set(nor.array as Float32Array);
  for (const list of groups.values()) {
    for (const i of list) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const j of list) {
        const d = nor.getX(i) * nor.getX(j) + nor.getY(i) * nor.getY(j) + nor.getZ(i) * nor.getZ(j);
        if (d < 0.8) continue;
        x += nor.getX(j);
        y += nor.getY(j);
        z += nor.getZ(j);
      }
      const l = Math.hypot(x, y, z) || 1;
      out[i * 3] = x / l;
      out[i * 3 + 1] = y / l;
      out[i * 3 + 2] = z / l;
    }
  }
  nor.array.set(out);
  nor.needsUpdate = true;
}
