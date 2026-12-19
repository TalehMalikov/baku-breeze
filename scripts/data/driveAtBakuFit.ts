/**
 * Helpers for fitting DriveAtBaku's map onto ours (see driveAtBaku.ts): 1 m
 * rasters, distance transforms, a smooth field that moves his roads onto
 * OpenStreetMap's, and tracing a raster mask into polygons.
 */

/** A 1 m raster over a box of the world (x east, z south). */
export class Grid {
  readonly x0: number;
  readonly z0: number;
  readonly w: number;
  readonly h: number;
  constructor(x0: number, z0: number, x1: number, z1: number) {
    this.x0 = x0;
    this.z0 = z0;
    this.w = Math.ceil(x1 - x0);
    this.h = Math.ceil(z1 - z0);
  }
  get size(): number {
    return this.w * this.h;
  }
  /** Cell index at a point, or -1 outside. */
  at(x: number, z: number): number {
    const i = Math.floor(x - this.x0);
    const j = Math.floor(z - this.z0);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? -1 : j * this.w + i;
  }
  /** Bilinear sample of a float raster at a point (cell centers at half meters); `outside` beyond the grid. */
  sample(data: Float32Array, x: number, z: number, outside = 0): number {
    const u = x - this.x0 - 0.5;
    const v = z - this.z0 - 0.5;
    if (!(u >= 0 && v >= 0 && u < this.w - 1 && v < this.h - 1)) return outside;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const k = j * this.w + i;
    return (data[k] * (1 - fu) + data[k + 1] * fu) * (1 - fv) + (data[k + this.w] * (1 - fu) + data[k + this.w + 1] * fu) * fv;
  }
}

/** Calls fn for every cell whose middle lies in the triangle, with its barycentric weights. */
export function scanTriangle(g: Grid, ax: number, az: number, bx: number, bz: number, cx: number, cz: number, fn: (k: number, wa: number, wb: number) => void): void {
  const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(det) < 1e-9) return;
  const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) - g.x0));
  const i1 = Math.min(g.w - 1, Math.ceil(Math.max(ax, bx, cx) - g.x0));
  const j0 = Math.max(0, Math.floor(Math.min(az, bz, cz) - g.z0));
  const j1 = Math.min(g.h - 1, Math.ceil(Math.max(az, bz, cz) - g.z0));
  for (let j = j0; j <= j1; j++) {
    const z = g.z0 + j + 0.5;
    for (let i = i0; i <= i1; i++) {
      const x = g.x0 + i + 0.5;
      const wa = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
      const wb = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      if (wa >= -1e-9 && wb >= -1e-9 && wa + wb <= 1 + 1e-9) fn(j * g.w + i, wa, wb);
    }
  }
}

/** Fills a ring (flat x, z, even-odd) into a mask with `value`. */
export function fillRing(g: Grid, mask: Uint8Array, ring: readonly number[], value = 1): void {
  let z0 = Infinity;
  let z1 = -Infinity;
  for (let k = 1; k < ring.length; k += 2) {
    z0 = Math.min(z0, ring[k]);
    z1 = Math.max(z1, ring[k]);
  }
  for (let j = Math.max(0, Math.floor(z0 - g.z0)); j <= Math.min(g.h - 1, Math.ceil(z1 - g.z0)); j++) {
    const z = g.z0 + j + 0.5;
    const xs: number[] = [];
    for (let k = 0, m = ring.length - 2; k < ring.length; m = k, k += 2) {
      const za = ring[m + 1];
      const zb = ring[k + 1];
      if (za > z !== zb > z) xs.push(ring[m] + ((z - za) * (ring[k] - ring[m])) / (zb - za));
    }
    xs.sort((a, b) => a - b);
    for (let q = 0; q + 1 < xs.length; q += 2) {
      for (let i = Math.max(0, Math.ceil(xs[q] - g.x0 - 0.5)); i <= Math.min(g.w - 1, Math.floor(xs[q + 1] - g.x0 - 0.5)); i++) mask[j * g.w + i] = value;
    }
  }
}

