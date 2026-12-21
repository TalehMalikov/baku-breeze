import { Color, Mesh, ShapeUtils, Vector2, type Object3D } from 'three';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { DrapeBuilder } from '../drape';
import { addGroundDetail, GROUND_KIND } from '../groundDetail';
import { patchMaterial } from '../../render/patches';
import { DRAPE_LIFT, LAYER, surfaceMaterial, surfaceMesh } from '../surfaces';
import type { Terrain } from '../terrain';
import { plantTrees, type TreeSpot } from '../trees';
import { MeshBuilder, offsetRing, ringArea, type V2, type V3 } from './meshBuilder';
import { nearOnly } from './nearOnly';
import { TK, tvTowerMaterial } from './tvTowerMaterial';
import { dish, strut } from './tvTowerParts';

/** The tower's axis (the middle of OpenStreetMap's tower parts). */
export const TV = { x: -1175.3, z: 1614.95 };

/** The base building (OSM way 1375091334): a trapezoid running south from the tower to the entrance... */
const TRAP: V2[] = [
  [-1192.2, 1611.1],
  [-1158.2, 1610.1],
  [-1164.5, 1656.5],
  [-1184.2, 1656.4],
];
/** ...and the round podium round the tower's foot (way 1375055417). */
const PODIUM_R = 21.5;
/** The service road looping round the tower (way 249222458) and its spur to the entrance (249222447). */
const LOOP: V2[] = [
  [-1213.9, 1654.7], [-1174.8, 1666.1], [-1161.1, 1670.3], [-1156.6, 1670.6], [-1151.1, 1668.5], [-1129.5, 1649.9],
  [-1128.3, 1647.0], [-1128.9, 1643.0], [-1131.9, 1638.3], [-1141.1, 1627.4], [-1146.7, 1619.7], [-1150.1, 1610.3],
  [-1156.4, 1598.0], [-1161.4, 1592.3], [-1167.7, 1588.3], [-1173.9, 1586.8], [-1179.1, 1587.5], [-1185.7, 1589.0],
  [-1197.4, 1596.5], [-1205.0, 1604.7],
];
const SPUR: V2[] = [[-1173.7, 1659.5], [-1174.8, 1666.1]];
/** The compound's fence (way 249222475). */
const FENCE: V2[] = [
  [-1050.7, 1517.1], [-1053.8, 1530.1], [-1057.3, 1609.0], [-1078.5, 1709.8], [-1081.0, 1711.9], [-1181.4, 1679.6],
  [-1289.5, 1659.5], [-1287.3, 1643.9], [-1296.2, 1623.0],
];
/** Pine woods on the hill round the compound (ways 323754505, 323754507, 358793750). */
const WOODS: V2[][] = [
  [[-1349.0, 1494.9], [-1323.3, 1483.8], [-1305.1, 1519.6], [-1202.3, 1617.0], [-1218.1, 1644.8], [-1266.4, 1642.9], [-1291.9, 1611.6], [-1317.5, 1587.6], [-1338.5, 1539.5]],
  [
    [-1248.4, 1403.9], [-1258.2, 1434.6], [-1259.3, 1485.7], [-1258.5, 1536.3], [-1256.5, 1553.5], [-1251.4, 1558.6], [-1207.6, 1595.6], [-1194.0, 1587.9],
    [-1174.0, 1583.1], [-1157.4, 1586.4], [-1146.5, 1606.3], [-1129.5, 1604.0], [-1152.9, 1545.7], [-1170.9, 1527.3], [-1195.7, 1551.2], [-1217.2, 1553.3],
    [-1214.8, 1537.3], [-1240.0, 1493.9], [-1234.5, 1470.0], [-1217.6, 1448.9], [-1225.7, 1402.4], [-1234.5, 1403.7], [-1231.5, 1431.2], [-1244.1, 1428.0],
  ],
  [[-1288.3, 1519.0], [-1275.9, 1534.8], [-1271.1, 1534.4], [-1270.3, 1532.5], [-1267.4, 1389.4], [-1284.8, 1401.5], [-1274.2, 1443.2], [-1274.5, 1476.1], [-1277.2, 1476.3], [-1284.6, 1515.0]],
];
/** The grounds inside the fence, between the woods. */
const GROUNDS: V2[] = [
  [-1289.5, 1659.5], [-1181.4, 1679.6], [-1081.0, 1711.9], [-1078.5, 1709.8], [-1057.3, 1609.0], [-1055.0, 1560.0], [-1100.0, 1552.0], [-1129.5, 1604.0],
  [-1146.5, 1606.3], [-1157.4, 1586.4], [-1174.0, 1583.1], [-1194.0, 1587.9], [-1207.6, 1595.6], [-1202.3, 1617.0], [-1218.1, 1644.8], [-1266.4, 1642.9], [-1287.3, 1643.9],
];
/** Two one-storey service buildings by the road (ways 249222454, 249222446). */
const HUTS: V2[][] = [
  [[-1122.4, 1649.5], [-1118.3, 1654.2], [-1121.9, 1657.3], [-1125.9, 1652.6]],
  [[-1131.4, 1680.6], [-1119.8, 1684.2], [-1121.2, 1688.6], [-1132.8, 1685.0]],
];

