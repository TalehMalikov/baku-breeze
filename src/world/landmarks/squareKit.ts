import type { Terrain } from '../terrain';
import { normalize, ringArea, type MeshBuilder, type ProfilePoint, type V2, type V3 } from './meshBuilder';

/**
 * Small geometry helpers for Fountain Square's pieces (fountains, colonnade,
 * museum, lamps), on top of MeshBuilder.
 */

/** A lathe profile with every inner point doubled, so smooth shading keeps its corners crisp. */
export function sharp(profile: ProfilePoint[]): ProfilePoint[] {
  const out: ProfilePoint[] = [];
  profile.forEach((p, i) => {
    out.push(p);
    if (i > 0 && i < profile.length - 1) out.push({ r: p.r, y: p.y });
  });
  return out;
}

/** Profile points from [r, y] pairs, with y relative to `base`. */
export function prof(base: number, pts: [number, number][]): ProfilePoint[] {
  return pts.map(([r, y]) => ({ r, y: base + y }));
}

/** An ellipsoid centered at c with radii r (x along `yaw`, y up, z across), smooth shaded. */
export function ellipsoid(mb: MeshBuilder, c: V3, r: V3, yaw = 0, seg = 10): void {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const rows = Math.max(Math.round(seg / 2), 3);
  const pt = (i: number, j: number): { p: V3; n: V3 } => {
    const th = (i / rows) * Math.PI; // from the top down
    const ph = (j / seg) * Math.PI * 2;
    const lx = Math.sin(th) * Math.cos(ph);
    const ly = Math.cos(th);
    const lz = Math.sin(th) * Math.sin(ph);
    const px = lx * r[0];
    const pz = lz * r[2];
    const nx = lx / r[0];
    const nz = lz / r[2];
    return {
      p: [c[0] + px * cy - pz * sy, c[1] + ly * r[1], c[2] + px * sy + pz * cy],
      n: normalize([nx * cy - nz * sy, ly / r[1], nx * sy + nz * cy]),
    };
  };
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < seg; j++) {
      const a = pt(i, j);
      const b = pt(i, j + 1);
      const d = pt(i + 1, j);
      const e = pt(i + 1, j + 1);
      if (i > 0) mb.triangle(a.p, b.p, e.p, a.n, b.n, e.n, [j, i], [j + 1, i], [j + 1, i + 1], a.n);
      if (i < rows - 1) mb.triangle(a.p, e.p, d.p, a.n, e.n, d.n, [j, i], [j + 1, i + 1], [j, i + 1], d.n);
    }
  }
}

/** A box turned about Y with its own top and bottom (for parts in the air). */
export function block(mb: MeshBuilder, x: number, z: number, y0: number, y1: number, w: number, d: number, angle = 0): void {
  mb.box(x, z, y0, y1, w, d, angle, true);
}

/** A circle of n points (counterclockwise in x/z). */
export function circle(cx: number, cz: number, r: number, n: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return out;
}

/** The ring counterclockwise in x/z (the order MeshBuilder's walls face out in). */
export function ccw(ring: V2[]): V2[] {
  return ringArea(ring) < 0 ? [...ring].reverse() : ring;
}

/** Lowest and highest ground along a ring (sampled every meter or so). */
export function groundRange(terrain: Terrain, ring: V2[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
    for (let k = 0; k < n; k++) {
      const h = terrain.heightAt(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  return [lo, hi];
}

/** A curved band (part of an annulus) from radius r0 to r1 between angles a0 and a1, as a solid from y0 to y1. */
export function arcBlock(mb: MeshBuilder, cx: number, cz: number, r0: number, r1: number, a0: number, a1: number, y0: number, y1: number, steps: number, bottom = false): void {
  const outer: V2[] = [];
  const inner: V2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    outer.push([cx + Math.cos(a) * r1, cz + Math.sin(a) * r1]);
    inner.push([cx + Math.cos(a) * r0, cz + Math.sin(a) * r0]);
  }
  const ring = ccw([...outer, ...inner.reverse()]);
  mb.prism(ring, y0, y1);
  mb.cap(ring, y1, true);
  if (bottom) mb.cap(ring, y0, false);
}
