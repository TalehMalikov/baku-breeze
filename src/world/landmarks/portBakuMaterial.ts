import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, MeshStandardMaterial, ShaderMaterial } from 'three';
import { addLampLight } from '../../render/lampLight';
import { addFloodlight, addSkyReflection, cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * One material for Port Baku's buildings: what a surface is comes from the
 * `tag` attribute (MeshBuilder.tag): [kind, a, b, c], with uv in meters along
 * walls (v = world height) and world x/z on flat tops. Drawn in code after the
 * photos on Wikimedia Commons: the Residence's pale limestone with its bands
 * of balconies and glass rails, the mall's bronze fins, black boutique boxes
 * with lines of light, shop glass that glows after dark, white canopies.
 */
export const PB = {
  /** Sawn limestone in courses (a: 0 beige, 1 cream). */
  stone: 0,
  /** A Residence front behind its balconies: storey-high glass between stone piers (a: storey, b: y of the first storey, c: the tier's top). */
  front: 1,
  /** A Residence side: limestone with punched windows (a: storey, b: y of the first storey, c: the tier's top). */
  side: 2,
  /** Bronze fins over dark glass (the mall's upper floors). */
  fins: 3,
  /** Glossy black boutique cladding in vertical flutes, with thin lines of light. */
  black: 4,
  /** Shop windows (a: their height, b: their foot): bright displays, lit after dark. */
  shop: 5,
  /** White steel and GRC: canopies, columns. */
  white: 6,
  /** Dark grey metal: crowns, louvres, frames. */
  dark: 7,
  /** Dark glass with bars of pink and white LEDs (the mall's lit drum; a: foot, b: height). */
  led: 8,
  /** Flat roofs. */
  roof: 9,
  /** Balcony slabs (a: 1 where a line of LEDs runs along the edge). */
  slab: 10,
  /** Glass balustrades. */
  rail: 11,
  /** Point-fixed glass of an atrium, bright inside (a: foot, b: height). */
  curtain: 12,
  /** Brushed gold (lettering, the mall's sun). */
  gold: 13,
  /** A white soffit with downlights (b: meters between them). */
  soffit: 14,
  /** Green roof terraces and planters. */
  planting: 15,
  /** A lamp's diffuser: pale by day, bright warm white after dark. */
  lamp: 16,
} as const;

let shared: MeshStandardMaterial | null = null;

export function portBakuMaterial(): MeshStandardMaterial {
  if (shared) return shared;
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  patchMaterial(material, 'port-baku-facade', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 tag;\nvarying vec4 vPbTag;\nvarying vec2 vPbUv;\nvarying vec3 vPbW;\nvarying vec3 vPbN;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvPbTag = tag;\nvPbUv = uv;\nvPbW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvPbN = normalize( mat3( modelMatrix ) * objectNormal );',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${COLOR}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = pbRough;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor = pbMetal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += pbEmit * cityLights + pbDay * ( 1.0 - cityLights );');
  });
  addFloodlight(material, 0.3, 7);
  addLampLight(material);
  addSkyReflection(material, 0.8);
  shared = material;
  return material;
}

const GLSL = /* glsl */ `
// (cityLights is declared by the floodlight patch.)
varying vec4 vPbTag;
varying vec2 vPbUv;
varying vec3 vPbW;
varying vec3 vPbN;
float pbHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
// 1 on a line of half-width w (in cells) at every whole x, antialiased over fw cells.
float pbLine( float x, float w, float fw ) {
	return 1.0 - smoothstep( w, w + fw, abs( fract( x + 0.5 ) - 0.5 ) );
}
// 1 inside [a, b], antialiased.
float pbBand( float x, float a, float b, float fw ) {
	return smoothstep( a - fw, a + fw, x ) * ( 1.0 - smoothstep( b - fw, b + fw, x ) );
}
vec3 pbStone( vec2 uv, vec2 fw, float tone ) {
	vec2 b = uv / vec2( 1.2, 0.6 );
	b.x += 0.5 * mod( floor( b.y ), 2.0 );
	float far = smoothstep( 0.15, 0.6, max( fw.x / 1.2, fw.y / 0.6 ) );
	float h = pbHash( floor( b ) );
	vec3 c = mix( vec3( 0.6, 0.49, 0.34 ), vec3( 0.75, 0.67, 0.53 ), tone ) * ( 0.95 + 0.1 * h * ( 1.0 - far ) );
	float joint = max( pbLine( b.x, 0.01, fw.x / 1.2 * 1.5 ), pbLine( b.y, 0.02, fw.y / 0.6 * 1.5 ) ) * ( 1.0 - far );
	return c * ( 1.0 - 0.16 * joint );
}
`;

