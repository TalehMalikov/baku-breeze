import { MeshStandardMaterial, Vector4 } from 'three';
import { addLampLight } from '../../render/lampLight';
import { addFloodlight, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * The Azneft underpass's pavilion and stairwells, drawn in code from photos:
 * the pavilion's warm yellow-cream limestone in big ashlar blocks, the
 * polished marbles of its stairwell and passage (white veined with gray, the
 * pinkish beige of the open stairwells across the road, cream treads and
 * floor), the gilded soffit under the glass dome, the dome's glass (silvery
 * gray outside, milky inside, on dark ribs), lantern glass, stainless steel,
 * black rubber and the escalators' grooved steps, and the lit passage below.
 *
 * One material draws all of it (one draw call): what a surface is comes from
 * the `tag` attribute (MeshBuilder.tag), x the kind (AZ) and y..w its
 * settings. UVs are meters unless said otherwise.
 */

/** Surface kinds, the tag's x. */
export const AZ = {
  stone: 0, // (course, block, light): limestone; ashlar joints every `course` m up and `block` m along (0: none)
  marble: 1, // (tone, slab, light): tone 0 white veined with gray, 1 pinkish beige banded, 2 cream; slab joints every `slab` m (0: none)
  gold: 2, // (panel, 0, light): gilded metal in panels `panel` m wide
  dome: 3, // (side): the dome's glass, 0 outside, 1 inside; uv.x the rib count round (ribs at whole numbers), uv.y meters from the axis
  dark: 4, // deep shadow
  lamp: 5, // (strength): lantern glass and lamps, lit after dark
  steel: 6, // stainless steel
  rubber: 7, // (grooved): black rubber (handrails), or 1 the escalators' grooved aluminium steps
  passage: 8, // (tone): the lit passage underground, fading with uv.x (meters in from its mouth); tone 0 marble walls, 0.5 floor, 1 ceiling
  glass: 9, // the escalators' glass balustrades (dark, glossy)
} as const;

/** Lit by the pavilion's own lamps after dark (the tag's w on stone, marble and gold). */
export const INSIDE = 1;

/** Places under a roof, where no snow falls: (x, z, radius, top height); radius 0 for none. */
export const azneftShelter = { value: [new Vector4(0, 0, 0, 0), new Vector4(0, 0, 0, 0)] };

const GLSL = /* glsl */ `
uniform vec4 azShelter[ 2 ];
varying vec4 vAzTag;
varying vec2 vAzUv;
varying vec3 vAzW;
float azHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float azNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	float a = azHash( i.xy + i.z * 17.0 );
	float b = azHash( i.xy + vec2( 1.0, 0.0 ) + i.z * 17.0 );
	float c = azHash( i.xy + vec2( 0.0, 1.0 ) + i.z * 17.0 );
	float d = azHash( i.xy + vec2( 1.0, 1.0 ) + i.z * 17.0 );
	float e = azHash( i.xy + ( i.z + 1.0 ) * 17.0 );
	float g = azHash( i.xy + vec2( 1.0, 0.0 ) + ( i.z + 1.0 ) * 17.0 );
	float h = azHash( i.xy + vec2( 0.0, 1.0 ) + ( i.z + 1.0 ) * 17.0 );
	float k = azHash( i.xy + vec2( 1.0, 1.0 ) + ( i.z + 1.0 ) * 17.0 );
	return mix( mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y ), mix( mix( e, g, f.x ), mix( h, k, f.x ), f.y ), f.z );
}
float azFbm( vec3 p ) {
	return azNoise( p ) * 0.5 + azNoise( p * 2.03 + 1.7 ) * 0.3 + azNoise( p * 4.11 + 3.1 ) * 0.2;
}
/** A line of width w (meters) at x == 0 of a coordinate x, antialiased by fw. */
float azLine( float x, float w, float fw ) {
	return 1.0 - smoothstep( w, w + fw * 1.5, abs( x ) );
}
/** Veins in marble round world point p: thin wandering lines (0..1). */
float azVeins( vec3 p, float sharp ) {
	float n = azFbm( p * 1.1 );
	float v = abs( sin( ( p.x * 0.7 + p.y * 1.2 + p.z * 0.5 + n * 3.2 ) * 3.3 ) );
	float fine = abs( sin( ( p.x * 1.9 - p.y * 0.8 + p.z * 1.6 + azFbm( p * 3.1 + 5.0 ) * 2.6 ) * 6.1 ) );
	// Veins fade in and out along their length, as in real stone.
	float along = smoothstep( 0.35, 0.7, azNoise( p * 0.9 + 11.0 ) );
	return along * max( 1.0 - smoothstep( 0.0, sharp, v ), 0.45 * ( 1.0 - smoothstep( 0.0, sharp * 0.7, fine ) ) );
}
#define SNOW_SHELTER azSheltered
`;

