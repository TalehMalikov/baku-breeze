/**
 * The State Flag's cloth, simulated: a grid of particles joined by distance
 * constraints (position-based dynamics with Verlet integration), pinned along
 * the hoist, pulled down by its own weight and pushed by a gusty, turbulent
 * wind. The wind's push depends on how each bit of cloth faces it and how
 * fast it is already moving, so waves start small at the pole and grow as
 * they run out to the free end, where the cloth is slack and flutters, and in
 * a lull the flag sags. Tethers back to the hoist keep it from stretching.
 *
 * No three.js here: positions are meters in world axes, relative to the pole's
 * axis at the top of the flag.
 */

const DT = 1 / 120; // fixed step, seconds
const MAX_STEPS = 8; // per update (real time down to 15 frames a second); any more is dropped
const ITERATIONS = 7; // constraint passes per step
const GRAVITY = 9.81;
const AIR = 1.2; // kg/m3
const CLOTH = 0.24; // kg/m2: heavy knitted polyester
const DRAG_NORMAL = 1.15; // pressure drag on cloth facing the wind
const DRAG_TANGENT = 0.055; // friction along both faces: what keeps the flag streaming out
const DAMPING = 0.996; // per step, for the cloth's own internal friction
const MAX_ACCEL = 600; // m/s2: a guard, never reached in normal wind

/** Wind speed, m/s, before gusts: a fresh Baku breeze. */
const WIND_MEAN = 8.6;
/**
 * The wind's heading wanders slowly around its mean (radians in the x/z plane):
 * swings of up to about 30 degrees over several minutes, never a sudden turn.
 */
const DRIFT: [number, number, number][] = [
  // amplitude (radians), period (seconds), phase
  [0.34, 530, 1.1],
  [0.15, 170, 2.3],
  [0.05, 47, 0.4],
];

export interface FlagClothOptions {
  length: number;
  height: number;
  /** Particles along the length; the height gets the same spacing. */
  columns: number;
  /** Mean heading of the wind in the x/z plane: the angle from +x toward +z it blows toward, radians. */
  heading: number;
  /** Seconds into the wind's slow wandering to start at (so each visit finds it somewhere else). */
  windClock?: number;
  /** The pole's radius level with the top of the flag, and how much it grows per meter lower down. */
  poleRadius: number;
  poleTaper: number;
  /** Gap between the pole and the hoist edge, meters. */
  gap: number;
}

export class FlagCloth {
  readonly nu: number;
  readonly nv: number;
  readonly spacing: number;
  /** Interpolated state for drawing: x, y, z and the fold depth per particle, column by column within each row. */
  readonly out: Float32Array;
  private readonly pos: Float64Array;
  private readonly prev: Float64Array;
  private readonly nrm: Float64Array;
  private readonly pinned: Float64Array; // the hoist column's positions
  private readonly ci: Int32Array; // constraint particle pairs (indices times 3)
  private readonly rest2: Float64Array; // squared rest lengths
  private readonly kStretch: Float64Array;
  private readonly kCompress: Float64Array;
  private readonly wa: Float64Array; // share of each correction taken by either end (0 if pinned)
  private readonly wb: Float64Array;
  private readonly tether: Float64Array; // rest distance from each particle to the hoist in its row
  private readonly ex: [number, number] = [1, 0]; // downwind, horizontal
  private readonly ez: [number, number] = [0, 1]; // across the wind, horizontal
  private readonly baseHeading: number;
  private readonly windClock: number;
  private angle = 0;
  private readonly poleTop: number;
  private readonly poleTaper: number;
  private readonly gap: number;
  // Per-step wind tables: sine and cosine of each wave's phase per column and per row.
  private readonly colS: Float64Array;
  private readonly colC: Float64Array;
  private readonly rowS: Float64Array;
  private readonly rowC: Float64Array;
  private time = 0;
  private advected = 0;
  private acc = 0;
  private speed = WIND_MEAN;

