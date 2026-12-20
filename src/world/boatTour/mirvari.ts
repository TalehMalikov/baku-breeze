import { ShapeUtils, Vector2, type BufferGeometry } from 'three';
import { ShipBuilder, type Finish, type P3 } from './shipBuilder';

/*
 * MIRVARI ("Pearl"), the Baku Boulevard's sightseeing boat: built by Özata
 * Shipyard in Yalova in 2013, 49.5 m long and 11 m wide, three decks for about
 * 450 passengers. Modeled after photos of her on the bay (Wikimedia Commons,
 * see CREDITS.md): a royal blue hull with a red boot-top and a black rubbing
 * strake, a white superstructure of two glazed saloons, one on the main deck
 * and one on deck 2, open decks aft with rows of blue seats, a swept white fin
 * with the Boulevard's "B" at the aft end of the sun deck, the wheelhouse with
 * its sunshade roof and white mast forward on deck 3, and a white sheer swoosh
 * sweeping from the deck-2 roof down to the raked bow.
 *
 * Local frame: forward is -Z, up is +Y, starboard is +X; the origin is on the
 * waterline amidships. `d` is meters forward of the stern.
 */
export const SHIP = {
  length: 49.5,
  beam: 11,
  /** Main deck at the side, m above the waterline. */
  main: 2.1,
  deck2: 5.2,
  deck3: 7.7,
  /** Where the boarding gate is on the starboard side (d, m forward of the stern) and its sill height. */
  gate: 20.5,
  /** The open deck where riders stand: deck 2 aft, between these d (m forward of the stern), up to this |x|. */
  standFrom: 1.2,
  standTo: 13.4,
  standHalf: 4.3,
} as const;

const L = SHIP.length;
const HALF = L / 2;
const DRAFT = 1.9;
const MAIN = SHIP.main;
const TRANSOM = -0.5;
const D2 = SHIP.deck2;
const D3 = SHIP.deck3;
const Z = (d: number): number => HALF - d;
const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
/** A steady pseudo-random 0..1 for a position along the boat. */
const hash = (v: number) => {
  const h = Math.sin(v * 12.9898 + 4.1) * 43758.5453;
  return h - Math.floor(h);
};
const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// Finishes (colors sRGB, measured off the photos where they show).
const HULL: Finish = { color: 0x0b5797, rough: 0.32 };
const BOOT: Finish = { color: 0x8a2b20, rough: 0.55 };
const STRAKE: Finish = { color: 0x1b1c1e, rough: 0.55 };
const WHITE: Finish = { color: 0xefebe4, rough: 0.38 };
const SHADE: Finish = { color: 0xd9d5cd, rough: 0.55 };
const BLUE: Finish = { color: 0x0f4f97, rough: 0.35 };
const DECK: Finish = { color: 0x8e8b85, rough: 0.88 };
const DECK_TEAK: Finish = { color: 0x7a5a3e, rough: 0.8 };
const GLASS: Finish = { color: 0x26343c, rough: 0.07, metal: 0.25, emit: 0xffc870, night: 0.95 };
/** Glass with someone or something between it and the lights inside. */
const GLASS_DIM: Finish = { color: 0x26343c, rough: 0.07, metal: 0.25, emit: 0xffb45a, night: 0.42 };
const FRAME: Finish = { color: 0x2c3034, rough: 0.45, metal: 0.3 };
const GLASS_UP: Finish = { color: 0x24323a, rough: 0.07, metal: 0.25, emit: 0xffd27a, night: 0.85 };
const GLASS_PURPLE: Finish = { color: 0x2a2a36, rough: 0.07, metal: 0.25, emit: 0xc46cff, night: 1.0 };
const GLASS_BRIDGE: Finish = { color: 0x0b1013, rough: 0.06, emit: 0x8fb0c8, night: 0.12 };
const STEEL: Finish = { color: 0xb9bdc1, rough: 0.28, metal: 0.85 };
const DARK: Finish = { color: 0x202224, rough: 0.6 };
const SEAT: Finish = { color: 0x1f4fa0, rough: 0.45 };
const ORANGE: Finish = { color: 0xe55a22, rough: 0.5 };
const LED: Finish = { color: 0xf3eee4, rough: 0.4, emit: 0xffd9a8, night: 2.6 };
const LAMP: Finish = { color: 0xfafafa, rough: 0.3, emit: 0xfff1dc, night: 5, day: 0.15 };
const RED_LAMP: Finish = { color: 0x9a1810, rough: 0.3, emit: 0xff2414, night: 6, day: 0.5 };
const GREEN_LAMP: Finish = { color: 0x11752a, rough: 0.3, emit: 0x22ff48, night: 6, day: 0.5 };
const FLAG_BLUE: Finish = { color: 0x00a3dd, rough: 0.7 };
const FLAG_RED: Finish = { color: 0xe4293c, rough: 0.7 };
const FLAG_GREEN: Finish = { color: 0x3f9c35, rough: 0.7 };

// The hull's lines: half-breadth as a function of d and height y.
const deckY = (d: number) => MAIN + 0.45 * Math.pow(smooth(40, L, d), 1.5);
const bulwarkY = (d: number) => deckY(d) + 1.0 + 0.32 * Math.pow(smooth(43, L, d), 1.3);
const stemD = (y: number) => (y >= 0 ? 48.1 + 1.4 * Math.min(y / 2.55, 1) + 0.4 * Math.max(y - 2.55, 0) : 48.1 - 9 * Math.pow(Math.min(-y / DRAFT, 1), 1.7));
const sternD = (y: number) => (y >= TRANSOM ? 0 : 8 * Math.pow(Math.min((TRANSOM - y) / (DRAFT + TRANSOM), 1), 1.3));
const beamAt = (y: number) => (y >= 0 ? 5.3 + 0.2 * Math.min(y / MAIN, 1) : 5.3 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.min(-y / DRAFT, 1), 4))));

