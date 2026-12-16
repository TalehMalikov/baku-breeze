/**
 * Building blocks of Shirvan architecture for the Palace of the Shirvanshahs:
 * portals (pishtaq) with pointed niches, domes on drums, and a minaret.
 */
import { MeshBuilder, normalize, pointedArch, type Arch, type ProfilePoint, type V2, type V3 } from './meshBuilder';

/**
 * A portal standing out from a wall: a tall stone frame with a raised border,
 * a pointed niche with a fringe of small corbels (a simple muqarnas) under its
 * vault, and a door at the back. `at` is the middle of its base on the wall
 * face and `n` points out of the wall.
 */
export function portal(
  b: MeshBuilder,
  holes: MeshBuilder,
  at: V2,
  n: V2,
  base: number,
  opts: { width: number; height: number; depth?: number; nicheDepth?: number; through?: boolean },
): void {
  const W = opts.width;
  const H = opts.height;
  const D = opts.depth ?? 0.7; // how far the frame stands out
  const ND = opts.nicheDepth ?? 1.1;
  const t: V2 = [-n[1], n[0]];
  const p = (u: number, d: number): V2 => [at[0] + t[0] * u + n[0] * d, at[1] + t[1] * u + n[1] * d];
  const N3: V3 = [n[0], 0, n[1]];
  const T3: V3 = [t[0], 0, t[1]];
  const top = base + H;
  const bottom = base - 0.6;

  // The niche: a pointed arch most of the frame's height.
  const nw = W * 0.62;
  const rise = nw * 0.62;
  const spring = H * 0.86 - rise - 0.6;
  const arch: Arch = { u0: (W - nw) / 2, u1: (W + nw) / 2, spring: spring + 0.6, rise };
  // Front face with the niche cut out, sides and top of the frame.
  b.archedWall(p(-W / 2, D), p(W / 2, D), bottom, top, top, [arch], N3);
  const side = (u: number, facing: V3) => {
    const [ax, az] = p(u, -0.3);
    const [bx, bz] = p(u, D);
    b.face([[ax, bottom, az], [bx, bottom, bz], [bx, top, bz], [ax, top, az]], facing, [[0, bottom], [D + 0.3, bottom], [D + 0.3, top], [0, top]]);
  };
  side(-W / 2, [-t[0], 0, -t[1]]);
  side(W / 2, T3);
  {
    const [ax, az] = p(-W / 2, -0.3);
    const [bx, bz] = p(W / 2, -0.3);
    const [cx, cz] = p(W / 2, D);
    const [dx, dz] = p(-W / 2, D);
    b.face([[ax, top, az], [bx, top, bz], [cx, top, cz], [dx, top, dz]], [0, 1, 0], [[ax, az], [bx, bz], [cx, cz], [dx, dz]]);
  }
  // Raised border around the frame's face.
  const border = 0.3;
  const proud = 0.09;
  const strip = (u0: number, u1: number, y0: number, y1: number) => {
    const q = (u: number, d: number, y: number): V3 => {
      const [x, z] = p(u, d);
      return [x, y, z];
    };
    b.face([q(u0, D + proud, y0), q(u1, D + proud, y0), q(u1, D + proud, y1), q(u0, D + proud, y1)], N3, [[u0, y0], [u1, y0], [u1, y1], [u0, y1]]);
    b.face([q(u0, D, y1), q(u1, D, y1), q(u1, D + proud, y1), q(u0, D + proud, y1)], [0, 1, 0], [[u0, 0], [u1, 0], [u1, proud], [u0, proud]]);
    b.face([q(u0, D, y0), q(u0, D + proud, y0), q(u0, D + proud, y1), q(u0, D, y1)], [-t[0], 0, -t[1]], [[0, y0], [proud, y0], [proud, y1], [0, y1]]);
    b.face([q(u1, D, y0), q(u1, D + proud, y0), q(u1, D + proud, y1), q(u1, D, y1)], T3, [[0, y0], [proud, y0], [proud, y1], [0, y1]]);
  };
  strip(-W / 2 + 0.15, -W / 2 + 0.15 + border, base, top - 0.15);
  strip(W / 2 - 0.15 - border, W / 2 - 0.15, base, top - 0.15);
  strip(-W / 2 + 0.15, W / 2 - 0.15, top - 0.15 - border, top - 0.15);
  // An inscription band across the frame above the niche.
  const bandY = bottom + arch.spring + rise + 0.35;
  if (bandY + 0.5 < top - 0.5) strip(-W / 2 + 0.6, W / 2 - 0.6, bandY, bandY + 0.45);

  // Inside the niche: jambs and vault, then the back wall with the door.
  const front0 = p(-W / 2, D);
  const front1 = p(W / 2, D);
  const back0 = p(-W / 2, D - ND);
  const back1 = p(W / 2, D - ND);
  b.archPassage(front0, front1, back0, back1, bottom, arch);
  const backArch: V2[] = pointedArch(nw, rise, 14).map(([u, v]) => [W / 2 + u, bottom + arch.spring + v]);
  const q3 = (u: number, y: number, d: number): V3 => {
    const [x, z] = p(u - W / 2, d);
    return [x, y, z];
  };
  // Muqarnas: two rows of small corbels stepping out under the vault.
  const y0 = bottom + arch.spring;
  for (let row = 0; row < 2; row++) {
    const count = 5 - row;
    const cw = nw / (count * 1.4);
    for (let i = 0; i < count; i++) {
      const u = arch.u0 + nw * ((i + 0.5) / count) - W / 2;
      const d = D - ND + 0.12 + row * 0.22;
      const [x, z] = p(u, d);
      b.box(x, z, y0 - 0.55 - row * 0.45, y0 - 0.2 - row * 0.45, cw, 0.24 + row * 0.1, Math.atan2(t[1], t[0]));
    }
  }
  if (opts.through) return; // a gateway: the passage continues through the wall behind
  // Back wall: fan from the bottom middle across the niche outline.
  const outline: V3[] = [q3(arch.u0, base - 0.05, D - ND), ...backArch.map(([u, y]) => q3(u, y, D - ND)), q3(arch.u1, base - 0.05, D - ND)];
  b.face([q3(W / 2, base - 0.05, D - ND), ...outline], N3, [[W / 2, base], ...outline.map((pt, i): V2 => [i, pt[1]])]);
  // Door: a smaller pointed arch, dark.
  const dw = Math.min(nw * 0.42, 2.2);
  const dh = Math.min(H * 0.32, 3.4);
  const doorArch = pointedArch(dw, dw * 0.6, 12).map(([u, v]): V3 => q3(W / 2 + u, base + dh - dw * 0.6 + v, D - ND + 0.02));
  const doorOutline: V3[] = [q3(W / 2 - dw / 2, base, D - ND + 0.02), ...doorArch, q3(W / 2 + dw / 2, base, D - ND + 0.02)];
  holes.face([q3(W / 2, base, D - ND + 0.02), ...doorOutline], N3, [[0, 0], ...doorOutline.map((_, i): V2 => [i, 0])]);
}

