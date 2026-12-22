/**
 * Where everything in the carriageway stands, as oriented boxes: the traffic's
 * cars, and the things they must not drive through (wrecks, the player's car).
 * One place answers "would a car overlap anything here?", whatever lane the
 * others are on, so no car can move into another. Flat arrays with a hash of
 * CELL-meter cells: nothing is allocated per frame.
 */
const CELL = 24;
const BUCKETS = 4096;

const hash = (ix: number, iz: number) => ((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0) & (BUCKETS - 1);

/** How far two boxes reach into each other (0 if they don't): middle, unit forward, half length and width of each. */
export function boxDepth(
  ax: number, az: number, afx: number, afz: number, al: number, aw: number,
  bx: number, bz: number, bfx: number, bfz: number, bl: number, bw: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const c = Math.abs(afx * bfx + afz * bfz);
  const s = Math.abs(afx * bfz - afz * bfx);
  let best = al + bl * c + bw * s - Math.abs(dx * afx + dz * afz);
  if (best <= 0) return 0;
  let d = aw + bl * s + bw * c - Math.abs(dx * afz - dz * afx);
  if (d <= 0) return 0;
  if (d < best) best = d;
  d = bl + al * c + aw * s - Math.abs(dx * bfx + dz * bfz);
  if (d <= 0) return 0;
  if (d < best) best = d;
  d = bw + al * s + aw * c - Math.abs(dx * bfz - dz * bfx);
  if (d <= 0) return 0;
  return d < best ? d : best;
}

export class TrafficSpace {
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly fx: Float64Array;
  readonly fz: Float64Array;
  /** Half length and half width; 0 length: nothing there. */
  readonly hl: Float32Array;
  readonly hw: Float32Array;
  private readonly cell: Int32Array;
  private readonly cx: Int32Array;
  private readonly cz: Int32Array;
  private readonly next: Int32Array;
  private readonly prev: Int32Array;
  private readonly head = new Int32Array(BUCKETS).fill(-1);
  /** What `gather` found. */
  readonly near: Int32Array;
  nearCount = 0;

  constructor(readonly size: number) {
    this.x = new Float64Array(size);
    this.z = new Float64Array(size);
    this.fx = new Float64Array(size);
    this.fz = new Float64Array(size);
    this.hl = new Float32Array(size);
    this.hw = new Float32Array(size);
    this.cell = new Int32Array(size).fill(-1);
    this.cx = new Int32Array(size);
    this.cz = new Int32Array(size);
    this.next = new Int32Array(size).fill(-1);
    this.prev = new Int32Array(size).fill(-1);
    this.near = new Int32Array(size);
  }

  /** Puts item i at (x, z) heading `heading`. */
  set(i: number, x: number, z: number, heading: number, halfLength: number, halfWidth: number): void {
    this.x[i] = x;
    this.z[i] = z;
    this.fx[i] = -Math.sin(heading);
    this.fz[i] = -Math.cos(heading);
    this.hl[i] = halfLength;
    this.hw[i] = halfWidth;
    const ix = Math.floor(x / CELL);
    const iz = Math.floor(z / CELL);
    if (this.cell[i] >= 0 && ix === this.cx[i] && iz === this.cz[i]) return;
    const h = hash(ix, iz);
    this.unlink(i);
    this.cell[i] = h;
    this.cx[i] = ix;
    this.cz[i] = iz;
    this.prev[i] = -1;
    const o = this.head[h];
    this.next[i] = o;
    if (o >= 0) this.prev[o] = i;
    this.head[h] = i;
  }

  /** Takes item i away. */
  remove(i: number): void {
    this.unlink(i);
    this.cell[i] = -1;
    this.hl[i] = 0;
  }

  private unlink(i: number): void {
    const h = this.cell[i];
    if (h < 0) return;
    const p = this.prev[i];
    const n = this.next[i];
    if (p >= 0) this.next[p] = n;
    else this.head[h] = n;
    if (n >= 0) this.prev[n] = p;
  }

  /** Lists the items within `reach` of (x, z) other than `self` into `near`. */
  gather(self: number, x: number, z: number, reach: number): number {
    let n = 0;
    const r = reach + 6.5; // to the middle of the longest (a bus)
    const x1 = Math.floor((x + r) / CELL);
    const z1 = Math.floor((z + r) / CELL);
    for (let ix = Math.floor((x - r) / CELL); ix <= x1; ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= z1; iz++) {
        const h = hash(ix, iz);
        for (let o = this.head[h]; o >= 0; o = this.next[o]) {
          // (Another cell's items can share the bucket: only this cell's, so each is listed once.)
          if (o === self || this.cx[o] !== ix || this.cz[o] !== iz) continue;
          const dx = this.x[o] - x;
          const dz = this.z[o] - z;
          const rr = reach + this.hl[o] + this.hw[o];
          if (dx * dx + dz * dz < rr * rr) this.near[n++] = o;
        }
      }
    }
    this.nearCount = n;
    return n;
  }

  /** How far a box here would reach into item o. */
  depth(o: number, x: number, z: number, fx: number, fz: number, hl: number, hw: number): number {
    const dx = this.x[o] - x;
    const dz = this.z[o] - z;
    const r = hl + hw + this.hl[o] + this.hw[o];
    if (dx * dx + dz * dz > r * r) return 0;
    return boxDepth(x, z, fx, fz, hl, hw, this.x[o], this.z[o], this.fx[o], this.fz[o], this.hl[o], this.hw[o]);
  }

  /**
   * The item that item i, `margin` wider all round, would run into (or further into) by moving to
   * (x, z) heading `heading`; -1 if the way is clear. Moving out of an overlap is allowed.
   */
  blocks(i: number, x: number, z: number, heading: number, margin: number): number {
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    const hl = this.hl[i] + margin;
    const hw = this.hw[i] + margin;
    const n = this.gather(i, x, z, hl + hw);
    for (let k = 0; k < n; k++) {
      const o = this.near[k];
      const d = this.depth(o, x, z, fx, fz, hl, hw);
      if (d > 0 && d > this.depth(o, this.x[i], this.z[i], this.fx[i], this.fz[i], hl, hw) + 1e-5) return o;
    }
    return -1;
  }

  /** How far items i and o reach into each other; the way i is best pushed out goes into (outX, outZ). */
  apart(i: number, o: number): number {
    const dx = this.x[i] - this.x[o];
    const dz = this.z[i] - this.z[o];
    let best = Infinity;
    for (let k = 0; k < 4; k++) {
      const b = k < 2 ? i : o;
      const ax = k & 1 ? -this.fz[b] : this.fx[b];
      const az = k & 1 ? this.fx[b] : this.fz[b];
      const ri = this.hl[i] * Math.abs(this.fx[i] * ax + this.fz[i] * az) + this.hw[i] * Math.abs(this.fx[i] * az - this.fz[i] * ax);
      const ro = this.hl[o] * Math.abs(this.fx[o] * ax + this.fz[o] * az) + this.hw[o] * Math.abs(this.fx[o] * az - this.fz[o] * ax);
      const at = dx * ax + dz * az;
      const d = ri + ro - Math.abs(at);
      if (d <= 0) return 0;
      if (d >= best) continue;
      best = d;
      this.outX = at < 0 ? -ax : ax;
      this.outZ = at < 0 ? -az : az;
    }
    return best;
  }
  outX = 0;
  outZ = 0;

  /** Whether a box here touches nothing but `self`. */
  free(self: number, x: number, z: number, heading: number, hl: number, hw: number): boolean {
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    const n = this.gather(self, x, z, hl + hw);
    for (let k = 0; k < n; k++) if (this.depth(this.near[k], x, z, fx, fz, hl, hw) > 0) return false;
    return true;
  }
}
