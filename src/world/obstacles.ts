import type { CollisionWorld } from './collision';
import { posts } from './posts';
import { SOLID_CELL, SolidGrid } from './solidGrid';

/** A solid cell counts as a disc this wide round its middle (a little over half the cell, so a row of them is a wall). */
const CELL_R = SOLID_CELL * 0.65;
/** For someone on foot, only as wide as the cell: the way through a gate or between stalls stays open. */
const WALKER_CELL_R = SOLID_CELL * 0.5;

/** The deepest overlap found: push the capsule along (nx, nz) by depth; the contact point; what it hit (-1 the static world, else a body). */
export interface Hit {
  nx: number;
  nz: number;
  depth: number;
  px: number;
  pz: number;
  body: number;
}

/** Something that moves and can be shoved (a traffic car): a capsule along its heading. */
export interface Body {
  x: number;
  z: number;
  heading: number;
  /** Half the capsule's straight part and its radius, meters. */
  half: number;
  r: number;
  vx: number;
  vz: number;
  /** Yaw rate, rad/s (heading per second). */
  spin: number;
  mass: number;
  inertia: number;
  /** Who it is to whoever owns it (the traffic's car index). */
  id: number;
}

/** Whoever owns the bodies: told when one is pushed out of the way or given an impulse. */
export interface BodyOwner {
  /** Moves body `id` by (dx, dz) and adds the impulse (jx, jz) at (px, pz). */
  shove(id: number, dx: number, dz: number, jx: number, jz: number, px: number, pz: number): void;
}

// Closest points between two 2D segments, written here by segSeg (no allocation).
let sx = 0;
let sz = 0;
let tx = 0;
let tz = 0;

/** Closest point to (px, pz) on segment a-b, into (tx, tz). */
function onSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): void {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.min(Math.max(((px - ax) * dx + (pz - az) * dz) / l2, 0), 1) : 0;
  tx = ax + dx * t;
  tz = az + dz * t;
}

/**
 * Squared distance between segments a-b and c-d (2D); the closest points go to (sx, sz) on a-b
 * and (tx, tz) on c-d. Crossing segments give 0 with both at the crossing.
 */
function segSeg(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number): number {
  const ux = bx - ax;
  const uz = bz - az;
  const vx = dx - cx;
  const vz = dz - cz;
  const den = ux * vz - uz * vx;
  if (Math.abs(den) > 1e-12) {
    const wx = cx - ax;
    const wz = cz - az;
    const s = (wx * vz - wz * vx) / den;
    const t = (wx * uz - wz * ux) / den;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
      sx = tx = ax + ux * s;
      sz = tz = az + uz * s;
      return 0;
    }
  }
  let best = Infinity;
  let bsx = 0;
  let bsz = 0;
  let btx = 0;
  let btz = 0;
  // Each end against the other segment.
  onSegment(ax, az, cx, cz, dx, dz);
  let d = (ax - tx) ** 2 + (az - tz) ** 2;
  if (d < best) [best, bsx, bsz, btx, btz] = [d, ax, az, tx, tz];
  onSegment(bx, bz, cx, cz, dx, dz);
  d = (bx - tx) ** 2 + (bz - tz) ** 2;
  if (d < best) [best, bsx, bsz, btx, btz] = [d, bx, bz, tx, tz];
  onSegment(cx, cz, ax, az, bx, bz);
  d = (cx - tx) ** 2 + (cz - tz) ** 2;
  if (d < best) [best, bsx, bsz, btx, btz] = [d, tx, tz, cx, cz];
  onSegment(dx, dz, ax, az, bx, bz);
  d = (dx - tx) ** 2 + (dz - tz) ** 2;
  if (d < best) [best, bsx, bsz, btx, btz] = [d, tx, tz, dx, dz];
  sx = bsx;
  sz = bsz;
  tx = btx;
  tz = btz;
  return best;
}

/**
 * What a car or bike can't drive through: the buildings' walls and the shore
 * (collision.ts), the posts, trunks and street furniture (posts.ts), everything
 * else solid at a car's height (solidGrid.ts), and the traffic's cars (bodies, refreshed every frame round the player). Vehicles
 * are capsules; queries find the deepest overlap, to push out along.
 */
