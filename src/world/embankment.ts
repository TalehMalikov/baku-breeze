import { BufferGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial } from 'three';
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

/**
 * An iron promenade railing along the shore near the center: posts on a
 * regular spacing, with a handrail, a mid rail and a bottom rail following
 * the ground. Shore pieces arrive in ring order with the land on their left.
 */
export class ShoreRailing {
  private readonly pieces = new Map<string, Piece>();
  private target: Piece = { positions: [], normals: [], indices: [] };
  private carry = 0; // distance since the last post
  private lastX = Number.NaN;
  private lastZ = Number.NaN;

  constructor(private readonly terrain: Terrain) {}

  segment(i: number, j: number, ax: number, az: number, bx: number, bz: number): void {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    if (mx * mx + mz * mz > RAILING_RADIUS * RAILING_RADIUS) {
      this.lastX = Number.NaN;
      return;
    }
    const t = this.terrain;
    const ya = t.heightIn(i, j, ax, az);
    const yb = t.heightIn(i, j, bx, bz);
    if (ya < 0.4 && yb < 0.4) return; // a beach or a slipway, not a wall
    const key = `${Math.floor(mx / CHUNK)},${Math.floor(mz / CHUNK)}`;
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
    const group = new Group();
    group.name = 'railing';
    const material = new MeshStandardMaterial({ color: RAILING_COLOR, roughness: 0.45, metalness: 0.6 });
    for (const [key, piece] of this.pieces) {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(piece.positions, 3));
      g.setAttribute('normal', new Float32BufferAttribute(piece.normals, 3));
      g.setIndex(piece.indices);
      g.computeBoundingSphere();
      const mesh = new Mesh(g, material);
      mesh.name = `railing-${key}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}