  constructor(o: FlagClothOptions) {
    this.nu = o.columns;
    this.spacing = o.length / (o.columns - 1);
    this.nv = Math.round(o.height / this.spacing) + 1;
    const n = this.nu * this.nv;
    this.out = new Float32Array(n * 4);
    this.pos = new Float64Array(n * 3);
    this.prev = new Float64Array(n * 3);
    this.nrm = new Float64Array(n * 3);
    this.pinned = new Float64Array(this.nv * 3);
    this.tether = new Float64Array(n);
    this.baseHeading = o.heading;
    this.windClock = o.windClock ?? 0;
    this.poleTop = o.poleRadius;
    this.poleTaper = o.poleTaper;
    this.gap = o.gap;
    this.colS = new Float64Array(WAVES.length * this.nu);
    this.colC = new Float64Array(WAVES.length * this.nu);
    this.rowS = new Float64Array(WAVES.length * this.nv);
    this.rowC = new Float64Array(WAVES.length * this.nv);

    const d = this.spacing;
    // Start streaming out downwind, sagging a little toward the fly end.
    this.aim();
    for (let j = 0; j < this.nv; j++) {
      const y = this.rowY(j);
      const r = this.poleRadius(y) + this.gap;
      for (let i = 0; i < this.nu; i++) {
        const k = (j * this.nu + i) * 3;
        const a = r + i * d * Math.cos(0.12);
        this.pos[k] = this.ex[0] * a;
        this.pos[k + 1] = y - i * d * Math.sin(0.12);
        this.pos[k + 2] = this.ex[1] * a;
        this.tether[j * this.nu + i] = i * d;
      }
    }
    this.prev.set(this.pos);

    // Constraints: structural, shear and bending links between particles.
    const pairs: number[] = [];
    const rest: number[] = [];
    const ks: number[] = [];
    const kc: number[] = [];
    const wa: number[] = [];
    const wb: number[] = [];
    const add = (i0: number, j0: number, i1: number, j1: number, stretch: number, compress: number) => {
      if (i1 >= this.nu || j0 >= this.nv || j1 < 0 || j1 >= this.nv) return;
      // Column 0 is pinned to the halyard.
      if (i0 === 0 && i1 === 0) return;
      wa.push(i0 === 0 ? 0 : i1 === 0 ? 1 : 0.5);
      wb.push(i1 === 0 ? 0 : i0 === 0 ? 1 : 0.5);
      pairs.push((j0 * this.nu + i0) * 3, (j1 * this.nu + i1) * 3);
      rest.push(((i1 - i0) ** 2 + (j1 - j0) ** 2) * d * d);
      ks.push(stretch);
      kc.push(compress);
    };
    // Each kind in batches that share no particle (by the parity of i, j or i / 2), so
    // neighboring constraints in the list don't wait on each other's result.
    const batch = (color: (i: number, j: number) => number, colors: number, link: (i: number, j: number) => void) => {
      for (let c = 0; c < colors; c++) {
        for (let i = 0; i < this.nu; i++) for (let j = 0; j < this.nv; j++) if (color(i, j) === c) link(i, j);
      }
    };
    // Cloth resists stretching but gives way easily to compression, so it buckles into folds.
    batch((i) => i & 1, 2, (i, j) => add(i, j, i + 1, j, 1, 0.45));
    batch((_, j) => j & 1, 2, (i, j) => add(i, j, i, j + 1, 1, 0.45));
    batch((i) => i & 1, 2, (i, j) => add(i, j, i + 1, j + 1, 0.55, 0.3));
    batch((i) => i & 1, 2, (i, j) => add(i, j + 1, i + 1, j, 0.55, 0.3));
    // Soft bending: big rounded folds rather than creases at every grid line.
    batch((i) => (i >> 1) & 1, 2, (i, j) => add(i, j, i + 2, j, 0.18, 0.12));
    batch((_, j) => (j >> 1) & 1, 2, (i, j) => add(i, j, i, j + 2, 0.18, 0.12));
    this.ci = Int32Array.from(pairs);
    this.rest2 = Float64Array.from(rest);
    this.kStretch = Float64Array.from(ks);
    this.kCompress = Float64Array.from(kc);
    this.wa = Float64Array.from(wa);
    this.wb = Float64Array.from(wb);
    this.write(1);
  }

  /** The pole's radius at a height relative to the top of the flag. */
  private poleRadius(y: number): number {
    return this.poleTop - this.poleTaper * Math.min(y, 0);
  }

  /**
   * Turns the wind to its heading for the current time, and the hoist with it: the halyard
   * runs on a swivel at the top of the pole, so the whole flag swings around the pole.
   */
  private aim(): void {
    const t = this.time + this.windClock;
    let a = this.baseHeading;
    for (const [amp, period, phase] of DRIFT) a += amp * Math.sin((2 * Math.PI * t) / period + phase);
    this.angle = a;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    this.ex[0] = cx;
    this.ex[1] = cz;
    this.ez[0] = -cz;
    this.ez[1] = cx;
    for (let j = 0; j < this.nv; j++) {
      const y = this.rowY(j);
      const r = this.poleRadius(y) + this.gap;
      this.pinned[j * 3] = cx * r;
      this.pinned[j * 3 + 1] = y;
      this.pinned[j * 3 + 2] = cz * r;
    }
  }

