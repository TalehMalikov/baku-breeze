import { laneCount, type CityData } from '../data/cityData';
import type { JunctionsData } from '../data/junctionsData';
import { offsetLine } from './roads';

/**
 * Where the city's streets meet: every junction of the carriageways (three or
 * more arms), the shape of its box (the arms' kerbs rounded off at the
 * corners), which junctions have traffic lights (from OpenStreetMap's signal
 * nodes and crossings), and the crossings on the carriageways. Junctions a
 * few meters apart (the two halves of a divided avenue crossing a street)
 * form one cluster with one set of lights.
 *
 * This is only the layout: junctionMarkings.ts paints it on the roads,
 * trafficLights.ts puts up the lights and runs them, roadSigns.ts the signs.
 */

/** The carriageways (traffic's classes, without the service roads). */
export const CARRIAGEWAYS = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street',
  'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link',
]);
const RANK: Record<string, number> = {
  motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2, motorway_link: 4, trunk_link: 4, primary_link: 3, secondary_link: 2, tertiary_link: 1,
  unclassified: 1, residential: 1, living_street: 0,
};

/** The footpaths (roads.ts draws them as paving). */
const FOOTPATHS = new Set(['footway', 'pedestrian', 'steps', 'path', 'cycleway', 'bridleway', 'track']);
const ARM_REACH = 120; // meters an arm is followed out from its junction, at most
const CLUSTER_LINK = 28; // junctions joined by a stretch shorter than this share their lights
const KERB = 0.22; // meters: the kerb stones painted along a road's edges (groundDetail.ts)
const SIGNAL_REACH = 32; // meters from a junction within which a signal node belongs to it
const CROSSING_REACH = 26; // meters from a junction within which a crossing is part of it

export interface Arm {
  node: JNode;
  road: number;
  /** Whether the arm runs along the road's stored point order. */
  forward: boolean;
  /** Unit direction away from the node (over its first meters), and its right. */
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  half: number;
  /** Where the road is drawn: meters right of its line (one half of a divided avenue). */
  center: number;
  /** 1: one-way away from the node; -1: one-way into it; 0: two-way. */
  flow: number;
  /** Lanes toward the node and away from it. */
  lanesIn: number;
  lanesOut: number;
  rank: number;
  cls: string;
  /** Points in meters from the node outward (to the next junction, the road's end or ARM_REACH), and distances along. */
  pts: number[];
  cum: number[];
  length: number;
  /** Meters along the road's drawn line at the node (where its dashes are, roads.ts). */
  along0: number;
  /** The junction at the far end, if the arm reaches one. */
  far: JNode | null;
  /** Meters from the node to where the kerbs at the corners straighten out (0 where there are none). */
  corner: number;
  /** Meters from the node to the end of the junction box on this arm. */
  edge: number;
  /** Meters from the node to the stop line (traffic coming in at lights), or -1. */
  stop: number;
  /** The crossing at the junction on this arm, if there is one. */
  crossing: Crossing | null;
  /** Which phase of the lights lets traffic in from this arm (0 or 1), or -1 if there are none. */
  phase: number;
  /** Whether the cluster's traffic enters through this arm (it comes from outside the cluster). */
  entry: boolean;
}

/** A rounded kerb corner between two arms: arc center, radius, and the arc from `a0` to `a1` (radians, the short way). */
export interface Corner {
  cx: number;
  cz: number;
  r: number;
  a0: number;
  a1: number;
  /** The arms on either side, and the meters along each where the arc meets their kerbs. */
  armA: Arm;
  armB: Arm;
  tA: number;
  tB: number;
}

export interface JNode {
  x: number;
  z: number;
  key: number;
  /** Arms in order of angle. */
  arms: Arm[];
  corners: Corner[];
  /** The two arms of the road running straight through (the side roads give way), or null. */
  through: [Arm, Arm] | null;
  cluster: Cluster;
}

export interface Cluster {
  id: number;
  nodes: JNode[];
  x: number;
  z: number;
  signalled: boolean;
  /** Seconds the cluster's light cycle is shifted by. */
  offset: number;
  /** Direction of the main road (traffic along it goes in phase 0, across it in phase 1). */
  axisX: number;
  axisZ: number;
}

