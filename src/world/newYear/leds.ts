import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, MeshBasicMaterial, Uint32BufferAttribute } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * Fairy lights: every bulb a little camera-facing glow drawn by the vertex
 * shader (four corners round one point), added onto the scene. Each draws as
 * a camera would see it: a crisp glowing core the size of its glass (never
 * under about a pixel, dimmed when smaller so a far tree keeps its light
 * without sparkling apart) and a tight glare round it measured in pixels, as
 * a lens spreads a point of light, whose strength follows the light reaching
 * the camera, so near bulbs read as sharp points with a little bloom and far
 * ones as fine dots, never as big soft blobs. Each twinkles on its own clock
 * in the shader: the warm-white ones shimmer gently, the cool "flash" ones
 * strobe now and then, as on the strings hung on Baku's trees. Nothing
 * changes per frame but two uniforms.
 */

/**
 * Kinds: 0 warm white, 1 cool flash, 2 gold (the star), 3 warm steady (rope lights), 4 magenta,
 * 5 cool white steady (neon outlines), 6 festoon (big warm bulbs), 7 mini globe (the canopy's warm-white strings),
 * 8 sparkle (a drop string's bulb twinkling bright now and then, so a light cone glitters from afar).
 */
export type LedKind = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export const ledUniforms = {
  ledTime: { value: 0 },
  /** Meters per pixel at one meter's distance: 2 tan(fov / 2) / drawing-buffer height. */
  ledPixel: { value: 0.001 },
};

export class LedBuilder {
  private readonly centers: number[] = [];
  private readonly info: number[] = [];

  /** A bulb at a world position, of a kind, with its own random number (0..1). */
  add(x: number, y: number, z: number, kind: LedKind, seed: number): void {
    this.centers.push(x, y, z);
    this.info.push(kind, seed);
  }

  get count(): number {
    return this.info.length / 2;
  }

  build(): BufferGeometry | null {
    const n = this.count;
    if (!n) return null;
    const pos = new Float32Array(n * 12);
    const corner = new Float32Array(n * 8);
    const led = new Float32Array(n * 8);
    const index = new Uint32Array(n * 6);
    const C = [-1, -1, 1, -1, 1, 1, -1, 1];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        pos.set(this.centers.slice(i * 3, i * 3 + 3), i * 12 + k * 3);
        corner[i * 8 + k * 2] = C[k * 2];
        corner[i * 8 + k * 2 + 1] = C[k * 2 + 1];
        led[i * 8 + k * 2] = this.info[i * 2];
        led[i * 8 + k * 2 + 1] = this.info[i * 2 + 1];
      }
      index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('corner', new Float32BufferAttribute(corner, 2));
    g.setAttribute('led', new Float32BufferAttribute(led, 2));
    g.setIndex(new Uint32BufferAttribute(index, 1));
    g.computeBoundingSphere();
    if (g.boundingSphere) g.boundingSphere.radius += 0.5;
    return g;
  }
}

const materials = new Map<number, MeshBasicMaterial>();

/**
 * The bulbs' shared material: additive glows, faint by day and bright after dark. `gain` brightens
 * every bulb (a far, sparser copy of a tree's lights carries the light of all of them).
 */