  /** Height of a row relative to the top of the flag (row nv - 1 is the top edge). */
  private rowY(j: number): number {
    return -(this.nv - 1 - j) * this.spacing;
  }

  /** Runs the cloth for a while without drawing, so it starts in motion rather than flat. */
  settle(seconds: number): void {
    const steps = Math.round(seconds / DT);
    for (let s = 0; s < steps; s++) this.step();
    this.write(1);
  }

  /** Advances the cloth by dt seconds of real time (in fixed steps) and refreshes `out`. */
  update(dt: number): void {
    this.acc += Math.min(Math.max(dt, 0), MAX_STEPS * DT);
    let steps = 0;
    while (this.acc >= DT && steps < MAX_STEPS) {
      this.step();
      this.acc -= DT;
      steps++;
    }
    if (steps === MAX_STEPS) this.acc = Math.min(this.acc, DT);
    this.write(this.acc / DT);
  }

  private step(): void {
    this.time += DT;
    const t = this.time;
    // Gusts: the wind wanders between about 6 and 12 m/s over tens of seconds. Every couple of
    // minutes it drops for a while to a light breeze, and the flag sags.
    const gust = 0.2 * Math.sin(0.19 * t + 0.8 * Math.sin(0.047 * t)) + 0.1 * Math.sin(0.63 * t + 1.3) + 0.06 * Math.sin(1.7 * t + 0.4);
    const lull = 0.5 * Math.max(0, Math.sin((2 * Math.PI * t) / 140 + 2)) ** 6;
    this.speed = WIND_MEAN * (1 + gust - lull);
    this.aim();
    // Eddies ride downwind a bit slower than the mean wind.
    this.advected += this.speed * 0.8 * DT;
    this.windTables();
    this.forces();
    for (let it = 0; it < ITERATIONS; it++) {
      this.solve();
      this.limit();
    }
    this.collide();
  }

  /** Phases of the eddies for this step, split into a part per column and a part per row. */
  private windTables(): void {
    const d = this.spacing;
    for (let w = 0; w < WAVES.length; w++) {
      const [k, m, drift, rate] = WAVES[w];
      const shift = -k * this.advected * rate + drift * this.time + w * 1.7;
      for (let i = 0; i < this.nu; i++) {
        const a = k * i * d + shift;
        this.colS[w * this.nu + i] = Math.sin(a);
        this.colC[w * this.nu + i] = Math.cos(a);
      }
      for (let j = 0; j < this.nv; j++) {
        const b = m * this.rowY(j);
        this.rowS[w * this.nv + j] = Math.sin(b);
        this.rowC[w * this.nv + j] = Math.cos(b);
      }
    }
  }

  /** Verlet step under gravity and the wind's push on each particle's patch of cloth. */
  private forces(): void {
    const { nu, nv, pos, prev, nrm } = this;
    const [exx, exz] = this.ex;
    const [ezx, ezz] = this.ez;
    const U = this.speed;
    const air = (0.5 * AIR) / CLOTH;
    const dt2 = DT * DT;
    this.normals(pos);
    for (let j = 0; j < nv; j++) {
      for (let i = 1; i < nu; i++) {
        const p = j * nu + i;
        const k = p * 3;
        // Eddies: sideways and vertical gusts and surges along the wind (sin(a + b) from the tables).
        let side = 0;
        let up = 0;
        let along = 0;
        for (let w = 0; w < WAVES.length; w++) {
          const s = this.colS[w * nu + i] * this.rowC[w * nv + j] + this.colC[w * nu + i] * this.rowS[w * nv + j];
          side += WAVE_SIDE[w] * s;
          up += WAVE_UP[w] * s;
          along += WAVE_ALONG[w] * s;
        }
        const ua = U * (1 + along);
        const wx = exx * ua + ezx * U * side;
        const wy = U * up;
        const wz = exz * ua + ezz * U * side;
        const vx = (pos[k] - prev[k]) / DT;
        const vy = (pos[k + 1] - prev[k + 1]) / DT;
        const vz = (pos[k + 2] - prev[k + 2]) / DT;
        const rx = wx - vx;
        const ry = wy - vy;
        const rz = wz - vz;
        const nx = nrm[k];
        const ny = nrm[k + 1];
        const nz = nrm[k + 2];
        const vn = rx * nx + ry * ny + rz * nz;
        const tx = rx - vn * nx;
        const ty = ry - vn * ny;
        const tz = rz - vn * nz;
        const vt = Math.sqrt(tx * tx + ty * ty + tz * tz);
        const fn = air * DRAG_NORMAL * vn * Math.abs(vn);
        const ft = air * DRAG_TANGENT * vt;
        let ax = fn * nx + ft * tx;
        let ay = fn * ny + ft * ty - GRAVITY;
        let az = fn * nz + ft * tz;
        const am = Math.sqrt(ax * ax + ay * ay + az * az);
        if (am > MAX_ACCEL) {
          const s = MAX_ACCEL / am;
          ax *= s;
          ay *= s;
          az *= s;
        }
        const px = pos[k];
        const py = pos[k + 1];
        const pz = pos[k + 2];
        pos[k] += (px - prev[k]) * DAMPING + ax * dt2;
        pos[k + 1] += (py - prev[k + 1]) * DAMPING + ay * dt2;
        pos[k + 2] += (pz - prev[k + 2]) * DAMPING + az * dt2;
        prev[k] = px;
        prev[k + 1] = py;
        prev[k + 2] = pz;
      }
      // The hoist stays on the halyard.
      const k = j * nu * 3;
      pos[k] = prev[k] = this.pinned[j * 3];
      pos[k + 1] = prev[k + 1] = this.pinned[j * 3 + 1];
      pos[k + 2] = prev[k + 2] = this.pinned[j * 3 + 2];
    }
  }

