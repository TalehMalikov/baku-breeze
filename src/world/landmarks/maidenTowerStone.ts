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
import { MAIDEN_H as H, MAIDEN_W as W, maidenPixels, type MaidenKind } from './maidenStonePixels';

export { PERIOD_M, TILE_COURSES, TILE_METERS } from './maidenStonePixels';

/**
 * The Maiden Tower's masonry (maidenStonePixels.ts draws it): long courses of
 * small, weathered yellow-ochre limestone blocks with dark, eroded joints,
 * every other row set back, laid out by period (see maidenStonePixels.ts).
 */
function makeTextures(kind: MaidenKind): { map: Texture; normalMap: Texture } {
  // Drawn by a worker while the page loaded, or here.
  const { color, normal } = takePixels('maiden', kind) ?? maidenPixels(kind);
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

const cache = new Map<MaidenKind, { map: Texture; normalMap: Texture }>();

/**
 * The tower's stone: the course texture, floodlit warm from below at night all
 * the way up (the tower is lit evenly to its parapet), with slow world-space
 * weathering (rain streaks running down, darker patches, grime at the foot).
 */
export function maidenStoneMaterial(opts: { tint?: number; roughness?: number; ashlar?: boolean } = {}): MeshStandardMaterial {
  const kind: MaidenKind = opts.ashlar ? 'ashlar' : 'ribbed';
  let textures = cache.get(kind);
  if (!textures) cache.set(kind, (textures = makeTextures(kind)));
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
