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
 * Stone masonry textures drawn in code: courses of cut blocks with mortar
 * joints, per-block color and wear, and a normal map from the same height
 * field. Textures tile seamlessly; UVs are in meters.
 */
interface StoneStyle {
  seed: number;
  /** The texture covers this many meters square. */
  meters: number;
  /** Course (row) heights and block lengths, min and max, in meters. */
  course: [number, number];
  block: [number, number];
  /** Joint width and edge rounding, meters. */
  joint: number;
  bevel: number;
  /** Albedo of the stone and the joints (sRGB, 0..1). */
  color: [number, number, number];
  jointColor: [number, number, number];
  /** Per-block brightness variation, and alternating light/dark courses. */
  tone: number;
  banding: number;
  /** Surface pitting in the normal map. */
  pitting: number;
  /** Dark weathering stains. */
  stains: number;
}

const STYLES = {
  /** Pale Absheron limestone of the Old City walls and the palace, restored and clean. */
  limestone: {
    seed: 11,
    meters: 4,
    course: [0.26, 0.52],
    block: [0.38, 1.3],
    joint: 0.012,
    bevel: 0.035,
    color: [0.8, 0.71, 0.55],
    jointColor: [0.71, 0.64, 0.53],
    tone: 0.09,
    banding: 0.025,
    pitting: 0.7,
    stains: 0.12,
  },
  /**
   * The Maiden Tower: grey limestone in courses with white gypsum-plaster
   * joints, which give it a faintly banded look.
   */
  maiden: {
    seed: 23,
    meters: 4,
    course: [0.2, 0.44],
    block: [0.26, 0.9],
    joint: 0.02,
    bevel: 0.06,
    color: [0.6, 0.57, 0.51],
    jointColor: [0.8, 0.78, 0.73],
    tone: 0.14,
    banding: 0.09,
    pitting: 1.2,
    stains: 0.35,
  },
  /** Big polished paving and cladding slabs of grey-pink granite. */
  granite: {
    seed: 37,
    meters: 6,
    course: [0.9, 1.3],
    block: [0.9, 1.5],
    joint: 0.005,
    bevel: 0.008,
    color: [0.55, 0.5, 0.48],
    jointColor: [0.38, 0.35, 0.33],
    tone: 0.07,
    banding: 0,
    pitting: 0.15,
    stains: 0.04,
  },
  /** Pale grey granite slabs in long courses: the State Flag Square's paving, almost white in the sun. */
  paving: {
    seed: 61,
    meters: 6,
    course: [0.75, 1.05],
    block: [1.1, 1.7],
    joint: 0.007,
    bevel: 0.01,
    color: [0.73, 0.73, 0.71],
    jointColor: [0.5, 0.5, 0.49],
    tone: 0.045,
    banding: 0,
    pitting: 0.12,
    stains: 0.04,
  },
  /** Dark grey split-face stone in small rough blocks: the State Flag Square's retaining walls. */
  rubble: {
    seed: 53,
    meters: 4,
    course: [0.22, 0.4],
    block: [0.3, 0.7],
    joint: 0.018,
    bevel: 0.05,
    color: [0.34, 0.335, 0.32],
    jointColor: [0.2, 0.195, 0.185],
    tone: 0.2,
    banding: 0.03,
    pitting: 1.6,
    stains: 0.2,
  },
  /** White marble cladding with hairline joints. */
  marble: {
    seed: 41,
    meters: 6,
    course: [0.9, 1.3],
    block: [1.2, 2.0],
    joint: 0.004,
    bevel: 0.006,
    color: [0.88, 0.86, 0.82],
    jointColor: [0.74, 0.72, 0.68],
    tone: 0.04,
    banding: 0.01,
    pitting: 0.08,
    stains: 0.03,
  },
} satisfies Record<string, StoneStyle>;

export type StoneKind = keyof typeof STYLES;

const SIZE = 1024;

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

/** Tileable value-noise octaves summed to 0..1, cell sizes from `big` down to `small` pixels. */
function noise(random: () => number, big: number, small: number): Float32Array {
  const out = new Float32Array(SIZE * SIZE);
  let amp = 1;
  let total = 0;
  for (let cs = big; cs >= small; cs /= 2) {
    const g = SIZE / cs;
    const grid = new Float32Array(g * g).map(() => random());
    for (let y = 0; y < SIZE; y++) {
      const gy = y / cs;
      const y0 = Math.floor(gy) % g;
      const y1 = (y0 + 1) % g;
      let fy = gy - Math.floor(gy);
      fy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < SIZE; x++) {
        const gx = x / cs;
        const x0 = Math.floor(gx) % g;
        const x1 = (x0 + 1) % g;
        let fx = gx - Math.floor(gx);
        fx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * g + x0] + (grid[y0 * g + x1] - grid[y0 * g + x0]) * fx;
        const b = grid[y1 * g + x0] + (grid[y1 * g + x1] - grid[y1 * g + x0]) * fx;
        out[y * SIZE + x] += (a + (b - a) * fy) * amp;
      }
    }
    total += amp;
    amp *= 0.55;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Random lengths between min and max that add up to exactly `total`. */
