import { ShapeUtils, Vector2, type MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import type { DrapeBuilder } from '../drape';
import { siteUniforms } from './crescentSite';
import { ringArea, type V2 } from './meshBuilder';
import { C, U } from './sahilLayout';

/** Turns a ring counterclockwise in x/z (the outward-facing order). */
export const ccw = (ring: V2[]): V2[] => (ringArea(ring) < 0 ? ring.slice().reverse() : ring);

/** Triangles filling a ring (counterclockwise) into a drape. */
export function fill(builder: DrapeBuilder, ring: V2[]): void {
  const contour = ring.map(([x, z]) => new Vector2(x, z));
  for (const [a, b, c] of ShapeUtils.triangulateShape(contour, [])) builder.triangle(contour[a].x, contour[a].y, contour[b].x, contour[b].y, contour[c].x, contour[c].y);
}

/** GLSL: the garden's local frame (a along the axis, b across it) of a world x/z point. */
export const GARDEN_FRAME = /* glsl */ `
vec2 gardenLocal( vec2 xz ) {
	vec2 rel = xz - vec2( ${C[0].toFixed(3)}, ${C[1].toFixed(3)} );
	vec2 u = vec2( ${U[0].toFixed(6)}, ${U[1].toFixed(6)} );
	return vec2( dot( rel, u ), dot( rel, vec2( - u.y, u.x ) ) );
}`;

/**
 * Patches one of the garden's materials with each fragment's world position
 * (vGardenWorld), a hash, the city's lights and the site's clock, and GLSL
 * spliced in at the color, roughness, normal, emissive and light stages.
 */
export function withWorld(material: MeshStandardMaterial, key: string, parts: { common?: string; color?: string; roughness?: string; normal?: string; emissive?: string; lights?: string }): void {
  patchMaterial(material, `sahil-garden-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.siteTime = siteUniforms.siteTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGardenWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGardenWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
uniform float siteTime;
varying vec3 vGardenWorld;
float gHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float gNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( gHash( i ), gHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( gHash( i + vec2( 0.0, 1.0 ) ), gHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}
${GARDEN_FRAME}
${parts.common ?? ''}`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${parts.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${parts.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${parts.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nif ( cityLights > 0.0 ) {\n${parts.emissive ?? ''}\n}`)
      .replace('#include <lights_fragment_end>', `${parts.lights ?? ''}\n#include <lights_fragment_end>`);
  });
}