/**
 * A dome on an optional polygonal drum, with a cornice where they meet and a
 * small finial on top. `pointed` > 0 sharpens the profile (Shirvan domes rise
 * to a gentle point); `faceted` gives flat facets (`sides` of them).
 */
export function dome(
  b: MeshBuilder,
  cx: number,
  cz: number,
  base: number,
  opts: { radius: number; rise: number; drumHeight?: number; drumSides?: number; faceted?: boolean; sides?: number; phase?: number; finial?: boolean },
): number {
  const R = opts.radius;
  const phase = opts.phase ?? 0;
  let y = base;
  if (opts.drumHeight) {
    const sides = opts.drumSides ?? 8;
    // Drum radius at the corners so the dome sits inside the flats.
    const rc = (R + 0.15) / Math.cos(Math.PI / sides);
    b.lathe(cx, cz, [{ r: rc, y }, { r: rc, y: y + opts.drumHeight }], sides, { faceted: true, phase });
    y += opts.drumHeight;
    b.lathe(cx, cz, [{ r: rc, y }, { r: rc + 0.14, y: y + 0.05 }], sides, { faceted: true, phase });
    b.lathe(cx, cz, [{ r: rc + 0.14, y: y + 0.05 }, { r: rc + 0.14, y: y + 0.28 }], sides, { faceted: true, phase });
    b.lathe(cx, cz, [{ r: rc + 0.14, y: y + 0.28 }, { r: R, y: y + 0.3 }], sides, { faceted: true, phase });
    y += 0.3;
  }
  // Profile: right half of a pointed arch, from the springing up to the apex.
  const arch = pointedArch(2 * R, opts.rise, 24);
  const half = arch.slice(Math.floor(arch.length / 2));
  const profile: ProfilePoint[] = half.reverse().map(([u, v]) => ({ r: Math.max(u, 0), y: y + v }));
  profile[profile.length - 1].r = 0;
  const segs = opts.faceted ? (opts.sides ?? 8) : 40;
  b.lathe(cx, cz, profile, segs, { faceted: opts.faceted, phase });
  const apex = y + opts.rise;
  if (opts.finial !== false) {
    b.lathe(cx, cz, [{ r: 0.12, y: apex - 0.1 }, { r: 0.12, y: apex + 0.35 }, { r: 0.2, y: apex + 0.45 }, { r: 0, y: apex + 0.8 }], 8);
  }
  return apex;
}

