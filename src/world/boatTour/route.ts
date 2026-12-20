/*
 * The Mirvari's trip, as it runs from the pier in front of the Sea Terminal
 * (Dəniz Vağzalı), between the Boulevard and the Crescent: she backs out of the
 * basin, swings round off its mouth, runs west along the Boulevard (outside the
 * long jetties) to off the Old City, turns, comes back across the bay past the
 * Crescent and glides back in to her berth bow first. The real trip takes 35 to
 * 40 minutes at a sightseer's pace; here it is shortened to fit a 12-minute
 * timetable. Positions are world meters (x east, z south).
 */

/** Where she lies at the pier: alongside its landing pontoon, bow north, starboard side to. */
export const BERTH = { x: 1694.93, z: -704.78, yaw: -0.0839 };

/** The landing pontoon (world), its deck height is the pier's. Its long side faces the boat. */
export const PONTOON = { x: 1702.86, z: -704.11, yaw: -0.0839, length: 24, width: 4 };

/** The pier, as mapped (OSM way 1415314903): from the quay out over the basin. */
export const PIER: [number, number][] = [
  [1696.6, -749.9],
  [1707.1, -715.8],
  [1705.1, -692.0],
];

/** Timetable, in seconds of the boat's clock: one departure every CYCLE (the price board shows it in minutes). */
export const CYCLE = 900;
/** Seconds she takes to swing round off the basin's mouth. */
export const PIVOT = 30;

/** Operating hours (Baku local time): she lies at the pier with her lights low outside them. */
export const HOURS = { open: 10, close: 23 };

/** Out through the basin's mouth, stern first, past the end of the Boulevard's jetty (its tip at z -509). */
const REVERSE: [number, number][] = [
  [BERTH.x, BERTH.z],
  [1692.4, -680],
  [1687.5, -630],
  [1684.5, -585],
  [1686, -530],
  [1690, -472],
];

/** The trip: swung round clear of the jetty, west along the Boulevard, round off the Old City and back. */
const LOOP: [number, number][] = [
  [1690, -472],
  [1662, -420],
  [1560, -320],
  [1420, -120],
  [1290, 85],
  [1090, 175],
  [880, 205],
  [700, 215],
  [600, 290],
  [660, 400],
  [880, 410],
  [1120, 350],
  [1380, 190],
  [1560, -60],
  [1650, -300],
  [1690, -430],
  [1687, -520],
  [1683, -582],
  [1687, -632],
  [1692.5, -686],
  [BERTH.x, BERTH.z],
];

/** A smooth path through waypoints, sampled every couple of meters, with arc length. */
export class Path {
  readonly x: Float32Array;
  readonly z: Float32Array;
  readonly s: Float32Array;
  readonly length: number;

  constructor(points: [number, number][], step = 2) {
    // Centripetal Catmull-Rom through the points, ends doubled.
    const pts = [points[0], ...points, points[points.length - 1]];
    const xs: number[] = [];
    const zs: number[] = [];
    for (let i = 1; i + 2 < pts.length; i++) {
      const [p0, p1, p2, p3] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
      const seg = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const n = Math.max(2, Math.ceil(seg / step));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const t2 = t * t;
        const t3 = t2 * t;
        const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        xs.push(f(p0[0], p1[0], p2[0], p3[0]));
        zs.push(f(p0[1], p1[1], p2[1], p3[1]));
      }
    }
    const last = points[points.length - 1];
    xs.push(last[0]);
    zs.push(last[1]);
    this.x = Float32Array.from(xs);
    this.z = Float32Array.from(zs);
    this.s = new Float32Array(xs.length);
    for (let i = 1; i < xs.length; i++) this.s[i] = this.s[i - 1] + Math.hypot(xs[i] - xs[i - 1], zs[i] - zs[i - 1]);
    this.length = this.s[xs.length - 1];
  }

  /** The point `s` meters along, and the direction of travel there, into `out`. */
  sample(s: number, out: { x: number; z: number; dx: number; dz: number }): void {
    const S = this.s;
    const n = S.length;
    s = Math.min(Math.max(s, 0), this.length);
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (S[m] <= s) lo = m;
      else hi = m;
    }
    const t = S[hi] > S[lo] ? (s - S[lo]) / (S[hi] - S[lo]) : 0;
    out.x = this.x[lo] + (this.x[hi] - this.x[lo]) * t;
    out.z = this.z[lo] + (this.z[hi] - this.z[lo]) * t;
    // Direction smoothed over a few meters either side, so the heading doesn't step at samples.
    const a = Math.max(0, lo - 2);
    const b = Math.min(n - 1, hi + 2);
    const dx = this.x[b] - this.x[a];
    const dz = this.z[b] - this.z[a];
    const l = Math.hypot(dx, dz) || 1;
    out.dx = dx / l;
    out.dz = dz / l;
  }
}

/**
 * A run along a path from standstill to standstill: accelerating at `accel`,
 * cruising at `cruise`, braking at `brake` (m/s, m/s²). Tabulated as distance by
 * time once, so placing the boat each frame is a lookup.
 */
export class Run {
  readonly duration: number;
  private readonly times: Float32Array;
  private readonly dist: Float32Array;

  constructor(readonly path: Path, cruise: number, accel: number, brake: number, slowZone?: { from: number; speed: number }) {
    const L = path.length;
    const n = Math.ceil(L / 1) + 1;
    this.times = new Float32Array(n);
    this.dist = new Float32Array(n);
    let t = 0;
    for (let i = 0; i < n; i++) {
      const s = Math.min(i, L);
      this.dist[i] = s;
      this.times[i] = t;
      const sm = s + 0.5;
      let v = Math.min(cruise, Math.sqrt(2 * accel * sm) + 0.15, Math.sqrt(2 * brake * Math.max(L - sm, 0)) + 0.12);
      // In the basin she creeps; she slows for it ahead of time.
      if (slowZone) v = Math.min(v, slowZone.speed + Math.sqrt(2 * brake * Math.max(slowZone.from - sm, 0)));
      t += 1 / Math.max(v, 0.12);
    }
    this.duration = t;
  }

  /** Meters along the path `t` seconds after setting off. */
  at(t: number): number {
    const T = this.times;
    if (t <= 0) return 0;
    if (t >= this.duration) return this.path.length;
    let lo = 0;
    let hi = T.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (T[m] <= t) lo = m;
      else hi = m;
    }
    const k = T[hi] > T[lo] ? (t - T[lo]) / (T[hi] - T[lo]) : 0;
    return this.dist[lo] + (this.dist[hi] - this.dist[lo]) * k;
  }
}

export const reversePath = (): Path => new Path(REVERSE, 1.5);
export const loopPath = (): Path => new Path(LOOP, 2);