/** Half the hull's breadth d meters forward of the stern, y above the waterline. */
export function halfBreadth(d: number, y: number): number {
  const s = stemD(y);
  const a = sternD(y);
  if (d >= s || d <= a) return 0;
  const k = clamp01(y / MAIN);
  const kd = clamp01(-y / DRAFT);
  const d0 = y >= 0 ? 24 + 6 * k : 24 - 6 * kd;
  let f = 1;
  if (d > d0) {
    const t = (d - d0) / (s - d0);
    const q = y >= 0 ? 0.74 - 0.26 * k : 0.74 + 0.16 * kd;
    f = Math.pow(Math.max(0, 1 - t * t), q);
  }
  const g = y >= TRANSOM ? 0.93 + 0.07 * Math.min(d / 6, 1) : Math.min(1, Math.sqrt((d - a) / 4));
  return beamAt(y) * f * g;
}

/** The main saloon's walls stand on the hull's top edge, a little in. */
const saloonHalf = (d: number) => halfBreadth(Math.min(d, 46), 3.3) - 0.04;
/** Deck 2's slab, over the main saloon and out over the stern deck. */
const deck2Half = (d: number) => halfBreadth(Math.min(d, 46.5), 4.9) + 0.06;
/** The deck-2 saloon, set in for a side walkway. */
const saloon2Half = (d: number) => deck2Half(d) - 1.05;
const deck3Half = (d: number) => saloon2Half(Math.max(d, 14)) + 0.35;

/** A run of stations from d0 to d1 at most `step` apart. */
function stations(d0: number, d1: number, step: number): number[] {
  const n = Math.max(1, Math.ceil((d1 - d0) / step));
  return Array.from({ length: n + 1 }, (_, i) => d0 + ((d1 - d0) * i) / n);
}

const tri2 = (pts: [number, number][]) => ShapeUtils.triangulateShape(pts.map(([u, v]) => new Vector2(u, v)), []);

class Mirvari {
  readonly b = new ShipBuilder();
  constructor(readonly detail: boolean) {}

  /** A point on the starboard (s = 1) or port (s = -1) side. */
  private p(s: number, x: number, y: number, d: number): P3 {
    return [s * x, y, Z(d)];
  }

  hull(): void {
    const b = this.b;
    const ds = this.detail
      ? [0, 0.4, 1.5, 3, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 34.5, 36.8, 38.9, 40.8, 42.5, 43.9, 45.1, 46.1, 46.9, 47.6, 48.2, 48.7, 49.1, 49.45, 49.8]
      : [0, 1.5, 5, 10, 16, 22, 28, 33, 37, 40.5, 43.3, 45.5, 47.1, 48.3, 49.1, 49.8];
    // Rows from just under the waterline up to the bulwark's top; the bands between them are painted.
    const rows = (d: number) => [-1.0, -0.14, 0.12, 0.8, 1.45, deckY(d) - 0.1, deckY(d) + 0.03, bulwarkY(d)];
    const bands: Finish[] = [BOOT, BOOT, HULL, HULL, HULL, STRAKE, WHITE];
    const point = (d: number, y: number): [number, number, number] => {
      const dd = Math.min(Math.max(d, sternD(y)), stemD(y));
      return [halfBreadth(dd, y), y, dd];
    };
    const normalAt = (d: number, y: number, s: number): P3 => {
      const e = 0.05;
      const hd = Math.max(-25, Math.min(25, (halfBreadth(d + e, y) - halfBreadth(d - e, y)) / (2 * e)));
      const hy = Math.max(-25, Math.min(25, (halfBreadth(d, y + e) - halfBreadth(d, y - e)) / (2 * e)));
      const l = Math.hypot(1, hy, hd);
      return [s / l, -hy / l, hd / l];
    };
    for (const s of [1, -1]) {
      for (let i = 0; i + 1 < ds.length; i++) {
        const ra = rows(ds[i]);
        const rb = rows(ds[i + 1]);
        for (let j = 0; j + 1 < ra.length; j++) {
          b.use(bands[j]);
          const q = [point(ds[i], ra[j]), point(ds[i + 1], rb[j]), point(ds[i + 1], rb[j + 1]), point(ds[i], ra[j + 1])];
          const P = q.map(([x, y, d]) => this.p(s, x, y, d));
          const N = q.map(([, y, d]) => normalAt(d, y, s));
          const mid = N[0];
          b.smoothQuad(P[0], P[1], P[2], P[3], N[0], N[1], N[2], N[3], [mid[0] || s, mid[1], mid[2]]);
        }
      }
    }
    // The transom: blue up to the strake, white above, a little raked.
    const tr = [-0.14, 0.12, 0.8, 1.45, deckY(0) - 0.1, deckY(0) + 0.03, bulwarkY(0)];
    const trBands = [BOOT, HULL, HULL, HULL, STRAKE, WHITE];
    for (let j = 0; j + 1 < tr.length; j++) {
      b.use(trBands[j]);
      const w0 = halfBreadth(0.001, tr[j]);
      const w1 = halfBreadth(0.001, tr[j + 1]);
      b.quad([-w0, tr[j], Z(0)], [w0, tr[j], Z(0)], [w1, tr[j + 1], Z(0)], [-w1, tr[j + 1], Z(0)], [0, 0, 1]);
    }
    // A black rubbing band low across the stern, as in the photos.
    b.use(STRAKE);
    b.box([0, 0.35, Z(0) + 0.06], [2 * halfBreadth(0.001, 0.35) + 0.1, 0.5, 0.14]);
    if (this.detail) {
      // Anchors in their pockets either side of the bow.
      for (const s of [1, -1]) {
        const d = 47.4;
        const x = halfBreadth(d, 1.3) + 0.02;
        b.use(DARK);
        b.quad(this.p(s, x, 0.95, d - 0.45), this.p(s, x, 0.95, d + 0.45), this.p(s, x + 0.01, 1.75, d + 0.45), this.p(s, x + 0.01, 1.75, d - 0.45), [s, 0, -0.3]);
        b.use(STEEL);
        b.bar(this.p(s, x + 0.05, 1.7, d), this.p(s, x + 0.05, 1.05, d - 0.05), 0.07);
        b.bar(this.p(s, x + 0.05, 1.05, d - 0.4), this.p(s, x + 0.05, 1.05, d + 0.35), 0.07);
      }
    }
  }

