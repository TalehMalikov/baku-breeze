import {
  BufferGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { patchMaterial } from '../render/patches';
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
}

/** A point on the shore, with the land's height there. */
interface ShorePoint {
  x: number;
  z: number;
  y: number;
}

// The Boulevard's stepped terraces: broad steps from the promenade down to a
// walkway just above the water, edged with rocks. Built out over the sea along
// long, smooth stretches of the bay; shorter or jagged stretches get a railing.
const TERRACE_MIN_LENGTH = 60;
const TERRACE_MAX_TURN = 0.6; // radians between neighbouring pieces
const STEP_TREAD = 2.3;
const WALKWAY = 5;
const WALKWAY_HEIGHT = 0.42;
const STEPS = 3;
const ROCK_SPACING = 1.15;
const TERRACE_COLOR = 0xb8b0a2;
const ROCK_COLOR = 0x8b867d;

// The Boulevard's sea balustrade along the walkway's outer edge: a low pale
// stone plinth, square stone piers with caps, and three steel tube rails
// between them with a slim post in the middle of each span.
const BALUSTRADE_SETBACK = 0.4; // from the walkway's outer face
const PLINTH = { half: 0.21, height: 0.26 };
const PIER = { spacing: 6.2, half: 0.24, height: 1.0, capHalf: 0.29, cap: 0.08 };
const RAILS = [0.48, 0.67, 0.86]; // heights above the walkway
const STONE_COLOR = 0xd8d1c2;
const STEEL_COLOR = 0x9ea3a7;

// Benches along the walkway, backs to the last step and facing the sea, with
// a drum bin beside every other one.
const SEAT_OUT = 1.05; // from the walkway's inner edge to the bench's center
const SEAT_SPACING = PIER.spacing * 2;
const BIN_OFFSET = 1.4; // along the walkway from its bench

/** A bench (kind 0) or bin (kind 1) on the Boulevard's walkway; the heading (degrees) turns its +Z to the sea. */
export interface PromenadeItem {
  x: number;
  y: number;
  z: number;
  heading: number;
  kind: 0 | 1;
}
const promenadeItems: PromenadeItem[] = [];

