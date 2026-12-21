import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, MeshBasicMaterial, Uint32BufferAttribute } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';

/**
 * Fairy lights: every bulb a little camera-facing glow drawn by the vertex
 * shader (four corners round one point), added onto the scene. Each twinkles
 * on its own clock in the shader: the warm-white ones shimmer gently, one in
 * eight is a cool "flash" bulb that strobes now and then, as on the strings
 * hung on Baku's trees. A bulb never draws smaller than about a pixel and a
 * half: beyond that it grows and dims together, so a far tree keeps its
 * light without sparkling apart. Nothing changes per frame but two uniforms.
 */

/** Kinds: 0 warm white, 1 cool flash, 2 gold (the star), 3 warm steady (rope lights), 4 magenta, 5 cool white steady, 6 festoon (big warm bulbs). */
export type LedKind = 0 | 1 | 2 | 3 | 4 | 5 | 6;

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
varying vec3 vLedColor;`,
      )
      .replace(
        '#include <project_vertex>',
        /* glsl */ `vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
{
	float dist = max( - mvPosition.z, 0.05 );
	// A bulb's glow is about 4 cm across; never less than 1.6 pixels, dimmed to keep its light.
	float size = 0.03;
	float minSize = dist * ledPixel * 0.8;
	float grown = max( size, minSize );
	float energy = ( size * size ) / ( grown * grown );
	float kind = led.x;
	float seed = led.y;
	float night = clamp( cityLights / 0.7, 0.0, 1.0 );
	float t = ledTime;
	float k;
	vec3 c;
	if ( kind < 0.5 ) {
		// Warm white, shimmering a little.
		k = 0.85 + 0.15 * sin( t * ( 1.1 + 1.9 * seed ) + seed * 40.0 );
		c = mix( vec3( 1.0, 0.72, 0.42 ), vec3( 1.0, 0.8, 0.55 ), fract( seed * 7.3 ) );
	} else if ( kind < 1.5 ) {
		// A cool-white strobe: a sharp flash every second or two over a dim glow.
		float period = 1.3 + 1.4 * fract( seed * 3.7 );
		float f = fract( t / period + seed );
		k = 0.4 + 3.2 * exp( - f * 26.0 );
		c = vec3( 0.82, 0.9, 1.0 );
	} else if ( kind < 2.5 ) {
		// The star's gold bulbs, slowly breathing.
		k = 0.9 + 0.25 * sin( t * 1.7 + seed * 6.28 );
		c = vec3( 1.0, 0.66, 0.26 );
	} else if ( kind < 3.5 ) {
		k = 0.9;
		c = vec3( 1.0, 0.7, 0.4 );
	} else if ( kind < 4.5 ) {
		// Magenta neon, steady.
		k = 1.5;
		c = vec3( 1.0, 0.16, 0.55 );
	} else if ( kind < 5.5 ) {
		k = 0.95;
		c = vec3( 0.82, 0.9, 1.0 );
	} else {
		// A festoon's big warm bulb (a few centimeters of filament glass): brighter and larger.
		k = 2.2;
		c = vec3( 1.0, 0.74, 0.46 );
		size = 0.045;
		grown = max( size, minSize );
		energy = ( size * size ) / ( grown * grown );
	}
	// By day the bulbs barely show against the sunlit tree.
	vLedColor = c * k * energy * mix( 0.02, 1.0, night ) * ${(5 * gain).toFixed(2)};
	vCorner = corner;
	mvPosition.xy += corner * grown;
}
gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vCorner;\nvarying vec3 vLedColor;')
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
	float d2 = dot( vCorner, vCorner );
	// A bright core and a soft halo.
	float glow = max( 1.0 - d2, 0.0 );
	glow = glow * glow * ( 0.35 + 0.65 * exp( - d2 * 9.0 ) * 2.0 );
	outgoingLight = vLedColor * glow;
}
#include <opaque_fragment>`,
      );
  });
  materials.set(gain, m);
  return m;
}
