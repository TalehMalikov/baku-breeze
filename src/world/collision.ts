import type { Polygon } from '../data/cityData';
import type { Footprint } from './buildings';

/** Converts a stored polygon (integers in 1/precision meters) to a footprint in meters. */
export function footprintFromPolygon(polygon: Polygon, scale: number): Footprint {
  const rings = polygon.map((r) => Float64Array.from(r, (v) => v * scale));
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const outer = rings[0];
  for (let i = 0; i < outer.length; i += 2) {
    minX = Math.min(minX, outer[i]);
    maxX = Math.max(maxX, outer[i]);
    minZ = Math.min(minZ, outer[i + 1]);
    maxZ = Math.max(maxZ, outer[i + 1]);
  }
  return { rings, minX, minZ, maxX, maxZ };
}

function pointInFootprint(f: Footprint, x: number, z: number): boolean {
  if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) return false;
  let inside = false;
  for (const r of f.rings) {
    const n = r.length / 2;
    for (let a = 0, b = n - 1; a < n; b = a++) {
      const xa = r[a * 2];
      const za = r[a * 2 + 1];
      const xb = r[b * 2];
      const zb = r[b * 2 + 1];
      if (za > z !== zb > z && x < ((xb - xa) * (z - za)) / (zb - za) + xa) inside = !inside;
    }
  }
  return inside;
}

const CELL = 16; // meters

const key = (ix: number, iz: number) => ix * 73856093 + iz * 19349663; // simple spatial hash

/**
 * 2D collision for walking: a circle in the x/z plane is pushed out of every
 * building wall and shoreline segment it overlaps.
 */
export class CollisionWorld {
  private readonly segments: Float64Array; // ax, az, bx, bz per segment
  private readonly segmentCells = new Map<number, number[]>();
  private readonly footprintCells = new Map<number, number[]>();
  private readonly seen: Uint32Array; // per-segment stamp to skip duplicates across cells
  private stamp = 0;

  /**
   * @param footprints building footprints that reach the ground
   * @param water large water bodies (the sea): their shores block walking too
   */
  constructor(
    private readonly footprints: Footprint[],
    private readonly water: Footprint[] = [],
  ) {
    const segs: number[] = [];
    for (const f of [...footprints, ...water]) {
      for (const r of f.rings) {
        const n = r.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          segs.push(r[i * 2], r[i * 2 + 1], r[j * 2], r[j * 2 + 1]);
        }
      }
    }
    this.segments = Float64Array.from(segs);
    this.seen = new Uint32Array(this.segments.length / 4);

    for (let s = 0; s < this.segments.length / 4; s++) {
      const [ax, az, bx, bz] = this.segments.subarray(s * 4, s * 4 + 4);
      this.insert(this.segmentCells, s, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
    }
    footprints.forEach((f, i) => this.insert(this.footprintCells, i, f.minX, f.minZ, f.maxX, f.maxZ));
  }

  private insert(map: Map<number, number[]>, item: number, minX: number, minZ: number, maxX: number, maxZ: number): void {
    for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++) {
      for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
        const k = key(ix, iz);
        let list = map.get(k);
        if (!list) map.set(k, (list = []));
        list.push(item);
      }
    }
  }

  /**
   * Pushes a circle at (p.x, p.z) out of nearby walls, in place.
   * Call with small steps (well under the radius) to avoid tunneling.
   */
  resolveCircle(p: { x: number; z: number }, radius: number): void {
    for (let iteration = 0; iteration < 3; iteration++) {
      let moved = false;
      this.stamp++;
      for (let ix = Math.floor((p.x - radius) / CELL); ix <= Math.floor((p.x + radius) / CELL); ix++) {
        for (let iz = Math.floor((p.z - radius) / CELL); iz <= Math.floor((p.z + radius) / CELL); iz++) {
          const list = this.segmentCells.get(key(ix, iz));
          if (!list) continue;
          for (const s of list) {
            if (this.seen[s] === this.stamp) continue;
            this.seen[s] = this.stamp;
            const o = s * 4;
            const ax = this.segments[o];
            const az = this.segments[o + 1];
            const dx = this.segments[o + 2] - ax;
            const dz = this.segments[o + 3] - az;
            const len2 = dx * dx + dz * dz;
            const t = len2 > 0 ? Math.min(Math.max(((p.x - ax) * dx + (p.z - az) * dz) / len2, 0), 1) : 0;
            const cx = ax + dx * t;
            const cz = az + dz * t;
            const ox = p.x - cx;
            const oz = p.z - cz;
            const d2 = ox * ox + oz * oz;
            if (d2 >= radius * radius) continue;
            const d = Math.sqrt(d2);
            if (d > 1e-9) {
              p.x = cx + (ox / d) * radius;
              p.z = cz + (oz / d) * radius;
            } else {
              // Exactly on the wall: step out along the wall's outward normal.
              const l = Math.sqrt(len2) || 1;
              p.x = cx + (dz / l) * radius;
              p.z = cz + (-dx / l) * radius;
            }
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  }

  /** The building footprint or water body containing the point, or undefined. */
  footprintAt(x: number, z: number): Footprint | undefined {
    for (const i of this.footprintCells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      if (pointInFootprint(this.footprints[i], x, z)) return this.footprints[i];
    }
    return this.water.find((w) => pointInFootprint(w, x, z));
  }

  /**
   * If the point is inside a building or the sea, moves it just outside the
   * nearest wall or onto the nearest shore. Returns true if it moved.
   */
  moveOutside(p: { x: number; z: number }, radius: number): boolean {
    const f = this.footprintAt(p.x, p.z);
    if (!f) return false;
    let best = Infinity;
    let bx = p.x;
    let bz = p.z;
    for (const r of f.rings) {
      const n = r.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = r[i * 2];
        const az = r[i * 2 + 1];
        const dx = r[j * 2] - ax;
        const dz = r[j * 2 + 1] - az;
        const len2 = dx * dx + dz * dz;
        if (len2 === 0) continue;
        const t = Math.min(Math.max(((p.x - ax) * dx + (p.z - az) * dz) / len2, 0), 1);
        const cx = ax + dx * t;
        const cz = az + dz * t;
        const d = Math.hypot(p.x - cx, p.z - cz);
        if (d < best) {
          best = d;
          const l = Math.sqrt(len2);
          // Outward normal of this edge (outer rings are counterclockwise in x/z).
          bx = cx + (dz / l) * (radius + 0.1);
          bz = cz + (-dx / l) * (radius + 0.1);
        }
      }
    }
    p.x = bx;
    p.z = bz;
    // Rarely the nearest wall leads into a neighbor; one more pass sorts that out.
    if (this.footprintAt(p.x, p.z)) this.resolveCircle(p, radius);
    return true;
  }
}
