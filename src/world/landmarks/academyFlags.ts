import {
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Sphere,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { FLAG_BLUE, FLAG_GREEN, FLAG_RED, FLAG_WHITE, glslRgb } from './flagColors';
import { nearOnly } from './nearOnly';

const LENGTH = 1.6;
const HEIGHT = 0.8;

export interface FlagPole {
  /** Foot of the pole (world). */
  x: number;
  y: number;
  z: number;
  height: number;
  /** Direction the cloth flies (radians in x/z, atan2(dz, dx)). */
  heading: number;
  /** 0: the Azerbaijani flag, 1: the Academy's white flag. */
  kind: number;
}

/**
 * The two flags in the Academy's south garden by the entrance: the national
 * flag and the Academy's white one, small cloths on thin steel poles. Cloths
 * are one instanced mesh rippling in the shader; poles one mesh.
 */
export function createAcademyFlags(poles: FlagPole[]): Group {
  const group = new Group();
  group.name = 'academy-flags';
  if (poles.length === 0) return group;
  const steel = new MeshStandardMaterial({ color: 0xdcdcdc, metalness: 0.8, roughness: 0.35 });
  const parts = poles.map((p) => {
    const g = new CylinderGeometry(0.03, 0.045, p.height, 8, 1, false);
    g.translate(p.x, p.y + p.height / 2, p.z);
    const ball = new CylinderGeometry(0.05, 0.05, 0.08, 8);
    ball.translate(p.x, p.y + p.height + 0.04, p.z);
    return mergeGeometries([g, ball]);
  });
  const poleMesh = new Mesh(mergeGeometries(parts), steel);
  poleMesh.name = 'academy-flagpoles';
  poleMesh.castShadow = true;
  group.add(nearOnly(poleMesh, 320, 0));

  const cloth = new InstancedMesh(clothGeometry(), clothMaterial(), poles.length);
  cloth.name = 'academy-flag-cloth';
  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  poles.forEach((p, i) => {
    q.setFromAxisAngle(up, -p.heading);
    m.compose(new Vector3(p.x + Math.cos(p.heading) * 0.05, p.y + p.height - 0.12, p.z + Math.sin(p.heading) * 0.05), q, new Vector3(1, 1, 1));
    cloth.setMatrixAt(i, m);
  });
  cloth.instanceMatrix.needsUpdate = true;
  cloth.onBeforeRender = () => (flagTime.value = performance.now() / 1000);
  group.add(nearOnly(cloth, 260, 0));
  return group;
}

const flagTime = { value: 0 };

function clothGeometry(): BufferGeometry {
  const nx = 10;
  const ny = 4;
  const pos: number[] = [];
  const nor: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      pos.push((i / nx) * LENGTH, -(j / ny) * HEIGHT, 0);
      nor.push(0, 0, 1);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      index.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3));
  g.setIndex(index);
  g.boundingSphere = new Sphere(new Vector3(LENGTH / 2, -HEIGHT / 2, 0), LENGTH);
  return g;
}

function clothMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, side: DoubleSide });
  material.name = 'academy-flag';
  patchMaterial(material, 'academy-flag', (shader) => {
    shader.uniforms.flagTime = flagTime;
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float flagTime;
varying vec2 vFlag;
varying float vFlagKind;
vec3 flagWave( vec3 p, float seed ) {
	float u = p.x / ${LENGTH.toFixed(2)};
	float amp = 0.11 * pow( u, 1.2 ) + 0.01;
	float a = p.x * 4.2 - flagTime * 5.3 + p.y * 0.8 + seed;
	float b = p.x * 9.0 - flagTime * 8.7 - p.y * 2.0 + seed * 2.0;
	float z = sin( a ) * amp + sin( b ) * amp * 0.25;
	float dx = cos( a ) * 4.2 * amp + cos( b ) * 9.0 * amp * 0.25;
	float dy = cos( a ) * 0.8 * amp - cos( b ) * 2.0 * amp * 0.25;
	return vec3( z, dx, dy );
}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `#include <beginnormal_vertex>
float flagSeed = float( gl_InstanceID ) * 2.3;
vec3 flagW = flagWave( position, flagSeed );
objectNormal = normalize( vec3( - flagW.y, - flagW.z, 1.0 ) );`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
float flagU = position.x / ${LENGTH.toFixed(2)};
transformed.z += flagW.x;
transformed.y -= flagU * flagU * 0.12;
vFlag = vec2( position.x / ${HEIGHT.toFixed(2)}, 1.0 + position.y / ${HEIGHT.toFixed(2)} );
vFlagKind = float( gl_InstanceID );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
uniform float cityLights;
varying vec2 vFlag;
varying float vFlagKind;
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
}
// The Academy's flag: white with its blue emblem in the middle.
vec3 academyFlag( vec2 p ) {
	float fw = max( fwidth( p.y ), 1e-4 );
	float d = length( p - vec2( 1.0, 0.5 ) );
	float ring = 1.0 - smoothstep( 0.012 - fw, 0.012 + fw, abs( d - 0.22 ) );
	float disc = 1.0 - smoothstep( 0.13 - fw, 0.13 + fw, d );
	return mix( vec3( 0.78, 0.78, 0.76 ), vec3( 0.03, 0.12, 0.35 ), max( ring, disc * 0.85 ) );
}`,
      )
      .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb = vFlagKind < 0.5 ? flagColor( vFlag ) : academyFlag( vFlag );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * 0.1 * cityLights;');
  });
  return material;
}