let shared: MeshStandardMaterial | null = null;

/** The pavilion's material, made once (at startup, so the warm-up prepares it). */
export function azneftMaterial(): MeshStandardMaterial {
  if (shared) return shared;
  const m = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  m.name = 'azneft-pavilion';
  // Floodlit from below after dark, as Baku lights its stone.
  addFloodlight(m, 0.3, 4);
  patchMaterial(m, 'azneft-pavilion', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.azShelter = azneftShelter;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vAzTag;\nvarying vec2 vAzUv;\nvarying vec3 vAzW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAzTag = tag;\nvAzUv = uv;\nvAzW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
	float azKind = floor( vAzTag.x + 0.5 );
	vec2 azFw = max( fwidth( vAzUv ), vec2( 1e-4 ) );
	// Fine detail (joints, grooves) fades out where it gets smaller than a pixel or two.
	float azNear = 1.0 - smoothstep( 0.02, 0.07, max( azFw.x, azFw.y ) );
	float azRough = 0.8;
	float azMetal = 0.0;
	vec3 azGlow = vec3( 0.0 ); // emitted after dark
	vec3 azAlways = vec3( 0.0 ); // emitted day and night (the passage's lights)
	float azShade = 1.0; // the share of the sun and sky that reaches it (the passage's dark)
	float azLight = 0.0; // lit by the pavilion's own lamps after dark
	float azBig = azNoise( vAzW / 7.0 + 2.3 );
	// 1 once twilight is over (cityLights peaks at the windows' brightness, 0.7: render/lighting.ts).
	float azNight = clamp( cityLights / 0.7, 0.0, 1.0 );
	if ( azKind == ${AZ.stone}.0 ) {
		// Absheron limestone, a warm yellow cream, in big sawn blocks with fine joints.
		vec3 cream = vec3( 0.66, 0.5, 0.27 );
		float course = vAzTag.y;
		float block = vAzTag.z;
		float tone = 0.0;
		float joint = 0.0;
		if ( course > 0.01 ) {
			float row = floor( vAzUv.y / course + 0.001 );
			float cy = ( fract( vAzUv.y / course + 0.001 ) - 0.5 ) * course;
			joint = azLine( abs( cy ) - course * 0.5, 0.004, azFw.y );
			if ( block > 0.01 ) {
				float shift = mod( row, 2.0 ) * 0.5 * block;
				float col = floor( ( vAzUv.x + shift ) / block );
				float cx = ( fract( ( vAzUv.x + shift ) / block ) - 0.5 ) * block;
				joint = max( joint, azLine( abs( cx ) - block * 0.5, 0.004, azFw.x ) );
				tone = azHash( vec2( row * 3.1, col * 1.7 ) ) - 0.5;
			} else {
				tone = azHash( vec2( row * 3.1, 0.7 ) ) - 0.5;
			}
		}
		float n = azNoise( vAzW * 3.1 ) * 0.6 + azNoise( vAzW * 13.0 ) * 0.4;
		diffuseColor.rgb = cream * ( 0.92 + 0.12 * n + 0.07 * tone ) * ( 0.94 + 0.12 * azBig );
		diffuseColor.rgb *= 1.0 - 0.32 * joint * azNear;
		azRough = 0.78;
		azLight = vAzTag.w;
	} else if ( azKind == ${AZ.marble}.0 ) {
		float tone = vAzTag.y;
		float slab = vAzTag.z;
		vec3 p = vAzW;
		float seam = 0.0;
		if ( slab > 0.01 ) {
			// Slabs twice as wide as tall, each cut from a different part of the block.
			vec2 cell = floor( vAzUv / vec2( slab, slab * 0.5 ) );
			vec2 f = ( fract( vAzUv / vec2( slab, slab * 0.5 ) ) - 0.5 ) * vec2( slab, slab * 0.5 );
			seam = max( azLine( abs( f.x ) - slab * 0.5, 0.0015, azFw.x ), azLine( abs( f.y ) - slab * 0.25, 0.0015, azFw.y ) );
			p += vec3( azHash( cell ) * 31.0, azHash( cell + 7.3 ) * 17.0, 0.0 );
		}
		if ( tone < 0.5 ) {
			// White marble veined with gray (the passage, the pavilion's stairwell).
			float v = azVeins( p, 0.05 );
			float cloud = azFbm( p * 0.35 );
			diffuseColor.rgb = mix( vec3( 0.72, 0.71, 0.68 ) * ( 0.93 + 0.1 * cloud ), vec3( 0.42, 0.42, 0.43 ), v * 0.5 );
			azRough = 0.2;
		} else if ( tone < 1.5 ) {
			// Pinkish beige, in streaky bands along the slab (the open stairwells' walls).
			float band = azFbm( vec3( p.x * 0.25 + p.z * 0.25, p.y * 4.0, 0.0 ) + azFbm( p * 0.6 ) * 1.5 );
			float streak = smoothstep( 0.45, 0.75, azFbm( vec3( ( p.x + p.z ) * 0.9, p.y * 11.0, 3.0 ) ) );
			diffuseColor.rgb = mix( vec3( 0.68, 0.57, 0.5 ), vec3( 0.5, 0.36, 0.3 ), band * 0.55 + streak * 0.3 );
			azRough = 0.3;
		} else {
			// Cream, softly clouded (floors and treads).
			float cloud = azFbm( p * 0.9 );
			float v = azVeins( p * 0.7 + 4.0, 0.05 );
			diffuseColor.rgb = vec3( 0.68, 0.6, 0.45 ) * ( 0.9 + 0.16 * cloud ) * ( 1.0 - 0.18 * v );
			azRough = 0.3;
		}
		diffuseColor.rgb *= 1.0 - 0.45 * seam * azNear;
		azLight = vAzTag.w;
	} else if ( azKind == ${AZ.gold}.0 ) {
		// Gilded panels with dark seams between them, each a touch different.
		float w = max( vAzTag.y, 0.1 );
		float cell = floor( vAzUv.x / w );
		float f = ( fract( vAzUv.x / w ) - 0.5 ) * w;
		float seam = azLine( abs( f ) - w * 0.5, 0.006, azFw.x );
		diffuseColor.rgb = vec3( 0.92, 0.62, 0.2 ) * ( 0.92 + 0.12 * azHash( vec2( cell, 3.0 ) ) ) * ( 1.0 - 0.6 * seam * azNear );
		azRough = 0.32;
		azMetal = 0.75;
		azLight = vAzTag.w;
	} else if ( azKind == ${AZ.dome}.0 ) {
		// Glass between dark radial ribs, a ring of them part way up, a cap at the top.
		float r = max( vAzUv.y, 0.05 );
		float ribs = fract( vAzUv.x + 0.5 ) - 0.5;
		float ribW = 0.018 * ${(48 / (2 * Math.PI)).toFixed(4)} / r; // 18 mm either side, in rib units (48 round)
		float rib = azLine( ribs, ribW, azFw.x );
		rib = max( rib, azLine( r - 2.6, 0.02, azFw.y ) );
		rib = max( rib, 1.0 - smoothstep( 0.42, 0.46, r ) );
		if ( vAzTag.y < 0.5 ) {
			// Outside: silvery gray, glossy, the sky in it.
			diffuseColor.rgb = mix( vec3( 0.34, 0.37, 0.39 ), vec3( 0.2, 0.21, 0.22 ), rib );
			azRough = mix( 0.1, 0.35, rib );
			azMetal = mix( 0.55, 0.7, rib );
		} else {
			// Inside: pale glass, the sky's light through it by day, warm with the lamps after dark.
			diffuseColor.rgb = mix( vec3( 0.7, 0.74, 0.77 ), vec3( 0.12, 0.12, 0.12 ), rib );
			azRough = 0.4;
			azAlways = vec3( 0.6, 0.68, 0.78 ) * ( 1.0 - rib ) * ( 1.0 - azNight ) * 0.9;
			azGlow = vec3( 1.0, 0.74, 0.46 ) * ( 1.0 - rib ) * 0.1;
		}
	} else if ( azKind == ${AZ.dark}.0 ) {
		diffuseColor.rgb = vec3( 0.012 );
		azRough = 1.0;
	} else if ( azKind == ${AZ.lamp}.0 ) {
		diffuseColor.rgb = vec3( 0.8, 0.78, 0.7 );
		azRough = 0.2;
		azGlow = vec3( 1.0, 0.78, 0.5 ) * 2.2 * max( vAzTag.y, 0.05 );
	} else if ( azKind == ${AZ.steel}.0 ) {
		// Brushed: a soft sheen, not a mirror of the sky.
		diffuseColor.rgb = vec3( 0.56, 0.56, 0.55 );
		azRough = 0.42;
		azMetal = 0.55;
	} else if ( azKind == ${AZ.rubber}.0 ) {
		if ( vAzTag.y > 0.5 ) {
			// Grooved aluminium steps (grooves across the tread, uv.x across), dark with grime.
			float g = azLine( fract( vAzUv.x / 0.009 + 0.5 ) - 0.5, 0.2, azFw.x / 0.009 );
			diffuseColor.rgb = vec3( 0.1, 0.1, 0.105 ) * mix( 1.0, 0.45, g * azNear );
			azRough = 0.45;
			azMetal = 0.6;
		} else {
			diffuseColor.rgb = vec3( 0.018 );
			azRough = 0.42;
		}
	} else if ( azKind == ${AZ.passage}.0 ) {
		// Lit from its own ceiling lights, daylight reaching only the first meters in.
		float depth = max( vAzUv.x, 0.0 );
		float fall = exp( - depth / 6.0 );
		float tone = vAzTag.y;
		vec3 c;
		if ( tone < 0.25 ) {
			float v = azVeins( vAzW, 0.05 );
			c = mix( vec3( 0.72, 0.71, 0.68 ), vec3( 0.42, 0.42, 0.43 ), v * 0.5 );
			azRough = 0.15;
		} else if ( tone < 0.75 ) {
			float cloud = azFbm( vAzW * 0.9 );
			c = vec3( 0.62, 0.58, 0.5 ) * ( 0.88 + 0.2 * cloud );
			azRough = 0.18;
		} else {
			c = vec3( 0.78, 0.77, 0.74 );
			azRough = 0.7;
		}
		diffuseColor.rgb = c;
		azShade = 0.04 + 0.96 * fall * fall;
		azAlways = c * vec3( 1.0, 0.86, 0.68 ) * 0.28 * ( 0.08 + 0.92 * exp( - depth / 9.0 ) );
	} else if ( azKind == ${AZ.glass}.0 ) {
		// Seen through: the steel and the steps beyond, a green tinge at the edges.
		diffuseColor.rgb = vec3( 0.36, 0.4, 0.39 );
		azRough = 0.08;
		azMetal = 0.2;
	}
	// No snow under the pavilion's dome, nor underground.
	float azSheltered = azKind == ${AZ.passage}.0 ? 1.0 : 0.0;
	for ( int i = 0; i < 2; i++ ) {
		vec4 s = azShelter[ i ];
		if ( s.z > 0.0 && vAzW.y < s.w && distance( vAzW.xz, s.xy ) < s.z ) azSheltered = 1.0;
	}
	if ( azKind == ${AZ.dome}.0 && vAzTag.y < 0.5 ) azSheltered = 0.0;`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = azRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = azMetal;')
      .replace(
        '#include <aomap_fragment>',
        '#include <aomap_fragment>\n\treflectedLight.directDiffuse *= azShade;\n\treflectedLight.directSpecular *= azShade;\n\treflectedLight.indirectDiffuse *= azShade;\n\treflectedLight.indirectSpecular *= azShade;\n\t// Under the dome the polished stone and steel mirror the arcade and the glass, not the open sky.\n\tif ( azSheltered > 0.5 && azKind != ' + AZ.dome + '.0 ) { reflectedLight.indirectSpecular *= 0.35; reflectedLight.indirectDiffuse *= vec3( 1.0, 0.86, 0.68 ); }',
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	totalEmissiveRadiance += azAlways;
	if ( cityLights > 0.0 ) {
		totalEmissiveRadiance += azGlow * cityLights;
		// The lanterns and the chandelier light the arcade, the floor and the stairwell warm.
		totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.7, 0.4 ) * 0.42 * azLight * cityLights;
	}`,
      );
  });
  // The street lamps (and the pavilion's lanterns, baked in with them) light it too.
  addLampLight(m, { height: 'vGlow < -1.5 ? -vGlow : max( vGlow, 0.0 )', strength: 0.8 });
  shared = m;
  return m;
}
