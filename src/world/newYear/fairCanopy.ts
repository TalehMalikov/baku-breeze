import { Vector3 } from 'three';
import type { DecorBuilder } from './decorBuilder';
import type { FairLayout } from './fairLayout';
import { DARK, PENNANTS } from './fairParts';
import type { LedBuilder } from './leds';

/**
 * The canopy over the fair's walks, as on the 2026-27 fair: from steel cables
 * strung along both edges of each walk between its poles, cords cross the walk
 * every half meter or so, sagging, one with yellow and blue pennants, the next
 * with big warm festoon bulbs, and every few meters a pair crossing on the
 * slant, so that looking down a walk you see a dense net of flags and bulbs
 * overhead (Day.Az's and the Nargis Fund's photos of the fair). The cords keep
 * off the two-storey restaurants, whose roofs stand higher.
 */

/** Meters between the cross cords along a walk. */
const STEP = 0.55;
/** The longest run of cable between two poles the canopy hangs from. */
const MAX_GAP = 14;

interface SidePole {
  s: number;
  top: Vector3;
}

/** A cord between two points, sagging in the middle: the point a share t along it. */
export function sagAt(a: Vector3, b: Vector3, sag: number, t: number, out: Vector3): Vector3 {
  out.lerpVectors(a, b, t);
  out.y -= sag * 4 * t * (1 - t);
  return out;
}

const inPoly = (r: number[], x: number, z: number): boolean => {
  let hit = false;
  const n = r.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
  }
  return hit;
};

/** Hangs a cord from a to b: the cable, then pennants or bulbs along it. */
export function cord(b: DecorBuilder, leds: LedBuilder, A: Vector3, B: Vector3, sag: number, pennants: boolean, rand: () => number, colorShift = 0): void {
  const len = A.distanceTo(B);
  const p = new Vector3();
  const q = new Vector3();
  const cuts = Math.max(3, Math.round(len / 1.4));
  for (let i = 0; i < cuts; i++) {
    sagAt(A, B, sag, i / cuts, p);
    sagAt(A, B, sag, (i + 1) / cuts, q);
    b.rod(p.x, p.y, p.z, q.x, q.y, q.z, 0.006, DARK, 0.3);
  }
  if (pennants) {
    const side = new Vector3(B.z - A.z, 0, A.x - B.x).normalize();
    const n = Math.max(2, Math.floor(len / 0.29));
    for (let i = 0; i < n; i++) {
      const t0 = (i + 0.12) / n;
      const t1 = (i + 0.88) / n;
      const a = sagAt(A, B, sag, t0, new Vector3());
      const c = sagAt(A, B, sag, t1, new Vector3());
      const tip = sagAt(A, B, sag, (t0 + t1) / 2, new Vector3()).addScaledVector(side, (rand() - 0.5) * 0.1);
      tip.y -= 0.3 + rand() * 0.03;
      b.triangle(a, c, tip, PENNANTS[(i + colorShift) % 2], 0.08, 0.1);
    }
  } else {
    const n = Math.max(2, Math.floor(len / 0.5));
    for (let i = 1; i < n; i++) {
      sagAt(A, B, sag, i / n, p);
      leds.add(p.x, p.y - 0.07, p.z, 6, rand());
    }
  }
}

/**
 * The canopy over every walk of the fair. `anchors` are more points the cables may start from where a
 * walk ends (the main gate's shoulders), so the canopy runs on from the gate itself.
 */
