import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Camera,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FacadeStyle } from '../data/cityData';
import { QUALITY } from '../render/quality';
import type { Hip } from './buildings';

const CHUNK = 250;
const DRAW_DISTANCE = 450; // meters to a chunk's edge (in 3D, so flying high drops it too)
const MAX_ITEMS = 28; // per building

/** Clutter kinds, in the order of MODELS. */
const KIND = { ac: 0, tank: 1, dish: 2, hut: 3, vent: 4, dormer: 5 } as const;
/** Vent dormers on the mansions' hipped roofs: computers only (phones keep their draw calls). */
const DORMERS = !QUALITY.low;

/** Roof clutter per 100 m² of roof, by facade style: AC units, water tanks, satellite dishes, vents. */
const DENSITY: Record<FacadeStyle, [number, number, number, number]> = {
  oldcity: [1.1, 0.9, 0.35, 0.3],
  classic: [1.0, 0.75, 0.4, 0.25],
  soviet: [1.2, 0.8, 0.6, 0.3],
  glass: [0.25, 0, 0, 0.15],
  modern: [0.7, 0.1, 0.05, 0.2],
};

const TANK_COLORS = ['#e9e6de', '#e9e6de', '#3c6d9c', '#9a9d9c', '#d8d2c2'].map((c) => new Color(c));
const AC_COLOR = new Color('#d4d3cd');
const HUT_COLORS = ['#b9b09f', '#a9a294', '#c2b8a3'].map((c) => new Color(c));

function colored(g: BufferGeometry, color: string): BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const c = new Color(color);
  const n = geo.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return geo;
}

function at(g: BufferGeometry, x: number, y: number, z: number, rx = 0): BufferGeometry {
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts);
  if (!g) throw new Error('Could not merge rooftop parts');
  return mergeVertices(g);
}

/** Unit models, resting on y = 0. Instance colors tint them. */
function models(): BufferGeometry[] {
  // Kept to a few dozen triangles each: there are thousands of them.
  const ac = merged([
    colored(at(new BoxGeometry(0.85, 0.6, 0.34), 0, 0.3, 0), '#ffffff'),
    colored(at(new BoxGeometry(0.46, 0.46, 0.02), 0, 0.3, 0.17), '#3a3c3e'), // fan grille
  ]);
  const tank = merged([
    colored(at(new CylinderGeometry(0.55, 0.55, 1.15, 8, 1, true), 0, 0.95, 0), '#ffffff'),
    colored(at(new CylinderGeometry(0.5, 0.55, 0.08, 8, 1, false), 0, 1.56, 0), '#ffffff'), // lid
    colored(at(new BoxGeometry(1.1, 0.37, 1.1), 0, 0.185, 0), '#7c7f80'), // stand
  ]);
  // Dish turned to the south and up toward the geostationary arc.
  const dish = merged([
    colored(at(new BoxGeometry(0.05, 0.75, 0.05), 0, 0.37, 0), '#8a8c8c'),
    colored(at(new CylinderGeometry(0.42, 0.36, 0.06, 8), 0, 0.85, 0.05, Math.PI / 2 - 0.75), '#ffffff'),
  ]);
  const hut = merged([
    colored(at(new BoxGeometry(1, 1, 1), 0, 0.5, 0), '#ffffff'),
    colored(at(new BoxGeometry(1.06, 0.08, 1.06), 0, 1.02, 0), '#d6d0c4'),
    colored(at(new BoxGeometry(0.34, 0.68, 0.02), 0.2, 0.34, 0.505), '#4a4038'), // door
  ]);
  const vent = merged([
    colored(at(new BoxGeometry(0.36, 0.8, 0.36), 0, 0.4, 0), '#ffffff'),
    colored(at(new BoxGeometry(0.46, 0.06, 0.46), 0, 0.83, 0), '#9a9690'),
  ]);
  // A vent dormer, facing +z down the slope: a little gabled front with a dark louvre, its back
  // buried in the roof. The instance color (the roof's) tints the sheet.
  const w = 0.45;
  const h = 0.62;
  const peak = 0.98;
  const back = -1.4;
  const face = (pts: number[][], color: string) => {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pts.flat(), 3));
    g.computeVertexNormals();
    return colored(g, color);
  };
  const tri = (a: number[], b: number[], c: number[], color: string) => face([a, b, c], color);
  const quad = (a: number[], b: number[], c: number[], d: number[], color: string) => face([a, b, c, a, c, d], color);
  const dormer = merged([
    quad([-w, 0, 0], [w, 0, 0], [w, h, 0], [-w, h, 0], '#ffffff'), // front
    tri([-w, h, 0], [w, h, 0], [0, peak, 0], '#ffffff'), // gable
    quad([-0.26, 0.12, 0.01], [0.26, 0.12, 0.01], [0.26, 0.56, 0.01], [-0.26, 0.56, 0.01], '#2b2d2f'), // louvre
    quad([w, 0, 0], [w, 0, back], [w, h, back], [w, h, 0], '#e8e8e8'), // sides
    quad([-w, 0, back], [-w, 0, 0], [-w, h, 0], [-w, h, back], '#e8e8e8'),
    quad([0, peak, 0], [w + 0.06, h - 0.04, 0.06], [w + 0.06, h - 0.04, back], [0, peak, back], '#ffffff'), // roof
    quad([-w - 0.06, h - 0.04, 0.06], [0, peak, 0], [0, peak, back], [-w - 0.06, h - 0.04, back], '#ffffff'),
  ]);
  return [ac, tank, dish, hut, vent, dormer];
}

