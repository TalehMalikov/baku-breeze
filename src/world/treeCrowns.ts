import {
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  MeshStandardMaterial,
  Object3D,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_SPECIES, type TreeSpecies } from '../data/propsData';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';

/**
 * Near trees: a bent, flared trunk with limbs, a dark inner core, and a crown
 * of leaf cards (crossed quads showing clusters of leaves on their twigs) from
 * a texture atlas painted in code at startup. Card normals point out from the
 * crown's middle, so the crown is lit as one volume while its edges stay leafy
 * and see-through, and sunlight glows through the leaves when you look toward
 * the sun. Palms get their own trunk and fan fronds.
 */

export interface Blob {
  x: number;
  y: number;
  z: number;
  r: number;
  ry?: number;
}

export interface CrownSpec {
  trunk: { height: number; radius: number; lean?: number };
  blobs: Blob[];
  cards: number;
  cardSize: [number, number];
  /** 0: cards face outward; 1: cards lie flat (pine tiers). */
  flat: number;
  tile: number; // atlas tile
  leaf: string; // core and far-version color
  bark: string;
  /** A second bark color mottled into the first (the plane tree's peeling bark). */
  bark2?: string;
  limbs: 'spread' | 'tiers' | 'none' | 'twisted' | 'fork';
  /** Cards stand upright with the tile's top edge up (cypress sprays) instead of turned at random. */
  upright?: boolean;
  /** Size of the dark inner core relative to the lobes (default 0.5; 0 for none). */
  core?: number;
  /** The core's color as a share of the leaf color (default 0.58); lighter where leaves are sparse. */
  coreShade?: number;
  /** A fan palm: fronds on a tall ringed trunk instead of a crown of blobs. */
  palm?: { fronds: number; length: number };
}

// ---------------------------------------------------------------------------
// Leaf atlas: 4 x 2 tiles, one per species, in TREE_SPECIES order.

const COLS = 4;
const ROWS = 2;
const TILE = QUALITY.low ? 256 : 512; // texels per tile
const L = 512; // the painters draw in these units, whatever the tile's size
const PAD = 6; // units kept clear round each tile, so mipmaps don't bleed

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Lump = [number, number, number]; // center x, y and radius in tile units

/**
 * Leaf clusters on a card: a few lumps round the middle with gaps between,
 * so a card's outline is ragged rather than a disc.
 */
function lumps(r: () => number, n: number, spread: number, rMin: number, rMax: number): Lump[] {
  const out: Lump[] = [[L / 2, L / 2, rMax * L * 0.9]];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = (0.3 + 0.7 * Math.sqrt(r())) * spread * L;
    out.push([L / 2 + Math.cos(a) * d, L / 2 + Math.sin(a) * d, (rMin + r() * (rMax - rMin)) * L]);
  }
  return out;
}

function inLump(r: () => number, [cx, cy, rad]: Lump): [number, number] {
  const a = r() * Math.PI * 2;
  const d = Math.sqrt(r()) * rad;
  return [cx + Math.cos(a) * d, cy + Math.sin(a) * d];
}

/** Twigs from near the card's middle out to each lump, with a side shoot or two. */
function twigsTo(g: CanvasRenderingContext2D, r: () => number, to: Lump[], color: string, width: number): void {
  g.strokeStyle = color;
  g.lineCap = 'round';
  for (const [x, y] of to) {
    const sx = L / 2 + (r() - 0.5) * L * 0.08;
    const sy = L / 2 + (r() - 0.5) * L * 0.08;
    const mx = (sx + x) / 2 + (r() - 0.5) * L * 0.08;
    const my = (sy + y) / 2 + (r() - 0.5) * L * 0.08;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(sx, sy);
    g.quadraticCurveTo(mx, my, x, y);
    g.stroke();
    g.lineWidth = width * 0.55;
    for (let k = 0; k < 2; k++) {
      const t = 0.4 + r() * 0.4;
      const bx = sx + (x - sx) * t;
      const by = sy + (y - sy) * t;
      const a = Math.atan2(y - sy, x - sx) + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.5);
      g.beginPath();
      g.moveTo(bx, by);
      g.lineTo(bx + Math.cos(a) * L * 0.07, by + Math.sin(a) * L * 0.07);
      g.stroke();
    }
  }
}

/**
 * A leafy spray as it grows: a twig rising from the bottom middle of the tile with side shoots
 * curving up and out, and leaves at their real size along them (the card's up edge follows
 * the twig it sits on, so the painted twig joins the modeled branch). Leaves in shade are
 * drawn first and darker, the ones catching the light over them; each has its blade shaded a
 * little across its midrib, so a cluster reads as overlapping leaves rather than a flat blob.
 */
interface Spray {
  /** Side shoots off the main twig. */
  shoots: number;
  /** Leaves to paint. */
  leaves: number;
  /** Leaf length in tile units (512 = the card's width). */
  size: [number, number];
  /** The blade's outline, unit size, pointing along +x. */
  blade: (t: number) => [number, number];
  /** Hue, saturation and lightness ranges (sRGB HSL). */
  hue: [number, number];
  sat: [number, number];
  light: [number, number];
  stem: string;
  /** Share of leaves showing their pale underside (olive) or a glossy highlight (mulberry). */
  pale?: number;
  paleColor?: (r: () => number) => string;
  /** How far a leaf stands off its shoot on its stalk, in leaf lengths. */
  petiole?: number;
  /** Fan angle of the side shoots from the main twig (radians). */
  fan?: number;
  /** Draws veins over each blade. */
  veins?: boolean;
}