export function walkCanopy(b: DecorBuilder, leds: LedBuilder, layout: FairLayout, tops: Vector3[], rand: () => number, anchors: readonly Vector3[] = []): void {
  const clear = (P: Vector3, Q: Vector3): boolean => {
    for (let t = 0; t <= 1; t += 0.1) {
      const x = P.x + (Q.x - P.x) * t;
      const z = P.z + (Q.z - P.z) * t;
      if (layout.tall.some((r) => inPoly(r, x, z))) return false;
    }
    return true;
  };
  for (const walk of layout.walks) {
    const pts = walk.pts;
    // The center line's stretches, and where along it each pole stands, on which side.
    const segs: { ax: number; az: number; dx: number; dz: number; len: number; s0: number }[] = [];
    let total = 0;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const len = Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
      segs.push({ ax: pts[i], az: pts[i + 1], dx: (pts[i + 2] - pts[i]) / len, dz: (pts[i + 3] - pts[i + 1]) / len, len, s0: total });
      total += len;
    }
    const sides: Record<number, SidePole[]> = { 1: [], [-1]: [] };
    for (const pi of walk.poles) {
      const [x, z] = layout.poles[pi];
      let best = Infinity;
      let s = 0;
      let side = 1;
      for (const g of segs) {
        const u = Math.max(0, Math.min(g.len, (x - g.ax) * g.dx + (z - g.az) * g.dz));
        const d = Math.hypot(g.ax + g.dx * u - x, g.az + g.dz * u - z);
        if (d < best) {
          best = d;
          s = g.s0 + u;
          side = g.dx * (z - g.az) - g.dz * (x - g.ax) > 0 ? 1 : -1;
        }
      }
      if (best < 4) sides[side].push({ s, top: tops[pi].clone().setY(tops[pi].y - 0.15) });
    }
    // An anchor just off either end of the walk, on the line of it carried on.
    for (const A of anchors) {
      const ends = [
        { g: segs[0], u: (A.x - segs[0].ax) * segs[0].dx + (A.z - segs[0].az) * segs[0].dz, s0: 0 },
        { g: segs[segs.length - 1], u: (A.x - segs[segs.length - 1].ax) * segs[segs.length - 1].dx + (A.z - segs[segs.length - 1].az) * segs[segs.length - 1].dz, s0: segs[segs.length - 1].s0 },
      ];
      for (const { g, u, s0 } of ends) {
        const s = s0 + u;
        if ((s > -9 && s < 1.5) || (s > total - 1.5 && s < total + 9)) {
          const d = Math.hypot(g.ax + g.dx * u - A.x, g.az + g.dz * u - A.z);
          if (d < 4.6 && d > 1.2) sides[g.dx * (A.z - g.az) - g.dz * (A.x - g.ax) > 0 ? 1 : -1].push({ s, top: A.clone() });
          break;
        }
      }
    }
    for (const k of [1, -1]) sides[k].sort((u, v) => u.s - v.s);
    // The cable along each side, and where it hangs at a distance s along the walk (null where it doesn't run).
    const railAt = (side: 1 | -1, s: number): Vector3 | null => {
      const list = sides[side];
      for (let i = 0; i + 1 < list.length; i++) {
        const a = list[i];
        const c = list[i + 1];
        if (s >= a.s && s <= c.s) {
          const gap = a.top.distanceTo(c.top);
          if (gap > MAX_GAP) return null;
          return sagAt(a.top, c.top, 0.12 + 0.012 * gap, (s - a.s) / Math.max(c.s - a.s, 1e-3), new Vector3());
        }
      }
      return null;
    };
    for (const side of [1, -1] as const) {
      const list = sides[side];
      for (let i = 0; i + 1 < list.length; i++) {
        const gap = list[i].top.distanceTo(list[i + 1].top);
        if (gap > MAX_GAP) continue;
        const n = Math.max(3, Math.round(gap / 1.5));
        const p = new Vector3();
        const q = new Vector3();
        for (let j = 0; j < n; j++) {
          sagAt(list[i].top, list[i + 1].top, 0.12 + 0.012 * gap, j / n, p);
          sagAt(list[i].top, list[i + 1].top, 0.12 + 0.012 * gap, (j + 1) / n, q);
          b.rod(p.x, p.y, p.z, q.x, q.y, q.z, 0.008, DARK, 0.4);
        }
      }
    }
    // The cords across, pennants and bulbs by turns, and a slanting pair every few meters.
    let k = 0;
    const start = Math.min(STEP * 0.5, ...sides[1].map((q) => q.s), ...sides[-1].map((q) => q.s));
    const end = Math.max(total, ...sides[1].map((q) => q.s), ...sides[-1].map((q) => q.s));
    for (let s = start; s < end; s += STEP, k++) {
      const L = railAt(1, s);
      const R = railAt(-1, s + (rand() - 0.5) * 0.12);
      if (!L || !R) continue;
      const span = L.distanceTo(R);
      if (span < 2.5 || span > 9 || !clear(L, R)) continue;
      cord(b, leds, L, R, 0.28 + 0.035 * span, k % 2 === 0, rand, k >> 1);
      if (k % 6 === 3) {
        const L2 = railAt(1, s + 2.2);
        const R2 = railAt(-1, s + 2.2);
        if (L2 && R2 && clear(L, R2) && clear(L2, R)) {
          cord(b, leds, L, R2, 0.34 + 0.03 * span, true, rand, 1);
          cord(b, leds, L2, R, 0.36 + 0.03 * span, false, rand);
        }
      }
    }
  }
}