function partition(random: () => number, total: number, min: number, max: number): number[] {
  const parts: number[] = [];
  let sum = 0;
  while (sum < total) {
    const p = min + random() * (max - min);
    parts.push(p);
    sum += p;
  }
  if (parts.length > 1 && sum - total > parts[parts.length - 1] / 2) {
    sum -= parts.pop()!;
  }
  return parts.map((p) => (p * total) / sum);
}

function makeTextures(style: StoneStyle): { map: Texture; normalMap: Texture } {
  const random = rng(style.seed);
  const ppm = SIZE / style.meters; // pixels per meter
  const fine = noise(random, 32, 2);
  const broad = noise(random, 256, 16);
  const pits = noise(random, 8, 1);

  // Courses, each with its own run of blocks (joints staggered course to course).
  const courseHeights = partition(random, style.meters, style.course[0], style.course[1]);
  const courseOf = new Int16Array(SIZE);
  const edgeY = new Float32Array(SIZE); // distance to the nearest horizontal joint, px
  let y0 = 0;
  courseHeights.forEach((h, c) => {
    const start = Math.round(y0 * ppm);
    const end = Math.round((y0 + h) * ppm);
    for (let y = start; y < Math.min(end, SIZE); y++) {
      courseOf[y] = c;
      edgeY[y] = Math.min(y - start + 0.5, end - y - 0.5);
    }
    y0 += h;
  });
  const blockOf: Int32Array[] = [];
  const edgeX: Float32Array[] = [];
  const blockSeed: number[] = [];
  courseHeights.forEach(() => {
    const lengths = partition(random, style.meters, style.block[0], style.block[1]);
    const offset = random() * style.meters;
    const bounds: number[] = [];
    let acc = offset;
    for (const l of lengths) {
      bounds.push((acc * ppm) % SIZE);
      acc += l;
    }
    bounds.sort((a, b) => a - b);
    const ids = new Int32Array(SIZE);
    const ex = new Float32Array(SIZE);
    const base = blockSeed.length;
    for (let x = 0; x < SIZE; x++) {
      const px = x + 0.5;
      let k = bounds.length - 1;
      for (let m = 0; m < bounds.length; m++) if (bounds[m] <= px) k = m;
      ids[x] = base + k;
      let d = Infinity;
      for (const b of bounds) {
        const dd = Math.abs(px - b);
        d = Math.min(d, dd, SIZE - dd);
      }
      ex[x] = d;
    }
    for (let m = 0; m < bounds.length; m++) blockSeed.push(random());
    blockOf.push(ids);
    edgeX.push(ex);
  });

  const height = new Float32Array(SIZE * SIZE);
  const color = new Uint8Array(SIZE * SIZE * 4);
  const jw = (style.joint * ppm) / 2;
  const bevel = Math.max(style.bevel * ppm, 1);
  const [sr, sg, sb] = style.color;
  const [jr, jg, jb] = style.jointColor;
  for (let y = 0; y < SIZE; y++) {
    const c = courseOf[y];
    const band = 1 + (c % 2 ? -1 : 1) * style.banding;
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const id = blockOf[c][x];
      const r = blockSeed[id];
      // Joints wander a little so blocks aren't perfectly machined.
      const wobble = (fine[i] - 0.5) * 3 + (pits[i] - 0.5) * 1.5;
      const e = Math.min(edgeX[c][x], edgeY[y]) + wobble;
      const n = fine[i];
      const stain = Math.max(broad[i] - 0.55, 0) * 2.2 * style.stains;
      let R: number, G: number, B: number, h: number;
      if (e < jw) {
        const k = 0.9 + 0.2 * n;
        R = jr * k;
        G = jg * k;
        B = jb * k;
        h = 0.1 + 0.1 * pits[i];
      } else {
        const t = Math.min((e - jw) / bevel, 1);
        const face = Math.sin((t * Math.PI) / 2);
        const tone = (1 + (r - 0.5) * 2 * style.tone) * band;
        const warm = (fract(r * 7.13) - 0.5) * 0.04;
        const k = tone * (0.88 + 0.24 * n) * (1 - stain) * (0.86 + 0.14 * face);
        R = sr * k * (1 + warm);
        G = sg * k;
        B = sb * k * (1 - warm);
        h = 0.55 + 0.45 * face + (pits[i] - 0.5) * 0.18 * style.pitting + (broad[i] - 0.5) * 0.12;
      }
      height[i] = h;
      color[i * 4] = Math.min(R, 1) * 255;
      color[i * 4 + 1] = Math.min(G, 1) * 255;
      color[i * 4 + 2] = Math.min(B, 1) * 255;
      color[i * 4 + 3] = 255;
    }
  }

  // Normal map from the height field (tangent space, +v up the wall).
  const normal = new Uint8Array(SIZE * SIZE * 4);
  const strength = 2.2;
  for (let y = 0; y < SIZE; y++) {
    const yu = ((y + 1) % SIZE) * SIZE;
    const yd = ((y - 1 + SIZE) % SIZE) * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const xl = (x - 1 + SIZE) % SIZE;
      const xr = (x + 1) % SIZE;
      const dx = (height[y * SIZE + xl] - height[y * SIZE + xr]) * strength;
      const dy = (height[yd + x] - height[yu + x]) * strength;
      const l = Math.hypot(dx, dy, 1);
      const o = (y * SIZE + x) * 4;
      normal[o] = (dx / l) * 127.5 + 127.5;
      normal[o + 1] = (dy / l) * 127.5 + 127.5;
      normal[o + 2] = (1 / l) * 127.5 + 127.5;
      normal[o + 3] = 255;
    }
  }

  const tex = (data: Uint8Array, srgb: boolean): Texture => {
    const t = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.repeat.set(1 / style.meters, 1 / style.meters);
    if (srgb) t.colorSpace = SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  return { map: tex(color, true), normalMap: tex(normal, false) };
}