const COLOR = /* glsl */ `
	float pbKind = floor( vPbTag.x + 0.5 );
	vec2 pbFw = max( fwidth( vPbUv ), vec2( 1e-4 ) );
	float pbRough = 0.85;
	float pbMetal = 0.0;
	vec3 pbEmit = vec3( 0.0 );
	vec3 pbDay = vec3( 0.0 ); // shops and atria are lit by day too
	vec3 pbCol = vec3( 0.7 );
	// Glass, used by several kinds: a dark mirror tinted blue-green.
	vec3 pbGlassCol = vec3( 0.05, 0.07, 0.08 );
	if ( pbKind < 0.5 ) {
		pbCol = pbStone( vPbUv, pbFw, vPbTag.y );
	} else if ( pbKind < 2.5 ) {
		// The Residence: floors of glass or punched windows in limestone.
		float fh = vPbTag.y;
		float fy = ( vPbW.y - vPbTag.z ) / fh;
		float fl = floor( fy );
		float fr = fract( fy );
		float fwy = fwidth( fy );
		float far = smoothstep( 0.2, 0.7, max( fwy, pbFw.x / 1.6 ) );
		float lit = 0.0;
		vec2 room = vec2( 0.0 );
		float glass = 0.0;
		float mull = 0.0; // dark frames between the panes
		if ( pbKind < 1.5 ) {
			// Storey-high glass in 1.8 m panes, a 0.7 m stone pier every 7.2 m, the slab's edge band at the floor.
			float pier = 1.0 - smoothstep( 0.35, 0.35 + pbFw.x * 1.5, abs( fract( vPbUv.x / 7.2 + 0.5 ) - 0.5 ) * 7.2 );
			float slab = 1.0 - smoothstep( 0.2, 0.2 + fwy * 1.5, fr );
			mull = pbLine( vPbUv.x / 1.8, 0.012, pbFw.x / 1.8 * 1.5 ) * ( 1.0 - far );
			glass = 1.0 - max( pier, slab );
			room = vec2( floor( vPbUv.x / 3.6 ), fl );
		} else {
			// Windows 1.5 m wide in a 3 m bay, from 0.3 to 0.85 of the storey.
			float bx = abs( fract( vPbUv.x / 3.0 ) - 0.5 ) * 3.0;
			glass = ( 1.0 - smoothstep( 0.75, 0.75 + pbFw.x * 1.5, bx ) ) * pbBand( fr, 0.3, 0.86, fwy * 1.5 );
			room = vec2( floor( vPbUv.x / 3.0 ), fl );
		}
		glass *= step( 0.0, fy ) * step( vPbW.y, vPbTag.w - 0.6 );
		glass = mix( glass, 0.45, far );
		vec3 stone = pbStone( vPbUv, pbFw, 0.55 );
		float h = pbHash( room + floor( vPbTag.z ) * 0.13 );
		pbCol = mix( stone, mix( pbGlassCol * ( 0.7 + 0.3 * h ), vec3( 0.1, 0.1, 0.1 ), mull ), glass );
		pbRough = mix( 0.85, mix( 0.07, 0.4, mull ), glass );
		pbMetal = mix( 0.0, 0.55, glass );
		// After dark most flats glow warm, some dim, a few under cool light; farther off they average out.
		float on = step( h, 0.42 );
		vec3 tone = mix( vec3( 1.0, 0.74, 0.48 ), vec3( 0.85, 0.92, 1.0 ), step( 0.85, fract( h * 7.3 ) ) ) * ( 0.25 + 0.8 * fract( h * 13.1 ) );
		pbEmit = mix( tone * on * glass, vec3( 1.0, 0.8, 0.6 ) * 0.12, far ) * 0.55;
	} else if ( pbKind < 3.5 ) {
		// Bronze fins 0.32 m wide every 0.9 m over dark glass, the glass shaded between them.
		float x = vPbUv.x / 0.9;
		float fin = pbLine( x, 0.18, pbFw.x / 0.9 * 1.5 );
		float far = smoothstep( 0.2, 0.6, pbFw.x / 0.9 );
		vec3 bronze = vec3( 0.3, 0.22, 0.15 ) * ( 0.9 + 0.2 * pbHash( vec2( floor( x + 0.5 ), 3.0 ) ) );
		float f = mix( fin, 0.45, far );
		pbCol = mix( pbGlassCol * 0.7, bronze, f );
		pbRough = mix( 0.1, 0.4, f );
		pbMetal = mix( 0.5, 0.6, f );
		float lit = step( 0.35, pbHash( vec2( floor( x / 4.0 ), floor( ( vPbW.y - vPbTag.y ) / 4.5 ) ) ) );
		pbEmit = vec3( 1.0, 0.82, 0.6 ) * ( 1.0 - f ) * lit * 0.22;
	} else if ( pbKind < 4.5 ) {
		// Glossy black boutique cladding in narrow vertical flutes, a thin line of light in every fourth joint.
		float x = vPbUv.x / 0.45;
		float fwx = pbFw.x / 0.45 * 1.5;
		float far = smoothstep( 0.3, 0.9, fwx );
		float flute = abs( fract( x ) - 0.5 ) * 2.0;
		float joint = pbLine( x, 0.04, fwx ) * ( 1.0 - far );
		float lit = pbLine( x / 4.0, 0.012, fwx / 4.0 ) * ( 1.0 - far * 0.7 );
		pbCol = vec3( 0.02 + 0.025 * flute * ( 1.0 - far ) ) * ( 1.0 - 0.5 * joint ) + vec3( 0.35 ) * lit;
		pbRough = 0.1 + 0.15 * joint;
		pbMetal = 0.3;
		pbEmit = vec3( 0.95, 0.95, 1.0 ) * lit * 1.6;
		pbDay = vec3( 0.9 ) * lit * 0.25;
	} else if ( pbKind < 5.5 ) {
		// Shop windows: a black frame every 3 m, a transom, displays behind dark glass (some bright, some dim).
		float sh = vPbTag.y;
		float v = ( vPbW.y - vPbTag.z ) / sh;
		float bay = vPbUv.x / 3.0;
		float frame = max( pbLine( bay, 0.012, pbFw.x / 3.0 * 1.5 ), pbLine( v - 0.8, 0.012, fwidth( v ) * 1.5 ) );
		float h = pbHash( vec2( floor( bay ), floor( vPbTag.z ) ) );
		// Each shop lit its own way: a bright band of ceiling light near the top, displays low down
		// (racks and mannequins as soft vertical shapes), the back of the shop dimmer between.
		float far = smoothstep( 0.15, 0.6, pbFw.x / 0.5 );
		float ceilingLight = pbBand( v, 0.66, 0.74, fwidth( v ) * 1.5 );
		float rack = pbBand( fract( vPbUv.x / 0.9 + h * 3.0 ), 0.15, 0.55, pbFw.x / 0.9 * 1.5 ) * pbBand( v, 0.05, 0.5, fwidth( v ) * 1.5 ) * step( 0.35, pbHash( vec2( floor( vPbUv.x / 0.9 + h * 3.0 ), h ) ) );
		vec3 warmIn = mix( vec3( 1.0, 0.9, 0.76 ), vec3( 0.9, 0.94, 1.0 ), step( 0.6, h ) );
		float lightness = ( 0.35 + 0.35 * h ) * ( 1.0 + mix( ceilingLight * 1.2 + rack * 0.6, 0.35, far ) );
		vec3 goods = mix( warmIn, vec3( 0.85, 0.6, 0.5 ) * warmIn, rack * step( 0.5, fract( h * 5.3 ) ) );
		vec3 inside = goods * lightness * step( v, 0.8 );
		pbCol = mix( vec3( 0.02, 0.024, 0.026 ) + inside * 0.04, vec3( 0.05 ), frame );
		pbRough = mix( 0.04, 0.5, frame );
		pbMetal = mix( 0.0, 0.5, frame );
		pbEmit = inside * ( 1.0 - frame ) * 1.3 + vec3( 1.0, 0.9, 0.75 ) * step( 0.8, v ) * ( 1.0 - frame ) * 0.25;
		pbDay = inside * ( 1.0 - frame ) * 0.16;
	} else if ( pbKind < 6.5 ) {
		pbCol = vec3( 0.86, 0.86, 0.84 );
		pbRough = 0.45;
	} else if ( pbKind < 7.5 ) {
		pbCol = vec3( 0.1, 0.105, 0.11 );
		pbRough = 0.6;
		pbMetal = 0.25;
	} else if ( pbKind < 8.5 ) {
		// Dark glass with vertical bars of LEDs, some pink and some white, in broken lengths.
		float x = vPbUv.x / 0.7;
		float v = ( vPbW.y - vPbTag.y ) / max( vPbTag.z, 1.0 );
		float col = floor( x + 0.5 );
		float seg = floor( v * 5.0 + pbHash( vec2( col, 2.0 ) ) * 5.0 );
		float on = step( 0.45, pbHash( vec2( col, seg ) ) ) * step( 0.04, v ) * step( v, 0.96 );
		float bar = pbLine( x, 0.03, pbFw.x / 0.7 * 1.5 ) * on;
		vec3 c = mix( vec3( 1.0, 0.25, 0.7 ), vec3( 0.95, 0.9, 1.0 ), step( 0.75, pbHash( vec2( col, 5.0 ) ) ) );
		pbCol = mix( pbGlassCol, vec3( 0.22, 0.21, 0.22 ), bar * 0.5 );
		pbRough = 0.08;
		pbMetal = 0.5;
		pbEmit = c * bar * 2.5 + vec3( 0.8, 0.6, 0.7 ) * 0.03;
		pbDay = c * bar * 0.45; // the bars stay on by day
	} else if ( pbKind < 9.5 ) {
		// Roofs and terraces: pale concrete pavers 0.8 m square, their tone drifting from bay to bay.
		float n = pbHash( floor( vPbUv / 4.0 ) );
		float far = smoothstep( 0.1, 0.4, max( pbFw.x, pbFw.y ) / 0.8 );
		float joint = max( pbLine( vPbUv.x / 0.8, 0.02, pbFw.x / 0.8 * 1.5 ), pbLine( vPbUv.y / 0.8, 0.02, pbFw.y / 0.8 * 1.5 ) ) * ( 1.0 - far );
		pbCol = vec3( 0.58, 0.56, 0.52 ) * ( 0.9 + 0.12 * n ) * ( 1.0 - 0.18 * joint );
		pbRough = 0.92;
	} else if ( pbKind < 10.5 ) {
		// Balcony slabs: pale stone on top and on the edge, a grey soffit; LEDs along some edges.
		float under = step( vPbN.y, -0.5 );
		pbCol = mix( pbStone( vPbUv, pbFw, 0.8 ), vec3( 0.55, 0.54, 0.52 ), under );
		float edge = step( abs( vPbN.y ), 0.5 ) * step( 0.5, vPbTag.y );
		pbEmit = vec3( 0.8, 0.9, 1.0 ) * edge * 1.6;
	} else if ( pbKind < 11.5 ) {
		// Glass balustrades: they mostly mirror the sky, with a thin top rail.
		pbCol = vec3( 0.24, 0.3, 0.33 );
		pbRough = 0.05;
		pbMetal = 0.6;
	} else if ( pbKind < 12.5 ) {
		// Point-fixed glass 2 m by 3 m, a bright atrium behind it.
		float v = ( vPbW.y - vPbTag.y );
		float grid = max( pbLine( vPbUv.x / 2.0, 0.008, pbFw.x / 2.0 * 1.5 ), pbLine( v / 3.0, 0.006, fwidth( v ) / 3.0 * 1.5 ) );
		float level = step( 0.5, fract( v / 5.5 ) ) * 0.25;
		vec3 inside = vec3( 0.86, 0.82, 0.76 ) * ( 0.75 - level );
		pbCol = mix( vec3( 0.03, 0.035, 0.04 ) + inside * 0.05, vec3( 0.4 ), grid );
		pbRough = mix( 0.05, 0.4, grid );
		pbMetal = mix( 0.0, 0.6, grid );
		pbEmit = inside * ( 1.0 - grid ) * 0.6;
		pbDay = inside * ( 1.0 - grid ) * 0.22;
	} else if ( pbKind < 13.5 ) {
		pbCol = vec3( 0.8, 0.6, 0.3 );
		pbRough = 0.3;
		pbMetal = 1.0;
		pbEmit = vec3( 1.0, 0.75, 0.4 ) * 0.4;
	} else if ( pbKind < 14.5 ) {
		// A white soffit with round downlights.
		vec2 g = vPbUv / max( vPbTag.z, 0.5 );
		vec2 c = abs( fract( g ) - 0.5 ) * max( vPbTag.z, 0.5 );
		float dl = 1.0 - smoothstep( 0.09, 0.09 + max( pbFw.x, pbFw.y ) * 1.5, length( c ) );
		pbCol = mix( vec3( 0.82, 0.82, 0.8 ), vec3( 0.95 ), dl );
		pbRough = 0.6;
		pbEmit = vec3( 1.0, 0.9, 0.75 ) * dl * 3.0 + vec3( 1.0, 0.92, 0.8 ) * 0.08;
	} else if ( pbKind < 15.5 ) {
		float n = pbHash( floor( vPbUv * 1.5 ) );
		pbCol = mix( vec3( 0.14, 0.2, 0.09 ), vec3( 0.22, 0.27, 0.12 ), n );
		pbRough = 0.95;
	} else {
		pbCol = vec3( 0.85, 0.85, 0.82 );
		pbRough = 0.3;
		pbEmit = vec3( 1.0, 0.9, 0.74 ) * 4.0;
	}
	diffuseColor.rgb = pbCol;
`;

