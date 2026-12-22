/**
 * The thin and small solid things on the streets, by where they stand: lamp
 * posts, traffic-light and sign poles, bus-stop poles and shelters, benches,
 * bins, planters, tree trunks. Each is a capsule on the ground (a line from a to
 * b with a radius; a post is just a point). Whoever places a thing registers it
 * here, so it is solid at its own thickness from the first frame, wherever the
 * camera is: many of these models are only drawn near the camera, so a scan of
 * the meshes (solidGrid.ts) can't find them all.
 *
 * Kept in flat arrays with a hash of CELL-meter cells: queries allocate nothing.
 */
const CELL = 4;
const BUCKETS = 1 << 15;
/** Each entry: ax, az, bx, bz, radius. */
const FIELDS = 5;

const hash = (ix: number, iz: number) => ((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0) & (BUCKETS - 1);

export class Posts {
  count = 0;
  private data = new Float32Array(FIELDS * 4096);
  // Each cell's entries as a chain of links (an entry has one in every cell it touches).
  private readonly head = new Int32Array(BUCKETS).fill(-1);
  private links = 0;
  private linkNext = new Int32Array(8192);
  private linkItem = new Int32Array(8192);
  private seen = new Uint32Array(4096);
  private stamp = 0;

  /** A round post at (x, z). */
  post(x: number, z: number, r: number): void {
    this.bar(x, z, x, z, r);
  }

  /** Something long: from a to b, `r` thick either side of the line between. */
  bar(ax: number, az: number, bx: number, bz: number, r: number): void {
    if (!Number.isFinite(ax + az + bx + bz + r)) return;
    const i = this.count++;
    if (this.count * FIELDS > this.data.length) {
      const d = new Float32Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
      this.seen = new Uint32Array(d.length / FIELDS + 1);
    }
    this.data.set([ax, az, bx, bz, r], i * FIELDS);
    const x1 = Math.floor((Math.max(ax, bx) + r) / CELL);
    const z1 = Math.floor((Math.max(az, bz) + r) / CELL);
    for (let ix = Math.floor((Math.min(ax, bx) - r) / CELL); ix <= x1; ix++) {
      for (let iz = Math.floor((Math.min(az, bz) - r) / CELL); iz <= z1; iz++) this.link(hash(ix, iz), i);
    }
  }

  /**
   * A model's foot, standing at (x, z) turned `heading` radians about +Y: `half` meters either
   * way along its own X, `r` thick.
   */
  across(x: number, z: number, heading: number, half: number, r: number): void {
    const dx = Math.cos(heading) * half;
    const dz = -Math.sin(heading) * half;
    this.bar(x - dx, z - dz, x + dx, z + dz, r);
  }

  private link(h: number, item: number): void {
    if (this.links === this.linkNext.length) {
      const n = new Int32Array(this.links * 2);
      n.set(this.linkNext);
      this.linkNext = n;
      const t = new Int32Array(this.links * 2);
      t.set(this.linkItem);
      this.linkItem = t;
    }
    const k = this.links++;
    this.linkItem[k] = item;
    this.linkNext[k] = this.head[h];
    this.head[h] = k;
  }

  /** Calls fn with every entry filed in the cells the box touches (each once; some may lie outside it). */
  forEach(minX: number, minZ: number, maxX: number, maxZ: number, fn: (ax: number, az: number, bx: number, bz: number, r: number) => void): void {
    if (!this.count) return;
    this.stamp++;
    const d = this.data;
    const x1 = Math.floor(maxX / CELL);
    const z1 = Math.floor(maxZ / CELL);
    for (let ix = Math.floor(minX / CELL); ix <= x1; ix++) {
      for (let iz = Math.floor(minZ / CELL); iz <= z1; iz++) {
        for (let k = this.head[hash(ix, iz)]; k >= 0; k = this.linkNext[k]) {
          const i = this.linkItem[k];
          if (this.seen[i] === this.stamp) continue;
          this.seen[i] = this.stamp;
          const o = i * FIELDS;
          fn(d[o], d[o + 1], d[o + 2], d[o + 3], d[o + 4]);
        }
      }
    }
  }
}

/** The city's: filled while it is built, read by the collisions (obstacles.ts). */
export const posts = new Posts();
