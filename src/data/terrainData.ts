/**
 * Terrain heightfield written by the data scripts to public/data/terrain-a.bin.
 *
 * A rectilinear grid: fine over Area A, coarser toward the edges. Heights are
 * meters above the Caspian's surface (world y = 0 is the sea).
 *
 * Binary layout, little-endian:
 *   u32 magic 'BKT1', u16 nx, u16 nz,
 *   f32 xs[nx], f32 zs[nz]   (grid lines in world meters, increasing)
 *   i16 heights[nz][nx]      (decimeters)
 */

export interface TerrainData {
  xs: Float32Array;
  zs: Float32Array;
  /** Meters, row-major: heights[j * nx + i] is at (xs[i], zs[j]). */
  heights: Float32Array;
}

const MAGIC = 0x31544b42; // "BKT1"

export function encodeTerrain(xs: ArrayLike<number>, zs: ArrayLike<number>, heights: ArrayLike<number>): Uint8Array {
  const nx = xs.length;
  const nz = zs.length;
  const buf = new ArrayBuffer(8 + 4 * (nx + nz) + 2 * nx * nz);
  const v = new DataView(buf);
  v.setUint32(0, MAGIC, true);
  v.setUint16(4, nx, true);
  v.setUint16(6, nz, true);
  let o = 8;
  for (let i = 0; i < nx; i++, o += 4) v.setFloat32(o, xs[i], true);
  for (let j = 0; j < nz; j++, o += 4) v.setFloat32(o, zs[j], true);
  for (let k = 0; k < nx * nz; k++, o += 2) v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(heights[k] * 10))), true);
  return new Uint8Array(buf);
}

export function decodeTerrain(buf: ArrayBuffer): TerrainData {
  const v = new DataView(buf);
  if (v.getUint32(0, true) !== MAGIC) throw new Error('Not a terrain file');
  const nx = v.getUint16(4, true);
  const nz = v.getUint16(6, true);
  const xs = new Float32Array(nx);
  const zs = new Float32Array(nz);
  const heights = new Float32Array(nx * nz);
  let o = 8;
  for (let i = 0; i < nx; i++, o += 4) xs[i] = v.getFloat32(o, true);
  for (let j = 0; j < nz; j++, o += 4) zs[j] = v.getFloat32(o, true);
  for (let k = 0; k < nx * nz; k++, o += 2) heights[k] = v.getInt16(o, true) / 10;
  return { xs, zs, heights };
}

export async function loadTerrainData(url: string): Promise<TerrainData> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  return decodeTerrain(await res.arrayBuffer());
}