/** Marks cells within `r` meters of a polyline. */
export function strokeLine(g: Grid, mask: Uint8Array, line: readonly number[], r: number, value = 1): void {
  for (let k = 0; k + 3 < line.length; k += 2) {
    const [ax, az, bx, bz] = [line[k], line[k + 1], line[k + 2], line[k + 3]];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    for (let j = Math.max(0, Math.floor(Math.min(az, bz) - r - g.z0)); j <= Math.min(g.h - 1, Math.ceil(Math.max(az, bz) + r - g.z0)); j++) {
      for (let i = Math.max(0, Math.floor(Math.min(ax, bx) - r - g.x0)); i <= Math.min(g.w - 1, Math.ceil(Math.max(ax, bx) + r - g.x0)); i++) {
        const x = g.x0 + i + 0.5;
        const z = g.z0 + j + 0.5;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) <= r) mask[j * g.w + i] = value;
      }
    }
  }
}

/** Squared distance transform of one row/column (Felzenszwalb and Huttenlocher); "far" is 1e20. */
function edt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, zz: Float64Array): void {
  let k = 0;
  v[0] = 0;
  zz[0] = -Infinity;
  zz[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= zz[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    zz[k] = s;
    zz[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (zz[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Distance (meters) from every cell to the nearest cell where `mask` is set (0 there). */
export function distanceTo(mask: Uint8Array, w: number, h: number): Float32Array {
  const n = Math.max(w, h);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const zz = new Float64Array(n + 1);
  const tmp = new Float64Array(w * h);
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < h; j++) f[j] = mask[j * w + i] ? 0 : 1e20;
    edt1(f, h, d, v, zz);
    for (let j = 0; j < h; j++) tmp[j * w + i] = d[j];
  }
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) f[i] = tmp[j * w + i];
    edt1(f, w, d, v, zz);
    for (let i = 0; i < w; i++) out[j * w + i] = Math.sqrt(d[i]);
  }
  return out;
}

export const dilate = (m: Uint8Array, w: number, h: number, r: number): Uint8Array => {
  const d = distanceTo(m, w, h);
  return Uint8Array.from(d, (v) => (v <= r ? 1 : 0));
};
export const erode = (m: Uint8Array, w: number, h: number, r: number): Uint8Array => {
  const d = distanceTo(
    Uint8Array.from(m, (v) => (v ? 0 : 1)),
    w,
    h,
  );
  return Uint8Array.from(d, (v) => (v > r ? 1 : 0));
};

/** Rounds off a mask's jagged edges: a box blur of radius r (twice), then half-way threshold. */
export function smoothMask(m: Uint8Array, w: number, h: number, r: number): Uint8Array {
  let a = Float32Array.from(m);
  const b = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < h; j++) {
      let s = 0;
      for (let i = -r; i <= r; i++) s += a[j * w + Math.min(w - 1, Math.max(0, i))];
      for (let i = 0; i < w; i++) {
        b[j * w + i] = s / n;
        s += a[j * w + Math.min(w - 1, i + r + 1)] - a[j * w + Math.max(0, i - r)];
      }
    }
    for (let i = 0; i < w; i++) {
      let s = 0;
      for (let j = -r; j <= r; j++) s += b[Math.min(h - 1, Math.max(0, j)) * w + i];
      for (let j = 0; j < h; j++) {
        a[j * w + i] = s / n;
        s += b[Math.min(h - 1, j + r + 1) * w + i] - b[Math.max(0, j - r) * w + i];
      }
    }
  }
  return Uint8Array.from(a, (v) => (v >= 0.5 ? 1 : 0));
}

