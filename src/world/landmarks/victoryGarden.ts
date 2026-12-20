import type { Terrain } from '../terrain';
import { ringArea, type MeshBuilder, type V2, type V3 } from './meshBuilder';

/**
 * The memorial garden round the flag at Victory Park's east end (owner's
 * photo 7): rows of low stone blocks running north-south across the lawns
 * either side of the flag, mostly white with dark gray and deep red ones
 * among them, clipped box hedges between the rows; and the flag's mound,
 * dark granite slopes with white steps up to the pole from the axis. All in
 * the park's stone mesh, tinted (no draw calls of their own).
 */

type Tint = [number, number, number, number];
const WHITE: Tint = [0.78, 0.77, 0.74, 2];
const DARK: Tint = [0.05, 0.05, 0.055, 2];
const RED: Tint = [0.26, 0.035, 0.03, 2];
const HEDGE: Tint = [0.025, 0.06, 0.02, 2];
const GRANITE: Tint = [0.04, 0.042, 0.045, 2];

const PITCH = 3; // meters between rows (the lawns' stepped outlines are mapped on this)
const BLOCK = 1.3; // a block's length along its row
const GAP = 0.2;
const DEPTH = 0.7; // across the row
const HIGH = 0.18;

/** The z intervals where the vertical line at x crosses the ring (flat x, z). */
function spans(ring: number[], x: number): [number, number][] {
  const hits: number[] = [];
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi, xj, zj] = [ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1]];
    if (xi > x !== xj > x) hits.push(zi + ((x - xi) / (xj - xi)) * (zj - zi));
  }
  hits.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < hits.length; k += 2) out.push([hits[k], hits[k + 1]]);
  return out;
}

/** Rows of blocks (and hedges, unless `low`) across each lawn ring. */
export function memorialGarden(rings: number[][], terrain: Terrain, stone: MeshBuilder, low: boolean): void {
  let seed = 1920;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const h = (x: number, z: number) => terrain.heightAt(x, z);
  stone.floodlit = false;
  const top = (x0: number, x1: number, z0: number, z1: number, tint: Tint, y: number) => {
    stone.tag = tint;
    stone.face([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    if (!low) {
      // The sides facing along the axis, which catch the low sun.
      stone.face([[x0, y - HIGH - 0.1, z0], [x0, y - HIGH - 0.1, z1], [x0, y, z1], [x0, y, z0]], [-1, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
      stone.face([[x1, y - HIGH - 0.1, z0], [x1, y - HIGH - 0.1, z1], [x1, y, z1], [x1, y, z0]], [1, 0, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  };
  for (const ring of rings) {
    const xs = ring.filter((_, i) => i % 2 === 0);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
    for (let x = x0 + PITCH / 2; x < x1; x += PITCH) {
      for (const [za, zb] of spans(ring, x)) {
        const [z0, z1] = [za + 0.5, zb - 0.5];
        if (z1 - z0 < BLOCK) continue;
        const count = Math.floor((z1 - z0 + GAP) / (BLOCK + GAP));
        const start = (z0 + z1) / 2 - (count * (BLOCK + GAP) - GAP) / 2;
        // Phones draw each run of same-colored blocks as one slab.
        let run: { tint: Tint; from: number; to: number } | null = null;
        const flush = () => {
          if (!run) return;
          const zm = (run.from + run.to) / 2;
          top(x - DEPTH / 2, x + DEPTH / 2, run.from, run.to, run.tint, h(x, zm) + HIGH);
          run = null;
        };
        for (let k = 0; k < count; k++) {
          const r = rnd();
          const tint = r < 0.7 ? WHITE : r < 0.88 ? DARK : RED;
          const za0 = start + k * (BLOCK + GAP);
          if (low) {
            if (run && run.tint === tint) run.to = za0 + BLOCK;
            else {
              flush();
              run = { tint, from: za0, to: za0 + BLOCK };
            }
          } else {
            top(x - DEPTH / 2, x + DEPTH / 2, za0, za0 + BLOCK, tint, h(x, za0 + BLOCK / 2) + HIGH);
          }
        }
        flush();
        if (low) continue;
        // Box hedges in clumps halfway to the next row.
        const hx = x + PITCH / 2;
        if (hx > x1 - 0.5) continue;
        for (const [ha, hb] of spans(ring, hx)) {
          for (let z = ha + 0.8; z + 2 < hb - 0.6; z += 3.6 + rnd() * 1.2) {
            stone.tag = HEDGE;
            const y = h(hx, z + 1);
            stone.box(hx, z + 1, y - 0.1, y + 0.5, 0.55, 2);
          }
        }
      }
    }
  }
  stone.tag = null;
}

/**
 * The flag's mound at (x, z), turned to the axis (unit x/z): a truncated pyramid
 * of dark granite, its top a white platform, with white steps up the slopes
 * facing along the axis. Returns the platform's height (the pole's foot).
 */
export function flagMound(at: V2, axis: V2, terrain: Terrain, stone: MeshBuilder): number {
  const g = terrain.heightAt(at[0], at[1]);
  const TOP = 1.6;
  const P = (u: number, v: number, y: number): V3 => [at[0] + u * axis[0] + v * axis[1], g + y, at[1] + u * axis[1] - v * axis[0]];
  const [tu, tv] = [3, 3]; // half the platform
  const [bu, bv] = [9, 7.5]; // half the foot
  stone.floodlit = false;
  stone.tag = GRANITE;
  const low: V3[] = [P(-bu, -bv, -0.2), P(bu, -bv, -0.2), P(bu, bv, -0.2), P(-bu, bv, -0.2)];
  const high: V3[] = [P(-tu, -tv, TOP), P(tu, -tv, TOP), P(tu, tv, TOP), P(-tu, tv, TOP)];
  const mid = P(0, 0, 0);
  for (let k = 0; k < 4; k++) {
    const [a, b, c, d] = [low[k], low[(k + 1) % 4], high[(k + 1) % 4], high[k]];
    const out: V3 = [(a[0] + b[0]) / 2 - mid[0], 4, (a[2] + b[2]) / 2 - mid[2]];
    stone.face([a, b, c, d], out, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
  stone.tag = WHITE;
  const plat = high.map((p) => [p[0], p[2]] as V2);
  if (ringArea(plat) < 0) plat.reverse();
  stone.prism(plat, g + TOP - 0.05, g + TOP + 0.12);
  stone.cap(plat, g + TOP + 0.12, true);
  // Steps up the two slopes along the axis, 1.8 m either side of it.
  const steps = 8;
  for (const s of [1, -1]) {
    for (let k = 0; k < steps; k++) {
      const t0 = k / steps;
      const t1 = (k + 1) / steps;
      const u0 = s * (bu + (tu - bu) * t0);
      const u1 = s * (bu + (tu - bu) * t1);
      const y = -0.2 + (TOP + 0.32) * t1;
      const ring: V2[] = [P(u0, -1.8, 0), P(u1, -1.8, 0), P(u1, 1.8, 0), P(u0, 1.8, 0)].map((p) => [p[0], p[2]] as V2);
      if (ringArea(ring) < 0) ring.reverse();
      stone.prism(ring, g - 0.2, g + Math.min(y, TOP + 0.12));
      stone.cap(ring, g + Math.min(y, TOP + 0.12), true);
    }
  }
  stone.tag = null;
  return g + TOP + 0.12;
}