function paintSpray(g: CanvasRenderingContext2D, r: () => number, o: Spray): void {
  const bx = L / 2 + (r() - 0.5) * L * 0.06;
  const by = L - PAD - 2;
  const tx = L / 2 + (r() - 0.5) * L * 0.12;
  const ty = L * 0.14;
  // The main twig: a gentle curve from the bottom middle toward the top.
  const mx = (bx + tx) / 2 + (r() - 0.5) * L * 0.1;
  const my = (by + ty) / 2;
  const along = (t: number): [number, number] => [
    (1 - t) * (1 - t) * bx + 2 * (1 - t) * t * mx + t * t * tx,
    (1 - t) * (1 - t) * by + 2 * (1 - t) * t * my + t * t * ty,
  ];
  g.strokeStyle = o.stem;
  g.lineCap = 'round';
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(bx, by);
  g.quadraticCurveTo(mx, my, tx, ty);
  g.stroke();
  // Shoots: alternate sides, longer low down, curving upward.
  type Shoot = { x0: number; y0: number; cx: number; cy: number; x1: number; y1: number };
  const shoots: Shoot[] = [{ x0: mx, y0: my, cx: (mx + tx) / 2, cy: (my + ty) / 2, x1: tx, y1: ty }];
  const fan = o.fan ?? 0.95;
  for (let k = 0; k < o.shoots; k++) {
    const t = 0.06 + (0.84 * (k + r() * 0.6)) / o.shoots;
    const [x0, y0] = along(t);
    const side = k % 2 ? 1 : -1;
    const a = -Math.PI / 2 + side * fan * (0.6 + 0.4 * r()) * (1.25 - t * 0.7);
    const len = L * (0.24 + 0.16 * r()) * (1.2 - t * 0.6);
    const x1 = x0 + Math.cos(a) * len;
    const y1 = y0 + Math.sin(a) * len - len * 0.18;
    const cx = x0 + Math.cos(a) * len * 0.55;
    const cy = y0 + Math.sin(a) * len * 0.55 + len * 0.08;
    g.lineWidth = 3.2 - t * 1.4;
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo(cx, cy, x1, y1);
    g.stroke();
    shoots.push({ x0, y0, cx, cy, x1, y1 });
  }
  // Leaves along the shoots' outer parts, bunched toward their tips.
  type Leaf = { x: number; y: number; a: number; s: number; lit: number };
  const leaves: Leaf[] = [];
  for (let i = 0; i < o.leaves; i++) {
    const sh = shoots[i % shoots.length];
    const t = 0.15 + 0.85 * Math.sqrt(r());
    const u = 1 - t;
    const x = u * u * sh.x0 + 2 * u * t * sh.cx + t * t * sh.x1;
    const y = u * u * sh.y0 + 2 * u * t * sh.cy + t * t * sh.y1;
    // Tangent of the shoot there; leaves splay to either side of it and forward.
    const dx = 2 * u * (sh.cx - sh.x0) + 2 * t * (sh.x1 - sh.cx);
    const dy = 2 * u * (sh.cy - sh.y0) + 2 * t * (sh.y1 - sh.cy);
    const a = Math.atan2(dy, dx) + (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.9) * (1 - 0.4 * t);
    const s = o.size[0] + r() * (o.size[1] - o.size[0]);
    leaves.push({ x, y, a, s, lit: r() });
  }
  leaves.sort((p, q) => p.lit - q.lit); // shade first, lit on top
  const pet = o.petiole ?? 0.25;
  for (const lf of leaves) {
    const px = lf.x + Math.cos(lf.a) * lf.s * pet;
    const py = lf.y + Math.sin(lf.a) * lf.s * pet;
    if (pet > 0) {
      g.strokeStyle = o.stem;
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(lf.x, lf.y);
      g.lineTo(px, py);
      g.stroke();
    }
    const hue = o.hue[0] + r() * (o.hue[1] - o.hue[0]);
    const sat = o.sat[0] + r() * (o.sat[1] - o.sat[0]);
    // Lit leaves are lighter and yellower; leaves high on the spray see more sky.
    const light = o.light[0] + (o.light[1] - o.light[0]) * (0.55 * lf.lit + 0.25 * (1 - lf.y / L) + 0.2 * r());
    const pale = o.pale && r() < o.pale;
    const base = pale && o.paleColor ? o.paleColor(r) : `hsl(${hue + lf.lit * 6}, ${sat}%, ${light}%)`;
    g.save();
    g.translate(px, py);
    g.rotate(lf.a);
    g.scale(lf.s, lf.s);
    g.beginPath();
    for (let k = 0; k <= 32; k++) {
      const [qx, qy] = o.blade((k / 32) * Math.PI * 2);
      if (k) g.lineTo(qx, qy);
      else g.moveTo(qx, qy);
    }
    g.closePath();
    g.fillStyle = base;
    g.fill();
    // One half of the blade a little darker: the leaf is folded along its midrib.
    g.clip();
    g.fillStyle = 'rgba(0, 12, 0, 0.16)';
    g.fillRect(0, r() < 0.5 ? 0 : -1, 1.2, 1);
    if (o.veins) {
      g.strokeStyle = 'rgba(225, 235, 170, 0.22)';
      g.lineWidth = 0.035;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(0.95, 0);
      for (const v of [0.25, 0.5]) {
        g.moveTo(v * 0.4, 0);
        g.lineTo(v + 0.35, -0.3);
        g.moveTo(v * 0.4, 0);
        g.lineTo(v + 0.35, 0.3);
      }
      g.stroke();
    }
    g.restore();
  }
}

/** Plane tree (chinar): broad five-lobed leaves about 18 cm across, mid green, on long stalks. */
function paintPlane(g: CanvasRenderingContext2D, r: () => number): void {
  paintSpray(g, r, {
    shoots: 7,
    leaves: 150,
    size: [34, 48],
    blade: (t) => {
      // Five pointed lobes (the tip, two at the sides, two at the base) with deep sinuses between.
      const a = t > Math.PI ? t - Math.PI * 2 : t;
      const lobe = Math.pow(Math.abs(Math.cos(2.5 * a)), 2.2) * (Math.abs(a) > 2.7 ? 0 : 1);
      const rr = 0.2 + 0.34 * lobe;
      return [0.42 + Math.cos(a) * rr, Math.sin(a) * rr * 1.1];
    },
    hue: [76, 96],
    sat: [34, 50],
    light: [15, 42],
    stem: '#5a4c36',
    petiole: 0.3,
    fan: 1.05,
    veins: true,
  });
}

/** Mulberry and elm: heart-shaped leaves about 10 cm long, deep glossy green, densely set. */
function paintMulberry(g: CanvasRenderingContext2D, r: () => number): void {
  paintSpray(g, r, {
    shoots: 8,
    leaves: 230,
    size: [24, 36],
    blade: (t) => {
      // A heart: broad rounded base by the stalk, a drawn-out tip; a fine toothed edge.
      const c = Math.cos(t);
      const tooth = 1 + 0.04 * Math.sin(t * 22);
      return [(0.5 - 0.5 * c) * tooth, Math.sin(t) * 0.36 * (0.75 + 0.5 * Math.pow((1 + c) / 2, 0.6)) * tooth];
    },
    hue: [84, 104],
    sat: [38, 56],
    light: [12, 36],
    stem: '#4a3c2c',
    pale: 0.06,
    paleColor: (r) => `hsl(${90 + r() * 20}, 22%, ${44 + r() * 12}%)`,
    petiole: 0.18,
    veins: true,
  });
}

/**
 * Black locust, pagoda tree and silk tree: feather-compound leaves, a stalk with pairs of small
 * oval leaflets, light yellow-green and see-through.
 */
