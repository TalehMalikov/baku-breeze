import { MeshStandardMaterial } from 'three';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';
import { mirrorSurroundings } from './crescentGlass';
import type { V2 } from './meshBuilder';
import { glassMaterial } from './towerKit';

/**
 * Deniz Mall's materials: the white petal shells (their undersides lit warm
 * white after dark), blue-green curtain glass lit from within like a mall at
 * night, the copper of the bud, its silver lattice, and the dark podium.
 */

/** Smooth white shells with faint panel joints near the camera; their undersides glow after dark. */
export function shellMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xf3f1eb, roughness: 0.3, metalness: 0 });
  patchMaterial(material, 'deniz-shell', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vShellUp;\nvarying float vShellY;\nvarying vec2 vShellUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShellY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;\nvShellUp = normalize( mat3( modelMatrix ) * objectNormal ).y;\nvShellUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vShellUp;\nvarying float vShellY;\nvarying vec2 vShellUv;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	{
		// Cladding panels about 2.4 m across and 3 m along the petal.
		vec2 sg = vShellUv / vec2( 2.4, 3.0 );
		vec2 sw = max( fwidth( sg ), vec2( 1e-4 ) );
		vec2 sf = abs( fract( sg ) - 0.5 );
		float seam = max( 1.0 - smoothstep( 0.0, 0.004 + sw.x * 1.5, 0.5 - sf.x ), 1.0 - smoothstep( 0.0, 0.004 + sw.y * 1.5, 0.5 - sf.y ) );
		float sFar = smoothstep( 0.08, 0.3, max( sw.x, sw.y ) );
		diffuseColor.rgb *= 1.0 - 0.035 * seam * ( 1.0 - sFar );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		// Undersides lit warm white from below; walls (the piers) catch some of it.
		// The glow fades toward the petal tips (high up) so they do not blow out.
		float tipFade = 1.0 - 0.7 * smoothstep( 14.0, 46.0, vShellY );
		float under = smoothstep( 0.05, -0.55, vShellUp );
		float side = 1.0 - smoothstep( 0.2, 0.6, abs( vShellUp ) );
		// Floodlights on the bud wash the petals' tops, brightest near the middle (vShellUv.y is the
		// distance from it on the petals), fading out toward the tips.
		float top = smoothstep( 0.2, 0.6, vShellUp ) * mix( 0.2, 0.035, smoothstep( 16.0, 84.0, vShellUv.y ) );
		totalEmissiveRadiance += vec3( 1.0, 0.9, 0.76 ) * ( ( 0.32 * under + 0.07 * side + 0.006 ) * tipFade + top ) * cityLights;
	}`,
      );
  });
  return material;
}

/** Warm grey-brown metal panels of the podium's fascia, as in photos. */
export function podiumMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x6f6a63, roughness: 0.5, metalness: 0.2 });
}

/** The podium's roof terrace: gray paving. */
export function roofMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x6b6d70, roughness: 0.85, metalness: 0 });
}

export function darkMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x202327, roughness: 0.6, metalness: 0.2 });
}

/** Pale stone for the steps and the podium's coping. */
export function stoneTrimMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0xc9c5bc, roughness: 0.7, metalness: 0 });
}

/** Copper cladding in fine vertical louvers with panel joints; floodlit orange-pink after dark. */
export function copperMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xbd6f55, roughness: 0.4, metalness: 0.38 });
  patchMaterial(material, 'deniz-copper', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCopperUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCopperUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying vec2 vCopperUv;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 cg = vCopperUv / vec2( 0.9, 3.2 );
	vec2 cw = max( fwidth( cg ), vec2( 1e-4 ) );
	float cFar = smoothstep( 0.35, 0.9, cw.x );
	// Each louver a folded strip: lit on one side of its fold, shaded on the other.
	float cx = fract( cg.x );
	float fold = mix( smoothstep( 0.0, 0.5, cx ) * ( 1.0 - smoothstep( 0.5, 1.0, cx ) ), 0.5, smoothstep( 0.15, 0.5, cw.x ) );
	float joint = 1.0 - smoothstep( 0.03, 0.03 + cw.y * 1.5, 0.5 - abs( fract( cg.y ) - 0.5 ) );
	vec2 cId = floor( vec2( vCopperUv.x / 2.7, cg.y ) );
	float cPanel = fract( sin( dot( cId, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
	diffuseColor.rgb *= mix( 0.8 + 0.3 * fold - 0.25 * joint, 0.93, cFar ) * ( 0.92 + 0.16 * cPanel );`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		// Floodlit warm white, so the copper glows salmon-pink as in night photos rather than flaming orange.
		vec3 cLit = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ), 0.15 );
		totalEmissiveRadiance += cLit * vec3( 1.0, 0.84, 0.74 ) * 0.2 * cityLights;
	}`,
      );
  });
  return material;
}

/** Brushed steel of the bud's lattice ribs and lantern. */
export function latticeMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0x9ca2a8, roughness: 0.36, metalness: 0.75 });
  patchMaterial(material, 'deniz-lattice', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( 1.0, 0.88, 0.72 ) * 0.025 * cityLights;');
  });
  addSkyReflection(material, 0.8);
  return material;
}

/**
 * Curtain glass (towerKit's, mirroring the sea and the city like the
 * Crescent's) lit from within after dark: warm light behind every pane,
 * darker where the floor slabs cross, the shops each a little different.
 */
export function mallGlass(
  key: string,
  o: { tint: number; floor: number; slab: number; level: number; sea?: V2; band?: number; mullion?: number; frame?: [number, number, number]; metalness?: number; canopy?: boolean; diagrid?: boolean },
): MeshStandardMaterial {
  const material = glassMaterial({ tint: o.tint, floor: o.floor, occupancy: 1, warmth: 0.9, frame: o.frame ?? [0.42, 0.47, 0.48], band: o.band ?? 0.07, mullion: o.mullion ?? 0.03 });
  if (o.metalness !== undefined) material.metalness = o.metalness;
  if (o.sea) mirrorSurroundings(material, `deniz-${key}`, o.sea, o.slab);
  if (o.diagrid) {
    // The bud's steel cage: a diamond grid of silver tubes over the glass, closing up toward the top.
    patchMaterial(material, `deniz-diagrid-${key}`, (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        /* glsl */ `{
		vec2 ddS = vec2( vFacade.x + vFacade.y / 2.4, vFacade.x - vFacade.y / 2.4 );
		vec2 ddW = max( fwidth( ddS ), vec2( 1e-4 ) );
		vec2 ddF = 0.5 - abs( fract( ddS ) - 0.5 );
		float ddFar = smoothstep( 0.2, 0.6, max( ddW.x, ddW.y ) );
		float ddL = max( 1.0 - smoothstep( 0.022, 0.022 + ddW.x * 1.5, ddF.x ), 1.0 - smoothstep( 0.022, 0.022 + ddW.y * 1.5, ddF.y ) );
		ddL = mix( ddL, 0.1, ddFar );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.56, 0.59, 0.62 ), ddL );
		gFrame = max( gFrame, ddL );
	}