export class Obstacles {
  readonly grid = new SolidGrid();
  /** The moving bodies near the player this frame (the first `count`). */
  readonly bodies: Body[] = [];
  count = 0;
  owner: BodyOwner | null = null;
  private readonly hit: Hit = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0, body: -1 };
  // The capsule being tested, and the deepest overlap so far.
  private ax = 0;
  private az = 0;
  private bx = 0;
  private bz = 0;
  private r = 0;
  private best: Hit = this.hit;
  private readonly visitWall = (cx: number, cz: number, dx: number, dz: number) => this.wall(cx, cz, dx, dz);
  private readonly visitCell = (x: number, z: number) => this.disc(x, z, CELL_R);
  private readonly visitWalkerCell = (x: number, z: number) => this.disc(x, z, WALKER_CELL_R);
  private readonly visitPost = (cx: number, cz: number, dx: number, dz: number, pr: number) => this.post(cx, cz, dx, dz, pr);
  private readonly walker: Hit = { nx: 0, nz: 0, depth: 0, px: 0, pz: 0, body: -1 };

  constructor(readonly walls: CollisionWorld) {}

  /** A body slot to fill for this frame. */
  nextBody(): Body {
    let b = this.bodies[this.count];
    if (!b) this.bodies.push((b = { x: 0, z: 0, heading: 0, half: 0, r: 0, vx: 0, vz: 0, spin: 0, mass: 1, inertia: 1, id: -1 }));
    this.count++;
    return b;
  }

  /**
   * The deepest overlap of a capsule (segment a-b, radius r) with the walls, the solid cells and
   * (`bodies`) the moving bodies other than `self`; written to `out`. False if it touches nothing.
   */
  deepest(ax: number, az: number, bx: number, bz: number, r: number, out: Hit, bodies = true, self = -1): boolean {
    this.ax = ax;
    this.az = az;
    this.bx = bx;
    this.bz = bz;
    this.r = r;
    out.depth = 0;
    out.body = -1;
    this.best = out;
    const minX = Math.min(ax, bx) - r;
    const maxX = Math.max(ax, bx) + r;
    const minZ = Math.min(az, bz) - r;
    const maxZ = Math.max(az, bz) + r;
    this.walls.forSegments(minX, minZ, maxX, maxZ, this.visitWall);
    posts.forEach(minX, minZ, maxX, maxZ, this.visitPost);
    this.grid.forEach(minX - CELL_R, minZ - CELL_R, maxX + CELL_R, maxZ + CELL_R, this.visitCell);
    if (bodies) {
      for (let k = 0; k < this.count; k++) {
        const b = this.bodies[k];
        if (b.id === self) continue;
        const fx = -Math.sin(b.heading) * b.half;
        const fz = -Math.cos(b.heading) * b.half;
        const reach = r + b.r + b.half;
        if (b.x < minX - reach || b.x > maxX + reach || b.z < minZ - reach || b.z > maxZ + reach) continue;
        const d2 = segSeg(ax, az, bx, bz, b.x + fx, b.z + fz, b.x - fx, b.z - fz);
        const rr = r + b.r;
        if (d2 >= rr * rr) continue;
        this.contact(Math.sqrt(d2), rr, b.x, b.z, k);
      }
    }
    return out.depth > 0;
  }

  /** Whether a capsule here is clear of everything (bodies too). */
  capsuleFree(x: number, z: number, heading: number, half: number, r: number): boolean {
    const fx = -Math.sin(heading) * half;
    const fz = -Math.cos(heading) * half;
    if (this.walls.buildingAt(x, z) || this.walls.footprintAt(x, z)) return false;
    return !this.deepest(x + fx, z + fz, x - fx, z - fz, r, this.hit);
  }

  /**
   * Moves p to the nearest spot where the capsule fits: out of a building or the sea first, then
   * a widening spiral. Returns false if it found none (p is left where it was).
   */
  findFreeSpot(p: { x: number; z: number }, heading: number, half: number, r: number): boolean {
    if (this.capsuleFree(p.x, p.z, heading, half, r)) return true;
    const start = { x: p.x, z: p.z };
    this.walls.moveOutside(start, half + r);
    const step = 0.6;
    for (let ring = 0; ring <= 160; ring++) {
      const radius = ring * step;
      const n = Math.max(1, Math.ceil((2 * Math.PI * radius) / step));
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2;
        const x = start.x + Math.cos(a) * radius;
        const z = start.z + Math.sin(a) * radius;
        if (this.capsuleFree(x, z, heading, half, r)) {
          p.x = x;
          p.z = z;
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Pushes someone on foot (a circle) out of the posts, trunks and furniture and whatever else
   * stands at that height, in place (the buildings' walls push them out in collision.ts). Call with
   * small steps, as there.
   */
  pushOutOfSolids(p: { x: number; z: number }, radius: number): void {
    const h = this.walker;
    this.r = radius;
    this.best = h;
    for (let iter = 0; iter < 3; iter++) {
      this.ax = this.bx = p.x;
      this.az = this.bz = p.z;
      h.depth = 0;
      posts.forEach(p.x - radius, p.z - radius, p.x + radius, p.z + radius, this.visitPost);
      const reach = radius + WALKER_CELL_R;
      this.grid.forEach(p.x - reach, p.z - reach, p.x + reach, p.z + reach, this.visitWalkerCell);
      if (h.depth <= 0) return;
      p.x += h.nx * h.depth;
      p.z += h.nz * h.depth;
    }
  }

  /** Pushes a circle (someone on foot) out of the bodies (the cars), in place. */
  pushOutOfBodies(p: { x: number; z: number }, radius: number): void {
    for (let k = 0; k < this.count; k++) {
      const b = this.bodies[k];
      const fx = -Math.sin(b.heading) * b.half;
      const fz = -Math.cos(b.heading) * b.half;
      onSegment(p.x, p.z, b.x + fx, b.z + fz, b.x - fx, b.z - fz);
      const dx = p.x - tx;
      const dz = p.z - tz;
      const rr = radius + b.r;
      const d2 = dx * dx + dz * dz;
      if (d2 >= rr * rr) continue;
      const d = Math.sqrt(d2);
      if (d > 1e-6) {
        p.x = tx + (dx / d) * rr;
        p.z = tz + (dz / d) * rr;
      } else {
        p.x = tx + Math.cos(b.heading) * rr;
        p.z = tz - Math.sin(b.heading) * rr;
      }
    }
  }

  /** A wall segment c-d against the capsule. */
  private wall(cx: number, cz: number, dx: number, dz: number): void {
    const d2 = segSeg(this.ax, this.az, this.bx, this.bz, cx, cz, dx, dz);
    const r = this.r;
    if (d2 >= r * r) return;
    if (d2 > 1e-12) {
      this.contact(Math.sqrt(d2), r, NaN, NaN, -1);
      return;
    }
    // The capsule's spine crosses the wall: push out to the side its middle is on, past its deeper end.
    const ex = dx - cx;
    const ez = dz - cz;
    const l = Math.hypot(ex, ez) || 1;
    let nx = ez / l;
    let nz = -ex / l;
    const mx = (this.ax + this.bx) / 2;
    const mz = (this.az + this.bz) / 2;
    if ((mx - cx) * nx + (mz - cz) * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const da = (this.ax - cx) * nx + (this.az - cz) * nz;
    const db = (this.bx - cx) * nx + (this.bz - cz) * nz;
    const depth = r - Math.min(da, db, 0);
    if (depth > this.best.depth) {
      const h = this.best;
      h.nx = nx;
      h.nz = nz;
      h.depth = depth;
      h.px = sx;
      h.pz = sz;
      h.body = -1;
    }
  }

  /** A post (or something longer) against the capsule. */
  private post(cx: number, cz: number, dx: number, dz: number, pr: number): void {
    if (cx === dx && cz === dz) {
      this.disc(cx, cz, pr);
      return;
    }
    const rr = this.r + pr;
    const d2 = segSeg(this.ax, this.az, this.bx, this.bz, cx, cz, dx, dz);
    if (d2 < rr * rr) this.contact(Math.sqrt(d2), rr, (cx + dx) / 2, (cz + dz) / 2, -1);
  }

  /** A disc of radius `pr` (a solid cell, a round post) against the capsule. */
  private disc(x: number, z: number, pr: number): void {
    onSegment(x, z, this.ax, this.az, this.bx, this.bz);
    const dx = tx - x;
    const dz = tz - z;
    const rr = this.r + pr;
    const d2 = dx * dx + dz * dz;
    if (d2 >= rr * rr) return;
    sx = tx;
    sz = tz;
    tx = x;
    tz = z;
    this.contact(Math.sqrt(d2), rr, NaN, NaN, -1);
  }

  /**
   * Records an overlap (spine point (sx, sz), obstacle point (tx, tz), `d` apart, `reach` the radii
   * together) if it's the deepest yet. For exactly coincident points the normal falls back to
   * away from (ox, oz), or along the capsule's side.
   */
  private contact(d: number, reach: number, ox: number, oz: number, body: number): void {
    const depth = reach - d;
    if (depth <= this.best.depth) return;
    let nx: number;
    let nz: number;
    if (d > 1e-6) {
      nx = (sx - tx) / d;
      nz = (sz - tz) / d;
    } else {
      const mx = (this.ax + this.bx) / 2;
      const mz = (this.az + this.bz) / 2;
      const ux = Number.isNaN(ox) ? 0 : mx - ox;
      const uz = Number.isNaN(oz) ? 0 : mz - oz;
      const l = Math.hypot(ux, uz);
      if (l > 1e-6) {
        nx = ux / l;
        nz = uz / l;
      } else {
        // Sideways off the spine.
        const sxv = this.bx - this.ax;
        const szv = this.bz - this.az;
        const sl = Math.hypot(sxv, szv) || 1;
        nx = -szv / sl;
        nz = sxv / sl;
      }
    }
    const h = this.best;
    h.nx = nx;
    h.nz = nz;
    h.depth = depth;
    // The contact: where the obstacle's surface meets the capsule's.
    h.px = sx - nx * (this.r - depth / 2);
    h.pz = sz - nz * (this.r - depth / 2);
    h.body = body;
  }
}
