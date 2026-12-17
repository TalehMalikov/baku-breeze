import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

/** Shared pieces for the street furniture models: every part carries a color and a "lights up at night" flag. */

export const IRON = new Color('#1d1e20');
export const GALVANIZED = new Color('#8d9195');
export const GLASS = new Color('#f2eee4');
export const WOOD = new Color('#6b4a2c');

/** A part of a prop: geometry, its color, and whether it lights up at night. */
export function part(g: BufferGeometry, color: Color, lit = 0): BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const n = geo.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  const glow = new Float32Array(n).fill(lit);
  for (let i = 0; i < n; i++) colors.set([color.r, color.g, color.b], i * 3);
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.setAttribute('lit', new Float32BufferAttribute(glow, 1));
  return geo;
}

export function at<T extends BufferGeometry>(g: T, x: number, y: number, z: number, rotZ = 0, rotY = 0): T {
  if (rotZ) g.rotateZ(rotZ);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

export function merge(parts: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(parts);
  if (!g) throw new Error('Could not merge prop parts');
  return mergeVertices(g);
}

/** A low-poly globe with smooth normals, so it still reads as round. */
export function globe(r: number): BufferGeometry {
  const g = new IcosahedronGeometry(r, 0);
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    nrm.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
}

/** A box tilted about X (its own center), placed at (x, y, z). */
export function tilted(w: number, h: number, d: number, tilt: number, x: number, y: number, z: number): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  g.rotateX(tilt);
  g.translate(x, y, z);
  return g;
}