/** North of the compound: the restaurant pavilion by the viewpoint (way 249230214), its square (1080382806), car park (1080382805) and access road (249230193). */
const RESTAURANT: V2[] = [
  [-1174.4, 1514.0], [-1173.9, 1502.6], [-1168.9, 1502.8], [-1166.8, 1501.2], [-1150.3, 1505.0], [-1149.5, 1502.6], [-1143.2, 1505.1], [-1131.9, 1509.5],
  [-1122.1, 1493.4], [-1108.2, 1502.1], [-1099.6, 1508.5], [-1092.0, 1515.6], [-1103.5, 1528.4], [-1100.0, 1532.0], [-1109.0, 1541.6], [-1117.3, 1534.4],
  [-1127.9, 1527.6], [-1142.7, 1520.9], [-1156.4, 1517.0],
];
const SQUARE: V2[] = [
  [-1115.2, 1482.0], [-1128.5, 1475.7], [-1146.2, 1469.5], [-1162.6, 1466.3], [-1175.5, 1465.7], [-1175.2, 1478.9], [-1159.9, 1480.2], [-1146.9, 1483.3],
  [-1134.5, 1487.5], [-1136.1, 1491.1], [-1149.5, 1502.6], [-1143.2, 1505.1], [-1131.9, 1509.5], [-1122.1, 1493.4], [-1108.2, 1502.1], [-1099.6, 1508.5],
  [-1092.0, 1515.6], [-1085.9, 1521.7], [-1075.0, 1512.7], [-1086.7, 1501.6], [-1101.3, 1490.6],
];
const PARKING: V2[] = [
  [-1175.2, 1478.9], [-1173.9, 1502.6], [-1168.9, 1502.8], [-1166.8, 1501.2], [-1150.3, 1505.0], [-1149.5, 1502.6], [-1136.1, 1491.1], [-1134.5, 1487.5],
  [-1146.9, 1483.3], [-1159.9, 1480.2],
];
const ACCESS: V2[] = [
  [-1214.4, 1436.0], [-1203.6, 1445.5], [-1194.9, 1451.2], [-1184.7, 1455.8], [-1167.2, 1460.3], [-1147.8, 1465.1], [-1134.3, 1469.2], [-1109.5, 1479.4],
  [-1093.9, 1488.6], [-1078.7, 1501.3], [-1061.8, 1518.6], [-1060.6, 1522.7], [-1060.4, 1528.2], [-1064.0, 1530.9], [-1069.8, 1531.8], [-1082.0, 1530.1],
  [-1088.8, 1527.7], [-1093.5, 1525.4],
];

/** The ground is leveled within FLAT meters of the pad (the base and its forecourt), blending back over BLEND. */
const FLAT = 36;
const BLEND = 40;

