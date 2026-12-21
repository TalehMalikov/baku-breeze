import type { PropsData } from '../../data/propsData';
import { squareClear, squarePathDist } from '../landmarks/fountainSquare';
import { rng } from '../treeCrowns';

/**
 * Where the "Soyuq Əllər, İsti Ürək" (Cold Hands, Warm Heart) fair stands on
 * Fountain Square: the Nargis Fund's charity fair, held every winter since
 * 2013. Its 2026-27 edition ("Qış dostu", Winter Friend, 27 November to
 * 5 January) has 60 large and 20 small wooden houses, 11 colored metal
 * containers and three two-storey restaurants, a tree you can step into, and
 * the bear and penguin mascots, in the square's eastern part, where its main
 * gate opens onto Nizami (Torgovaya) Street at the square's east corner (as
 * in photos geotagged there). Here the houses line the square's footpaths
 * with their counters to the walk, keeping clear of the raised beds, trees,
 * lamps and pools the square lays out (squareClear), and of every footpath,
 * so all the paths stay walkable. Bunting and festoon lights are strung across
 * the walks between poles, and from the tree's star light strings fan out to
 * poles round it. Laid out once, the same every time (and for the people,
 * who keep out of the stalls).
 */

export type StallKind = 'chalet' | 'kiosk' | 'container' | 'restaurant' | 'balloon' | 'booth';

export interface Stall {
  kind: StallKind;
  x: number;
  z: number;
  /** Unit vector the front (the counter) faces. */
  fx: number;
  fz: number;
  /** Width along the front, depth front to back. */
  w: number;
  d: number;
  /** 0..1, for its paint and details. */
  seed: number;
}

export interface FairLayout {
  stalls: Stall[];
  /** Poles for the bunting and lights: x, z, height. */
  poles: [number, number, number][];
  /** Cords between pole tops: indices into poles, and whether it carries pennants (else festoon bulbs). */
  spans: [number, number, boolean][];
  tree: { x: number; z: number; height: number; fx: number; fz: number };
  /** Poles the light strings from the tree's star run down to. */
  canopy: number[];
  arches: { x: number; z: number; fx: number; fz: number; width: number }[];
  mascots: { x: number; z: number; fx: number; fz: number; kind: 'bear' | 'penguin' }[];
  /** The blue picket fence either side of the main gate: runs from (ax, az) to (bx, bz). */
  fences: [number, number, number, number][];
  /** Footprints people keep out of (stalls, poles, the tree): flat rings x0, z0, x1, z1, ... */
  footprints: number[][];
  /** The walks the stalls line (center lines, flat x, z, ...), and the poles along each, for the canopy of cords over them. */
  walks: { pts: readonly number[]; poles: number[] }[];
  /** Footprints the canopy's cords keep off (the two-storey restaurants, which stand higher). */
  tall: number[][];
}

/** The tree, its foot in the open paving west of the balls, its door facing the walk from the main gate. */
const TREE = { x: 8, z: -584, height: 18 };
/** Where the fair's tree stands (for its music). */
export const FAIR_TREE: { readonly x: number; readonly z: number } = TREE;
/** The three two-storey restaurants, in the square's widest gaps (x, z, facing x, z). */
const RESTAURANTS: [number, number, number, number][] = [
  [-14, -530, 0.31, 0.95],
  [38.5, -537, -0.94, 0.33],
  [-14, -579.5, 0.1, -0.99],
];
/** The open place inside the main gate, kept free for people (mascots, the balloon house round its edge). */
const PLAZA = { x: 46, z: -609, r: 6.5 };

/** The walks the stalls line (stretches of the square's mapped footpaths), and which kinds go where. */
const STREETS: { pts: number[]; kinds: StallKind[] }[] = [
  // Along the north side, inside the gate: the containers.
  { pts: [71.0, -624.7, 56.3, -619.3, 44.0, -614.8], kinds: ['container'] },
  // From the main gate down the square's east side.
  { pts: [63.8, -612.1, 50.4, -573.9, 48.9, -570.2, 47.4, -566.3, 23.5, -503.6], kinds: ['chalet', 'chalet', 'chalet', 'kiosk', 'chalet', 'chalet', 'booth', 'chalet', 'chalet', 'kiosk'] },
  // The north walk on to the tree.
  { pts: [28.0, -609.4, 0.2, -600.3], kinds: ['container', 'container', 'kiosk'] },
  // The diagonal walk through the middle, past the tree, and its branch to the south.
  { pts: [22.2, -586.8, 13.7, -573.0, -27.5, -556.1, -25.0, -541.3, -45.4, -532.6], kinds: ['chalet', 'chalet', 'kiosk', 'chalet', 'chalet', 'container'] },
  { pts: [13.7, -573.0, 8.4, -560.1, 3.4, -555.2, -3.8, -551.1, -25.0, -541.3], kinds: ['chalet', 'kiosk', 'chalet', 'chalet'] },
  // Along the south side toward the Double Gates' walk.
  { pts: [23.5, -503.6, 21.5, -500.2, 18.7, -498.2, -48.3, -476.5], kinds: ['chalet', 'chalet', 'kiosk', 'chalet', 'container'] },
  // The north walk west of the tree.
  { pts: [-19.8, -593.8, -60.0, -580.6], kinds: ['chalet', 'chalet', 'kiosk', 'container'] },
];

