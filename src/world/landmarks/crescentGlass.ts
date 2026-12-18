import type { MeshStandardMaterial } from 'three';
import { patchMaterial } from '../../render/patches';
import type { V2 } from './meshBuilder';

/**
 * Glass that mirrors what is around it, not only the sky: below the skyline
 * it shows the sea on the side facing `sea` (a unit x/z direction) and the
 * plaza and the city inland, so from above or afar the Crescent buildings read
 * as dark blue-gray glass rather than white sheets of sky. Rows of panes sit
 * at slightly different pitches, which bands the reflections floor by floor
 * from far off. On the hotel's disc (`panels`), dark service panels two panes
 * wide are scattered in rings near the rim; `nightLights` dims the lit rooms.
 * Stacks on towerKit's glassMaterial and reads its `facade` attribute (y =
 * meters up from the ground).
 */
export function mirrorSurroundings(material: MeshStandardMaterial, key: string, sea: V2, floor: number, opts: { panels?: { r: number; yc: number; column: number }; nightLights?: number } = {}): void {
  const panels = opts.panels;
  patchMaterial(material, `crescent-mirror-${key}`, (shader) => {
    const f = floor.toFixed(2);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
float cmHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`,
      )
      .replace(
        '#include <alphamap_fragment>',
        /* glsl */ `#include <alphamap_fragment>
	float cmPanel = 0.0;
	${panels ? /* glsl */ `if ( vFacade.z > 0.5 ) {
		float rimD = ${panels.r.toFixed(2)} - length( vec2( vFacade.x * ${panels.column.toFixed(3)}, vFacade.y - ${panels.yc.toFixed(2)} ) );
		vec2 cc = vec2( vFacade.x / 2.0, vFacade.y / ${f} );
		vec2 cw = fwidth( cc );
		float h = cmHash( floor( cc ) + vec2( 13.0, 7.0 ) );
		float ring = step( 2.5, rimD ) * step( rimD, 6.0 ) * step( 0.93, h ) + step( 12.0, rimD ) * step( rimD, 30.0 ) * step( 0.988, h );
		vec2 fc = fract( cc );
		float inCell = step( 0.05, fc.x ) * step( fc.x, 0.95 ) * step( 0.1, fc.y ) * step( fc.y, 0.9 );
		cmPanel = ring * mix( inCell, 0.75, smoothstep( 0.4, 1.0, max( cw.x, cw.y ) ) );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.025, 0.03, 0.035 ), cmPanel );
	}` : ''}`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\n\troughnessFactor = mix( roughnessFactor, 0.6, cmPanel );\n\tmetalnessFactor = mix( metalnessFactor, 0.1, cmPanel );',
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
	{
		float cmFloor = vFacade.y / ${f};
		float cmFar = smoothstep( 0.35, 1.2, fwidth( cmFloor ) );
		float cmTilt = cmHash( vec2( floor( cmFloor ), floor( vFacade.x / 7.0 ) ) ) - 0.5;
		normal = normalize( normal + ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz * cmTilt * 0.06 * ( 1.0 - cmFar ) );
	}`,
      )
      .replace(
        // Lit rooms (glassMaterial's emissive) dimmed by this factor.
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>\n\ttotalEmissiveRadiance *= ${(opts.nightLights ?? 1).toFixed(2)};`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        /* glsl */ `#include <lights_fragment_maps>
	{
		vec3 cmR = inverseTransformDirection( reflect( - geometryViewDir, normal ), viewMatrix );
		float cmL = dot( cmR.xz, cmR.xz );
		vec2 cmD = cmL > 1e-8 ? cmR.xz * inversesqrt( cmL ) : vec2( 0.0, 1.0 );
		float cmSea = smoothstep( -0.25, 0.35, dot( cmD, vec2( ${sea[0].toFixed(4)}, ${sea[1].toFixed(4)} ) ) );
		float cmH = max( vFacade.y, 0.0 );
		float cmSky = mix( ( 26.0 - cmH ) / 320.0, -0.003 - cmH / 2500.0, cmSea );
		float cmE = max( fwidth( cmR.y ), 2e-3 );
		float cmBelow = 1.0 - smoothstep( cmSky - cmE, cmSky + cmE, cmR.y );
		// The ground as bright as sunlit paving and roofs (about 0.3 albedo), the sea a darker copy
		// of the sky; both before the sky-reflection gain applied after this.
		vec3 cmLit = iblIrradiance * RECIPROCAL_PI * 0.3;
		#if NUM_DIR_LIGHTS > 0
			cmLit += directionalLights[ 0 ].color * 0.042;
		#endif
		vec3 cmLand = cmLit * vec3( 1.0, 0.96, 0.88 ) / clamp( 1.0 / max( envMapIntensity, 1e-3 ), 1.0, 3.0 );
		vec3 cmWater = radiance * vec3( 0.2, 0.27, 0.33 );
		radiance = mix( radiance, mix( cmLand, cmWater, cmSea ), cmBelow * ( 1.0 - cmPanel ) );
	}`,
      );
  });
}