function padDistance(x: number, z: number): number {
  const circle = Math.max(Math.hypot(x - TV.x, z - TV.z) - 28, 0);
  const dx = Math.max(-1193 - x, 0, x - -1156);
  const dz = Math.max(1608 - z, 0, z - 1668);
  return Math.min(circle, Math.hypot(dx, dz));
}

/**
 * Levels the hilltop under the tower, its base and forecourt (the real site
 * was cut flat), before the ground is built. Returns the height of the foot.
 */
export function levelTowerSite(terrain: Terrain): number {
  const t = terrain as unknown as { heights: Float32Array; normals: Float32Array; xs: Float32Array; zs: Float32Array; nx: number; nz: number };
  const level = terrain.heightAt(TV.x, TV.z);
  const reach = FLAT + BLEND + 60;
  let i0 = t.nx;
  let i1 = -1;
  let j0 = t.nz;
  let j1 = -1;
  for (let j = 0; j < t.nz; j++) {
    if (Math.abs(t.zs[j] - TV.z) > reach) continue;
    for (let i = 0; i < t.nx; i++) {
      if (Math.abs(t.xs[i] - TV.x) > reach) continue;
      const d = padDistance(t.xs[i], t.zs[j]);
      if (d >= FLAT + BLEND) continue;
      const u = Math.max((d - FLAT) / BLEND, 0);
      const k = 1 - u * u * (3 - 2 * u);
      t.heights[j * t.nx + i] += (level - t.heights[j * t.nx + i]) * k;
      i0 = Math.min(i0, i);
      i1 = Math.max(i1, i);
      j0 = Math.min(j0, j);
      j1 = Math.max(j1, j);
    }
  }
  if (i1 < 0) return level;
  // Normals of the points moved and their neighbours.
  const { nx, nz, xs, zs, heights: h, normals } = t;
  for (let j = Math.max(j0 - 1, 0); j <= Math.min(j1 + 1, nz - 1); j++) {
    for (let i = Math.max(i0 - 1, 0); i <= Math.min(i1 + 1, nx - 1); i++) {
      const ia = Math.max(i - 1, 0);
      const ib = Math.min(i + 1, nx - 1);
      const ja = Math.max(j - 1, 0);
      const jb = Math.min(j + 1, nz - 1);
      const gx = (h[j * nx + ib] - h[j * nx + ia]) / (xs[ib] - xs[ia]);
      const gz = (h[jb * nx + i] - h[ja * nx + i]) / (zs[jb] - zs[ja]);
      const len = Math.hypot(gx, 1, gz);
      normals.set([-gx / len, 1 / len, -gz / len], (j * nx + i) * 3);
    }
  }
  return level;
}

/** Where a ray from the tower's axis at bearing a leaves the trapezoid (the axis is inside it). */
function trapezoidReach(a: number): number {
  const dx = Math.cos(a);
  const dz = Math.sin(a);
  let best = Infinity;
  for (let k = 0; k < TRAP.length; k++) {
    const [ax, az] = TRAP[k];
    const [bx, bz] = TRAP[(k + 1) % TRAP.length];
    const ex = bx - ax;
    const ez = bz - az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const s = ((ax - TV.x) * ez - (az - TV.z) * ex) / den;
    const u = ((ax - TV.x) * dz - (az - TV.z) * dx) / den;
    if (s > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, s);
  }
  return best;
}

