import {
  DepthTexture,
  DoubleSide,
  LessEqualCompare,
  LinearFilter,
  Matrix4,
  MeshBasicMaterial,
  OrthographicCamera,
  RedFormat,
  ShaderChunk,
  UnsignedByteType,
  UnsignedIntType,
  Vector3,
  WebGLRenderTarget,
  type Camera,
  type Material,
  type Mesh,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { patchMaterial } from './patches';
import { QUALITY } from './quality';

/*
 * Shadows for the far city. The sun's own shadow map covers only the few
 * hundred meters ahead of the camera, where shadows need to be sharp; beyond
 * it, buildings would stand unshadowed, flat-lit like toys. This second map
 * covers several kilometers around the camera at a couple of meters per texel.
 * Buildings don't move, so it is drawn only when the sun moves or the camera
 * travels far from where it was last drawn, not every frame.
 */
const SIZE = QUALITY.farShadowMap; // texels across
const HALF = 3000; // meters from the center to each edge (about 2 m per texel at full quality)
const RECENTER = 500; // the center snaps to this grid, so it is redrawn only after traveling this far
const DEPTH = 6000; // meters from the center to the shadow camera, along the sun
const MIN_TURN = 0.002; // radians the sun moves before the map is redrawn
const LAYER = 5; // casters are on this layer

export const farShadowUniforms = {
  farShadowMap: { value: null as DepthTexture | null },
  /** From the view camera's space to the far map's texture space (updated every frame). */
  farShadowMatrix: { value: new Matrix4() },
  farShadowOn: { value: 0 },
  farShadowTexel: { value: 1 / SIZE },
  farShadowNormalBias: { value: ((HALF * 2) / SIZE) * 1.2 },
};

const TEXTURE_SPACE = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);

export class FarShadow {
  private readonly target: WebGLRenderTarget;
  private readonly camera = new OrthographicCamera(-HALF, HALF, HALF, -HALF, 1, DEPTH * 2);
  private readonly depthOnly = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide });
  private readonly worldToMap = new Matrix4();
  private readonly lastSun = new Vector3();
  private readonly center = new Vector3(Infinity, 0, Infinity);
  private readonly next = new Vector3();

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
  ) {
    const depth = new DepthTexture(SIZE, SIZE, UnsignedIntType);
    depth.compareFunction = LessEqualCompare; // a shadow sampler: hardware filtered comparisons
    depth.minFilter = depth.magFilter = LinearFilter;
    this.target = new WebGLRenderTarget(SIZE, SIZE, { format: RedFormat, type: UnsignedByteType, depthTexture: depth });
    this.camera.layers.set(LAYER);
    farShadowUniforms.farShadowMap.value = depth;
  }

  /** Static shadow casters under `root` (everything there that casts a shadow) go into the far map. */
  addCasters(root: Object3D): void {
    root.traverse((o) => {
      if ((o as Mesh).isMesh && o.castShadow) o.layers.enable(LAYER);
    });
  }

  /** Redraws the map on the next update (after casters are added). */
  invalidate(): void {
    this.lastSun.set(0, 0, 0);
  }

  /** Redraws the map if the sun or the camera has moved far enough, then aims it at the view. */
  update(sun: Vector3, sunVisible: boolean, camera: Camera): void {
    farShadowUniforms.farShadowOn.value = sunVisible ? 1 : 0;
    if (!sunVisible) return;
    const p = camera.position;
    this.next.set(Math.round(p.x / RECENTER) * RECENTER, 0, Math.round(p.z / RECENTER) * RECENTER);
    if (!this.next.equals(this.center) || this.lastSun.angleTo(sun) > MIN_TURN || this.lastSun.lengthSq() === 0) {
      this.center.copy(this.next);
      this.lastSun.copy(sun);
      this.draw(sun);
    }
    camera.updateMatrixWorld(); // this frame's view, or the shadows trail behind when moving fast
    farShadowUniforms.farShadowMatrix.value.multiplyMatrices(this.worldToMap, camera.matrixWorld);
  }

  private draw(sun: Vector3): void {
    const cam = this.camera;
    cam.position.copy(this.center).addScaledVector(sun, DEPTH);
    cam.up.set(0, 1, 0);
    if (Math.abs(sun.y) > 0.999) cam.up.set(0, 0, -1);
    cam.lookAt(this.center);
    cam.updateMatrixWorld();
    this.worldToMap.multiplyMatrices(TEXTURE_SPACE, cam.projectionMatrix).multiply(cam.matrixWorldInverse);

    const r = this.renderer;
    const previousTarget = r.getRenderTarget();
    const previousOverride = this.scene.overrideMaterial;
    const shadowAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false; // the near map is not affected; don't redraw it here
    this.scene.overrideMaterial = this.depthOnly;
    r.setRenderTarget(this.target);
    r.clear(true, true, false);
    r.render(this.scene, cam);
    this.scene.overrideMaterial = previousOverride;
    r.shadowMap.autoUpdate = shadowAuto;
    r.setRenderTarget(previousTarget);
  }
}

// three.js's lighting with one line added: the sun dimmed by the far map.
const LIGHTS_BEGIN = ShaderChunk.lights_fragment_begin.replace(
  'vDirectionalShadowCoord[ i ] ) : 1.0;',
  'vDirectionalShadowCoord[ i ] ) : 1.0;\n\t\tdirectLight.color *= farShadowFactor;',
);
if (LIGHTS_BEGIN === ShaderChunk.lights_fragment_begin) console.warn('Far shadows: three.js lighting chunk changed; far shadows are off.');

/**
 * Lets a material take sunlight away where the far map is in shadow, outside
 * the area the near shadow map covers (blending across its edge).
 */
export function addFarShadow(material: Material): void {
  patchMaterial(material, 'far-shadow', (shader) => {
    Object.assign(shader.uniforms, farShadowUniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <lights_pars_begin>',
        /* glsl */ `#include <lights_pars_begin>
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform sampler2DShadow farShadowMap;
uniform mat4 farShadowMatrix;
uniform float farShadowOn;
uniform float farShadowTexel;
uniform float farShadowNormalBias;
#endif`,
      )
      .replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `float farShadowFactor = 1.0;
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
if ( receiveShadow && farShadowOn > 0.5 ) {
	vec3 nearCoord = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
	float nearIn = smoothstep( 0.0, 0.08, min( min( nearCoord.x, 1.0 - nearCoord.x ), min( nearCoord.y, 1.0 - nearCoord.y ) ) );
	if ( nearIn < 1.0 ) {
		vec3 fc = ( farShadowMatrix * vec4( - vViewPosition + normalize( nonPerturbedNormal ) * farShadowNormalBias, 1.0 ) ).xyz;
		float edge = smoothstep( 0.0, 0.03, min( min( fc.x, 1.0 - fc.x ), min( fc.y, 1.0 - fc.y ) ) );
		if ( edge > 0.0 ) {
			float t = farShadowTexel * 0.5;
			float z = fc.z - 2e-5;
			float lit = 0.25 * (
				texture( farShadowMap, vec3( fc.xy + vec2( - t, - t ), z ) ) +
				texture( farShadowMap, vec3( fc.xy + vec2( t, - t ), z ) ) +
				texture( farShadowMap, vec3( fc.xy + vec2( - t, t ), z ) ) +
				texture( farShadowMap, vec3( fc.xy + vec2( t, t ), z ) ) );
			farShadowFactor = mix( 1.0, mix( lit, 1.0, nearIn ), edge );
		}
	}
}
#endif
${LIGHTS_BEGIN}`,
      );
  });
}