export function ledMaterial(gain = 1): MeshBasicMaterial {
  const cached = materials.get(gain);
  if (cached) return cached;
  const m = new MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false, toneMapped: false });
  patchMaterial(m, `ny-leds-${gain}`, (shader) => {
    shader.uniforms.ledTime = ledUniforms.ledTime;
    shader.uniforms.ledPixel = ledUniforms.ledPixel;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec2 corner;
attribute vec2 led;
uniform float ledTime;
uniform float ledPixel;
uniform float cityLights;
varying vec2 vCorner;
varying vec3 vLedColor;
varying vec4 vShape;
varying float vCoreLight;
varying float vGlare;`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
{
	float dist = max( - mvPosition.z, 0.05 );
	// Meters one pixel covers at the bulb.
	float px = max( dist * ledPixel, 1e-5 );
	float kind = led.x;
	float seed = led.y;
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	float t = ledTime;
	// Per kind: how bright, its color, and the radius of its glowing glass in meters.
	float k;
	float size = 0.007;
	vec3 c;
	if ( kind < 0.5 ) {
		// Warm white, shimmering a little.
		k = 0.85 + 0.15 * sin( t * ( 1.1 + 1.9 * seed ) + seed * 40.0 );
		c = mix( vec3( 1.0, 0.7, 0.4 ), vec3( 1.0, 0.78, 0.52 ), fract( seed * 7.3 ) );
	} else if ( kind < 1.5 ) {
		// A cool-white strobe: a sharp flash every second or two over a dim glow.
		float period = 1.3 + 1.4 * fract( seed * 3.7 );
		float f = fract( t / period + seed );
		k = 0.35 + 3.0 * exp( - f * 26.0 );
		c = vec3( 0.8, 0.88, 1.0 );
	} else if ( kind < 2.5 ) {
		// The star's gold bulbs, slowly breathing.
		k = 1.0 + 0.25 * sin( t * 1.7 + seed * 6.28 );
		c = vec3( 1.0, 0.62, 0.24 );
		size = 0.012;
	} else if ( kind < 3.5 ) {
		k = 0.8;
		c = vec3( 1.0, 0.68, 0.38 );
		size = 0.006;
	} else if ( kind < 4.5 ) {
		// Magenta neon, steady.
		k = 1.3;
		c = vec3( 1.0, 0.14, 0.5 );
		size = 0.01;
	} else if ( kind < 5.5 ) {
		k = 0.9;
		c = vec3( 0.86, 0.92, 1.0 );
		size = 0.008;
	} else if ( kind < 6.5 ) {
		// A festoon's big warm bulb: 45 mm of glass round a glowing filament.
		k = 1.0 + 0.04 * sin( t * 0.7 + seed * 20.0 );
		c = vec3( 1.0, 0.72, 0.42 );
		size = 0.024;
	} else if ( kind < 7.5 ) {
		// The canopy's mini globes: warm white, a little bigger than a fairy light.
		k = 0.95 + 0.1 * sin( t * ( 0.8 + seed ) + seed * 30.0 );
		c = mix( vec3( 1.0, 0.8, 0.56 ), vec3( 1.0, 0.86, 0.68 ), fract( seed * 5.1 ) );
		size = 0.012;
	} else {
		// A sparkle: mostly a plain warm bulb, now and then flaring white for a moment.
		float s = max( 0.0, sin( t * ( 0.5 + 1.3 * seed ) + seed * 50.0 ) );
		k = 0.35 + 2.4 * pow( s, 14.0 );
		c = mix( vec3( 1.0, 0.66, 0.34 ), vec3( 1.0, 0.9, 0.75 ), s * s );
		size = 0.02;
	}
	// In pixels: the core's radius (at least about one, dimmed to keep its light when smaller), and
	// the glare, a gaussian a few pixels wide whose light follows the light the core sends the camera.
	float rc = size / px;
	float core = max( rc, 0.8 );
	float flux = min( rc * rc, 4.0 );
	float sigma = 1.0 + 0.45 * sqrt( flux );
	float level = k * mix( 0.02, 1.0, night ) * ${(gain).toFixed(2)};
	// A near bulb's glass a little less bright than a far one's point, so it reads as a crisp lit disc
	// rather than blooming into a blob; its glare no wider than a couple of pixels.
	vCoreLight = level * clamp( 3.8 / ( rc * rc ), 1.6, 2.6 ) * min( 1.0, ( rc * rc ) / ( core * core ) );
	vGlare = level * 0.5 * ( flux + 0.06 ) / ( sigma * sigma );
	float radius = max( core * 1.25, sigma * 2.5 );
	vShape = vec4( radius, core, 1.0 / ( sigma * sigma ), 0.0 );
	vLedColor = c;
	vCorner = corner;
	mvPosition.xy += corner * radius * px;
}
gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCorner;\nvarying vec3 vLedColor;\nvarying vec4 vShape;\nvarying float vCoreLight;\nvarying float vGlare;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
	// Distance from the bulb's middle in pixels.
	float r = length( vCorner ) * vShape.x;
	float disc = clamp( vShape.y + 0.5 - r, 0.0, 1.0 );
	float glare = exp( - r * r * vShape.z ) * ( 1.0 - smoothstep( vShape.x * 0.75, vShape.x, r ) );
	// The core runs toward white where it is brightest; the glare keeps the bulb's color.
	vec3 hot = mix( vLedColor, vec3( 1.0, 0.96, 0.9 ), 0.45 );
	outgoingLight = hot * ( disc * vCoreLight ) + vLedColor * ( glare * vGlare );
}
#include <opaque_fragment>`,
      );
  });
  materials.set(gain, m);
  return m;
}
