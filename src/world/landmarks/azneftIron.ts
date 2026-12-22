import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, type MeshStandardMaterial } from 'three';
import { ironMaterial } from './academyIron';
import type { MeshBuilder, V3 } from './meshBuilder';

/**
 * The Azneft pavilion's wrought iron, after photos: double gates of dense
 * scrollwork in its arches (S- and C-scrolls between flat bars, a band of
 * small scrolls along the top, bars along the foot), and lower screens of the
 * same work over the stone sills of the other arches. Drawn in code as an
 * alpha atlas of four tiles, laid out as the Academy's so the same shader
 * program draws it (academyIron.ts).
 */

/** Atlas tiles (the tag's y) and the meters each spans [across, tall]: each tile is drawn in meters, so its bars are even. */
export const AZ_IRON = {
  gate: 0, // one gate leaf
  screen: 1, // a low screen over a sill
  tall: 2, // a fixed screen the height of the gates
  rail: 3, // plain bars between rails (stair tops)
} as const;
export const AZ_IRON_TILE: [number, number][] = [
  [1.1, 2.15],
  [1.1, 0.95],
  [1.1, 2.15],
  [0.6, 0.9],
];

const S = 256;
const BAR = 0.026;

/** A spiral scroll from (x, y) turning `turns` times, from radius r0 inward, starting at angle a0, turning `dir` (1 ccw). */
function scroll(g: CanvasRenderingContext2D, x: number, y: number, r0: number, a0: number, turns: number, dir: number): void {
  g.beginPath();
  const n = Math.ceil(turns * 40);
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * turns * Math.PI * 2;
    const r = r0 * Math.exp(-0.32 * t);
    const a = a0 + dir * t;
    const px = x + r * Math.cos(a);
    const py = y + r * Math.sin(a);
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
}

/** An S of two scrolls between (x0, y0) and (x1, y1), mirrored or not. */
function sScroll(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, r: number): void {
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  g.beginPath();
  g.moveTo(x0, y0);
  g.bezierCurveTo(x0 + (mx - x0) * 0.2, my, x1 - (x1 - mx) * 0.2, my, x1, y1);
  g.stroke();
  const up = y1 > y0 ? 1 : -1;
  scroll(g, x0 + r * 0.9, y0, r, Math.PI, 1.3, -up);
  scroll(g, x1 - r * 0.9, y1, r, 0, 1.3, -up);
}

function line(g: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}

/** One tile, drawn in meters with y up from its foot. */
function tile(g: CanvasRenderingContext2D, k: number, draw: (w: number, h: number) => void): void {
  const [w, h] = AZ_IRON_TILE[k];
  g.save();
  g.translate(k * S, S);
  g.scale(S / w, -S / h);
  g.lineWidth = BAR;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.strokeStyle = '#fff';
  draw(w, h);
  g.restore();
}

/** The gate leaf's (and the tall screen's) work. */
function leaf(g: CanvasRenderingContext2D, w: number, h: number, variant: number): void {
  const m = 0.03;
  g.lineWidth = BAR * 1.6;
  g.strokeRect(m, m, w - 2 * m, h - 2 * m);
  // Rails at the foot and under the top band.
  line(g, m, 0.3, w - m, 0.3);
  line(g, m, h - 0.32, w - m, h - 0.32);
  g.lineWidth = BAR;
  // Bars along the foot.
  for (let x = 0.11; x < w - 0.05; x += 0.11) line(g, x, m, x, 0.3);
  // A band of small C-scrolls along the top, back to back.
  for (let x = 0.14; x < w - 0.1; x += 0.27) {
    scroll(g, x, h - 0.18, 0.08, -Math.PI / 2, 1.1, 1);
    scroll(g, x + 0.13, h - 0.18, 0.08, -Math.PI / 2, 1.1, -1);
  }
  // The field: a bar up the middle, S-scrolls either side climbing it, a ring medallion.
  const cx = w / 2;
  line(g, cx, 0.3, cx, h - 0.32);
  const top = h - 0.32;
  const rows = 4;
  const step = (top - 0.3) / rows;
  for (let i = 0; i < rows; i++) {
    const y = 0.3 + step * (i + 0.5);
    for (const s of [-1, 1]) {
      const x0 = cx + s * 0.04;
      const x1 = cx + s * (w / 2 - m - 0.06);
      sScroll(g, x0, y - step * 0.32, x1, y + step * 0.32, 0.09);
      // Leaves of small scrolls in the corners.
      scroll(g, cx + s * (w / 4), y + step * (variant ? 0.38 : -0.38), 0.06, s > 0 ? 0 : Math.PI, 1.0, s);
    }
  }
  g.beginPath();
  g.ellipse(cx, 0.3 + step * 2, 0.17, 0.24, 0, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.ellipse(cx, 0.3 + step * 2, 0.09, 0.13, 0, 0, Math.PI * 2);
  g.stroke();
}

function atlas(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = S * 4;
  canvas.height = S;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, S * 4, S);
  tile(g, AZ_IRON.gate, (w, h) => leaf(g, w, h, 0));
  tile(g, AZ_IRON.tall, (w, h) => leaf(g, w, h, 1));
  tile(g, AZ_IRON.screen, (w, h) => {
    const m = 0.03;
    g.lineWidth = BAR * 1.6;
    g.strokeRect(m, m, w - 2 * m, h - 2 * m);
    g.lineWidth = BAR;
    const cx = w / 2;
    line(g, cx, m, cx, h - m);
    for (const s of [-1, 1]) {
      sScroll(g, cx + s * 0.04, h * 0.25, cx + s * (w / 2 - 0.1), h * 0.75, 0.1);
      sScroll(g, cx + s * 0.04, h * 0.78, cx + s * (w / 2 - 0.1), h * 0.22, 0.08);
    }
    g.beginPath();
    g.arc(cx, h / 2, 0.08, 0, Math.PI * 2);
    g.stroke();
  });
  tile(g, AZ_IRON.rail, (w, h) => {
    g.lineWidth = BAR * 1.6;
    line(g, 0, 0.04, w, 0.04);
    line(g, 0, h - 0.04, w, h - 0.04);
    g.lineWidth = BAR;
    for (let x = 0.06; x < w; x += 0.12) line(g, x, 0.04, x, h - 0.04);
  });
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = NoColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

let shared: MeshStandardMaterial | null = null;

/** The pavilion's iron (shared): the Academy's shader with this atlas. */
export function azneftIron(): MeshStandardMaterial {
  return (shared ??= ironMaterial(atlas(), 'azneft-iron'));
}

/** A pierced panel standing from a to b (bottom points, y ignored), from y0 to y1, of `kind`, whole tiles stretched to fit. */
export function azIronPanel(mb: MeshBuilder, a: V3, b: V3, y0: number, y1: number, kind: number): void {
  const [tw] = AZ_IRON_TILE[kind];
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
  if (len < 1e-4) return;
  const n = Math.max(1, Math.round(len / tw));
  const h = y1 - y0;
  mb.tag = [1, kind, len / n, h];
  const nx = (b[2] - a[2]) / len;
  const nz = -(b[0] - a[0]) / len;
  mb.face([[a[0], y0, a[2]], [b[0], y0, b[2]], [b[0], y1, b[2]], [a[0], y1, a[2]]], [nx, 0, nz], [[0, 0], [len, 0], [len, h], [0, h]]);
}
