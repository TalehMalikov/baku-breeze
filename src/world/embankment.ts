import { BufferGeometry, Float32BufferAttribute, Group, LOD, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { addLampLight } from '../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../render/patches';
import { buildPromenade, isOpening, PIER_SPACING, type PromenadeSite, type TerraceRun } from './boulevard';
import { Riprap, type RunSampler } from './riprap';
import type { Terrain } from './terrain';

/** The promenade's railing runs along the shore this close to the Maiden Tower. */
const RAILING_RADIUS = 3200;
const RAILING_SETBACK = 0.3; // meters inland from the wall's face
const RAILING_HEIGHT = 1.05;
const POST_SPACING = 2.8;
const CHUNK = 250; // the railing is split into pieces this size, so off-screen ones are culled
const RAILING_COLOR = 0x2b2d2c;

/**
 * Dressed stone blocks on the shore wall: staggered courses with mortar
 * joints and per-block color, darker and greener where the sea wets it.
 * Reads the wall's own (along, height) coordinates from a `wallUv` attribute.
 */
export function addEmbankmentStone(material: MeshStandardMaterial): void {
  patchMaterial(material, 'embankment-stone', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 wallUv;\nvarying vec2 vWallUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallUv = wallUv;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec2 vWallUv;
float wallHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float course = floor( vWallUv.y / 0.48 );
float bu = vWallUv.x / 1.15 + course * 0.5;
vec2 block = vec2( floor( bu ), course );
vec2 inBlock = vec2( fract( bu ) * 1.15, fract( vWallUv.y / 0.48 ) * 0.48 );
vec2 fwW = max( fwidth( vWallUv ), vec2( 1e-4 ) );
float joint = 1.0 - min(
	smoothstep( 0.0, 0.025 + fwW.x, min( inBlock.x, 1.15 - inBlock.x ) ),
	smoothstep( 0.0, 0.025 + fwW.y, min( inBlock.y, 0.48 - inBlock.y ) ) );
joint *= 1.0 - smoothstep( 0.04, 0.12, max( fwW.x, fwW.y ) ); // fade joints out in the distance
float bv = wallHash( block );
diffuseColor.rgb *= ( 0.86 + 0.24 * bv ) * mix( 1.0, 0.62, joint );
float wet = 1.0 - smoothstep( 0.1, 0.6, vWallUv.y ); // the sea is at y = 0.05
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.48, 0.55, 0.45 ), wet );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.45, wet );',
      );
  });
}

interface Piece {
  positions: number[];
  normals: number[];
  indices: number[];
  /** Terrace pieces only: per vertex, meters along the shore, meters out from it, meters out from the walkway's inner edge, height up a riser. */
  uvs?: number[];
}

/** A point on the shore, with the land's height there. */
interface ShorePoint {
  x: number;
  z: number;
  y: number;
}

// The Boulevard's stepped terraces: from the promenade's edge, a stone coping
// carrying the balustrade, then broad granite steps down to a walkway just
// above the water, its edge on rocks. Built out over the sea along long,
// smooth stretches of the bay; shorter or jagged stretches get a railing.
const TERRACE_MIN_LENGTH = 60;
const TERRACE_MAX_TURN = 0.6; // radians between neighbouring pieces
const TOP = 1.0; // meters of coping at the promenade's height, under the balustrade
const STEP = { rise: 0.36, tread: 1.3, min: 2, max: 7 };
const WALKWAY = 6;
const WALK_HEIGHT = { min: 0.35, max: 0.6 }; // above the sea
const TERRACE_COLOR = 0xa8a59e;