/** The base's outline: the round podium and the trapezoid, counterclockwise, the corners exact. */
function baseRing(samples: number): V2[] {
  const angles: number[] = [];
  for (let k = 0; k < samples; k++) angles.push((k / samples) * Math.PI * 2);
  const norm = (a: number) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  for (let k = 0; k < TRAP.length; k++) {
    const [ax, az] = TRAP[k];
    const [bx, bz] = TRAP[(k + 1) % TRAP.length];
    if (Math.hypot(ax - TV.x, az - TV.z) > PODIUM_R) angles.push(norm(Math.atan2(az - TV.z, ax - TV.x)));
    // Where this side crosses the podium's circle.
    const ex = bx - ax;
    const ez = bz - az;
    const fx = ax - TV.x;
    const fz = az - TV.z;
    const A = ex * ex + ez * ez;
    const B = 2 * (fx * ex + fz * ez);
    const C = fx * fx + fz * fz - PODIUM_R * PODIUM_R;
    const disc = B * B - 4 * A * C;
    if (disc <= 0) continue;
    for (const s of [(-B - Math.sqrt(disc)) / (2 * A), (-B + Math.sqrt(disc)) / (2 * A)]) {
      if (s > 0 && s < 1) angles.push(norm(Math.atan2(fz + ez * s, fx + ex * s)));
    }
  }
  angles.sort((p, q) => p - q);
  const ring: V2[] = [];
  let last = -1;
  for (const a of angles) {
    if (a - last < 1e-4) continue;
    last = a;
    const r = Math.max(PODIUM_R, trapezoidReach(a));
    ring.push([TV.x + Math.cos(a) * r, TV.z + Math.sin(a) * r]);
  }
  return ring;
}

const circle = (r: number, n: number): V2[] => Array.from({ length: n }, (_, k): V2 => [TV.x + Math.cos((k / n) * Math.PI * 2) * r, TV.z + Math.sin((k / n) * Math.PI * 2) * r]);
const ccw = (ring: V2[]): V2[] => (ringArea(ring) < 0 ? [...ring].reverse() : ring);

/** A small seeded random number generator (the same woods every time). */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inside(x: number, z: number, ring: V2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function lineDistance(x: number, z: number, line: V2[]): number {
  let best = Infinity;
  for (let k = 0; k + 1 < line.length; k++) {
    const [ax, az] = line[k];
    const [bx, bz] = line[k + 1];
    const ex = bx - ax;
    const ez = bz - az;
    const s = Math.min(Math.max(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez), 0), 1);
    best = Math.min(best, Math.hypot(x - ax - ex * s, z - az - ez * s));
  }
  return best;
}

/**
 * The base building, the forecourt, the satellite dishes and service huts go
 * into the tower's mesh (`b`). On computers the grounds (woods, lawns, the
 * service road), the fence, the railings and the trees come as well.
 */