export interface Crossing {
  x: number;
  z: number;
  kind: number; // 0 unmarked (no paint), 1 a zebra, 2 at lights
  tactile: boolean;
  road: number;
  /** Unit direction of the road there (its stored order), its right, the drawn middle (meters right) and half width. */
  dx: number;
  dz: number;
  nx: number;
  nz: number;
  center: number;
  half: number;
  /** Half its width along the road, meters. */
  width: number;
  /** One-way (1 along the stored order, -1 against) or 0. */
  oneway: number;
  /** The lights it belongs to (a junction's cluster, or its own), or null for a plain zebra. */
  cluster: Cluster | null;
  /** Whether it has lights of its own, in the middle of a block. */
  midBlock: boolean;
  /** Meters out along its junction's arm, or -1 away from junctions. */
  distance: number;
  /**
   * Where the footpath crosses the road as mapped (the zebra may be moved off a rounded corner):
   * the road is drawn again there over the path's paving, `reach` meters each way along it,
   * `along` meters along its drawn line. Null where no footpath is drawn across.
   */
  patch: { x: number; z: number; dx: number; dz: number; along: number; reach: number } | null;
}

export interface JunctionLayout {
  nodes: JNode[];
  clusters: Cluster[];
  crossings: Crossing[];
  /** Junction nodes by key (x and z in decimeters). */
  byKey: Map<number, JNode>;
  precision: number;
}

export const nodeKey = (xdm: number, zdm: number): number => (xdm + 60000) * 200000 + (zdm + 60000);

/** Whether a spot is left out (the Old City lanes, Government House's square, the DriveAtBaku district). */
export type Excluded = (x: number, z: number) => boolean;

function hash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The point and unit direction `s` meters along a polyline (meters, with distances `cum`). */
export function along(pts: readonly number[], cum: readonly number[], s: number): [number, number, number, number] {
  const n = cum.length;
  let i = 0;
  while (i < n - 2 && cum[i + 1] < s) i++;
  const len = cum[i + 1] - cum[i] || 1;
  const dx = (pts[i * 2 + 2] - pts[i * 2]) / len;
  const dz = (pts[i * 2 + 3] - pts[i * 2 + 1]) / len;
  const t = s - cum[i];
  return [pts[i * 2] + dx * t, pts[i * 2 + 1] + dz * t, dx, dz];
}