/**
 * Lines of LEDs (the towers' outlines, the Residence's crowns): ribbons built
 * by {@link LedLines}, lit only after dark. Far away a ribbon keeps at least a
 * pixel or so of width and dims to match, so the outlines still read from
 * across the bay without flickering.
 */
export function ledLineMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { cityLights: cityLightUniforms.cityLights },
    vertexShader: /* glsl */ `
attribute vec3 across;
attribute vec3 ledColor;
uniform float cityLights;
varying vec3 vLed;
void main() {
	vec4 world = modelMatrix * vec4( position, 1.0 );
	float d = length( cameraPosition - world.xyz );
	float hw = max( 0.14, d * 0.0011 );
	world.xyz += across * hw;
	vLed = ledColor * 1.5 * pow( 0.14 / hw, 0.6 ) * cityLights;
	gl_Position = projectionMatrix * viewMatrix * world;
}`,
    fragmentShader: /* glsl */ `
varying vec3 vLed;
void main() {
	gl_FragColor = vec4( vLed, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    blending: AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
}

/** Collects LED ribbons: each segment a quad spread across `across` (a unit vector) in the shader. */
export class LedLines {
  private readonly pos: number[] = [];
  private readonly acr: number[] = [];
  private readonly col: number[] = [];
  private readonly idx: number[] = [];

  /** A ribbon along a polyline of world points, widened across `across` (per point), in one color. */
  line(points: [number, number, number][], across: [number, number, number][], color: [number, number, number]): void {
    for (let i = 0; i < points.length; i++) {
      const base = this.pos.length / 3;
      const [x, y, z] = points[i];
      const [ax, ay, az] = across[i];
      this.pos.push(x, y, z, x, y, z);
      this.acr.push(ax, ay, az, -ax, -ay, -az);
      this.col.push(...color, ...color);
      if (i > 0) this.idx.push(base - 2, base - 1, base + 1, base - 2, base + 1, base);
    }
  }

  get empty(): boolean {
    return this.idx.length === 0;
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('across', new Float32BufferAttribute(this.acr, 3));
    g.setAttribute('ledColor', new Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}