  /** The open main deck at the stern and at the bow, with the bulwark's inside and capping. */
  mainDecks(): void {
    const b = this.b;
    const inner = (d: number) => Math.max(halfBreadth(d, bulwarkY(d)) - 0.12, 0);
    const spans: [number, number][] = [
      [0.12, 4.9],
      [43.2, stemD(MAIN + 0.4) - 0.35],
    ];
    for (const [d0, d1] of spans) {
      const st = stations(d0, d1, this.detail ? 0.9 : 2.5);
      for (let i = 0; i + 1 < st.length; i++) {
        const [da, db] = [st[i], st[i + 1]];
        const [wa, wb] = [inner(da), inner(db)];
        b.use(d0 > 40 ? DECK_TEAK : DECK);
        b.quad([-wa, deckY(da), Z(da)], [wa, deckY(da), Z(da)], [wb, deckY(db), Z(db)], [-wb, deckY(db), Z(db)], [0, 1, 0]);
        for (const s of [1, -1]) {
          b.use(WHITE);
          b.quad(this.p(s, wa, deckY(da), da), this.p(s, wb, deckY(db), db), this.p(s, wb, bulwarkY(db) - 0.03, db), this.p(s, wa, bulwarkY(da) - 0.03, da), [-s, 0, 0]);
          // The capping rail along the top.
          const oa = halfBreadth(da, bulwarkY(da));
          const ob = halfBreadth(db, bulwarkY(db));
          b.use(STEEL);
          b.quad(this.p(s, wa, bulwarkY(da) + 0.02, da), this.p(s, wb, bulwarkY(db) + 0.02, db), this.p(s, ob, bulwarkY(db) + 0.02, db), this.p(s, oa, bulwarkY(da) + 0.02, da), [0, 1, 0]);
        }
      }
    }
    // The transom's inside.
    const w = inner(0.12);
    b.use(WHITE);
    b.quad([-w, deckY(0), Z(0.12)], [w, deckY(0), Z(0.12)], [w, bulwarkY(0), Z(0.12)], [-w, bulwarkY(0), Z(0.12)], [0, 0, -1]);
    b.use(STEEL);
    b.quad([-w, bulwarkY(0) + 0.02, Z(0.12)], [w, bulwarkY(0) + 0.02, Z(0.12)], [w, bulwarkY(0) + 0.02, Z(0)], [-w, bulwarkY(0) + 0.02, Z(0)], [0, 1, 0]);
  }

