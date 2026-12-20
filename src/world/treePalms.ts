import { BufferGeometry, Color, Float32BufferAttribute, Vector3 } from 'three';
import { QUALITY } from '../render/quality';
import { rng, tileSpot } from './treeCrowns';
import { Wood } from './treeWood';

/*
 * Fan palms, after photos of the Washingtonias and windmill palms (Trachycarpus)
 * on Baku's seafront. Each leaf is a long stalk with a fan at its end: the fan a
 * real 3D blade spread round the end of the stalk, its painted segments joined
 * near the middle and split into drooping tips round the edge, its two halves
 * falling away from the midline. Young leaves stand up from the heart, old ones
 * hang; dead ones fold down into the straw skirt of an untrimmed Washingtonia,
 * or are cut back to the diamond "pineapple" of leaf bases on a trimmed one.
 *
 * The palm's atlas tile holds, side by side: the Washingtonia fan and the
 * Trachycarpus fan (each painted unrolled: across the tile round the fan, up the
 * tile from the stalk to the tips), a toothed stalk, and a dead, folded leaf.
 */

const UP = new Vector3(0, 1, 0);

/** A palm form. Sizes in meters at scale 1. */
export interface PalmSpec {
  /** Trunk height to the heart of the crown. */
  height: number;
  /** Trunk radius at breast height. */
  radius: number;
  /** How much the foot swells, as a share of the radius. */
  flare: number;
  /** How far the trunk curves off straight, as a share of its height. */
  lean: number;
  /** Live leaves. */
  fronds: number;
  /** Stalk length and the fan's radius. */
  petiole: number;
  blade: number;
  /** The fan's spread round the end of its stalk (radians). */
  span: number;
  /** How far the fans' tips hang (0 stiff .. 1 limp). */
  droop: number;
  /** The youngest and the oldest live leaves' stalk elevation (radians). */
  rise: [number, number];
  /** How far down the heart the oldest live leaves come out (m). */
  column: number;
  /** Length of the straw skirt of dead leaves under the crown; 0 for none. */
  skirt: number;
  /** Length of the trimmed "pineapple" of leaf bases under the crown; 0 for none. */
  pineapple: number;
  /** Dead leaves still hanging under the live crown. */
  dead: number;
  /** The trunk is wrapped in brown fibre (Trachycarpus) rather than bare and ringed. */
  fibre?: boolean;
  /** The fan painting: 0 Washingtonia, 1 Trachycarpus. */
  fan: 0 | 1;
  bark: string;
}

// ---------------------------------------------------------------------------
// The atlas tile (in the painters' units, 512 across).

const Y0 = 9; // the fans' tips, the stalk's top end, a dead leaf's top
const Y1 = 503; // the fans' and stalk's foot, a dead leaf's ragged end
const FAN: [number, number][] = [[9, 263], [273, 419]];
const STALK: [number, number] = [429, 453];
const DEAD: [number, number] = [463, 503];

interface FanPaint {
  segments: number;
  /** How far out the segments split apart (0 at the stalk, 1 at the tips). */
  split: number;
  hue: [number, number];
  sat: [number, number];
  light: [number, number];
  /** Share of the gaps with a white thread hanging in them (Washingtonia filifera's). */
  threads: number;
  /** The free part of a segment: its half-width just past the split, two-thirds of the way out, and at the point (shares of a segment's width). */
  strap: [number, number, number];
}

const FANS: FanPaint[] = [
  // Washingtonia: about fifty folded segments, split half-way, glossy mid green, a few threads.
  { segments: 46, split: 0.5, hue: [82, 96], sat: [26, 38], light: [19, 30], threads: 0.35, strap: [0.34, 0.24, 0.13] },
  // Trachycarpus: stiff narrow segments split nearly to the stalk, darker and bluer.
  { segments: 34, split: 0.24, hue: [92, 106], sat: [24, 34], light: [18, 29], threads: 0, strap: [0.3, 0.2, 0.1] },
];