  /** Unit normals from the neighbors on either side (cross of the two directions along the grid). */
  private normals(src: Float64Array): void {
    const { nu, nv, nrm } = this;
    for (let j = 0; j < nv; j++) {
      const j0 = (j > 0 ? j - 1 : j) * nu;
      const j1 = (j < nv - 1 ? j + 1 : j) * nu;
      for (let i = 0; i < nu; i++) {
        const i0 = i > 0 ? i - 1 : i;
        const i1 = i < nu - 1 ? i + 1 : i;
        const a = (j * nu + i1) * 3;
        const b = (j * nu + i0) * 3;
        const c = (j1 + i) * 3;
        const e = (j0 + i) * 3;
        const ux = src[a] - src[b];
        const uy = src[a + 1] - src[b + 1];
        const uz = src[a + 2] - src[b + 2];
        const vx = src[c] - src[e];
        const vy = src[c + 1] - src[e + 1];
        const vz = src[c + 2] - src[e + 2];
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
        const k = (j * nu + i) * 3;
        if (l > 1e-9) {
          nx /= l;
          ny /= l;
          nz /= l;
        } else {
          // Folded flat on itself: face across the wind.
          nx = this.ez[0];
          ny = 0;
          nz = this.ez[1];
        }
        nrm[k] = nx;
        nrm[k + 1] = ny;
        nrm[k + 2] = nz;
      }
    }
  }

  /**
   * One pass over the distance constraints (pinned hoist particles don't move). The
   * correction (len - rest) / len is approximated by (len² - rest²) / (len² + rest²),
   * the same near the rest length and with no square root.
   */
  private solve(): void {
    const { ci, rest2, kStretch, kCompress, wa, wb, pos } = this;
    for (let c = 0, n = rest2.length; c < n; c++) {
      const a = ci[c * 2];
      const b = ci[c * 2 + 1];
      const dx = pos[b] - pos[a];
      const dy = pos[b + 1] - pos[a + 1];
      const dz = pos[b + 2] - pos[a + 2];
      const l2 = dx * dx + dy * dy + dz * dz;
      const r2 = rest2[c];
      const s = ((l2 > r2 ? kStretch[c] : kCompress[c]) * (l2 - r2)) / (l2 + r2);
      const fa = wa[c] * s;
      const fb = wb[c] * s;
      pos[a] += dx * fa;
      pos[a + 1] += dy * fa;
      pos[a + 2] += dz * fa;
      pos[b] -= dx * fb;
      pos[b + 1] -= dy * fb;
      pos[b + 2] -= dz * fb;
    }
  }

  /** Tethers: no particle may be farther from the hoist (in its row) than the cloth between them allows. */
  private limit(): void {
    const { nu, nv, pos, tether, pinned } = this;
    for (let j = 0; j < nv; j++) {
      const hx = pinned[j * 3];
      const hy = pinned[j * 3 + 1];
      const hz = pinned[j * 3 + 2];
      for (let i = 2; i < nu; i++) {
        const p = j * nu + i;
        const k = p * 3;
        const dx = pos[k] - hx;
        const dy = pos[k + 1] - hy;
        const dz = pos[k + 2] - hz;
        const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const max = tether[p] * 1.004;
        if (len <= max) continue;
        const s = max / len;
        pos[k] = hx + dx * s;
        pos[k + 1] = hy + dy * s;
        pos[k + 2] = hz + dz * s;
      }
    }
  }