// The sea balustrade along the top of the terraces: a pale stone plinth with a
// coping, square stone piers with a base and a capping, and three round steel
// rails between them with a slim post in the middle of each span. Every so
// often a span is left open as a stair down to the steps.
const BALUSTRADE_OUT = TOP / 2; // its line, meters out from the shore
const PLINTH = { half: 0.2, height: 0.32, copingHalf: 0.23, coping: 0.05 };
const PIER = { baseHalf: 0.25, base: 0.12, half: 0.22, height: 1.0, capHalf: 0.27, cap: 0.08 };
const RAILS = [0.52, 0.71, 0.9]; // heights above the promenade
const STONE_COLOR = 0xddd6c8;
const STEEL_COLOR = 0xa9aeb2;
const RAILS_NEAR = 330; // meters from a chunk's center: farther off, the rails are well under a pixel

/**
 * The promenade's edge along the shore near the center. Shore pieces arrive
 * in ring order with the land on their left; they are gathered into runs and
 * each run becomes either the Boulevard's stepped terraces (long, smooth
 * stretches) or an iron railing (posts on a regular spacing, with a handrail,
 * a mid rail and a bottom rail following the ground).
 */
export class ShoreRailing {
  private readonly pieces = new Map<string, Piece>();
  private target: Piece = { positions: [], normals: [], indices: [] };
  private carry = 0; // distance since the last post
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  private readonly runs: ShorePoint[][] = [];
  private run: ShorePoint[] = [];
  private readonly steps = new Map<string, Piece>();
  private readonly riprap = new Riprap();
  private readonly stone = new Map<string, Piece>(); // balustrade plinth and piers
  private readonly steel = new Map<string, Piece>(); // balustrade rails
  private readonly terraceRuns: TerraceRun[] = [];

  constructor(
    private readonly terrain: Terrain,
    private readonly site: PromenadeSite | null = null,
  ) {}