/** One fan, unrolled: across [x0, x1] round the fan, from the stalk (bottom) to the tips (top). */
function paintFan(g: CanvasRenderingContext2D, r: () => number, [x0, x1]: [number, number], o: FanPaint): void {
  const H = Y1 - Y0;
  const w = (x1 - x0) / o.segments;
  const Y = (rho: number) => Y1 - rho * H;
  g.lineJoin = 'round';
  // The threads hang from the splits, behind the segments.
  g.strokeStyle = 'rgba(214, 204, 170, 0.85)';
  g.lineWidth = 1.1;
  for (let i = 1; i < o.segments; i++) {
    if (r() > o.threads) continue;
    const x = x0 + i * w;
    const y = Y(o.split * (0.95 + 0.1 * r()));
    g.beginPath();
    g.moveTo(x, y);
    g.bezierCurveTo(x + (r() - 0.5) * w * 2, y - H * 0.08, x + (r() - 0.5) * w * 3, y - H * 0.16, x + (r() - 0.5) * w * 3, y - H * (0.18 + 0.14 * r()));
    g.stroke();
  }
  for (let i = 0; i < o.segments; i++) {
    const u = (i + 0.5) / o.segments;
    const cx = x0 + (i + 0.5) * w;
    const edge = Math.abs(2 * u - 1);
    // The outer segments are the shorter; every tip a little ragged.
    const tip = 1 - 0.16 * edge * edge - 0.05 * r();
    const split = Math.min(o.split * (0.88 + 0.24 * r()) * (1 - 0.12 * edge), tip - 0.12);
    const hue = o.hue[0] + r() * (o.hue[1] - o.hue[0]);
    const sat = o.sat[0] + r() * (o.sat[1] - o.sat[0]);
    // Lighter toward the middle of the fan and out along the segment (younger tissue, more sky).
    const light = o.light[0] + (o.light[1] - o.light[0]) * (0.55 * (1 - edge) + 0.45 * r());
    // Each segment is folded along its midrib: one face catches the light, the other is in shade.
    for (const side of [-1, 1]) {
      const grad = g.createLinearGradient(0, Y(0), 0, Y(tip));
      const l = light + (side < 0 ? 4 : -4);
      grad.addColorStop(0, `hsl(${hue + 6}, ${sat - 6}%, ${l - 6}%)`);
      grad.addColorStop(0.5, `hsl(${hue}, ${sat}%, ${l}%)`);
      grad.addColorStop(1, `hsl(${hue - 4}, ${sat + 2}%, ${l + 3}%)`);
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(cx, Y(0));
      g.lineTo(cx + side * w * 0.56, Y(0));
      // Joined to the neighbour up to the split (overlapping a hair, so no seam shows) ...
      g.lineTo(cx + side * w * 0.56, Y(split));
      // ... then a free strap narrowing to its point.
      g.lineTo(cx + side * w * o.strap[0], Y(split + (tip - split) * 0.12));
      g.lineTo(cx + side * w * o.strap[1], Y(split + (tip - split) * 0.7));
      // The point is split in two.
      g.lineTo(cx + side * w * o.strap[2], Y(tip));
      g.lineTo(cx + side * w * 0.04, Y(tip - 0.05));
      g.lineTo(cx, Y(tip - 0.05));
      g.closePath();
      g.fill();
    }
    // The midrib, a fine pale line, and a dry brown end on some tips.
    g.strokeStyle = `hsla(${hue - 10}, 30%, ${light + 14}%, 0.55)`;
    g.lineWidth = 0.9;
    g.beginPath();
    g.moveTo(cx, Y(0.04));
    g.lineTo(cx, Y(tip - 0.08));
    g.stroke();
    if (r() < 0.12) {
      g.fillStyle = `hsl(${38 + r() * 10}, ${18 + r() * 10}%, ${34 + r() * 10}%)`;
      g.beginPath();
      g.moveTo(cx - w * 0.24, Y(tip - 0.06 - r() * 0.05));
      g.lineTo(cx + w * 0.24, Y(tip - 0.06 - r() * 0.05));
      g.lineTo(cx + w * 0.16, Y(tip));
      g.lineTo(cx, Y(tip - 0.04));
      g.lineTo(cx - w * 0.16, Y(tip));
      g.closePath();
      g.fill();
    }
  }
  // The hastula: a pale crest where the segments meet the stalk.
  g.fillStyle = 'hsl(70, 24%, 40%)';
  g.fillRect(x0, Y(0.035), x1 - x0, Y(0) - Y(0.035));
}

