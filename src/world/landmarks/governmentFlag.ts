import {
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  Sphere,
  SphereGeometry,
  Vector3,
} from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { FLAG_BLUE, FLAG_GREEN, FLAG_RED, FLAG_WHITE, glslRgb } from './flagColors';
import type { V2 } from './meshBuilder';

const LENGTH = 9; // meters
const HEIGHT = 4.5;
const POLE = 18.4;
const CELLS: [number, number] = [24, 10];

/**
 * The flag over Government House's courtyard: the Azerbaijani tricolour (blue,
 * red and green with the white crescent and eight-pointed star) on a steel pole
 * standing on the pylon. The cloth ripples in the shader; it moves only while
 * it is drawn.
 */
export function createGovernmentFlag(base: V2, y: number, A: V2, B: V2): Group {
  const group = new Group();
  group.name = 'government-flag';
  const steel = new MeshStandardMaterial({ color: 0xd0d0d0, metalness: 0.85, roughness: 0.32 });
  const pole = new Mesh(new CylinderGeometry(0.09, 0.16, POLE, 12), steel);
  pole.position.set(base[0], y + POLE / 2, base[1]);
  pole.castShadow = true;
  pole.name = 'government-flagpole';
  const ball = new Mesh(new SphereGeometry(0.2, 12, 8), new MeshStandardMaterial({ color: 0xd9b45a, metalness: 0.9, roughness: 0.3 }));
  ball.position.set(base[0], y + POLE + 0.15, base[1]);
  group.add(pole, ball);

  // The cloth flies away from the pole toward the east-northeast, the way Baku's north wind takes it.
  const heading: V2 = [-A[0] * 0.92 + B[0] * 0.4, -A[1] * 0.92 + B[1] * 0.4];
  const len = Math.hypot(heading[0], heading[1]);
  const flag = new Mesh(clothGeometry(), flagMaterial());
  flag.name = 'government-flag-cloth';
  flag.position.set(base[0] + (heading[0] / len) * 0.12, y + POLE - 0.25, base[1] + (heading[1] / len) * 0.12);
  flag.rotation.y = Math.atan2(-heading[1] / len, heading[0] / len);
  flag.castShadow = true;
  flag.onBeforeRender = () => (flagTime.value = performance.now() / 1000);
  group.add(flag);
  return group;
}

const flagTime = { value: 0 };

/** A grid over the cloth: x from the hoist (0) to the fly (LENGTH), y from the top (0) down to -HEIGHT. */
function clothGeometry(): BufferGeometry {
  const [nx, ny] = CELLS;
  const pos: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) pos.push((i / nx) * LENGTH, -(j / ny) * HEIGHT, 0);
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      index.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(new Array(pos.length).fill(0).map((_, k) => (k % 3 === 2 ? 1 : 0)), 3));
  g.setIndex(index);
  // The waves move the vertices in the shader; this ball holds the cloth wherever they take it.
  g.boundingSphere = new Sphere(new Vector3(LENGTH / 2, -HEIGHT / 2, 0), LENGTH);
  return g;
}

function flagMaterial(): MeshStandardMaterial {
  // Satin polyester: smooth enough to throw bright streaks of sky and sun along its folds.
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0, side: DoubleSide });
  patchMaterial(material, 'government-flag', (shader) => {
    shader.uniforms.flagTime = flagTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float flagTime;
varying vec2 vFlag;
// Height of the cloth out of its plane, and its slopes along x and y.
vec3 flagWave( vec3 p ) {
	float u = p.x / ${LENGTH.toFixed(1)};
	float amp = 0.5 * pow( u, 1.25 ) + 0.03;
	float a = p.x * 0.95 - flagTime * 4.6 + p.y * 0.18;
	float b = p.x * 2.3 - flagTime * 7.9 - p.y * 0.55;
	float z = sin( a ) * amp + sin( b ) * amp * 0.22;
	float dampdx = 0.5 * 1.25 * pow( max( u, 1e-3 ), 0.25 ) / ${LENGTH.toFixed(1)};
	float dx = cos( a ) * 0.95 * amp + sin( a ) * dampdx + cos( b ) * 2.3 * amp * 0.22;
	float dy = cos( a ) * 0.18 * amp - cos( b ) * 0.55 * amp * 0.22;
	return vec3( z, dx, dy );
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
vec3 flagW = flagWave( position );
objectNormal = normalize( vec3( - flagW.y, - flagW.z, 1.0 ) );`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
float flagU = position.x / ${LENGTH.toFixed(1)};
transformed.z += flagW.x;
transformed.x -= flagU * flagU * 0.35;
transformed.y -= flagU * flagU * 0.3;
vFlag = vec2( position.x / ${HEIGHT.toFixed(1)}, 1.0 + position.y / ${HEIGHT.toFixed(1)} );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vFlag;
// The flag in units of its height (2 long): stripes, the crescent and the eight-pointed star.
vec3 flagColor( vec2 p ) {
	float fw = max( fwidth( p.y ), 1e-4 );
	vec3 blue = ${glslRgb(FLAG_BLUE)};
	vec3 red = ${glslRgb(FLAG_RED)};
	vec3 green = ${glslRgb(FLAG_GREEN)};
	vec3 c = mix( green, red, smoothstep( 1.0 / 3.0 - fw, 1.0 / 3.0 + fw, p.y ) );
	c = mix( c, blue, smoothstep( 2.0 / 3.0 - fw, 2.0 / 3.0 + fw, p.y ) );
	float outer = 1.0 - smoothstep( 0.15 - fw, 0.15 + fw, length( p - vec2( 0.94, 0.5 ) ) );
	float inner = 1.0 - smoothstep( 0.125 - fw, 0.125 + fw, length( p - vec2( 0.975, 0.5 ) ) );
	vec2 q = p - vec2( 1.1, 0.5 );
	float r = length( q );
	float ang = r > 1e-4 ? atan( q.x, q.y ) : 0.0;
	float edge = mix( 0.07, 0.036, abs( fract( ang * 8.0 / 6.2832 + 0.5 ) - 0.5 ) * 2.0 );
	float star = 1.0 - smoothstep( edge - fw, edge + fw, r );
	return mix( c, vec3( ${FLAG_WHITE.toFixed(3)} ), max( outer * ( 1.0 - inner ), star ) );
}`,
      )
      .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb = flagColor( vFlag );')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.12 * cityLights;',
      );
  });
  return material;
}