  /**
   * A wall along an outline, from y0 to y1, painted in horizontal bands; `window`
   * says where along the run (meters from its start) windows are, and their sill and head.
   */
  private wall(
    line: [number, number][],
    s: number,
    y0: (d: number) => number,
    y1: number,
    glazing: { sill: number; head: number; at: (u: number, d: number) => Finish | null } | null,
    paint: (d: number, y: number) => Finish = () => WHITE,
  ): void {
    const b = this.b;
    let u = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const [xa, da] = line[i];
      const [xb, db] = line[i + 1];
      const len = Math.hypot(xb - xa, db - da);
      // Outward: away from the centerline on this side (forward for the front walls).
      const out: P3 = [s * (db - da), 0, xb - xa];
      const mid = (da + db) / 2;
      const levels = glazing ? [y0(mid), glazing.sill, glazing.head, y1] : [y0(mid), y1];
      for (let k = 0; k + 1 < levels.length; k++) {
        const lo = levels[k];
        const hi = levels[k + 1];
        if (hi <= lo + 1e-3) continue;
        const f = glazing && k === 1 ? glazing.at(u + len / 2, mid) : null;
        b.use(f ?? paint(mid, (lo + hi) / 2));
        b.quad(this.p(s, xa, lo, da), this.p(s, xb, lo, db), this.p(s, xb, hi, db), this.p(s, xa, hi, da), out);
      }
      u += len;
    }
  }

  saloons(): void {
    const b = this.b;
    const det = this.detail;
    // Main deck saloon: 4.7 m forward of the stern to its rounded front at 43.6.
    const a1 = 4.7;
    const f1 = 43.6;
    const side1 = stations(a1, f1, det ? 1.28 : 4).map((d) => [saloonHalf(d), d] as [number, number]);
    const front1: [number, number][] = [0.82, 0.55, 0.28, 0].map((t) => [saloonHalf(f1) * t, f1 + 1.0 * (1 - t * t)]);
    // Windows: a band of big panes from 7.4 to 42.3, a door at the gate on the starboard side.
    const winAt = (s: number) => (_u: number, d: number): Finish | null => {
      if (d < 4.7 + 2.6) return BLUE;
      if (d < 7.4) return WHITE;
      if (s > 0 && Math.abs(d - SHIP.gate) < 0.75) return GLASS;
      const k = (d - 7.4) / 2.5;
      const frac = k - Math.floor(k);
      if (frac > 0.965) return FRAME; // mullion
      if (d > 38.5 && d < 42) return GLASS_PURPLE;
      return hash(Math.round(d * 3.2) + s * 50) < 0.24 ? GLASS_DIM : GLASS;
    };
    for (const s of [1, -1]) {
      // Lengthen the panes' mullions: cut the side into 1.25 m pieces so the mullions fall between them.
      const line = stations(a1, f1, det ? 0.3125 : 4).map((d) => [saloonHalf(d), d] as [number, number]);
      this.wall(det ? line : side1, s, (d) => bulwarkY(d) - 0.02, D2 - 0.25, { sill: 3.25, head: 4.42, at: winAt(s) }, (d) => (d < a1 + 2.6 ? BLUE : WHITE));
      this.wall([[saloonHalf(f1), f1], ...front1], s, (d) => deckY(d), D2 - 0.25, { sill: 3.3, head: 4.4, at: () => GLASS });
    }
    // The aft wall: white, with the glass doors to the stern deck.
    const wa = saloonHalf(a1);
    b.use(WHITE);
    b.quad([-wa, MAIN, Z(a1)], [-0.95, MAIN, Z(a1)], [-0.95, D2 - 0.25, Z(a1)], [-wa, D2 - 0.25, Z(a1)], [0, 0, 1]);
    b.quad([0.95, MAIN, Z(a1)], [wa, MAIN, Z(a1)], [wa, D2 - 0.25, Z(a1)], [0.95, D2 - 0.25, Z(a1)], [0, 0, 1]);
    b.quad([-0.95, 4.3, Z(a1)], [0.95, 4.3, Z(a1)], [0.95, D2 - 0.25, Z(a1)], [-0.95, D2 - 0.25, Z(a1)], [0, 0, 1]);
    b.use(GLASS);
    b.quad([-0.95, MAIN, Z(a1) + 0.01], [0.95, MAIN, Z(a1) + 0.01], [0.95, 4.3, Z(a1) + 0.01], [-0.95, 4.3, Z(a1) + 0.01], [0, 0, 1]);
    if (det) {
      b.use(GLASS);
      for (const s of [1, -1]) b.quad([s * 1.6, 3.25, Z(a1) + 0.01], [s * 3.6, 3.25, Z(a1) + 0.01], [s * 3.6, 4.4, Z(a1) + 0.01], [s * 1.6, 4.4, Z(a1) + 0.01], [0, 0, 1]);
      // A vent grille just aft of the first pane.
      b.use(DARK);
      for (const s of [1, -1]) b.quad(this.p(s, saloonHalf(7.6) + 0.01, 3.5, 7.15), this.p(s, saloonHalf(7.6) + 0.01, 3.5, 7.35), this.p(s, saloonHalf(7.6) + 0.01, 4.2, 7.35), this.p(s, saloonHalf(7.6) + 0.01, 4.2, 7.15), [s, 0, 0]);
    }

    // Deck 2's slab: from over the stern deck to just past the main saloon's front.
    this.slab(0.45, 44.4, deck2Half, D2, 0.3, true);
    // Deck-2 saloon, set in for a walkway along each side.
    const a2 = 14;
    const f2 = 40.2;
    const win2 = (_u: number, d: number): Finish | null => {
      if (d < 19.2) return WHITE;
      const k = (d - 19.2) / 2.3;
      return k - Math.floor(k) > 0.96 ? FRAME : hash(Math.round(d * 3.2) + 7) < 0.2 ? GLASS_DIM : GLASS_UP;
    };
    for (const s of [1, -1]) {
      const line = stations(a2, f2, det ? 0.575 : 3).map((d) => [saloon2Half(d), d] as [number, number]);
      this.wall(line, s, () => D2, D3 - 0.25, { sill: 5.85, head: 7.1, at: win2 });
      const front: [number, number][] = [0.8, 0.5, 0.2, 0].map((t) => [saloon2Half(f2) * t, f2 + 1.1 * (1 - t * t)]);
      this.wall([[saloon2Half(f2), f2], ...front], s, () => D2, D3 - 0.25, { sill: 5.7, head: 7.2, at: () => GLASS_UP });
    }
    const w2 = saloon2Half(a2);
    b.use(WHITE);
    b.quad([-w2, D2, Z(a2)], [w2, D2, Z(a2)], [w2, D3 - 0.25, Z(a2)], [-w2, D3 - 0.25, Z(a2)], [0, 0, 1]);
    b.use(GLASS_UP);
    b.quad([-0.9, D2, Z(a2) + 0.01], [0.9, D2, Z(a2) + 0.01], [0.9, 7.15, Z(a2) + 0.01], [-0.9, 7.15, Z(a2) + 0.01], [0, 0, 1]);
    // Deck 3 (the sun deck and the wheelhouse's floor).
    this.slab(12.4, 40.7, deck3Half, D3, 0.25, false);
  }

  /** A deck slab from d0 to d1 at `top`, `thick` deep: walkable top, white fascia with a blue toe stripe, shaded soffit with a LED line. */
  private slab(d0: number, d1: number, half: (d: number) => number, top: number, thick: number, toe: boolean): void {
    const b = this.b;
    const st = stations(d0, d1, this.detail ? 1.1 : 3);
    // A rounded nose at the front.
    const noseLen = 1.4;
    const nose: [number, number][] = [0.85, 0.6, 0.3, 0].map((t) => [half(d1) * t, d1 + noseLen * (1 - t * t)]);
    const outline: [number, number][] = [...st.map((d) => [half(d), d] as [number, number]), ...nose];
    const bot = top - thick;
    for (let i = 0; i + 1 < outline.length; i++) {
      const [xa, da] = outline[i];
      const [xb, db] = outline[i + 1];
      b.use(DECK);
      b.quad([-xa, top, Z(da)], [xa, top, Z(da)], [xb, top, Z(db)], [-xb, top, Z(db)], [0, 1, 0]);
      b.use(SHADE);
      b.quad([-xa, bot, Z(da)], [xa, bot, Z(da)], [xb, bot, Z(db)], [-xb, bot, Z(db)], [0, -1, 0]);
      for (const s of [1, -1]) {
        const out: P3 = [s * (db - da), 0, xb - xa];
        b.use(WHITE);
        b.quad(this.p(s, xa, bot, da), this.p(s, xb, bot, db), this.p(s, xb, top, db), this.p(s, xa, top, da), out);
        if (toe) {
          // A low blue toe board along the edge.
          b.use(BLUE);
          b.quad(this.p(s, xa, top, da), this.p(s, xb, top, db), this.p(s, xb, top + 0.18, db), this.p(s, xa, top + 0.18, da), out);
          b.quad(this.p(s, xa - 0.05, top, da), this.p(s, xb - 0.05, top, db), this.p(s, xb - 0.05, top + 0.18, db), this.p(s, xa - 0.05, top + 0.18, da), [-out[0], 0, -out[2]]);
          b.quad(this.p(s, xa - 0.05, top + 0.18, da), this.p(s, xb - 0.05, top + 0.18, db), this.p(s, xb, top + 0.18, db), this.p(s, xa, top + 0.18, da), [0, 1, 0]);
        } else {
          b.use(BLUE);
          b.quad(this.p(s, xa + 0.005, bot + 0.02, da), this.p(s, xb + 0.005, bot + 0.02, db), this.p(s, xb + 0.005, bot + 0.07, db), this.p(s, xa + 0.005, bot + 0.07, da), out);
        }
        // A warm LED line under the edge, which draws the decks at night.
        b.use(LED);
        b.quad(this.p(s, xa - 0.12, bot - 0.005, da), this.p(s, xb - 0.12, bot - 0.005, db), this.p(s, xb - 0.2, bot - 0.005, db), this.p(s, xa - 0.2, bot - 0.005, da), [0, -1, 0]);
      }
    }
    // The aft edge.
    const w = half(d0);
    b.use(WHITE);
    b.quad([-w, bot, Z(d0)], [w, bot, Z(d0)], [w, top, Z(d0)], [-w, top, Z(d0)], [0, 0, 1]);
    if (toe) {
      b.use(BLUE);
      b.quad([-w, top, Z(d0)], [w, top, Z(d0)], [w, top + 0.18, Z(d0)], [-w, top + 0.18, Z(d0)], [0, 0, 1]);
      b.quad([-w, top + 0.18, Z(d0)], [w, top + 0.18, Z(d0)], [w, top + 0.18, Z(d0) - 0.05], [-w, top + 0.18, Z(d0) - 0.05], [0, 1, 0]);
    }
    b.use(LED);
    b.quad([-w + 0.2, bot - 0.005, Z(d0) - 0.12], [w - 0.2, bot - 0.005, Z(d0) - 0.12], [w - 0.2, bot - 0.005, Z(d0) - 0.2], [-w + 0.2, bot - 0.005, Z(d0) - 0.2], [0, -1, 0]);
  }

  /** The swept fin at the aft end of the sun deck, white with a blue swoosh and the Boulevard's "B". */
  fin(): void {
    const b = this.b;
    const top: [number, number][] = [
      [19.6, D3],
      [18.2, 8.1],
      [16.9, 8.75],
      [15.7, 9.3],
      [14.9, 9.55],
      [14.45, 9.5],
    ];
    const outline: [number, number][] = [...top, [14.25, 8.6], [14.1, D3 - 0.6], [19.6, D3 - 0.6]];
    // The blue swoosh along its top: about a meter deep at the top of the fin, tapering to a point at the sun deck.
    const stripe: [number, number][] = [
      ...top.map(([d, y]) => [d, y] as [number, number]),
      ...top
        .slice()
        .reverse()
        .map(([d, y], i, arr) => {
          const k = 1 - i / (arr.length - 1);
          return [d + 0.4 * k, y - 0.05 - 0.95 * k ** 1.2] as [number, number];
        }),
    ];
    for (const s of [1, -1]) {
      const x = deck3Half(16) + 0.02;
      for (const [o, side] of [
        [0, s],
        [-0.16, -s],
      ] as const) {
        b.use(WHITE);
        for (const [i, j, k] of tri2(outline)) b.flat3(this.p(s, x + o, outline[i][1], outline[i][0]), this.p(s, x + o, outline[j][1], outline[j][0]), this.p(s, x + o, outline[k][1], outline[k][0]), [side, 0, 0]);
        b.use(BLUE);
        for (const [i, j, k] of tri2(stripe)) b.flat3(this.p(s, x + o + side * 0.004, stripe[i][1], stripe[i][0]), this.p(s, x + o + side * 0.004, stripe[j][1], stripe[j][0]), this.p(s, x + o + side * 0.004, stripe[k][1], stripe[k][0]), [side, 0, 0]);
      }
      // The top edge.
      b.use(BLUE);
      for (let i = 0; i + 1 < top.length; i++) {
        const [da, ya] = top[i];
        const [db, yb] = top[i + 1];
        b.quad(this.p(s, x, ya, da), this.p(s, x, yb, db), this.p(s, x - 0.16, yb, db), this.p(s, x - 0.16, ya, da), [0, 1, (db - da) > 0 ? -0.3 : 0.3]);
      }
      // The "B" roundel: a blue disc with a white ring.
      const c: [number, number] = [16.6, 7.3];
      const disc = (r: number, f: Finish, lift: number) => {
        b.use(f);
        const n = 14;
        for (let k = 0; k < n; k++) {
          const a0 = (k / n) * Math.PI * 2;
          const a1 = ((k + 1) / n) * Math.PI * 2;
          b.flat3(this.p(s, x + lift, c[1], c[0]), this.p(s, x + lift, c[1] + Math.sin(a0) * r, c[0] + Math.cos(a0) * r), this.p(s, x + lift, c[1] + Math.sin(a1) * r, c[0] + Math.cos(a1) * r), [s, 0, 0]);
        }
      };
      disc(0.46, BLUE, 0.01);
      disc(0.3, WHITE, 0.015);
      disc(0.2, BLUE, 0.02);
    }
  }

  wheelhouse(): void {
    const b = this.b;
    const d0 = 28.3;
    const d1 = 38.0;
    const w = 3.35;
    const sill = 8.25;
    const head = 9.55;
    const roof = 10.1;
    for (const s of [1, -1]) {
      // Side wall: white below and above, three big panes.
      b.use(WHITE);
      b.quad(this.p(s, w, D3, d0), this.p(s, w, D3, d1), this.p(s, w, sill, d1), this.p(s, w, sill, d0), [s, 0, 0]);
      b.quad(this.p(s, w, head, d0), this.p(s, w, head, d1 + 0.55), this.p(s, w, roof, d1 + 0.55), this.p(s, w, roof, d0), [s, 0, 0]);
      const panes = [
        [d0, 29.6, WHITE],
        [29.6, 32.4, GLASS_BRIDGE],
        [32.4, 32.6, WHITE],
        [32.6, 35.3, GLASS_BRIDGE],
        [35.3, 35.5, WHITE],
        [35.5, d1, GLASS_BRIDGE],
      ] as const;
      for (const [a, c, f] of panes) {
        b.use(f);
        b.quad(this.p(s, w, sill, a), this.p(s, w, sill, c), this.p(s, w, head, c), this.p(s, w, head, a), [s, 0, 0]);
      }
      // The raked corner where side meets front.
      b.use(GLASS_BRIDGE);
      b.quad(this.p(s, w, sill, d1), this.p(s, w - 0.5, sill, d1 + 0.35), this.p(s, w - 0.5, head, d1 + 0.85), this.p(s, w, head, d1 + 0.55), [s, 0, -0.6]);
      b.use(WHITE);
      b.quad(this.p(s, w, D3, d1), this.p(s, w - 0.5, D3, d1 + 0.25), this.p(s, w - 0.5, sill, d1 + 0.35), this.p(s, w, sill, d1), [s, 0, -0.6]);
    }
    // The front: leaning out at the top, three panes.
    const fw = w - 0.5;
    b.use(WHITE);
    b.quad([-fw, D3, Z(d1 + 0.25)], [fw, D3, Z(d1 + 0.25)], [fw, sill, Z(d1 + 0.35)], [-fw, sill, Z(d1 + 0.35)], [0, 0, -1]);
    b.use(GLASS_BRIDGE);
    b.quad([-fw, sill, Z(d1 + 0.35)], [fw, sill, Z(d1 + 0.35)], [fw, head, Z(d1 + 0.85)], [-fw, head, Z(d1 + 0.85)], [0, -0.35, -1]);
    b.use(WHITE);
    for (const x of [-1.0, 1.0]) b.box([x, (sill + head) / 2, Z(d1 + 0.62)], [0.1, head - sill, 0.08]);
    b.quad([-fw, head, Z(d1 + 0.85)], [fw, head, Z(d1 + 0.85)], [fw, roof, Z(d1 + 0.85)], [-fw, roof, Z(d1 + 0.85)], [0, 0, -1]);
    // The aft wall with its door.
    b.use(WHITE);
    b.quad([-w, D3, Z(d0)], [w, D3, Z(d0)], [w, roof, Z(d0)], [-w, roof, Z(d0)], [0, 0, 1]);
    b.use(GLASS_BRIDGE);
    b.quad([-0.5, D3, Z(d0) + 0.01], [0.5, D3, Z(d0) + 0.01], [0.5, 9.7, Z(d0) + 0.01], [-0.5, 9.7, Z(d0) + 0.01], [0, 0, 1]);
    // The roof: a sunshade reaching back over the sun deck, blue line on its edge, two posts at its back.
    const r0 = 25.9;
    const r1 = 39.0;
    const rw = 3.9;
    b.use(WHITE);
    b.box([0, roof + 0.11, Z((r0 + r1) / 2)], [2 * rw, 0.22, r1 - r0]);
    b.use(BLUE);
    b.box([0, roof + 0.13, Z((r0 + r1) / 2)], [2 * rw + 0.02, 0.06, r1 - r0 + 0.02], 0, 1 | 2 | 16 | 32);
    b.use(LED);
    b.quad([-rw + 0.15, roof - 0.005, Z(r0 + 0.15)], [rw - 0.15, roof - 0.005, Z(r0 + 0.15)], [rw - 0.15, roof - 0.005, Z(r0 + 0.25)], [-rw + 0.15, roof - 0.005, Z(r0 + 0.25)], [0, -1, 0]);
    b.use(WHITE);
    for (const s of [1, -1]) b.box([s * 3.6, (D3 + roof) / 2, Z(r0 + 0.3)], [0.14, roof - D3, 0.14]);

    // Mast, radar, domes, lights.
    const md = 30.3;
    const base = roof + 0.22;
    b.use(WHITE);
    b.tube([0, base, Z(md)], [0, 14.8, Z(md - 0.15)], 0.15, 0.07, this.detail ? 8 : 5);
    if (this.detail) {
      b.bar([-0.85, 13.0, Z(md - 0.1)], [0.85, 13.0, Z(md - 0.1)], 0.09, true);
      b.bar([-0.5, 14.0, Z(md - 0.13)], [0.5, 14.0, Z(md - 0.13)], 0.07, true);
      b.bar([0, 13.0, Z(md - 0.1)], [0, 13.0, Z(md + 0.9)], 0.07, true);
      // Radar: pedestal and scanner.
      b.box([0, base + 0.35, Z(md + 1.1)], [0.32, 0.7, 0.32]);
      b.box([0, base + 0.78, Z(md + 1.1)], [2.1, 0.13, 0.26], 0.25);
      // GPS dome, searchlight, antenna.
      b.tube([-1.35, base, Z(31.7)], [-1.35, base + 0.5, Z(31.7)], 0.04, 0.04, 5);
      b.sphere([-1.35, base + 0.62, Z(31.7)], 0.2, 8, 3, 0.2);
      b.use(STEEL);
      b.tube([1.4, base, Z(35.8)], [1.4, base + 0.45, Z(35.8)], 0.05, 0.05, 5);
      b.tube([1.4, base + 0.55, Z(35.6)], [1.4, base + 0.55, Z(36.05)], 0.15, 0.15, 8, true);
      b.tube([1.9, base, Z(33)], [1.9, base + 2.4, Z(33)], 0.025, 0.012, 4);
      b.tube([-1.9, base, Z(28.8)], [-1.9, base + 1.8, Z(28.8)], 0.025, 0.012, 4);
    }
    // Navigation lights: masthead white, red to port, green to starboard, white at the stern.
    b.use(LAMP);
    b.sphere([0, 14.95, Z(md - 0.15)], 0.12, 6, 3);
    b.sphere([0, 13.15, Z(md - 0.1 + 0.9)], 0.08, 6, 3);
    b.use(RED_LAMP);
    b.box([-w - 0.12, 9.85, Z(37.2)], [0.18, 0.2, 0.45]);
    b.use(GREEN_LAMP);
    b.box([w + 0.12, 9.85, Z(37.2)], [0.18, 0.2, 0.45]);
    b.use(LAMP);
    b.box([0, bulwarkY(0) + 0.18, Z(0.08)], [0.25, 0.18, 0.16]);
  }

  /** The white swoosh from deck 2's front edge down to the bow, both sides. */
  swoosh(): void {
    const b = this.b;
    const pts: [number, number][] = [];
    const n = this.detail ? 12 : 6;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const d = 41.2 + (49.55 - 41.2) * t;
      const y = D2 + 0.1 - (D2 + 0.1 - (bulwarkY(49.4) + 0.05)) * Math.pow(t, 1.35);
      pts.push([d, y]);
    }
    for (const s of [1, -1]) {
      for (let i = 0; i + 1 < pts.length; i++) {
        const [da, ya] = pts[i];
        const [db, yb] = pts[i + 1];
        const xa = Math.max(halfBreadth(Math.min(da, 49.3), ya) + 0.03, 0.06);
        const xb = Math.max(halfBreadth(Math.min(db, 49.3), yb) + 0.03, 0.03);
        b.use(WHITE);
        b.quad(this.p(s, xa, ya, da), this.p(s, xb, yb, db), this.p(s, xb, yb + 0.28, db), this.p(s, xa, ya + 0.28, da), [s, 0, -0.2]);
        b.quad(this.p(s, xa, ya + 0.28, da), this.p(s, xb, yb + 0.28, db), this.p(s, xb - 0.14, yb + 0.28, db), this.p(s, xa - 0.14, ya + 0.28, da), [0, 1, 0]);
        b.use(SHADE);
        b.quad(this.p(s, xa, ya, da), this.p(s, xb, yb, db), this.p(s, xb - 0.14, yb, db), this.p(s, xa - 0.14, ya, da), [0, -1, 0]);
        b.use(BLUE);
        b.quad(this.p(s, xa + 0.004, ya + 0.04, da), this.p(s, xb + 0.004, yb + 0.04, db), this.p(s, xb + 0.004, yb + 0.1, db), this.p(s, xa + 0.004, ya + 0.1, da), [s, 0, -0.2]);
      }
    }
  }

  /** Railings round the open decks: stainless posts and three rails. */
  private rail(line: [number, number][], y: number, sides: number[], h = 1.05, gaps: [number, number][] = []): void {
    const b = this.b;
    b.use(STEEL);
    for (const s of sides) {
      let since = 1.2;
      for (let i = 0; i + 1 < line.length; i++) {
        const [xa, da] = line[i];
        const [xb, db] = line[i + 1];
        const inGap = gaps.some(([g0, g1]) => s > 0 && (da + db) / 2 > g0 && (da + db) / 2 < g1);
        if (inGap) continue;
        for (const [k, w] of [
          [1, 0.05],
          [0.62, 0.025],
          [0.3, 0.025],
        ] as const) {
          b.bar(this.p(s, xa, y + h * k, da), this.p(s, xb, y + h * k, db), w);
        }
        since += Math.hypot(xb - xa, db - da);
        if (since >= 1.2) {
          since = 0;
          b.bar(this.p(s, xa, y, da), this.p(s, xa, y + h, da), 0.045);
        }
      }
    }
  }

  railings(): void {
    // Deck 2: all round its edge from the stern to the front of the saloon below, gate gap at the stair.
    const d2 = stations(0.45, 44.2, 1.2).map((d) => [deck2Half(d) - 0.08, d] as [number, number]);
    this.rail(d2, D2 + 0.18, [1, -1], 0.92);
    const w = deck2Half(0.45) - 0.08;
    this.rail([[-w, 0.53], [w, 0.53]], D2 + 0.18, [1], 0.92);
    // Deck-2 forward: across in front of the deck-2 saloon.
    const fw = deck2Half(44.2) - 0.08;
    this.rail(
      [0.9, 0.6, 0.3, 0].map((t) => [fw * t, 44.2 + 1.25 * (1 - t * t)] as [number, number]),
      D2 + 0.18,
      [1, -1],
      0.92,
    );
    // Deck 3: the sun deck's edge, round the wheelhouse to the front.
    const d3 = stations(19.8, 40.6, 1.2).map((d) => [deck3Half(d) - 0.08, d] as [number, number]);
    this.rail(d3, D3, [1, -1]);
    const f3 = deck3Half(40.6) - 0.08;
    this.rail([0.85, 0.55, 0.25, 0].map((t) => [f3 * t, 40.6 + 1.3 * (1 - t * t)] as [number, number]), D3, [1, -1]);
    // The aft overlook behind the fin.
    const a3 = deck3Half(12.4) - 0.08;
    this.rail([[a3, 14.3], [a3, 12.5], [0, 12.5]], D3, [1, -1]);
    // The stern deck's top rail over the bulwark.
    const sd = stations(0.1, 4.8, 1.2).map((d) => [halfBreadth(d, bulwarkY(d)) - 0.06, d] as [number, number]);
    this.rail(sd, bulwarkY(0) + 0.02, [1, -1], 0.35);
    // The bow: a rail on the bulwark round the foredeck.
    const bd = stations(43.4, 49.0, 0.7).map((d) => [Math.max(halfBreadth(d, bulwarkY(d)) - 0.06, 0.05), d] as [number, number]);
    this.rail(bd, 0, [1, -1], 0);
  }

  /** Rows of blue seats on deck 2 aft and the sun deck. */
  seats(): void {
    const b = this.b;
    // Rows of moulded chairs either side of a middle aisle, each on a steel frame.
    const row = (d: number, y: number, halfW: number) => {
      const x0 = 0.7;
      const n = Math.floor((halfW - x0) / 0.52);
      if (n < 1) return;
      for (const s of [1, -1]) {
        for (let i = 0; i < n; i++) {
          const cx = s * (x0 + 0.26 + i * 0.52);
          b.use(SEAT);
          b.box([cx, y + 0.44, Z(d)], [0.46, 0.06, 0.42]);
          b.box([cx, y + 0.7, Z(d - 0.21)], [0.44, 0.4, 0.05]);
        }
        // The frame: a rail under the seats on two pairs of thin legs.
        b.use(STEEL);
        const span = n * 0.52;
        b.box([s * (x0 + span / 2), y + 0.38, Z(d)], [span, 0.05, 0.06]);
        for (const x of [x0 + 0.12, x0 + span - 0.12]) for (const dz of [-0.15, 0.15]) b.box([s * x, y + 0.19, Z(d) + dz], [0.04, 0.38, 0.04]);
      }
    };
    for (let d = 2.0; d <= 12.6; d += 1.25) row(d, D2 + 0.18 * 0, deck2Half(d) - 0.6);
    for (let d = 20.4; d <= 27.3; d += 1.15) row(d, D3, deck3Half(d) - 0.55);
  }

  /** Life rings on the rails, liferaft canisters on the sun deck, a flag on the aft overlook. */
  fittings(): void {
    const b = this.b;
    const ring = (c: P3, s: number) => {
      const n = 10;
      for (let k = 0; k < n; k++) {
        const a0 = (k / n) * Math.PI * 2;
        const a1 = ((k + 1) / n) * Math.PI * 2;
        b.use(k % 5 === 0 ? WHITE : ORANGE);
        b.bar([c[0], c[1] + Math.sin(a0) * 0.3, c[2] + Math.cos(a0) * 0.3], [c[0], c[1] + Math.sin(a1) * 0.3, c[2] + Math.cos(a1) * 0.3], 0.11);
      }
      void s;
    };
    for (const d of [3.0, 11.5, 24.0, 33.0]) {
      for (const s of [1, -1]) {
        const deck = d < 14 ? D2 + 0.18 : D3;
        const half = d < 14 ? deck2Half(d) : d < 20 ? deck2Half(d) : deck3Half(d);
        ring(this.p(s, half + 0.02, deck + 0.55, d), s);
      }
    }
    // Liferaft canisters in cradles.
    for (const s of [1, -1]) {
      for (const d of [26.2, 27.4]) {
        b.use(WHITE);
        b.tube(this.p(s, deck3Half(d) - 0.55, D3 + 0.45, d - 0.55), this.p(s, deck3Half(d) - 0.55, D3 + 0.45, d + 0.55), 0.32, 0.32, 8, true);
        b.use(DARK);
        b.box(this.p(s, deck3Half(d) - 0.55, D3 + 0.07, d), [0.7, 0.14, 0.9]);
      }
    }
    // The state flag on its staff at the aft end of the sun deck: sky blue, red and green.
    const fd = 12.7;
    b.use(STEEL);
    b.tube([0, D3, Z(fd)], [0, 10.6, Z(fd)], 0.035, 0.025, 5);
    const fy = 10.55;
    const cols = 6;
    const wave = (u: number) => Math.sin(u * 4.5) * 0.08 * u;
    for (let i = 0; i < cols; i++) {
      const u0 = i / cols;
      const u1 = (i + 1) / cols;
      const za = Z(fd) + u0 * 1.3;
      const zb = Z(fd) + u1 * 1.3;
      const bands: [Finish, number, number][] = [
        [FLAG_BLUE, fy, fy - 0.22],
        [FLAG_RED, fy - 0.22, fy - 0.44],
        [FLAG_GREEN, fy - 0.44, fy - 0.66],
      ];
      for (const [f, top, bot] of bands) {
        b.use(f);
        for (const side of [1, -1]) b.quad([wave(u0), top, za], [wave(u1), top, zb], [wave(u1), bot, zb], [wave(u0), bot, za], [side, 0, 0]);
      }
    }
    // Downlights under deck 2's overhang over the stern deck.
    b.use(LAMP);
    for (const d of [1.2, 2.6, 4.0]) for (const x of [-3.2, 0, 3.2]) b.box([x, D2 - 0.31, Z(d)], [0.16, 0.02, 0.16]);
    for (const d of [12.9, 13.9]) for (const x of [-2.0, 2.0]) b.box([x, D3 - 0.26, Z(d)], [0.14, 0.02, 0.14]);
  }

  /** The boarding gate on the starboard side, at the main deck. */
  gate(): void {
    const b = this.b;
    const d = SHIP.gate;
    const x = halfBreadth(d, 2.6) + 0.015;
    b.use(DARK);
    b.quad([x, deckY(d) + 0.02, Z(d - 0.7)], [x, deckY(d) + 0.02, Z(d + 0.7)], [x, bulwarkY(d) - 0.05, Z(d + 0.7)], [x, bulwarkY(d) - 0.05, Z(d - 0.7)], [1, 0, 0]);
    b.use(STEEL);
    b.bar([x + 0.02, deckY(d), Z(d - 0.72)], [x + 0.02, bulwarkY(d), Z(d - 0.72)], 0.06);
    b.bar([x + 0.02, deckY(d), Z(d + 0.72)], [x + 0.02, bulwarkY(d), Z(d + 0.72)], 0.06);
  }

  build(): BufferGeometry {
    this.hull();
    this.mainDecks();
    this.saloons();
    this.fin();
    this.wheelhouse();
    this.swoosh();
    this.gate();
    if (this.detail) {
      this.railings();
      this.seats();
      this.fittings();
    } else {
      // Far away the rails read as a thin pale line along the deck edges.
      const b = this.b;
      b.use(STEEL);
      for (const s of [1, -1]) {
        const line = stations(0.45, 44.2, 6).map((d) => [deck2Half(d) - 0.08, d] as [number, number]);
        for (let i = 0; i + 1 < line.length; i++) b.bar(this.p(s, line[i][0], D2 + 1.05, line[i][1]), this.p(s, line[i + 1][0], D2 + 1.05, line[i + 1][1]), 0.07);
        const l3 = stations(19.8, 40.6, 6).map((d) => [deck3Half(d) - 0.08, d] as [number, number]);
        for (let i = 0; i + 1 < l3.length; i++) b.bar(this.p(s, l3[i][0], D3 + 1.0, l3[i][1]), this.p(s, l3[i + 1][0], D3 + 1.0, l3[i + 1][1]), 0.07);
      }
    }
    return this.b.build();
  }
}

/** The boat's geometry: `detail` for near the camera (railings, seats, fittings), else the plain far version. */
export function createMirvariGeometry(detail: boolean): BufferGeometry {
  return new Mirvari(detail).build();
}

/** Where a rider can stand on deck 2 aft (local x, z), clamped to the open deck. */
export function clampToStandingDeck(p: { x: number; z: number }): void {
  const zMin = Z(SHIP.standTo);
  const zMax = Z(SHIP.standFrom);
  p.z = Math.min(Math.max(p.z, zMin), zMax);
  const half = Math.min(SHIP.standHalf, deck2Half(HALF - p.z) - 0.55);
  p.x = Math.min(Math.max(p.x, -half), half);
}

export const shipLocal = { Z, deckY, bulwarkY, deck2Half, deck3Half };
