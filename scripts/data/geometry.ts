/** 2D geometry helpers for processing. Points are [x, y] in meters. */

export type Pt = [number, number];

/** Shoelace signed area (positive = counterclockwise when y points up). */
export function signedArea(ring: Pt[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

export function pointInRing(p: Pt, ring: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function centroid(ring: Pt[]): Pt {
  let x = 0;
  let y = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
  }
  return [x / ring.length, y / ring.length];
}

const samePt = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];

/**
 * Joins way geometries that share end points into chains.
 * Returns closed rings (without the repeated last point) and leftover open chains.
 */
export function joinWays(ways: Pt[][]): { closed: Pt[][]; open: Pt[][] } {
  const pending = ways.filter((w) => w.length >= 2).map((w) => w.slice());
  const closed: Pt[][] = [];
  const open: Pt[][] = [];

  while (pending.length) {
    let chain = pending.pop()!;
    let grew = true;
    while (grew && !samePt(chain[0], chain[chain.length - 1])) {
      grew = false;
      for (let i = 0; i < pending.length; i++) {
        const w = pending[i];
        const head = chain[0];
        const tail = chain[chain.length - 1];
        if (samePt(tail, w[0])) chain = chain.concat(w.slice(1));
        else if (samePt(tail, w[w.length - 1])) chain = chain.concat(w.slice(0, -1).reverse());
        else if (samePt(head, w[w.length - 1])) chain = w.concat(chain.slice(1));
        else if (samePt(head, w[0])) chain = w.slice().reverse().concat(chain.slice(1));
        else continue;
        pending.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (chain.length >= 4 && samePt(chain[0], chain[chain.length - 1])) closed.push(chain.slice(0, -1));
    else open.push(chain);
  }
  return { closed, open };
}

/**
 * Snaps a ring to a grid of 1/precision meters and removes duplicate and
 * collinear points. Returns null if the ring degenerates.
 */
export function cleanRing(ring: Pt[], precision: number): Pt[] | null {
  const snapped: Pt[] = [];
  for (const [x, y] of ring) {
    const p: Pt = [Math.round(x * precision), Math.round(y * precision)];
    const last = snapped[snapped.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) snapped.push(p);
  }
  while (snapped.length > 1 && samePt(snapped[0], snapped[snapped.length - 1])) snapped.pop();

  // Drop points that lie on the line between their neighbors (within 2 cm).
  let changed = true;
  while (changed && snapped.length >= 3) {
    changed = false;
    for (let i = 0; i < snapped.length && snapped.length >= 3; i++) {
      const a = snapped[(i + snapped.length - 1) % snapped.length];
      const b = snapped[i];
      const c = snapped[(i + 1) % snapped.length];
      const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len === 0 || Math.abs(cross) / len < 0.02 * precision) {
        snapped.splice(i, 1);
        changed = true;
        i--;
      }
    }
  }
  if (snapped.length < 3) return null;
  if (Math.abs(signedArea(snapped)) < 0.5 * precision * precision) return null; // under 0.5 m²
  return snapped;
}

/** Simplifies a polyline with Douglas-Peucker. */
export function simplifyLine(points: Pt[], tolerance: number): Pt[] {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, ay] = points[s];
    const [bx, by] = points[e];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((bx - ax) * (ay - points[i][1]) - (ax - points[i][0]) * (by - ay)) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > tolerance) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Simplifies a closed ring with Douglas-Peucker, keeping its two farthest-apart halves anchored. */
export function simplifyRing(ring: Pt[], tolerance: number): Pt[] {
  if (ring.length <= 4) return ring;
  // Split at the point farthest from the first one so both halves are open polylines.
  let far = 0;
  let best = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const a = simplifyLine(ring.slice(0, far + 1), tolerance);
  const b = simplifyLine([...ring.slice(far), ring[0]], tolerance);
  return [...a, ...b.slice(1, -1)];
}