/** Labels 4-connected regions of set cells; returns labels (0 = unset) and each region's size. */
export function components(m: Uint8Array, w: number, h: number): { labels: Int32Array; sizes: number[] } {
  const labels = new Int32Array(w * h);
  const sizes = [0];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || labels[s]) continue;
    const id = sizes.length;
    let n = 0;
    labels[s] = id;
    stack.push(s);
    while (stack.length) {
      const k = stack.pop() as number;
      n++;
      const i = k % w;
      const j = (k - i) / w;
      if (i > 0 && m[k - 1] && !labels[k - 1]) (labels[k - 1] = id), stack.push(k - 1);
      if (i < w - 1 && m[k + 1] && !labels[k + 1]) (labels[k + 1] = id), stack.push(k + 1);
      if (j > 0 && m[k - w] && !labels[k - w]) (labels[k - w] = id), stack.push(k - w);
      if (j < h - 1 && m[k + w] && !labels[k + w]) (labels[k + w] = id), stack.push(k + w);
    }
    sizes.push(n);
  }
  return { labels, sizes };
}

/** Drops set regions smaller than `minSet` cells and fills unset regions smaller than `minHole`. */
export function tidy(m: Uint8Array, w: number, h: number, minSet: number, minHole: number): Uint8Array {
  const out = m.slice();
  const a = components(out, w, h);
  for (let k = 0; k < out.length; k++) if (out[k] && a.sizes[a.labels[k]] < minSet) out[k] = 0;
  const inv = Uint8Array.from(out, (v) => (v ? 0 : 1));
  const b = components(inv, w, h);
  for (let k = 0; k < out.length; k++) if (!out[k] && b.sizes[b.labels[k]] < minHole) out[k] = 1;
  return out;
}

// ---------------------------------------------------------------------------
// The alignment field: his roads sit at OSM's plus d(x, z)

export interface Warp {
  x0: number;
  z0: number;
  cell: number;
  nx: number;
  nz: number;
  dx: Float32Array;
  dz: Float32Array;
}

/** The field's displacement at a point (bilinear, clamped to the grid). */
export function warpAt(f: Warp, x: number, z: number, out: number[]): number[] {
  const u = Math.max(0, Math.min(f.nx - 1.0001, (x - f.x0) / f.cell));
  const v = Math.max(0, Math.min(f.nz - 1.0001, (z - f.z0) / f.cell));
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fu = u - i;
  const fv = v - j;
  const k = j * f.nx + i;
  const w00 = (1 - fu) * (1 - fv);
  const w10 = fu * (1 - fv);
  const w01 = (1 - fu) * fv;
  const w11 = fu * fv;
  out[0] = f.dx[k] * w00 + f.dx[k + 1] * w10 + f.dx[k + f.nx] * w01 + f.dx[k + f.nx + 1] * w11;
  out[1] = f.dz[k] * w00 + f.dz[k + 1] * w10 + f.dz[k + f.nx] * w01 + f.dz[k + f.nx + 1] * w11;
  return out;
}

/** A sample: where, the across-road direction, and how far his road's middle lies from OSM's along it. */
export type RoadSample = [x: number, z: number, nx: number, nz: number, offset: number];

/**
 * Samples OSM's carriageways every 4 m and finds the middle of his road surface
 * straight across from each (in `road`, a 1 m mask), within 8 m. Samples whose
 * road run is far wider or narrower than OSM says (a dual carriageway read as
 * one, a junction) are left out.
 */