export function buildJunctions(data: CityData, info: JunctionsData | null, excluded: Excluded): JunctionLayout {
  const s = 1 / data.precision;
  const roads = data.roads;
  const isCar = roads.map(([cls]) => CARRIAGEWAYS.has(data.roadClasses[cls]));

  // How many directions leave each point of the carriageways.
  const degree = new Map<number, number>();
  const at = new Map<number, [number, number][]>(); // point key -> (road, index)
  roads.forEach(([, , line], r) => {
    if (!isCar[r]) return;
    const n = line.length / 2;
    for (let i = 0; i < n; i++) {
      const k = nodeKey(line[i * 2], line[i * 2 + 1]);
      degree.set(k, (degree.get(k) ?? 0) + (i > 0 ? 1 : 0) + (i < n - 1 ? 1 : 0));
      const list = at.get(k);
      if (list) list.push([r, i]);
      else at.set(k, [[r, i]]);
    }
  });

  const nodes: JNode[] = [];
  const byKey = new Map<number, JNode>();
  for (const [k, d] of degree) {
    if (d < 3) continue;
    const [r, i] = at.get(k)![0];
    const line = roads[r][2];
    const x = line[i * 2] * s;
    const z = line[i * 2 + 1] * s;
    if (excluded(x, z)) continue;
    const node = { x, z, key: k, arms: [], corners: [], through: null, cluster: null as unknown as Cluster } satisfies JNode as JNode;
    nodes.push(node);
    byKey.set(k, node);
  }

  // Meters along each road's drawn line (shifted for a divided avenue's halves) at each of its points.
  const drawnAlong = new Map<number, number[]>();
  const alongAt = (r: number, i: number): number => {
    let cum = drawnAlong.get(r);
    if (!cum) {
      const [, , stored, , shiftDm] = roads[r];
      const line = shiftDm ? offsetLine(stored, shiftDm) : stored;
      cum = [0];
      for (let j = 1; j < line.length / 2; j++) cum.push(cum[j - 1] + Math.hypot(line[j * 2] - line[j * 2 - 2], line[j * 2 + 1] - line[j * 2 - 1]) * s);
      drawnAlong.set(r, cum);
    }
    return cum[i];
  };

  // Arms: each road out of each junction, followed to the next junction (or its end).
  for (const node of nodes) {
    for (const [r, i] of at.get(node.key)!) {
      const [cls, widthDm, line, oneway, shiftDm] = roads[r];
      const n = line.length / 2;
      for (const step of [-1, 1]) {
        if (i + step < 0 || i + step >= n) continue;
        const pts = [node.x, node.z];
        const cum = [0];
        let far: JNode | null = null;
        for (let j = i + step; j >= 0 && j < n; j += step) {
          const x = line[j * 2] * s;
          const z = line[j * 2 + 1] * s;
          const l = Math.hypot(x - pts[pts.length - 2], z - pts[pts.length - 1]);
          if (l < 0.05) continue;
          pts.push(x, z);
          cum.push(cum[cum.length - 1] + l);
          const other = degree.get(nodeKey(line[j * 2], line[j * 2 + 1])) ?? 0;
          if (other >= 3) {
            far = byKey.get(nodeKey(line[j * 2], line[j * 2 + 1])) ?? null;
            break;
          }
          if (cum[cum.length - 1] > ARM_REACH) break;
        }
        if (pts.length < 4) continue;
        const length = cum[cum.length - 1];
        const [px, pz] = along(pts, cum, Math.min(6, length));
        const dl = Math.hypot(px - node.x, pz - node.z) || 1;
        const dx = (px - node.x) / dl;
        const dz = (pz - node.z) / dl;
        const forward = step > 0;
        const flow = oneway ? (forward ? oneway : -oneway) : 0;
        const half = (widthDm * s) / 2;
        const lanes = laneCount(half, !!oneway);
        const name = data.roadClasses[cls];
        node.arms.push({
          node, road: r, forward, dx, dz, nx: -dz, nz: dx, half,
          center: ((forward ? 1 : -1) * (shiftDm ?? 0)) * s,
          flow, lanesIn: flow === 1 ? 0 : lanes, lanesOut: flow === -1 ? 0 : lanes,
          rank: RANK[name] ?? 1, cls: name, pts, cum, length, along0: alongAt(r, i), far,
          corner: 0, edge: 0, stop: -1, crossing: null, phase: -1, entry: false,
        });
      }
    }
    node.arms.sort((a, b) => Math.atan2(a.dz, a.dx) - Math.atan2(b.dz, b.dx));
  }

  // Clusters: junctions joined by short stretches.
  const parent = nodes.map((_, i) => i);
  const index = new Map(nodes.map((n, i) => [n, i]));
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const node of nodes) {
    for (const arm of node.arms) {
      if (arm.far && arm.length < CLUSTER_LINK) parent[find(index.get(node)!)] = find(index.get(arm.far)!);
    }
  }
  const clusterOf = new Map<number, Cluster>();
  const clusters: Cluster[] = [];
  nodes.forEach((node, i) => {
    const root = find(i);
    let c = clusterOf.get(root);
    if (!c) {
      c = { id: clusters.length, nodes: [], x: 0, z: 0, signalled: false, offset: 0, axisX: 1, axisZ: 0 };
      clusterOf.set(root, c);
      clusters.push(c);
    }
    c.nodes.push(node);
    node.cluster = c;
  });
  for (const c of clusters) {
    c.x = c.nodes.reduce((t, n) => t + n.x, 0) / c.nodes.length;
    c.z = c.nodes.reduce((t, n) => t + n.z, 0) / c.nodes.length;
    c.offset = hash(Math.round(c.x * 7 + c.z * 13)) * 1000;
  }

  // A spatial grid of the junction nodes, for finding the one nearest a point.
  const CELL = 40;
  const grid = new Map<string, JNode[]>();
  for (const n of nodes) {
    const k = `${Math.floor(n.x / CELL)},${Math.floor(n.z / CELL)}`;
    const list = grid.get(k);
    if (list) list.push(n);
    else grid.set(k, [n]);
  }
  const nearestNode = (x: number, z: number, reach: number): JNode | null => {
    let best: JNode | null = null;
    let bestD = reach;
    for (let gx = Math.floor((x - reach) / CELL); gx <= Math.floor((x + reach) / CELL); gx++) {
      for (let gz = Math.floor((z - reach) / CELL); gz <= Math.floor((z + reach) / CELL); gz++) {
        for (const n of grid.get(`${gx},${gz}`) ?? []) {
          const d = Math.hypot(n.x - x, n.z - z);
          if (d < bestD) {
            bestD = d;
            best = n;
          }
        }
      }
    }
    return best;
  };

  // Every junction point, left out or not: a crossing near one isn't in the middle of a block.
  const allJunctions: [number, number][] = [];
  for (const [key, d] of degree) {
    if (d < 3) continue;
    const [r, i] = at.get(key)![0];
    allJunctions.push([roads[r][2][i * 2] * s, roads[r][2][i * 2 + 1] * s]);
  }
  const nearJunction = (x: number, z: number) => allJunctions.some(([jx, jz]) => Math.abs(jx - x) < CROSSING_REACH && Math.abs(jz - z) < CROSSING_REACH && Math.hypot(jx - x, jz - z) < CROSSING_REACH);

  // The footpaths' points (drawn as paving strips, roads.ts): half their width and direction there.
  const footAt = new Map<number, { half: number; dx: number; dz: number }>();
  roads.forEach(([cls, widthDm, line]) => {
    if (!FOOTPATHS.has(data.roadClasses[cls])) return;
    const n = line.length / 2;
    for (let i = 0; i < n; i++) {
      const a = Math.max(i - 1, 0);
      const b = Math.min(i + 1, n - 1);
      const dx = line[b * 2] - line[a * 2];
      const dz = line[b * 2 + 1] - line[a * 2 + 1];
      const l = Math.hypot(dx, dz) || 1;
      const k = nodeKey(line[i * 2], line[i * 2 + 1]);
      const half = (widthDm * s) / 2;
      if ((footAt.get(k)?.half ?? 0) < half) footAt.set(k, { half, dx: dx / l, dz: dz / l });
    }
  });

  // Crossings: onto the carriageway they cross. Wherever a footpath meets a carriageway (mapped as a
  // crossing or not), its paving is kept off the road.
  const crossings: Crossing[] = [];
  const crossingAt = new Set<number>();
  const addCrossing = (key: number, kind: number, tactile: boolean) => {
    const hit = at.get(key)?.find(([r]) => isCar[r]);
    if (!hit || crossingAt.has(key)) return;
    const [r, j] = hit;
    const [cls, widthDm, line, oneway, shiftDm] = roads[r];
    const x = line[j * 2] * s;
    const z = line[j * 2 + 1] * s;
    if (excluded(x, z)) return;
    const n = line.length / 2;
    const a = Math.max(j - 1, 0);
    const b = Math.min(j + 1, n - 1);
    let dx = (line[b * 2] - line[a * 2]) * s;
    let dz = (line[b * 2 + 1] - line[a * 2 + 1]) * s;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const half = (widthDm * s) / 2;
    const name = data.roadClasses[cls];
    const foot = footAt.get(key);
    const sin = foot ? Math.abs(foot.dx * dz - foot.dz * dx) : 1;
    const patch = foot ? { x, z, dx, dz, along: alongAt(r, j), reach: foot.half / Math.max(sin, 0.5) + 0.3 } : null;
    if (!patch && !kind) return;
    crossingAt.add(key);
    crossings.push({
      x, z, kind, tactile, road: r, dx, dz, nx: -dz, nz: dx,
      center: (shiftDm ?? 0) * s, half, width: name === 'residential' || name === 'living_street' || half < 3.5 ? 1.5 : 2,
      oneway: oneway ?? 0, cluster: null, midBlock: false, distance: -1, patch,
    });
  };
  const k = info ? 1 / info.precision : 1;
  if (info) {
    const C = info.crossings;
    for (let i = 0; i < C.length; i += 4) addCrossing(nodeKey(Math.round(C[i] * k * data.precision), Math.round(C[i + 1] * k * data.precision)), C[i + 2], (C[i + 3] & 1) === 1);
  }
  for (const key of footAt.keys()) addCrossing(key, 0, false);

  // Lights: clusters near a signal node, or with two or more crossings at lights.
  if (info) {
    const S = info.signals;
    for (let i = 0; i < S.length; i += 2) {
      const n = nearestNode(S[i] * k, S[i + 1] * k, SIGNAL_REACH);
      if (n) n.cluster.signalled = true;
    }
  }
  const lit = new Map<Cluster, number>();
  for (const c of crossings) {
    if (c.kind !== 2) continue;
    const n = nearestNode(c.x, c.z, CROSSING_REACH);
    if (n) lit.set(n.cluster, (lit.get(n.cluster) ?? 0) + 1);
  }
  for (const [c, count] of lit) if (count >= 2) c.signalled = true;

  for (const node of nodes) layoutNode(node);

  // Each crossing near a junction joins it: its arm's box reaches past it, and (at lights) the stop line is before it.
  for (const c of crossings) {
    if (!c.kind) continue;
    const n = nearestNode(c.x, c.z, CROSSING_REACH);
    let best: { arm: Arm; d: number } | null = null;
    if (n) {
      for (const node of n.cluster.nodes) {
        for (const arm of node.arms) {
          if (arm.road !== c.road) continue;
          // The crossing's distance out along the arm.
          for (let i = 0; i + 1 < arm.cum.length && arm.cum[i] < CROSSING_REACH; i++) {
            const ax = arm.pts[i * 2];
            const az = arm.pts[i * 2 + 1];
            const sl = arm.cum[i + 1] - arm.cum[i];
            const ux = (arm.pts[i * 2 + 2] - ax) / sl;
            const uz = (arm.pts[i * 2 + 3] - az) / sl;
            const t = (c.x - ax) * ux + (c.z - az) * uz;
            if (t < -0.01 || t > sl + 0.01 || Math.abs((c.x - ax) * -uz + (c.z - az) * ux) > 0.5) continue;
            const d = arm.cum[i] + t;
            if (d > 0.5 && (!best || d < best.d)) best = { arm, d };
            break;
          }
        }
      }
    }
    if (best && best.d < CROSSING_REACH && !(best.arm.crossing && best.arm.crossing !== c)) {
      const arm = best.arm;
      arm.crossing = c;
      if (n!.cluster.signalled) c.cluster = n!.cluster;
      // Zebras are painted where the kerb runs straight: one mapped inside the rounded corner moves out past it.
      let d = best.d;
      const clear = arm.corner + c.width + 0.4;
      if (d < clear && clear + c.width < arm.length) {
        d = clear;
        const [x, z, dx, dz] = along(arm.pts, arm.cum, d);
        const sign = arm.forward ? 1 : -1;
        c.x = x;
        c.z = z;
        c.dx = dx * sign;
        c.dz = dz * sign;
        c.nx = -c.dz;
        c.nz = c.dx;
      }
      c.distance = d;
    } else if (n) {
      // By a junction but not on one of its arms (or a second one on an arm): its lights, if any.
      if (n.cluster.signalled) c.cluster = n.cluster;
    } else if (c.kind === 2 && !nearJunction(c.x, c.z)) {
      // Lights of its own, in the middle of a block.
      const own: Cluster = { id: clusters.length, nodes: [], x: c.x, z: c.z, signalled: true, offset: hash(Math.round(c.x * 7 + c.z * 13)) * 1000, axisX: c.dx, axisZ: c.dz };
      clusters.push(own);
      c.cluster = own;
      c.midBlock = true;
    }
  }

  // Stop lines and phases at the lights; the box reaches past the crossing at the junction.
  for (const cluster of clusters) {
    if (!cluster.signalled || !cluster.nodes.length) continue;
    const entries: Arm[] = [];
    for (const node of cluster.nodes) {
      for (const arm of node.arms) {
        arm.entry = !(arm.far && arm.far.cluster === cluster);
        if (!arm.entry) continue;
        const c = arm.crossing;
        const d = c ? c.distance : -1;
        if (c && d >= 0) arm.edge = Math.max(arm.edge, Math.min(d + c.width + 0.15, arm.length));
        if (arm.lanesIn > 0) {
          arm.stop = Math.min(Math.max(arm.edge + 1.2, arm.corner + 1.2, c && d >= 0 ? d + c.width + 1.2 : 0), arm.length - 1);
          entries.push(arm);
        }
      }
    }
    if (!entries.length) {
      cluster.signalled = false;
      continue;
    }
    // Two phases: along the main road, then across it.
    const main = entries.reduce((a, b) => (b.lanesIn + b.rank * 0.5 > a.lanesIn + a.rank * 0.5 ? b : a));
    cluster.axisX = main.dx;
    cluster.axisZ = main.dz;
    for (const arm of entries) arm.phase = Math.abs(arm.dx * main.dx + arm.dz * main.dz) > Math.SQRT1_2 ? 0 : 1;
  }

  return { nodes, clusters, crossings, byKey, precision: data.precision };
}