  /** Keeps the cloth off the pole, and out of NaN should anything ever go wrong. */
  private collide(): void {
    const { pos, prev } = this;
    for (let p = 0, n = this.nu * this.nv; p < n; p++) {
      const k = p * 3;
      const x = pos[k];
      const y = pos[k + 1];
      const z = pos[k + 2];
      if (!Number.isFinite(x + y + z)) {
        this.reset();
        return;
      }
      const r = this.poleRadius(y) + 0.25;
      const rr = x * x + z * z;
      if (rr >= r * r || y > 2) continue;
      const l = Math.sqrt(rr);
      const ux = l > 1e-6 ? x / l : this.ex[0];
      const uz = l > 1e-6 ? z / l : this.ex[1];
      pos[k] = ux * r;
      pos[k + 2] = uz * r;
      prev[k] = pos[k];
      prev[k + 2] = pos[k + 2];
    }
  }

  /** Back to streaming out straight (only if the numbers ever blew up). */
  private reset(): void {
    const d = this.spacing;
    for (let j = 0; j < this.nv; j++) {
      for (let i = 0; i < this.nu; i++) {
        const k = (j * this.nu + i) * 3;
        const a = this.pinned[j * 3] * this.ex[0] + this.pinned[j * 3 + 2] * this.ex[1] + i * d;
        this.pos[k] = this.ex[0] * a;
        this.pos[k + 1] = this.pinned[j * 3 + 1];
        this.pos[k + 2] = this.ex[1] * a;
      }
    }
    this.prev.set(this.pos);
  }

  /** Writes positions blended between the last two steps, plus how deep each point sits in a fold. */
  private write(alpha: number): void {
    const { nu, nv, pos, prev, out, nrm } = this;
    this.normals(pos);
    const d = this.spacing;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const p = j * nu + i;
        const k = p * 3;
        out[p * 4] = prev[k] + (pos[k] - prev[k]) * alpha;
        out[p * 4 + 1] = prev[k + 1] + (pos[k + 1] - prev[k + 1]) * alpha;
        out[p * 4 + 2] = prev[k + 2] + (pos[k + 2] - prev[k + 2]) * alpha;
        // Fold depth: how far the cloth two particles away on each side sits off the tangent
        // plane, along the normal (wide enough to see folds, not the grid's own jitter).
        // Positive is a hollow on the side the normal faces (cross of the u and v directions).
        let fold = 0;
        if (i > 1 && i < nu - 2 && j > 1 && j < nv - 2) {
          const r = nu * 6;
          const lx = pos[k - 6] + pos[k + 6] + pos[k - r] + pos[k + r] - 4 * pos[k];
          const ly = pos[k - 5] + pos[k + 7] + pos[k - r + 1] + pos[k + r + 1] - 4 * pos[k + 1];
          const lz = pos[k - 4] + pos[k + 8] + pos[k - r + 2] + pos[k + r + 2] - 4 * pos[k + 2];
          fold = (lx * nrm[k] + ly * nrm[k + 1] + lz * nrm[k + 2]) / (16 * d);
        }
        out[p * 4 + 3] = fold;
      }
    }
  }

  /** Current wind speed, m/s (for debugging). */
  get windSpeed(): number {
    return this.speed;
  }

  /** The heading the wind blows toward right now: radians from +x toward +z. */
  get heading(): number {
    return this.angle;
  }
}

/** Eddies: wavenumber along the wind and up, phase drift (rad/s), and speed relative to the advection. */
const WAVES: [number, number, number, number][] = [
  [(2 * Math.PI) / 44, (2 * Math.PI) / 90, 0.11, 1.0],
  [(2 * Math.PI) / 26, (-2 * Math.PI) / 60, -0.17, 1.08],
  [(2 * Math.PI) / 15, (2 * Math.PI) / 34, 0.29, 0.93],
  [(2 * Math.PI) / 9, (-2 * Math.PI) / 25, -0.41, 1.02],
];
/** How strong each eddy is, relative to the mean wind: sideways, up and down, and along. */
const WAVE_SIDE = [0.15, 0.1, 0.065, 0.035];
const WAVE_UP = [0.06, -0.05, 0.035, 0.02];
const WAVE_ALONG = [0.07, 0.04, -0.03, 0.015];