  segment(i: number, j: number, ax: number, az: number, bx: number, bz: number): void {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) return;
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    const t = this.terrain;
    const ya = t.heightIn(i, j, ax, az);
    const yb = t.heightIn(i, j, bx, bz);
    if (mx * mx + mz * mz > RAILING_RADIUS * RAILING_RADIUS || (ya < 0.4 && yb < 0.4)) {
      // Outside the center, or a beach or a slipway rather than a wall.
      this.endRun();
      return;
    }
    const last = this.run[this.run.length - 1];
    if (!last || Math.abs(ax - last.x) > 0.01 || Math.abs(az - last.z) > 0.01) {
      this.endRun();
      this.run.push({ x: ax, z: az, y: ya });
    }
    this.run.push({ x: bx, z: bz, y: yb });
  }

  private endRun(): void {
    if (this.run.length > 1) this.runs.push(this.run);
    this.run = [];
  }

  /** Splits runs at sharp turns; long smooth pieces become terraces, the rest railings. */
  private layout(): void {
    this.endRun();
    for (const run of this.runs) {
      let part: ShorePoint[] = [run[0]];
      let prevDir: [number, number] | null = null;
      const flush = () => {
        if (part.length > 1) {
          let length = 0;
          for (let k = 1; k < part.length; k++) length += Math.hypot(part[k].x - part[k - 1].x, part[k].z - part[k - 1].z);
          if (length >= TERRACE_MIN_LENGTH) this.terrace(part);
          else this.railingRun(part);
        }
      };
      for (let k = 1; k < run.length; k++) {
        const a = run[k - 1];
        const b = run[k];
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        if (len > 0.5) {
          const dir: [number, number] = [(b.x - a.x) / len, (b.z - a.z) / len];
          if (prevDir && Math.acos(Math.min(1, Math.max(-1, dir[0] * prevDir[0] + dir[1] * prevDir[1]))) > TERRACE_MAX_TURN) {
            flush();
            part = [a];
          }
          prevDir = dir;
        }
        part.push(b);
      }
      flush();
    }
  }

  private railingRun(run: ShorePoint[]): void {
    this.lastX = Number.NaN;
    for (let k = 1; k < run.length; k++) this.railSegment(run[k - 1], run[k]);
  }

  private railSegment(a: ShorePoint, b: ShorePoint): void {
    const { x: ax, z: az, y: ya } = a;
    const { x: bx, z: bz, y: yb } = b;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const key = `${Math.floor((ax + bx) / 2 / CHUNK)},${Math.floor((az + bz) / 2 / CHUNK)}`;
    let piece = this.pieces.get(key);
    if (!piece) this.pieces.set(key, (piece = { positions: [], normals: [], indices: [] }));
    this.target = piece;
    if (Math.abs(ax - this.lastX) > 0.01 || Math.abs(az - this.lastZ) > 0.01) this.carry = POST_SPACING;
    this.lastX = bx;
    this.lastZ = bz;

    // Inland of the wall face (land is on the left of a -> b).
    const ox = (-dz / len) * RAILING_SETBACK;
    const oz = (dx / len) * RAILING_SETBACK;
    const ux = dx / len;
    const uz = dz / len;
    const x0 = ax + ox;
    const z0 = az + oz;
    const x1 = bx + ox;
    const z1 = bz + oz;
    this.bar(x0, ya + RAILING_HEIGHT, z0, x1, yb + RAILING_HEIGHT, z1, 0.035, 0.03);
    this.bar(x0, ya + 0.55, z0, x1, yb + 0.55, z1, 0.015, 0.015);
    this.bar(x0, ya + 0.12, z0, x1, yb + 0.12, z1, 0.02, 0.015);

    let d = POST_SPACING - this.carry;
    for (; d < len; d += POST_SPACING) {
      const f = d / len;
      const px = x0 + (x1 - x0) * f;
      const pz = z0 + (z1 - z0) * f;
      const py = ya + (yb - ya) * f;
      this.post(px, py, pz, ux, uz);
    }
    this.carry = len - (d - POST_SPACING);
  }

  /**
   * Stepped terraces out over the water along a run. The cross-section goes
   * from the promenade's edge over the coping, down the steps (as many as fit
   * the promenade's height above the water, each about a seat high) to the
   * walkway, whose outer face drops into the sea, with rocks piled along it.
   */
  private terrace(run: ShorePoint[]): void {
    const n = run.length;
    // Seaward miter directions at each point (the sea is on the right of the run).
    const seg = (k: number): [number, number] => {
      const a = run[k];
      const b = run[k + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return [(b.z - a.z) / len, -(b.x - a.x) / len];
    };
    const miter: [number, number][] = run.map((_, k) => {
      const n1 = seg(Math.max(k - 1, 0));
      const n2 = seg(Math.min(k, n - 2));
      let mx = n1[0] + n2[0];
      let mz = n1[1] + n2[1];
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml;
      mz /= ml;
      const cos = Math.max(mx * n2[0] + mz * n2[1], 0.6);
      return [mx / cos, mz / cos];
    });
    const along = [0];
    for (let k = 1; k < n; k++) along.push(along[k - 1] + Math.hypot(run[k].x - run[k - 1].x, run[k].z - run[k - 1].z));
    this.terraceRuns.push({ pts: run });

    // The steps fit the promenade's typical height along the run.
    const ys = run.map((p) => p.y).sort((a, b) => a - b);
    const mid = ys[Math.floor(ys.length / 2)];
    const walk = Math.min(Math.max(mid - 0.6, WALK_HEIGHT.min), WALK_HEIGHT.max);
    const steps = Math.min(Math.max(Math.round((mid - walk) / STEP.rise), STEP.min), STEP.max);
    const rise = (y: number) => Math.max((y - walk) / steps, 0.06);
    const out = TOP + (steps - 1) * STEP.tread; // the walkway's inner edge
    // Cross-section as (distance out, height as a function of the promenade's height).
    const profile: [number, (y: number) => number][] = [
      [0, (y) => y],
      [TOP, (y) => y],
    ];
    for (let k = 1; k < steps; k++) {
      profile.push([TOP + (k - 1) * STEP.tread, (y) => y - k * rise(y)]);
      profile.push([TOP + k * STEP.tread, (y) => y - k * rise(y)]);
    }
    profile.push([out, () => walk]);
    profile.push([out + WALKWAY, () => walk]);
    profile.push([out + WALKWAY, () => -1.5]);
    const pos = (k: number, p: [number, (y: number) => number]): number[] => {
      const q = run[k];
      return [q.x + miter[k][0] * p[0], p[1](q.y), q.z + miter[k][1] * p[0]];
    };
    for (let k = 0; k + 1 < n; k++) {
      const key = `${Math.floor(run[k].x / CHUNK)},${Math.floor(run[k].z / CHUNK)}`;
      let piece = this.steps.get(key);
      if (!piece) this.steps.set(key, (piece = { positions: [], normals: [], indices: [], uvs: [] }));
      this.target = piece;
      const sn = seg(k);
      for (let m = 0; m + 1 < profile.length; m++) {
        const [o0, h0] = profile[m];
        const [o1, h1] = profile[m + 1];
        const flat = Math.abs(o0 - o1) > 1e-6;
        // Up a riser: 0 at its foot. The walkway's outer face counts from the sea floor.
        const r0 = (y: number) => (flat ? 0 : h0(y) - h1(y));
        const uv = (kk: number, o: number, h: number) => [along[kk], o, o - out, h];
        this.quad(pos(k, profile[m]), pos(k + 1, profile[m]), pos(k + 1, profile[m + 1]), pos(k, profile[m + 1]), flat ? [0, 1, 0] : [sn[0], 0, sn[1]], [
          uv(k, o0, r0(run[k].y)),
          uv(k + 1, o0, r0(run[k + 1].y)),
          uv(k + 1, o1, 0),
          uv(k, o1, 0),
        ]);
      }
    }
    // The rock armour along the walkway's outer edge.
    let cursor = 1;
    const runPoint: RunSampler = (s) => {
      while (cursor < n - 1 && along[cursor] < s) cursor++;
      while (cursor > 1 && along[cursor - 1] > s) cursor--;
      const f = Math.min(Math.max((s - along[cursor - 1]) / (along[cursor] - along[cursor - 1] || 1), 0), 1);
      const a = run[cursor - 1];
      const b = run[cursor];
      return [
        a.x + (b.x - a.x) * f,
        a.z + (b.z - a.z) * f,
        miter[cursor - 1][0] + (miter[cursor][0] - miter[cursor - 1][0]) * f,
        miter[cursor - 1][1] + (miter[cursor][1] - miter[cursor - 1][1]) * f,
      ];
    };
    this.riprap.add(runPoint, along[n - 1], out + WALKWAY, walk);
    this.balustrade(run, miter, along);
  }

  /**
   * The balustrade along the coping at the top of the terraces: piers every
   * PIER_SPACING along the shore with slim posts halfway, the plinth and rails
   * as straight lengths between them, and some spans left open as stairs.
   */
  private balustrade(run: ShorePoint[], miter: [number, number][], along: number[]): void {
    const total = along[along.length - 1];
    let seg = 1;
    // A point on the balustrade's line, s meters along the shore.
    const point = (s: number): number[] => {
      while (seg < run.length - 1 && along[seg] < s) seg++;
      while (seg > 1 && along[seg - 1] > s) seg--;
      const f = Math.min(Math.max((s - along[seg - 1]) / (along[seg] - along[seg - 1] || 1), 0), 1);
      const a = run[seg - 1];
      const b = run[seg];
      const mx = miter[seg - 1][0] + (miter[seg][0] - miter[seg - 1][0]) * f;
      const mz = miter[seg - 1][1] + (miter[seg][1] - miter[seg - 1][1]) * f;
      return [a.x + (b.x - a.x) * f + mx * BALUSTRADE_OUT, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f + mz * BALUSTRADE_OUT];
    };
    const piece = (map: Map<string, Piece>, p: number[]): Piece => {
      const key = `${Math.floor(p[0] / CHUNK)},${Math.floor(p[2] / CHUNK)}`;
      let found = map.get(key);
      if (!found) map.set(key, (found = { positions: [], normals: [], indices: [] }));
      return found;
    };
    const spans = Math.floor(total / PIER_SPACING);
    if (spans < 1) return;
    // Spread the spans evenly over the run, so it ends on a pier.
    const spacing = total / spans;
    const marks: number[][] = [];
    for (let j = 0; j <= spans * 2; j++) marks.push(point((j * spacing) / 2));
    // Spans a mapped path runs through (a pier's root, a stair down) are left open too.
    const crossed: boolean[] = [];
    for (let span = 0; span < spans; span++) {
      const [ax, , az] = marks[span * 2];
      const [bx, , bz] = marks[span * 2 + 2];
      crossed.push(this.site?.crossesPath(ax, az, bx, bz) ?? false);
    }
    for (let j = 0; j <= spans * 2; j++) {
      const p = marks[j];
      const prev = marks[Math.max(j - 1, 0)];
      const next = marks[Math.min(j + 1, spans * 2)];
      const dl = Math.hypot(next[0] - prev[0], next[2] - prev[2]) || 1;
      const ux = (next[0] - prev[0]) / dl;
      const uz = (next[2] - prev[2]) / dl;
      const isOpen = (span: number) => isOpening(span, spans) || crossed[Math.min(span, spans - 1)];
      if (j % 2 === 0) {
        this.target = piece(this.stone, p);
        const [x, y, z] = p;
        this.box(x, y, z, ux, uz, PIER.baseHalf, PIER.base, PIER.baseHalf);
        this.box(x, y + PIER.base, z, ux, uz, PIER.half, PIER.height - PIER.base, PIER.half);
        this.box(x, y + PIER.height, z, ux, uz, PIER.capHalf, PIER.cap, PIER.capHalf);
      } else if (!isOpen((j - 1) / 2)) {
        this.target = piece(this.steel, p);
        this.tube(p[0], p[1] + PLINTH.height + PLINTH.coping, p[2], p[0], p[1] + RAILS[2] + 0.02, p[2], 0.02);
      }
      // The length from the previous mark to this one, unless its span is open.
      if (j === 0 || isOpen(Math.floor((j - 1) / 2))) continue;
      const [ax, ay, az] = marks[j - 1];
      const [bx, by, bz] = p;
      if (j % 2 === 0) {
        // The plinth and its coping in one length from pier to pier (their undersides are never seen).
        const [cx, cy, cz] = marks[j - 2];
        this.target = piece(this.stone, p);
        this.bar(cx, cy + PLINTH.height / 2, cz, bx, by + PLINTH.height / 2, bz, PLINTH.half, PLINTH.height / 2, false);
        this.bar(cx, cy + PLINTH.height + PLINTH.coping / 2, cz, bx, by + PLINTH.height + PLINTH.coping / 2, bz, PLINTH.copingHalf, PLINTH.coping / 2, false);
      }
      this.target = piece(this.steel, p);
      for (const h of RAILS) this.tube(ax, ay + h, az, bx, by + h, bz, 0.024);
    }
  }

  /** A round tube from a to b (six sides, smooth). */
  private tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number): void {
    const t = new Vector3(bx - ax, by - ay, bz - az);
    if (t.lengthSq() < 1e-8) return;
    t.normalize();
    const side = Math.abs(t.y) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0);
    const u = new Vector3().crossVectors(t, side).normalize();
    const v = new Vector3().crossVectors(u, t).normalize();
    const p = this.target;
    const base = p.positions.length / 3;
    const sides = 6;
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const nx = u.x * Math.cos(a) + v.x * Math.sin(a);
      const ny = u.y * Math.cos(a) + v.y * Math.sin(a);
      const nz = u.z * Math.cos(a) + v.z * Math.sin(a);
      p.positions.push(ax + nx * r, ay + ny * r, az + nz * r, bx + nx * r, by + ny * r, bz + nz * r);
      p.normals.push(nx, ny, nz, nx, ny, nz);
    }
    for (let s = 0; s < sides; s++) {
      const a0 = base + s * 2;
      const a1 = base + ((s + 1) % sides) * 2;
      p.indices.push(a0, a0 + 1, a1, a1, a0 + 1, a1 + 1);
    }
  }

  /** A square bar from a to b, half-width w and half-height h (without its underside if `bottom` is false). */
  private bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, bottom = true): void {
    const len = Math.hypot(bx - ax, bz - az);
    const sx = (-(bz - az) / len) * w;
    const sz = ((bx - ax) / len) * w;
    // Corners around the bar's cross-section: left-top, right-top, right-bottom, left-bottom.
    const corners: [number, number, number][] = [
      [sx, h, sz],
      [-sx, h, -sz],
      [-sx, -h, -sz],
      [sx, -h, sz],
    ];
    const faceNormals: [number, number, number][] = [
      [0, 1, 0],
      [-sx / w, 0, -sz / w],
      [0, -1, 0],
      [sx / w, 0, sz / w],
    ];
    for (let k = 0; k < 4; k++) {
      if (k === 2 && !bottom) continue;
      const c0 = corners[k];
      const c1 = corners[(k + 1) % 4];
      const n = faceNormals[k];
      const a0 = [ax + c0[0], ay + c0[1], az + c0[2]];
      const a1 = [ax + c1[0], ay + c1[1], az + c1[2]];
      const b0 = [bx + c0[0], by + c0[1], bz + c0[2]];
      const b1 = [bx + c1[0], by + c1[1], bz + c1[2]];
      this.quad(a0, a1, b1, b0, n);
    }
  }

  /** A post with a small finial, its faces aligned with the railing. */
  private post(x: number, y: number, z: number, ux: number, uz: number): void {
    this.box(x, y, z, ux, uz, 0.04, RAILING_HEIGHT + 0.06, 0.04);
    this.box(x, y + RAILING_HEIGHT + 0.06, z, ux, uz, 0.055, 0.05, 0.055);
  }

  private box(x: number, y: number, z: number, ux: number, uz: number, hu: number, height: number, hv: number): void {
    const vx = -uz;
    const vz = ux;
    const p = (su: number, sy: number, sv: number) => [x + ux * hu * su + vx * hv * sv, y + height * sy, z + uz * hu * su + vz * hv * sv];
    this.quad(p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1), [0, 1, 0]);
    this.quad(p(1, 0, -1), p(1, 1, -1), p(1, 1, 1), p(1, 0, 1), [ux, 0, uz]);
    this.quad(p(-1, 0, 1), p(-1, 1, 1), p(-1, 1, -1), p(-1, 0, -1), [-ux, 0, -uz]);
    this.quad(p(1, 0, 1), p(1, 1, 1), p(-1, 1, 1), p(-1, 0, 1), [vx, 0, vz]);
    this.quad(p(-1, 0, -1), p(-1, 1, -1), p(1, 1, -1), p(1, 0, -1), [-vx, 0, -vz]);
  }

  /** A quad a-b-c-d (two indexed triangles), wound to face along n; terrace quads carry uvs for their corners. */
  private quad(a: number[], b: number[], c: number[], d: number[], n: number[], uvs?: number[][]): void {
    // Flip the winding if it faces away from n.
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1];
    const cy = e1[2] * e2[0] - e1[0] * e2[2];
    const cz = e1[0] * e2[1] - e1[1] * e2[0];
    const t = this.target;
    const base = t.positions.length / 3;
    for (const v of [a, b, c, d]) {
      t.positions.push(v[0], v[1], v[2]);
      t.normals.push(n[0], n[1], n[2]);
    }
    if (uvs && t.uvs) for (const uv of uvs) t.uvs.push(...uv);
    if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) t.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else t.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  build(): Group {
    this.layout();
    const group = new Group();
    group.name = 'railing';
    const material = new MeshStandardMaterial({ color: RAILING_COLOR, roughness: 0.45, metalness: 0.6 });
    const terraceMaterial = new MeshStandardMaterial({ color: TERRACE_COLOR, roughness: 0.8, metalness: 0 });
    addTerracePaving(terraceMaterial);
    addLampLight(terraceMaterial);
    const stoneMaterial = new MeshStandardMaterial({ color: STONE_COLOR, roughness: 0.6, metalness: 0 });
    addLampLight(stoneMaterial, { perVertex: true });
    addNightFill(stoneMaterial, 0.11);
    // `near`: drawn only within that many meters of its chunk's center (thin things, sub-pixel beyond).
    const add = (pieces: Map<string, Piece>, mat: MeshStandardMaterial, name: string, near = 0) => {
      for (const [key, piece] of pieces) {
        if (piece.positions.length === 0) continue;
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(piece.positions, 3));
        g.setAttribute('normal', new Float32BufferAttribute(piece.normals, 3));
        if (piece.uvs) g.setAttribute('terraceUv', new Float32BufferAttribute(piece.uvs, 4));
        g.setIndex(piece.indices);
        g.computeBoundingSphere();
        const mesh = new Mesh(g, mat);
        mesh.name = `${name}-${key}`;
        mesh.castShadow = !near;
        mesh.receiveShadow = true;
        if (!near) {
          group.add(mesh);
          continue;
        }
        const [gx, gz] = key.split(',').map(Number);
        const lod = new LOD();
        lod.position.set((gx + 0.5) * CHUNK, 0, (gz + 0.5) * CHUNK);
        mesh.position.set(-lod.position.x, 0, -lod.position.z);
        lod.addLevel(mesh, 0);
        lod.addLevel(new Object3D(), near);
        lod.name = `${name}-lod-${key}`;
        group.add(lod);
      }
    };
    add(this.pieces, material, 'railing');
    add(this.steps, terraceMaterial, 'terrace');
    add(this.stone, stoneMaterial, 'balustrade');
    // The steel rails are a few centimeters thick: no shadows, and only near the camera.
    add(this.steel, new MeshStandardMaterial({ color: STEEL_COLOR, roughness: 0.25, metalness: 0.9 }), 'balustrade-rails', RAILS_NEAR);
    for (const mesh of buildPromenade(this.terraceRuns, this.site, this.terrain)) group.add(mesh);
    this.riprap.build(group);
    return group;
  }
}

