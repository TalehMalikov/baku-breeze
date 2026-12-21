import { BufferGeometry, Float32BufferAttribute, Points, ShaderMaterial } from 'three';
import { cityLightUniforms } from '../../render/patches';
import { QUALITY } from '../../render/quality';
import { tvUniforms } from './tvTowerMaterial';

/** An aviation light: where it is, and whether it flashes (the mast's) or burns steadily. */
export interface AviationLight {
  x: number;
  y: number;
  z: number;
  flash: boolean;
}

/**
 * The tower's red obstruction lights as points a few pixels across, so they
 * still show from across the bay. The mast's lights flash together, thirty
 * times a minute; the ones lower down burn steadily. Drawn only after dark.
 */
export function aviationLights(lights: AviationLight[]): Points {
  const positions = new Float32Array(lights.length * 3);
  const flash = new Float32Array(lights.length);
  lights.forEach((l, k) => {
    positions.set([l.x, l.y, l.z], k * 3);
    flash[k] = l.flash ? 1 : 0;
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setAttribute('flash', new Float32BufferAttribute(flash, 1));
  g.computeBoundingSphere();
  const material = new ShaderMaterial({
    uniforms: {
      cityLights: cityLightUniforms.cityLights,
      tvTime: tvUniforms.tvTime,
      pixelRatio: { value: Math.min(window.devicePixelRatio, QUALITY.pixelRatio) },
    },
    vertexShader: /* glsl */ `
uniform float pixelRatio;
uniform float tvTime;
attribute float flash;
varying float vOn;
varying float vFlash;
void main() {
	vec4 mv = modelViewMatrix * vec4( position, 1.0 );
	float d = max( - mv.z, 1.0 );
	// On for a second, off for a second, switching over a few frames like an LED lamp.
	float f = fract( tvTime * 0.5 );
	float blink = smoothstep( 0.0, 0.05, f ) * ( 1.0 - smoothstep( 0.45, 0.5, f ) );
	vOn = mix( 1.0, blink, flash );
	vFlash = flash;
	// The steady lamps lower down are the small, dim kind; the mast's flashing beacons brighter.
	gl_PointSize = clamp( 3200.0 / d, 2.4, mix( 5.0, 8.0, flash ) ) * pixelRatio;
	gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
uniform float cityLights;
varying float vOn;
varying float vFlash;
void main() {
	if ( vOn < 0.01 ) discard;
	float r = length( gl_PointCoord - 0.5 ) * 2.0;
	float core = 1.0 - smoothstep( 0.0, 0.5, r );
	float halo = 1.0 - smoothstep( 0.25, 1.0, r );
	float a = min( core + halo * 0.45, 1.0 ) * vOn * min( cityLights * 1.6, 1.0 );
	gl_FragColor = vec4( ( vec3( 1.0, 0.1, 0.04 ) * 2.2 + vec3( 1.0, 0.55, 0.4 ) * core * 1.5 ) * mix( 0.45, 1.0, vFlash ), a );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`,
    transparent: true,
    depthWrite: false,
  });
  const points = new Points(g, material);
  points.name = 'tv-tower-aviation-lights';
  points.renderOrder = 5;
  return points;
}