/** The benches and bins placed along the terraces (filled when the shore is built). */
export function promenadeFurniture(): readonly PromenadeItem[] {
  return promenadeItems;
}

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
  private readonly rocks = new Map<string, number[]>(); // x, y, z, scale, yaw per rock
  private readonly stone = new Map<string, Piece>(); // balustrade plinth and piers
  private readonly steel = new Map<string, Piece>(); // balustrade rails

  constructor(private readonly terrain: Terrain) {}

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
   * Stepped terraces out over the water along a run: the cross-section goes
   * from the promenade's edge down STEPS - 1 broad steps to the walkway, whose
   * outer face drops into the sea, with rocks piled along it.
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
    // Cross-section as (distance out, height as a function of the promenade's height).
    const rise = (y: number) => Math.max((y - WALKWAY_HEIGHT) / STEPS, 0.1);
    const profile: [number, (y: number) => number][] = [[0, (y) => y]];
    for (let k = 1; k < STEPS; k++) {
      profile.push([(k - 1) * STEP_TREAD, (y) => y - k * rise(y)]);
      profile.push([k * STEP_TREAD, (y) => y - k * rise(y)]);
    }
    const out = (STEPS - 1) * STEP_TREAD;
    profile.push([out, () => WALKWAY_HEIGHT]);
    profile.push([out + WALKWAY, () => WALKWAY_HEIGHT]);
    profile.push([out + WALKWAY, () => -1.5]);
    const at = (k: number, p: [number, (y: number) => number]): number[] => {
      const q = run[k];
      return [q.x + miter[k][0] * p[0], p[1](q.y), q.z + miter[k][1] * p[0]];
    };
    for (let k = 0; k + 1 < n; k++) {
      const key = `${Math.floor(run[k].x / CHUNK)},${Math.floor(run[k].z / CHUNK)}`;
      let piece = this.steps.get(key);
      if (!piece) this.steps.set(key, (piece = { positions: [], normals: [], indices: [] }));
      this.target = piece;
      const sn = seg(k);
      for (let m = 0; m + 1 < profile.length; m++) {
        const a0 = at(k, profile[m]);
        const b0 = at(k + 1, profile[m]);
        const a1 = at(k, profile[m + 1]);
        const b1 = at(k + 1, profile[m + 1]);
        const flat = Math.abs(profile[m][0] - profile[m + 1][0]) > 1e-6;
        this.quad(a0, b0, b1, a1, flat ? [0, 1, 0] : [sn[0], 0, sn[1]]);
      }
      // Rocks along the walkway's outer edge.
      const a = run[k];
      const b = run[k + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      let rocks = this.rocks.get(key);
      if (!rocks) this.rocks.set(key, (rocks = []));
      this.balustradeSegment(at(k, [out + WALKWAY - BALUSTRADE_SETBACK, () => WALKWAY_HEIGHT]), at(k + 1, [out + WALKWAY - BALUSTRADE_SETBACK, () => WALKWAY_HEIGHT]), key, k === 0);
      this.seats(at(k, [out + SEAT_OUT, () => WALKWAY_HEIGHT]), at(k + 1, [out + SEAT_OUT, () => WALKWAY_HEIGHT]), sn, k === 0);
      for (let d = 0; d < len; d += ROCK_SPACING) {
        const f = d / len;
        const h = hash2(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f);
        const reach = out + WALKWAY + 0.35 + h * 1.3;
        const mx = miter[k][0] + (miter[k + 1][0] - miter[k][0]) * f;
        const mz = miter[k][1] + (miter[k + 1][1] - miter[k][1]) * f;
        rocks.push(a.x + (b.x - a.x) * f + mx * reach, -0.12 + h * 0.18, a.z + (b.z - a.z) * f + mz * reach, 0.42 + 0.36 * fract(h * 7.31), h * 6.28);
      }
    }
  }

  private runDistance = 0; // along the current run's balustrade
  private seatDistance = 0; // along the current run's line of benches
  private seatCount = 0;

  /** Benches (and bins) along the walkway from a to b, facing the sea (sn, the seaward normal). */
  private seats(a: number[], b: number[], sn: [number, number], first: boolean): void {
    const [ax, y, az] = a;
    const [bx, , bz] = b;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) return;
    if (first) {
      this.seatDistance = 0;
      this.seatCount = 0;
    }
    const heading = (Math.atan2(sn[0], sn[1]) * 180) / Math.PI;
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    // The first bench sits half a spacing in, between two piers.
    const s0 = this.seatDistance;
    for (let n = Math.ceil((s0 - SEAT_SPACING * 0.75) / SEAT_SPACING - 1e-6); (n + 0.75) * SEAT_SPACING < s0 + len; n++) {
      const d = (n + 0.75) * SEAT_SPACING - s0;
      if (d < 0) continue;
      const x = ax + ux * d;
      const z = az + uz * d;
      promenadeItems.push({ x, y, z, heading, kind: 0 });
      if (this.seatCount++ % 2 === 0) promenadeItems.push({ x: x + ux * BIN_OFFSET, y, z: z + uz * BIN_OFFSET, heading, kind: 1 });
    }
    this.seatDistance = s0 + len;
  }

  /** One stretch of the sea balustrade, from a to b on top of the walkway (y is the walkway's height). */
  private balustradeSegment(a: number[], b: number[], key: string, first: boolean): void {
    const [ax, y, az] = a;
    const [bx, , bz] = b;
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) return;
    const piece = (map: Map<string, Piece>): Piece => {
      let p = map.get(key);
      if (!p) map.set(key, (p = { positions: [], normals: [], indices: [] }));
      return p;
    };
    // Stretch the plinth a little past both ends so the miters close.
    const ux = (bx - ax) / len;
    const uz = (bz - az) / len;
    const e = PLINTH.half * 0.5;
    this.target = piece(this.stone);
    this.bar(ax - ux * e, y + PLINTH.height / 2, az - uz * e, bx + ux * e, y + PLINTH.height / 2, bz + uz * e, PLINTH.half, PLINTH.height / 2);
    this.target = piece(this.steel);
    for (const h of RAILS) this.bar(ax, y + h, az, bx, y + h, bz, 0.022, 0.022);
    // Piers every PIER.spacing along the run, slim posts halfway between them.
    if (first) this.runDistance = 0;
    const half = PIER.spacing / 2;
    const s0 = this.runDistance;
    for (let n = Math.ceil(s0 / half - 1e-6); n * half < s0 + len; n++) {
      const f = (n * half - s0) / len;
      const px = ax + (bx - ax) * f;
      const pz = az + (bz - az) * f;
      if (n % 2 === 0) {
        this.target = piece(this.stone);
        this.box(px, y, pz, ux, uz, PIER.half, PIER.height, PIER.half);
        this.box(px, y + PIER.height, pz, ux, uz, PIER.capHalf, PIER.cap, PIER.capHalf);
      } else {
        this.target = piece(this.steel);
        this.box(px, y + PLINTH.height, pz, ux, uz, 0.018, RAILS[2] - PLINTH.height + 0.02, 0.018);
      }
    }
    this.runDistance = s0 + len;
  }

  /** A square bar from a to b, half-width w and half-height h. */
  private bar(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number): void {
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

  /** A quad a-b-c-d (two indexed triangles), wound to face along n. */
  private quad(a: number[], b: number[], c: number[], d: number[], n: number[]): void {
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
    if (cx * n[0] + cy * n[1] + cz * n[2] >= 0) t.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    else t.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  build(): Group {
    this.layout();
    const group = new Group();
    group.name = 'railing';
    const material = new MeshStandardMaterial({ color: RAILING_COLOR, roughness: 0.45, metalness: 0.6 });
    const terraceMaterial = new MeshStandardMaterial({ color: TERRACE_COLOR, roughness: 0.85, metalness: 0 });
    addTerracePaving(terraceMaterial);
    const add = (pieces: Map<string, Piece>, mat: MeshStandardMaterial, name: string) => {
      for (const [key, piece] of pieces) {
        if (piece.positions.length === 0) continue;
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(piece.positions, 3));
        g.setAttribute('normal', new Float32BufferAttribute(piece.normals, 3));
        g.setIndex(piece.indices);
        g.computeBoundingSphere();
        const mesh = new Mesh(g, mat);
        mesh.name = `${name}-${key}`;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    };
    add(this.pieces, material, 'railing');
    add(this.steps, terraceMaterial, 'terrace');
    add(this.stone, new MeshStandardMaterial({ color: STONE_COLOR, roughness: 0.7, metalness: 0 }), 'balustrade');
    add(this.steel, new MeshStandardMaterial({ color: STEEL_COLOR, roughness: 0.32, metalness: 0.85 }), 'balustrade-rails');
    const rockGeometry = rockShape();
    const rockMaterial = new MeshStandardMaterial({ color: ROCK_COLOR, roughness: 0.92, metalness: 0 });
    const m = new Matrix4();
    const q = new Quaternion();
    const e = new Euler();
    const v = new Vector3();
    const sc = new Vector3();
    for (const [key, r] of this.rocks) {
      const count = r.length / 5;
      if (count === 0) continue;
      const mesh = new InstancedMesh(rockGeometry, rockMaterial, count);
      for (let k = 0; k < count; k++) {
        const [x, y, z, s, yaw] = r.slice(k * 5, k * 5 + 5);
        e.set(yaw * 0.7, yaw, yaw * 1.3);
        q.setFromEuler(e);
        sc.set(s * 1.25, s * 0.7, s);
        m.compose(v.set(x, y, z), q, sc);
        mesh.setMatrixAt(k, m);
      }
      mesh.computeBoundingSphere();
      mesh.name = `rocks-${key}`;
      mesh.castShadow = false; // too small and too many to be worth a shadow pass
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

/** A lumpy boulder: an icosahedron (20 triangles, there are thousands) with smooth normals and its points pushed in and out. */
function rockShape(): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, 0).deleteAttribute('normal').deleteAttribute('uv'));
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const k = 0.78 + 0.34 * hash2(x * 3.1 + y * 1.7, z * 2.3 - y);
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
}

function fract(v: number): number {
  return v - Math.floor(v);
}

function hash2(x: number, z: number): number {
  return fract(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453);
}

/**
 * Granite paving on the terraces: slabs in courses along world X, each a
 * slightly different tone, with dark joints; step faces a little darker.
 */
function addTerracePaving(material: MeshStandardMaterial): void {
  patchMaterial(material, 'terrace-paving', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerraceWorld;\nvarying float vTerraceUp;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTerraceWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvTerraceUp = normal.y;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vTerraceWorld;
varying float vTerraceUp;
float terraceHash( vec2 p ) {
	return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	{
		vec2 p = vTerraceUp > 0.5 ? vTerraceWorld.xz : vec2( vTerraceWorld.x + vTerraceWorld.z, vTerraceWorld.y * 2.0 );
		float row = floor( p.y / 0.6 );
		vec2 q = vec2( p.x / 1.2 + row * 0.5, p.y / 0.6 );
		vec2 f = fract( q );
		vec2 fw = max( fwidth( q ), vec2( 1e-4 ) );
		float joint = 1.0 - min( smoothstep( 0.0, 0.03 + fw.x, min( f.x, 1.0 - f.x ) ), smoothstep( 0.0, 0.05 + fw.y, min( f.y, 1.0 - f.y ) ) );
		joint *= 1.0 - smoothstep( 0.1, 0.3, max( fw.x, fw.y ) );
		float tone = terraceHash( floor( q ) );
		diffuseColor.rgb *= ( 0.88 + 0.2 * tone ) * mix( 1.0, 0.7, joint ) * ( vTerraceUp > 0.5 ? 1.0 : 0.82 );
	}`,
      );
  });
}