/** Kerb corner radius between two arms, meters: tighter on narrow streets. */
function cornerRadius(a: Arm, b: Arm): number {
  return Math.min(Math.max(2.2 + 0.65 * Math.min(a.half, b.half), 3), 9);
}

/**
 * The corners between neighboring arms (rounded kerbs where they meet at a
 * clear angle), where each arm's kerbs straighten out, and the road running
 * straight through, if any.
 */
function layoutNode(node: JNode): void {
  const arms = node.arms;
  const m = arms.length;
  for (let i = 0; i < m; i++) {
    const a = arms[i];
    const b = arms[(i + 1) % m];
    let phi = Math.atan2(b.dz, b.dx) - Math.atan2(a.dz, a.dx);
    if (phi <= 0) phi += Math.PI * 2;
    if (phi < (25 * Math.PI) / 180 || phi > (165 * Math.PI) / 180) continue;
    // The kerb lines on the wedge's side: a's right edge, b's left edge.
    const oa = a.center + a.half;
    const ob = b.center - b.half;
    const rx = b.nx * ob - a.nx * oa;
    const rz = b.nz * ob - a.nz * oa;
    const det = -a.dx * b.dz + b.dx * a.dz;
    if (Math.abs(det) < 1e-6) continue;
    const t = (-rx * b.dz + b.dx * rz) / det;
    const sB = (a.dx * rz - a.dz * rx) / det;
    // Tighter at an acute corner, as built: the curve reaches no further along the kerbs than at a right angle.
    const tan = Math.tan(phi / 2);
    const r = cornerRadius(a, b) * Math.min(tan, 1);
    const kk = r / tan;
    const tA = t + kk;
    const tB = sB + kk;
    if (tA < 0.5 || tB < 0.5 || tA > Math.min(a.length, 30) || tB > Math.min(b.length, 30)) continue;
    const cx = node.x + a.dx * tA + a.nx * (oa + r);
    const cz = node.z + a.dz * tA + a.nz * (oa + r);
    const pax = node.x + a.dx * tA + a.nx * oa;
    const paz = node.z + a.dz * tA + a.nz * oa;
    const pbx = node.x + b.dx * tB + b.nx * ob;
    const pbz = node.z + b.dz * tB + b.nz * ob;
    let a0 = Math.atan2(paz - cz, pax - cx);
    let a1 = Math.atan2(pbz - cz, pbx - cx);
    // The short way round.
    if (a1 - a0 > Math.PI) a1 -= Math.PI * 2;
    if (a0 - a1 > Math.PI) a1 += Math.PI * 2;
    node.corners.push({ cx, cz, r, a0, a1, armA: a, armB: b, tA, tB });
    a.corner = Math.max(a.corner, tA);
    b.corner = Math.max(b.corner, tB);
  }
  // The road straight through: the most important pair of arms running opposite ways.
  let best: [Arm, Arm] | null = null;
  let bestRank = -1;
  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const a = arms[i];
      const b = arms[j];
      if (a.dx * b.dx + a.dz * b.dz > -0.87) continue;
      const rank = Math.min(a.rank, b.rank) * 10 + Math.min(a.half, b.half);
      if (rank > bestRank) {
        bestRank = rank;
        best = [a, b];
      }
    }
  }
  if (best && arms.every((x) => best.includes(x) || x.rank <= Math.min(best[0].rank, best[1].rank))) node.through = best;
  const widest = Math.max(...arms.map((x) => x.half + Math.abs(x.center)));
  for (const arm of arms) {
    arm.edge = Math.min(Math.max(arm.corner, node.through?.includes(arm) ? 0 : widest * 0.8) + 0.3, arm.length);
  }
}

/** Kerb width the junction painting keeps clear along the roads' edges. */
export const KERB_WIDTH = KERB;
