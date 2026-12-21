import { AdditiveBlending, BufferGeometry, Float32BufferAttribute, Mesh, ShaderMaterial, type Texture } from 'three';
import { TEA } from './layout';
import { steamTexture } from './textures';

/*
 * Steam curling up from the tea: a few soft wisps that rise, sway, widen and
 * fade, each facing the camera, lit warm by the lamp.
 */

const VERT = /* glsl */ `
attribute vec3 aWisp; // corner x (-1..1), corner y (0..1), seed
uniform float uTime;
varying vec2 vUv;
varying float vAlpha;
void main() {
	float seed = aWisp.z;
	float life = fract( uTime * ( 0.16 + 0.05 * fract( seed * 7.3 ) ) + seed );
	float rise = life * 0.2;
	float sway = sin( uTime * 0.9 + seed * 11.0 ) * 0.012 * ( 0.4 + life );
	float width = 0.035 + life * 0.06;
	vec3 center = vec3( sway, 0.1 + rise, sway * 0.6 );
	// Billboard: corners along the camera's right and up.
	vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
	vec3 up = vec3( 0.0, 1.0, 0.0 );
	vec3 p = center + right * aWisp.x * width + up * aWisp.y * ( 0.09 + life * 0.08 );
	gl_Position = projectionMatrix * modelViewMatrix * vec4( p, 1.0 );
	vUv = vec2( aWisp.x * 0.5 + 0.5, aWisp.y * 0.5 + fract( seed * 3.1 ) - uTime * 0.03 );
	vAlpha = sin( life * 3.14159 ) * ( 0.55 + 0.45 * fract( seed * 5.7 ) );
}`;

const FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uStrength;
varying vec2 vUv;
varying float vAlpha;
void main() {
	float a = texture2D( uMap, vUv ).r * vAlpha * smoothstep( 0.0, 0.3, 1.0 - abs( vUv.x * 2.0 - 1.0 ) );
	gl_FragColor = vec4( vec3( 1.0, 0.8, 0.62 ) * a * uStrength, 1.0 );
}`;

export class Steam {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly map: Texture;

  constructor() {
    const wisps = 5;
    const pos: number[] = [];
    const attr: number[] = [];
    const index: number[] = [];
    for (let w = 0; w < wisps; w++) {
      const seed = (w + 0.5) / wisps;
      const base = w * 4;
      for (const [cx, cy] of [
        [-1, 0],
        [1, 0],
        [1, 1],
        [-1, 1],
      ]) {
        pos.push(0, 0, 0);
        attr.push(cx, cy, seed);
      }
      index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('aWisp', new Float32BufferAttribute(attr, 3));
    g.setIndex(index);
    this.map = steamTexture();
    this.material = new ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uTime: { value: 0 }, uMap: { value: this.map }, uStrength: { value: 0.5 } },
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    this.mesh = new Mesh(g, this.material);
    this.mesh.position.set(TEA.x, TEA.y, TEA.z);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = 'intro-steam';
  }

  update(time: number): void {
    this.material.uniforms.uTime.value = time;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.map.dispose();
  }
}