export function roadSamples(g: Grid, road: Uint8Array, roads: readonly { line: readonly number[]; width: number; shift: number }[], near: (x: number, z: number) => boolean): RoadSample[] {
  const isRoad = (x: number, z: number) => {
    const k = g.at(x, z);
    return k < 0 ? -1 : road[k];
  };
  const out: RoadSample[] = [];
  for (const { line, width, shift } of roads) {
    for (let k = 0; k + 3 < line.length; k += 2) {
      const [ax, az, bx, bz] = [line[k], line[k + 1], line[k + 2], line[k + 3]];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1) continue;
      const tx = (bx - ax) / len;
      const tz = (bz - az) / len;
      const nx = -tz;
      const nz = tx;
      for (let d = 2; d < len - 2; d += 4) {
        const cx = ax + tx * d + nx * shift;
        const cz = az + tz * d + nz * shift;
        if (isRoad(cx, cz) < 0 || !near(cx, cz)) continue;
        const runs: [number, number][] = [];
        let start: number | null = null;
        for (let o = -25; o <= 25.01; o += 0.5) {
          const r = isRoad(cx + nx * o, cz + nz * o) === 1;
          if (r && start === null) start = o;
          if (!r && start !== null) {
            runs.push([start, o - 0.5]);
            start = null;
          }
        }
        if (start !== null) runs.push([start, 25]);
        let best: [number, number] | null = null;
        let bd = Infinity;
        for (const r of runs) {
          const dd = r[0] <= 0 && r[1] >= 0 ? 0 : Math.min(Math.abs(r[0]), Math.abs(r[1]));
          if (dd < bd) {
            bd = dd;
            best = r;
          }
        }
        if (!best || bd > 8 || best[0] <= -25 || best[1] >= 25) continue;
        const wh = best[1] - best[0];
        if (wh > Math.max(1.7 * width, width + 4) || wh < 0.5 * width) continue;
        out.push([cx, cz, nx, nz, (best[0] + best[1]) / 2]);
      }
    }
  }
  return out;
}

/**
 * Least squares for the field on a coarse grid (bilinear between nodes): each
 * sample asks that the field's component across its road equals the offset
 * measured there, neighbouring nodes are asked to agree (smoothness `lambda`),
 * and outliers lose weight over a few rounds.
 */
export function fitWarp(samples: readonly RoadSample[], box: { x0: number; z0: number; x1: number; z1: number }, cell: number, lambda: number): Warp {
  const nx = Math.ceil((box.x1 - box.x0) / cell) + 1;
  const nz = Math.ceil((box.z1 - box.z0) / cell) + 1;
  const N = nx * nz;
  const M = 2 * N;
  const nodes = (x: number, z: number): [number, number][] => {
    const u = Math.max(0, Math.min(nx - 1.0001, (x - box.x0) / cell));
    const v = Math.max(0, Math.min(nz - 1.0001, (z - box.z0) / cell));
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    return [
      [j * nx + i, (1 - fu) * (1 - fv)],
      [j * nx + i + 1, fu * (1 - fv)],
      [(j + 1) * nx + i, (1 - fu) * fv],
      [(j + 1) * nx + i + 1, fu * fv],
    ];
  };
  let sol = new Float64Array(M);
  for (let round = 0; round < 6; round++) {
    const A = new Float64Array(M * M);
    const b = new Float64Array(M);
    for (const [x, z, sx, sz, o] of samples) {
      const ws = nodes(x, z);
      let pred = 0;
      for (const [k, w] of ws) pred += w * (sx * sol[k] + sz * sol[N + k]);
      const r = Math.abs(o - pred);
      const wt = round === 0 ? 1 : r < 1 ? 1 : r > 5 ? 0 : 1 / r;
      if (!wt) continue;
      const idx: number[] = [];
      const val: number[] = [];
      for (const [k, w] of ws) {
        idx.push(k, N + k);
        val.push(w * sx, w * sz);
      }
      for (let p = 0; p < idx.length; p++) {
        b[idx[p]] += wt * val[p] * o;
        for (let q = 0; q < idx.length; q++) A[idx[p] * M + idx[q]] += wt * val[p] * val[q];
      }
    }
    for (let c = 0; c < 2; c++) {
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const k = c * N + j * nx + i;
          for (const [di, dj] of [
            [1, 0],
            [0, 1],
          ]) {
            if (i + di >= nx || j + dj >= nz) continue;
            const k2 = c * N + (j + dj) * nx + i + di;
            A[k * M + k] += lambda;
            A[k2 * M + k2] += lambda;
            A[k * M + k2] -= lambda;
            A[k2 * M + k] -= lambda;
          }
          A[k * M + k] += 0.01;
        }
      }
    }
    // Cholesky, in place.
    for (let j = 0; j < M; j++) {
      let s = A[j * M + j];
      for (let k = 0; k < j; k++) s -= A[j * M + k] * A[j * M + k];
      const d = Math.sqrt(s);
      A[j * M + j] = d;
      for (let i = j + 1; i < M; i++) {
        let t = A[i * M + j];
        for (let k = 0; k < j; k++) t -= A[i * M + k] * A[j * M + k];
        A[i * M + j] = t / d;
      }
    }
    const y = new Float64Array(M);
    for (let i = 0; i < M; i++) {
      let s = b[i];
      for (let k = 0; k < i; k++) s -= A[i * M + k] * y[k];
      y[i] = s / A[i * M + i];
    }
    const x = new Float64Array(M);
    for (let i = M - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < M; k++) s -= A[k * M + i] * x[k];
      x[i] = s / A[i * M + i];
    }
    sol = x;
  }
  return { x0: box.x0, z0: box.z0, cell, nx, nz, dx: Float32Array.from(sol.subarray(0, N)), dz: Float32Array.from(sol.subarray(N)) };
}

