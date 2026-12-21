import { BoxGeometry, BufferGeometry, Color, CylinderGeometry, Euler, Float32BufferAttribute, Matrix3, Matrix4, PlaneGeometry, Quaternion, SphereGeometry, Vector3 } from 'three';

/**
 * Builds one mesh for the decor material (materials.ts) out of many small
 * parts, straight into flat arrays: each part a template (a unit box, a
 * cylinder, a sphere, or any geometry with normals) placed by a matrix, with
 * its color, shine (0 cloth to 1 polished metal) and glow after dark. Much
 * quicker than cloning and merging thousands of geometries.
 */

const BOX = new BoxGeometry(1, 1, 1).toNonIndexed();
const CYL6 = new CylinderGeometry(0.5, 0.5, 1, 6).toNonIndexed();
const CYL10 = new CylinderGeometry(0.5, 0.5, 1, 10).toNonIndexed();
const SPHERE = new SphereGeometry(0.5, 10, 7).toNonIndexed();
const SPHERE_LOW = new SphereGeometry(0.5, 7, 5).toNonIndexed();
const BEAD = new SphereGeometry(0.5, 6, 3).toNonIndexed();
/** One-sided unit square facing +z (decals on walls), and open tubes for rods and cords. */
const PLANE = new PlaneGeometry(1, 1).toNonIndexed();
const TUBE4 = new CylinderGeometry(0.5, 0.5, 1, 4, 1, true).toNonIndexed();
const TUBE6 = new CylinderGeometry(0.5, 0.5, 1, 6, 1, true).toNonIndexed();

const m = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const v = new Vector3();
const s = new Vector3();
const nm = new Matrix3();
const p = new Vector3();

export class DecorBuilder {
  private readonly pos: number[] = [];
  private readonly nrm: number[] = [];
  private readonly col: number[] = [];
  private readonly shine: number[] = [];
  private readonly lit: number[] = [];
  /** Placed on top of every part (a stall's own frame), or null. */
  frame: Matrix4 | null = null;

  get vertices(): number {
    return this.pos.length / 3;
  }

  /** A template (non-indexed, with normals) placed by `matrix`. */
  add(template: BufferGeometry, matrix: Matrix4, color: Color, shine: number, lit: number): void {
    const full = this.frame ? m.multiplyMatrices(this.frame, matrix) : matrix;
    nm.getNormalMatrix(full);
    const P = template.getAttribute('position');
    const N = template.getAttribute('normal');
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i).applyMatrix4(full);
      this.pos.push(p.x, p.y, p.z);
      p.fromBufferAttribute(N, i).applyMatrix3(nm).normalize();
      this.nrm.push(p.x, p.y, p.z);
      this.col.push(color.r, color.g, color.b);
      this.shine.push(shine);
      this.lit.push(lit);
    }
  }

  private place(template: BufferGeometry, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx: number, ry: number, rz: number, color: Color, shine: number, lit: number): void {
    q.setFromEuler(e.set(rx, ry, rz, 'YXZ'));
    this.add(template, new Matrix4().compose(v.set(x, y, z), q, s.set(sx, sy, sz)), color, shine, lit);
  }

  /** A box centered at (x, y, z), sized sx, sy, sz, turned by yaw (about y), then pitch (x) and roll (z). */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: Color, shine = 0.3, lit = 0, yaw = 0, pitch = 0, roll = 0): void {
    this.place(BOX, x, y, z, sx, sy, sz, pitch, yaw, roll, color, shine, lit);
  }

  /** A flat one-sided rectangle sx by sy centered at (x, y, z), facing +z turned by yaw (about y), rolled about its face. */
  panel(x: number, y: number, z: number, sx: number, sy: number, color: Color, shine = 0.3, lit = 0, yaw = 0, roll = 0): void {
    this.place(PLANE, x, y, z, sx, sy, 1, 0, yaw, roll, color, shine, lit);
  }

  /** An upright cylinder centered at (x, y, z), radius r, height h (6 or 10 sides), tilted by pitch / roll. */
  cylinder(x: number, y: number, z: number, r: number, h: number, color: Color, shine = 0.3, lit = 0, sides: 6 | 10 = 6, pitch = 0, roll = 0, yaw = 0): void {
    this.place(sides === 6 ? CYL6 : CYL10, x, y, z, r * 2, h, r * 2, pitch, yaw, roll, color, shine, lit);
  }

  /** An ellipsoid centered at (x, y, z) with radii rx, ry, rz, turned by yaw / pitch / roll. */
  sphere(x: number, y: number, z: number, rx: number, ry: number, rz: number, color: Color, shine = 0.3, lit = 0, yaw = 0, pitch = 0, roll = 0, low = false): void {
    this.place(low ? SPHERE_LOW : SPHERE, x, y, z, rx * 2, ry * 2, rz * 2, pitch, yaw, roll, color, shine, lit);
  }

  /** A small bead or bauble (a few centimeters): a coarse sphere of radius r. */
  bead(x: number, y: number, z: number, r: number, color: Color, shine = 0.9, lit = 0): void {
    this.place(BEAD, x, y, z, r * 2, r * 2, r * 2, 0, 0, 0, color, shine, lit);
  }

  /** A rod (an open tube: 4-sided when thin, else 6) from a to b. */
  rod(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, color: Color, shine = 0.3, lit = 0): void {
    const d = v.set(bx - ax, by - ay, bz - az);
    const len = d.length();
    if (len < 1e-4) return;
    q.setFromUnitVectors(new Vector3(0, 1, 0), d.divideScalar(len));
    this.add(r < 0.03 ? TUBE4 : TUBE6, new Matrix4().compose(new Vector3((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), q, s.set(r * 2, len, r * 2)), color, shine, lit);
  }

  /** A double-sided flat triangle (a pennant): the three corners. */
  triangle(a: Vector3, b: Vector3, c: Vector3, color: Color, shine = 0.1, lit = 0): void {
    const n = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a)).normalize();
    for (const [pts, sign] of [
      [[a, b, c], 1],
      [[a, c, b], -1],
    ] as [Vector3[], number][]) {
      for (const pt of pts) {
        const w = this.frame ? p.copy(pt).applyMatrix4(this.frame) : pt;
        this.pos.push(w.x, w.y, w.z);
        const nn = this.frame ? v.copy(n).multiplyScalar(sign).transformDirection(this.frame) : v.copy(n).multiplyScalar(sign);
        this.nrm.push(nn.x, nn.y, nn.z);
        this.col.push(color.r, color.g, color.b);
        this.shine.push(shine);
        this.lit.push(lit);
      }
    }
  }

  build(): BufferGeometry | null {
    if (!this.pos.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.col, 3));
    g.setAttribute('shine', new Float32BufferAttribute(this.shine, 1));
    g.setAttribute('lit', new Float32BufferAttribute(this.lit, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** A stall's frame: its foot at (x, y, z), local +z turned to face (fx, fz). */
export function frameAt(x: number, y: number, z: number, fx: number, fz: number): Matrix4 {
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(fx, fz)), new Vector3(1, 1, 1));
}
