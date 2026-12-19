import type { TerrainData } from '../data/terrainData';

/**
 * The ground's heightfield. Each grid cell is split into two triangles along
 * the diagonal from (i, j) to (i + 1, j + 1); heights and normals inside a
 * cell come from the triangle the point falls in, so queries match the
 * rendered surface exactly.
 */
export class Terrain {
  readonly xs: Float32Array;
  readonly zs: Float32Array;
  readonly heights: Float32Array;
  readonly nx: number;
  readonly nz: number;
  /**
   * Extra height on top of the heightfield where another ground model lies (the
   * DriveAtBaku district's curbs and pavements): meters at x, z, or null.
   */
  relief: ((x: number, z: number) => number) | null = null;
  /**
   * Walkable surfaces a landmark builds on or into the ground (Highland Park's
   * stairs, the funicular's cutting): given x, z and the ground height there,
   * the height to stand at. Drapes ignore it; people, lamps and the player follow it.
   */
  overlay: ((x: number, z: number, ground: number) => number) | null = null;
  private readonly normals: Float32Array;
  // Scratch output of weights(): three vertex indices and their weights.
  private readonly wi = new Int32Array(3);
  private readonly ww = new Float64Array(3);

  constructor(data: TerrainData) {
    this.xs = data.xs;
    this.zs = data.zs;
    this.heights = data.heights;
    this.nx = data.xs.length;
    this.nz = data.zs.length;

    // Smooth vertex normals from central differences.
    const { nx, nz, xs, zs, heights: h } = this;
    this.normals = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) {
      const j0 = Math.max(j - 1, 0);
      const j1 = Math.min(j + 1, nz - 1);
      for (let i = 0; i < nx; i++) {
        const i0 = Math.max(i - 1, 0);
        const i1 = Math.min(i + 1, nx - 1);
        const dx = (h[j * nx + i1] - h[j * nx + i0]) / (xs[i1] - xs[i0]);
        const dz = (h[j1 * nx + i] - h[j0 * nx + i]) / (zs[j1] - zs[j0]);
        const len = Math.hypot(dx, 1, dz);
        const o = (j * nx + i) * 3;
        this.normals[o] = -dx / len;
        this.normals[o + 1] = 1 / len;
        this.normals[o + 2] = -dz / len;
      }
    }
  }

  /** Column of the cell containing x (clamped to the grid). */
  col(x: number): number {
    return search(this.xs, x);
  }

  /** Row of the cell containing z (clamped to the grid). */
  row(z: number): number {
    return search(this.zs, z);
  }

  /** Ground height at a point, meters above the sea. */
  heightAt(x: number, z: number): number {
    let h = this.heightIn(this.col(x), this.row(z), x, z);
    if (this.relief) h += this.relief(x, z);
    return this.overlay ? this.overlay(x, z, h) : h;
  }

  /** Ground height at a point known to be in cell (i, j). */
  heightIn(i: number, j: number, x: number, z: number): number {
    this.weights(i, j, x, z);
    const h = this.heights;
    return h[this.wi[0]] * this.ww[0] + h[this.wi[1]] * this.ww[1] + h[this.wi[2]] * this.ww[2];
  }

  /** Smooth surface normal at a point in cell (i, j), written to out[o..o+2]. */
  normalIn(i: number, j: number, x: number, z: number, out: number[], o: number): void {
    this.weights(i, j, x, z);
    let nx = 0;
    let ny = 0;
    let nz = 0;
    for (let k = 0; k < 3; k++) {
      const v = this.wi[k] * 3;
      const w = this.ww[k];
      nx += this.normals[v] * w;
      ny += this.normals[v + 1] * w;
      nz += this.normals[v + 2] * w;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    out[o] = nx / len;
    out[o + 1] = ny / len;
    out[o + 2] = nz / len;
  }

  /** Lowest ground under a flat [x0, z0, x1, z1, ...] list of points. */
  minHeightUnder(points: ArrayLike<number>): number {
    let min = Infinity;
    for (let k = 0; k < points.length; k += 2) min = Math.min(min, this.heightAt(points[k], points[k + 1]));
    return min;
  }

  private weights(i: number, j: number, x: number, z: number): void {
    const { xs, zs, nx } = this;
    // Outside the grid the border cells stretch flat.
    const u = Math.min(Math.max((x - xs[i]) / (xs[i + 1] - xs[i]), 0), 1);
    const v = Math.min(Math.max((z - zs[j]) / (zs[j + 1] - zs[j]), 0), 1);
    const k00 = j * nx + i;
    this.wi[0] = k00;
    this.wi[2] = k00 + nx + 1;
    if (u >= v) {
      // Triangle (i, j), (i + 1, j), (i + 1, j + 1)
      this.wi[1] = k00 + 1;
      this.ww[0] = 1 - u;
      this.ww[1] = u - v;
      this.ww[2] = v;
    } else {
      // Triangle (i, j), (i, j + 1), (i + 1, j + 1)
      this.wi[1] = k00 + nx;
      this.ww[0] = 1 - v;
      this.ww[1] = v - u;
      this.ww[2] = u;
    }
  }
}

/** Largest index i in [0, a.length - 2] with a[i] <= v (0 if v is below the first line). */
function search(a: Float32Array, v: number): number {
  let lo = 0;
  let hi = a.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (a[mid] <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