/** The stalk: green-brown, a pale ridge down its back, hooked orange teeth along both edges. */
function paintStalk(g: CanvasRenderingContext2D, r: () => number): void {
  const cx = (STALK[0] + STALK[1]) / 2;
  const half = 4.5;
  g.fillStyle = 'hsl(72, 22%, 30%)';
  g.fillRect(cx - half, Y0, half * 2, Y1 - Y0);
  g.fillStyle = 'hsl(68, 20%, 42%)';
  g.fillRect(cx - 1, Y0, 2, Y1 - Y0);
  // Near its foot the stalk widens into the leaf base, brown and fibrous.
  const grad = g.createLinearGradient(0, Y1 - 70, 0, Y1);
  grad.addColorStop(0, 'hsla(35, 30%, 30%, 0)');
  grad.addColorStop(1, 'hsla(32, 32%, 28%, 1)');
  g.fillStyle = grad;
  g.fillRect(cx - half - 3, Y1 - 70, half * 2 + 6, 70);
  g.fillStyle = 'hsl(26, 55%, 36%)';
  for (let y = Y0 + 30; y < Y1 - 20; y += 13 + r() * 6) {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(cx + s * half, y + 5);
      g.lineTo(cx + s * half, y);
      g.lineTo(cx + s * (half + 4.5), y - 4);
      g.closePath();
      g.fill();
    }
  }
}

/** A dead leaf folded shut and hanging: a brown stalk stub, then straw strands to a ragged end. */
function paintDead(g: CanvasRenderingContext2D, r: () => number): void {
  const cx = (DEAD[0] + DEAD[1]) / 2;
  const half = (DEAD[1] - DEAD[0]) / 2;
  const top = Y0 + 34;
  g.fillStyle = 'hsl(30, 28%, 30%)';
  g.fillRect(cx - 3.5, Y0, 7, top - Y0 + 6);
  // The folded blade: a dark body with lighter strands over it.
  const width = (y: number) => half * Math.min(0.28 + ((y - top) / 150) * 0.72, 0.95);
  g.fillStyle = 'hsl(28, 22%, 15%)';
  g.beginPath();
  g.moveTo(cx - 4, top);
  for (let y = top; y <= Y1 - 70; y += 8) g.lineTo(cx - width(y), y);
  for (let y = Y1 - 70; y >= top; y -= 8) g.lineTo(cx + width(y), y);
  g.closePath();
  g.fill();
  const strands = 13;
  for (let i = 0; i < strands; i++) {
    const s = (i + 0.5) / strands - 0.5;
    const end = Y1 - 40 * r();
    const light = 27 + r() * 18;
    g.strokeStyle = r() < 0.35 ? `hsl(35, ${6 + r() * 8}%, ${light + 4}%)` : `hsl(${30 + r() * 8}, ${18 + r() * 14}%, ${light}%)`;
    g.lineWidth = 2.2 + r() * 1.4;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(cx + s * 8, top);
    const wob = (r() - 0.5) * 6;
    g.bezierCurveTo(cx + s * half * 1.6 + wob, top + 120, cx + s * half * 1.8 - wob, end - 150, cx + s * half * 1.5 + (r() - 0.5) * 8, end);
    g.stroke();
  }
}

/** The palm tile of the leaf atlas. */
export function paintPalmTile(g: CanvasRenderingContext2D, r: () => number): void {
  FAN.forEach((span, k) => paintFan(g, r, span, FANS[k]));
  paintStalk(g, r);
  paintDead(g, r);
}

