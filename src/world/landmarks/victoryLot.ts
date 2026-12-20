import type { Terrain } from '../terrain';
import type { MeshBuilder, V2, V3 } from './meshBuilder';

/**
 * The empty lot east of Victory Park: unmapped in OSM, a fenced building site
 * of bare earth in the aerial photos (2024-2025), with a tower crane, site
 * cabins and heaps of soil. The ground goes into the roof lawn's mesh (its
 * texture has an earth patch, see EARTH_UV), everything else into the park's
 * stone mesh, tinted, so the site costs no draw calls of its own.
 */

/** Where the roof texture's earth patch is (u0, v0, size), inset from the corner it's painted in. */
export const EARTH_UV = [0.872, 0.872, 0.116] as const;

type Tint = [number, number, number, number];
// Linear colors (the stone material's tag tint).
const HOARDING: Tint = [0.075, 0.13, 0.17, 2]; // blue-gray sheet metal
const POST: Tint = [0.05, 0.055, 0.06, 2];
const CABIN: Tint = [0.62, 0.62, 0.6, 2];
const WINDOW: Tint = [0.04, 0.06, 0.08, 2];
const SOIL: Tint = [0.19, 0.14, 0.09, 2];
const CRANE: Tint = [0.72, 0.42, 0.015, 2];
const STACK: Tint = [0.24, 0.24, 0.23, 2];

const FENCE_H = 2.6;

/** Paints the earth patch into the roof texture's top-right corner (canvas pixels; flipY puts it at uv 0.86..1). */
export function paintEarth(g: CanvasRenderingContext2D, size: number, rnd: () => number): void {
  const x0 = Math.floor(size * 0.86);
  const w = size - x0;
  g.save();
  g.beginPath();
  g.rect(x0, 0, w, w);
  g.clip();
  g.fillStyle = '#968670';
  g.fillRect(x0, 0, w, w);
  // Dusty and damp patches, then tracks worn by the trucks, and a gravel yard by the gate.
  for (let i = 0; i < 260; i++) {
    const l = 38 + rnd() * 22;
    g.fillStyle = `hsla(${30 + rnd() * 10}, ${14 + rnd() * 12}%, ${l}%, 0.35)`;
    g.beginPath();
    g.arc(x0 + rnd() * w, rnd() * w, w * (0.006 + rnd() * 0.025), 0, Math.PI * 2);
    g.fill();
  }
  g.strokeStyle = 'rgba(100, 86, 70, 0.3)';
  g.lineWidth = Math.max(1, w * 0.007);
  for (let t = 0; t < 7; t++) {
    g.beginPath();
    const y = rnd() * w;
    g.moveTo(x0, y);
    g.bezierCurveTo(x0 + w * 0.3, y + (rnd() - 0.5) * w, x0 + w * 0.7, rnd() * w, x0 + w, rnd() * w);
    g.stroke();
  }
  g.fillStyle = 'rgba(176, 170, 158, 0.75)';
  g.fillRect(x0 + w * 0.3, w * 0.04, w * 0.24, w * 0.1);
  g.restore();
}

/** One axis-aligned box in world space (no bottom), with a tint. */
function box(b: MeshBuilder, x: number, z: number, y0: number, y1: number, w: number, d: number, tint: Tint, angle = 0): void {
  b.tag = tint;
  b.box(x, z, y0, y1, w, d, angle);
}

/**
 * The site in the lot ring (counterclockwise x/z): the earth into `ground`
 * (draped on the terrain, uv into the earth patch), the hoarding round it with
 * a gate on the seafront side, cabins, soil heaps and a tower crane into `stone`.
 */
