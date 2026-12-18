import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RepeatWrapping,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
  type Texture,
} from 'three';
import { addFloodlight, patchMaterial } from '../../render/patches';

/**
 * The Maiden Tower's masonry, drawn in code: long courses of small, weathered
 * yellow-ochre limestone blocks with dark, eroded joints, every other row set
 * back. The texture is laid out by period rather than by meter (a period is a
 * recessed row and a proud row, about 0.45 m), so every period of the modeled
 * wall (see maidenTower.ts) gets exactly one band of the texture, and its
 * joints fall on the steps in the geometry. The squared lower buttress gets
 * plain ashlar, one course per period.
 *
 * UVs: u = meters along the wall / TILE_METERS, v = (period index + fraction
 * up the period) / TILE_COURSES.
 */
export const TILE_METERS = 8;
export const TILE_COURSES = 32;

const W = 1024; // 128 px per meter along the wall
const H = 1024; // 32 px per period
const PX_PER_M = W / TILE_METERS;
const PX_PER_COURSE = H / TILE_COURSES;
/** Meters up the wall in a period, on average. */
export const PERIOD_M = 0.45;
const COURSE_M = PERIOD_M;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise summed over octaves (cells from `big` down to `small` texels), 0..1. */
function noise(random: () => number, big: number, small: number): Float32Array {
  const out = new Float32Array(W * H);
  let amp = 1;
  let total = 0;
  for (let cs = big; cs >= small; cs /= 2) {
    const gx = W / cs;
    const gy = H / cs;
    const grid = new Float32Array(gx * gy).map(() => random());
    for (let y = 0; y < H; y++) {
      const fyRaw = y / cs;
      const y0 = Math.floor(fyRaw) % gy;
      const y1 = (y0 + 1) % gy;
      let fy = fyRaw - Math.floor(fyRaw);
      fy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < W; x++) {
        const fxRaw = x / cs;
        const x0 = Math.floor(fxRaw) % gx;
        const x1 = (x0 + 1) % gx;
        let fx = fxRaw - Math.floor(fxRaw);
        fx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * gx + x0] + (grid[y0 * gx + x1] - grid[y0 * gx + x0]) * fx;
        const b = grid[y1 * gx + x0] + (grid[y1 * gx + x1] - grid[y1 * gx + x0]) * fx;
        out[y * W + x] += (a + (b - a) * fy) * amp;
      }
    }
    total += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/**
 * A masonry style. Each texture row band is one period of the wall: either two
 * rows of stones (a recessed row below a proud one: the tower's ribbing) or
 * one row of ashlar.
 */
interface Style {
  seed: number;
  /** Rows of stones per period, from the bottom: [top of the row as a fraction of the period, block length min, max, brightness]. */
  rows: [number, number, number, number][];
  stone: [number, number, number];
  grey: [number, number, number];
  joint: [number, number, number];
  /** Per-block brightness spread, and how dark the weathering stains get. */
  tone: number;
  stain: number;
}

const RIBBED: Style = {
  seed: 4127,
  rows: [
    [0.45, 0.28, 0.6, 0.84], // the recessed row, in the shade of the one above
    [1, 0.32, 0.75, 1.04], // the proud row
  ],
  stone: [0.7, 0.57, 0.4],
  grey: [0.6, 0.55, 0.47],
  joint: [0.36, 0.31, 0.25],
  tone: 0.15,
  stain: 1.1,
};

const ASHLAR: Style = {
  seed: 5303,
  rows: [[1, 0.55, 1.4, 1]],
  stone: [0.74, 0.61, 0.43],
  grey: [0.62, 0.57, 0.5],
  joint: [0.4, 0.34, 0.27],
  tone: 0.16,
  stain: 0.5,
};