#include <alphamap_fragment>`,
      );
    });
  }
  if (o.canopy) {
    // Under the petals the glass mirrors the sky darker and greener (the petals shade part of it),
    // and its thin mullions show much fainter than the transoms.
    patchMaterial(material, `deniz-canopy-${key}`, (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <alphamap_fragment>',
        /* glsl */ `{
		float dcM = gMull * ( 1.0 - gBand ) * ( 1.0 - gFar ) * 0.75;
		diffuseColor.rgb = mix( diffuseColor.rgb, diffuse * mix( 1.0, 0.93 + 0.14 * gPane, 1.0 - gFar ), dcM );
		gFrame *= 1.0 - dcM;
	}
#include <alphamap_fragment>`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_maps>',
        /* glsl */ `#include <lights_fragment_maps>
	{
		vec3 dcR = inverseTransformDirection( reflect( - geometryViewDir, normal ), viewMatrix );
		float dcUp = smoothstep( -0.15, 0.3, dcR.y );
		radiance = mix( radiance, radiance * vec3( 0.5, 0.72, 0.78 ), dcUp * 0.7 );
	}`,
      );
    });
  }
  patchMaterial(material, `deniz-night-${key}-${o.slab}-${o.level}`, (shader) => {
    // By day the floor slabs show through as darker bands behind the glass (after the glass's own frame lines).
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphamap_fragment>',
      /* glsl */ `{
		float mD = fract( vFacade.y / ${o.slab.toFixed(2)} );
		float mW = max( fwidth( vFacade.y / ${o.slab.toFixed(2)} ), 1e-4 );
		float mLine = ( 1.0 - smoothstep( 0.1, 0.1 + mW * 1.5, mD ) ) * ( 1.0 - 0.7 * gFar );
		gFrame = max( gFrame, mLine * 0.6 );
		diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.16, 0.19, 0.21 ), mLine * 0.8 );
	}
#include <alphamap_fragment>`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_physical_fragment>',
      /* glsl */ `#include <lights_physical_fragment>
	if ( cityLights > 0.0 ) {
		// Floor slabs dark, ceilings bright under their lights, the floor between dimmer.
		float mSlab = fract( vFacade.y / ${o.slab.toFixed(2)} );
		float mLit = smoothstep( 0.0, 0.12, mSlab ) * ( 0.45 + 0.8 * smoothstep( 0.45, 0.92, mSlab ) );
		float mShop = glassHash( floor( vec2( vFacade.x / 2.0, vFacade.y / ${o.slab.toFixed(2)} ) ) + vFacade.w * 3.1 );
		vec3 mTone = mix( vec3( 1.0, 0.72, 0.42 ), vec3( 1.0, 0.84, 0.64 ), step( 0.8, mShop ) * 0.6 ) * ( 0.78 + 0.38 * mShop );
		float mPane = 1.0 - max( gMull * 0.85, gBand );
		totalEmissiveRadiance = mix( mTone * mLit * mPane, vec3( 1.0, 0.76, 0.48 ) * 0.62, gFar ) * ${o.level.toFixed(3)} * cityLights;
	}`,
    );
  });
  return material;
}