export function buildingSite(lot: number[], terrain: Terrain, ground: MeshBuilder, stone: MeshBuilder, low: boolean): void {
  const xs = lot.filter((_, i) => i % 2 === 0);
  const zs = lot.filter((_, i) => i % 2 === 1);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const h = (x: number, z: number) => terrain.heightAt(x, z);
  const [u0, v0, s] = EARTH_UV;

  // The earth, on a grid that follows the ground.
  const nx = low ? 6 : 12;
  const nz = low ? 6 : 12;
  const p = (i: number, j: number): V3 => {
    const x = x0 + ((x1 - x0) * i) / nx;
    const z = z0 + ((z1 - z0) * j) / nz;
    return [x, h(x, z) + 0.07, z];
  };
  const uv = (i: number, j: number): V2 => [u0 + (s * i) / nx, v0 + (s * j) / nz];
  ground.floodlit = false;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      ground.face([p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)], [0, 1, 0], [uv(i, j), uv(i + 1, j), uv(i + 1, j + 1), uv(i, j + 1)]);
    }
  }

  stone.floodlit = false;
  // The hoarding: sheet panels on posts, a meter inside the lot's edge, open for a gate on the south side.
  const inset = 1;
  const corners: V2[] = [[x0 + inset, z0 + inset], [x1 - inset, z0 + inset], [x1 - inset, z1 - inset], [x0 + inset, z1 - inset]];
  const gate = (x0 + x1) / 2 - 30;
  for (let k = 0; k < 4; k++) {
    const [a, c] = [corners[k], corners[(k + 1) % 4]];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    const runs: [number, number][] = k === 2 ? [[0, (x1 - inset - gate - 5) / len], [(x1 - inset - gate + 5) / len, 1]] : [[0, 1]];
    const n: V2 = [(c[1] - a[1]) / len, -(c[0] - a[0]) / len];
    for (const [t0, t1] of runs) {
      const steps = Math.max(1, Math.ceil(((t1 - t0) * len) / (low ? 30 : 12)));
      for (let q = 0; q < steps; q++) {
        const ta = t0 + ((t1 - t0) * q) / steps;
        const tb = t0 + ((t1 - t0) * (q + 1)) / steps;
        const pa: V2 = [a[0] + (c[0] - a[0]) * ta, a[1] + (c[1] - a[1]) * ta];
        const pb: V2 = [a[0] + (c[0] - a[0]) * tb, a[1] + (c[1] - a[1]) * tb];
        const [ya, yb] = [h(pa[0], pa[1]) - 0.2, h(pb[0], pb[1]) - 0.2];
        stone.tag = HOARDING;
        for (const sgn of [1, -1]) {
          stone.face(
            [[pa[0], ya, pa[1]], [pb[0], yb, pb[1]], [pb[0], yb + FENCE_H + 0.2, pb[1]], [pa[0], ya + FENCE_H + 0.2, pa[1]]],
            [n[0] * sgn, 0, n[1] * sgn],
            [[0, 0], [1, 0], [1, 1], [0, 1]],
          );
        }
      }
      if (!low) {
        // Posts every 3 m along the inside.
        const count = Math.floor(((t1 - t0) * len) / 3);
        for (let q = 0; q <= count; q++) {
          const t = t0 + ((t1 - t0) * q) / Math.max(count, 1);
          const px = a[0] + (c[0] - a[0]) * t - n[0] * 0.08;
          const pz = a[1] + (c[1] - a[1]) * t - n[1] * 0.08;
          box(stone, px, pz, h(px, pz) - 0.2, h(px, pz) + FENCE_H + 0.05, 0.1, 0.1, POST);
        }
      }
    }
  }

  // Site cabins by the gate, two stacked rows of portable offices.
  const cz = z1 - 12;
  for (let c = 0; c < 3; c++) {
    const cx = gate - 22 - c * 6.6;
    const y = h(cx, cz);
    for (const level of [0, 1]) {
      if (level === 1 && c === 2) continue;
      const yb = y + level * 2.75;
      box(stone, cx, cz, yb, yb + 2.7, 6, 2.5, CABIN);
      if (!low) box(stone, cx, cz + 1.26, yb + 1.0, yb + 2.0, 4.6, 0.04, WINDOW);
    }
  }

  // Heaps of excavated soil.
  const heaps: [number, number, number, number][] = [
    [x0 + 40, z0 + 40, 9, 3.2],
    [x0 + 58, z0 + 30, 6, 2.2],
    [x1 - 45, z0 + 55, 11, 3.8],
    [x1 - 30, z1 - 50, 7, 2.6],
    [x0 + 90, z0 + 105, 8, 2.8],
  ];
  stone.tag = SOIL;
  for (const [hx, hz, r, top] of heaps) {
    const y = h(hx, hz) - 0.3;
    const n = low ? 6 : 9;
    const ring: V3[] = [];
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = r * (0.8 + 0.4 * Math.abs(Math.sin(a * 2.3 + hx)));
      ring.push([hx + Math.cos(a) * rr, y, hz + Math.sin(a) * rr * 0.75]);
    }
    const apex: V3 = [hx + r * 0.1, y + top, hz];
    for (let k = 0; k < n; k++) {
      const [a, c] = [ring[k], ring[(k + 1) % n]];
      const nrm: V3 = [(a[0] + c[0]) / 2 - hx, r * 0.8, (a[2] + c[2]) / 2 - hz];
      stone.face([a, c, apex], nrm, [[0, 0], [1, 0], [0.5, 1]]);
    }
  }

  // Stacks of building materials by the cabins.
  for (let k = 0; k < 4; k++) {
    const sx = gate - 8 - k * 4;
    const sz = cz - 9;
    box(stone, sx, sz, h(sx, sz) - 0.1, h(sx, sz) + 1.2 + (k % 2) * 0.6, 2.4, 1.2, STACK);
  }

  // A tower crane: mast, jib out over the site, counter-jib with its weights, cab and the A-frame.
  const [mx, mz] = [x0 + 75, z0 + 70];
  const my = h(mx, mz);
  const MAST = 46;
  const jibY = my + MAST;
  const ang = 0.6;
  const [dx, dz] = [Math.cos(ang), Math.sin(ang)];
  box(stone, mx, mz, my - 0.5, jibY, 1.7, 1.7, CRANE);
  box(stone, mx + dx * 22, mz + dz * 22, jibY, jibY + 1.5, 48, 1.1, CRANE, ang);
  box(stone, mx - dx * 8, mz - dz * 8, jibY, jibY + 1.2, 16, 1.3, CRANE, ang);
  box(stone, mx - dx * 13, mz - dz * 13, jibY - 2.2, jibY, 3, 2.2, STACK, ang);
  box(stone, mx + dx * 1.6, mz + dz * 1.6, jibY - 2.6, jibY, 2, 2, CRANE, ang);
  box(stone, mx, mz, jibY, jibY + 7, 1.2, 1.2, CRANE);
  stone.tag = null;
}
