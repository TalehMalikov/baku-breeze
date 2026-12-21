import { DECK, EYE, EyeBuilder, lerp3, type V3 } from './bakuEyeKit';
import { EK, SPIN } from './bakuEyeMaterial';

/**
 * What stands still under the Baku Eye, in the wheel's own frame (x along the
 * wheel, y up from the ground, z along the axle toward the city): the four
 * white tube legs of its two A-frames with the axle's bearings, the boarding
 * station (two raised decks either side of the cabins' path, with stairs,
 * railings and the operator's booth), the long white membrane roof over it on
 * crossed struts, curling up at both ends, the paved plaza, the fence round
 * the station and the ticket office. After the photos on Wikimedia Commons.
 */

/** Half the canopy's length, and its two ribbons' inner and outer edges (z). */
const ROOF_X = 31.5;
const ROOF_IN = 2.0;
const ROOF_OUT = 9.2;
/** The decks either side of the cabins: from the slot to the outer edge, and half their length. */
const DECK_IN = 1.55;
const DECK_OUT = 6.2;
const DECK_X = 8;
const STEPS = 14;
const TREAD = 0.3;

/** The membrane's height at x along the roof, w (0..1) across one ribbon from the wheel outward. */
function roofY(x: number, w: number): number {
  const e = Math.min(Math.abs(x) / ROOF_X, 1);
  // Rising toward the tips, where each ribbon dishes into a scoop with its edges curled up.
  const tip = smooth(0.62, 1, e);
  const base = 5.8 + 1.5 * e ** 2.4 + 0.9 * smooth(0.86, 1, e) ** 2 + 0.5 * tip * w + 1.5 * tip * (2 * w - 1) ** 2;
  const arch = 0.75 * Math.sin(Math.PI * w) * (1 - smooth(0.55, 0.85, e));
  const sag = Math.sin((Math.PI * x) / 4.5) ** 2 * (0.2 + 0.16 * Math.sin(Math.PI * w)) * (1 - smooth(0.82, 0.95, e));
  return base + arch - sag;
}

/** The ribbon's z at x and w (it narrows toward the tips), on side s. */
function roofZ(s: number, x: number, w: number): number {
  const e = Math.min(Math.abs(x) / ROOF_X, 1);
  const k = 1 - 0.3 * smooth(0.8, 1, e);
  return s * (ROOF_IN + (ROOF_OUT - ROOF_IN) * (0.5 + (w - 0.5) * k));
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
}