// ---------------------------------------------------------------------------
// Tracing a mask into polygons

/** Douglas-Peucker on an open polyline of points [x, z][]. */
function simplifyLine(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    const [ax, az] = pts[a];
    const [bx, bz] = pts[b];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    let best = -1;
    let bd = tol;
    for (let k = a + 1; k < b; k++) {
      const d = Math.abs((pts[k][0] - ax) * dz - (pts[k][1] - az) * dx) / len;
      if (d > bd) {
        bd = d;
        best = k;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, k) => keep[k]);
}

const ringArea = (r: readonly number[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
};

function pointInRing(x: number, z: number, r: readonly number[]): boolean {
  let hit = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
  }
  return hit;
}

/** A closed ring of points a meter apart, smoothed by a Gaussian of `sigma` points (0: as it is). */
function smoothRing(pts: [number, number][], sigma: number): [number, number][] {
  if (sigma <= 0 || pts.length < 8) return pts;
  const r = Math.min(Math.ceil(sigma * 2.5), (pts.length >> 1) - 1);
  const wts: number[] = [];
  let sum = 0;
  for (let d = -r; d <= r; d++) sum += wts[d + r] = Math.exp(-(d * d) / (2 * sigma * sigma));
  const n = pts.length;
  return pts.map((_, k) => {
    let x = 0;
    let z = 0;
    for (let d = -r; d <= r; d++) {
      const p = pts[(k + d + n) % n];
      x += p[0] * wts[d + r];
      z += p[1] * wts[d + r];
    }
    return [x / sum, z / sum];
  });
}

/**
 * The mask's outlines along cell edges, smoothed (Gaussian of `smooth` meters
 * along the ring) and simplified (tolerance in meters), as polygons: outer
 * ring (positive shoelace area in x/z) followed by its holes.
 */
