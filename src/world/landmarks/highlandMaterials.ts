import { MeshStandardMaterial } from 'three';
import { addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * Materials for the glass-and-steel pavilions round Highland Park and the Old
 * City (the funicular's stations, the Icherisheher metro pyramid) and for the
 * lamps of Highland Park's stairs. Glass grids are drawn in the shader from
 * UVs in meters across each face, so a pane costs no geometry.
 */

const HASH = /* glsl */ `
float hpHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}`;

export interface PaneGlassOptions {
  /** Glass tint (it multiplies the reflected sky). */
  tint: number;
  /** Pane size across and up the face, meters. */
  pane: [number, number];
  /** Half the width of a mullion, as a fraction of a pane. */
  mullion: number;
  /** Steel frame color (linear 0..1). */
  frame: [number, number, number];
  /** Diamond grid (a diagrid) instead of upright panes. */
  diagrid?: boolean;
  /** Warm light from inside after dark, and how it fades with height (uv.y meters). */
  night: number;
  nightFade?: number;
  /** Tint of the light inside: warm halls by default. */
  nightColor?: [number, number, number];
  /** How much of the sky the glass mirrors (see addSkyReflection). */
  reflection?: number;
}

/**
 * Glass in a steel grid: each pane a hair off the others in tint and tilt, so
 * the mirrored sky breaks into a patchwork; lit from within after dark, the
 * mullions dark against it. uv is meters across the face (x) and up it (y).
 */
export function paneGlass(o: PaneGlassOptions): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: o.tint, metalness: 0.72, roughness: 0.07 });
  const [pu, pv] = o.pane;
  const f = o.frame.map((v) => v.toFixed(3)).join(', ');
  const nc = (o.nightColor ?? [1.0, 0.78, 0.52]).map((v) => v.toFixed(3)).join(', ');
  const fade = (o.nightFade ?? 12).toFixed(2);
  const key = `hp-glass-${o.tint}-${pu}-${pv}-${o.mullion}-${f}-${o.diagrid ? 1 : 0}-${o.night}-${fade}-${nc}`;
  patchMaterial(material, key, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPane;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPane = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float cityLights;\nvarying vec2 vPane;\n${HASH}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
	vec2 gq = ${o.diagrid ? `vec2( vPane.x + vPane.y, vPane.x - vPane.y ) * 0.7071` : 'vPane'} / vec2( ${pu.toFixed(2)}, ${pv.toFixed(2)} );
	vec2 gw = max( fwidth( gq ), vec2( 1e-4 ) );
	float gFar = smoothstep( 0.3, 0.9, max( gw.x, gw.y ) );
	vec2 gd = abs( fract( gq + 0.5 ) - 0.5 );
	float gLine = max( 1.0 - smoothstep( ${o.mullion.toFixed(3)}, ${o.mullion.toFixed(3)} + gw.x * 1.5, gd.x ), 1.0 - smoothstep( ${o.mullion.toFixed(3)}, ${o.mullion.toFixed(3)} + gw.y * 1.5, gd.y ) );
	gLine = mix( gLine, 0.18, gFar );
	vec2 gId = floor( gq );
	float gPane = hpHash( gId + 0.37 );
	diffuseColor.rgb *= mix( 1.0, 0.9 + 0.2 * gPane, 1.0 - gFar );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( ${f} ), gLine );`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\n\troughnessFactor = mix( roughnessFactor + 0.04 * gPane * ( 1.0 - gFar ), 0.42, gLine );',
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = mix( metalnessFactor, 0.55, gLine );')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
	{
		vec3 gTilt = vec3( hpHash( gId + 1.3 ) - 0.5, hpHash( gId + 2.7 ) - 0.5, hpHash( gId + 4.1 ) - 0.5 );
		normal = normalize( normal + ( viewMatrix * vec4( gTilt * 0.05 * ( 1.0 - gFar ), 0.0 ) ).xyz );
	}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
	if ( cityLights > 0.0 ) {
		float gIn = ( 0.55 + 0.45 * exp( - max( vPane.y, 0.0 ) / ${fade} ) ) * ( 0.8 + 0.4 * gPane * ( 1.0 - gFar ) );
		totalEmissiveRadiance += vec3( ${nc} ) * gIn * ( 1.0 - 0.85 * gLine ) * ${o.night.toFixed(3)} * cityLights;
	}`,
      );
  });
  addSkyReflection(material, o.reflection ?? 0.9);
  return material;
}

/** Brushed steel for frames, masts and ribs; `led` adds a colored glow after dark (the stations' LED lines). */
export function steelMaterial(color = 0xc2c7cb, led?: [number, number, number]): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color, metalness: 0.65, roughness: 0.34 });
  if (led) {
    const c = led.map((v) => v.toFixed(3)).join(', ');
    patchMaterial(material, `hp-steel-led-${c}`, (shader) => {
      shader.uniforms.cityLights = cityLightUniforms.cityLights;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float cityLights;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vec3( ${c} ) * cityLights;`);
    });
  }
  addSkyReflection(material, 0.6);
  return material;
}

/**
 * Vertex-colored parts with a `lit` attribute (like the street furniture):
 * lit parts glow after dark in their own color times `lit`.
 */
export function litPartsMaterial(key: string, opts: { roughness?: number; metalness?: number } = {}): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: opts.roughness ?? 0.5, metalness: opts.metalness ?? 0.3 });
  patchMaterial(material, `hp-lit-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float lit;\nvarying float vLit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = lit;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vLit;')
      .replace(
        '#include <emissivemap_fragment>',
        // cityLights is about 0.7 at full night.
        '#include <emissivemap_fragment>\n\tif ( vLit > 0.0 ) totalEmissiveRadiance += diffuseColor.rgb * vLit * cityLights * 1.43;',
      );
  });
  return material;
}
