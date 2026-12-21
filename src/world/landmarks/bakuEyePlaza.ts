import { basis, EyeBuilder, norm, type V3 } from './bakuEyeKit';
import { EK, SPIN } from './bakuEyeMaterial';

/**
 * The plaza's tulip lamps: white poles that branch into curving stems, each
 * ending in a spray of bullet-shaped shades, every lamp in one color, red,
 * yellow or green, lined up either side of the plaza on the city side of the
 * wheel, as in photos on Wikimedia Commons. The shades glow after dark.
 */

/** Where the lamps stand, in the wheel's frame (x along the wheel, z toward the city), and their colors (0 red, 1 yellow, 2 green). */
const LAMPS: [number, number, number][] = [];
for (const [i, z] of [17, 27, 37, 47, 57].entries()) {
  LAMPS.push([-25, z, (i + 1) % 3], [25, z, (i + 2) % 3]);
}

/** A cubic Bézier's point at t. */
function bez(p: V3[], t: number): V3 {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1, 2].map((k) => w[0] * p[0][k] + w[1] * p[1][k] + w[2] * p[2][k] + w[3] * p[3][k]) as V3;
}

/** A shade: a bullet `len` long, its open end (lit inside) at `base`, its round top along `dir`. */
function bud(b: EyeBuilder, base: V3, dir: V3, color: number): void {
  const len = 0.5;
  const rad = 0.15;
  const d = norm(dir);
  const [u, v] = basis(d);
  const around = 7;
  const along = 4;
  b.surface(
    along,
    around,
    (i, j) => {
      const t = i / along;
      const r = rad * Math.sqrt(Math.max(1 - t ** 3, 0));
      const a = (j / around) * Math.PI * 2;
      const ca = Math.cos(a) * r;
      const sa = Math.sin(a) * r;
      return [base[0] + d[0] * t * len + u[0] * ca + v[0] * sa, base[1] + d[1] * t * len + u[1] * ca + v[1] * sa, base[2] + d[2] * t * len + u[2] * ca + v[2] * sa];
    },
    // Its front faces out from the axis: at the first point that is along u.
    u,
    () => [EK.tulip, color, 0, 0],
  );
  const lens: V3[] = [];
  for (let j = 0; j < around; j++) {
    const a = -(j / around) * Math.PI * 2;
    lens.push([base[0] + u[0] * Math.cos(a) * rad * 0.9 + v[0] * Math.sin(a) * rad * 0.9 + d[0] * 0.03, base[1] + u[1] * Math.cos(a) * rad * 0.9 + v[1] * Math.sin(a) * rad * 0.9 + d[1] * 0.03, base[2] + u[2] * Math.cos(a) * rad * 0.9 + v[2] * Math.sin(a) * rad * 0.9 + d[2] * 0.03]);
  }
  b.tag = [EK.tulip, color, 1, 0];
  b.face(lens, [-d[0], -d[1], -d[2]]);
}

/** Builds the lamps; returns their poles' outlines (x, z) for walking round. */
export function buildTulipLamps(b: EyeBuilder): [number, number][][] {
  b.spin = [SPIN.still, 0, 0];
  const blocks: [number, number][][] = [];
  LAMPS.forEach(([x, z, color], n) => {
    const yaw = n * 2.4 + 0.5;
    const split = 4.6 + (n % 3) * 0.3;
    b.tag = [EK.paint, 1, 0.2, 0.13];
    b.tube([x, 0, z], [x, split, z], 0.13, 8, { rb: 0.1 });
    b.tube([x, 0, z], [x, 0.5, z], 0.2, 8, { caps: true });
    blocks.push([[x - 0.4, z - 0.4], [x + 0.4, z - 0.4], [x + 0.4, z + 0.4], [x - 0.4, z + 0.4]]);
    // Three stems curving out from the top of the pole, each with a spray of shades at its end.
    for (let k = 0; k < 3; k++) {
      const az = yaw + k * 2.1 + ((n * 7 + k * 3) % 5) * 0.12;
      const out: V3 = [Math.cos(az), 0, Math.sin(az)];
      const reach = 1.7 + ((n + k) % 3) * 0.55;
      const top = 7.4 + ((n * 5 + k * 2) % 4) * 0.55;
      const p0: V3 = [x, split - 0.2, z];
      const ctrl: V3[] = [
        p0,
        [x + out[0] * 0.2, split + (top - split) * 0.7, z + out[2] * 0.2],
        [x + out[0] * reach * 0.7, top + 0.5, z + out[2] * reach * 0.7],
        [x + out[0] * reach, top - 0.15, z + out[2] * reach],
      ];
      const segs = 7;
      b.tag = [EK.paint, 1, 0.15, 0.065];
      for (let i = 0; i < segs; i++) b.tube(bez(ctrl, i / segs), bez(ctrl, (i + 1) / segs), 0.065, 5);
      // Shades: one at the stem's tip, two on twigs from near its end, one from its middle.
      const end = ctrl[3];
      const side: V3 = [-out[2], 0, out[0]];
      b.tag = [EK.paint, 1, 0.1, 0.035];
      const twigs: [V3, V3][] = [
        [end, [out[0] * 0.25, 0.75, out[2] * 0.25]],
        [bez(ctrl, 0.86), [side[0] * 0.8 + out[0] * 0.3, 0.45, side[2] * 0.8 + out[2] * 0.3]],
        [bez(ctrl, 0.8), [-side[0] * 0.8 + out[0] * 0.3, 0.35, -side[2] * 0.8 + out[2] * 0.3]],
        [bez(ctrl, 0.5), [out[0] * 0.9, -0.2, out[2] * 0.9]],
      ];
      for (const [from, dir] of twigs) {
        const d = norm(dir);
        const tipAt: V3 = [from[0] + d[0] * 0.3, from[1] + d[1] * 0.3, from[2] + d[2] * 0.3];
        b.tag = [EK.paint, 1, 0.1, 0.035];
        b.tube(from, tipAt, 0.035, 4);
        // The shade hangs open-end down from the twig: its top points up and out.
        const up = norm([d[0] * 0.5, 1, d[2] * 0.5]);
        bud(b, [tipAt[0] - up[0] * 0.4, tipAt[1] - up[1] * 0.4, tipAt[2] - up[2] * 0.4], up, color);
      }
    }
  });
  return blocks;
}

/** The plaza the lamps stand on, in the wheel's frame (x0, z0, x1, z1), clear of the promenade's own furniture. */
export const PLAZA_LAMP_ROWS: [number, number, number, number][] = [
  [-26.5, 15, -23.5, 59],
  [23.5, 15, 26.5, 59],
];