const SIZE: Record<StallKind, [number, number]> = {
  chalet: [3.0, 2.3],
  kiosk: [2.0, 1.6],
  container: [6.06, 2.44],
  restaurant: [8.4, 5.2],
  balloon: [3.4, 2.6],
  booth: [1.8, 1.5],
};

/** Meters every footpath's center line keeps clear of stalls (the walks stay at least 4.8 m wide). */
const WALK = 2.4;

let cached: FairLayout | null = null;

/** The city's benches, lamps and trees on and round the square (x, z, radius kept clear), which the stalls keep off. */
const furniture: number[] = [];

/** Tells the fair where the city's benches, lamps and trees stand (before it's first laid out). */
export function fairKeepsClearOf(props: Pick<PropsData, 'precision' | 'benches' | 'lamps' | 'trees'>): void {
  const k = 1 / props.precision;
  furniture.length = 0;
  for (const [flat, stride, r] of [
    [props.benches, 3, 1.15],
    [props.lamps, 4, 0.45],
    [props.trees, 4, 0.8],
  ] as const) {
    for (let i = 0; i < flat.length; i += stride) {
      const x = flat[i] * k;
      const z = flat[i + 1] * k;
      if (x > -150 && x < 90 && z > -645 && z < -440) furniture.push(x, z, r);
    }
  }
  cached = null;
}
const onFurniture = (x: number, z: number, margin: number): boolean => {
  for (let i = 0; i < furniture.length; i += 3) if (Math.hypot(x - furniture[i], z - furniture[i + 1]) < furniture[i + 2] + margin) return true;
  return false;
};