function makeTextures(style: Style): { map: Texture; normalMap: Texture } {
  const random = rng(style.seed);
  const fine = noise(random, 32, 2);
  const broad = noise(random, 256, 16);
  const pits = noise(random, 4, 1);

  // Stone rows: each period's rows with their own runs of blocks, joints staggered row to row.
  type StoneRow = { y0: number; y1: number; ids: Int32Array; ex: Float32Array; bright: number };
  const stoneRows: StoneRow[] = [];
  const seeds: number[] = [];
  for (let c = 0; c < TILE_COURSES; c++) {
    let below = 0;
    for (const [topFrac, bmin, bmax, bright] of style.rows) {
      const bounds: number[] = [];
      let at = random() * TILE_METERS;
      const end = at + TILE_METERS;
      while (at < end - bmin * 0.8) {
        bounds.push(((at * PX_PER_M) % W + W) % W);
        at += bmin + random() * (bmax - bmin);
      }
      bounds.sort((a, b) => a - b);
      const ids = new Int32Array(W);
      const ex = new Float32Array(W);
      const base = seeds.length;
      for (let x = 0; x < W; x++) {
        const px = x + 0.5;
        let k = bounds.length - 1;
        for (let m = 0; m < bounds.length; m++) if (bounds[m] <= px) k = m;
        ids[x] = base + k;
        let d = Infinity;
        for (const b of bounds) {
          const dd = Math.abs(px - b);
          d = Math.min(d, dd, W - dd);
        }
        ex[x] = d / PX_PER_M; // meters to the nearest head joint
      }
      for (let m = 0; m < bounds.length; m++) seeds.push(random());
      stoneRows.push({ y0: (c + below) * PX_PER_COURSE, y1: (c + topFrac) * PX_PER_COURSE, ids, ex, bright });
      below = topFrac;
    }
  }
  const rowOfY = new Int32Array(H);
  for (let r = 0; r < stoneRows.length; r++) {
    const { y0, y1 } = stoneRows[r];
    for (let y = Math.floor(y0); y < Math.min(Math.ceil(y1), H); y++) if (y + 0.5 >= y0 && y + 0.5 < y1) rowOfY[y] = r;
  }

  const height = new Float32Array(W * H); // meters, relative
  const color = new Uint8Array(W * H * 4);
  const { stone, grey, joint } = style;
  const jointHalf = 0.008; // meters
  const bevel = 0.04;
  for (let y = 0; y < H; y++) {
    const row = stoneRows[rowOfY[y]];
    const ey = (Math.min(y + 0.5 - row.y0, row.y1 - y - 0.5) / PX_PER_COURSE) * COURSE_M; // meters to the bed joint
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const r = seeds[row.ids[x]];
      const n = fine[i];
      const wobble = (n - 0.5) * 0.012 + (pits[i] - 0.5) * 0.006;
      const e = Math.min(row.ex[x], ey) + wobble;
      let R: number, G: number, B: number, h: number;
      if (e < jointHalf) {
        const k = 0.85 + 0.3 * n;
        R = joint[0] * k;
        G = joint[1] * k;
        B = joint[2] * k;
        h = -0.014 + 0.004 * pits[i];
      } else {
        const t = Math.min((e - jointHalf) / bevel, 1);
        const face = Math.sin((t * Math.PI) / 2);
        // Each block its own shade; some greyer, some warmer.
        const greyness = Math.min(Math.max(fract(r * 5.31) - 0.6, 0) * 1.2 + (1 - row.bright) * 0.6, 1);
        const tone = 1 - style.tone / 2 + style.tone * r;
        const stain = Math.max(broad[i] - 0.6, 0) * style.stain;
        const k = row.bright * tone * (0.86 + 0.26 * n) * (1 - stain) * (0.78 + 0.22 * face) * (1 - 0.18 * Math.max(pits[i] - 0.72, 0) * 3);
        R = (stone[0] + (grey[0] - stone[0]) * greyness) * k;
        G = (stone[1] + (grey[1] - stone[1]) * greyness) * k;
        B = (stone[2] + (grey[2] - stone[2]) * greyness) * k;
        h = -0.01 * (1 - face) + (pits[i] - 0.5) * 0.005 + (broad[i] - 0.5) * 0.004 + (fine[i] - 0.5) * 0.003;
      }
      height[i] = h;
      color[i * 4] = Math.min(R, 1) * 255;
      color[i * 4 + 1] = Math.min(G, 1) * 255;
      color[i * 4 + 2] = Math.min(B, 1) * 255;
      color[i * 4 + 3] = 255;
    }
  }

  // Normal map from the height field, scaled to meters both ways (+v up the wall).
  const normal = new Uint8Array(W * H * 4);
  const dxm = 2 / PX_PER_M;
  const dym = (2 / PX_PER_COURSE) * COURSE_M;
  const boost = 1.6;
  for (let y = 0; y < H; y++) {
    const yu = ((y + 1) % H) * W;
    const yd = ((y - 1 + H) % H) * W;
    for (let x = 0; x < W; x++) {
      const xl = (x - 1 + W) % W;
      const xr = (x + 1) % W;
      const nx = ((height[y * W + xl] - height[y * W + xr]) / dxm) * boost;
      const ny = ((height[yd + x] - height[yu + x]) / dym) * boost;
      const l = Math.hypot(nx, ny, 1);
      const o = (y * W + x) * 4;
      normal[o] = (nx / l) * 127.5 + 127.5;
      normal[o + 1] = (ny / l) * 127.5 + 127.5;
      normal[o + 2] = (1 / l) * 127.5 + 127.5;
      normal[o + 3] = 255;
    }
  }

  const tex = (data: Uint8Array, srgb: boolean): Texture => {
    const t = new DataTexture(data, W, H, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(color, true), normalMap: tex(normal, false) };
}

