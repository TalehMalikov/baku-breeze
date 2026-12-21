import { BoxGeometry, Color, CylinderGeometry, SphereGeometry, TorusGeometry, type BufferGeometry } from 'three';
import type { Terrain } from '../terrain';
import type { LedBuilder } from './leds';
import { decorPart } from './materials';

/** The trimmings round the trees' feet: giant gift boxes and a white fence with gold finials. */

const GOLD = new Color(1.0, 0.72, 0.33);
const WHITE = new Color(0.9, 0.9, 0.88);
const CLARET = new Color(0.28, 0.015, 0.02);

/** Box wrappings and their ribbons. */
export const WRAPS: [Color, Color][] = [
  [CLARET, GOLD],
  [GOLD.clone().multiplyScalar(0.75), CLARET],
  [new Color(0.62, 0.62, 0.64), CLARET],
  [new Color(0.03, 0.06, 0.2), new Color(0.7, 0.7, 0.72)],
  [new Color(0.7, 0.68, 0.64), GOLD],
  [CLARET, new Color(0.7, 0.68, 0.64)],
];

/** A gift box w x h x d with a ribbon round it both ways and a bow on top, its foot at the origin. */
export function giftBox(w: number, h: number, d: number, wrap: Color, ribbon: Color): BufferGeometry[] {
  const out: BufferGeometry[] = [];
  out.push(decorPart(new BoxGeometry(w, h, d).translate(0, h / 2, 0), wrap, 0.5, 0));
  const rw = Math.min(w, d) * 0.12;
  out.push(decorPart(new BoxGeometry(w + 0.02, h + 0.02, rw).translate(0, h / 2, 0), ribbon, 0.7, 0));
  out.push(decorPart(new BoxGeometry(rw, h + 0.02, d + 0.02).translate(0, h / 2, 0), ribbon, 0.7, 0));
  // The bow: two loops and a knot.
  const loop = Math.min(w, d) * 0.13;
  for (const side of [-1, 1]) {
    const t = new TorusGeometry(loop, loop * 0.32, 6, 12);
    t.scale(1, 0.8, 0.45);
    t.rotateZ(side * 0.35);
    t.translate(side * loop * 0.9, h + loop * 0.62, 0);
    out.push(decorPart(t, ribbon, 0.7, 0));
  }
  out.push(decorPart(new SphereGeometry(loop * 0.3, 8, 6).translate(0, h + loop * 0.2, 0), ribbon, 0.7, 0));
  return out;
}

/** Turns and places parts (local y up, foot at the origin) at (x, y, z), yaw radians. */
export function place(parts: BufferGeometry[], x: number, y: number, z: number, yaw: number): BufferGeometry[] {
  for (const p of parts) p.rotateY(yaw).translate(x, y, z);
  return parts;
}

/**
 * A ring fence round (cx, cz), radius r: white posts `height` tall with gold
 * finials and two rails, the upper carrying a rope light (into each builder
 * given, the same bulbs) every 14 cm.
 */
export function fenceRing(terrain: Terrain, cx: number, cz: number, r: number, posts: number, height: number, leds: readonly (LedBuilder | null)[], rand: () => number): BufferGeometry[] {
  const parts: BufferGeometry[] = [];
  const s = height / 1.05;
  for (let k = 0; k < posts; k++) {
    const a = (k / posts) * Math.PI * 2;
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    const y = terrain.heightAt(x, z);
    parts.push(decorPart(new CylinderGeometry(0.045, 0.06, height, 8).translate(x, y + height / 2, z), WHITE, 0.35, 0));
    parts.push(decorPart(new SphereGeometry(0.075, 10, 6).translate(x, y + height + 0.05, z), GOLD, 0.95, 0));
    parts.push(decorPart(new CylinderGeometry(0.09, 0.1, 0.06, 8).translate(x, y + 0.03, z), WHITE, 0.3, 0));
    // Rails to the next post.
    const a2 = ((k + 1) / posts) * Math.PI * 2;
    const x2 = cx + Math.cos(a2) * r;
    const z2 = cz + Math.sin(a2) * r;
    const y2 = terrain.heightAt(x2, z2);
    const len = Math.hypot(x2 - x, z2 - z);
    for (const [h, rr] of [
      [0.95 * s, 0.028],
      [0.35 * s, 0.022],
    ] as const) {
      const rail = new CylinderGeometry(rr, rr, len, 6).rotateZ(Math.PI / 2);
      const yaw = -Math.atan2(z2 - z, x2 - x);
      rail.rotateZ(Math.atan2(y2 - y, len)).rotateY(yaw);
      parts.push(decorPart(rail.translate((x + x2) / 2, (y + y2) / 2 + h, (z + z2) / 2), WHITE, 0.35, 0));
    }
    for (let d = 0; d < len; d += 0.14) {
      const t = d / len;
      const seed = rand();
      for (const b of leds) b?.add(x + (x2 - x) * t, y + (y2 - y) * t + 0.99 * s, z + (z2 - z) * t, 3, seed);
    }
  }
  return parts;
}
