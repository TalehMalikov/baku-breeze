import { BufferGeometry, Color, ExtrudeGeometry, Float32BufferAttribute, LatheGeometry, Shape, SphereGeometry, TubeGeometry, CatmullRomCurve3, Vector2, Vector3, CylinderGeometry } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from '../treeCrowns';
import { LedBuilder } from './leds';
import { decorPart } from './materials';

/**
 * A city's New Year tree, the kind put up on a square: a steel mast carrying
 * tier on tier of fir boughs, each tier a skirt sloping down and out to a
 * ring of drooping tips, the tiers narrowing to a leader under the star. The
 * boughs are alpha-tested cards painted with needles (firTexture.ts), laid
 * like shingles round each tier, two rings deep, over a dark core that
 * stops the eye going through. Drop lights hang from the top over the tier
 * tips, baubles hang from the tips and gold bead swags loop between them.
 * Geometry is local: the tree's foot at the origin, y up.
 */

export interface FirSpec {
  /** Meters from the foot to the top of the foliage (the star stands above). */
  height: number;
  /** Radius of the lowest tier's tips. */
  radius: number;
  /** Height of the lowest tier's tips. */
  skirt: number;
  tiers: number;
  /** Length of one bough card (they're laid in rings round each tier). */
  bough: number;
  seed: number;
  /** Drop-light strings round the tree and meters between their bulbs (0 strings: none). */
  strings: number;
  ledSpacing: number;
  /** How far out of the tips the strings hang, as a share of the usual (coarse trees, whose boughs read smaller than they are: less). */
  ledOut?: number;
  /** Baubles: share of the outer tips carrying one, and their radius range in meters. */
  baubles: number;
  baubleSize: [number, number];
  /** Gold bead swags between the tips: one every this many outer boughs (0: none). */
  swagEvery: number;
  /** The star's height in meters (0: none). */
  star: number;
  /** The baubles' colors and their shares (else red, gold, champagne and the odd blue). */
  palette?: [Color, number][];
}

export interface FirParts {
  foliage: BufferGeometry;
  decor: BufferGeometry | null;
  /** The star on top (for the decor material), apart so it can be shown from afar. */
  star: BufferGeometry | null;
  /** The outline through the tier tips: radius at a height (for placing things on the tree). */
  envelope: (y: number) => number;
}

const SLOPE = 0.72; // rise per meter in toward the trunk of each tier's skirt (about 36 degrees)

/** Bauble colors, as on Baku's big trees: deep red, gold and champagne silver, with the odd dark blue. */
const BAUBLES: [Color, number][] = [
  [new Color(0.46, 0.03, 0.035), 0.34],
  [new Color(1.0, 0.7, 0.3), 0.4],
  [new Color(0.86, 0.84, 0.8), 0.2],
  [new Color(0.06, 0.12, 0.42), 0.06],
];
const GOLD = new Color(1.0, 0.72, 0.33);

function pick(r: number, palette: [Color, number][] = BAUBLES): Color {
  let acc = 0;
  for (const [c, w] of palette) {
    acc += w;
    if (r < acc) return c;
  }
  return palette[0][0];
}

/** The five-pointed star with a beveled, faceted face, standing in the xy plane, its foot at the origin. */
export function starGeometry(height: number): BufferGeometry {
  const s = new Shape();
  const outer = 0.5;
  const inner = 0.21;
  for (let k = 0; k < 10; k++) {
    const a = Math.PI / 2 + (k * Math.PI) / 5;
    const r = k % 2 ? inner : outer;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (k) s.lineTo(x, y);
    else s.moveTo(x, y);
  }
  const g = new ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.06, bevelSegments: 1, steps: 1 });
  g.translate(0, 0, -0.02);
  g.computeVertexNormals();
  const k = height / (2 * outer * 0.95);
  g.scale(k, k, k);
  g.translate(0, outer * 0.81 * k, 0);
  return g;
}