function paintAcacia(g: CanvasRenderingContext2D, r: () => number): void {
  const bx = L / 2;
  const by = L - PAD - 2;
  g.strokeStyle = '#4c3d2e';
  g.lineCap = 'round';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(bx, by);
  g.quadraticCurveTo(bx + (r() - 0.5) * 60, L * 0.5, bx + (r() - 0.5) * 50, L * 0.2);
  g.stroke();
  const fronds = 34;
  const list: [number, number, number, number, number][] = [];
  for (let i = 0; i < fronds; i++) {
    // Each compound leaf starts on the twig and fans out and up.
    const t = 0.15 + 0.8 * (i / fronds) + r() * 0.04;
    const x = bx + (r() - 0.5) * 50 * t;
    const y = by - (by - L * 0.2) * t;
    const a = -Math.PI / 2 + (i % 2 ? 1 : -1) * (0.35 + r() * 1.0) * (1.25 - t * 0.5);
    list.push([x, y, a, 90 + r() * 60, r()]);
  }
  list.sort((p, q) => p[4] - q[4]);
  for (const [x, y, a, len, lit] of list) {
    const light = 20 + lit * 22 + r() * 6;
    const color = `hsl(${74 + r() * 18}, ${38 + r() * 14}%, ${light}%)`;
    g.strokeStyle = '#5b5a34';
    g.lineWidth = 1.3;
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    const bend = (r() - 0.5) * 0.5;
    const cx = (x + ex) / 2 + Math.cos(a + Math.PI / 2) * len * bend * 0.3;
    const cy = (y + ey) / 2 + Math.sin(a + Math.PI / 2) * len * bend * 0.3;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(cx, cy, ex, ey);
    g.stroke();
    g.fillStyle = color;
    const pairs = 6 + Math.floor(r() * 4);
    for (let k = 1; k <= pairs; k++) {
      const t = 0.12 + (0.88 * k) / pairs;
      const u = 1 - t;
      const px = u * u * x + 2 * u * t * cx + t * t * ex;
      const py = u * u * y + 2 * u * t * cy + t * t * ey;
      const sides = k === pairs ? [0] : [-1, 1];
      for (const side of sides) {
        const la = a + side * (1.25 + r() * 0.25);
        const ll = 10 + r() * 3;
        g.save();
        g.translate(px + Math.cos(la) * ll * 0.55, py + Math.sin(la) * ll * 0.55);
        g.rotate(la);
        g.beginPath();
        g.ellipse(0, 0, ll * 0.6, ll * 0.33, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
    }
  }
}

/**
 * Eldar pine: a branchlet rising from the bottom middle, clothed in bundles of long, fine,
 * gray-green needles that sweep forward, densest toward its tip, the new growth lighter.
 */
function paintPine(g: CanvasRenderingContext2D, r: () => number): void {
  const bx = L / 2;
  const by = L - PAD - 2;
  const shoots: [number, number, number, number][] = [];
  g.strokeStyle = '#5b4030';
  g.lineCap = 'round';
  // A main shoot and a few side shoots, each ending in a brush of needles.
  const main: [number, number, number, number] = [bx, by, bx + (r() - 0.5) * 40, L * 0.3];
  shoots.push(main);
  for (let k = 0; k < 5; k++) {
    const t = 0.12 + k * 0.15 + r() * 0.06;
    const x0 = bx + (main[2] - bx) * t;
    const y0 = by + (main[3] - by) * t;
    const a = -Math.PI / 2 + (k % 2 ? 1 : -1) * (0.55 + r() * 0.4);
    const len = L * (0.24 + r() * 0.1);
    shoots.push([x0, y0, x0 + Math.cos(a) * len, y0 + Math.sin(a) * len]);
  }
  for (const [x0, y0, x1, y1] of shoots) {
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
  }
  const needles: [number, number, number, number, number][] = [];
  for (const [x0, y0, x1, y1] of shoots) {
    const a0 = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i < 420; i++) {
      const t = 0.12 + 0.88 * Math.pow(r(), 0.7);
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      // Needles sweep forward along the shoot, splaying wider toward its tip.
      const a = a0 + (r() - 0.5) * (1.4 + 1.4 * t) ;
      const len = 32 + r() * 26;
      needles.push([x, y, a, len, t * 0.6 + r() * 0.4]);
    }
  }
  needles.sort((p, q) => p[4] - q[4]);
  for (const [x, y, a, len, lit] of needles) {
    g.strokeStyle = `hsl(${92 + r() * 30}, ${16 + r() * 14}%, ${11 + lit * 22 + r() * 6}%)`;
    g.lineWidth = 1.6 + r() * 0.8;
    g.beginPath();
    g.moveTo(x, y);
    g.quadraticCurveTo(x + Math.cos(a) * len * 0.5, y + Math.sin(a) * len * 0.5 - 3, x + Math.cos(a) * len, y + Math.sin(a) * len);
    g.stroke();
  }
}

/**
 * Cypress: an upright spray of scale-leaf sprigs, flame-shaped with its tip at the top of the
 * tile (the cards stand with that edge up). Sprigs bunch into clumps with gaps between them, so
 * the outline is ragged rather than a clean disc.
 */
function paintCypress(g: CanvasRenderingContext2D, r: () => number): void {
  // Half-width of the flame at height t (0 top, 1 bottom), as a fraction of the tile.
  const flame = (t: number): number => 0.36 * Math.pow(Math.sin(Math.PI * Math.min(t * 0.92 + 0.04, 1)), 0.8) * (0.55 + 0.45 * t);
  const clumps: [number, number, number][] = [];
  for (let i = 0; i < 46; i++) {
    const t = 0.06 + 0.88 * Math.pow(r(), 0.85);
    const w = flame(t) * (r() * 2 - 1) * 0.85;
    clumps.push([L * (0.5 + w), L * t, L * (0.05 + 0.05 * r()) * (0.6 + 0.6 * t)]);
  }
  clumps.sort((a, b) => a[2] - b[2]); // small (top) clumps last, so the tip stays crisp
  g.lineCap = 'round';
  clumps.forEach(([cx, cy, size], i) => {
    // The sprig's stem, angled up and out from the spray's middle.
    const lean = (cx - L / 2) / L;
    g.strokeStyle = '#2a2a1c';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cx - lean * size * 1.5, cy + size * 0.9);
    g.lineTo(cx, cy);
    g.stroke();
    const n = 150;
    for (let k = 0; k < n; k++) {
      // Scale leaves packed along short twigs that fan upward.
      const a = -Math.PI / 2 + lean * 2.2 + (r() - 0.5) * 2.2;
      const d = Math.pow(r(), 0.7) * size;
      const x = cx + Math.cos(a) * d;
      const y = cy + Math.sin(a) * d * 1.25;
      const s = 2.2 + r() * 3.2;
      const light = 13 + (k / n) * 10 + (i / clumps.length) * 6 + r() * 7;
      g.fillStyle = `hsl(${100 + r() * 30}, ${26 + r() * 16}%, ${light}%)`;
      g.beginPath();
      g.ellipse(x, y, s * 0.6, s, a + Math.PI / 2 + (r() - 0.5) * 0.6, 0, Math.PI * 2);
      g.fill();
    }
  });
}

/** Olive: narrow leaves 6 cm long in pairs, gray-green above and silver beneath, on thin twigs. */
function paintOlive(g: CanvasRenderingContext2D, r: () => number): void {
  paintSpray(g, r, {
    shoots: 11,
    leaves: 620,
    size: [18, 26],
    blade: (t) => [0.5 - 0.5 * Math.cos(t), Math.sin(t) * 0.11],
    hue: [70, 92],
    sat: [14, 28],
    light: [22, 42],
    stem: '#6b5d4a',
    pale: 0.35,
    paleColor: (r) => `hsl(${66 + r() * 22}, ${8 + r() * 10}%, ${50 + r() * 12}%)`,
    petiole: 0.05,
    fan: 1.2,
  });
}