/** The fair's layout (empty while Fountain Square isn't laid out). */
export function fairLayout(): FairLayout {
  if (cached) return cached;
  const rand = rng(2627);
  const stalls: Stall[] = [];
  const rects: number[][] = []; // footprints placed so far, with their gap
  const bodies: number[][] = []; // the stalls' own footprints, a hand's width round
  const reserved: [number, number, number][] = [
    [TREE.x, TREE.z, 5.6],
    [PLAZA.x, PLAZA.z, PLAZA.r],
  ];

  const corners = (x: number, z: number, fx: number, fz: number, w: number, d: number, grow = 0): number[] => {
    const [rx, rz] = [fz, -fx];
    const hw = w / 2 + grow;
    const hd = d / 2 + grow;
    return [x - rx * hw - fx * hd, z - rz * hw - fz * hd, x + rx * hw - fx * hd, z + rz * hw - fz * hd, x + rx * hw + fx * hd, z + rz * hw + fz * hd, x - rx * hw + fx * hd, z - rz * hw + fz * hd];
  };
  const inRect = (r: number[], x: number, z: number): boolean => {
    let hit = false;
    for (let i = 0, j = 6; i < 8; j = i, i += 2) {
      if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
    }
    return hit;
  };
  /** Room for a footprint here: open paving all over it, clear of the walks, the reserved places and the stalls already placed. */
  const fits = (x: number, z: number, fx: number, fz: number, w: number, d: number, keep = WALK): boolean => {
    const [rx, rz] = [fz, -fx];
    const nw = Math.max(2, Math.ceil(w / 0.9));
    const nd = Math.max(2, Math.ceil(d / 0.9));
    for (let i = 0; i <= nw; i++) {
      for (let j = 0; j <= nd; j++) {
        const u = -w / 2 + (w * i) / nw;
        const v = -d / 2 + (d * j) / nd;
        const px = x + rx * u + fx * v;
        const pz = z + rz * u + fz * v;
        if (squarePathDist(px, pz) < keep) return false;
        if (reserved.some(([cx, cz, r]) => Math.hypot(px - cx, pz - cz) < r)) return false;
        if (rects.some((r) => inRect(r, px, pz))) return false;
        if (!squareClear(px, pz, 0.3) || onFurniture(px, pz, 0.15)) return false;
      }
    }
    return true;
  };
  const place = (kind: StallKind, x: number, z: number, fx: number, fz: number): void => {
    const [w, d] = SIZE[kind];
    stalls.push({ kind, x, z, fx, fz, w, d, seed: rand() });
    rects.push(corners(x, z, fx, fz, w, d, 0.35));
    bodies.push(corners(x, z, fx, fz, w, d, 0.08));
  };

  if (!squareClear(PLAZA.x, PLAZA.z, 0)) {
    // The square isn't laid out (yet, or without landmarks): no fair.
    return { stalls: [], poles: [], spans: [], tree: { ...TREE, fx: 1, fz: 0 }, canopy: [], arches: [], mascots: [], fences: [], footprints: [], walks: [], tall: [] };
  }

  // The gates: the main one over the walk at the east corner, from Nizami Street, and the white one where the
  // diagonal walk from the square's middle enters the fair. Their pillars are kept clear of the stalls.
  const arches = [
    { x: 66.0, z: -617.4, fx: -0.42, fz: 0.91, width: 6.4 },
    { x: -21.3, z: -558.6, fx: 0.926, fz: -0.38, width: 6.4 },
  ];
  for (const a of arches) {
    const l = Math.hypot(a.fx, a.fz);
    a.fx /= l;
    a.fz /= l;
  }

  for (const a of arches) {
    for (const side of [-1, 1]) reserved.push([a.x + a.fz * side * (a.width / 2 + 0.45), a.z - a.fx * side * (a.width / 2 + 0.45), 1.0]);
    // And the walk through it, a few meters either side.
    for (const k of [-4, -1.5, 1.5, 4]) reserved.push([a.x + a.fx * k, a.z + a.fz * k, a.width / 2 - 0.4]);
  }

  for (const [x, z, gx, gz] of RESTAURANTS) {
    // Its front to the nearest walk (down the slope of the distance to the footpaths), if it fits so; else as given.
    const e = 0.5;
    const ax = squarePathDist(x - e, z) - squarePathDist(x + e, z);
    const az = squarePathDist(x, z - e) - squarePathDist(x, z + e);
    const al = Math.hypot(ax, az) || 1;
    const gl = Math.hypot(gx, gz);
    const [w, d] = SIZE.restaurant;
    const facing = [
      [ax / al, az / al],
      [gx / gl, gz / gl],
    ].find(([fx, fz]) => fits(x, z, fx, fz, w, d, WALK - 0.4)) ?? [gx / gl, gz / gl];
    place('restaurant', x, z, facing[0], facing[1]);
  }
  // The balloon house and two photo booths round the plaza inside the gate, facing into it (the first
  // direction round from the one given with room for them).
  for (const [a0, kind] of [
    [-2.2, 'balloon'],
    [1.2, 'booth'],
    [1.75, 'booth'],
  ] as [number, StallKind][]) {
    let done = false;
    for (let turn = 0; turn < 12 && !done; turn++) {
      const a = a0 + (turn % 2 ? 1 : -1) * Math.ceil(turn / 2) * 0.26;
      for (let extra = 0; extra < 6 && !done; extra += 0.5) {
        const r = PLAZA.r + SIZE[kind][1] / 2 + 0.4 + extra;
        const x = PLAZA.x + Math.cos(a) * r;
        const z = PLAZA.z + Math.sin(a) * r;
        if (fits(x, z, -Math.cos(a), -Math.sin(a), ...SIZE[kind])) {
          place(kind, x, z, -Math.cos(a), -Math.sin(a));
          done = true;
        }
      }
    }
  }

  // As many as the fair has: 60 large houses and 20 small, 11 containers, 3 photo kiosks (with the plaza's).
  const CAP: Record<StallKind, number> = { chalet: 60, kiosk: 20, container: 11, restaurant: 3, balloon: 1, booth: 3 };
  const count = (kind: StallKind) => stalls.filter((s) => s.kind === kind).length;

  // The streets: both sides, the kinds in turn, each stall as close to the walk as the beds and trees allow.
  const poles: [number, number, number][] = [];
  const poleAt = (x: number, z: number, h: number): boolean => {
    // Right in front of the stalls, as the fair's poles stand, but not in one.
    if (!squareClear(x, z, 0.25) || onFurniture(x, z, 0.1) || squarePathDist(x, z) < WALK - 0.5 || bodies.some((r) => inRect(r, x, z)) || reserved.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r * 0.8)) return false;
    if (poles.some(([px, pz]) => Math.hypot(px - x, pz - z) < 3)) return false;
    poles.push([x, z, h]);
    rects.push(corners(x, z, 1, 0, 0.3, 0.3, 0.15));
    return true;
  };
  const streetPoles: number[][] = [];
  for (const street of STREETS) {
    const p = street.pts;
    const sidePoles: number[] = [];
    for (const side of [1, -1]) {
      let turn = Math.floor(rand() * street.kinds.length);
      for (let i = 0; i + 3 < p.length; i += 2) {
        const [ax, az, bx, bz] = [p[i], p[i + 1], p[i + 2], p[i + 3]];
        const len = Math.hypot(bx - ax, bz - az);
        const [dx, dz] = [(bx - ax) / len, (bz - az) / len];
        // The front faces the walk: away from the side the stall stands on.
        const [nx, nz] = [-dz * side, dx * side];
        let s = 0.5;
        let sincePole = 4;
        while (s < len - 0.5) {
          let kind: StallKind | null = null;
          for (let k = 0; k < street.kinds.length && !kind; k++) {
            const next = street.kinds[(turn + k) % street.kinds.length];
            if (count(next) < CAP[next]) {
              kind = next;
              turn += k;
            }
          }
          if (!kind) break;
          const [w, d] = SIZE[kind];
          let done = false;
          for (const off of [WALK + 0.35, WALK + 0.9, WALK + 1.5]) {
            const cx = ax + dx * (s + w / 2) + nx * (off + d / 2);
            const cz = az + dz * (s + w / 2) + nz * (off + d / 2);
            if (s + w > len + 0.3) break;
            if (fits(cx, cz, -nx, -nz, w, d)) {
              place(kind, cx, cz, -nx, -nz);
              turn++;
              s += w + 0.45;
              done = true;
              break;
            }
          }
          if (!done) s += 0.5;
          // A pole at the walk's edge every 8 m or so, between the stalls.
          sincePole += done ? w + 0.45 : 0.5;
          if (sincePole > 8 && poleAt(ax + dx * (s - 0.2) + nx * (WALK + 0.15), az + dz * (s - 0.2) + nz * (WALK + 0.15), 5.6)) {
            sidePoles.push(poles.length - 1);
            sincePole = 0;
          }
        }
      }
    }
    streetPoles.push(sidePoles);
  }

  // Cords: from each pole to the nearest poles across and along its walk, the pennants and the bulbs taking turns.
  const spans: [number, number, boolean][] = [];
  const linked = new Set<string>();
  const link = (a: number, b: number, pennants: boolean) => {
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (a === b || linked.has(k)) return;
    linked.add(k);
    spans.push([a, b, pennants]);
  };
  // Not over the restaurants, whose roofs stand higher than the cords.
  const tall = stalls.filter((s) => s.kind === 'restaurant').map((s) => corners(s.x, s.z, s.fx, s.fz, s.w, s.d, 0.6));
  const clearOfTall = (a: number, b: number): boolean => {
    for (let t = 0; t <= 1; t += 0.05) {
      const x = poles[a][0] + (poles[b][0] - poles[a][0]) * t;
      const z = poles[a][1] + (poles[b][1] - poles[a][1]) * t;
      if (tall.some((r) => inRect(r, x, z))) return false;
    }
    return true;
  };
  const streetOf = new Map<number, number>();
  streetPoles.forEach((list, k) => list.forEach((i) => streetOf.set(i, k)));
  for (const a of streetOf.keys()) {
    const near = [...streetOf.keys()]
      .filter((b) => b !== a)
      .map((b) => [b, Math.hypot(poles[a][0] - poles[b][0], poles[a][1] - poles[b][1])])
      .filter(([b, dist]) => dist > 3 && dist < (streetOf.get(b) === streetOf.get(a) ? 13 : 9.5) && clearOfTall(a, b))
      .sort((u, v) => u[1] - v[1]);
    near.slice(0, 4).forEach(([b], k) => link(a, b, k % 2 === 0));
  }

  // The tree: the step-in house at its foot faces the gate's plaza; poles round it take its light strings.
  const tl = Math.hypot(PLAZA.x - TREE.x, PLAZA.z - TREE.z);
  const tree = { ...TREE, fx: (PLAZA.x - TREE.x) / tl, fz: (PLAZA.z - TREE.z) / tl };
  const canopy: number[] = [];
  for (let k = 0; k < 22; k++) {
    const a = (k / 22) * Math.PI * 2 + 0.2;
    for (const r of [17, 15, 19.5, 13, 22, 11.5, 24]) {
      const x = TREE.x + Math.cos(a) * r;
      const z = TREE.z + Math.sin(a) * r;
      // An existing pole close by will do.
      const near = poles.findIndex(([px, pz]) => Math.hypot(px - x, pz - z) < 3.2);
      if (near >= 0) {
        if (!canopy.includes(near)) canopy.push(near);
        break;
      }
      if (squarePathDist(x, z) > 1.2 && poleAt(x, z, 6.2)) {
        canopy.push(poles.length - 1);
        break;
      }
    }
  }

  // The mascots: the bear and the penguin greeting people inside the main gate and by the tree.
  const mascots: FairLayout['mascots'] = [
    { x: PLAZA.x + 2.2, z: PLAZA.z - 2.6, fx: 0.42, fz: -0.91, kind: 'bear' },
    { x: PLAZA.x + 3.6, z: PLAZA.z - 0.9, fx: 0.42, fz: -0.91, kind: 'penguin' },
    { x: TREE.x + tree.fx * 7.2 - tree.fz * 1.4, z: TREE.z + tree.fz * 7.2 + tree.fx * 1.4, fx: tree.fx, fz: tree.fz, kind: 'penguin' },
  ];

  // The fence: from each of the main gate's pillars out along the square's edge, as far as the paving is open.
  const fences: [number, number, number, number][] = [];
  {
    const a = arches[0];
    const [rx, rz] = [a.fz, -a.fx];
    for (const side of [-1, 1]) {
      const start = a.width / 2 + 0.95;
      let end = start;
      for (let s = start; s < start + 5.5; s += 0.2) {
        const x = a.x + rx * side * s;
        const z = a.z + rz * side * s;
        if (!squareClear(x, z, 0.1) || onFurniture(x, z, 0.1) || squarePathDist(x, z) < 1.4 || rects.some((r) => inRect(r, x, z))) break;
        end = s;
      }
      if (end - start > 0.8) fences.push([a.x + rx * side * start, a.z + rz * side * start, a.x + rx * side * end, a.z + rz * side * end]);
    }
  }

  const footprints = stalls.map((s) => corners(s.x, s.z, s.fx, s.fz, s.w, s.d, 0.15));
  for (const [x, z] of poles) footprints.push(corners(x, z, 1, 0, 0.3, 0.3, 0.05));
  // The tree's lowest boughs, and the house with its steps at its foot.
  footprints.push(corners(TREE.x, TREE.z, 1, 0, 9.8, 9.8, 0));
  footprints.push(corners(TREE.x + tree.fx * 4.8, TREE.z + tree.fz * 4.8, tree.fx, tree.fz, 2.8, 3.2, 0));
  for (const [ax, az, bx, bz] of fences) {
    const l = Math.hypot(bx - ax, bz - az);
    footprints.push(corners((ax + bx) / 2, (az + bz) / 2, -(bz - az) / l, (bx - ax) / l, l + 0.2, 0.3, 0));
  }
  for (const m of mascots) footprints.push(corners(m.x, m.z, 1, 0, 0.9, 0.9, 0));
  for (const a of arches) {
    // The arch's two pillars.
    for (const side of [-1, 1]) {
      const [rx, rz] = [a.fz, -a.fx];
      footprints.push(corners(a.x + rx * side * (a.width / 2 + 0.45), a.z + rz * side * (a.width / 2 + 0.45), a.fx, a.fz, 0.9, 0.9, 0.1));
    }
  }
  const walks = STREETS.map((st, k) => ({ pts: st.pts, poles: streetPoles[k] }));
  cached = { stalls, poles, spans, tree, canopy, arches, mascots, fences, footprints, walks, tall };
  return cached;
}

/** Inside one of the fair's footprints (for the people walking the square)? Cheap away from the square. */
export function inFair(x: number, z: number, footprints: readonly number[][]): boolean {
  if (x < -80 || x > 85 || z < -640 || z > -460) return false;
  for (const r of footprints) {
    let hit = false;
    const n = r.length;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
    }
    if (hit) return true;
  }
  return false;
}