/** Builds the still parts; returns the outlines (x, z) that block walking. */
export function buildEyeBase(b: EyeBuilder, low: boolean): { blocks: [number, number][][] } {
  b.spin = [SPIN.still, 0, 0];
  const blocks: [number, number][][] = [];
  const rect = (x0: number, z0: number, x1: number, z1: number): [number, number][] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const white = () => (b.tag = [EK.paint, 1, 0, 0]);

  // The plaza's granite, a hand's breadth above the pier's paving.
  b.tag = [EK.paving, 0, 0, 0];
  b.aabb(-ROOF_X, -0.6, -12.5, ROOF_X, 0.06, 12.5, [3]);

  // The legs: two A-frames of white tubes from the axle's bearings to concrete feet.
  for (const sz of [1, -1]) {
    const head: V3 = [0, EYE.hub, sz * 4.3];
    for (const sx of [1, -1]) {
      const foot: V3 = [sx * 22, 0.7, sz * 7.6];
      white();
      b.tube(foot, head, 0.74, low ? 8 : 20, { rb: 0.62 });
      if (!low) {
        // Flanged joints between the leg's lengths.
        for (const t of [0.3, 0.62]) {
          const r = 0.74 + (0.62 - 0.74) * t + 0.07;
          b.tube(lerp3(foot, head, t - 0.006), lerp3(foot, head, t + 0.006), r, 20, { caps: true });
        }
      }
      b.tag = [EK.concrete, 0, 0, 0];
      b.aabb(foot[0] - 1.2, 0, foot[2] - 1.2, foot[0] + 1.2, 0.72, foot[2] + 1.2, [3]);
      blocks.push(rect(foot[0] - 1.3, foot[2] - 1.3, foot[0] + 1.3, foot[2] + 1.3));
    }
    // The bearing's housing where the A-frame's legs meet.
    b.tag = [EK.steel, 0, 0, 0];
    b.tube([0, EYE.hub, sz * 3.72], [0, EYE.hub, sz * 4.95], 1.08, low ? 10 : 24, { caps: true });
  }
  // The axle, seen between the hub and its discs.
  b.tag = [EK.steel, 0, 0, 0];
  b.tube([0, EYE.hub, -5.5], [0, EYE.hub, 5.5], 0.66, low ? 8 : 16);

  // The decks either side of the cabins' path, on the station's white rooms.
  for (const sz of [1, -1]) {
    const z0 = sz > 0 ? DECK_IN : -DECK_OUT;
    const z1 = sz > 0 ? DECK_OUT : -DECK_IN;
    white();
    b.aabb(-DECK_X, 0, z0, DECK_X, DECK - 0.12, z1, [2, 3]);
    b.tag = [EK.deck, 0, 0, 0];
    b.aabb(-DECK_X - 0.05, DECK - 0.12, z0 - (sz < 0 ? 0.05 : 0), DECK_X + 0.05, DECK, z1 + (sz > 0 ? 0.05 : 0), [3]);
    // The rooms' dark glass on the outside.
    b.tag = [EK.shopGlass, 0, 0, 0];
    const zf = sz * (DECK_OUT + 0.02);
    for (const [xa, xb] of [[-6.6, -1.2], [1.2, 6.6]]) {
      b.face([[xa, 0.25, zf], [xb, 0.25, zf], [xb, DECK - 0.45, zf], [xa, DECK - 0.45, zf]], [0, 0, sz]);
    }
    // Stairs down from both ends.
    for (const sx of [1, -1]) {
      b.tag = [EK.deck, 1, 0, 0];
      if (low) {
        const xa = sx * DECK_X;
        const xb = sx * (DECK_X + STEPS * TREAD);
        b.face([[xa, DECK, z0], [xb, 0.15, z0], [xb, 0.15, z1], [xa, DECK, z1]], [sx * 0.4, 1, 0]);
        white();
        for (const z of [z0, z1]) b.face([[xa, 0, z], [xb, 0, z], [xb, 0.15, z], [xa, DECK, z]], [0, 0, z === z0 ? -1 : 1]);
      } else {
        const rise = DECK / (STEPS + 1);
        for (let j = 0; j < STEPS; j++) {
          const xa = sx * (DECK_X + j * TREAD);
          const xb = sx * (DECK_X + (j + 1) * TREAD);
          b.aabb(Math.min(xa, xb), 0, z0, Math.max(xa, xb), DECK - rise * (j + 1), z1, [3]);
        }
      }
    }
    blocks.push(rect(-DECK_X - STEPS * TREAD - 0.2, Math.min(z0, z1) - 0.1, DECK_X + STEPS * TREAD + 0.2, Math.max(z0, z1) + 0.1));
    if (!low) {
      // White railings along the deck's outer edge and down the stairs.
      white();
      const ze = sz * (DECK_OUT - 0.08);
      const rail = (a: V3, c: V3) => b.tube(a, c, 0.035, 6);
      for (let x = -DECK_X; x <= DECK_X + 1e-6; x += 1.6) b.tube([x, DECK, ze], [x, DECK + 1.1, ze], 0.03, 5);
      rail([-DECK_X, DECK + 1.1, ze], [DECK_X, DECK + 1.1, ze]);
      rail([-DECK_X, DECK + 0.55, ze], [DECK_X, DECK + 0.55, ze]);
      for (const sx of [1, -1]) {
        const xa = sx * DECK_X;
        const xb = sx * (DECK_X + STEPS * TREAD);
        rail([xa, DECK + 1.0, ze], [xb, 1.0, ze]);
        rail([xa, DECK + 0.5, ze], [xb, 0.5, ze]);
        for (let j = 1; j <= 3; j++) {
          const f = j / 4;
          const x = xa + (xb - xa) * f;
          const y = DECK * (1 - f);
          b.tube([x, y, ze], [x, y + 1.0, ze], 0.03, 5);
        }
      }
    }
  }
  // The operator's booth on the city-side deck.
  white();
  b.aabb(5.0, DECK, 3.0, 7.7, DECK + 2.35, 5.9, [3]);
  b.tag = [EK.shopGlass, 0, 0, 0];
  b.face([[5.3, DECK + 0.9, 5.92], [7.4, DECK + 0.9, 5.92], [7.4, DECK + 2.0, 5.92], [5.3, DECK + 2.0, 5.92]], [0, 0, 1]);
  b.face([[4.98, DECK + 0.9, 3.3], [4.98, DECK + 0.9, 5.6], [4.98, DECK + 2.0, 5.6], [4.98, DECK + 2.0, 3.3]], [-1, 0, 0]);
  b.face([[7.72, DECK + 0.9, 3.3], [7.72, DECK + 0.9, 5.6], [7.72, DECK + 2.0, 5.6], [7.72, DECK + 2.0, 3.3]], [1, 0, 0]);
  white();
  b.aabb(4.8, DECK + 2.35, 2.8, 7.9, DECK + 2.5, 6.1);

  // The membrane roof: a ribbon either side of the wheel, vaulted between arched ribs.
  const nu = low ? 30 : 96;
  const nv = low ? 3 : 8;
  for (const s of [1, -1]) {
    const at = (i: number, j: number, dy = 0): V3 => {
      const x = -ROOF_X + (2 * ROOF_X * i) / nu;
      const w = j / nv;
      return [x, roofY(x, w) + dy, roofZ(s, x, w)];
    };
    b.surface(nu, nv, (i, j) => at(i, j), [0, 1, 0], () => [EK.membrane, 0, 0, 0]);
    b.surface(nu, nv, (i, j) => at(i, j, -0.06), [0, -1, 0], () => [EK.membrane, 1, 0, 0]);
    white();
    const edge = (w: number): V3[] => Array.from({ length: (low ? 15 : 42) + 1 }, (_, i) => {
      const x = -ROOF_X + (2 * ROOF_X * i) / (low ? 15 : 42);
      return [x, roofY(x, w) - 0.05, roofZ(s, x, w)];
    });
    // The edge beams, lined with warm LEDs.
    b.tag = [EK.paint, 2, 0.3, 0.08];
    for (const w of [0, 1]) {
      const pts = edge(w);
      for (let i = 0; i + 1 < pts.length; i++) b.tube(pts[i], pts[i + 1], 0.08, low ? 3 : 6);
    }
    white();
    if (!low) {
      // The ribs under the membrane.
      for (let x = -27; x <= 27 + 1e-6; x += 4.5) {
        const pts = Array.from({ length: 7 }, (_, j): V3 => [x, roofY(x, j / 6) - 0.12, roofZ(s, x, j / 6)]);
        for (let j = 0; j + 1 < pts.length; j++) b.tube(pts[j], pts[j + 1], 0.09, 6);
      }
    }
    // Crossed struts under the edges: under the outer one all along, under the inner one past the decks.
    for (const [w, xs] of [[1, [-22.5, -13.5, -4.5, 4.5, 13.5, 22.5]], [0, [-22.5, -13.5, 13.5, 22.5]]] as const) {
      for (const x of xs) {
        for (const d of [1, -1]) {
          const top: V3 = [x + d * 2.2, roofY(x + d * 2.2, w) - 0.1, roofZ(s, x + d * 2.2, w)];
          const foot: V3 = [x - d * 2.2, 0.06, top[2] + s * (w ? 0.9 : -0.2)];
          b.tube(foot, top, 0.13, low ? 4 : 8);
        }
      }
    }
  }

  if (!low) {
    // The fence round the station, open where the stairs come down.
    white();
    const fence = (a: [number, number], c: [number, number]) => {
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const n = Math.max(Math.round(len / 2), 1);
      for (let i = 0; i <= n; i++) {
        const x = a[0] + ((c[0] - a[0]) * i) / n;
        const z = a[1] + ((c[1] - a[1]) * i) / n;
        b.tube([x, 0.06, z], [x, 1.1, z], 0.035, 5);
      }
      for (const y of [0.2, 1.05]) b.tube([a[0], y, a[1]], [c[0], y, c[1]], 0.03, 5);
    };
    for (const sz of [1, -1]) {
      fence([-15, sz * 11], [15, sz * 11]);
      for (const sx of [1, -1]) {
        fence([sx * 15, sz * 11], [sx * 15, sz * DECK_OUT + sz * 0.6]);
        fence([sx * 15, sz * (DECK_IN - 0.4)], [sx * 15, 0]);
      }
    }
  }
  // The ticket office on the plaza, toward the city.
  white();
  b.aabb(-21, 0, 9.2, -17.8, 2.9, 11.6, [3]);
  b.tag = [EK.shopGlass, 0, 0, 0];
  b.face([[-20.7, 0.9, 11.62], [-18.1, 0.9, 11.62], [-18.1, 2.3, 11.62], [-20.7, 2.3, 11.62]], [0, 0, 1]);
  white();
  b.aabb(-21.3, 2.9, 8.9, -17.5, 3.08, 12.0);
  blocks.push(rect(-21.1, 9.1, -17.7, 11.7));
  return { blocks };
}
