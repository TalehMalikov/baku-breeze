import { MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * Deniz Mall's ground-floor shop glass, as in photos from the promenade: clear
 * glass in slim silver frames (2 m panes, a transom at the mezzanine) through
 * which the shops show, each a lit room behind the glass that shifts as you
 * walk past (interior mapping): a pale stone floor, a white ceiling with rows
 * of downlights, side walls and a back wall of shelves in the shop's own
 * colours. The rooms light themselves (brighter after dark) and the glass
 * itself only reflects, more at a glancing angle, like real glass. Reads the
 * `facade` attribute: x in 2 m columns round the podium, y meters up.
 */
export function shopInteriorMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x050607, roughness: 0.06, metalness: 0 });
  patchMaterial(material, 'deniz-shop-interior', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec4 vFacade;\nvarying vec3 vShopPos;\nvarying vec3 vShopN;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvFacade = facade;\nvShopPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvShopN = normalize( mat3( modelMatrix ) * objectNormal );',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec4 vFacade;
varying vec3 vShopPos;
varying vec3 vShopN;
float shopHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	// Facade coordinates in meters: along the glass, and up from the plinth.
	float sAlong = vFacade.x * 2.0;
	float sUp = vFacade.y;
	// Frames: a slim mullion every 2 m, a transom at the mezzanine (4.15 m), a head and a sill.
	float sW = max( fwidth( sAlong ), 1e-4 );
	float sMull = 1.0 - smoothstep( 0.035, 0.035 + sW * 1.5, abs( fract( sAlong / 2.0 + 0.5 ) - 0.5 ) * 2.0 );
	float sH = max( fwidth( sUp ), 1e-4 );
	float sTran = 1.0 - smoothstep( 0.07, 0.07 + sH * 1.5, abs( sUp - 4.15 ) );
	float sSill = 1.0 - smoothstep( 0.12, 0.12 + sH * 1.5, sUp );
	float sFar = smoothstep( 0.12, 0.5, sW );
	float sFrame = mix( max( max( sMull, sTran ), sSill ), 0.12, sFar );

	// Interior mapping: shops 6 m wide (three panes), two levels 4.15 m high, 8 m deep.
	vec3 sN = normalize( vShopN );
	vec3 sT = normalize( cross( vec3( 0.0, 1.0, 0.0 ), sN ) );
	vec3 sV = normalize( vShopPos - cameraPosition );
	vec3 rd = vec3( dot( sV, sT ), sV.y, max( -dot( sV, sN ), 0.05 ) );
	vec2 cellSize = vec2( 6.0, 4.15 );
	vec2 cellId = floor( vec2( sAlong, sUp ) / cellSize );
	vec3 ro = vec3( fract( vec2( sAlong, sUp ) / cellSize ) * cellSize, 0.0 );
	float sDeep = 8.0;
	float tx = rd.x > 0.0 ? ( cellSize.x - ro.x ) / rd.x : ro.x / max( -rd.x, 1e-4 );
	float ty = rd.y > 0.0 ? ( cellSize.y - ro.y ) / rd.y : ro.y / max( -rd.y, 1e-4 );
	float tz = sDeep / rd.z;
	float t = min( min( tx, ty ), tz );
	vec3 hit = ro + rd * t;
	float shop = shopHash( vec2( cellId.x, 3.7 ) );
	float shop2 = shopHash( vec2( cellId.x, 9.1 ) );
	// The shop's colours: warm timber, white, black, or a brand colour.
	vec3 brand = shop < 0.25 ? vec3( 0.55, 0.38, 0.24 ) : shop < 0.5 ? vec3( 0.8, 0.78, 0.74 ) : shop < 0.7 ? vec3( 0.12, 0.12, 0.13 ) : mix( vec3( 0.65, 0.18, 0.16 ), vec3( 0.2, 0.32, 0.55 ), step( 0.85, shop ) );
	vec3 room;
	float depthDim = 1.0 - 0.55 * clamp( hit.z / sDeep, 0.0, 1.0 );
	if ( t == tz ) {
		// Back wall: shelves of goods in bands, a lit sign band near the top.
		float shelf = fract( hit.y / 0.45 );
		float goods = shopHash( floor( vec2( hit.x / 0.35, hit.y / 0.45 ) ) + cellId * 17.0 );
		room = mix( brand, mix( vec3( 0.75, 0.62, 0.5 ), vec3( 0.4, 0.45, 0.55 ), goods ), step( 0.25, shelf ) * 0.6 );
		room *= hit.y > cellSize.y - 0.9 ? 1.6 : 0.85;
	} else if ( t == ty ) {
		if ( rd.y > 0.0 ) {
			// Ceiling: white, with rows of downlights.
			vec2 dl = fract( vec2( hit.x / 1.5, hit.z / 1.6 ) ) - 0.5;
			room = vec3( 0.85, 0.84, 0.8 ) + vec3( 3.0, 2.7, 2.2 ) * ( 1.0 - smoothstep( 0.05, 0.12, length( dl ) ) );
		} else {
			// Floor: polished pale stone in large tiles, brighter under the lights.
			vec2 tl = abs( fract( vec2( hit.x, hit.z ) / 1.2 ) - 0.5 );
			room = vec3( 0.7, 0.67, 0.62 ) * ( 0.9 + 0.1 * step( 0.47, max( tl.x, tl.y ) ) );
		}
	} else {
		// Side walls between the shops: pale, with shelving.
		room = mix( vec3( 0.55, 0.53, 0.5 ), brand, 0.5 * step( 0.3, fract( hit.y / 0.5 ) ) );
	}
	room *= depthDim * ( 0.8 + 0.4 * shop2 );
	// The odd shop shut or dim.
	room *= shop2 < 0.12 ? 0.25 : 1.0;
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.74, 0.76, 0.77 ), sFrame );
	float sGlass = 1.0 - sFrame;
	vec3 sRoom = mix( room, vec3( 0.75, 0.68, 0.58 ), sFar ) * sGlass;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor, 0.45, sFrame );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = mix( metalnessFactor, 0.6, sFrame );')
      .replace(
        '#include <emissivemap_fragment>',
        // The shops are lit from inside: dimmer than the sunlit street by day, glowing warm at night.
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += sRoom * mix( 0.2, 0.5, clamp( cityLights, 0.0, 1.0 ) ) * vec3( 1.0, 0.95, 0.86 );',
      );
  });
  return material;
}