export function buildTowerSite(b: MeshBuilder, terrain: Terrain, g: number, low: boolean): { extras: Object3D[]; footprints: Footprint[] } {
  const extras: Object3D[] = [];
  const ring = baseRing(low ? 48 : 120);
  const footprints: Footprint[] = [footprintFromRing(ring)];

  // The base building: two storeys under a heavy white roof slab, a third in a drum round the sleeve.
  b.floodlit = true;
  b.ground = g;
  b.tag = [TK.building, 2, 4.2, 0];
  b.prism(ring, g - 0.6, g + 8.4);
  const slab = offsetRing(ring, 1.2);
  b.tag = [TK.plain, 0.8, 0.8, 0.78];
  b.prism(slab, g + 8.4, g + 9.5);
  b.cap(slab, g + 8.4, false);
  b.tag = [TK.roof, 0, 0, 0];
  b.cap(slab, g + 9.5, true);
  const n = low ? 32 : 72;
  b.tag = [TK.building, 3, 4.2, 0];
  b.prism(circle(15.5, n), g + 9.5, g + 12.7);
  b.tag = [TK.plain, 0.8, 0.8, 0.78];
  b.prism(circle(16.3, n), g + 12.7, g + 13.5);
  b.cap(circle(16.3, n), g + 12.7, false);
  b.tag = [TK.roof, 0, 0, 0];
  b.cap(circle(16.3, n), g + 13.5, true);
  // Plant on the roof.
  b.tag = [TK.steel, 0.72, 0, 0];
  for (const [x, z, w, d, h] of [[-1167, 1640, 3.2, 2.2, 1.6], [-1182, 1646, 2.4, 2.4, 1.3], [-1176, 1632, 4.0, 1.6, 1.2]]) b.box(x, z, g + 9.5, g + 9.5 + h, w, d, 0);
  // The entrance at the south end: a glazed lobby under a canopy on two columns.
  const ex = -1174.35;
  b.tag = [TK.building, -1, 4.2, 0];
  b.box(ex, 1657.0, g - 0.2, g + 3.9, 10, 1.3, 0);
  b.tag = [TK.plain, 0.82, 0.82, 0.8];
  b.box(ex, 1660.6, g + 4.05, g + 4.5, 14, 8.2, 0, true);
  b.tag = [TK.steel, 0.75, 0, 0];
  for (const x of [ex - 6.2, ex + 6.2]) b.box(x, 1663.9, g, g + 4.05, 0.45, 0.45, 0);
  b.tag = [TK.paving, 0, 0, 0];
  b.box(ex, 1659.3, g - 0.2, g + 0.16, 12, 3.2, 0);

  // The service huts.
  for (const hut of HUTS) {
    const r = ccw(hut);
    const y = Math.min(...r.map(([x, z]) => terrain.heightAt(x, z)));
    b.ground = y;
    b.tag = [TK.building, 1, 3.4, y - g];
    b.prism(r, y - 0.5, y + 3.4);
    b.tag = [TK.roof, 0, 0, 0];
    b.cap(r, y + 3.4, true);
    footprints.push(footprintFromRing(r));
  }
  // The restaurant pavilion: one glazed storey under a white roof slab on a terrace.
  {
    const r = ccw(RESTAURANT);
    const hs = r.map(([x, z]) => terrain.heightAt(x, z));
    const lo = Math.min(...hs);
    const top = Math.max(...hs) + 4.4;
    b.ground = lo;
    // A limestone terrace wall where the slope falls away, the glazed dining room on it.
    b.floodlit = false;
    b.tag = [TK.plain, 0.6, 0.53, 0.42];
    b.prism(r, lo - 0.6, top - 4.4);
    b.floodlit = true;
    b.ground = top - 4.4;
    b.tag = [TK.building, -1, 4.4, top - 4.4 - g];
    b.prism(r, top - 4.4, top - 0.6);
    const roof = offsetRing(r, 0.9);
    b.tag = [TK.plain, 0.8, 0.8, 0.78];
    b.prism(roof, top - 0.6, top + 0.3);
    b.cap(roof, top - 0.6, false);
    b.tag = [TK.roof, 0, 0, 0];
    b.cap(roof, top + 0.3, true);
    footprints.push(footprintFromRing(r));
  }
  b.floodlit = false;

  // Satellite dishes on the slope west of the building, facing the southern sky.
  const dishes: [number, number, number, number, number, number][] = [
    // x, z, radius, azimuth (degrees from north), elevation, height of the mount
    [-1238, 1634, 4.6, 196, 38, 4.6],
    [-1247, 1611, 3.4, 172, 42, 3.8],
    [-1228, 1661, 2.6, 214, 34, 3.1],
  ];
  for (const [x, z, r, az, el, h] of dishes) {
    const y = terrain.heightAt(x, z);
    const A = (az * Math.PI) / 180;
    const E = (el * Math.PI) / 180;
    const d: V3 = [Math.sin(A) * Math.cos(E), Math.sin(E), -Math.cos(A) * Math.cos(E)];
    const c: V3 = [x, y + h, z];
    b.tag = [TK.steel, 0.6, 0, 0];
    b.box(x, z, y - 0.3, y + 0.4, r * 0.7, r * 0.7, 0);
    strut(b, [x, y + 0.4, z], [c[0] - d[0] * 0.5, c[1] - d[1] * 0.5, c[2] - d[2] * 0.5], r * 0.16);
    b.tag = [TK.dish, 0, 0, 0];
    const depth = r * 0.3;
    dish(b, c, d, r, depth, low ? 12 : 28, low ? 2 : 4, [TK.steel, 0.78, 0, 0]);
    // The feed on three arms at the focus.
    const f = (r * r) / (4 * depth);
    const focus: V3 = [c[0] + d[0] * f, c[1] + d[1] * f, c[2] + d[2] * f];
    // Two directions across the dish: horizontal (u) and up its face (v).
    const ul = Math.hypot(d[0], d[2]) || 1;
    const u: V3 = [-d[2] / ul, 0, d[0] / ul];
    const v: V3 = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    b.tag = [TK.steel, 0.7, 0, 0];
    for (let k = 0; k < 3; k++) {
      const t = (k / 3) * Math.PI * 2 + Math.PI / 2;
      const rim: V3 = [
        c[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * r * 0.97 + d[0] * depth,
        c[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * r * 0.97 + d[1] * depth,
        c[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * r * 0.97 + d[2] * depth,
      ];
      strut(b, rim, focus, 0.09);
    }
    strut(b, [focus[0] - d[0] * 0.2, focus[1] - d[1] * 0.2, focus[2] - d[2] * 0.2], [focus[0] + d[0] * 0.5, focus[1] + d[1] * 0.5, focus[2] + d[2] * 0.5], 0.35);
  }

  if (low) {
    // On phones the forecourt is part of the tower's mesh (the ground under it is level).
    b.tag = [TK.paving, 0, 0, 0];
    b.cap(offsetRing(ring, 7), g + 0.05, true);
    return { extras, footprints };
  }

  extras.push(woodsMesh(terrain), groundsMesh(terrain, ring));
  extras.push(detailMesh(terrain, g));
  plantTrees(treeSpots(ring));
  return { extras, footprints };
}

/** The lawns inside the fence, the forecourt's paving and the service road, draped on the ground. */
function groundsMesh(terrain: Terrain, ring: V2[]): Mesh {
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT + 0.01, true);
  builder.setSurface(GROUND_KIND.grass);
  builder.setColor(new Color('#7d9568'));
  fill(builder, GROUNDS);
  builder.setSurface(GROUND_KIND.plaza);
  builder.setColor(new Color('#bcb5a6'));
  fill(builder, offsetRing(ring, 7));
  fill(builder, SQUARE);
  builder.setColor(new Color('#6a6c70'));
  builder.setSurface(GROUND_KIND.service, 20);
  fill(builder, PARKING);
  for (const [line, half] of [[LOOP, 2.75], [SPUR, 3.2], [ACCESS, 3.5]] as const) {
    builder.setSurface(GROUND_KIND.service, half);
    roadStrip(builder, line, half);
  }
  const material = surfaceMaterial();
  addGroundDetail(material);
  return surfaceMesh(builder.build(), material, LAYER.areas + 0.6, 'tv-tower-grounds');
}

/** The pine woods' floor: dry needles and earth, darker in patches, under the trees. */
function woodsMesh(terrain: Terrain): Mesh {
  const builder = new DrapeBuilder(terrain, DRAPE_LIFT + 0.01, true);
  builder.setColor(new Color('#6f6549'));
  for (const w of WOODS) fill(builder, w);
  const material = surfaceMaterial();
  patchMaterial(material, 'tv-woods-floor', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTvWood;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTvWood = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vTvWood;\n${WOOD_NOISE}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
	float tvN = tvWoodNoise( vTvWood * 0.08 ) * 0.6 + tvWoodNoise( vTvWood * 0.5 ) * 0.4;
	diffuseColor.rgb *= mix( vec3( 0.55, 0.6, 0.5 ), vec3( 1.15, 1.08, 0.95 ), tvN );`,
      );
  });
  return surfaceMesh(builder.build(), material, LAYER.areas + 0.5, 'tv-tower-woods');
}

const WOOD_NOISE = /* glsl */ `
float tvWoodHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float tvWoodNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( tvWoodHash( i ), tvWoodHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( tvWoodHash( i + vec2( 0.0, 1.0 ) ), tvWoodHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
`;

function fill(builder: DrapeBuilder, poly: V2[]): void {
  const contour = poly.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) builder.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
}

/** A road ribbon along a line, mitered at its bends, with (along, across) coordinates for the ground's detail. */
function roadStrip(builder: DrapeBuilder, line: readonly V2[], half: number): void {
  const edges: number[][] = [];
  for (let i = 0; i < line.length; i++) {
    const [x, z] = line[i];
    const p = line[Math.max(i - 1, 0)];
    const q = line[Math.min(i + 1, line.length - 1)];
    const d0 = i > 0 ? norm2(x - p[0], z - p[1]) : norm2(q[0] - x, q[1] - z);
    const d1 = i < line.length - 1 ? norm2(q[0] - x, q[1] - z) : d0;
    const t = norm2(d0[0] + d1[0], d0[1] + d1[1]);
    const nx = -t[1];
    const nz = t[0];
    const miter = half / Math.max(nx * -d1[1] + nz * d1[0], 0.4);
    edges.push([x + nx * miter, z + nz * miter, x - nx * miter, z - nz * miter]);
  }
  let along = 0;
  for (let i = 1; i < line.length; i++) {
    const a0 = along;
    along += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    const [l0x, l0z, r0x, r0z] = edges[i - 1];
    const [l1x, l1z, r1x, r1z] = edges[i];
    builder.roadTriangle(l0x, l0z, l1x, l1z, r0x, r0z, [a0, 1, along, 1, a0, -1]);
    builder.roadTriangle(r0x, r0z, l1x, l1z, r1x, r1z, [a0, -1, along, 1, along, -1]);
  }
}

function norm2(x: number, z: number): [number, number] {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
}

/** Small things drawn only near: the fence's bars, the railings round the tower's platforms. */
function detailMesh(terrain: Terrain, g: number): Object3D {
  const b = new MeshBuilder();
  b.floodlit = false;
  // The fence: steel bars on a low concrete plinth, posts every 2.5 m.
  for (let k = 0; k + 1 < FENCE.length; k++) {
    const [ax, az] = FENCE[k];
    const [bx, bz] = FENCE[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const pieces = Math.max(Math.round(len / 2.5), 1);
    const angle = Math.atan2(bz - az, bx - ax);
    for (let p = 0; p < pieces; p++) {
      const s0 = p / pieces;
      const s1 = (p + 1) / pieces;
      const x0 = ax + (bx - ax) * s0;
      const z0 = az + (bz - az) * s0;
      const x1 = ax + (bx - ax) * s1;
      const z1 = az + (bz - az) * s1;
      const y0 = terrain.heightAt(x0, z0);
      const y1 = terrain.heightAt(x1, z1);
      const ym = Math.min(y0, y1);
      b.tag = [TK.plain, 0.52, 0.51, 0.48];
      b.box((x0 + x1) / 2, (z0 + z1) / 2, ym - 0.4, Math.max(y0, y1) + 0.35, len / pieces + 0.02, 0.28, angle);
      b.tag = [TK.plain, 0.035, 0.05, 0.04];
      b.box(x0, z0, y0 + 0.3, y0 + 2.05, 0.09, 0.09, angle);
      const top = Math.max(y0, y1) + 0.35;
      strut(b, [x0, top + 1.55, z0], [x1, top + 1.55, z1], 0.05);
      strut(b, [x0, top + 0.12, z0], [x1, top + 0.12, z1], 0.05);
      const bars = Math.round(len / pieces / 0.17);
      for (let q = 1; q < bars; q++) {
        const s = q / bars;
        b.box(x0 + (x1 - x0) * s, z0 + (z1 - z0) * s, top, top + 1.8, 0.03, 0.03, angle);
      }
    }
  }
  // Railings round the equipment deck's platforms and the mast's.
  b.tag = [TK.steel, 0.45, 0, 0];
  const rails: [number, number, number][] = [
    [190.8 + 0.35, 9.05, 41],
    [196.6 + 0.35, 9.05, 41],
  ];
  for (const [y, r, posts] of rails) {
    for (let k = 0; k < posts; k++) {
      const a = (k / posts) * Math.PI * 2;
      b.box(TV.x + Math.cos(a) * r, TV.z + Math.sin(a) * r, g + y, g + y + 1.1, 0.06, 0.06, a);
    }
    for (const yy of [1.05, 0.55]) {
      b.lathe(TV.x, TV.z, [{ r, y: g + y + yy }, { r, y: g + y + yy + 0.06 }], 48);
      b.lathe(TV.x, TV.z, [{ r, y: g + y + yy + 0.06 }, { r, y: g + y + yy }], 48);
    }
  }
  const mesh = new Mesh(b.build(), tvTowerMaterial());
  mesh.name = 'tv-tower-detail';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return nearOnly(mesh, 300, 120);
}

/** Pines and a few broadleaf trees in the woods, cypresses along the fence, olives and shrubs on the lawns. */
function treeSpots(ring: V2[]): TreeSpot[] {
  const rand = random(1996);
  const spots: TreeSpot[] = [];
  const apron = offsetRing(ring, 9);
  const pavilion = offsetRing(ccw(RESTAURANT), 3);
  const clear = (x: number, z: number, road: number) =>
    lineDistance(x, z, LOOP) > road &&
    lineDistance(x, z, SPUR) > road &&
    lineDistance(x, z, ACCESS) > road &&
    !inside(x, z, apron) &&
    !inside(x, z, SQUARE) &&
    !inside(x, z, PARKING) &&
    !inside(x, z, pavilion) &&
    lineDistance(x, z, FENCE) > 2.5;
  // The woods: a jittered grid, 8.5 m apart.
  for (const wood of WOODS) {
    const xs = wood.map((p) => p[0]);
    const zs = wood.map((p) => p[1]);
    for (let x = Math.min(...xs); x < Math.max(...xs); x += 8.5) {
      for (let z = Math.min(...zs); z < Math.max(...zs); z += 8.5) {
        const px = x + (rand() - 0.5) * 7;
        const pz = z + (rand() - 0.5) * 7;
        const roll = rand();
        if (!inside(px, pz, wood) || !clear(px, pz, 5.5) || roll < 0.12) continue;
        const species = roll < 0.75 ? 'pine' : roll < 0.87 ? 'acacia' : roll < 0.95 ? 'olive' : 'cypress';
        spots.push({ species, x: px, z: pz, scale: 0.75 + rand() * 0.5, bed: 'ground' });
      }
    }
  }
  // Cypresses in a row inside the south fence.
  for (let k = 4; k + 1 < FENCE.length - 2; k++) {
    const [ax, az] = FENCE[k];
    const [bx, bz] = FENCE[k + 1];
    const len = Math.hypot(bx - ax, bz - az);
    const nx = -(bz - az) / len;
    const nz = (bx - ax) / len;
    for (let s = 4; s < len - 4; s += 6.5) {
      const x = ax + ((bx - ax) * s) / len + nx * 4;
      const z = az + ((bz - az) * s) / len + nz * 4;
      if (inside(x, z, GROUNDS) && clear(x, z, 4)) spots.push({ species: 'cypress', x, z, scale: 0.85 + rand() * 0.3, bed: 'ground' });
    }
  }
  // Olives, locusts and shrubs scattered over the lawns.
  for (let k = 0; k < 140; k++) {
    const x = -1290 + rand() * 235;
    const z = 1555 + rand() * 157;
    if (!inside(x, z, GROUNDS) || !clear(x, z, 4.5)) continue;
    const roll = rand();
    spots.push({ species: roll < 0.4 ? 'shrub' : roll < 0.7 ? 'olive' : 'acacia', x, z, scale: roll < 0.4 ? 0.7 + rand() * 0.6 : 0.6 + rand() * 0.4, bed: 'ground' });
  }
  return spots;
}
