import { DoubleSide, Float32BufferAttribute, MeshStandardMaterial, type BufferGeometry, type Color } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { patchLeafCards } from '../treeCrowns';
import { firTexture } from './firTexture';

/*
 * The New Year trees' materials, made once at startup (warmUp.ts compiles them
 * with the rest of the scene): the fir boughs, and one vertex-colored material
 * for everything hung on and round the trees (baubles, beads, the star, gift
 * boxes, the fence, cloth), whose `shine` attribute runs from matte cloth (0)
 * to polished metal (1) and whose `lit` attribute makes a part glow after dark.
 */

let fir: MeshStandardMaterial | null = null;

/**
 * The boughs: alpha-tested needles with the city trees' leaf shading (sun
 * through the needles, alpha kept in the mipmaps, edge-on cards faded). After
 * dark the needles catch the warm light of the bulbs strung over them, and
 * the uplights at the foot wash the lower tiers.
 */
export function firMaterial(): MeshStandardMaterial {
  if (fir) return fir;
  const m = new MeshStandardMaterial({ map: firTexture(), alphaTest: 0.5, side: DoubleSide, vertexColors: true, roughness: 0.82, metalness: 0, envMapIntensity: 0.6 });
  patchLeafCards(m);
  patchMaterial(m, 'ny-fir-night', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFirLocal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFirLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec3 vFirLocal;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 ) {
	float night = cityLights / 0.7;
	// The bulbs' warm light on the needles round them (patchy, as the strings lie), and the
	// floodlights at the foot, strongest on the lowest tiers.
	float firPatch = 0.6 + 0.4 * sin( vFirLocal.x * 3.1 + vFirLocal.y * 2.3 ) * sin( vFirLocal.z * 2.7 - vFirLocal.y * 1.7 );
	float flood = exp( - max( vFirLocal.y, 0.0 ) / 6.5 );
	totalEmissiveRadiance += diffuseColor.rgb * ( vec3( 1.0, 0.7, 0.42 ) * ( 0.14 * firPatch ) + vec3( 1.0, 0.86, 0.68 ) * ( 0.3 * flood ) ) * night;
}`,
      );
  });
  fir = m;
  return m;
}

let decor: MeshStandardMaterial | null = null;

/** Baubles, beads, the star, gift boxes, fence and cloth: shine 0 (cloth) to 1 (polished metal); lit parts glow after dark. */
export function decorMaterial(): MeshStandardMaterial {
  if (decor) return decor;
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 1.25 });
  patchMaterial(m, 'ny-decor', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float shine;\nattribute float lit;\nvarying float vShine;\nvarying float vLit;\nvarying float vBoards;\nvarying vec3 vBoardAt;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvBoards = step( 1.5, shine );\nvShine = shine - 2.0 * vBoards;\nvLit = lit;\nvBoardAt = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vShine;\nvarying float vLit;\nvarying float vBoards;\nvarying vec3 vBoardAt;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
if ( vBoards > 0.5 ) {
	// Painted boards: planks 14 cm high, a dark groove between them, each plank its own tone.
	float yy = vBoardAt.y / 0.14;
	float g = fract( yy );
	float groove = smoothstep( 0.0, 0.07, g ) * smoothstep( 1.0, 0.93, g );
	float run = floor( ( vBoardAt.x + vBoardAt.z ) / 2.4 );
	float tone = 0.9 + 0.16 * fract( sin( floor( yy ) * 12.9898 + run * 78.233 ) * 43758.5453 );
	float shade = tone * mix( 0.5, 1.0, groove );
	diffuseColor.rgb *= mix( shade, 0.93, smoothstep( 0.35, 0.9, fwidth( yy ) ) );
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( 0.85, 0.16, vShine );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = smoothstep( 0.45, 0.85, vShine );')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 ) {
	float night = cityLights / 0.7;
	// The glow from the lit tree round everything near it, and parts lit from within.
	totalEmissiveRadiance += diffuseColor.rgb * ( 0.17 + vLit * 2.2 ) * night;
}`,
      );
  });
  decor = m;
  return m;
}

/** A part for the decor material: colored, with its shine and glow (uvs dropped so all parts merge). */
export function decorPart(g: BufferGeometry, color: Color, shine: number, lit: number): BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const n = geo.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([color.r, color.g, color.b], i * 3);
  geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geo.setAttribute('shine', new Float32BufferAttribute(new Float32Array(n).fill(shine), 1));
  geo.setAttribute('lit', new Float32BufferAttribute(new Float32Array(n).fill(lit), 1));
  return geo;
}