// ---------------------------------------------------------------------------
// The model.

/** How much of a palm each level of detail builds. */
interface Detail {
  /** Share of the leaves. */
  fronds: number;
  /** Spokes round each fan, and the rings out along them (shares of its radius). */
  spokes: number;
  rows: number[];
  /** The stalk: 2 two crossed strips in two pieces, 1 one flat strip. */
  stalk: 1 | 2;
  /** The fan grows this much to make up for the leaves left out. */
  grow: number;
  skirtCards: number;
  dead: number;
  sides: number;
  rings: number;
  spears: number;
}

const NEAR: Detail = QUALITY.low
  ? { fronds: 0.55, spokes: 4, rows: [0.45, 0.75, 1], stalk: 1, grow: 1.1, skirtCards: 10, dead: 0.5, sides: 6, rings: 8, spears: 1 }
  : { fronds: 1, spokes: 8, rows: [0.3, 0.55, 0.78, 1], stalk: 2, grow: 1, skirtCards: 28, dead: 1, sides: 10, rings: 18, spears: 2 };
const MID: Detail = QUALITY.low
  ? { fronds: 0.3, spokes: 3, rows: [0.55, 1], stalk: 1, grow: 1.26, skirtCards: 4, dead: 0.17, sides: 4, rings: 3, spears: 0 }
  : { fronds: 0.55, spokes: 4, rows: [0.5, 1], stalk: 1, grow: 1.14, skirtCards: 10, dead: 0.5, sides: 5, rings: 6, spears: 0 };