/**
 * A fan palm's leaf: stiff folded segments radiating from the stalk at the bottom middle of
 * the tile, their tips split and drooping.
 */
function paintPalm(g: CanvasRenderingContext2D, r: () => number): void {
  const bx = L / 2;
  const by = L - PAD - 4;
  // The stalk.
  g.strokeStyle = '#5c5638';
  g.lineCap = 'round';
  g.lineWidth = 9;
  g.beginPath();
  g.moveTo(bx, by);
  g.lineTo(bx, by - L * 0.3);
  g.stroke();
  const hub: [number, number] = [bx, by - L * 0.3];
  const segments = 46;
  for (let k = 0; k < segments; k++) {
    const t = k / (segments - 1);
    // Spread over about 250 degrees, centered on straight up.
    const a = -Math.PI / 2 + (t - 0.5) * Math.PI * 1.4 + (r() - 0.5) * 0.05;
    const len = L * (0.46 + 0.05 * Math.cos((t - 0.5) * Math.PI) + (r() - 0.5) * 0.06) * (0.8 + 0.2 * Math.sin(t * Math.PI));
    const w = 7 + r() * 3;
    const light = 24 + 14 * Math.sin(t * Math.PI) + r() * 8 + (k % 2) * 6; // alternate folds catch the light
    g.fillStyle = `hsl(${88 + r() * 18}, ${26 + r() * 12}%, ${light}%)`;
    const ex = hub[0] + Math.cos(a) * len;
    const ey = hub[1] + Math.sin(a) * len;
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    g.beginPath();
    g.moveTo(hub[0], hub[1]);
    g.lineTo(hub[0] + Math.cos(a) * len * 0.75 + nx * w, hub[1] + Math.sin(a) * len * 0.75 + ny * w);
    // The split, drooping tip.
    g.lineTo(ex + nx * w * 0.4, ey + ny * w * 0.4 + 8);
    g.lineTo(hub[0] + Math.cos(a) * len * 0.82, hub[1] + Math.sin(a) * len * 0.82);
    g.lineTo(ex - nx * w * 0.4, ey - ny * w * 0.4 + 8);
    g.lineTo(hub[0] + Math.cos(a) * len * 0.75 - nx * w, hub[1] + Math.sin(a) * len * 0.75 - ny * w);
    g.closePath();
    g.fill();
  }
}

/** Oleander and boxwood: a dense mass of narrow dark leaves. */
function paintShrub(g: CanvasRenderingContext2D, r: () => number): void {
  const ls = lumps(r, 9, 0.28, 0.11, 0.17);
  twigsTo(g, r, ls, '#3b3226', 2);
  const n = 620;
  for (let i = 0; i < n; i++) {
    const [x, y] = inLump(r, ls[i % ls.length]);
    const len = 10 + r() * 9;
    const light = 13 + (i / n) * 22 + r() * 7;
    g.fillStyle = `hsl(${96 + r() * 26}, ${24 + r() * 18}%, ${light}%)`;
    g.beginPath();
    g.ellipse(x, y, len, 3 + r() * 1.6, r() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
}

const PAINTERS: Record<TreeSpecies, (g: CanvasRenderingContext2D, r: () => number) => void> = {
  broadleaf: paintPlane,
  pine: paintPine,
  cypress: paintCypress,
  olive: paintOlive,
  mulberry: paintMulberry,
  acacia: paintAcacia,
  palm: paintPalm,
  shrub: paintShrub,
};

/** Where the atlas' opaque white block is (its middle): wood drawn with the leaf material samples it. */
export const WOOD_UV: [number, number] = [(3 + 7 / L) / COLS, 1 - (1 + 7 / L) / ROWS];

let atlas: CanvasTexture | null = null;

/** The leaf atlas, painted once and shared by every tree material. */
export function leafAtlas(): CanvasTexture {
  if (atlas) return atlas;
  const c = document.createElement('canvas');
  c.width = TILE * COLS;
  c.height = TILE * ROWS;
  const g = c.getContext('2d')!;
  TREE_SPECIES.forEach((sp, k) => {
    g.save();
    g.translate((k % COLS) * TILE, Math.floor(k / COLS) * TILE);
    g.scale(TILE / L, TILE / L);
    g.beginPath();
    g.rect(PAD, PAD, L - PAD * 2, L - PAD * 2);
    g.clip();
    PAINTERS[sp](g, rng(1234 + k * 977));
    g.restore();
  });
  // An opaque white block in the corner of the last tile: wood drawn with the leaf material samples it (WOOD_UV).
  g.fillStyle = '#ffffff';
  g.fillRect(3 * TILE + (2 * TILE) / L, TILE + (2 * TILE) / L, (10 * TILE) / L, (10 * TILE) / L);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  atlas = t;
  return t;
}

// ---------------------------------------------------------------------------
// Materials.

/** How much sunlight comes through a crown seen against the sun, relative to the light on it. */
export const TRANSMIT = 0.55;

let leafMat: MeshStandardMaterial | null = null;

/** Leaf cards: alpha-tested, two-sided, keeping the crown's outward normals on both sides. */
export function leafMaterial(): MeshStandardMaterial {
  if (leafMat) return leafMat;
  const m = new MeshStandardMaterial({ map: leafAtlas(), alphaTest: 0.5, side: DoubleSide, vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 0.7 });
  patchLeafCards(m);
  // Crowns over a lit street glow from below.
  addLampLight(m, { perVertex: true, strength: 0.5 });
  leafMat = m;
  return m;
}

/** The leaf cards' shading: sunlight through the leaves, alpha kept up in the mipmaps, edge-on cards faded, normals out of the crown on both sides. */
export function patchLeafCards(m: MeshStandardMaterial): void {
  patchMaterial(m, 'leaf-cards', (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <lights_physical_pars_fragment>',
        /* glsl */ `#include <lights_physical_pars_fragment>
// Sunlight through the leaves: thin leaves pass on a share of the light falling on their far
// side, so a crown glows yellow-green round its edges when you look toward the sun. Every
// light term (and its shadow) goes through RE_Direct, so shaded crowns don't glow.
void RE_Direct_Leaf( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
	RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	float against = clamp( dot( - geometryViewDir, directLight.direction ), 0.0, 1.0 );
	float through = 0.25 * against + 0.75 * against * against * against * against;
	float farSide = clamp( 0.6 - 0.6 * dot( geometryNormal, directLight.direction ), 0.0, 1.0 );
#ifdef TREE_WOOD_FLAG
	farSide *= 1.0 - treeWood; // wood drawn with the leaves lets no light through
#endif
	reflectedLight.directDiffuse += material.diffuseColor * vec3( 1.0, 1.08, 0.62 ) * directLight.color * ( through * farSide * ${TRANSMIT.toFixed(2)} );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Leaf`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
#ifdef USE_MAP
	// Mipmaps average alpha away, so distant crowns would thin out: push it back up.
	vec2 leafTexel = vMapUv * vec2( textureSize( map, 0 ) );
	float leafLod = max( 0.5 * log2( max( dot( dFdx( leafTexel ), dFdx( leafTexel ) ), dot( dFdy( leafTexel ), dFdy( leafTexel ) ) ) ), 0.0 );
	diffuseColor.a *= 1.0 + leafLod * 0.3;
#endif
	// Cards seen edge-on would show as streaks: fade them out.
	vec3 leafFaceN = cross( dFdx( vViewPosition ), dFdy( vViewPosition ) );
	float leafFaceLen = length( leafFaceN );
	float leafEdgeOn = leafFaceLen > 1e-12 ? abs( dot( leafFaceN / leafFaceLen, normalize( vViewPosition ) ) ) : 1.0;
	diffuseColor.a *= smoothstep( 0.1, 0.35, leafEdgeOn );`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `#include <normal_fragment_begin>
#ifdef DOUBLE_SIDED
	normal *= faceDirection; // undo the back-face flip: both sides face out of the crown
#endif`,
      );
  });
}

let woodMat: MeshStandardMaterial | null = null;

/** Trunks, limbs and the crown's inner core: plain vertex-colored, lit by the lamps below. */
export function woodMaterial(): MeshStandardMaterial {
  if (!woodMat) {
    woodMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    addLampLight(woodMat, { perVertex: true, strength: 0.8 });
  }
  return woodMat;
}

// ---------------------------------------------------------------------------
// Geometry.

function withColor(g: BufferGeometry, color: Color | ((p: Vector3) => Color)): BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv');
  const pos = ng.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const p = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const c = typeof color === 'function' ? color(p.fromBufferAttribute(pos, i)) : color;
    colors.set([c.r, c.g, c.b], i * 3);
  }
  ng.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return ng;
}