export function traceMask(g: Grid, mask: Uint8Array, tol: number, smooth = 0): number[][][] {
  const { w, h } = g;
  const on = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && mask[j * w + i] === 1;
  // Directed boundary edges with the set cell on the left (x east, z south: left of +x is -z).
  // Vertex ids are (i, j) corner coordinates; edges stored by start vertex.
  const next = new Map<number, number[]>();
  const vid = (i: number, j: number) => j * (w + 1) + i;
  const add = (a: number, b: number) => {
    const l = next.get(a);
    if (l) l.push(b);
    else next.set(a, [b]);
  };
  for (let j = 0; j <= h; j++) {
    for (let i = 0; i <= w; i++) {
      // Horizontal edge between cells (i, j-1) above and (i, j) below, from corner (i, j) to (i+1, j).
      if (i < w) {
        const up = on(i, j - 1);
        const down = on(i, j);
        if (up !== down) {
          // Going +x, the left is -z (up): set cell up means +x direction.
          if (up) add(vid(i, j), vid(i + 1, j));
          else add(vid(i + 1, j), vid(i, j));
        }
      }
      // Vertical edge between cells (i-1, j) left and (i, j) right, from corner (i, j) to (i, j+1).
      if (j < h) {
        const left = on(i - 1, j);
        const right = on(i, j);
        if (left !== right) {
          // Going +z (south), the left is +x: set cell on the right means +z direction.
          if (right) add(vid(i, j), vid(i, j + 1));
          else add(vid(i, j + 1), vid(i, j));
        }
      }
    }
  }
  const rings: number[][] = [];
  const corner = (v: number): [number, number] => [g.x0 + (v % (w + 1)), g.z0 + Math.floor(v / (w + 1))];
  for (const start of [...next.keys()]) {
   for (;;) {
    const l0 = next.get(start);
    if (!l0 || !l0.length) break;
    const loop: number[] = [start];
    let prev = start;
    let cur = l0.pop() as number;
    if (!l0.length) next.delete(start);
    let guard = 0;
    while (cur !== start && guard++ < 10_000_000) {
      loop.push(cur);
      const l = next.get(cur);
      if (!l || !l.length) break;
      let pick = 0;
      if (l.length > 1) {
        // A saddle: turn left (keep set cells connected 4-wise consistently).
        const [px, pz] = corner(prev);
        const [cx, cz] = corner(cur);
        const din = [cx - px, cz - pz];
        let bestTurn = -Infinity;
        l.forEach((nv, k) => {
          const [nx, nz] = corner(nv);
          const dout = [nx - cx, nz - cz];
          const turn = din[0] * dout[1] - din[1] * dout[0]; // > 0: a right turn in x/z screen terms
          const score = -turn;
          if (score > bestTurn) {
            bestTurn = score;
            pick = k;
          }
        });
      }
      prev = cur;
      cur = l.splice(pick, 1)[0];
      if (!l.length) next.delete(prev);
    }
    if (loop.length < 4) continue;
    // The cell edges' staircase smoothed away (a Gaussian along the ring, meter steps), so a slanting
    // edge comes out straight; then corners only (drop collinear), simplified as a closed ring split
    // at its two farthest points.
    const pts = smoothRing(loop.map(corner), smooth);
    const cornersOnly: [number, number][] = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[(k + pts.length - 1) % pts.length];
      const b = pts[k];
      const c = pts[(k + 1) % pts.length];
      if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-9) cornersOnly.push(b);
    }
    if (cornersOnly.length < 3) continue;
    let far = 0;
    let fd = -1;
    for (let k = 0; k < cornersOnly.length; k++) {
      const d = Math.hypot(cornersOnly[k][0] - cornersOnly[0][0], cornersOnly[k][1] - cornersOnly[0][1]);
      if (d > fd) {
        fd = d;
        far = k;
      }
    }
    const a = simplifyLine(cornersOnly.slice(0, far + 1), tol);
    const b = simplifyLine([...cornersOnly.slice(far), cornersOnly[0]], tol);
    const ring = [...a, ...b.slice(1, -1)];
    if (ring.length < 3) continue;
    // Traced with the set cells on the left as seen on the map: negative shoelace area in x/z. Flip to
    // the city data's convention (outer rings positive).
    rings.push(ring.reverse().flat());
   }
  }
  const outers = rings.filter((r) => ringArea(r) > 0);
  const holes = rings.filter((r) => ringArea(r) < 0);
  const polys: number[][][] = outers.map((r) => [r]);
  for (const hole of holes) {
    const owner = outers.findIndex((o) => pointInRing(hole[0] + 1e-3, hole[1] + 1e-3, o) || pointInRing(hole[2] + 1e-3, hole[3] + 1e-3, o));
    if (owner >= 0) polys[owner].push(hole);
  }
  return polys;
}

export { ringArea, pointInRing };
