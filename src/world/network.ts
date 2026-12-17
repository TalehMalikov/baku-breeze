import type { CityData } from '../data/cityData';

/**
 * One direction of travel along a stretch of road between two junctions (or a
 * junction and a dead end). Cars and pedestrians move along `pts` and pick one
 * of `next` at the end.
 */
export interface Lane {
  /** Centerline points in meters, [x0, z0, x1, z1, ...] in the direction of travel. */
  pts: Float32Array;
  /** Distance along the lane at each point. */
  cum: Float32Array;
  length: number;
  from: number;
  to: number;
  /** Lanes that leave the end junction, not counting a U-turn unless it's a dead end. */
  next: number[];
  /** The lane running the other way along the same stretch, or -1 on one-way roads. */
  reverse: number;
  /** Half the road width in meters. */
  half: number;
  /** How far the road is drawn to the right of `pts` (one half of a dual carriageway), in meters. */
  shift: number;
  /** Index into CityData.roadClasses. */
  cls: number;
  oneway: boolean;
  /** Midpoint of the stretch, for picking lanes near the camera. */
  mx: number;
  mz: number;
}

export interface Network {
  lanes: Lane[];
  /** How many stretches meet at each junction node. */
  degree: Int32Array;
}

/**
 * Rebuilds a routable network from the city's road polylines, keeping only the
 * given classes. Polylines are split where they share a point with another
 * kept road; the data pipeline keeps those junction points exact.
 */
export function buildNetwork(data: Pick<CityData, 'roads' | 'roadClasses' | 'precision'>, classes: ReadonlySet<string>, respectOneway: boolean): Network {
  const s = 1 / data.precision;
  const keep = data.roads.filter(([cls]) => classes.has(data.roadClasses[cls]));

  const uses = new Map<string, number>();
  for (const [, , line] of keep) {
    for (let i = 0; i < line.length; i += 2) {
      const key = `${line[i]},${line[i + 1]}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }

  const nodes = new Map<string, number>();
  const nodeOf = (key: string): number => {
    let id = nodes.get(key);
    if (id === undefined) nodes.set(key, (id = nodes.size));
    return id;
  };

  const lanes: Lane[] = [];
  const addLane = (xs: number[], from: number, to: number, half: number, shift: number, cls: number, oneway: boolean): number => {
    const n = xs.length / 2;
    const pts = new Float32Array(xs);
    const cum = new Float32Array(n);
    for (let i = 1; i < n; i++) {
      cum[i] = cum[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
    }
    const m = Math.floor(n / 2) * 2;
    lanes.push({ pts, cum, length: cum[n - 1], from, to, next: [], reverse: -1, half, shift, cls, oneway, mx: pts[m], mz: pts[m + 1] });
    return lanes.length - 1;
  };

  for (const [cls, widthDm, line, dir, shiftDm] of keep) {
    const oneway = respectOneway ? (dir ?? 0) : 0;
    const half = (widthDm * s) / 2;
    const shift = (shiftDm ?? 0) * s;
    const count = line.length / 2;
    let start = 0;
    for (let i = 1; i < count; i++) {
      const key = `${line[i * 2]},${line[i * 2 + 1]}`;
      if (i < count - 1 && (uses.get(key) ?? 0) < 2) continue;
      const xs: number[] = [];
      for (let k = start; k <= i; k++) {
        const x = line[k * 2] * s;
        const z = line[k * 2 + 1] * s;
        // Drop repeated points so every segment has a direction.
        if (xs.length && Math.abs(x - xs[xs.length - 2]) < 0.05 && Math.abs(z - xs[xs.length - 1]) < 0.05) continue;
        xs.push(x, z);
      }
      const a = nodeOf(`${line[start * 2]},${line[start * 2 + 1]}`);
      const b = nodeOf(key);
      start = i;
      if (xs.length < 4 || a === b) continue;
      const rev: number[] = [];
      for (let k = xs.length - 2; k >= 0; k -= 2) rev.push(xs[k], xs[k + 1]);
      const fwd = oneway !== -1 ? addLane(xs, a, b, half, shift, cls, oneway !== 0) : -1;
      const bwd = oneway !== 1 ? addLane(rev, b, a, half, -shift, cls, oneway !== 0) : -1;
      if (fwd >= 0 && bwd >= 0) {
        lanes[fwd].reverse = bwd;
        lanes[bwd].reverse = fwd;
      }
    }
  }

  const out: number[][] = Array.from({ length: nodes.size }, () => []);
  const degree = new Int32Array(nodes.size);
  lanes.forEach((lane, i) => {
    out[lane.from].push(i);
    degree[lane.from]++;
    if (lane.reverse < 0) degree[lane.to]++;
  });
  for (const lane of lanes) {
    const options = out[lane.to];
    lane.next = options.filter((j) => j !== lane.reverse);
    if (!lane.next.length && lane.reverse >= 0) lane.next = [lane.reverse];
  }
  return { lanes, degree };
}

/**
 * Point and direction at distance `s` along a lane, shifted `offset` meters to
 * the right of travel. `hint` is the segment to start searching from; the
 * found segment is returned so a mover can pass it back next frame.
 */
export function sampleLane(lane: Lane, s: number, offset: number, hint: number, out: { x: number; z: number; dx: number; dz: number }): number {
  const { pts, cum } = lane;
  const last = cum.length - 2;
  let i = Math.min(Math.max(hint, 0), last);
  while (i < last && cum[i + 1] < s) i++;
  while (i > 0 && cum[i] > s) i--;
  const x0 = pts[i * 2];
  const z0 = pts[i * 2 + 1];
  const dx = pts[i * 2 + 2] - x0;
  const dz = pts[i * 2 + 3] - z0;
  const len = cum[i + 1] - cum[i] || 1;
  const t = Math.min(Math.max((s - cum[i]) / len, 0), 1);
  out.dx = dx / len;
  out.dz = dz / len;
  out.x = x0 + dx * t - out.dz * offset;
  out.z = z0 + dz * t + out.dx * offset;
  return i;
}

/** Unit direction of a lane's first (end = false) or last (end = true) segment. */
export function laneDirection(lane: Lane, end: boolean): [number, number] {
  const p = lane.pts;
  const i = end ? p.length - 4 : 0;
  const dx = p[i + 2] - p[i];
  const dz = p[i + 3] - p[i + 1];
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}