const helper = new Object3D();
const UP = new Vector3(0, 1, 0);

/** A tapered branch from a to b, radius r0 at a and r1 at b. */
function branch(a: Vector3, b: Vector3, r0: number, r1: number, sides: number, rings = 1): BufferGeometry {
  const len = Math.max(a.distanceTo(b), 1e-3);
  const g = new CylinderGeometry(r1, r0, len, sides, rings, true).translate(0, len / 2, 0);
  helper.position.copy(a);
  const dir = b.clone().sub(a);
  helper.quaternion.setFromUnitVectors(UP, dir.lengthSq() > 1e-8 ? dir.normalize() : UP);
  helper.scale.set(1, 1, 1);
  helper.updateMatrix();
  return g.applyMatrix4(helper.matrix);
}

function crownBounds(blobs: Blob[]): { center: Vector3; top: number; bottom: number; radius: number } {
  const top = Math.max(...blobs.map((b) => b.y + (b.ry ?? b.r)));
  const bottom = Math.min(...blobs.map((b) => b.y - (b.ry ?? b.r)));
  const radius = Math.max(...blobs.map((b) => Math.hypot(b.x, b.z) + b.r));
  return { center: new Vector3(0, (top + bottom) / 2, 0), top, bottom, radius };
}

/** The far version's fit to a species: crown bottom, crown height and crown radius in meters at scale 1. */
export function crownFit(spec: CrownSpec): [number, number, number] {
  if (spec.palm) return [spec.trunk.height - 0.6, 2.2, spec.palm.length * 0.9];
  const { top, bottom, radius } = crownBounds(spec.blobs);
  return [bottom, top - bottom, radius * 0.86];
}

/** Bark: the species' color, darker low down, mottled with its second color where it has one. */
function barkColor(spec: CrownSpec, seed: number): (p: Vector3) => Color {
  const a = new Color(spec.bark);
  const b = new Color(spec.bark2 ?? spec.bark);
  const c = new Color();
  return (p) => {
    const m = 0.5 + 0.5 * Math.sin(p.x * 9.1 + p.y * 3.7 + seed) * Math.cos(p.z * 8.3 - p.y * 5.3);
    c.copy(a).lerp(b, spec.bark2 ? Math.min(Math.max((m - 0.35) * 2.2, 0), 1) : 0);
    c.multiplyScalar(0.78 + 0.22 * Math.min(Math.max(p.y / 3, 0), 1) + 0.12 * (m - 0.5));
    return c;
  };
}

/** A palm's ringed trunk and the skirt of dead fronds under its crown. */
function palmWood(spec: CrownSpec, seed: number): BufferGeometry {
  const r = rng(seed);
  const h = spec.trunk.height;
  const lean = (r() - 0.5) * 0.6;
  const parts: BufferGeometry[] = [];
  const rings = 14;
  const trunk = new CylinderGeometry(spec.trunk.radius * 0.82, spec.trunk.radius, h + 0.4, 8, rings, true).translate(0, (h + 0.4) / 2 - 0.4, 0);
  const pos = trunk.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(y / h, 0);
    // A gentle curve, leaning out and back up.
    pos.setX(i, pos.getX(i) + lean * Math.sin(t * Math.PI * 0.7) * 0.8);
  }
  trunk.computeVertexNormals();
  const bark = new Color(spec.bark);
  const ring = new Color(spec.bark2 ?? spec.bark);
  parts.push(withColor(trunk, (p) => (Math.round((p.y / (h + 0.4)) * rings * 2) % 2 ? ring : bark).clone().multiplyScalar(0.85 + 0.15 * Math.min(p.y / h, 1))));
  // The skirt: old fronds hanging down the top of the trunk, straw brown.
  const top = new Vector3(lean * Math.sin(Math.PI * 0.7) * 0.8, h, 0);
  const skirt = new CylinderGeometry(spec.trunk.radius * 2.1, spec.trunk.radius * 1.15, 1.7, 9, 2, true).translate(top.x, h - 0.75, 0);
  parts.push(withColor(skirt, (p) => new Color('#7d6a4c').multiplyScalar(0.6 + 0.4 * Math.min(Math.max((p.y - h + 1.6) / 1.7, 0), 1))));
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Could not merge palm trunk');
  return merged;
}