/** A string of gold beads along the points: a thin tube pinched every 9 cm. */
function beads(pts: Vector3[], span: number): BufferGeometry {
  const segments = Math.max(8, Math.round((span * 1.15) / 0.06));
  const radial = 3;
  const tube = new TubeGeometry(new CatmullRomCurve3(pts), segments, 0.028, radial, false);
  const p = tube.getAttribute('position');
  const ring = radial + 1;
  const c = new Vector3();
  const v = new Vector3();
  for (let i = 0; i <= segments; i++) {
    c.set(0, 0, 0);
    for (let k = 0; k < radial; k++) c.add(v.fromBufferAttribute(p, i * ring + k));
    c.multiplyScalar(1 / radial);
    const pinch = i % 2 ? 1 : 0.35;
    for (let k = 0; k < ring; k++) {
      v.fromBufferAttribute(p, i * ring + k).sub(c).multiplyScalar(pinch).add(c);
      p.setXYZ(i * ring + k, v.x, v.y, v.z);
    }
  }
  tube.computeVertexNormals();
  return tube;
}

/** Builds the tree; LEDs go into `leds` (positions local to the tree, offset by `at`). */
export function buildFir(spec: FirSpec, leds: LedBuilder | null, at: Vector3): FirParts {
  const rand = rng(spec.seed);
  const { height, radius, skirt, tiers, bough } = spec;
  const top = height - bough * 0.4;
  // Tier tips: evenly up the tree, the radius falling a little faster than a straight cone near the top.
  const tips: [number, number][] = [];
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const y = skirt + (top - skirt) * f;
    const r = Math.max(radius * (1 - f) ** 0.9 + bough * 0.2 * (1 - f), bough * 0.35);
    tips.push([r, y]);
  }
  const envelope = (y: number): number => {
    if (y <= tips[0][1]) return tips[0][0];
    for (let t = 1; t < tips.length; t++) {
      if (y <= tips[t][1]) {
        const [r0, y0] = tips[t - 1];
        const [r1, y1] = tips[t];
        return r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
      }
    }
    return Math.max(0, tips[tips.length - 1][0] * (1 - (y - top) / (height - top)));
  };

  // --- Foliage cards.
  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const outerTips: { x: number; y: number; z: number; a: number; tier: number }[] = [];
  const COLS = 4; // along the bough
  const ROWS = 2; // across it
  const p = new Vector3();
  const n = new Vector3();
  /**
   * One card: from the base point along `dir` (unit, outward and down), `len` long and `wid` wide,
   * rolled by `roll` about its own axis, drooping `droop` meters at the tip; variant 0 full, 1 loose.
   */
  const card = (base: Vector3, azimuth: number, pitch: number, len: number, wid: number, roll: number, droop: number, arch: number, variant: number, shade: number, tint: number): void => {
    const ca = Math.cos(azimuth);
    const sa = Math.sin(azimuth);
    // Outward (radial) and sideways (tangential) unit vectors.
    const ox = ca;
    const oz = sa;
    const sx = -sa;
    const sz = ca;
    const cp = Math.cos(pitch);
    const spch = Math.sin(pitch);
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const v0 = pos.length / 3;
    const u0 = variant * 0.5;
    for (let i = 0; i <= COLS; i++) {
      const s = i / COLS;
      const along = s * len;
      const sag = droop * s * s;
      for (let j = 0; j <= ROWS; j++) {
        const v = j / ROWS - 0.5;
        const across = v * wid;
        const bend = -arch * v * v * wid;
        // In the card's frame: a = along, b = across (rolled), c = up (rolled).
        const b = across * cr - bend * sr;
        const c = across * sr + bend * cr - sag;
        // Along runs outward and down at `pitch`; c is perpendicular, in the radial plane.
        const radial = along * cp + c * spch;
        const up = -along * spch + c * cp;
        p.set(base.x + ox * radial + sx * b, base.y + up, base.z + oz * radial + sz * b);
        pos.push(p.x, p.y, p.z);
        // Normals: mostly out of the tree (so it shades as one dense mass), a little of the card's own.
        const rr = Math.hypot(p.x, p.z) || 1;
        n.set(p.x / rr, 0.55, p.z / rr).normalize();
        const cnx = ox * spch * cr - sx * sr;
        const cny = cp * cr;
        const cnz = oz * spch * cr - sz * sr;
        n.x = n.x * 0.75 + cnx * 0.25;
        n.y = n.y * 0.75 + cny * 0.25;
        n.z = n.z * 0.75 + cnz * 0.25;
        n.normalize();
        nrm.push(n.x, n.y, n.z);
        uv.push(u0 + s * 0.5 * 0.985, 0.5 + v * 0.98);
        // Darker in toward the trunk and under the tier above.
        const ao = shade * (0.5 + 0.5 * s);
        col.push(ao * tint * 0.97, ao * tint, ao * (2 - tint) * 0.96);
      }
    }
    for (let i = 0; i < COLS; i++) {
      for (let j = 0; j < ROWS; j++) {
        const a = v0 + i * (ROWS + 1) + j;
        const b = a + ROWS + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  };

  const base = new Vector3();
  for (let t = 0; t < tiers; t++) {
    const [rTip, yTip] = tips[t];
    const f = t / (tiers - 1);
    const len = bough * (1 - 0.45 * f);
    const wid = len * 0.78;
    // Rings in from the tips, until the tier above hides them.
    const rings = rTip > len * 1.6 ? 2 : 1;
    const shadeTier = 0.66 + 0.2 * f;
    for (let ring = 0; ring < rings; ring++) {
      const rEnd = rTip - ring * len * 0.62;
      const rStart = Math.max(rEnd - len * 0.92, 0.05);
      const reach = rEnd - rStart;
      const pitch = Math.atan2(SLOPE * reach + (ring ? 0 : 0.1), reach) * (ring ? 1 : 0.85);
      const count = Math.max(5, Math.round((2 * Math.PI * (rStart + reach * 0.7)) / (wid * (ring ? 0.62 : 0.5))));
      const phase = rand() * Math.PI * 2;
      for (let k = 0; k < count; k++) {
        const az = phase + ((k + (rand() - 0.5) * 0.6) / count) * Math.PI * 2;
        const jitterR = (rand() - 0.5) * 0.12 * len;
        const rs = rStart + jitterR;
        base.set(Math.cos(az) * rs, yTip + SLOPE * reach + (rand() - 0.5) * 0.36 * len + ring * 0.04, Math.sin(az) * rs);
        const l = reach * (0.94 + rand() * 0.14) + (ring ? 0 : 0.12 * len);
        const droop = ring ? 0.06 * len : (0.16 + rand() * 0.1) * len;
        const shade = shadeTier * (ring ? 0.6 : 1) * (0.75 + rand() * 0.38);
        const tint = 0.93 + rand() * 0.12;
        const variant = rand() < 0.35 ? 1 : 0;
        card(base, az + (rand() - 0.5) * 0.14, pitch + (rand() - 0.5) * 0.36, l, wid * (0.9 + rand() * 0.2), (rand() - 0.5) * 0.35, droop, 0.3, variant, shade, tint);
        // A second card rolled up steeply for depth seen from the side (and from below).
        if (rand() < 0.7) {
          const side = rand() < 0.5 ? -1 : 1;
          card(base, az + side * 0.08, pitch + 0.05, l * 0.88, wid * 0.8, side * (1.0 + rand() * 0.25), droop * 0.8, 0.2, 1 - variant, shade * 0.9, tint);
        }
        if (!ring) {
          const tr = rs + Math.cos(pitch) * l * 0.98;
          const ty = base.y - Math.sin(pitch) * l - droop * 0.9;
          outerTips.push({ x: Math.cos(az) * tr, y: ty, z: Math.sin(az) * tr, a: az, tier: t });
        }
      }
    }
    // Boughs between this tier and the next, so the tiers read as a fir's whorls rather than a stack of skirts.
    if (t + 1 < tiers) {
      const gap = tips[t + 1][1] - yTip;
      const count = Math.round((2 * Math.PI * rTip) / (wid * 1.6));
      for (let k = 0; k < count; k++) {
        const yEnd = yTip + gap * (0.3 + rand() * 0.35);
        const rEnd = envelope(yEnd) - len * 0.12;
        const l = len * (0.7 + rand() * 0.2);
        const rs = Math.max(rEnd - l * 0.85, 0.05);
        const reach = rEnd - rs;
        const pitch = Math.atan2(SLOPE * reach, reach) * 0.8 + (rand() - 0.5) * 0.3;
        const az = rand() * Math.PI * 2;
        base.set(Math.cos(az) * rs, yEnd + Math.tan(pitch) * reach, Math.sin(az) * rs);
        card(base, az, pitch, l, wid * 0.85, (rand() - 0.5) * 0.5, 0.12 * l, 0.3, rand() < 0.5 ? 1 : 0, shadeTier * (0.7 + rand() * 0.3), 0.93 + rand() * 0.12);
      }
    }
  }
  // The leader: a few upright sprays at the very top.
  for (let k = 0; k < 6; k++) {
    const az = (k / 6) * Math.PI * 2 + rand() * 0.5;
    base.set(0, top - 0.1, 0);
    card(base, az, -1.25, height - top + 0.25, bough * 0.35, 0, 0, 0.1, 1, 1.0, 1.0);
  }

  const cards = new BufferGeometry();
  cards.setAttribute('position', new Float32BufferAttribute(pos, 3));
  cards.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
  cards.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  cards.setAttribute('color', new Float32BufferAttribute(col, 3));
  cards.setIndex(idx);

  // The dark core, just inside the boughs, so nothing shows through the gaps between them.
  const profile: Vector2[] = [new Vector2(0.001, top + 0.2)];
  for (let t = tiers - 1; t >= 0; t--) {
    const [r, y] = tips[t];
    const len = bough * (1 - (0.45 * t) / (tiers - 1));
    profile.push(new Vector2(Math.max(r - len * 0.85, 0.05), y + SLOPE * len * 0.4));
    profile.push(new Vector2(Math.max(r - len * 1.2, 0.05), y - 0.05));
  }
  profile.push(new Vector2(0.15, 0));
  const core = new LatheGeometry(profile, 20).toNonIndexed();
  {
    const cp = core.getAttribute('position');
    const cn = core.getAttribute('normal');
    const cc = new Float32Array(cp.count * 3);
    const cu = new Float32Array(cp.count * 2);
    for (let i = 0; i < cp.count; i++) {
      cc.set([0.32, 0.34, 0.3], i * 3);
      // Sample the bough atlas' stem (opaque dark wood-green), so the core passes the alpha test.
      cu.set([0.02, 0.5], i * 2);
      const rr = Math.hypot(cp.getX(i), cp.getZ(i)) || 1;
      cn.setXYZ(i, cp.getX(i) / rr, 0.4, cp.getZ(i) / rr);
    }
    core.setAttribute('color', new Float32BufferAttribute(cc, 3));
    core.setAttribute('uv', new Float32BufferAttribute(cu, 2));
    core.normalizeNormals();
  }
  const foliage = mergeGeometries([cards.toNonIndexed(), core]);
  if (!foliage) throw new Error('Could not merge the fir');
  foliage.computeBoundingSphere();

  // --- Decorations.
  const decor: BufferGeometry[] = [];
  if (spec.baubles > 0) {
    const sphere = new SphereGeometry(1, 9, 6);
    const cap = new CylinderGeometry(0.16, 0.2, 0.22, 6, 1, true);
    for (const tip of outerTips) {
      if (rand() > spec.baubles) continue;
      const f = tip.tier / (tiers - 1);
      const [s0, s1] = spec.baubleSize;
      const r = (s0 + (s1 - s0) * rand()) * (1 - 0.35 * f);
      const c = pick(rand(), spec.palette);
      // Hung just in from the tip, half in among the needles.
      const out = -0.1 - r * 0.5;
      const bx = tip.x + Math.cos(tip.a) * out;
      const bz = tip.z + Math.sin(tip.a) * out;
      const by = tip.y - r * 0.6;
      decor.push(decorPart(sphere.clone().scale(r, r, r).translate(bx, by, bz), c, 1, 0));
      decor.push(decorPart(cap.clone().scale(r, r, r).translate(bx, by + r * 1.02, bz), GOLD, 0.9, 0));
    }
  }
  if (spec.swagEvery > 0) {
    // Gold bead garlands looping between every few tips round each tier.
    const byTier = new Map<number, typeof outerTips>();
    for (const tip of outerTips) {
      const list = byTier.get(tip.tier) ?? [];
      list.push(tip);
      byTier.set(tip.tier, list);
    }
    for (const [tier, list] of byTier) {
      if (tier === tiers - 1) continue;
      list.sort((a, b) => a.a - b.a);
      const every = Math.max(2, Math.round(spec.swagEvery * (list.length / 30) ** 0.5));
      for (let k = 0; k < list.length; k += every) {
        const a = list[k];
        const b = list[(k + every) % list.length];
        const pa = new Vector3(a.x, a.y + 0.05, a.z);
        const pb = new Vector3(b.x, b.y + 0.05, b.z);
        const span = pa.distanceTo(pb);
        const pts: Vector3[] = [];
        for (let i = 0; i <= 10; i++) {
          const t = i / 10;
          const q = new Vector3().lerpVectors(pa, pb, t);
          // Bulging out a little round the tree, sagging in the middle.
          const rr = Math.hypot(q.x, q.z) || 1;
          const bulge = 0.06 * span * 4 * t * (1 - t) * 0.25;
          q.x += (q.x / rr) * bulge;
          q.z += (q.z / rr) * bulge;
          q.y -= 0.22 * span * 4 * t * (1 - t);
          pts.push(q);
        }
        decor.push(decorPart(beads(pts, span), GOLD, 0.95, 0));
      }
    }
  }
  let starGeo: BufferGeometry | null = null;
  if (spec.star > 0) {
    const star = starGeometry(spec.star);
    star.translate(0, height - 0.05, 0);
    // With the spire it stands on.
    starGeo = mergeGeometries([decorPart(star, GOLD, 0.8, 1), decorPart(new CylinderGeometry(0.03, 0.09, 0.6, 8).translate(0, height - 0.2, 0), GOLD, 0.9, 0)]);
    // A ring of bulbs round the star's points, lit with the tree.
    if (leds) {
      const outline: [number, number][] = [];
      for (let k = 0; k <= 10; k++) {
        const a = Math.PI / 2 + (k * Math.PI) / 5;
        const r = k % 2 ? 0.21 : 0.5;
        outline.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      const k = spec.star / 0.95;
      for (let i = 0; i < 10; i++) {
        const [x0, y0] = outline[i];
        const [x1, y1] = outline[i + 1];
        for (let s = 0; s < 1; s += 0.2) {
          const x = (x0 + (x1 - x0) * s) * k;
          const y = (y0 + (y1 - y0) * s) * k + 0.5 * 0.81 * k + height - 0.05;
          for (const zz of [-0.13, 0.13]) leds.add(at.x + x, at.y + y, at.z + zz * k * 0.5, 2, rand());
        }
      }
    }
  }

  // --- Drop lights: strings from under the star down over every tier tip.
  if (leds && spec.strings > 0) {
    const pts: [number, number][] = [[0.15, top + 0.1]];
    for (let t = tiers - 1; t >= 0; t--) {
      // Just clear of the drooping tips, so the bulbs sit on the tree's face rather than in it.
      const len = bough * (1 - (0.45 * t) / (tiers - 1));
      pts.push([tips[t][0] + (len * 0.24 + 0.08) * (spec.ledOut ?? 1), tips[t][1] - len * 0.18]);
    }
    for (let k = 0; k < spec.strings; k++) {
      const az = ((k + 0.5) / spec.strings) * Math.PI * 2;
      const ca = Math.cos(az);
      const sa = Math.sin(az);
      let carry = rand() * spec.ledSpacing;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [r0, y0] = pts[i];
        const [r1, y1] = pts[i + 1];
        const segment = Math.hypot(r1 - r0, y1 - y0);
        for (let s = carry; s < segment; s += spec.ledSpacing) {
          const t = s / segment;
          // Slack: each run bellies out a little between the tips it rests on.
          const r = r0 + (r1 - r0) * t + 0.08 * Math.sin(Math.PI * t);
          const y = y0 + (y1 - y0) * t;
          const j = (rand() - 0.5) * 0.04;
          const kind = rand() < 0.12 ? 1 : 0;
          leds.add(at.x + (ca - sa * j) * r, at.y + y, at.z + (sa + ca * j) * r, kind, rand());
        }
        carry = (carry + Math.ceil((segment - carry) / spec.ledSpacing) * spec.ledSpacing - segment) % spec.ledSpacing;
      }
    }
  }

  const decorGeometry = decor.length ? mergeGeometries(decor) : null;
  decorGeometry?.computeBoundingSphere();
  return { foliage, decor: decorGeometry, star: starGeo, envelope };
}
