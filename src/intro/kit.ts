import {
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  LatheGeometry,
  Matrix4,
  Quaternion,
  Vector2,
  Vector3,
  type ColorRepresentation,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/*
 * A small kit for building the carriage in code: parts are placed with a
 * position, rotation and scale, painted with a color (times a little baked
 * shading), given planar UVs in meters (so wood grain keeps its size on every
 * part), and merged per material into one mesh each.
 */

const tmpColor = new Color();
const tmpN = new Vector3();
const tmpP = new Vector3();

export interface Place {
  at?: [number, number, number];
  rot?: [number, number, number];
  scale?: [number, number, number];
}

export function placeMatrix(p: Place): Matrix4 {
  const m = new Matrix4();
  const q = new Quaternion().setFromEuler(new Euler(...(p.rot ?? [0, 0, 0])));
  m.compose(new Vector3(...(p.at ?? [0, 0, 0])), q, new Vector3(...(p.scale ?? [1, 1, 1])));
  return m;
}

/** Baked shading at a point (carriage space): 1 is unshaded. */
export type Shade = (x: number, y: number, z: number) => number;

export class Kit {
  private readonly parts = new Map<string, BufferGeometry[]>();

  constructor(
    /** Meters per texture repeat for planar UVs. */
    private readonly uvScale = 0.9,
    private readonly shade: Shade | null = null,
  ) {}

  /** Adds `g` (consumed) to material `key`, placed, painted `color`, with planar UVs unless it keeps its own. */
  add(key: string, g: BufferGeometry, color: ColorRepresentation, place: Place | Matrix4 = {}, keepUv = false): void {
    let geo = g.index ? g.toNonIndexed() : g;
    geo.applyMatrix4(place instanceof Matrix4 ? place : placeMatrix(place));
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    const n = pos.count;
    if (!keepUv || !geo.getAttribute('uv')) {
      const uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        tmpN.fromBufferAttribute(nor, i);
        tmpP.fromBufferAttribute(pos, i);
        const ax = Math.abs(tmpN.x);
        const ay = Math.abs(tmpN.y);
        const az = Math.abs(tmpN.z);
        let u: number;
        let v: number;
        if (ax >= ay && ax >= az) [u, v] = [tmpP.z, tmpP.y];
        else if (az >= ay) [u, v] = [tmpP.x, tmpP.y];
        else [u, v] = [tmpP.x, tmpP.z];
        uv[i * 2] = u / this.uvScale;
        uv[i * 2 + 1] = v / this.uvScale;
      }
      geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    }
    tmpColor.set(color);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const s = this.shade ? this.shade(pos.getX(i), pos.getY(i), pos.getZ(i)) : 1;
      col[i * 3] = tmpColor.r * s;
      col[i * 3 + 1] = tmpColor.g * s;
      col[i * 3 + 2] = tmpColor.b * s;
    }
    geo.setAttribute('color', new Float32BufferAttribute(col, 3));
    for (const name of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) geo.deleteAttribute(name);
    geo.morphAttributes = {};
    if (!this.parts.has(key)) this.parts.set(key, []);
    this.parts.get(key)!.push(geo);
    geo = null as unknown as BufferGeometry;
  }

  /** A box of size (w, h, d) centered at `at`. */
  box(key: string, w: number, h: number, d: number, color: ColorRepresentation, place: Place = {}, seg: [number, number, number] = [1, 1, 1]): void {
    this.add(key, new BoxGeometry(w, h, d, ...seg), color, place);
  }

  /** A cylinder along Y. */
  cylinder(key: string, rTop: number, rBottom: number, h: number, color: ColorRepresentation, place: Place = {}, sides = 16): void {
    this.add(key, new CylinderGeometry(rTop, rBottom, h, sides), color, place);
  }

  /** A turned shape from a (radius, height) profile. */
  lathe(key: string, profile: [number, number][], color: ColorRepresentation, place: Place = {}, sides = 32): void {
    this.add(key, new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), sides), color, place);
  }

  /** A tube along a polyline (for rails and frames): round, `r` thick. */
  rod(key: string, from: [number, number, number], to: [number, number, number], r: number, color: ColorRepresentation, sides = 10): void {
    const a = new Vector3(...from);
    const b = new Vector3(...to);
    const len = a.distanceTo(b);
    const g = new CylinderGeometry(r, r, len, sides);
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
    const m = new Matrix4().compose(a.add(b).multiplyScalar(0.5), q, new Vector3(1, 1, 1));
    this.add(key, g, color, m);
  }

  has(key: string): boolean {
    return this.parts.has(key);
  }

  /** The merged geometry of material `key`. */
  build(key: string): BufferGeometry {
    const list = this.parts.get(key);
    if (!list?.length) throw new Error(`No parts for ${key}`);
    const merged = mergeGeometries(list, false);
    if (!merged) throw new Error(`Could not merge ${key}`);
    for (const g of list) g.dispose();
    this.parts.delete(key);
    merged.computeBoundingSphere();
    return merged;
  }
}

/** A rounded rectangle path (centered), for window openings and panels. */
export function roundedRect(w: number, h: number, r: number, steps = 6): Vector2[] {
  const pts: Vector2[] = [];
  const hw = w / 2;
  const hh = h / 2;
  const corners: [number, number, number][] = [
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, Math.PI / 2],
    [-hw + r, -hh + r, Math.PI],
    [hw - r, -hh + r, (3 * Math.PI) / 2],
  ];
  for (const [cx, cy, a0] of corners) for (let i = 0; i <= steps; i++) {
    const a = a0 + (i / steps) * (Math.PI / 2);
    pts.push(new Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  return pts;
}