/**
 * After dark the pale balustrade catches the light of the whole lit promenade
 * around it (its lamps stand back at the lawns' edge, so the lamp map alone
 * leaves it dark), and reads as the pale line it is in night photos.
 */
function addNightFill(material: MeshStandardMaterial, strength: number): void {
  patchMaterial(material, `night-fill-${strength}`, (shader) => {
    shader.uniforms.fillCityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float fillCityLights;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.86, 0.68 ) * ( ${strength.toFixed(3)} * fillCityLights );`,
      );
  });
}

/**
 * The terraces' granite: the coping in pale blocks, the treads in long blocks
 * with a polished nosing and a darker corner at the foot of each riser, the
 * walkway in pavers laid along the shore with a curb of bigger stones at the
 * water, and the outer face in dressed blocks, wet and green low down. After
 * dark, small LEDs set in the risers light pools on the steps below them.
 */
function addTerracePaving(material: MeshStandardMaterial): void {
  const f = (v: number) => v.toFixed(3);
  patchMaterial(material, 'terrace-paving', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 terraceUv;\nvarying vec4 vTerraceUv;\nvarying float vTerraceUp;\nvarying float vTerraceY;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTerraceUv = terraceUv;\nvTerraceUp = normal.y;\nvTerraceY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec4 vTerraceUv;
varying float vTerraceUp;
varying float vTerraceY;
float terraceHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float tLed = 0.0;
float tGlow = 0.0;
{
	float u = vTerraceUv.x; // meters along the shore
	float off = vTerraceUv.y; // meters out from it
	float wv = vTerraceUv.z; // meters out from the walkway's inner edge
	float h = vTerraceUv.w; // meters up a riser
	vec2 p;
	vec2 size;
	float tone = 1.0;
	float wet = 0.0;
	float vary = 0.12; // how much one block's tone differs from the next
	float jointDark = 0.62;
	if ( vTerraceUp > 0.5 ) {
		if ( wv >= 0.0 ) {
			// Big pale granite slabs, and a curb of long stones at the water.
			bool curb = wv > ${f(WALKWAY - 0.5)};
			p = vec2( u, wv );
			size = curb ? vec2( 1.0, 0.5 ) : vec2( 1.2, 0.6 );
			tone = curb ? 1.06 : 1.02;
			vary = 0.09;
			jointDark = 0.72;
		} else if ( off < ${f(TOP)} ) {
			p = vec2( u, off );
			size = vec2( 0.9, 1.0 );
			tone = 1.25;
		} else {
			float local = mod( off - ${f(TOP)}, ${f(STEP.tread)} );
			p = vec2( u, local );
			size = vec2( 1.1, ${f(STEP.tread)} );
			tone = 0.97 + 0.16 * smoothstep( ${f(STEP.tread - 0.09)}, ${f(STEP.tread - 0.05)}, local ) - 0.14 * ( 1.0 - smoothstep( 0.0, 0.22, local ) );
			// The pool of light from the LED in the riser above.
			float k = floor( ( off - ${f(TOP)} ) / ${f(STEP.tread)} ) + 1.0;
			float du = ( fract( u / 4.0 - mod( k, 2.0 ) * 0.5 ) - 0.5 ) * 4.0;
			tGlow = exp( - du * du / 0.7 - local * local / 0.35 );
		}
	} else if ( wv > ${f(WALKWAY - 0.01)} ) {
		p = vec2( u, vTerraceY );
		size = vec2( 1.15, 0.48 );
		tone = 0.85;
		vary = 0.2;
		wet = 1.0 - smoothstep( 0.15, 0.6, vTerraceY );
	} else {
		p = vec2( u, h );
		size = vec2( 1.1, 2.0 );
		tone = 0.78;
		float k = floor( ( off - ${f(TOP)} ) / ${f(STEP.tread)} + 0.5 ) + 1.0;
		float du = ( fract( u / 4.0 - mod( k, 2.0 ) * 0.5 ) - 0.5 ) * 4.0;
		tLed = ( 1.0 - smoothstep( 0.05, 0.07, abs( du ) ) ) * ( 1.0 - smoothstep( 0.018, 0.028, abs( h - 0.08 ) ) );
	}
	float row = floor( p.y / size.y );
	vec2 q = vec2( p.x / size.x + row * 0.5, p.y / size.y );
	vec2 fq = fract( q );
	vec2 fw = max( fwidth( q ), vec2( 1e-4 ) );
	float joint = 1.0 - min(
		smoothstep( 0.0, 0.01 / size.x + fw.x, min( fq.x, 1.0 - fq.x ) ),
		smoothstep( 0.0, 0.01 / size.y + fw.y, min( fq.y, 1.0 - fq.y ) ) );
	joint *= 1.0 - smoothstep( 0.1, 0.3, max( fw.x, fw.y ) );
	float bv = terraceHash( floor( q ) );
	diffuseColor.rgb *= tone * ( 1.0 + vary * ( bv - 0.5 ) ) * mix( 1.0, jointDark, joint );
	// Granite speckle, fading out with distance.
	float pix = max( fwidth( p.x ), 1e-5 );
	diffuseColor.rgb *= 1.0 + ( terraceHash( floor( p * 80.0 ) ) - 0.5 ) * 0.14 * ( 1.0 - smoothstep( 0.004, 0.015, pix ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.48, 0.55, 0.45 ), wet );
	// LEDs smaller than a pixel would sparkle: fade them into their pools' average.
	float tiny = 1.0 - smoothstep( 0.015, 0.05, pix );
	tLed *= tiny;
	tGlow *= mix( 0.35, 1.0, tiny );
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 ) totalEmissiveRadiance += vec3( 0.78, 0.88, 1.0 ) * ( tLed * 3.0 + tGlow * diffuseColor.rgb * 1.6 ) * cityLights;`,
      );
  });
}
