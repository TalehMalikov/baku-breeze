import { CanvasTexture, SRGBColorSpace } from 'three';
import { QUALITY } from '../../render/quality';
import { rng } from '../treeCrowns';

/**
 * The fir boughs the big trees are built from, painted once in code: a stem
 * with side twigs angled toward its tip, every twig and the stem thick with
 * short flat needles, dark green with lighter new growth at the tips, as on
 * the dense PE-needle branches of a city's tree. Two variants side by side:
 * a full bough (left half) and a looser spray (right half), each running
 * from its base (u 0) to its tip (u 0.5 of the atlas width).
 */

const W = 1024; // two tiles of 512 x 512
const T = 512;

type Ctx = CanvasRenderingContext2D;

function needles(g: Ctx, ax: number, ay: number, dx: number, dy: number, len: number, spread: number, rand: () => number, size: number, tipLight: number): void {
  // Along a twig from (ax, ay) in unit direction (dx, dy), `len` px: needles both sides, angled forward.
  const step = 1.0 * size;
  for (let s = 0; s < len; s += step) {
    const t = s / len;
    const x = ax + dx * s;
    const y = ay + dy * s;
    const nl = size * (9 + 4 * rand()) * (1 - 0.4 * t);
    for (const side of [-1, 1]) {
      const a = side * (spread + (rand() - 0.5) * 0.35);
      const c = Math.cos(a);
      const sn = Math.sin(a);
      // Rotate the twig's direction by a (forward-leaning needles).
      const nx = dx * c - dy * sn;
      const ny = dx * sn + dy * c;
      const light = Math.min(1, t * tipLight * 0.8 + rand() * 0.22);
      const r = 15 + 30 * light + rand() * 8;
      const gr = 34 + 50 * light + rand() * 12;
      const b = 22 + 22 * light + rand() * 8;
      g.strokeStyle = `rgb(${r | 0},${gr | 0},${b | 0})`;
      g.lineWidth = size * (1.05 + rand() * 0.45);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + nx * nl, y + ny * nl);
      g.stroke();
    }
    // Needles lying along the top of the twig, so it doesn't show a bare midrib.
    if (rand() < 0.5) {
      const a = (rand() - 0.5) * 0.9;
      const nx = dx * Math.cos(a) - dy * Math.sin(a);
      const ny = dx * Math.sin(a) + dy * Math.cos(a);
      const nl = size * (7 + 4 * rand());
      g.strokeStyle = `rgb(${(20 + rand() * 18) | 0},${(44 + rand() * 26 + t * 26) | 0},${(28 + rand() * 12) | 0})`;
      g.lineWidth = size * 1.25;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + nx * nl, y + ny * nl);
      g.stroke();
    }
  }
}

/** One bough in a T x T tile: base at the left middle, tip at the right. */
function bough(g: Ctx, rand: () => number, loose: boolean, size: number): void {
  g.lineCap = 'round';
  const mid = T / 2;
  const tip = T - 14;
  // The stem bows a little, as a loaded branch does.
  const stemY = (u: number) => mid + Math.sin((u / tip) * Math.PI) * 6;
  const twigs: [number, number, number, number, number][] = [];
  const every = loose ? 30 : 21;
  for (let u = 14; u < tip - 30; u += every * (0.8 + rand() * 0.4)) {
    for (const side of [-1, 1]) {
      const t = u / tip;
      const reach = (loose ? 185 : 220) * (1 - 0.78 * t) * (0.75 + rand() * 0.4) * (t < 0.12 ? 0.55 + t * 3.5 : 1);
      const ang = side * (0.62 + rand() * 0.35 + t * 0.25);
      const uu = u + (side > 0 ? every * 0.45 : 0);
      twigs.push([uu, stemY(uu), Math.cos(ang), Math.sin(ang), reach]);
    }
  }
  // The stem first, then twigs over it, the twigs' needles last.
  g.strokeStyle = '#3a3622';
  for (let u = 4; u < tip; u += 4) {
    g.lineWidth = (5 - 3.2 * (u / tip)) * size;
    g.beginPath();
    g.moveTo(u, stemY(u));
    g.lineTo(u + 4, stemY(u + 4));
    g.stroke();
  }
  for (const [x, y, dx, dy, len] of twigs) {
    g.strokeStyle = '#33361f';
    g.lineWidth = 1.6 * size;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + dx * len, y + dy * len);
    g.stroke();
  }
  for (const [x, y, dx, dy, len] of twigs) {
    needles(g, x, y, dx, dy, len, loose ? 1.0 : 1.15, rand, size, 1.4);
    // Sub-twigs on the longer twigs, angled on toward the tip.
    if (len > 60) {
      for (let s = len * 0.3; s < len * 0.85; s += loose ? 34 : 24) {
        const side = rand() < 0.5 ? -1 : 1;
        const a = side * (0.7 + rand() * 0.3);
        const sx = dx * Math.cos(a) - dy * Math.sin(a);
        const sy = dx * Math.sin(a) + dy * Math.cos(a);
        needles(g, x + dx * s, y + dy * s, sx, sy, (len - s) * 0.45, 1.1, rand, size * 0.9, 1.6);
      }
    }
  }
  needles(g, 6, stemY(6), 1, 0, tip - 6, 1.05, rand, size * 1.05, 1.2);
  // The leader's soft tip.
  needles(g, tip - 40, stemY(tip - 40), 1, 0, 40, 0.5, rand, size, 2.5);
}

let texture: CanvasTexture | null = null;

/** The bough atlas, painted once (half size on phones). */
export function firTexture(): CanvasTexture {
  if (texture) return texture;
  const scale = QUALITY.low ? 0.5 : 1;
  const c = document.createElement('canvas');
  c.width = W * scale;
  c.height = T * scale;
  const g = c.getContext('2d')!;
  g.scale(scale, scale);
  const rand = rng(2026);
  bough(g, rand, false, 1);
  g.save();
  g.translate(T, 0);
  bough(g, rand, true, 1);
  g.restore();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  texture = t;
  return t;
}