function fract(v: number): number {
  return v - Math.floor(v);
}

const cache = new Map<StoneKind, { map: Texture; normalMap: Texture }>();

/** A floodlit stone material; `scale` shrinks or grows the masonry (e.g. for small domes). */
export function stoneMaterial(kind: StoneKind, opts: { tint?: number; scale?: number; roughness?: number } = {}): MeshStandardMaterial {
  let textures = cache.get(kind);
  if (!textures) cache.set(kind, (textures = makeTextures(STYLES[kind])));
  let { map, normalMap } = textures;
  const scale = opts.scale ?? 1;
  if (scale !== 1) {
    map = map.clone();
    normalMap = normalMap.clone();
    const r = 1 / (STYLES[kind].meters * scale);
    map.repeat.set(r, r);
    normalMap.repeat.set(r, r);
  }
  const material = new MeshStandardMaterial({
    color: opts.tint ?? 0xffffff,
    map,
    normalMap,
    roughness: opts.roughness ?? 0.88,
    metalness: 0,
  });
  addFloodlight(material);
  addWeathering(material); // after addFloodlight: it reads vGlow
  return material;
}

/**
 * Breaks up the tiling: a slow world-space variation in brightness and warmth
 * (patches a few meters to tens of meters across), plus darker grime toward the
 * foot of walls, so a long wall doesn't repeat its 4 m texture tile visibly.
 */
function addWeathering(material: MeshStandardMaterial): void {
  patchMaterial(material, 'stone-weathering', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStoneWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvStoneWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vStoneWorld;
float stoneHash( vec3 p ) {
	p = fract( p * 0.3183099 + 0.1 );
	p *= 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float stoneNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( stoneHash( i ), stoneHash( i + vec3( 1, 0, 0 ) ), f.x ),
	                 mix( stoneHash( i + vec3( 0, 1, 0 ) ), stoneHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
	            mix( mix( stoneHash( i + vec3( 0, 0, 1 ) ), stoneHash( i + vec3( 1, 0, 1 ) ), f.x ),
	                 mix( stoneHash( i + vec3( 0, 1, 1 ) ), stoneHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
{
	vec3 wp = vStoneWorld;
	float big = stoneNoise( wp / 23.0 + 7.1 );
	float mid = stoneNoise( wp / 6.5 + 3.7 );
	float small = stoneNoise( wp / 1.7 );
	float k = 0.84 + 0.2 * big + 0.12 * mid + 0.05 * small;
	// Splash and grime along the foot (vGlow is height above ground, from addFloodlight).
	if ( vGlow >= 0.0 ) k *= 1.0 - 0.14 * ( 1.0 - smoothstep( 0.0, 1.4 + 0.8 * mid, vGlow ) );
	diffuseColor.rgb *= k * mix( vec3( 1.04, 1.0, 0.94 ), vec3( 0.96, 0.99, 1.04 ), big );
}`,
      );
  });
}