/**
 * A minaret: square base up to the roof, an octagonal collar, a round shaft
 * with an inscription band, a corbelled (muqarnas) balcony, a thinner upper
 * shaft and a conical cap. Returns its top.
 */
export function minaret(b: MeshBuilder, holes: MeshBuilder, cx: number, cz: number, ground: number, roof: number, height: number): number {
  const top = ground + height;
  const square = 1.55;
  b.box(cx, cz, ground - 0.5, roof + 0.4, square * 2, square * 2);
  // Octagonal collar above the roof.
  b.lathe(cx, cz, [{ r: square * 1.05, y: roof + 0.4 }, { r: square * 0.95, y: roof + 1.3 }], 8, { faceted: true, phase: Math.PI / 8 });
  b.lathe(cx, cz, [{ r: square * 0.95, y: roof + 1.3 }, { r: 1.25, y: roof + 1.35 }], 8, { faceted: true, phase: Math.PI / 8 });
  const shaftR = 1.22;
  const balcony = top - 5.4;
  const band = balcony - 1.9;
  b.lathe(cx, cz, [{ r: shaftR, y: roof + 1.35 }, { r: shaftR * 0.94, y: band }], 32);
  // Inscription band: a slightly proud ring.
  b.lathe(cx, cz, [{ r: shaftR * 0.94, y: band }, { r: shaftR * 0.94 + 0.07, y: band + 0.03 }], 32);
  b.lathe(cx, cz, [{ r: shaftR * 0.94 + 0.07, y: band + 0.03 }, { r: shaftR * 0.94 + 0.07, y: band + 0.75 }], 32);
  b.lathe(cx, cz, [{ r: shaftR * 0.94 + 0.07, y: band + 0.75 }, { r: shaftR * 0.92, y: band + 0.78 }], 32);
  // Muqarnas corbel: stepped rings growing out to carry the balcony.
  let r = shaftR * 0.92;
  let y = band + 0.78;
  const steps = 5;
  for (let i = 0; i < steps; i++) {
    const r2 = r + 0.16;
    const y2 = y + (balcony - band - 0.78) / steps;
    b.lathe(cx, cz, [{ r, y }, { r: r2, y: y + 0.04 }], 24, { faceted: true, phase: (i % 2) * (Math.PI / 24) });
    b.lathe(cx, cz, [{ r: r2, y: y + 0.04 }, { r: r2, y: y2 }], 24, { faceted: true, phase: (i % 2) * (Math.PI / 24) });
    r = r2;
    y = y2;
  }
  // Balcony floor edge and its parapet.
  b.lathe(cx, cz, [{ r, y }, { r: r + 0.05, y }, { r: r + 0.05, y: y + 0.18 }], 32);
  const rail = r;
  b.lathe(cx, cz, [{ r: rail, y: y + 0.18 }, { r: rail, y: y + 1.0 }, { r: rail - 0.12, y: y + 1.0 }, { r: rail - 0.12, y: y + 0.18 }], 32);
  b.lathe(cx, cz, [{ r: rail - 0.12, y: y + 0.18 }, { r: 0.85, y: y + 0.18 }], 32);
  // Upper shaft with a small doorway onto the balcony.
  const upperR = 0.85;
  const capBase = top - 1.9;
  b.lathe(cx, cz, [{ r: upperR, y: y + 0.18 }, { r: upperR, y: capBase }], 24);
  const dir: V2 = [Math.SQRT1_2, -Math.SQRT1_2];
  const dpx = cx + dir[0] * (upperR + 0.01);
  const dpz = cz + dir[1] * (upperR + 0.01);
  const tx = -dir[1];
  const tz = dir[0];
  holes.face(
    [[dpx - tx * 0.3, y + 0.2, dpz - tz * 0.3], [dpx + tx * 0.3, y + 0.2, dpz + tz * 0.3], [dpx + tx * 0.3, y + 1.8, dpz + tz * 0.3], [dpx - tx * 0.3, y + 1.8, dpz - tz * 0.3]],
    normalize([dir[0], 0, dir[1]]),
    [[0, 0], [1, 0], [1, 1], [0, 1]],
  );
  // Cornice and conical cap.
  b.lathe(cx, cz, [{ r: upperR, y: capBase }, { r: upperR + 0.14, y: capBase + 0.05 }, { r: upperR + 0.14, y: capBase + 0.25 }], 24);
  b.lathe(cx, cz, [{ r: upperR + 0.14, y: capBase + 0.25 }, { r: upperR * 0.55, y: capBase + 1.0 }, { r: 0, y: top }], 16);
  b.lathe(cx, cz, [{ r: 0.06, y: top - 0.05 }, { r: 0.06, y: top + 0.5 }, { r: 0, y: top + 0.6 }], 6);
  return top;
}