function pointInRing(x: number, z: number, r: Float64Array): boolean {
  let inside = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2];
    const zi = r[i * 2 + 1];
    const xj = r[j * 2];
    const zj = r[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function edgeDistance(x: number, z: number, r: Float64Array): number {
  let best = Infinity;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = r[j * 2];
    const az = r[j * 2 + 1];
    const dx = r[i * 2] - ax;
    const dz = r[i * 2 + 1] - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / l2, 0), 1);
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return best;
}

function ringArea(r: Float64Array): number {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  return Math.abs(a) / 2;
}

/** A small deterministic generator, seeded per building. */
function rng(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

interface Item {
  kind: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx: number;
  sy: number;
  sz: number;
  color: Color;
}

interface Chunk {
  cx: number;
  cz: number;
  meshes: InstancedMesh[];
}

/**
 * Rooftop clutter on flat roofs: stair and lift huts on taller blocks, water
 * tanks, air-conditioning units, satellite dishes and vents, denser on older
 * and Soviet buildings than on glass towers. Instanced per 250 m chunk and
 * dropped beyond a draw distance.
 */
export class RooftopClutter {
  private readonly buckets = new Map<string, Item[]>();

  /** Clutter on a flat roof; `keepOut` circles ([x, z, radius]) hold things already standing there (a dome). */
  add(rings: Float64Array[], roofY: number, above: number, style: FacadeStyle, id: number, keepOut: [number, number, number][] = []): void {
    const outer = rings[0];
    let area = ringArea(outer);
    for (const h of rings.slice(1)) area -= ringArea(h);
    if (area < 30 || above < 3) return;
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
    const random = rng(id);
    // Things on a roof tend to line up with the building's first wall.
    const mainYaw = -Math.atan2(outer[3] - outer[1], outer[2] - outer[0]);
    const placed: [number, number, number][] = [...keepOut];
    const tryPlace = (radius: number, margin: number): [number, number] | null => {
      for (let attempt = 0; attempt < 14; attempt++) {
        const x = minX + random() * (maxX - minX);
        const z = minZ + random() * (maxZ - minZ);
        if (!pointInRing(x, z, outer) || rings.slice(1).some((h) => pointInRing(x, z, h))) continue;
        if (rings.some((r) => edgeDistance(x, z, r) < radius + margin)) continue;
        if (placed.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < pr + radius + 0.3)) continue;
        placed.push([x, z, radius]);
        return [x, z];
      }
      return null;
    };
    const push = (item: Item) => {
      const key = `${Math.floor(item.x / CHUNK)},${Math.floor(item.z / CHUNK)}`;
      let list = this.buckets.get(key);
      if (!list) this.buckets.set(key, (list = []));
      list.push(item);
    };

    // Stair and lift huts on blocks tall enough for a lift.
    if (above > 12 && area > 120 && style !== 'glass') {
      const huts = area > 900 ? 2 : 1;
      for (let k = 0; k < huts; k++) {
        const w = 2.4 + random() * 1.6;
        const d = 2.6 + random() * 2;
        const h = 2.6 + random() * 0.8;
        const p = tryPlace(Math.hypot(w, d) / 2, 1.2);
        if (!p) continue;
        push({ kind: KIND.hut, x: p[0], y: roofY, z: p[1], yaw: mainYaw + Math.round(random() * 4) * (Math.PI / 2), sx: w, sy: h, sz: d, color: HUT_COLORS[Math.floor(random() * HUT_COLORS.length)] });
      }
    }

    const [ac, tanks, dishes, vents] = DENSITY[style];
    const count = (perHundred: number) => {
      const n = (area / 100) * perHundred;
      return Math.floor(n) + (random() < n % 1 ? 1 : 0);
    };
    const plan: [number, number][] = [
      [KIND.tank, count(tanks)],
      [KIND.ac, count(ac)],
      [KIND.dish, count(dishes)],
      [KIND.vent, count(vents)],
    ];
    let total = placed.length - keepOut.length;
    for (const [kind, n] of plan) {
      for (let k = 0; k < n && total < MAX_ITEMS; k++) {
        const radius = kind === KIND.tank ? 0.62 : kind === KIND.ac ? 0.48 : kind === KIND.dish ? 0.45 : 0.3;
        const p = tryPlace(radius, kind === KIND.dish ? 0.15 : 0.35);
        if (!p) continue;
        total++;
        const yaw = kind === KIND.dish ? (random() - 0.5) * 0.6 : mainYaw + (random() < 0.8 ? Math.round(random() * 4) * (Math.PI / 2) : random() * Math.PI * 2);
        let color = AC_COLOR;
        let s = 1;
        if (kind === KIND.tank) {
          color = TANK_COLORS[Math.floor(random() * TANK_COLORS.length)];
          s = 0.8 + random() * 0.45;
        } else if (kind === KIND.dish) {
          color = AC_COLOR;
          s = 0.75 + random() * 0.5;
        } else if (kind === KIND.vent) {
          color = HUT_COLORS[Math.floor(random() * HUT_COLORS.length)];
          s = 0.8 + random() * 0.6;
        }
        push({ kind, x: p[0], y: roofY, z: p[1], yaw, sx: s, sy: s, sz: s, color });
      }
    }
  }

  /**
   * Clutter on a hipped roof: vent dormers low on the mansions' slopes, chimneys and vent
   * stacks up near the ridge, and satellite dishes and air conditioners on the sheet.
   */
  addHipped(rings: Float64Array[], hip: Hip, style: FacadeStyle, id: number, roofColor: Color): void {
    let area = ringArea(rings[0]);
    for (const h of rings.slice(1)) area -= ringArea(h);
    if (area < 30) return;
    const random = rng(id * 3 + 1);
    const edges: { ax: number; az: number; ux: number; uz: number; len: number }[] = [];
    let total = 0;
    for (const r of rings) {
      const n = r.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const dx = r[j * 2] - r[i * 2];
        const dz = r[j * 2 + 1] - r[i * 2 + 1];
        const len = Math.hypot(dx, dz);
        if (len < 3) continue;
        edges.push({ ax: r[i * 2], az: r[i * 2 + 1], ux: dx / len, uz: dz / len, len });
        total += len;
      }
    }
    if (!total) return;
    const placed: [number, number, number][] = [];
    // A spot on a slope, f of the way up it, clear of the hips at the corners and of other items.
    const spot = (f: number, radius: number): [number, number, number, number] | null => {
      for (let attempt = 0; attempt < 8; attempt++) {
        let t = random() * total;
        let e = edges[0];
        for (const edge of edges) {
          e = edge;
          if (t < edge.len) break;
          t -= edge.len;
        }
        const margin = hip.depth * f + radius + 0.4; // the hips cut in from each corner
        if (e.len < margin * 2) continue;
        const s = margin + random() * (e.len - margin * 2);
        const ox = e.uz;
        const oz = -e.ux;
        const x = e.ax + e.ux * s - ox * hip.depth * f;
        const z = e.az + e.uz * s - oz * hip.depth * f;
        if (placed.some(([px, pz, pr]) => Math.hypot(px - x, pz - z) < pr + radius + 0.3)) continue;
        placed.push([x, z, radius]);
        return [x, hip.eaves + hip.rise * f, z, Math.atan2(ox, oz)];
      }
      return null;
    };
    const push = (item: Item) => {
      const key = `${Math.floor(item.x / CHUNK)},${Math.floor(item.z / CHUNK)}`;
      let list = this.buckets.get(key);
      if (!list) this.buckets.set(key, (list = []));
      list.push(item);
    };
    const count = (perHundred: number) => {
      const n = (area / 100) * perHundred;
      return Math.min(Math.floor(n) + (random() < n % 1 ? 1 : 0), 8);
    };
    const sink = 0.45; // the downhill side of anything on a 24 degree slope sits this much lower per meter
    if (DORMERS && style === 'classic') {
      for (let k = count(0.14); k > 0; k--) {
        const p = spot(0.22, 0.6);
        if (p) push({ kind: KIND.dormer, x: p[0], y: p[1] - 0.05, z: p[2], yaw: p[3], sx: 1, sy: 1, sz: 1, color: roofColor });
      }
    }
    for (let k = count(style === 'classic' ? 0.32 : 0.2); k > 0; k--) {
      const p = spot(0.55 + random() * 0.35, 0.35);
      const s = 0.9 + random() * 0.5;
      if (p) push({ kind: KIND.vent, x: p[0], y: p[1] - sink * 0.3, z: p[2], yaw: p[3], sx: s * 1.3, sy: s * (1.6 + random()), sz: s * 1.3, color: HUT_COLORS[Math.floor(random() * HUT_COLORS.length)] });
    }
    for (let k = count(0.22); k > 0; k--) {
      const p = spot(0.35 + random() * 0.4, 0.45);
      const s = 0.75 + random() * 0.5;
      if (p) push({ kind: KIND.dish, x: p[0], y: p[1] - sink * 0.2, z: p[2], yaw: (random() - 0.5) * 0.6, sx: s, sy: s, sz: s, color: AC_COLOR });
    }
    for (let k = count(0.18); k > 0; k--) {
      const p = spot(0.2 + random() * 0.4, 0.48);
      if (p) push({ kind: KIND.ac, x: p[0], y: p[1] - sink * 0.2, z: p[2], yaw: p[3], sx: 1, sy: 1, sz: 1, color: AC_COLOR });
    }
  }

  build(): Group {
    const group = new Group();
    group.name = 'rooftops';
    const geos = models();
    const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
    const m = new Matrix4();
    const q = new Quaternion();
    const pos = new Vector3();
    const scale = new Vector3();
    const up = new Vector3(0, 1, 0);
    for (const [key, items] of this.buckets) {
      const [gx, gz] = key.split(',').map(Number);
      const chunk: Chunk = { cx: (gx + 0.5) * CHUNK, cz: (gz + 0.5) * CHUNK, meshes: [] };
      geos.forEach((geo, kind) => {
        const list = items.filter((it) => it.kind === kind);
        if (!list.length) return;
        const mesh = new InstancedMesh(geo, material, list.length);
        list.forEach((it, k) => {
          q.setFromAxisAngle(up, it.yaw);
          mesh.setMatrixAt(k, m.compose(pos.set(it.x, it.y, it.z), q, scale.set(it.sx, it.sy, it.sz)));
          mesh.setColorAt(k, it.color);
        });
        mesh.computeBoundingSphere();
        mesh.castShadow = kind === KIND.hut;
        mesh.receiveShadow = true;
        mesh.name = `rooftops-${key}-${kind}`;
        chunk.meshes.push(mesh);
        group.add(mesh);
      });
      chunks.push(chunk);
    }
    this.buckets.clear();
    return group;
  }

}

const chunks: Chunk[] = [];

/** Hides rooftop clutter far from the camera. */
export function updateRooftops(camera: Camera, altitude: number): void {
  const { x, z } = camera.position;
  const above = Math.max(altitude - 30, 0);
  for (const c of chunks) {
    const dx = Math.max(Math.abs(x - c.cx) - CHUNK / 2, 0);
    const dz = Math.max(Math.abs(z - c.cz) - CHUNK / 2, 0);
    const visible = Math.hypot(dx, dz, above) < DRAW_DISTANCE;
    for (const mesh of c.meshes) mesh.visible = visible;
  }
}
