import { DataTexture, LinearFilter, RGFormat, UnsignedByteType } from 'three';
import { season } from '../render/season';
import { snowKerbUniforms, SNOW_KERB_RANGE } from '../render/snowCover';
import { DAB_ROADS } from './driveAtBakuOutline';

/**
 * Winter's roads in the DriveAtBaku district (render/snowCover.ts). His ground is one painted map
 * with no lanes in it, so to lay the snow the way it lies on our roads (wheel tracks down the lanes,
 * slush along the lane lines, heaps at the kerbs) the shader needs to know how far each point is
 * from the kerb: a signed distance (meters into his carriageway, negative outside it) on a 2 m grid,
 * exact at each texel from his carriageway's outline, so the GPU's filtering reproduces the straight
 * ramp across a road between texels, and how sharp the kerb's corner is where it's nearest (the
 * junctions). Built once, the first time winter is shown (some 20 ms), as a 1.7 MB texture; summer never builds it. Desktops only (phones keep the simpler snow on his ground).
 */
const CELL = 2; // meters per texel

let built = false;

/** Builds the kerb distances the first time winter is shown (call when his ground gets its snow). */
export function prepareSnowKerbs(): void {
  if (built) return;
  built = true;
  let waiting = true;
  season.listen((_s, blend) => {
    if (!waiting || blend <= 0) return;
    waiting = false;
    build();
  });
}

function build(): void {
  const [lo, hi] = SNOW_KERB_RANGE;
  const rings = DAB_ROADS.map((poly) => poly.map((ring) => Float32Array.from(ring, (v) => v / 10)));
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const poly of rings) for (const r of poly) for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]);
    z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]);
  }
  x0 -= 4; z0 -= 4;
  const w = Math.ceil((x1 + 4 - x0) / CELL);
  const h = Math.ceil((z1 + 4 - z0) / CELL);
  // Which texel centres lie in the carriageway (even-odd within each polygon, any polygon).
  const inside = new Uint8Array(w * h);
  const xs: number[] = [];
  for (let j = 0; j < h; j++) {
    const z = z0 + (j + 0.5) * CELL;
    for (const poly of rings) {
      xs.length = 0;
      for (const r of poly) {
        for (let i = 0, n = r.length; i < n; i += 2) {
          const k = (i + 2) % n;
          const az = r[i + 1], bz = r[k + 1];
          if (az <= z === bz <= z) continue;
          xs.push(r[i] + ((z - az) / (bz - az)) * (r[k] - r[i]));
        }
      }
      xs.sort((a, b) => a - b);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        const a = Math.max(0, Math.ceil((xs[m] - x0) / CELL - 0.5));
        const b = Math.min(w - 1, Math.floor((xs[m + 1] - x0) / CELL - 0.5));
        for (let i = a; i <= b; i++) inside[j * w + i] = 1;
      }
    }
  }
  // The distance to the nearest kerb, out to the range's ends: each edge updates the texels near it.
  // Where the nearest point is a sharp corner of the kerb (a junction's), the distances run in arcs
  // round it rather than straight down a road: those texels keep how sharp it is, for the shader to
  // churn the slush there instead of laying it by lanes.
  const reach = Math.max(hi, -lo);
  const dist = new Float32Array(w * h).fill(reach);
  const corner = new Uint8Array(w * h);
  for (const poly of rings) for (const r of poly) {
    const n = r.length;
    // How sharply the kerb turns at each point (0 straight on, 255 a right angle or more).
    const sharp = new Uint8Array(n / 2);
    for (let i = 0; i < n; i += 2) {
      const a = (i - 2 + n) % n, b = (i + 2) % n;
      const ux = r[i] - r[a], uz = r[i + 1] - r[a + 1], vx = r[b] - r[i], vz = r[b + 1] - r[i + 1];
      const c = (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
      sharp[i / 2] = Math.round(Math.min(1, Math.acos(Math.max(-1, Math.min(1, c))) / (Math.PI / 2)) * 255);
    }
    for (let i = 0; i < n; i += 2) {
      const k = (i + 2) % n;
      const ax = r[i], az = r[i + 1];
      const dx = r[k] - ax, dz = r[k + 1] - az;
      const len2 = dx * dx + dz * dz || 1e-9;
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + dx) - reach - x0) / CELL));
      const i1 = Math.min(w - 1, Math.ceil((Math.max(ax, ax + dx) + reach - x0) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(az, az + dz) - reach - z0) / CELL));
      const j1 = Math.min(h - 1, Math.ceil((Math.max(az, az + dz) + reach - z0) / CELL));
      for (let j = j0; j <= j1; j++) {
        const pz = z0 + (j + 0.5) * CELL - az;
        for (let ii = i0; ii <= i1; ii++) {
          const px = x0 + (ii + 0.5) * CELL - ax;
          const s = (px * dx + pz * dz) / len2;
          const t = Math.min(1, Math.max(0, s));
          const d = Math.hypot(px - t * dx, pz - t * dz);
          const o = j * w + ii;
          if (d < dist[o]) {
            dist[o] = d;
            corner[o] = s <= 0 ? sharp[i / 2] : s >= 1 ? sharp[k / 2] : 0;
          }
        }
      }
    }
  }
  // Signed, then smoothed a little (twice over three texels each way): his outline was traced off a
  // picture and wanders by a few tens of centimeters, which the tracks laid along it would show.
  const field = new Float32Array(w * h);
  const sharp = new Float32Array(w * h);
  for (let o = 0; o < w * h; o++) {
    field[o] = inside[o] ? Math.min(dist[o], hi) : Math.max(-dist[o], lo);
    sharp[o] = inside[o] ? corner[o] : 0;
  }
  const tmp = new Float32Array(w * h);
  for (const f of [field, sharp]) {
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const o = j * w + i;
        tmp[o] = (f[o - (i > 0 ? 1 : 0)] + f[o] + f[o + (i < w - 1 ? 1 : 0)]) / 3;
      }
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const o = j * w + i;
        f[o] = (tmp[o - (j > 0 ? w : 0)] + tmp[o] + tmp[o + (j < h - 1 ? w : 0)]) / 3;
      }
    }
  }
  const data = new Uint8Array(w * h * 2);
  for (let o = 0; o < w * h; o++) {
    data[o * 2] = Math.round(((field[o] - lo) / (hi - lo)) * 255);
    data[o * 2 + 1] = Math.round(sharp[o]);
  }
  const texture = new DataTexture(data, w, h, RGFormat, UnsignedByteType);
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  snowKerbUniforms.snowKerb.value = texture;
  snowKerbUniforms.snowKerbRect.value.set(x0, z0, 1 / (w * CELL), 1 / (h * CELL));
}