/** Leaf geometry: position, normal, uv, color; never thinned. */
class Leaves {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  vert(p: Vector3, n: Vector3, [u, v]: [number, number], c: Color): number {
    this.pos.push(p.x, p.y, p.z);
    this.nrm.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c.r, c.g, c.b);
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d);
  }

  /** The widest reach from the trunk's axis (meters). */
  reach(): number {
    let m = 0;
    for (let i = 0; i < this.pos.length; i += 3) m = Math.max(m, Math.hypot(this.pos[i], this.pos[i + 2]));
    return m;
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aCard', new Float32BufferAttribute(new Float32Array(this.pos.length / 3).fill(-1), 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** One leaf's skeleton, shared by the levels of detail. */
interface Frond {
  az: number;
  /** 0 the youngest .. 1 the oldest. */
  t: number;
  elev: number;
  petiole: number;
  blade: number;
  /** How far the stalk sags, and the fan bends down off it (radians). */
  sag: number;
  bend: number;
  roll: number;
  droop: number;
  shade: number;
}

/** Bark codes read by the tree material (see treeMaterials). */
export const BARK = { rings: 3, boots: 4, thatch: 5, fibre: 6 } as const;

export interface PalmGeometries {
  near: { leaves: BufferGeometry; wood: BufferGeometry };
  mid: { leaves: BufferGeometry; wood: BufferGeometry };
  /** For the far palm: the heart's height, how far the skirt or pineapple hangs under it, and the crown's reach. */
  fit: [number, number, number];
}

/** A fan palm: trunk, skirt or pineapple, and its crown of fans, near and mid. */
export function growPalm(f: PalmSpec, seed: number, tile: number): PalmGeometries {
  const r = rng(seed);
  const h = f.height;
  const R = f.radius;
  const la = r() * Math.PI * 2;
  const lean = f.lean * (0.5 + r());
  const axis = (y: number): Vector3 => {
    const o = lean * h * Math.pow(Math.min(Math.max(y / h, 0), 1.2), 1.6);
    return new Vector3(Math.cos(la) * o, y, Math.sin(la) * o);
  };
  const heart = axis(h);

  // The leaves' skeletons: young ones up from the top of the heart, old ones lower and out.
  const fronds: Frond[] = [];
  for (let k = 0; k < f.fronds; k++) {
    const t = (k + 0.5) / f.fronds;
    fronds.push({
      az: k * 2.39996 + (r() - 0.5) * 0.35,
      t,
      elev: f.rise[0] + (f.rise[1] - f.rise[0]) * Math.pow(t, 0.85) + (r() - 0.5) * 0.22,
      petiole: f.petiole * (0.85 + 0.3 * r()) * (0.8 + 0.3 * t),
      blade: f.blade * (0.88 + 0.24 * r()) * (t < 0.12 ? 0.8 : 1),
      sag: (0.06 + 0.2 * t) * (0.4 + f.droop),
      bend: (0.08 + 0.32 * t) * (0.4 + 0.6 * f.droop),
      roll: (r() - 0.5) * 0.7,
      droop: (0.45 + 0.4 * t) * f.droop * (0.8 + 0.4 * r()),
      shade: 0.92 + 0.16 * r(),
    });
  }
  const deadAz = Array.from({ length: f.dead }, () => r() * Math.PI * 2);
  const crownBottom = h - f.column;

  const build = (d: Detail, rr: () => number): { leaves: BufferGeometry; wood: BufferGeometry; reach: number } => {
    const L = new Leaves();
    const w = new Wood();
    const c = new Color();
    const p = new Vector3();
    const n = new Vector3();
    const q = new Vector3();
    const radial = new Vector3();
    const side = new Vector3();
    const a = new Vector3();
    const out = new Vector3();
    const fanU = FAN[f.fan];
    const dir = (e: number, v: Vector3) => v.copy(radial).multiplyScalar(Math.cos(e)).addScaledVector(UP, Math.sin(e));
    const keep = Math.max(Math.round(fronds.length * d.fronds), 4);
    const center = heart.clone().addScaledVector(UP, 0.3);

    for (let k = 0; k < keep; k++) {
      const fr = fronds[Math.min(Math.round((k * fronds.length) / keep), fronds.length - 1)];
      radial.set(Math.cos(fr.az), 0, Math.sin(fr.az));
      side.set(-Math.sin(fr.az), 0, Math.cos(fr.az));
      // The stalk: from the heart (older leaves lower on it), sagging a little along its length.
      const base = heart.clone().addScaledVector(radial, R * 0.5).addScaledVector(UP, 0.3 - fr.t * (h - crownBottom));
      const p1 = base.clone().addScaledVector(dir(fr.elev - fr.sag * 0.25, q), fr.petiole * 0.5);
      const hast = p1.clone().addScaledVector(dir(fr.elev - fr.sag * 0.75, q), fr.petiole * 0.5);
      const pts = d.stalk === 2 ? [base, p1, hast] : [base, hast];
      // The stalk's color: green, browner toward the old leaves.
      c.setRGB(1, 1, 1).multiplyScalar(0.8 + 0.2 * (1 - fr.t));
      const width = d.stalk === 2 ? 0.065 : 0.09;
      const strips = d.stalk === 2 ? [side, null] : [side];
      for (const across of strips) {
        let prev: [number, number] | null = null;
        pts.forEach((pt, i) => {
          const along = q.copy(pts[Math.min(i + 1, pts.length - 1)]).sub(pts[Math.max(i - 1, 0)]).normalize();
          const wdir = across ? p.copy(across) : p.copy(along).cross(side).normalize();
          n.copy(radial).addScaledVector(UP, 0.6).normalize();
          const v = Y1 - ((Y1 - Y0) * i) / (pts.length - 1);
          const l = L.vert(out.copy(pt).addScaledVector(wdir, -width), n, tileSpot(tile, STALK[0], v), c);
          const rgt = L.vert(out.copy(pt).addScaledVector(wdir, width), n, tileSpot(tile, STALK[1], v), c);
          if (prev) L.quad(prev[0], prev[1], rgt, l);
          prev = [l, rgt];
        });
      }

      // The fan: held up off the end of its stalk, facing out (the old ones hanging); its halves spread round its midline.
      const eb = fr.elev - fr.sag + (1.45 - fr.elev) * 0.32 * (1 - fr.t) - fr.bend;
      dir(eb, a);
      const nn = new Vector3().crossVectors(side, a).normalize();
      const ss = side.clone().multiplyScalar(Math.cos(fr.roll)).addScaledVector(nn, Math.sin(fr.roll));
      nn.multiplyScalar(Math.cos(fr.roll)).addScaledVector(side, -Math.sin(fr.roll));
      // Face the fan's normal away from the trunk (both faces are lit alike).
      out.copy(radial).addScaledVector(UP, 0.6);
      if (nn.dot(out) < 0) nn.negate();
      const blade = fr.blade * d.grow;
      const span = f.span * (d.grow > 1 ? 1.06 : 1);
      const fold = 0.14 * (1 - 0.4 * fr.t);
      const shade = (0.7 + 0.3 * (1 - fr.t)) * fr.shade;
      const old = Math.max(fr.t - 0.8, 0) / 0.2;
      const hub = L.vert(hast, nn, tileSpot(tile, (fanU[0] + fanU[1]) / 2, Y1), c.setRGB(shade * 0.8, shade * 0.8, shade * 0.75));
      const rows: number[][] = [];
      for (let j = 0; j <= d.spokes; j++) {
        const phi = (j / d.spokes - 0.5) * span;
        const spoke = q.copy(a).multiplyScalar(Math.cos(phi)).addScaledVector(ss, Math.sin(phi));
        const row: number[] = [];
        for (const rho of d.rows) {
          p.copy(hast).addScaledVector(spoke, blade * rho);
          // The halves fall away from the midline; the tips hang.
          p.addScaledVector(nn, -fold * blade * rho * (1 - Math.cos(phi)));
          // The segments are stiff to about half-way and hang beyond, the outer ones the more.
          const hang = Math.max(rho - 0.42, 0) / 0.58;
          p.addScaledVector(UP, -fr.droop * blade * hang * hang * (0.75 + 0.35 * Math.abs(Math.sin(phi))));
          n.copy(p).sub(center).normalize().multiplyScalar(0.45).addScaledVector(nn, 0.55).normalize();
          // Darker toward the heart and low in the crown; the oldest leaves yellowing.
          const ao = 0.72 + 0.28 * Math.min(rho * 1.3, 1);
          c.setRGB(shade * ao * (1 + 0.35 * old), shade * ao * (1 + 0.1 * old), shade * ao * (1 - 0.3 * old));
          row.push(L.vert(p, n, tileSpot(tile, fanU[0] + ((fanU[1] - fanU[0]) * j) / d.spokes, Y1 - (Y1 - Y0) * rho), c));
        }
        rows.push(row);
      }
      for (let j = 0; j < d.spokes; j++) {
        L.tri(hub, rows[j][0], rows[j + 1][0]);
        for (let m = 1; m < d.rows.length; m++) L.quad(rows[j][m - 1], rows[j][m], rows[j + 1][m], rows[j + 1][m - 1]);
      }
    }

    // Spears: the next leaves, still folded, standing straight up out of the heart.
    for (let s = 0; s < d.spears; s++) {
      const az = rr() * Math.PI;
      const tilt = new Vector3(Math.cos(az) * 0.12, 1, Math.sin(az) * 0.12).normalize();
      const foot = heart.clone().addScaledVector(UP, 0.2);
      const top = foot.clone().addScaledVector(tilt, f.blade * 1.2);
      for (const across of [new Vector3(-Math.sin(az), 0, Math.cos(az)), new Vector3(Math.cos(az), 0, Math.sin(az))]) {
        const u0 = fanU[0] + (fanU[1] - fanU[0]) * 0.44;
        const u1 = fanU[0] + (fanU[1] - fanU[0]) * 0.56;
        n.copy(across).cross(tilt).normalize();
        c.setRGB(1.15, 1.18, 0.9);
        const v0 = L.vert(out.copy(foot).addScaledVector(across, -0.09), n, tileSpot(tile, u0, Y1), c);
        const v1 = L.vert(out.copy(foot).addScaledVector(across, 0.09), n, tileSpot(tile, u1, Y1), c);
        const v2 = L.vert(out.copy(top).addScaledVector(across, 0.03), n, tileSpot(tile, u1, Y0), c);
        const v3 = L.vert(out.copy(top).addScaledVector(across, -0.03), n, tileSpot(tile, u0, Y0), c);
        L.quad(v0, v1, v2, v3);
      }
    }

    /** A hanging dead leaf: a card from `top`, hanging `len` down, bowed out a little. */
    const hangCard = (top: Vector3, rad: Vector3, len: number, wid: number, out1: number, out2: number, shade: number): void => {
      const across = new Vector3(-rad.z, 0, rad.x);
      const mid = top.clone().addScaledVector(UP, -len * 0.45).addScaledVector(rad, out1);
      const foot = mid.clone().addScaledVector(UP, -len * 0.55).addScaledVector(rad, out2);
      n.copy(rad).addScaledVector(UP, 0.15).normalize();
      c.setRGB(shade, shade, shade);
      const vs: number[] = [];
      [top, mid, foot].forEach((pt, i) => {
        const v = Y0 + ((Y1 - Y0) * i) / 2;
        const ww = wid * (i === 0 ? 0.45 : 1);
        vs.push(L.vert(out.copy(pt).addScaledVector(across, -ww), n, tileSpot(tile, DEAD[0], v), c));
        vs.push(L.vert(out.copy(pt).addScaledVector(across, ww), n, tileSpot(tile, DEAD[1], v), c));
      });
      L.quad(vs[0], vs[1], vs[3], vs[2]);
      L.quad(vs[2], vs[3], vs[5], vs[4]);
    };

    // Dead leaves still hanging under the live crown.
    const nDead = Math.round(deadAz.length * d.dead);
    for (let k = 0; k < nDead; k++) {
      const az = deadAz[k];
      radial.set(Math.cos(az), 0, Math.sin(az));
      const top = axis(crownBottom + 0.2).addScaledVector(radial, R * 1.6 + 0.35);
      hangCard(top, radial.clone(), (f.blade + 0.35) * (0.9 + 0.3 * rr()), 0.2, 0.14, -0.06, 0.75 + 0.2 * rr());
    }

    // The trunk: flared at the foot, tapering a little, ringed (or wrapped in fibre).
    const trunkTop = f.skirt > 0 ? h - f.skirt + 0.3 : f.pineapple > 0 ? h - f.pineapple + 0.15 : h - 0.2;
    const tPts: Vector3[] = [];
    const tRad: number[] = [];
    for (let i = 0; i <= d.rings; i++) {
      const y = -0.4 + ((trunkTop + 0.4) * i) / d.rings;
      tPts.push(axis(y));
      const foot = Math.pow(Math.max(1 - (y + 0.4) / 1.5, 0), 2);
      tRad.push(R * (1 - 0.14 * Math.min(y / h, 1)) * (1 + f.flare * foot) * (f.fibre ? 1.25 : 1));
    }
    const bark = new Color(f.bark);
    w.tube(tPts, tRad, d.sides, (pt) => c.copy(bark).multiplyScalar(0.78 + 0.3 * Math.min(Math.max(pt.y / h, 0), 1)), f.fibre ? BARK.fibre : BARK.rings);

    // The heart: the leaf bases wrapped round the top of the trunk.
    const shaft = [axis(crownBottom - 0.1), axis(h - 0.1), axis(h + 0.4)];
    const boots = new Color(f.fibre ? '#4e3e2e' : '#5a4c38');
    w.tube(shaft, [R * 1.15, R * 1.3, R * 0.7], d.sides, (pt) => c.copy(boots).multiplyScalar(0.7 + 0.35 * Math.min(Math.max((pt.y - crownBottom) / 1.2, 0), 1)), BARK.boots);

    if (f.pineapple > 0) {
      // The trimmed palm's "pineapple": the cut leaf bases in a neat diamond pattern, swelling under the crown.
      const pPts: Vector3[] = [];
      const pRad: number[] = [];
      const n2 = Math.max(Math.round(d.rings * 0.45), 3);
      for (let i = 0; i <= n2; i++) {
        const s = i / n2;
        pPts.push(axis(h - f.pineapple + (f.pineapple + 0.05) * s));
        pRad.push(R * (1.0 + 0.42 * Math.pow(Math.sin(Math.PI * Math.min(s * 0.62, 1)), 0.8)));
      }
      const tan = new Color('#8b7a5e');
      w.tube(pPts, pRad, d.sides, (pt) => c.copy(tan).multiplyScalar(0.8 + 0.25 * Math.min(Math.max((pt.y - h + f.pineapple) / f.pineapple, 0), 1)), BARK.boots);
    }

    if (f.skirt > 0) {
      // The skirt: dead leaves folded down round the trunk, from inside the crown (where their
      // stalks still hold them out) swelling under it and tucked in round the trunk at the foot.
      const y0 = h - f.skirt;
      const y1 = h + 0.15;
      const wide = 0.9;
      const prof = (s: number): number => {
        if (s < 0.06) return R * (1.05 + (0.65 * s) / 0.06);
        if (s < 0.7) return R * 1.7 + (wide - R * 1.7) * Math.pow(Math.sin((Math.PI / 2) * ((s - 0.06) / 0.64)), 0.8);
        return wide + (R * 1.4 - wide) * Math.pow((s - 0.7) / 0.3, 1.5);
      };
      const sPts: Vector3[] = [];
      const sRad: number[] = [];
      for (const s of d.sides > 6 ? [0, 0.06, 0.3, 0.55, 0.75, 0.9, 1] : [0, 0.06, 0.45, 0.75, 1]) {
        sPts.push(axis(y0 + (y1 - y0) * s));
        sRad.push(prof(s));
      }
      const straw = new Color('#6f5b3f');
      // Lightest half-way down; shaded under the crown and tucked into shadow at the foot.
      w.tube(sPts, sRad, d.sides, (pt) => c.copy(straw).multiplyScalar(0.55 + 0.45 * Math.sin(Math.PI * Math.min(Math.max((pt.y - y0) / (y1 - y0), 0), 1) * 0.9 + 0.15)), BARK.thatch);
      // Over it, the dead leaves' ragged ends in two tiers: the upper bowing out from the heart.
      const per = Math.max(Math.round(d.skirtCards / 2), 3);
      for (const tier of [0, 1]) {
        for (let i = 0; i < per; i++) {
          const az = ((i + 0.5 * tier + (rr() - 0.5) * 0.4) / per) * Math.PI * 2;
          radial.set(Math.cos(az), 0, Math.sin(az));
          if (tier === 0) {
            const top = axis(h + 0.05).addScaledVector(radial, R * 1.5);
            hangCard(top, radial.clone(), f.skirt * 0.62 + 0.2 * rr(), (Math.PI * wide * 1.3) / per, wide - R * 1.5 + 0.06, -0.06, 0.72);
          } else {
            const yTop = h - f.skirt * 0.42;
            const top = axis(yTop).addScaledVector(radial, prof((yTop - y0) / (y1 - y0)) + 0.04);
            hangCard(top, radial.clone(), f.skirt * 0.6 + 0.2 * rr(), (Math.PI * wide * 1.25) / per, 0.01, -0.16, 0.92);
          }
        }
      }
    }
    return { leaves: L.geometry(), wood: w.geometry(), reach: L.reach() };
  };

  const near = build(NEAR, rng(seed + 7));
  const mid = build(MID, rng(seed + 7));
  return {
    near: { leaves: near.leaves, wood: near.wood },
    mid: { leaves: mid.leaves, wood: mid.wood },
    fit: [h, f.skirt > 0 ? f.skirt : f.pineapple > 0 ? f.pineapple : 0.6, near.reach * 0.92],
  };
}
