/** Small spatial helpers shared by the props and tree placement, in [x, north] meters. */
import { pointInRing, type Pt } from './geometry.ts';
import type { PolyPts } from './osm.ts';

const CELL = 24; // meters, spatial index cell

/** A seeded random number generator (mulberry32): the same sequence on every run. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A uniform grid over items with bounding boxes, for nearby lookups. */
export class Grid<T> {
  private readonly cells = new Map<string, T[]>();
  add(item: T, minX: number, minY: number, maxX: number, maxY: number): void {
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gy = Math.floor(minY / CELL); gy <= Math.floor(maxY / CELL); gy++) {
        const k = `${gx},${gy}`;
        let list = this.cells.get(k);
        if (!list) this.cells.set(k, (list = []));
        list.push(item);
      }
    }
  }
  near(x: number, y: number, r: number): Set<T> {
    const out = new Set<T>();
    for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++) {
      for (let gy = Math.floor((y - r) / CELL); gy <= Math.floor((y + r) / CELL); gy++) {
        for (const item of this.cells.get(`${gx},${gy}`) ?? []) out.add(item);
      }
    }
    return out;
  }
}

/** Distance from p to the segment ab. */
export function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.min(Math.max(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0), 1) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/** Distance from p to a closed ring's outline. */
export function ringDist(p: Pt, ring: Pt[]): number {
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, segDist(p, ring[j], ring[i]));
  return d;
}

export function inPoly(p: Pt, poly: PolyPts): boolean {
  return pointInRing(p, poly[0]) && !poly.slice(1).some((h) => pointInRing(p, h));
}

/** Smooth 2D value noise in 0..1 with features about `scale` meters across. */
export function valueNoise(x: number, y: number, scale: number, seed = 0): number {
  const fx = x / scale;
  const fy = y / scale;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const u = fx - ix;
  const v = fy - iy;
  const s = (t: number) => t * t * (3 - 2 * t);
  const h = (a: number, b: number) => hash2(a, b, seed);
  const top = h(ix, iy) + (h(ix + 1, iy) - h(ix, iy)) * s(u);
  const bottom = h(ix, iy + 1) + (h(ix + 1, iy + 1) - h(ix, iy + 1)) * s(u);
  return top + (bottom - top) * s(v);
}

/** A repeatable hash of two integers (and a seed) to 0..1. */
export function hash2(a: number, b: number, seed = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