/** Trunk, limbs and the dark inner core of the crown (vertex colored, opaque). */
export function woodGeometry(spec: CrownSpec, seed: number): BufferGeometry {
  if (spec.palm) return palmWood(spec, seed);
  const r = rng(seed);
  const bark = barkColor(spec, seed);
  const core = new Color(spec.leaf).multiplyScalar(spec.coreShade ?? 0.58);
  const { trunk, blobs } = spec;
  const parts: BufferGeometry[] = [];

  // The trunk: one tapering piece, bending a little as it rises and flaring into roots at the foot.
  const lean = trunk.lean ?? 0.12;
  const la = r() * Math.PI * 2;
  const lb = la + (r() - 0.5) * 2;
  const bend = (y: number): Vector3 => {
    const t = Math.min(Math.max(y / trunk.height, 0), 1);
    const a = lean * trunk.height * t * t;
    const b = lean * trunk.height * 0.35 * Math.sin(t * Math.PI);
    return new Vector3(Math.cos(la) * a + Math.cos(lb) * b, y, Math.sin(la) * a + Math.sin(lb) * b);
  };
  // (A bush's stems are hidden in its leaves: it has none.)
  if (trunk.height > 0.3) {
    const stem = new CylinderGeometry(trunk.radius * 0.68, trunk.radius, trunk.height + 0.3, 7, 3, true).translate(0, (trunk.height + 0.3) / 2 - 0.3, 0);
    const sp = stem.getAttribute('position');
    for (let i = 0; i < sp.count; i++) {
      const y = sp.getY(i);
      const flare = 1 + 0.55 * Math.pow(Math.max(1 - (y + 0.3) / 0.9, 0), 2);
      const c = bend(y);
      sp.setXYZ(i, sp.getX(i) * flare + c.x, y, sp.getZ(i) * flare + c.z);
    }
    stem.computeVertexNormals();
    parts.push(withColor(stem, bark));
  }
  const top = bend(trunk.height);
  const pts = [bend(0), bend(trunk.height * 0.5), top];

  const limb = (a: Vector3, b: Vector3, r0: number, r1: number, sides = 4): void => {
    parts.push(withColor(branch(a, b, r0, r1, sides), bark));
  };
  if (spec.limbs === 'spread' || spec.limbs === 'twisted' || spec.limbs === 'fork') {
    // Scaffold limbs fork from the trunk top toward the crown's lobes, with twigs off their ends.
    const crown = blobs.slice(0, spec.limbs === 'twisted' ? 3 : spec.limbs === 'fork' ? 4 : 5);
    for (const b of crown) {
      const tip = new Vector3(b.x * 0.8, b.y - (b.ry ?? b.r) * 0.1, b.z * 0.8);
      const from = spec.limbs === 'fork' ? top.clone().lerp(pts[1], 0.3) : top;
      const mid = from.clone().lerp(tip, 0.5).add(new Vector3((r() - 0.5) * 0.6, (r() - 0.3) * 0.4, (r() - 0.5) * 0.6));
      limb(from, mid, trunk.radius * 0.66, trunk.radius * 0.42);
      limb(mid, tip, trunk.radius * 0.42, trunk.radius * 0.14);
      // A side branch off each limb.
      const side = mid.clone().lerp(tip, 0.4);
      const out = side.clone().add(new Vector3((r() - 0.5) * b.r, b.r * 0.4, (r() - 0.5) * b.r));
      limb(side, out, trunk.radius * 0.24, trunk.radius * 0.07, 3);
    }
  } else if (spec.limbs === 'tiers') {
    // Pine: whorls of limbs up the trunk, reaching out and slightly up.
    const crownTop = Math.max(...blobs.map((b) => b.y + (b.ry ?? b.r)));
    // How far the crown spreads at height y, so no limb pokes out of it.
    const spread = (y: number) => Math.max(0, ...blobs.map((b) => { const t = (y - b.y) / (b.ry ?? b.r); return t * t < 1 ? b.r * Math.sqrt(1 - t * t) : 0; }));
    limb(top, new Vector3(top.x * 0.5, crownTop * 0.85, top.z * 0.5), trunk.radius * 0.72, 0.04);
    for (let y = trunk.height * 0.9; y < crownTop * 0.8; y += 1.3) {
      const reach = Math.min(1.4 + (1 - y / crownTop) * 2.6, spread(y + 0.5) * 0.75);
      const t = Math.min(y / trunk.height, 1);
      const at = new Vector3(top.x * t, y, top.z * t);
      for (let k = 0; k < 2; k++) {
        const a = r() * Math.PI * 2;
        limb(at, new Vector3(at.x + Math.cos(a) * reach, y + 0.4 + r() * 0.5, at.z + Math.sin(a) * reach), 0.1 * (1 - y / crownTop) + 0.035, 0.02);
      }
    }
  }

  // Inner core: the lobes shrunk, dark, so the crown never looks hollow.
  // Lumpy and rounded, so where it shows through the leaves it reads as shade, not a gem.
  const k = spec.core ?? 0.5;
  const { bottom: crownBottom, top: crownTop } = crownBounds(blobs);
  // Only under the bigger lobes: the small ones are thin enough to be all leaves.
  const biggest = Math.max(...blobs.map((b) => b.r));
  if (k > 0) blobs.filter((b, i) => b.r >= biggest * 0.7 && i < 5).forEach((b) => {
    // Rounder only where the leaves are thin enough for it to show (it costs vertices in every tree).
    const g = new IcosahedronGeometry(1, spec.upright ? 1 : 0);
    const pos = g.getAttribute('position');
    const p = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const bump = 0.82 + 0.36 * Math.abs(Math.sin(p.x * 5.1 + seed) * Math.cos(p.y * 4.3 - p.z * 3.7));
      pos.setXYZ(i, p.x * b.r * k * bump + b.x, p.y * (b.ry ?? b.r) * k * 1.1 * bump + b.y, p.z * b.r * k * bump + b.z);
    }
    // Normals stay the sphere's (smooth), so light wraps round the lumps.
    // Darker low in the crown, as the leaves are.
    parts.push(withColor(g, (q) => core.clone().multiplyScalar(0.7 + 0.45 * Math.min(Math.max((q.y - crownBottom) / Math.max(crownTop - crownBottom, 1e-3), 0), 1))));
  });
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Could not merge tree wood');
  return merged;
}

/** Texture coordinates of a species' atlas tile: left, top, width and height. */
export function tileUv(tile: number): [number, number, number, number] {
  const pu = PAD / L / COLS;
  const pv = PAD / L / ROWS;
  return [(tile % COLS) / COLS + pu, 1 - Math.floor(tile / COLS) / ROWS - pv, 1 / COLS - pu * 2, 1 / ROWS - pv * 2];
}

