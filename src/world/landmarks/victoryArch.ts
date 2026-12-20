import { CanvasTexture, DoubleSide, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import type { Footprint } from '../buildings';
import { footprintFromRing } from '../collision';
import { MeshBuilder, ringArea, type V2, type V3 } from './meshBuilder';

/**
 * A frame of reference on the ground: u along an axis, v to its left (seen from above with
 * north up, facing along the axis), y up from a base height. Builds world points and directions.
 */
export class Frame {
  constructor(
    readonly origin: V2,
    readonly axis: V2,
    readonly base: number,
  ) {}

  /** World point at u along the axis, v to its left, y above the base. */
  at(u: number, v: number, y: number): V3 {
    const [ax, az] = this.axis;
    return [this.origin[0] + u * ax + v * az, this.base + y, this.origin[1] + u * az - v * ax];
  }

  /** World direction for (du, dv) in the frame, plus dy. */
  dir(du: number, dv: number, dy = 0): V3 {
    const [ax, az] = this.axis;
    return [du * ax + dv * az, dy, du * az - dv * ax];
  }

  /** World x/z of (u, v). */
  xz(u: number, v: number): V2 {
    const p = this.at(u, v, 0);
    return [p[0], p[2]];
  }
}

/**
 * The Victory Arch (Zəfər Tağı, 2024; Simmetrico): 44 m tall and 22 m wide at
 * the park's entrance, two pylons of 44 columns (one for each day of the 2020
 * war) under a pierced lattice canopy carved like a spreading tree. Each pylon
 * is a finned outer wall (a fin for each column) and a row of tall twisted
 * blades along its inner side; the pylons draw together and step down from 44 m
 * at the entrance (west) to 30 m at the far end, so the passage narrows and its
 * canopy slopes down.
 * After dark the blades and inner walls glow amber and the canopy gold.
 * Measurements: Wikipedia "Victory Park (Baku)" (44 m, 22 m, 44 columns);
 * the depth and taper from OSM's outline and photos.
 */
const WEST = -11.6; // u of the entrance face
const EAST = 12; // u of the far end
const HALF_WEST = 11; // half the span between the outer walls' inner faces at the entrance
const HALF_EAST = 6.6; // and at the far end
const TOP_WEST = 44;
const TOP_EAST = 30;
const WALL = 0.7; // outer wall thickness
const COLUMNS = 22; // blades per pylon
const BLADE = 1.9; // blade width
const BLADE_T = 0.3;

/** The passage between the pylons, in the arch's frame: from u = west to east, ±halfAt(u) across. */
export const ARCH_PASSAGE = {
  west: WEST,
  east: EAST,
  halfAt: (u: number) => halfAt(Math.min(Math.max(u, WEST), EAST)),
};

const along = (u: number) => (u - WEST) / (EAST - WEST);
/** Half span between the walls' inner faces at u, and the height of the walls' tops there. */
const halfAt = (u: number) => HALF_WEST + (HALF_EAST - HALF_WEST) * along(u);
const topAt = (u: number) => TOP_WEST + (TOP_EAST - TOP_WEST) * along(u);

/**
 * White stone. After dark the blades and inner walls (glow = height above the
 * ground, -1 where unlit) turn amber as in night photos: brightest at the foot
 * by the uplights and again near the top under the canopy's lamp strings.
 */
function whiteMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0xeeebe4, roughness: 0.5, metalness: 0 });
  patchMaterial(m, 'victory-arch-glow', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glow;\nvarying float vGlow;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vGlow;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 && vGlow >= 0.0 ) {
	float flood = 0.3 + 0.6 * exp( - vGlow / 7.0 ) + 0.5 * smoothstep( 18.0, 34.0, vGlow );
	totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.52, 0.2 ) * ( 0.75 * flood * cityLights );
}`,
      );
  });
  return m;
}

/** Small warm lamps: dark by day, bright after dark (bloom turns them into points of light). */
export function lampMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color: 0x2a2724, roughness: 0.6, metalness: 0 });
  patchMaterial(m, 'victory-lamps', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.76, 0.46 ) * 7.0 * cityLights;',
      );
  });
  return m;
}

/**
 * The canopy's lattice, after the owner's photos from below (3 and 8): a
 * white plate carved as a tree whose trunk rises from the far end and forks
 * four times on its way to the entrance, the branches solid, and between
 * them close-packed leaf-shaped openings angled off the branches like the
 * veins of a feather, small near the trunk and larger toward the entrance.
 * x runs from the entrance (0) to the far end (1), y across. Alpha 0 in the
 * openings (drawn with alphaTest). Laid out in meters on the canopy's
 * trapezoid, so the leaves keep their shape where the walls draw together.
 */
function latticeTexture(size: number): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let seed = 44;
  const r = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  g.fillStyle = '#f2efe8';
  g.fillRect(0, 0, size, size);
  const u0 = WEST + 0.45;
  const L = EAST - 0.4 - u0;
  const half = (a: number) => halfAt(u0 + Math.min(Math.max(a, 0), L));
  // Branches in meters: a along from the entrance, b across from the middle, w wide.
  const branches: { a0: number; b0: number; a1: number; b1: number; w: number }[] = [];
  const grow = (a: number, b: number, ang: number, len: number, w: number, depth: number) => {
    const a1 = a - Math.cos(ang) * len;
    const lim = half(a1) - 0.9;
    const b1 = Math.max(-lim, Math.min(lim, b + Math.sin(ang) * len));
    branches.push({ a0: a, b0: b, a1, b1, w });
    if (depth >= 4 || a1 < 1.6) return;
    const spread = 0.3 + r() * 0.16;
    grow(a1, b1, ang - spread, len * (0.72 + r() * 0.1), w * 0.66, depth + 1);
    grow(a1, b1, ang + spread, len * (0.72 + r() * 0.1), w * 0.66, depth + 1);
  };
  grow(L + 0.5, 0, 0, 7.2, 1.5, 0);
  /** Distance from (a, b) to the nearest branch's edge, that branch's direction toward the entrance, and which side of it (a, b) is on. */
  const nearest = (a: number, b: number): [number, number, number, number] => {
    let best = Infinity;
    let da = -1;
    let db = 0;
    let side = 1;
    for (const br of branches) {
      const ea = br.a1 - br.a0;
      const eb = br.b1 - br.b0;
      const l2 = ea * ea + eb * eb;
      const t = Math.max(0, Math.min(1, ((a - br.a0) * ea + (b - br.b0) * eb) / l2));
      const [oa, ob] = [a - br.a0 - ea * t, b - br.b0 - eb * t];
      const d = Math.hypot(oa, ob) - br.w / 2;
      if (d < best) {
        best = d;
        const l = Math.sqrt(l2);
        da = ea / l;
        db = eb / l;
        side = da * ob - db * oa >= 0 ? 1 : -1;
      }
    }
    return [best, da, db, side];
  };
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  const leaf = (a: number, b: number, ang: number, len: number, wid: number) => {
    g.save();
    g.translate((a / L) * size, (0.5 + b / (2 * half(a))) * size);
    g.scale(size / L, size / (2 * half(a))); // meters from here on
    g.rotate(ang);
    // A leaf, a little lopsided: fuller toward its stalk end, one side rounder than the other.
    const [w1, w2] = [wid * (0.65 + r() * 0.25), wid * (0.65 + r() * 0.25)];
    g.beginPath();
    g.moveTo(-len / 2, 0);
    g.bezierCurveTo(-len / 3, -w1, len / 5, -w1 * 0.9, len / 2, 0);
    g.bezierCurveTo(len / 5, w2 * 0.9, -len / 3, w2, -len / 2, 0);
    g.fill();
    g.restore();
  };
  const RIM = 0.4; // a solid border round the plate
  // Leaves packed by dart throwing: each keeps its neighbors at least its spacing away,
  // the spacing growing from the trunk to the entrance.
  const spacing = (a: number) => 0.55 + 0.75 * (1 - a / L);
  const cell = 0.5;
  const grid = new Map<number, [number, number][]>();
  const key = (i: number, j: number) => i * 1000 + j;
  const free = (a: number, b: number, sp: number) => {
    const [i0, j0] = [Math.floor(a / cell), Math.floor((b + 20) / cell)];
    const n = Math.ceil(sp / cell);
    for (let i = i0 - n; i <= i0 + n; i++) {
      for (let j = j0 - n; j <= j0 + n; j++) {
        for (const [qa, qb] of grid.get(key(i, j)) ?? []) if (Math.hypot(qa - a, qb - b) < sp) return false;
      }
    }
    return true;
  };
  for (let k = 0; k < 16000; k++) {
    const a = RIM + 0.3 + r() * (L - 2 * RIM - 0.5);
    const h = half(a) - RIM - 0.3;
    const b = (r() * 2 - 1) * h;
    const sp = spacing(a);
    const [d, da, db, side] = nearest(a, b);
    if (d < 0.06 || !free(a, b, sp * 0.86)) continue;
    const len = Math.min(sp * 1.3, d * 2.4 + 0.3);
    if (len < 0.28) continue;
    const cellKey = key(Math.floor(a / cell), Math.floor((b + 20) / cell));
    if (!grid.has(cellKey)) grid.set(cellKey, []);
    grid.get(cellKey)!.push([a, b]);
    // Along the branch, angled out to the side the leaf is on.
    const ang = Math.atan2(db, da) + side * (0.35 + r() * 0.4);
    leaf(a, b, ang, len, len * (0.46 + r() * 0.16));
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function latticeMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({
    map: latticeTexture(QUALITY.low ? 512 : 1024),
    alphaTest: 0.5,
    side: DoubleSide,
    roughness: 0.55,
    metalness: 0,
  });
  // Lit gold from the uplights below after dark.
  patchMaterial(m, 'victory-lattice', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.55, 0.2 ) * 0.8 * cityLights;',
      );
  });
  return m;
}

/** A box in the frame: u0..u1 along, v0..v1 across, y0..y1 up (no bottom). */
function box(b: MeshBuilder, f: Frame, u0: number, u1: number, v0: number, v1: number, y0: number, y1: number): void {
  const p = (u: number, v: number, y: number) => f.at(u, v, y);
  const uv: [V2, V2, V2, V2] = [[0, 0], [1, 0], [1, 1], [0, 1]];
  b.face([p(u0, v0, y0), p(u0, v1, y0), p(u0, v1, y1), p(u0, v0, y1)], f.dir(-1, 0), uv);
  b.face([p(u1, v0, y0), p(u1, v1, y0), p(u1, v1, y1), p(u1, v0, y1)], f.dir(1, 0), uv);
  b.face([p(u0, v0, y0), p(u1, v0, y0), p(u1, v0, y1), p(u0, v0, y1)], f.dir(0, -1), uv);
  b.face([p(u0, v1, y0), p(u1, v1, y0), p(u1, v1, y1), p(u0, v1, y1)], f.dir(0, 1), uv);
  b.face([p(u0, v0, y1), p(u1, v0, y1), p(u1, v1, y1), p(u0, v1, y1)], [0, 1, 0], uv);
}

/** Normal of the vertical strip from a to b (frame u/v) on the side of `toward` (a frame u/v direction). */
function stripNormal(f: Frame, a: V2, b: V2, toward: V2): V3 {
  let n: V2 = [b[1] - a[1], -(b[0] - a[0])];
  if (n[0] * toward[0] + n[1] * toward[1] < 0) n = [-n[0], -n[1]];
  const l = Math.hypot(n[0], n[1]);
  return f.dir(n[0] / l, n[1] / l);
}

/** One pylon (side s = 1 left of the axis, -1 right): outer wall, frame posts and the twisted blades. */
function pylon(b: MeshBuilder, f: Frame, s: number): void {
  const inner = (u: number): V2 => [u, s * halfAt(u)];
  const outer = (u: number): V2 => [u, s * (halfAt(u) + WALL)];
  const flutes = COLUMNS;
  // The outer wall's face: a flute for each column, unlit at night (the uplights are inside).
  b.floodlit = false;
  for (let j = 0; j < flutes; j++) {
    const ua = WEST + ((EAST - WEST) * j) / flutes;
    const ub = WEST + ((EAST - WEST) * (j + 1)) / flutes;
    // A sawtooth: a long face swinging in by 0.55 m, then a short return, so the
    // columns read as fins in side light as they do on the real arch.
    const um = ub - 0.18;
    const pa = outer(ua);
    const pb = outer(ub);
    const pm: V2 = [um, s * (halfAt(um) + WALL - 0.55)];
    for (const [a, c] of [[pa, pm], [pm, pb]] as [V2, V2][]) {
      b.face(
        [f.at(a[0], a[1], 0), f.at(c[0], c[1], 0), f.at(c[0], c[1], topAt(c[0])), f.at(a[0], a[1], topAt(a[0]))],
        stripNormal(f, a, c, [0, s]),
        [[0, 0], [1, 0], [1, 1], [0, 1]],
      );
    }
  }
  // Its top and its inner face (behind the blades, lit).
  const [iw, ie, ow, oe] = [inner(WEST), inner(EAST), outer(WEST), outer(EAST)];
  b.face([f.at(iw[0], iw[1], TOP_WEST), f.at(ie[0], ie[1], TOP_EAST), f.at(oe[0], oe[1], TOP_EAST), f.at(ow[0], ow[1], TOP_WEST)], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  b.floodlit = true;
  b.face([f.at(iw[0], iw[1], 0), f.at(ie[0], ie[1], 0), f.at(ie[0], ie[1], TOP_EAST), f.at(iw[0], iw[1], TOP_WEST)], stripNormal(f, iw, ie, [0, -s]), [[0, 0], [1, 0], [1, 1], [0, 1]]);

  // The frame: a flat post at the entrance and a slimmer one at the far end.
  b.floodlit = false;
  const vIn = Math.min(Math.abs(halfAt(WEST)) - 2.4, 9);
  const vOut = halfAt(WEST) + WALL + 0.05;
  box(b, f, WEST - 0.75, WEST + 0.45, s > 0 ? vIn : -vOut, s > 0 ? vOut : -vIn, 0, TOP_WEST + 0.6);
  const ve = halfAt(EAST);
  box(b, f, EAST - 0.4, EAST + 0.45, s > 0 ? ve - 0.9 : -(ve + WALL + 0.05), s > 0 ? ve + WALL + 0.05 : -(ve - 0.9), 0, TOP_EAST + 0.6);

  // The blades: 22 tall plates standing along the wall's inner side, each twisted
  // from lying nearly along the wall at the top to facing the entrance at its foot.
  b.floodlit = true;
  const seg = QUALITY.low ? 3 : 10; // phones: coarser twist (pays for the park's additions)
  const wallDir: V2 = [EAST - WEST, s * (HALF_EAST - HALF_WEST)];
  const wl = Math.hypot(wallDir[0], wallDir[1]);
  const d0: V2 = [wallDir[0] / wl, wallDir[1] / wl];
  for (let i = 0; i < COLUMNS; i++) {
    const t = (i + 0.5) / COLUMNS;
    const u = WEST + 1.0 + t * (EAST - WEST - 1.5);
    const h = topAt(u) - 0.35;
    const level = (k: number) => {
      const y = (h * k) / seg;
      const lo = Math.pow(1 - y / h, 1.4);
      const phi = s * ((12 + 46 * lo) * Math.PI) / 180;
      const bd: V2 = [d0[0] * Math.cos(phi) - d0[1] * Math.sin(phi), d0[0] * Math.sin(phi) + d0[1] * Math.cos(phi)];
      const nd: V2 = [-bd[1], bd[0]];
      const bow = 0.45 * Math.sin((Math.PI * y) / h);
      const c: V2 = [u, s * (halfAt(u) - 1.15 - bow)];
      const corner = (eb: number, en: number): V3 => f.at(c[0] + bd[0] * eb + nd[0] * en, c[1] + bd[1] * eb + nd[1] * en, y);
      return {
        y,
        a: corner(-BLADE / 2, BLADE_T / 2),
        b: corner(BLADE / 2, BLADE_T / 2),
        c: corner(BLADE / 2, -BLADE_T / 2),
        d: corner(-BLADE / 2, -BLADE_T / 2),
        n: f.dir(nd[0], nd[1]),
        e: f.dir(bd[0], bd[1]),
      };
    };
    const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    let lo = level(0);
    for (let k = 1; k <= seg; k++) {
      const hi = level(k);
      // Broad faces (+n and -n), then the two edges (-e at the west end, +e at the east).
      const quads: [V3, V3, V3, V3, V3, V3][] = [
        [lo.a, lo.b, hi.b, hi.a, lo.n, hi.n],
        [lo.d, lo.c, hi.c, hi.d, neg(lo.n), neg(hi.n)],
        [lo.a, lo.d, hi.d, hi.a, neg(lo.e), neg(hi.e)],
        [lo.b, lo.c, hi.c, hi.b, lo.e, hi.e],
      ];
      for (const [p0, p1, p2, p3, n0, n1] of quads) {
        b.triangle(p0, p1, p2, n0, n0, n1, [0, 0], [1, 0], [1, 1], n0);
        b.triangle(p0, p2, p3, n0, n1, n1, [0, 0], [1, 1], [0, 1], n0);
      }
      lo = hi;
    }
    b.face([lo.a, lo.b, lo.c, lo.d], [0, 1, 0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
}

/** The arch at origin facing along axis; its small lamps go into `lamps` (lampMaterial) if given, else a mesh of their own. */
export function createVictoryArch(origin: V2, axis: V2, base: number, lamps?: MeshBuilder): { group: Group; footprints: Footprint[]; uplights: V2[] } {
  const f = new Frame(origin, axis, base);
  const group = new Group();
  group.name = 'victory-arch';

  const white = new MeshBuilder();
  white.ground = base;
  pylon(white, f, 1);
  pylon(white, f, -1);
  // The entrance's lintel, and a slimmer one at the far end, carrying the canopy.
  white.floodlit = false;
  const ow = halfAt(WEST) + WALL + 0.05;
  box(white, f, WEST - 0.75, WEST + 0.45, -ow, ow, TOP_WEST - 1.3, TOP_WEST + 0.6);
  const oe = halfAt(EAST) + WALL + 0.05;
  box(white, f, EAST - 0.4, EAST + 0.45, -oe, oe, TOP_EAST - 0.9, TOP_EAST + 0.6);
  const whiteMesh = new Mesh(white.build(), whiteMaterial());
  whiteMesh.name = 'victory-arch-stone';

  // The lattice canopy between the walls' tops, in strips so its pattern keeps its shape.
  const lattice = new MeshBuilder();
  lattice.floodlit = false;
  const strips = 12;
  const u0 = WEST + 0.45;
  const u1 = EAST - 0.4;
  for (let k = 0; k < strips; k++) {
    const ua = u0 + ((u1 - u0) * k) / strips;
    const ub = u0 + ((u1 - u0) * (k + 1)) / strips;
    const [ya, yb] = [topAt(ua) - 0.45, topAt(ub) - 0.45];
    const [ha, hb] = [halfAt(ua), halfAt(ub)];
    const [ta, tb] = [k / strips, (k + 1) / strips];
    // Facing down (the side seen from the plaza); double-sided, so it shows from above too.
    lattice.face(
      [f.at(ua, -ha, ya), f.at(ub, -hb, yb), f.at(ub, hb, yb), f.at(ua, ha, ya)],
      [0, -1, 0],
      [[ta, 0], [tb, 0], [tb, 1], [ta, 1]],
    );
  }
  const latticeMesh = new Mesh(lattice.build(), latticeMaterial());
  latticeMesh.name = 'victory-arch-lattice';

  // Lamps: one in each top corner of the entrance, and a string under each top edge of the canopy.
  const own = !lamps;
  const lb = lamps ?? new MeshBuilder();
  lb.floodlit = false;
  for (const s of [1, -1]) {
    const v = s * (halfAt(WEST) - 0.3);
    box(lb, f, WEST + 0.45, WEST + 0.95, v - 0.25, v + 0.25, TOP_WEST - 1.9, TOP_WEST - 1.4);
    for (let u = WEST + 2; u < EAST - 1; u += 1.6) {
      const vv = s * (halfAt(u) - 0.12);
      const y = topAt(u) - 0.75;
      box(lb, f, u - 0.09, u + 0.09, vv - 0.09, vv + 0.09, y - 0.09, y + 0.09);
    }
  }
  for (const m of [whiteMesh, latticeMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  // Phones skip the alpha-tested canopy's shadow (a draw call); the walls' shadow stays.
  latticeMesh.castShadow = !QUALITY.low;
  group.add(whiteMesh, latticeMesh);
  if (own) {
    const lampMesh = new Mesh(lb.build(), lampMaterial());
    lampMesh.name = 'victory-arch-lamps';
    group.add(lampMesh);
  }

  const footprints: Footprint[] = [];
  for (const s of [1, -1]) {
    const ring: V2[] = [
      f.xz(WEST - 0.8, s * (halfAt(WEST) + WALL + 0.1)),
      f.xz(EAST + 0.5, s * (halfAt(EAST) + WALL + 0.1)),
      f.xz(EAST + 0.5, s * (halfAt(EAST) - 2.4)),
      f.xz(WEST - 0.8, s * (halfAt(WEST) - 2.4)),
    ];
    if (ringArea(ring) < 0) ring.reverse();
    footprints.push(footprintFromRing(ring));
  }
  // Where the uplights at the blades' feet light the passage floor (x, z), for the baked lamp map.
  const uplights: V2[] = [];
  for (const u of [-7, 1, 8]) for (const s of [1, -1]) uplights.push(f.xz(u, s * (halfAt(u) - 2.2)));
  return { group, footprints, uplights };
}