function fract(v: number): number {
  return v - Math.floor(v);
}

const cache = new Map<Style, { map: Texture; normalMap: Texture }>();

/**
 * The tower's stone: the course texture, floodlit warm from below at night all
 * the way up (the tower is lit evenly to its parapet), with slow world-space
 * weathering (rain streaks running down, darker patches, grime at the foot).
 */
export function maidenStoneMaterial(opts: { tint?: number; roughness?: number; ashlar?: boolean } = {}): MeshStandardMaterial {
  const style = opts.ashlar ? ASHLAR : RIBBED;
  let textures = cache.get(style);
  if (!textures) cache.set(style, (textures = makeTextures(style)));
  const material = new MeshStandardMaterial({
    color: opts.tint ?? 0xffffff,
    map: textures.map,
    normalMap: textures.normalMap,
    roughness: opts.roughness ?? 0.9,
    metalness: 0,
  });
  addFloodlight(material, 0.5, 26);
  patchMaterial(material, 'maiden-weathering', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMaidenWorld;')
      // The ribs' tilted normals shimmer once a period is smaller than a couple of
      // pixels: with distance they straighten up to the plain wall's normal.
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
{
	float ribFade = smoothstep( 110.0, 260.0, distance( ( modelMatrix * vec4( position, 1.0 ) ).xyz, cameraPosition ) );
	float flatLen = length( objectNormal.xz );
	if ( ribFade > 0.0 && flatLen > 0.3 ) objectNormal = normalize( mix( objectNormal, vec3( objectNormal.x, 0.0, objectNormal.z ) / flatLen, ribFade ) );
}`,
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMaidenWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vMaidenWorld;
float maidenHash( vec3 p ) {
	p = fract( p * 0.3183099 + 0.1 );
	p *= 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float maidenNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( maidenHash( i ), maidenHash( i + vec3( 1, 0, 0 ) ), f.x ),
	                 mix( maidenHash( i + vec3( 0, 1, 0 ) ), maidenHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
	            mix( mix( maidenHash( i + vec3( 0, 0, 1 ) ), maidenHash( i + vec3( 1, 0, 1 ) ), f.x ),
	                 mix( maidenHash( i + vec3( 0, 1, 1 ) ), maidenHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
{
	vec3 wp = vMaidenWorld;
	float big = maidenNoise( wp / 17.0 + 3.1 );
	float mid = maidenNoise( wp / 5.0 + 1.7 );
	// Rain streaks: noise stretched down the wall.
	float streak = maidenNoise( vec3( wp.x * 1.3, wp.y / 7.0, wp.z * 1.3 ) );
	float k = 0.86 + 0.18 * big + 0.1 * mid - 0.12 * smoothstep( 0.55, 0.85, streak );
	if ( vGlow >= 0.0 ) k *= 1.0 - 0.16 * ( 1.0 - smoothstep( 0.0, 1.8 + mid, vGlow ) );
	diffuseColor.rgb *= k * mix( vec3( 1.03, 1.0, 0.95 ), vec3( 0.97, 0.98, 1.02 ), big );
}`,
      );
  });
  return material;
}
