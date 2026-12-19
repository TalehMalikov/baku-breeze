import { BufferGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { TreeSpecies } from '../data/propsData';
import { QUALITY } from '../render/quality';
import { WOOD_UV, rng, tileUv } from './treeCrowns';

/*
 * The city's tree models, grown in code after photos of the species in Baku's
 * streets and parks. Each species has two or three forms (a plane tree with a
 * forked dome, a tall street plane on a central leader, an old spreading one;
 * a round mulberry and a pollarded one; black locust, silk tree and pagoda
 * tree for the "acacias"; young conical and old open Eldar pines; ...). A form
 * is a skeleton (trunk, scaffold limbs, branches, twigs) grown into a crown
 * outline with lobes and gaps, clothed with leaf-cluster cards where its twigs
 * end, so leaves sit on branches and the sky shows between the clumps.
 *
 * Every form comes in two levels of detail from the same skeleton: near (every
 * branch and leaf cluster) and mid (trunk and limbs, fewer and bigger cards
 * over the same outline, so a tree keeps its silhouette when it switches).
 */

const UP = new Vector3(0, 1, 0);

export interface TreeGeometries {
  leaves: BufferGeometry;
  wood: BufferGeometry;
}

export interface TreeModel {
  species: TreeSpecies;
  name: string;
  /** Wood and leaves in one geometry (the wood first, so it's drawn before the cards it hides). */
  near: BufferGeometry;
  mid: BufferGeometry;
  /** The far blob's fit: crown bottom, crown height and crown radius at scale 1. */
  fit: [number, number, number];
  /** The color of the crown from afar (linear). */
  leaf: Color;
}

/** A crown's outline: a profile of revolution with lobes, so it is never a clean ellipsoid. */
interface Envelope {
  bottom: number;
  top: number;
  radius: number;
  /** Where the crown is widest, from bottom (0) to top (1). */
  peak: number;
  /** Profile exponent: 2 an ellipse, more for boxier, less for pointed. */
  p: number;
  /** Lobe depth as a share of the radius. */
  lobes: number;
  /** The crown's center offset from the trunk (meters). */
  dx?: number;
  dz?: number;
}

class Crown {
  readonly center: Vector3;
  private readonly ph: number[];

  constructor(
    readonly env: Envelope,
    r: () => number,
  ) {
    this.center = new Vector3(env.dx ?? 0, (env.bottom + env.top) / 2, env.dz ?? 0);
    this.ph = Array.from({ length: 6 }, () => r() * Math.PI * 2);
  }

  /** The crown's radius at height y toward azimuth a (0 above or below it). */
  r(y: number, a: number): number {
    const e = this.env;
    const t = (y - e.bottom) / (e.top - e.bottom);
    if (t <= 0 || t >= 1) return 0;
    const u = t < e.peak ? (t / e.peak) * 0.5 : 0.5 + ((t - e.peak) / (1 - e.peak)) * 0.5;
    const shape = Math.pow(Math.max(1 - Math.pow(Math.abs(2 * u - 1), e.p), 0), 1 / e.p);
    const [p0, p1, p2, p3, p4, p5] = this.ph;
    const lobe = 0.5 * Math.sin(3 * a + p0 + 2.1 * t * Math.PI) + 0.3 * Math.sin(5 * a + p1 - 3.3 * t * Math.PI) + 0.2 * Math.sin(2 * a + p2 + 5 * t) + 0.25 * Math.sin(7 * t * Math.PI + p3 + Math.sin(a + p4)) * Math.cos(a * 4 + p5);
    return e.radius * shape * (1 + e.lobes * lobe);
  }

  /** How far inside the outline p is: 1 at the axis, 0 on the outline, negative outside. */
  depth(p: Vector3): number {
    const x = p.x - this.center.x;
    const z = p.z - this.center.z;
    const rr = this.r(p.y, Math.atan2(z, x));
    return rr > 0 ? 1 - Math.hypot(x, z) / rr : -1;
  }

  /** Distance from p along dir to the outline (up to `max`). */
  toward(p: Vector3, dir: Vector3, max = 14): number {
    const q = new Vector3();
    let d = 0;
    for (; d < max; d += 0.2) {
      q.copy(p).addScaledVector(dir, d + 0.2);
      if (this.depth(q) < 0) break;
    }
    return d;
  }
}

/** Builds the leaf cards: position, normal, uv, color and a random number per card (for thinning). */
class Cards {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly uv: number[] = [];
  private readonly col: number[] = [];
  private readonly rnd: number[] = [];
  private readonly idx: number[] = [];
  private readonly c = new Vector3();
  private readonly vn = new Vector3();
  private readonly cv = new Vector3();

  constructor(
    private readonly crown: { center: Vector3; bottom: number; top: number; radius: number },
    private readonly tile: number,
  ) {}

  /**
   * A card: its up edge along `b`, its face along `n`, `w` wide and `h` tall, with its
   * bottom middle `base` of its height below p. `ao` darkens it (inner leaves).
   */
  add(p: Vector3, b: Vector3, n: Vector3, w: number, h: number, base: number, r: () => number, ao = 1, clump: Vector3 | null = null): void {
    const t = new Vector3().crossVectors(b, n).normalize();
    const [u0, v1, su, sv] = tileUv(this.tile);
    const { center, bottom, top, radius } = this.crown;
    const hue = r() * 2 - 1;
    const tint = [1 + 0.08 * hue, 1 + 0.03 * hue, 1 - 0.12 * hue];
    const card = r();
    const first = this.pos.length / 3;
    for (const [cx, cy] of [[-1, 0], [1, 0], [1, 1], [-1, 1]] as const) {
      this.c.copy(p).addScaledVector(t, (cx * w) / 2).addScaledVector(b, cy * h - base * h);
      this.pos.push(this.c.x, this.c.y, this.c.z);
      // Normals point out of the crown's middle and out of the leaf clump the card belongs to (so
      // each clump has a lit top and a shaded underside), a little toward the card's own facing.
      this.vn.copy(this.c).sub(center);
      if (this.vn.lengthSq() < 1e-6) this.vn.copy(n);
      this.vn.normalize();
      if (clump) {
        this.cv.copy(this.c).sub(clump);
        if (this.cv.lengthSq() > 1e-6) this.vn.multiplyScalar(0.5).addScaledVector(this.cv.normalize(), 0.5);
      }
      this.vn.normalize().lerp(n, 0.25);
      if (this.vn.lengthSq() < 1e-6) this.vn.copy(UP);
      this.vn.normalize();
      this.nrm.push(this.vn.x, this.vn.y, this.vn.z);
      this.uv.push(u0 + ((cx + 1) / 2) * su, v1 - sv + cy * sv);
      // Ambient occlusion: darker low in the crown and deep inside it.
      const height = Math.min(Math.max((this.c.y - bottom) / Math.max(top - bottom, 1e-3), 0), 1);
      const depth = Math.min(this.c.distanceTo(center) / Math.max(radius, (top - bottom) / 2), 1);
      // and on the underside of its clump.
      const under = clump ? 0.84 + 0.16 * Math.min(Math.max((this.c.y - clump.y) / 1.2 + 0.5, 0), 1) : 1;
      const o = (0.55 + 0.45 * height) * (0.66 + 0.34 * depth) * ao * under;
      this.col.push(o * tint[0], o * tint[1], o * tint[2]);
      this.rnd.push(card);
    }
    this.idx.push(first, first + 1, first + 2, first, first + 2, first + 3);
  }

  get count(): number {
    return this.idx.length / 6;
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aCard', new Float32BufferAttribute(this.rnd, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Builds wood: tapered tubes along polylines and lumpy blobs, vertex colored, with a bark strength per vertex. */
class Wood {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly bark: number[] = [];
  private readonly idx: number[] = [];

  /** A tube through pts with the given radii; `fissure` is the bark's furrow depth (negative: plane-tree patches). */
  tube(pts: Vector3[], radii: number[], sides: number, color: (p: Vector3) => Color, fissure: number): void {
    const n = new Vector3();
    const b = new Vector3();
    const t = new Vector3();
    const q = new Vector3();
    const d = new Vector3();
    for (let i = 0; i < pts.length; i++) {
      t.copy(pts[Math.min(i + 1, pts.length - 1)]).sub(pts[Math.max(i - 1, 0)]);
      if (t.lengthSq() < 1e-10) t.copy(UP);
      t.normalize();
      if (i === 0) {
        n.set(1, 0, 0);
        if (Math.abs(t.x) > 0.9) n.set(0, 0, 1);
      }
      // Parallel transport: keep the ring's frame from twisting along the tube.
      n.addScaledVector(t, -n.dot(t));
      if (n.lengthSq() < 1e-10) n.set(t.y, -t.x, 0);
      n.normalize();
      b.crossVectors(t, n);
      const first = this.pos.length / 3;
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        d.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
        q.copy(pts[i]).addScaledVector(d, radii[i]);
        this.pos.push(q.x, q.y, q.z);
        this.nrm.push(d.x, d.y, d.z);
        const c = color(q);
        this.col.push(c.r, c.g, c.b);
        this.bark.push(fissure);
      }
      if (i > 0) {
        const prev = first - sides;
        for (let k = 0; k < sides; k++) {
          const k1 = (k + 1) % sides;
          // Wound counter-clockwise seen from outside, so the outside is the front.
          this.idx.push(prev + k, first + k1, first + k, prev + k, prev + k1, first + k1);
        }
      }
    }
  }

  /** A lumpy ellipsoid (a crown's dark core, a pollarded knuckle). */
  blob(c: Vector3, rx: number, ry: number, rz: number, color: (p: Vector3) => Color, detail: number, seed: number, fissure = 0): void {
    const g = new IcosahedronGeometry(1, detail);
    const pos = g.getAttribute('position');
    const p = new Vector3();
    const first = this.pos.length / 3;
    // IcosahedronGeometry is non-indexed: weld its corners so the lumps stay closed.
    const welded = new Map<string, number>();
    const remap: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const key = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
      let k = welded.get(key);
      if (k === undefined) {
        k = welded.size;
        welded.set(key, k);
        const bump = 0.84 + 0.32 * Math.abs(Math.sin(p.x * 5.1 + seed) * Math.cos(p.y * 4.3 - p.z * 3.7 + seed * 0.7));
        const n = p.clone().normalize();
        p.set(c.x + p.x * rx * bump, c.y + p.y * ry * bump, c.z + p.z * rz * bump);
        this.pos.push(p.x, p.y, p.z);
        this.nrm.push(n.x, n.y, n.z);
        const col = color(p);
        this.col.push(col.r, col.g, col.b);
        this.bark.push(fissure);
      }
      remap.push(first + k);
    }
    this.idx.push(...remap);
    g.dispose();
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('aBark', new Float32BufferAttribute(this.bark, 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

// ---------------------------------------------------------------------------
// Forms.

interface Common {
  name: string;
  /** Share of the species' trees in this form: in parks, and along streets. */
  weight: [number, number];
  cards: number;
  size: [number, number];
  /** How much the cards turn their faces up (0 out of the crown, 1 to the sky). */
  faceUp: number;
  core?: number;
  coreShade?: number;
  leaf: string;
  bark: string;
  /** Bark furrows (0 smooth to 1 deep); negative for the plane tree's peeling patches. */
  fissure: number;
}

/** Broadleaf trees: a trunk (or several stems), scaffold limbs into the crown, branches and twigs. */
interface Broad extends Common {
  kind: 'broad';
  env: Envelope;
  trunk: { height: number; radius: number; lean: number; stems?: number; spread?: number; leader?: number; wiggle?: number; knuckle?: number };
  limbs: { count: number; from?: [number, number]; rise: [number, number]; reach: number; bow: number; radius: number; kink?: number };
  branches: { per: number; reach: number; up?: number };
  twigs: number;
  /** Share of extra clusters along the limbs inside the crown. */
  inner?: number;
}

/** Pines: a leader with whorls of near-level branches, needle tufts along them or in pads at their ends. */
interface Pine extends Common {
  kind: 'pine';
  env: Envelope;
  trunk: { radius: number; lean: number; fork?: number };
  whorl: number;
  per: number;
  rise: number;
  /** 0: tufts all along the branches (young, conical); 1: in flat pads at their ends (old, open). */
  pads: number;
}

/** Columnar conifers: upright sprays all over a dense column. */
interface Column extends Common {
  kind: 'column';
  env: Envelope;
  trunk: { radius: number };
}

/** Fan palms: a ringed trunk and a round head of fans, with or without the skirt of dead fronds. */
interface Palm extends Common {
  kind: 'palm';
  height: number;
  radius: number;
  fronds: number;
  length: number;
  skirt: number;
  lean: number;
}

/** Bushes: a mound of leaves on hidden stems. */
interface Bush extends Common {
  kind: 'bush';
  env: Envelope;
  /** Cards stand upright (oleander's leafy shoots) rather than at random (clipped boxwood). */
  upright?: boolean;
}

type Form = Broad | Pine | Column | Palm | Bush;

/**
 * Baku's trees, sized to TREE_SIZE (radius x height at scale 1): plane 4.6 x 14,
 * pine 3.2 x 12, cypress 1.15 x 11, olive 2.2 x 5, mulberry 3.3 x 8, acacia 3.8 x 8.5,
 * palm 2.8 x 8.5, bushes 0.9 x 1.6.
 */
export const FORMS: Record<TreeSpecies, Form[]> = {
  broadleaf: [
    {
      // The classic chinar: a short pale trunk forking into a few big ascending limbs under a broad, lumpy dome.
      kind: 'broad', name: 'plane tree, forked dome', weight: [0.4, 0.35],
      env: { bottom: 4.2, top: 14.2, radius: 4.8, peak: 0.55, p: 2.2, lobes: 0.24 },
      trunk: { height: 3.4, radius: 0.44, lean: 0.06 },
      limbs: { count: 4, rise: [0.45, 0.85], reach: 0.78, bow: 0.55, radius: 0.64, kink: 0.6 },
      branches: { per: 6, reach: 0.94, up: 0.3 },
      twigs: 3, cards: 330, size: [2.0, 2.7], faceUp: 0.2,
      leaf: '#4f6b2a', bark: '#7a735f', fissure: -0.8,
    },
    {
      // A street plane on a central leader, its crown raised clear of the traffic: tall and oval.
      kind: 'broad', name: 'plane tree, street leader', weight: [0.3, 0.45],
      env: { bottom: 5.0, top: 14.8, radius: 4.1, peak: 0.45, p: 2.0, lobes: 0.2 },
      trunk: { height: 5.0, radius: 0.38, lean: 0.04, leader: 0.82, wiggle: 0.2 },
      limbs: { count: 7, from: [0.0, 0.75], rise: [0.3, 0.9], reach: 0.82, bow: 0.3, radius: 0.48, kink: 0.5 },
      branches: { per: 5, reach: 0.94, up: 0.3 },
      twigs: 3, cards: 320, size: [2.0, 2.7], faceUp: 0.2,
      leaf: '#4f6b2a', bark: '#7d7662', fissure: -0.8,
    },
    {
      // An old park plane: a thick leaning trunk and long, spreading, crooked limbs.
      kind: 'broad', name: 'plane tree, old and spreading', weight: [0.3, 0.2],
      env: { bottom: 3.4, top: 12.6, radius: 5.3, peak: 0.6, p: 2.6, lobes: 0.26, dx: 0.6 },
      trunk: { height: 2.6, radius: 0.52, lean: 0.12 },
      limbs: { count: 5, rise: [0.32, 0.75], reach: 0.84, bow: 0.15, radius: 0.6, kink: 0.9 },
      branches: { per: 6, reach: 0.94, up: 0.25 },
      twigs: 3, cards: 350, size: [2.0, 2.7], faceUp: 0.25,
      leaf: '#4f6b2a', bark: '#746d5a', fissure: -0.9,
    },
  ],
  mulberry: [
    {
      // White mulberry: a short trunk splitting low into a round, dense, deep green crown.
      kind: 'broad', name: 'mulberry, round', weight: [0.6, 0.45],
      env: { bottom: 2.1, top: 8.0, radius: 3.4, peak: 0.5, p: 2.0, lobes: 0.16 },
      trunk: { height: 1.9, radius: 0.3, lean: 0.12 },
      limbs: { count: 5, rise: [0.35, 0.8], reach: 0.8, bow: 0.3, radius: 0.6, kink: 0.7 },
      branches: { per: 5, reach: 0.94, up: 0.3 },
      twigs: 3, cards: 270, size: [1.6, 2.2], faceUp: 0.2, core: 0.42, coreShade: 0.5,
      leaf: '#3f5c26', bark: '#5e5040', fissure: 0.7,
    },
    {
      // A pollarded street mulberry: a knobby head on a stout trunk, crowded with straight upright shoots.
      kind: 'broad', name: 'mulberry, pollarded', weight: [0.4, 0.55],
      env: { bottom: 2.7, top: 7.8, radius: 2.9, peak: 0.6, p: 2.6, lobes: 0.12 },
      trunk: { height: 2.5, radius: 0.34, lean: 0.06, knuckle: 0.5 },
      limbs: { count: 8, rise: [0.6, 0.95], reach: 0.78, bow: 0.85, radius: 0.32, kink: 0.25 },
      branches: { per: 4, reach: 0.94, up: 0.8 },
      twigs: 3, cards: 260, size: [1.5, 2.1], faceUp: 0.15, core: 0.45, coreShade: 0.5,
      leaf: '#3f5c26', bark: '#5a4d3e', fissure: 0.6,
    },
  ],
  acacia: [
    {
      // Black locust: a crooked leader, deeply furrowed dark bark, an open, ragged crown of light feathery leaves.
      kind: 'broad', name: 'black locust', weight: [0.4, 0.35],
      env: { bottom: 3.2, top: 9.6, radius: 3.4, peak: 0.55, p: 1.8, lobes: 0.3 },
      trunk: { height: 3.0, radius: 0.28, lean: 0.1, leader: 0.72, wiggle: 0.35 },
      limbs: { count: 5, from: [0.05, 0.8], rise: [0.4, 0.95], reach: 0.85, bow: 0.25, radius: 0.55, kink: 1.2 },
      branches: { per: 4, reach: 0.94, up: 0.25 },
      twigs: 3, cards: 220, size: [1.7, 2.4], faceUp: 0.25,
      leaf: '#56732e', bark: '#4f4539', fissure: 1,
    },
    {
      // Silk tree: a low fork into long limbs holding a wide, flat-topped umbrella.
      kind: 'broad', name: 'silk tree', weight: [0.25, 0.25],
      env: { bottom: 3.0, top: 6.9, radius: 4.1, peak: 0.65, p: 3.0, lobes: 0.2 },
      trunk: { height: 1.8, radius: 0.25, lean: 0.15 },
      limbs: { count: 4, rise: [0.5, 0.85], reach: 0.86, bow: -0.2, radius: 0.6, kink: 0.6 },
      branches: { per: 5, reach: 0.95, up: 0.15 },
      twigs: 3, cards: 230, size: [1.7, 2.4], faceUp: 0.45,
      leaf: '#5a7530', bark: '#6b6253', fissure: 0.25,
    },
    {
      // Pagoda tree: a rounder, denser crown of the same feathery leaves on a gray furrowed trunk.
      kind: 'broad', name: 'pagoda tree', weight: [0.35, 0.4],
      env: { bottom: 2.6, top: 8.7, radius: 3.6, peak: 0.55, p: 2.2, lobes: 0.18 },
      trunk: { height: 2.2, radius: 0.3, lean: 0.1 },
      limbs: { count: 5, rise: [0.4, 0.85], reach: 0.8, bow: 0.4, radius: 0.6, kink: 0.8 },
      branches: { per: 5, reach: 0.94, up: 0.3 },
      twigs: 3, cards: 250, size: [1.7, 2.4], faceUp: 0.2, core: 0.3, coreShade: 0.55,
      leaf: '#4e6a2c', bark: '#5d5446', fissure: 0.8,
    },
  ],
  olive: [
    {
      // The Boulevard's olives: three slender pale stems under a round, dense, silver-green head.
      kind: 'broad', name: 'olive, three stems', weight: [0.6, 0.6],
      env: { bottom: 1.5, top: 5.2, radius: 2.2, peak: 0.5, p: 2.2, lobes: 0.12 },
      trunk: { height: 1.2, radius: 0.13, lean: 0.2, stems: 3, spread: 0.35 },
      limbs: { count: 6, rise: [0.4, 0.85], reach: 0.84, bow: 0.4, radius: 0.65, kink: 0.9 },
      branches: { per: 4, reach: 0.95, up: 0.3 },
      twigs: 3, cards: 230, size: [1.3, 1.8], faceUp: 0.2, core: 0.32, coreShade: 0.72,
      leaf: '#6b7a4a', bark: '#878070', fissure: 0.5,
    },
    {
      // An old olive: a short gnarled trunk, leaning, with an uneven, airier crown.
      kind: 'broad', name: 'olive, gnarled', weight: [0.4, 0.4],
      env: { bottom: 1.3, top: 4.8, radius: 2.4, peak: 0.55, p: 2.4, lobes: 0.26, dx: 0.3 },
      trunk: { height: 1.1, radius: 0.22, lean: 0.35, wiggle: 0.5 },
      limbs: { count: 4, rise: [0.35, 0.8], reach: 0.85, bow: 0.1, radius: 0.65, kink: 1.3 },
      branches: { per: 4, reach: 0.95, up: 0.3 },
      twigs: 3, cards: 200, size: [1.3, 1.8], faceUp: 0.2,
      leaf: '#6b7a4a', bark: '#6c6558', fissure: 0.9,
    },
  ],
  pine: [
    {
      // A young Eldar pine: a dense cone of gray-green needle tufts down to the ground.
      kind: 'pine', name: 'Eldar pine, young', weight: [0.35, 0.4],
      env: { bottom: 0.9, top: 10.8, radius: 3.0, peak: 0.14, p: 1.35, lobes: 0.14 },
      trunk: { radius: 0.3, lean: 0.04 },
      whorl: 0.6, per: 5, rise: 0.28, pads: 0.15,
      cards: 300, size: [1.4, 1.9], faceUp: 0.4,
      leaf: '#3d5530', bark: '#6e5444', fissure: 0.7,
    },
    {
      // An old Eldar pine: a tall bare trunk and an open, rounded crown of flat needle pads with sky between.
      kind: 'pine', name: 'Eldar pine, old', weight: [0.4, 0.35],
      env: { bottom: 3.6, top: 12.6, radius: 3.7, peak: 0.55, p: 2.0, lobes: 0.3 },
      trunk: { radius: 0.36, lean: 0.07 },
      whorl: 0.85, per: 5, rise: 0.14, pads: 1,
      cards: 290, size: [1.6, 2.2], faceUp: 0.6,
      leaf: '#3f5733', bark: '#735545', fissure: 0.8,
    },
    {
      // An old pine forked into two leaders: broad, flat-topped and leaning.
      kind: 'pine', name: 'Eldar pine, forked', weight: [0.25, 0.25],
      env: { bottom: 4.4, top: 12.0, radius: 4.1, peak: 0.6, p: 2.4, lobes: 0.32, dx: 0.5 },
      trunk: { radius: 0.4, lean: 0.1, fork: 0.42 },
      whorl: 0.95, per: 5, rise: 0.1, pads: 1,
      cards: 290, size: [1.6, 2.2], faceUp: 0.6,
      leaf: '#3f5733', bark: '#705343', fissure: 0.8,
    },
  ],
  cypress: [
    {
      // Italian cypress: a slender dark pencil.
      kind: 'column', name: 'cypress, slender', weight: [0.6, 0.6],
      env: { bottom: 0.8, top: 11.2, radius: 1.05, peak: 0.28, p: 1.5, lobes: 0.14 },
      trunk: { radius: 0.16 },
      cards: 210, size: [0.75, 1.1], faceUp: 0, core: 0.82, coreShade: 0.8,
      leaf: '#26381f', bark: '#4d3d30', fissure: 0.6,
    },
    {
      // An older cypress: a wider, ragged flame.
      kind: 'column', name: 'cypress, broad flame', weight: [0.4, 0.4],
      env: { bottom: 0.6, top: 10.2, radius: 1.35, peak: 0.3, p: 1.7, lobes: 0.2 },
      trunk: { radius: 0.2 },
      cards: 240, size: [0.8, 1.2], faceUp: 0, core: 0.8, coreShade: 0.8,
      leaf: '#283a20', bark: '#4d3d30', fissure: 0.6,
    },
  ],
  palm: [
    {
      // Washingtonia: a tall trunk with a straw skirt of dead fronds under a round head of fans.
      kind: 'palm', name: 'fan palm, skirted', weight: [0.5, 0.5],
      height: 7.2, radius: 0.34, fronds: 32, length: 3.3, skirt: 1.8, lean: 0.25,
      cards: 0, size: [1, 1], faceUp: 0, leaf: '#4d6331', bark: '#776b5c', fissure: 0.3,
    },
    {
      // A trimmed fan palm: the skirt cut back to the stalk bases, the head smaller.
      kind: 'palm', name: 'fan palm, trimmed', weight: [0.5, 0.5],
      height: 6.0, radius: 0.3, fronds: 26, length: 3.0, skirt: 0.5, lean: 0.4,
      cards: 0, size: [1, 1], faceUp: 0, leaf: '#4d6331', bark: '#6f6455', fissure: 0.3,
    },
  ],
  shrub: [
    {
      // Clipped boxwood: a dense, small-leaved dome.
      kind: 'bush', name: 'boxwood, clipped', weight: [0.5, 0.5],
      env: { bottom: -0.05, top: 1.35, radius: 0.85, peak: 0.4, p: 2.4, lobes: 0.06 },
      cards: 60, size: [0.5, 0.72], faceUp: 0, core: 0.72, coreShade: 0.5,
      leaf: '#344d22', bark: '#4a3d30', fissure: 0,
    },
    {
      // Oleander: a loose, upright bush of leafy shoots.
      kind: 'bush', name: 'oleander', weight: [0.5, 0.5], upright: true,
      env: { bottom: 0.05, top: 1.9, radius: 0.95, peak: 0.55, p: 1.8, lobes: 0.22 },
      cards: 62, size: [0.7, 1.0], faceUp: 0, core: 0.5, coreShade: 0.5,
      leaf: '#3a5426', bark: '#4a3d30', fissure: 0,
    },
  ],
};

/** Leaf atlas tiles, in TREE_SPECIES order. */
const TILE: Record<TreeSpecies, number> = { broadleaf: 0, pine: 1, cypress: 2, olive: 3, mulberry: 4, acacia: 5, palm: 6, shrub: 7 };

// Phones: fewer cards, a little bigger each; fewer sides round the wood.
const CARDS = QUALITY.low ? 0.62 : 1;
const CARD_SIZE = QUALITY.low ? 1.22 : 1;
/** Cards a tree drops at random (each tree its own), so no two crowns show the same gaps. */
export const THINNING = 0.12;
/** The mid level keeps this share of the leaf cards, each this much bigger. */
const MID_SHARE = 0.36;
const MID_GROW = 1.55;
const SIDES = QUALITY.low ? { trunk: 6, limb: 4, branch: 3, mid: 4 } : { trunk: 8, limb: 5, branch: 3, mid: 5 };

function barkColor(form: Common, seed: number): (p: Vector3) => Color {
  const a = new Color(form.bark);
  const c = new Color();
  return (p) => {
    const m = 0.5 + 0.5 * Math.sin(p.x * 7.1 + p.y * 2.7 + seed) * Math.cos(p.z * 6.3 - p.y * 3.9);
    // Darker low down (dirt, damp) and a little in the crown's shade.
    return c.copy(a).multiplyScalar(0.74 + 0.22 * Math.min(Math.max(p.y / 3, 0), 1) + 0.1 * (m - 0.5));
  };
}

const rand3 = (r: () => number, v: Vector3): Vector3 => {
  do v.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
  while (v.lengthSq() > 1 || v.lengthSq() < 1e-4);
  return v.normalize();
};

/** Points on a quadratic curve from a through c to b, with a crooked kink here and there. */
function curve(a: Vector3, c: Vector3, b: Vector3, n: number, kink: number, r: () => number): Vector3[] {
  const len = a.distanceTo(b);
  const out: Vector3[] = [];
  const j = new Vector3();
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const p = new Vector3().addScaledVector(a, u * u).addScaledVector(c, 2 * u * t).addScaledVector(b, t * t);
    if (i > 0 && i < n) p.addScaledVector(rand3(r, j), kink * len * 0.05);
    out.push(p);
  }
  return out;
}

interface Cluster {
  p: Vector3;
  dir: Vector3;
  ao: number;
  /** The middle of the leaf clump it belongs to (a branch's leaves, a pine's pad). */
  clump?: Vector3;
}

interface Limb {
  pts: Vector3[];
  radii: number[];
}

/** A crown's clusters turned into cards (near), or thinned to fewer, bigger ones over the same outline (mid). */
function clothe(form: Common, crown: Crown, clusters: Cluster[], tile: number, r: () => number, mid: boolean, faceOut = true): BufferGeometry {
  const env = crown.env;
  const cards = new Cards({ center: crown.center, bottom: env.bottom, top: env.top, radius: env.radius }, tile);
  // Mid: a share of the clusters (they come shuffled), their cards grown to cover about as much.
  const list = mid ? clusters.slice(0, Math.max(Math.round(clusters.length * MID_SHARE), 6)) : clusters;
  const grow = CARD_SIZE * (mid ? MID_GROW : 1);
  const out = new Vector3();
  const n = new Vector3();
  const b = new Vector3();
  const j = new Vector3();
  for (const c of list) {
    out.copy(c.p).sub(crown.center);
    out.y *= 0.6;
    if (out.lengthSq() < 1e-4) rand3(r, out);
    out.normalize();
    // Face out of the crown (or along the cluster), turned toward the sky as much as the species does.
    b.copy(c.dir);
    if (faceOut) {
      n.copy(out).addScaledVector(b, -out.dot(b));
      if (n.lengthSq() < 1e-4) n.copy(rand3(r, j)).addScaledVector(b, -j.dot(b));
      n.normalize().lerp(UP, form.faceUp).addScaledVector(rand3(r, j), 0.45);
    } else {
      rand3(r, n);
    }
    if (n.lengthSq() < 1e-6) n.copy(UP);
    n.normalize();
    b.addScaledVector(n, -b.dot(n));
    if (b.lengthSq() < 1e-6) b.crossVectors(n, Math.abs(n.y) > 0.9 ? new Vector3(1, 0, 0) : UP);
    b.normalize();
    const s = (form.size[0] + r() * (form.size[1] - form.size[0])) * grow;
    cards.add(c.p, b, n, s, s, faceOut ? 0.3 : 0.5, r, c.ao, c.clump ?? null);
  }
  return cards.geometry();
}

/** The crown's dark core: shade inside the leaves, so a dense crown never looks hollow. */
function core(form: Form, crown: Crown, wood: Wood, mid: boolean, seed: number, clusters?: readonly Cluster[]): void {
  // The mid level's thinner cards need a core to stay dense from afar.
  const k = mid && (form.kind === 'broad' || form.kind === 'pine') ? Math.max(form.core ?? 0, 0.42) : (form.core ?? 0);
  if (k <= 0) return;
  const env = crown.env;
  const leaf = new Color(form.leaf).multiplyScalar(form.coreShade ?? 0.58);
  const c = new Color();
  const shade = (p: Vector3) => c.copy(leaf).multiplyScalar(0.72 + 0.6 * Math.min(Math.max((p.y - env.bottom) / (env.top - env.bottom), 0), 1));
  const h = (env.top - env.bottom) / 2;
  const at = crown.center.clone();
  at.y = env.bottom + (env.top - env.bottom) * env.peak * 0.9 + h * (1 - env.peak) * 0.2;
  let [rx, ry, rz] = [env.radius * k, h * k * 1.05, env.radius * k];
  if (clusters && clusters.length > 8) {
    // Inside the leaves as they actually grew: centered on them, as wide as they spread
    // (an even shell's spread per axis is its radius over the square root of 3).
    at.set(0, 0, 0);
    for (const c of clusters) at.add(c.p);
    at.divideScalar(clusters.length);
    const v = new Vector3();
    for (const c of clusters) v.add(new Vector3(c.p.x - at.x, c.p.y - at.y, c.p.z - at.z).multiply(new Vector3(c.p.x - at.x, c.p.y - at.y, c.p.z - at.z)));
    v.divideScalar(clusters.length);
    at.y += Math.sqrt(v.y) * 0.25; // the lower crown is the more open
    [rx, ry, rz] = [Math.sqrt(v.x) * 1.7 * k, Math.sqrt(v.y) * 1.5 * k, Math.sqrt(v.z) * 1.7 * k];
  }
  // Bark code 2: the material mottles it like the shade inside a crown.
  wood.blob(at, rx, ry, rz, shade, mid ? 0 : 1, seed, 2);
}

function growBroad(f: Broad, seed: number, tile: number): [TreeGeometries, TreeGeometries, Crown] {
  const r = rng(seed);
  const crown = new Crown(f.env, r);
  const env = f.env;
  const bark = barkColor(f, seed);
  const stems: Limb[] = [];
  const limbs: Limb[] = [];
  const branches: Limb[] = [];
  const clusters: Cluster[] = [];
  const j = new Vector3();
  const tr = f.trunk;

  // Stems: one trunk, or several from the foot (the olive's), bending with the lean.
  const nStems = tr.stems ?? 1;
  const leanA = r() * Math.PI * 2;
  const tops: Vector3[] = [];
  for (let s = 0; s < nStems; s++) {
    const a = leanA + (s / nStems) * Math.PI * 2 + r() * 0.5;
    const spread = nStems > 1 ? (tr.spread ?? 0.3) : 0;
    const h = tr.height * (0.9 + 0.2 * r()) * (nStems > 1 ? 1.2 : 1);
    const lean = tr.lean * (nStems > 1 ? 0.4 : 1);
    const wig = tr.wiggle ?? 0.15;
    const wa = r() * Math.PI * 2;
    const pts: Vector3[] = [];
    const radii: number[] = [];
    const R = tr.radius / Math.sqrt(nStems) * (nStems > 1 ? 1.25 : 1);
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const y = -0.35 + (h + 0.35) * t;
      const off = spread * y + lean * h * t * t;
      const w = wig * 0.5 * Math.sin(t * Math.PI * 1.3 + wa);
      pts.push(new Vector3(Math.cos(a) * off + Math.cos(wa) * w, y, Math.sin(a) * off + Math.sin(wa) * w));
      // The root flare at the foot, then a steady taper.
      const flare = 1 + 0.5 * Math.pow(Math.max(1 - (y + 0.35) / 1.0, 0), 2);
      radii.push(R * (1 - 0.28 * t) * flare);
    }
    stems.push({ pts, radii });
    tops.push(pts[pts.length - 1]);
  }
  // A leader carries on up through the crown.
  let leader: Limb | null = null;
  if (tr.leader && nStems === 1) {
    const from = tops[0];
    const toY = env.bottom + (env.top - env.bottom) * tr.leader;
    const to = new Vector3(crown.center.x * 0.6 + from.x * 0.4, toY, crown.center.z * 0.6 + from.z * 0.4);
    const c = from.clone().lerp(to, 0.5).add(new Vector3((r() - 0.5) * 0.8, 0, (r() - 0.5) * 0.8));
    const pts = curve(from, c, to, 6, tr.wiggle ?? 0.3, r);
    const R = stems[0].radii[stems[0].radii.length - 1];
    leader = { pts, radii: pts.map((_, i) => R * (1 - 0.85 * (i / 6))) };
    limbs.push(leader);
  }
  const radiusAt = (l: Limb, t: number): number => {
    const i = Math.min(Math.floor(t * (l.radii.length - 1)), l.radii.length - 2);
    const u = t * (l.radii.length - 1) - i;
    return l.radii[i] * (1 - u) + l.radii[i + 1] * u;
  };
  const pointAt = (l: Limb, t: number, out: Vector3): Vector3 => {
    const i = Math.min(Math.floor(t * (l.pts.length - 1)), l.pts.length - 2);
    const u = t * (l.pts.length - 1) - i;
    return out.copy(l.pts[i]).lerp(l.pts[i + 1], u);
  };
  const tangentAt = (l: Limb, t: number, out: Vector3): Vector3 => {
    const i = Math.min(Math.floor(t * (l.pts.length - 1)), l.pts.length - 2);
    return out.copy(l.pts[i + 1]).sub(l.pts[i]).normalize();
  };

  // Scaffold limbs: from the fork (or up the leader) out to targets inside the crown's outline.
  const L = f.limbs;
  const a0 = r() * Math.PI * 2;
  for (let i = 0; i < L.count; i++) {
    const a = leader ? a0 + i * 2.39996 + (r() - 0.5) * 0.4 : a0 + (i / L.count) * Math.PI * 2 + (r() - 0.5) * 0.7;
    let origin: Vector3;
    let r0: number;
    if (leader) {
      const t = (L.from?.[0] ?? 0) + ((L.from?.[1] ?? 0.7) - (L.from?.[0] ?? 0)) * (i / Math.max(L.count - 1, 1));
      origin = pointAt(leader, t, new Vector3());
      r0 = radiusAt(leader, t) * L.radius / 0.6;
    } else {
      const stem = stems[i % nStems];
      origin = stem.pts[stem.pts.length - 1].clone();
      origin.x += Math.cos(a) * stem.radii[stem.radii.length - 1] * 0.4;
      origin.z += Math.sin(a) * stem.radii[stem.radii.length - 1] * 0.4;
      r0 = stem.radii[stem.radii.length - 1] * L.radius;
    }
    r0 = Math.min(r0, (leader ? radiusAt(leader, 0) : tr.radius) * 0.8) * (0.85 + 0.3 * r());
    const yT = env.bottom + (env.top - env.bottom) * (L.rise[0] + r() * (L.rise[1] - L.rise[0]));
    const rT = crown.r(yT, a) * L.reach * (0.85 + 0.15 * r());
    const target = new Vector3(crown.center.x + Math.cos(a) * rT, Math.max(yT, origin.y + 0.5), crown.center.z + Math.sin(a) * rT);
    const mid = origin.clone().lerp(target, 0.5);
    const c = L.bow >= 0 ? mid.clone().lerp(new Vector3(origin.x, target.y, origin.z), L.bow * 0.7) : mid.clone().lerp(new Vector3(target.x, origin.y, target.z), -L.bow * 0.7);
    const pts = curve(origin, c, target, 5, L.kink ?? 0.5, r);
    limbs.push({ pts, radii: pts.map((_, k) => Math.max(r0 * (1 - 0.78 * (k / 5)), 0.03)) });
    clusters.push({ p: target.clone(), dir: target.clone().sub(c).normalize(), ao: 1, clump: target.clone().lerp(c, 0.3) });
  }

  // Branches off the limbs (and the leader), reaching for the outline; twigs off them carry the leaves.
  const B = f.branches;
  // Cards face out of the crown, so they spread along its surface: the clusters can go nearly to the outline.
  const reachBack = (f.size[0] + f.size[1]) * 0.5 * CARD_SIZE * 0.22;
  const p = new Vector3();
  const tg = new Vector3();
  const outw = new Vector3();
  for (const limb of limbs) {
    const per = limb === leader ? Math.round(B.per * 1.4) : B.per;
    for (let k = 0; k < per; k++) {
      const t = 0.3 + 0.68 * ((k + r()) / per);
      pointAt(limb, t, p);
      tangentAt(limb, t, tg);
      outw.set(p.x - crown.center.x, 0, p.z - crown.center.z);
      if (outw.lengthSq() < 0.04) outw.set(r() - 0.5, 0, r() - 0.5);
      outw.normalize();
      const dir = tg.clone().multiplyScalar(0.55).addScaledVector(outw, 0.8).addScaledVector(UP, B.up ?? 0.25).addScaledVector(rand3(r, j), 0.45).normalize();
      // Out to where its leaves (a card's length beyond the tip) reach the outline.
      const len = Math.min(Math.max((crown.toward(p, dir) - reachBack) * B.reach * (0.75 + 0.25 * r()), 0.4), 5);
      const start = p.clone();
      const end = start.clone().addScaledVector(dir, len);
      const midp = start.clone().lerp(end, 0.5).addScaledVector(UP, len * 0.08);
      const pts = [start, midp, end];
      const rb = Math.max(radiusAt(limb, t) * 0.55, 0.025);
      branches.push({ pts, radii: [rb, rb * 0.6, 0.018] });
      const group = clusters.length;
      clusters.push({ p: end.clone(), dir: dir.clone(), ao: 1 });
      for (let m = 0; m < f.twigs; m++) {
        const tt = 0.35 + 0.6 * r();
        const at = start.clone().lerp(end, tt);
        const td = dir.clone().multiplyScalar(0.6).addScaledVector(rand3(r, j), 0.8).addScaledVector(outw, 0.25).addScaledVector(UP, 0.2).normalize();
        const tl = Math.min(Math.max((crown.toward(at, td) - reachBack) * (0.7 + 0.3 * r()), 0.2), 2.8);
        clusters.push({ p: at.addScaledVector(td, tl), dir: td, ao: 1 });
      }
      // The branch's leaves make one clump, lit on its outside.
      const mid = new Vector3();
      for (let m = group; m < clusters.length; m++) mid.add(clusters[m].p);
      mid.divideScalar(clusters.length - group).lerp(start, 0.25);
      for (let m = group; m < clusters.length; m++) clusters[m].clump = mid;
    }
  }
  // Inner leaves along the limbs, in the crown's shade.
  const inner = Math.round(clusters.length * (f.inner ?? 0.1));
  for (let k = 0; k < inner; k++) {
    const limb = limbs[Math.floor(r() * limbs.length)];
    const t = 0.35 + 0.5 * r();
    pointAt(limb, t, p);
    const d = rand3(r, new Vector3());
    d.y = Math.abs(d.y) * 0.6 + 0.2;
    d.normalize();
    clusters.push({ p: p.clone().addScaledVector(d, 0.3 + r() * 0.4), dir: d, ao: 0.82, clump: p.clone() });
  }
  const near = fitCount(clusters, Math.round(f.cards * CARDS * (1 + THINNING)), crown, r);

  const wood = (mid: boolean): BufferGeometry => {
    const w = new Wood();
    for (const s of stems) w.tube(mid ? s.pts.filter((_, i) => i % 2 === 0) : s.pts, mid ? s.radii.filter((_, i) => i % 2 === 0) : s.radii, mid ? SIDES.mid : SIDES.trunk, bark, f.fissure);
    if (tr.knuckle && nStems === 1) {
      // A pollarded head: the knobby swelling where the shoots are cut back every few years.
      const top = stems[0].pts[stems[0].pts.length - 1];
      w.blob(top.clone().add(new Vector3(0, tr.knuckle * 0.3, 0)), tr.knuckle, tr.knuckle * 0.75, tr.knuckle, bark, mid ? 0 : 1, seed, f.fissure);
    }
    for (const l of limbs) {
      const pts = mid ? l.pts.filter((_, i) => i % 2 === 1 || i === 0) : l.pts;
      const radii = mid ? l.radii.filter((_, i) => i % 2 === 1 || i === 0) : l.radii;
      w.tube(pts, radii, mid ? 3 : SIDES.limb, bark, f.fissure);
    }
    if (!mid) for (const b of branches) w.tube(b.pts, b.radii, SIDES.branch, bark, f.fissure * 0.5);
    core(f, crown, w, mid, seed, near);
    return w.geometry();
  };
  return [
    { leaves: clothe(f, crown, near, tile, r, false), wood: wood(false) },
    { leaves: clothe(f, crown, near, tile, rng(seed + 1), true), wood: wood(true) },
    crown,
  ];
}

/** Thins the clusters to n at random, or adds more beside the existing ones (inside the outline). */
function fitCount(clusters: Cluster[], n: number, crown: Crown, r: () => number): Cluster[] {
  const list = clusters.slice();
  for (let i = list.length - 1; i > 0; i--) {
    const k = Math.floor(r() * (i + 1));
    [list[i], list[k]] = [list[k], list[i]];
  }
  if (list.length >= n) return list.slice(0, n);
  const j = new Vector3();
  const base = list.length;
  for (let tries = 0; list.length < n && tries < n * 6; tries++) {
    const c = list[Math.floor(r() * base)];
    const p = c.p.clone().addScaledVector(rand3(r, j), 0.35 + r() * 0.5);
    if (crown.depth(p) < 0.02) continue;
    list.push({ p, dir: c.dir.clone().addScaledVector(rand3(r, j), 0.4).normalize(), ao: c.ao, clump: c.clump });
  }
  return list;
}

function growPine(f: Pine, seed: number): [TreeGeometries, TreeGeometries, Crown] {
  const r = rng(seed);
  const crown = new Crown(f.env, r);
  const env = f.env;
  const bark = barkColor(f, seed);
  const leaders: Limb[] = [];
  const branches: Limb[] = [];
  const clusters: Cluster[] = [];
  const j = new Vector3();
  const la = r() * Math.PI * 2;
  const top = env.top - 0.3;
  // The trunk: straight-ish, leaning a little; forked trees split into two leaders.
  const trunkTo = f.trunk.fork ? env.bottom + (top - env.bottom) * f.trunk.fork * 0.5 + 1 : top;
  const lean = (y: number) => f.trunk.lean * y * (y / top);
  const mk = (y0: number, y1: number, x0: number, z0: number, dx: number, dz: number, r0: number, r1: number): Limb => {
    const pts: Vector3[] = [];
    const radii: number[] = [];
    const wa = r() * Math.PI * 2;
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      const y = y0 + (y1 - y0) * t;
      const w = 0.12 * Math.sin(t * 5 + wa);
      pts.push(new Vector3(x0 + dx * t + Math.cos(la) * lean(y) + Math.cos(wa) * w, y, z0 + dz * t + Math.sin(la) * lean(y) + Math.sin(wa) * w));
      const flare = y0 < 0 ? 1 + 0.45 * Math.pow(Math.max(1 - (y + 0.35) / 1.0, 0), 2) : 1;
      radii.push((r0 + (r1 - r0) * t) * flare);
    }
    return { pts, radii };
  };
  const R = f.trunk.radius;
  leaders.push(mk(-0.35, trunkTo, 0, 0, 0, 0, R, f.trunk.fork ? R * 0.75 : 0.04));
  if (f.trunk.fork) {
    const from = leaders[0].pts[6];
    for (const s of [-1, 1]) {
      const a = la + s * 1.2;
      leaders.push(mk(from.y, top - r() * 1.2, from.x, from.z, Math.cos(a) * env.radius * 0.45 + (env.dx ?? 0), Math.sin(a) * env.radius * 0.45, R * 0.6, 0.04));
    }
  }
  const leaderAt = (y: number): [Vector3, number] => {
    let best = leaders[0];
    let bi = 0;
    let bd = Infinity;
    for (const l of leaders) {
      l.pts.forEach((q, i) => {
        const d = Math.abs(q.y - y) + (l === leaders[0] && f.trunk.fork && y > trunkTo ? 5 : 0);
        if (d < bd) {
          bd = d;
          best = l;
          bi = i;
        }
      });
    }
    return [best.pts[bi], best.radii[bi]];
  };
  // Whorls of branches, near level and rising a little, reaching the outline.
  let k0 = r() * Math.PI * 2;
  for (let y = env.bottom; y < top - 0.5; y += f.whorl * (0.8 + 0.4 * r())) {
    k0 += 0.9;
    for (let k = 0; k < f.per; k++) {
      const a = k0 + (k / f.per) * Math.PI * 2 + (r() - 0.5) * 0.8;
      const [at, rr] = leaderAt(y);
      const start = at.clone();
      const rise = f.rise + (r() - 0.5) * 0.2;
      const dir = new Vector3(Math.cos(a) * Math.cos(rise), Math.sin(rise), Math.sin(a) * Math.cos(rise));
      const reach = crown.toward(new Vector3(start.x, y, start.z), new Vector3(Math.cos(a), 0, Math.sin(a)), 8);
      if (reach < 0.4) continue;
      const len = reach * (0.75 + 0.25 * r());
      const end = start.clone().addScaledVector(dir, len);
      // A sag in the middle, the tip turning up.
      const midp = start.clone().lerp(end, 0.55).addScaledVector(UP, -len * 0.06);
      end.y += len * 0.06;
      branches.push({ pts: [start, midp, end], radii: [Math.max(rr * 0.45, 0.04), Math.max(rr * 0.25, 0.025), 0.015] });
      const outd = end.clone().sub(midp).normalize();
      if (f.pads > 0.5) {
        // A pad: a flat clump of tufts round the branch's end, wider than tall.
        const n = 6 + Math.floor(r() * 4);
        for (let m = 0; m < n; m++) {
          const q = end.clone().add(new Vector3((r() - 0.5) * 2.0, (r() - 0.35) * 0.6, (r() - 0.5) * 2.0)).addScaledVector(outd, -0.4);
          if (crown.depth(q) < 0) q.lerp(end, 0.6);
          clusters.push({ p: q, dir: outd.clone().addScaledVector(rand3(r, j), 0.5).normalize(), ao: 1, clump: end.clone().addScaledVector(UP, -0.3) });
        }
        const back = start.clone().lerp(end, 0.6);
        clusters.push({ p: back, dir: outd.clone(), ao: 0.85, clump: end.clone().addScaledVector(UP, -0.3) });
      } else {
        // Tufts all along the outer part of the branch.
        for (let t = 0.3; t <= 1.001; t += 0.45 / Math.max(len, 0.5)) {
          const q = start.clone().lerp(end, t).addScaledVector(rand3(r, j), 0.25);
          clusters.push({ p: q, dir: outd.clone().addScaledVector(rand3(r, j), 0.35).normalize(), ao: 0.85 + 0.15 * t, clump: start.clone().lerp(end, 0.6) });
        }
      }
    }
  }
  // The leaders' tips.
  for (const l of leaders.slice(f.trunk.fork ? 1 : 0)) {
    const tip = l.pts[6];
    for (let m = 0; m < 4; m++) clusters.push({ p: tip.clone().addScaledVector(rand3(r, j), 0.4), dir: UP.clone().addScaledVector(rand3(r, j), 0.5).normalize(), ao: 1 });
  }
  const near = fitCount(clusters, Math.round(f.cards * CARDS * (1 + THINNING)), crown, r);
  const wood = (mid: boolean): BufferGeometry => {
    const w = new Wood();
    for (const l of leaders) w.tube(mid ? l.pts.filter((_, i) => i % 2 === 0) : l.pts, mid ? l.radii.filter((_, i) => i % 2 === 0) : l.radii, mid ? SIDES.mid : SIDES.trunk, bark, f.fissure);
    // Mid: only the lower branches show, under the crown.
    for (const b of branches) if (!mid || b.pts[0].y < env.bottom + 2.5) w.tube(b.pts, b.radii, mid ? 3 : SIDES.branch, bark, f.fissure * 0.6);
    core(f, crown, w, mid, seed, near);
    return w.geometry();
  };
  return [
    { leaves: clothe(f, crown, near, TILE.pine, r, false), wood: wood(false) },
    { leaves: clothe(f, crown, near, TILE.pine, rng(seed + 1), true), wood: wood(true) },
    crown,
  ];
}

function growColumn(f: Column, seed: number): [TreeGeometries, TreeGeometries, Crown] {
  const r = rng(seed);
  const crown = new Crown(f.env, r);
  const env = f.env;
  const bark = barkColor(f, seed);
  const j = new Vector3();
  const clusters: Cluster[] = [];
  const n = Math.round(f.cards * CARDS * (1 + THINNING));
  for (let tries = 0; clusters.length < n && tries < n * 20; tries++) {
    // Points over the column's surface, most of them just inside it.
    const y = env.bottom + (env.top - env.bottom) * Math.pow(r(), 0.9);
    const a = r() * Math.PI * 2;
    const rr = crown.r(y, a);
    if (rr <= 0.05) continue;
    const f2 = 0.78 + 0.22 * r();
    const p = new Vector3(crown.center.x + Math.cos(a) * rr * f2, y, crown.center.z + Math.sin(a) * rr * f2);
    // Upright sprays, leaning a little at random.
    const dir = UP.clone().addScaledVector(rand3(r, j), 0.25).normalize();
    clusters.push({ p, dir, ao: 1 });
  }
  const leaves = (mid: boolean, rr: () => number): BufferGeometry => {
    const env2 = crown.env;
    const cards = new Cards({ center: crown.center, bottom: env2.bottom, top: env2.top, radius: env2.radius }, TILE.cypress);
    const list = mid ? clusters.filter((_, i) => i % 3 === 0) : clusters;
    const grow = (mid ? 1.55 : 1) * CARD_SIZE;
    const nn = new Vector3();
    const b = new Vector3();
    for (const c of list) {
      nn.set(c.p.x - crown.center.x, 0, c.p.z - crown.center.z);
      if (nn.lengthSq() < 1e-4) nn.set(1, 0, 0);
      nn.normalize().addScaledVector(rand3(rr, j), 1.1);
      nn.y *= 0.15;
      if (nn.lengthSq() < 1e-4) nn.set(1, 0, 0);
      nn.normalize();
      b.copy(c.dir).addScaledVector(nn, -c.dir.dot(nn)).normalize();
      // No card wider than the column where it sits, or the tip wears them like plates.
      const s = Math.min((f.size[0] + rr() * (f.size[1] - f.size[0])) * grow, crown.r(c.p.y, 0) * 1.4 + 0.3);
      cards.add(c.p, b, nn, s, s, 0.5, rr, c.ao);
    }
    return cards.geometry();
  };
  const wood = (mid: boolean): BufferGeometry => {
    const w = new Wood();
    const pts = [new Vector3(0, -0.3, 0), new Vector3(0.02, env.bottom + 0.5, 0), new Vector3(0, env.top * 0.6, 0.02)];
    w.tube(pts, [f.trunk.radius * 1.3, f.trunk.radius, f.trunk.radius * 0.5], mid ? 4 : 6, bark, f.fissure);
    core(f, crown, w, mid, seed);
    return w.geometry();
  };
  return [{ leaves: leaves(false, r), wood: wood(false) }, { leaves: leaves(true, rng(seed + 1)), wood: wood(true) }, crown];
}

function growBush(f: Bush, seed: number): [TreeGeometries, TreeGeometries, Crown] {
  const r = rng(seed);
  const crown = new Crown(f.env, r);
  const env = f.env;
  const j = new Vector3();
  const clusters: Cluster[] = [];
  const n = Math.round(f.cards * CARDS * (1 + THINNING));
  for (let tries = 0; clusters.length < n && tries < n * 30; tries++) {
    const p = new Vector3((r() * 2 - 1) * env.radius, env.bottom + r() * (env.top - env.bottom), (r() * 2 - 1) * env.radius);
    const d = crown.depth(p);
    if (d < 0 || d > (f.upright ? 0.45 : 0.28)) continue;
    clusters.push({ p, dir: f.upright ? UP.clone().addScaledVector(rand3(r, j), 0.4).normalize() : rand3(r, new Vector3()), ao: 1 });
  }
  const wood = (mid: boolean): BufferGeometry => {
    const w = new Wood();
    core(f, crown, w, mid, seed);
    return w.geometry();
  };
  return [
    { leaves: clothe(f, crown, clusters, TILE.shrub, r, false, !!f.upright), wood: wood(false) },
    { leaves: clothe(f, crown, clusters, TILE.shrub, rng(seed + 1), true, !!f.upright), wood: wood(true) },
    crown,
  ];
}

/** A fan palm: its ringed trunk with the skirt of dead fronds, and its head of fans bent along their length. */
function growPalm(f: Palm, seed: number): [TreeGeometries, TreeGeometries, Crown] {
  const r = rng(seed);
  const h = f.height;
  const lean = (r() - 0.5) * f.lean;
  const la = r() * Math.PI * 2;
  const bark = new Color(f.bark);
  const ring = bark.clone().multiplyScalar(0.8);
  const straw = new Color('#7d6a4c');
  const axis = (y: number) => {
    const t = Math.max(y / h, 0);
    const o = lean * Math.sin(t * Math.PI * 0.7) * 0.9 * h * 0.12;
    return new Vector3(Math.cos(la) * o, y, Math.sin(la) * o);
  };
  const top = axis(h);
  const c = new Color();
  const wood = (mid: boolean): BufferGeometry => {
    const w = new Wood();
    const rings = mid ? 6 : 16;
    const pts: Vector3[] = [];
    const radii: number[] = [];
    for (let i = 0; i <= rings; i++) {
      const y = -0.4 + ((h + 0.4) * i) / rings;
      pts.push(axis(y));
      radii.push(f.radius * (1 - 0.18 * (y / h)) * (y < 0.4 ? 1.25 : 1));
    }
    w.tube(pts, radii, mid ? 5 : 9, (p) => (Math.round((p.y / (h + 0.4)) * 30) % 2 ? ring : bark).clone().multiplyScalar(0.82 + 0.18 * Math.min(p.y / h, 1)), f.fissure);
    // The skirt: old fronds hanging down the top of the trunk (or the cut stalk bases of a trimmed palm).
    const sk = f.skirt;
    const skPts = [axis(h - sk - 0.1), axis(h - sk * 0.4), axis(h + 0.1)];
    const flare = sk > 1 ? 2.2 : 1.45;
    w.tube(skPts, [f.radius * 1.1, f.radius * (flare * 0.8), f.radius * flare], mid ? 6 : 10, (p) => c.copy(straw).multiplyScalar(0.55 + 0.45 * Math.min(Math.max((p.y - h + sk) / sk, 0), 1)), 0.9);
    return w.geometry();
  };
  const leaves = (mid: boolean, rr: () => number): BufferGeometry => {
    const [u0, v1, su, sv] = tileUv(TILE.palm);
    const pos: number[] = [];
    const nrm: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const rnd: number[] = [];
    const index: number[] = [];
    const fronds = mid ? Math.round(f.fronds * 0.6) : f.fronds;
    const dir = new Vector3();
    const side = new Vector3();
    const p = new Vector3();
    const nn = new Vector3();
    const across = new Vector3();
    const v = new Vector3();
    for (let k = 0; k < fronds; k++) {
      const az = k * 2.39996 + rr() * 0.3;
      const t = k / fronds;
      // Young fronds up, old ones out and drooping: a round head.
      const elevation = 1.1 - t * 1.9 + (rr() - 0.5) * 0.25;
      const len = f.length * (0.85 + rr() * 0.25) * (mid ? 1.08 : 1);
      dir.set(Math.cos(az) * Math.cos(elevation), Math.sin(elevation), Math.sin(az) * Math.cos(elevation));
      side.set(-Math.sin(az), 0, Math.cos(az));
      const width = len * (mid ? 0.95 : 0.82);
      const sag = 0.35 * len * (0.4 + t);
      const shade = 0.64 + 0.24 * (1 - t) + (rr() - 0.5) * 0.08;
      // The oldest, lowest fronds yellowing toward the skirt.
      const old = Math.max(t - 0.78, 0) / 0.22;
      const tint: [number, number, number] = [shade * (1 + 0.45 * old), shade * (1 + 0.12 * old), shade * (1 - 0.35 * old)];
      const rows = mid ? 2 : 3;
      // Each fan twice, crossed (flat and on edge), so it has body from every side.
      across.crossVectors(side, dir).normalize();
      for (const wing of [side, across]) {
        const base = pos.length / 3;
        for (let s = 0; s <= rows; s++) {
          const q = s / rows;
          p.copy(top).addScaledVector(dir, len * q);
          p.y -= sag * q * q;
          for (const cx of [-1, 1]) {
            v.copy(p).addScaledVector(wing, (cx * width) / 2);
            pos.push(v.x, v.y, v.z);
            // Out of the head and up.
            nn.copy(v).sub(top).normalize().add(UP).normalize();
            nrm.push(nn.x, nn.y, nn.z);
            uv.push(u0 + ((cx + 1) / 2) * su, v1 - sv + q * sv);
            col.push(tint[0], tint[1], tint[2] * (0.96 + rr() * 0.08));
            rnd.push(-1);
          }
          if (s) {
            const a = base + (s - 1) * 2;
            index.push(a, a + 1, a + 3, a, a + 3, a + 2);
          }
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    // Palms keep every frond (a negative number is never thinned).
    g.setAttribute('aCard', new Float32BufferAttribute(rnd.map(() => -1), 1));
    g.setIndex(index);
    g.computeBoundingSphere();
    return g;
  };
  const crown = new Crown({ bottom: h - 1.2, top: h + 1.6, radius: f.length * 0.95, peak: 0.5, p: 2, lobes: 0 }, r);
  return [{ leaves: leaves(false, r), wood: wood(false) }, { leaves: leaves(true, rng(seed + 1)), wood: wood(true) }, crown];
}

/** How many of a species' forms phones keep (fewer draw calls): two of the common street and park trees, one of the rest. */
const PHONE_FORMS: Record<TreeSpecies, number> = { broadleaf: 2, mulberry: 2, acacia: 2, pine: 2, cypress: 1, olive: 1, palm: 1, shrub: 1 };

/** A species' forms. */
function formsOf(sp: TreeSpecies): Form[] {
  return QUALITY.low ? FORMS[sp].slice(0, PHONE_FORMS[sp]) : FORMS[sp];
}

let models: TreeModel[][] | null = null;

/** Every species' forms, in TREE_SPECIES order of `species`, built once. */
export function treeModels(species: readonly TreeSpecies[]): TreeModel[][] {
  if (models) return models;
  models = species.map((sp, si) =>
    formsOf(sp).map((form, fi) => {
      const seed = 1000 + si * 97 + fi * 13;
      const [near, mid, crown] =
        form.kind === 'broad' ? growBroad(form, seed, TILE[sp])
        : form.kind === 'pine' ? growPine(form, seed)
        : form.kind === 'column' ? growColumn(form, seed)
        : form.kind === 'bush' ? growBush(form, seed)
        : growPalm(form, seed);
      const env = crown.env;
      const fit: [number, number, number] = form.kind === 'palm' ? [form.height - 0.6, 2.2, form.length * 0.9] : [env.bottom, env.top - env.bottom, env.radius * (0.86 + env.lobes * 0.2)];
      return { species: sp, name: form.name, near: oneGeometry(near), mid: oneGeometry(mid), fit, leaf: new Color(form.leaf) };
    }),
  );
  return models;
}

/**
 * Wood and leaves as one geometry, drawn with the leaf material in one call: the wood samples
 * one opaque white texel of the atlas (all its corners the same, so it never blurs into the
 * mipmaps) and is never thinned; the cards have no bark.
 */
function oneGeometry({ leaves, wood }: TreeGeometries): BufferGeometry {
  const n = wood.getAttribute('position').count;
  wood.setAttribute('uv', new Float32BufferAttribute(new Float32Array(n * 2).map((_, i) => WOOD_UV[i % 2]), 2));
  wood.setAttribute('aCard', new Float32BufferAttribute(new Float32Array(n).fill(-1), 1));
  leaves.setAttribute('aBark', new Float32BufferAttribute(new Float32Array(leaves.getAttribute('position').count), 1));
  const g = n ? mergeGeometries([wood, leaves]) : leaves;
  if (!g) throw new Error('Could not merge a tree');
  g.computeBoundingSphere();
  return g;
}

/** The forms' shares of a species' trees: [in parks and lawns, along streets]. */
export function formWeights(sp: TreeSpecies): [number, number][] {
  return formsOf(sp).map((f) => f.weight);
}