/** A fan palm's fronds: each a card bent along its length, young ones up, old ones drooping. */
function palmLeaves(spec: CrownSpec, seed: number): BufferGeometry {
  const r = rng(seed);
  const { fronds, length } = spec.palm!;
  const h = spec.trunk.height;
  const [u0, v1, su, sv] = tileUv(spec.tile);
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const top = new Vector3(0, h, 0);
  const dir = new Vector3();
  const side = new Vector3();
  const p = new Vector3();
  const n = new Vector3();
  for (let f = 0; f < fronds; f++) {
    const az = f * 2.39996 + r() * 0.3; // golden angle round the crown
    const t = f / fronds;
    const elevation = 0.9 - t * 1.5 + (r() - 0.5) * 0.25; // radians: young fronds up, old ones down
    const len = length * (0.85 + r() * 0.25);
    dir.set(Math.cos(az) * Math.cos(elevation), Math.sin(elevation), Math.sin(az) * Math.cos(elevation));
    side.set(-Math.sin(az), 0, Math.cos(az));
    const width = len * 0.8;
    const sag = 0.35 * len * (0.5 + t);
    const base = pos.length / 3;
    const rows = 3;
    for (let k = 0; k <= rows; k++) {
      const s = k / rows;
      // Along the frond, sagging more toward the tip; the fan widens from the stalk.
      p.copy(top).addScaledVector(dir, len * s);
      p.y -= sag * s * s;
      for (const cx of [-1, 1]) {
        const q = p.clone().addScaledVector(side, (cx * width) / 2);
        pos.push(q.x, q.y, q.z);
        // Facing up and out, like the fan's face.
        n.copy(dir).multiplyScalar(0.4).add(UP).addScaledVector(side, cx * 0.2);
        if (n.lengthSq() < 1e-6) n.copy(UP);
        n.normalize();
        nrm.push(n.x, n.y, n.z);
        uv.push(u0 + ((cx + 1) / 2) * su, v1 - sv + s * sv);
        const shade = 0.75 + 0.25 * (1 - t) + (r() - 0.5) * 0.08;
        col.push(shade, shade, shade * (0.96 + r() * 0.08));
      }
      if (k) {
        const a = base + (k - 1) * 2;
        index.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** The crown's leaf cards. */
export function leafGeometry(spec: CrownSpec, seed: number): BufferGeometry {
  if (spec.palm) return palmLeaves(spec, seed);
  const r = rng(seed);
  const { blobs } = spec;
  const { center, top, bottom, radius } = crownBounds(blobs);
  // Shared out by each lobe's surface rather than its volume, so small lobes (a crown's tip) aren't bare.
  const volumes = blobs.map((b) => b.r * Math.max(b.r, b.ry ?? b.r));
  const total = volumes.reduce((a, v) => a + v, 0);
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const index: number[] = [];
  const [u0, v1, su, sv] = tileUv(spec.tile);
  const p = new Vector3();
  const n = new Vector3();
  const t = new Vector3();
  const b = new Vector3();
  const out = new Vector3();
  const corner = new Vector3();
  const vn = new Vector3();
  for (let i = 0; i < spec.cards; i++) {
    // Pick a lobe by surface, then a point in it, mostly toward its surface.
    let pick = r() * total;
    let blob = blobs[0];
    for (let k = 0; k < blobs.length; k++) {
      pick -= volumes[k];
      if (pick <= 0) {
        blob = blobs[k];
        break;
      }
    }
    const dir = new Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
    if (dir.lengthSq() > 1 || dir.lengthSq() < 1e-4) {
      i--;
      continue;
    }
    dir.normalize();
    // Upright sprays only cover the dense core's surface; others fill the crown more deeply.
    const f = spec.upright ? 0.78 + 0.22 * r() : 0.45 + 0.55 * Math.sqrt(r());
    p.set(blob.x + dir.x * blob.r * f, blob.y + dir.y * (blob.ry ?? blob.r) * f, blob.z + dir.z * blob.r * f);
    out.copy(p).sub(center);
    if (out.lengthSq() < 1e-6) out.copy(dir);
    out.normalize();
    // Card facing: outward, tilted at random; pines lie flatter.
    if (spec.upright) {
      // Facing out sideways, the spray's tip up, leaning a little at random.
      n.set(out.x + (r() - 0.5) * 2.2, (r() - 0.5) * 0.3, out.z + (r() - 0.5) * 2.2);
      if (n.x * n.x + n.z * n.z < 1e-4) n.set(1, 0, 0);
      n.normalize();
      t.crossVectors(UP, n).normalize();
      b.crossVectors(n, t);
      const lean = (r() - 0.5) * 0.5;
      const c = Math.cos(lean);
      const sn = Math.sin(lean);
      const t0 = t.clone();
      t.multiplyScalar(c).addScaledVector(b, sn);
      b.multiplyScalar(c).addScaledVector(t0, -sn);
    } else {
      n.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).multiplyScalar(0.9).add(out).lerp(UP, spec.flat * 0.7);
      if (n.lengthSq() < 1e-6) n.copy(out);
      n.normalize();
      t.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(n);
      if (t.lengthSq() < 1e-6) t.set(1, 0, 0).cross(n);
      if (t.lengthSq() < 1e-6) t.set(0, 0, 1).cross(n);
      t.normalize();
      b.crossVectors(n, t);
    }
    // No card wider than the lobe it sits in, or small lobes (a pine's tip) wear them like plates.
    const half = Math.min((spec.cardSize[0] + r() * (spec.cardSize[1] - spec.cardSize[0])) / 2, blob.r * 0.6);
    // Each card a slightly different green: some sun-bleached and yellower, some bluer in shade.
    const hue = r() * 2 - 1;
    const tint = [1 + 0.09 * hue, 1 + 0.03 * hue, 1 - 0.12 * hue];
    const base = pos.length / 3;
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [cx, cy] of corners) {
      corner.copy(p).addScaledVector(t, cx * half).addScaledVector(b, cy * half);
      pos.push(corner.x, corner.y, corner.z);
      vn.copy(corner).sub(center);
      if (vn.lengthSq() < 1e-6) vn.copy(out);
      vn.normalize().lerp(n.dot(out) < 0 ? n.clone().negate() : n, 0.3);
      if (vn.lengthSq() < 1e-6) vn.copy(out);
      vn.normalize();
      nrm.push(vn.x, vn.y, vn.z);
      uv.push(u0 + ((cx + 1) / 2) * su, v1 - sv + ((cy + 1) / 2) * sv);
      // Ambient occlusion: darker low in the crown and deep inside it.
      const height = (corner.y - bottom) / Math.max(top - bottom, 1e-3);
      const depth = Math.min(corner.clone().sub(center).length() / Math.max(radius, top - center.y), 1);
      const ao = (0.55 + 0.45 * height) * (0.68 + 0.32 * depth);
      col.push(ao * tint[0], ao * tint[1], ao * tint[2]);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/**
 * The species, built to the sizes in TREE_SIZE (crown radius and height at scale 1). Phones
 * get fewer cards per crown, a little bigger each.
 */
const CARDS = QUALITY.low ? 0.7 : 1;
const CARD_SIZE = QUALITY.low ? 1.15 : 1;
const spec = (s: CrownSpec): CrownSpec => ({ ...s, cards: Math.round(s.cards * CARDS), cardSize: [s.cardSize[0] * CARD_SIZE, s.cardSize[1] * CARD_SIZE] });

export const CROWNS: Record<TreeSpecies, CrownSpec> = {
  // Plane tree (chinar): a tall, broad, uneven dome on a pale mottled trunk.
  broadleaf: spec({
    trunk: { height: 4.4, radius: 0.42, lean: 0.07 },
    blobs: [
      { x: 0, y: 9.0, z: 0, r: 3.2, ry: 2.8 },
      { x: 2.3, y: 8.0, z: 0.9, r: 2.4, ry: 2.1 },
      { x: -2.2, y: 8.4, z: -1.2, r: 2.5, ry: 2.2 },
      { x: 0.6, y: 7.4, z: -2.4, r: 2.3, ry: 2.0 },
      { x: -0.8, y: 11.2, z: 1.0, r: 2.3, ry: 2.0 },
      { x: 1.2, y: 7.0, z: 2.4, r: 2.1, ry: 1.8 },
      { x: -2.5, y: 7.0, z: 1.5, r: 1.9, ry: 1.6 },
      { x: 1.5, y: 10.6, z: -1.3, r: 2.0, ry: 1.8 },
    ],
    cards: 170,
    cardSize: [2.7, 3.8],
    core: 0.42,
    flat: 0,
    tile: 0,
    leaf: '#4f6b2a',
    bark: '#655c4e',
    bark2: '#9c9378',
    limbs: 'spread',
  }),
  // Eldar pine: a dense, dark, roughly conical crown of needle tufts, low on its trunk.
  pine: spec({
    trunk: { height: 2.0, radius: 0.3, lean: 0.05 },
    blobs: [
      { x: 0, y: 3.6, z: 0, r: 3.0, ry: 1.6 },
      { x: 0.2, y: 5.4, z: 0.1, r: 2.6, ry: 1.6 },
      { x: -0.1, y: 7.2, z: -0.1, r: 2.1, ry: 1.5 },
      { x: 0.1, y: 8.9, z: 0, r: 1.6, ry: 1.3 },
      { x: 0, y: 10.4, z: 0, r: 1.0, ry: 1.1 },
      { x: 0, y: 11.5, z: 0, r: 0.5, ry: 0.6 },
    ],
    cards: 190,
    cardSize: [1.3, 2.0],
    flat: 0.45,
    tile: 1,
    leaf: '#29402a',
    bark: '#6b4a36',
    limbs: 'tiers',
  }),
  // Italian cypress: a tall, narrow, dark flame.
  cypress: spec({
    trunk: { height: 1.0, radius: 0.16, lean: 0.02 },
    blobs: [
      { x: 0, y: 5.6, z: 0, r: 1.05, ry: 4.9 },
      { x: 0.12, y: 3.5, z: 0.1, r: 1.12, ry: 2.6 },
      { x: 0, y: 9.7, z: 0, r: 0.52, ry: 1.3 },
    ],
    cards: 190,
    cardSize: [0.8, 1.2],
    upright: true,
    core: 0.82,
    coreShade: 0.8,
    flat: 0,
    tile: 2,
    leaf: '#26381f',
    bark: '#4d3d30',
    limbs: 'none',
  }),
  // Olive: a small, airy, silver-green crown on a short gnarled trunk.
  olive: spec({
    trunk: { height: 1.4, radius: 0.21, lean: 0.3 },
    blobs: [
      { x: 0, y: 3.3, z: 0, r: 1.7, ry: 1.35 },
      { x: 1.0, y: 2.9, z: 0.5, r: 1.2 },
      { x: -0.9, y: 3.0, z: -0.6, r: 1.25 },
      { x: 0.2, y: 3.9, z: -0.3, r: 1.1 },
    ],
    cards: 100,
    cardSize: [1.0, 1.5],
    core: 0, // olives are airy: no solid core to show through
    flat: 0,
    tile: 3,
    leaf: '#6b7a4a',
    bark: '#5f584c',
    bark2: '#7c7566',
    limbs: 'twisted',
  }),
  // Mulberry and elm: a round, dense, dark crown on a short trunk.
  mulberry: spec({
    trunk: { height: 2.2, radius: 0.29, lean: 0.15 },
    blobs: [
      { x: 0, y: 5.2, z: 0, r: 2.6, ry: 2.3 },
      { x: 1.4, y: 4.6, z: 0.6, r: 1.9 },
      { x: -1.3, y: 4.7, z: -0.8, r: 1.9 },
      { x: 0.2, y: 4.3, z: -1.5, r: 1.7 },
      { x: -0.4, y: 6.4, z: 0.6, r: 1.6 },
      { x: 0.6, y: 4.2, z: 1.5, r: 1.6 },
    ],
    cards: 160,
    cardSize: [1.7, 2.5],
    core: 0.4,
    flat: 0,
    tile: 4,
    leaf: '#3f5c26',
    bark: '#5b4c3d',
    limbs: 'spread',
  }),
  // Silk tree and black locust: a wide, flat-topped umbrella of feathery leaves.
  acacia: spec({
    trunk: { height: 3.0, radius: 0.25, lean: 0.22 },
    blobs: [
      { x: 0, y: 6.6, z: 0, r: 2.6, ry: 1.5 },
      { x: 1.8, y: 6.0, z: 0.7, r: 1.9, ry: 1.3 },
      { x: -1.7, y: 6.2, z: -0.9, r: 2.0, ry: 1.3 },
      { x: 0.4, y: 5.8, z: -1.9, r: 1.8, ry: 1.2 },
      { x: -0.6, y: 5.9, z: 1.8, r: 1.8, ry: 1.2 },
      { x: 0.3, y: 7.5, z: 0.2, r: 1.6, ry: 0.9 },
    ],
    cards: 120,
    cardSize: [1.7, 2.5],
    core: 0.25,
    coreShade: 0.6,
    flat: 0.25,
    tile: 5,
    leaf: '#56732e',
    bark: '#5e5144',
    limbs: 'fork',
  }),
  // Fan palm: a ringed trunk with a skirt of dead fronds under a round head of fans.
  palm: spec({
    trunk: { height: 7.0, radius: 0.34 },
    blobs: [{ x: 0, y: 7.6, z: 0, r: 2.8, ry: 1.4 }],
    cards: 0,
    cardSize: [1, 1],
    flat: 0,
    tile: 6,
    leaf: '#4d6331',
    bark: '#776b5c',
    bark2: '#5f5547',
    limbs: 'none',
    palm: { fronds: 22, length: 2.7 },
  }),
  // Oleander and boxwood: a low, dense mound.
  shrub: spec({
    trunk: { height: 0.15, radius: 0.05, lean: 0 },
    blobs: [
      { x: 0, y: 0.75, z: 0, r: 0.82, ry: 0.68 },
      { x: 0.5, y: 0.55, z: 0.3, r: 0.55, ry: 0.48 },
      { x: -0.48, y: 0.58, z: -0.32, r: 0.55, ry: 0.48 },
      { x: 0.1, y: 0.5, z: -0.55, r: 0.5, ry: 0.42 },
      { x: -0.2, y: 0.5, z: 0.55, r: 0.5, ry: 0.42 },
    ],
    cards: 50,
    cardSize: [0.8, 1.15],
    core: 0.55,
    coreShade: 0.5,
    flat: 0,
    tile: 7,
    leaf: '#344d22',
    bark: '#4a3d30',
    limbs: 'none',
  }),
};
