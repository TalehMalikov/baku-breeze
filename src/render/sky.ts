import {
  Color,
  DataTexture,
  FloatType,
  LinearFilter,
  Mesh,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  Vector3,
  WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const SKY_SIZE = 10000; // box edge in meters; its corners must stay inside the camera's far plane
export const HORIZON_SAMPLES = 64; // horizon colors around the compass, for the haze
const HORIZON_ELEVATION = 1.5; // degrees: where the haze color is sampled
const HAZE_GLOW_CAP = 1.35; // brightest haze, relative to the median horizon
const ENV_MAX_RADIANCE = 1.5; // linear cap on the sky while baking the environment map
const SKY_DISPLAY_MAX = 10; // linear cap on screen: the sun still reads white, but its glow doesn't flood the bloom

// Extra terms added to the Preetham sky: a night sky (deep blue overhead, the
// city's glow near the horizon) and a tamer sun disc so bloom stays sane.
const NIGHT_UNIFORMS = /* glsl */ `
uniform vec3 nightZenith;
uniform vec3 nightHorizon;
uniform float sunDiscScale;
uniform float twilight;
uniform float maxRadiance;
uniform float overcast;
uniform vec3 overcastColor;
`;

// Winter's low overcast (season.ts), over everything else: a soft gray lid, brighter overhead
// than at the horizon and a little brighter where the sun is behind it, faintly mottled by the
// cloud base; below the horizon (in the baked reflections) the snowy city, dimmer.
const OVERCAST = /* glsl */ `
			if ( overcast > 0.0 ) {
				float up = max( direction.y, 0.0 );
				float behind = pow( max( cosTheta, 0.0 ), 6.0 ) * 0.3 * smoothstep( -0.1, 0.15, vSunDirection.y );
				vec2 cuv = direction.xz / max( direction.y, 0.04 ) * 0.7 + vec2( time * 0.0011, time * 0.0035 );
				float mottle = 0.5 + 0.3 * noise( cuv * 2.3 ) + 0.2 * noise( cuv * 7.1 + 3.0 );
				vec3 lid = overcastColor * ( ( 1.0 + up ) * 0.5 + behind ) * ( 0.9 + 0.2 * mottle * smoothstep( 0.0, 0.15, direction.y ) );
				if ( direction.y < 0.0 ) lid = overcastColor * mix( 0.5, 0.36, smoothstep( 0.0, -0.4, direction.y ) );
				texColor = mix( texColor, lid, overcast );
			}
`;

// Twilight sky (linear, before exposure), which the Preetham model lacks: blue
// overhead, a warm band low toward the set sun, a cooler one opposite.
const TWILIGHT = /* glsl */ `
			if ( twilight > 0.0 ) {
				vec2 dirFlat = normalize( direction.xz + vec2( 1e-5 ) );
				vec2 sunFlat = normalize( vSunDirection.xz + vec2( 1e-5 ) );
				float toward = pow( dot( dirFlat, sunFlat ) * 0.5 + 0.5, 3.0 );
				float low = exp( - max( direction.y, 0.0 ) * 5.0 );
				vec3 band = mix( vec3( 0.006, 0.008, 0.02 ), vec3( 0.05, 0.022, 0.009 ), toward );
				texColor += twilight * ( vec3( 0.0035, 0.0075, 0.02 ) + band * low );
			}
`;

/**
 * Preetham sky with drifting clouds, plus an environment map baked from it
 * (ambient light for materials) and a ring of horizon colors (the haze color
 * in every direction, so distant ground melts into the sky behind it).
 */
export class Atmosphere {
  readonly sky = new Sky();
  /** Horizon color by compass direction (u = azimuth / 360, clockwise from north). */
  readonly horizon: DataTexture;
  /** Average horizon color, for anything that uses plain fog. */
  readonly horizonAverage = new Color();
  private readonly pmrem: PMREMGenerator;
  private readonly envScene = new Scene();
  private envTarget: ReturnType<PMREMGenerator['fromScene']> | null = null;
  private readonly horizonTarget: WebGLRenderTarget | null;
  private readonly horizonCamera = new PerspectiveCamera(1, 1, 1, SKY_SIZE * 2);
  private readonly horizonPixels = new Float32Array(HORIZON_SAMPLES * 4);
  private readonly dir = new Vector3();

  constructor(private readonly renderer: WebGLRenderer) {
    const material = this.sky.material;
    const u = material.uniforms;
    u.turbidity.value = 2.2;
    u.rayleigh.value = 1.2;
    u.mieCoefficient.value = 0.0015;
    u.mieDirectionalG.value = 0.76;
    u.cloudCoverage.value = 0.3;
    u.cloudDensity.value = 0.35;
    u.nightZenith = { value: new Color(0, 0, 0) };
    u.nightHorizon = { value: new Color(0, 0, 0) };
    u.sunDiscScale = { value: 0.0011 };
    u.twilight = { value: 0 };
    u.maxRadiance = { value: SKY_DISPLAY_MAX };
    u.overcast = { value: 0 };
    u.overcastColor = { value: new Color(0, 0, 0) };
    material.fragmentShader = material.fragmentShader
      .replace('uniform float time;', `uniform float time;\n${NIGHT_UNIFORMS}`)
      .replace(
        'vec3 sundiscColor = ( 760.0 * sundisc ) * min( vSunE * Fex, 80.0 );',
        'vec3 sundiscColor = ( 760.0 * sundisc ) * min( vSunE * Fex, 80.0 ) * sunDiscScale;',
      )
      .replace('gl_FragColor = vec4( texColor, 1.0 );', `${OVERCAST}\n\t\t\tgl_FragColor = vec4( min( texColor, vec3( maxRadiance ) ), 1.0 );`)
      .replace(
        'vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor + vec3( 0.0, 0.0003, 0.00075 );',
        `vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor + vec3( 0.0, 0.0003, 0.00075 );
			// The city's glow hugs the horizon; overhead the sky stays deep blue.
			texColor += mix( nightHorizon, nightZenith, 1.0 - exp( - max( direction.y, 0.0 ) * 7.0 ) );
${TWILIGHT}`,
      );

    this.sky.scale.setScalar(SKY_SIZE);
    this.sky.renderOrder = -2; // draw first; it doesn't write depth
    this.sky.frustumCulled = false;

    // A second mesh sharing the sky's material, used for baking.
    const envSky = new Mesh(this.sky.geometry, material);
    envSky.scale.setScalar(SKY_SIZE);
    this.envScene.add(envSky);
    this.pmrem = new PMREMGenerator(renderer);

    this.horizon = new DataTexture(new Float32Array(HORIZON_SAMPLES * 4), HORIZON_SAMPLES, 1, RGBAFormat, FloatType);
    this.horizon.wrapS = RepeatWrapping;
    this.horizon.magFilter = LinearFilter;
    this.horizon.minFilter = LinearFilter;
    // Reading float pixels back needs this extension; without it the haze uses one color.
    this.horizonTarget = renderer.extensions.has('EXT_color_buffer_float')
      ? new WebGLRenderTarget(HORIZON_SAMPLES, 1, { type: FloatType, depthBuffer: false })
      : null;
    // Each sample renders into one pixel; the scissor keeps the clear from wiping the others.
    if (this.horizonTarget) this.horizonTarget.scissorTest = true;
  }

  /** Night sky colors (linear, before exposure). */
  setNight(zenith: Color, horizonGlow: Color): void {
    this.sky.material.uniforms.nightZenith.value.copy(zenith);
    this.sky.material.uniforms.nightHorizon.value.copy(horizonGlow);
  }

  /** Winter's overcast: how much of it (0 in summer) and its brightness overhead (linear, before exposure). */
  setOvercast(amount: number, color: Color): void {
    this.sky.material.uniforms.overcast.value = amount;
    this.sky.material.uniforms.overcastColor.value.copy(color);
  }

  /** How much twilight color to add (0 by day and at full night). */
  setTwilight(amount: number): void {
    this.sky.material.uniforms.twilight.value = amount;
  }

  /** Moves the sun in the sky, then re-bakes the environment map and the horizon colors. */
  setSunDirection(direction: Vector3): Texture {
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(direction);

    // The sun disc is far too bright for an environment map, so hide it while baking,
    // and cap the glow around a low sun so it doesn't flood reflections and ambient light.
    u.showSunDisc.value = 0;
    u.maxRadiance.value = ENV_MAX_RADIANCE;
    const previous = this.envTarget;
    this.envTarget = this.pmrem.fromScene(this.envScene, 0, 1, SKY_SIZE);
    previous?.dispose();
    this.bakeHorizon();
    u.showSunDisc.value = 1;
    u.maxRadiance.value = SKY_DISPLAY_MAX;

    return this.envTarget.texture;
  }

  /** Renders the sky just above the horizon in every compass direction and reads it back. */
  private bakeHorizon(): void {
    const target = this.horizonTarget;
    const data = this.horizon.image.data as Float32Array;
    if (target) {
      const r = this.renderer;
      const previous = r.getRenderTarget();
      const el = (HORIZON_ELEVATION * Math.PI) / 180;
      for (let i = 0; i < HORIZON_SAMPLES; i++) {
        const az = ((i + 0.5) / HORIZON_SAMPLES) * Math.PI * 2;
        this.dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
        this.horizonCamera.lookAt(this.dir);
        this.horizonCamera.updateMatrixWorld();
        target.viewport.set(i, 0, 1, 1);
        target.scissor.set(i, 0, 1, 1);
        r.setRenderTarget(target);
        r.render(this.envScene, this.horizonCamera);
      }
      r.readRenderTargetPixels(target, 0, 0, HORIZON_SAMPLES, 1, this.horizonPixels);
      r.setRenderTarget(previous);
      data.set(this.horizonPixels);
      // A broken sample (some phone GPUs let NaN through where computers clamp it) would make
      // the average, and with it the haze over the whole city, NaN.
      for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) data[i] = 0;

      // The glow right around a low sun is far brighter than the haze it stands for;
      // cap each bearing at a few times the typical horizon so the haze doesn't glare.
      const lum = (i: number) => 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
      const sorted = Array.from({ length: HORIZON_SAMPLES }, (_, i) => lum(i)).sort((a, b) => a - b);
      const cap = sorted[HORIZON_SAMPLES >> 1] * HAZE_GLOW_CAP;
      for (let i = 0; i < HORIZON_SAMPLES; i++) {
        const l = lum(i);
        if (l <= cap) continue;
        const k = cap / l;
        data[i * 4] *= k;
        data[i * 4 + 1] *= k;
        data[i * 4 + 2] *= k;
      }
    }
    let rr = 0;
    let gg = 0;
    let bb = 0;
    for (let i = 0; i < HORIZON_SAMPLES; i++) {
      rr += data[i * 4];
      gg += data[i * 4 + 1];
      bb += data[i * 4 + 2];
    }
    this.horizonAverage.setRGB(rr / HORIZON_SAMPLES, gg / HORIZON_SAMPLES, bb / HORIZON_SAMPLES);
    if (!target) {
      for (let i = 0; i < HORIZON_SAMPLES; i++) {
        data.set([this.horizonAverage.r, this.horizonAverage.g, this.horizonAverage.b, 1], i * 4);
      }
    }
    this.horizon.needsUpdate = true;
  }

  /** Per-frame update: keeps the sky centered on the camera and drifts the clouds. */
  update(elapsedSeconds: number, cameraPosition: Vector3): void {
    this.sky.position.copy(cameraPosition);
    this.sky.material.uniforms.time.value = elapsedSeconds;
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.horizonTarget?.dispose();
    this.horizon.dispose();
    this.pmrem.dispose();
  }
}
