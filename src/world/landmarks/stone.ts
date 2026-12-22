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
import { takePixels } from '../pretextures';
import { STONE_SIZE as SIZE, STYLES, stonePixels, type StoneKind } from './stonePixels';

export type { StoneKind } from './stonePixels';

/**
 * Stone masonry textures drawn in code (stonePixels.ts): courses of cut blocks
 * with mortar joints, per-block color and wear, and a normal map from the same
 * height field. Textures tile seamlessly; UVs are in meters.
 */
function makeTextures(kind: StoneKind): { map: Texture; normalMap: Texture } {
  const style = STYLES[kind];
  // Drawn by a worker while the page loaded, or here.
  const { color, normal } = takePixels('stone', kind) ?? stonePixels(kind);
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

const cache = new Map<StoneKind, { map: Texture; normalMap: Texture }>();

/** A floodlit stone material; `scale` shrinks or grows the masonry (e.g. for small domes). */
export function stoneMaterial(kind: StoneKind, opts: { tint?: number; scale?: number; roughness?: number } = {}): MeshStandardMaterial {
  let textures = cache.get(kind);
  if (!textures) cache.set(kind, (textures = makeTextures(kind)));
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
