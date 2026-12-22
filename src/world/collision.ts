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
  private readonly buildingSegments: number; // segments before this index are building walls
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
    const addRings = (list: Footprint[]) => {
      for (const f of list) {
        for (const r of f.rings) {
          const n = r.length / 2;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            segs.push(r[i * 2], r[i * 2 + 1], r[j * 2], r[j * 2 + 1]);
          }
        }
      }
    };
    addRings(footprints);
    this.buildingSegments = segs.length / 4;
    addRings(water);
    this.segments = Float64Array.from(segs);
    this.seen = new Uint32Array(this.segments.length / 4);

    for (let s = 0; s < this.segments.length / 4; s++) {
      const o = s * 4;
      this.insertLine(s, this.segments[o], this.segments[o + 1], this.segments[o + 2], this.segments[o + 3]);
    }
    footprints.forEach((f, i) => this.insert(this.footprintCells, i, f.minX, f.minZ, f.maxX, f.maxZ));
  }

  /** Adds a segment to the cells it passes through (and their neighbors, to cover the radius). */
  private insertLine(item: number, ax: number, az: number, bx: number, bz: number): void {
    const cells = new Set<number>();
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / (CELL / 2)));
    for (let i = 0; i <= steps; i++) {
      const ix = Math.floor((ax + ((bx - ax) * i) / steps) / CELL);
      const iz = Math.floor((az + ((bz - az) * i) / steps) / CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.add(key(ix + dx, iz + dz));
    }
    for (const k of cells) {
      let list = this.segmentCells.get(k);
      if (!list) this.segmentCells.set(k, (list = []));
      list.push(item);
    }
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
      // Segments are also filed in neighboring cells, so the circle's own cell is
      // enough for any radius under one cell.
      const list = this.segmentCells.get(key(Math.floor(p.x / CELL), Math.floor(p.z / CELL)));
      if (!list) return;
      let moved = false;
      this.stamp++;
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
      if (!moved) return;
    }
  }

  /**
   * Calls fn with every wall and shore segment filed in the cells the box touches, once each
   * (segments are filed a cell wide, so a box grown by up to a cell finds all within reach).
   */
  forSegments(minX: number, minZ: number, maxX: number, maxZ: number, fn: (ax: number, az: number, bx: number, bz: number) => void): void {
    this.stamp++;
    for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++) {
      for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
        const list = this.segmentCells.get(key(ix, iz));
        if (!list) continue;
        for (const s of list) {
          if (this.seen[s] === this.stamp) continue;
          this.seen[s] = this.stamp;
          const o = s * 4;
          fn(this.segments[o], this.segments[o + 1], this.segments[o + 2], this.segments[o + 3]);
        }
      }
    }
  }

  /** True if a circle here is clear of walls, shorelines, buildings and the sea. */
  isFree(x: number, z: number, radius: number): boolean {
    if (this.footprintAt(x, z)) return false;
    const list = this.segmentCells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return true;
    for (const s of list) {
      const o = s * 4;
      const ax = this.segments[o];
      const az = this.segments[o + 1];
      const dx = this.segments[o + 2] - ax;
      const dz = this.segments[o + 3] - az;
      const len2 = dx * dx + dz * dz;
      const t = len2 > 0 ? Math.min(Math.max(((x - ax) * dx + (z - az) * dz) / len2, 0), 1) : 0;
      const ox = x - (ax + dx * t);
      const oz = z - (az + dz * t);
      if (ox * ox + oz * oz < radius * radius) return false;
    }
    return true;
  }

  /**
   * Moves the point to the nearest spot with room for a circle of this radius:
   * first the nearest way out of a building or the sea, then a widening spiral.
   */
  findFreeSpot(p: { x: number; z: number }, radius: number): void {
    if (this.isFree(p.x, p.z, radius)) return;
    const start = { x: p.x, z: p.z };
    this.moveOutside(start, radius);
    if (this.isFree(start.x, start.z, radius)) {
      p.x = start.x;
      p.z = start.z;
      return;
    }
    const step = Math.max(radius, 2);
    for (let ring = 1; ring <= 300; ring++) {
      const r = ring * step;
      const n = Math.ceil((2 * Math.PI * r) / step);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const x = start.x + Math.cos(a) * r;
        const z = start.z + Math.sin(a) * r;
        if (this.isFree(x, z, radius)) {
          p.x = x;
          p.z = z;
          return;
        }
      }
    }
  }

  /**
   * Casts a ray from a to b against building walls (not shorelines) and returns
   * the fraction of the way to the first hit, or 1 if nothing is in the way.
   */
  raycast(ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    let best = 1;
    this.stamp++;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / (CELL / 2)));
    for (let i = 0; i <= steps; i++) {
      const list = this.segmentCells.get(key(Math.floor((ax + (dx * i) / steps) / CELL), Math.floor((az + (dz * i) / steps) / CELL)));
      if (!list) continue;
      for (const s of list) {
        if (s >= this.buildingSegments || this.seen[s] === this.stamp) continue;
        this.seen[s] = this.stamp;
        const o = s * 4;
        const ex = this.segments[o + 2] - this.segments[o];
        const ez = this.segments[o + 3] - this.segments[o + 1];
        const denom = dx * ez - dz * ex;
        if (Math.abs(denom) < 1e-12) continue;
        const wx = this.segments[o] - ax;
        const wz = this.segments[o + 1] - az;
        const t = (wx * ez - wz * ex) / denom; // along the ray
        const u = (wx * dz - wz * dx) / denom; // along the wall
        if (t >= 0 && t < best && u >= 0 && u <= 1) best = t;
      }
    }
    return best;
  }

  /** The building footprint or water body containing the point, or undefined. */
  footprintAt(x: number, z: number): Footprint | undefined {
    for (const i of this.footprintCells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      if (pointInFootprint(this.footprints[i], x, z)) return this.footprints[i];
    }
    return this.water.find((w) => pointInFootprint(w, x, z));
  }

  /** Is the point inside a building or landmark that comes down to the ground (the sea doesn't count)? */
  buildingAt(x: number, z: number): boolean {
    for (const i of this.footprintCells.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) ?? []) {
      if (pointInFootprint(this.footprints[i], x, z)) return true;
    }
    return false;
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

/** A footprint from a ring of [x, z] points in meters. */
export function footprintFromRing(ring: [number, number][]): Footprint {
  const flat = new Float64Array(ring.length * 2);
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  ring.forEach(([x, z], i) => {
    flat[i * 2] = x;
    flat[i * 2 + 1] = z;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  });
  return { rings: [flat], minX, minZ, maxX, maxZ };
}
