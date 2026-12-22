import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGFormat,
  UnsignedByteType,
  Vector3,
  Vector4,
  ClampToEdgeWrapping,
  type Material,
  type Texture,
} from 'three';
import { cityLightUniforms, patchMaterial } from './patches';
import { QUALITY } from './quality';

/**
 * Street lamps light the ground, the lower floors of buildings and whatever
 * passes underneath through one baked map: for every couple of meters of the
 * city, how much light falls there from the classic lanterns (red channel)
 * and the tall modern street lights (green). Shaders sample it at their world
 * position, so each lamp throws its own pool of light with dark gaps between
 * them, the way a street looks at night, at the cost of one texture read.
 */

const TEXEL = 2; // meters per texel
const MAX_SIZE = 4096;
const MARGIN = 40; // meters of map around the outermost lamps

// Per kind: lamp height (where the light comes from), reach (meters), brightness at the foot.
const KINDS = [
  { height: 4.0, reach: 11, peak: 0.5 }, // classic lanterns: warm globes on low posts
  { height: 8.4, reach: 26, peak: 1.0 }, // modern street lights: LED heads over the road
  { height: 9.6, reach: 24, peak: 0.75 }, // the Boulevard's double-arm LED lamps
  { height: 6.0, reach: 15, peak: 0.6 }, // the Boulevard's four-globe lamps
  { height: 16, reach: 45, peak: 0.2 }, // floodlights on tall masts (Azadliq Square): a broad, even wash
];
// Where the lights are aimed: the modern heads hang out over the road.
const REACH_OUT = [0, 2.2, 0, 0, 0];
// Which channel each kind lights: warm globes (red) or LEDs (green).
const CHANNEL = [0, 1, 1, 0, 1];
const FULL = 1.6; // map value 255: a lamp's peak plus most of a neighbor's

/** Shared by every lamp-lit material. */
export const lampLightUniforms = {
  lampMap: { value: null as Texture | null },
  lampRect: { value: new Vector4(0, 0, 1, 1) }, // x0, z0, 1 / width, 1 / depth (meters)
};

/**
 * The player's car's headlights after dark: where they are (world) and how bright (w: 0 off), and which way
 * they point. Not on phones.
 */
export const carBeamUniforms = {
  carBeam: { value: new Vector4(0, 0, 0, 0) },
  carBeamDir: { value: new Vector3(0, 0, -1) },
};
const BEAM = !QUALITY.low;
/** GLSL: adds the headlights' light at world point `w` on a surface facing `n` to lampLight. Dipped: little above the horizon. */
const beamSample = (w: string, n: string): string =>
  BEAM
    ? /* glsl */ `
	if ( carBeam.w > 0.0 ) {
		vec3 beamTo = ${w}.xyz - carBeam.xyz;
		float beamD = length( beamTo ) + 1e-3;
		beamTo /= beamD;
		vec2 beamFwd = normalize( carBeamDir.xz );
		float beamAhead = dot( beamTo.xz, beamFwd );
		float beamSide = abs( dot( beamTo.xz, vec2( - beamFwd.y, beamFwd.x ) ) );
		float beamUp = beamTo.y - carBeamDir.y;
		float beamCone = step( 0.0, beamAhead ) * ( 1.0 - smoothstep( 0.05, 0.8, beamSide ) ) * ( 1.0 - 0.93 * smoothstep( -0.015, 0.035, beamUp ) );
		float beamFace = 0.35 + 0.65 * max( dot( normalize( ${n} ), - beamTo ), 0.0 );
		lampLight += vec3( 1.0, 0.93, 0.82 ) * ( carBeam.w * beamCone * beamFace * smoothstep( 0.0, 11.0, beamD ) / ( 1.0 + beamD * beamD * 0.006 ) * ( 1.0 - smoothstep( 45.0, 75.0, beamD ) ) );
	}`
    : '';

type BakedLamp = { x: number; z: number; kind: number; heading: number };
const landmarkLamps: BakedLamp[] = [];

/** Lamps a landmark draws itself (Highland Park's stairs), whose light joins the map when it is baked. */
export function addLandmarkLamps(lamps: readonly BakedLamp[]): void {
  landmarkLamps.push(...lamps);
}

/** Bakes the map from the lamps (positions in meters, heading in degrees toward the road). */
export function bakeLampLight(streetLamps: readonly BakedLamp[]): void {
  const lamps = landmarkLamps.length ? streetLamps.concat(landmarkLamps) : streetLamps;
  if (!lamps.length) return;
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const l of lamps) {
    x0 = Math.min(x0, l.x);
    z0 = Math.min(z0, l.z);
    x1 = Math.max(x1, l.x);
    z1 = Math.max(z1, l.z);
  }
  x0 -= MARGIN;
  z0 -= MARGIN;
  x1 += MARGIN;
  z1 += MARGIN;
  const texel = Math.max(TEXEL, (x1 - x0) / MAX_SIZE, (z1 - z0) / MAX_SIZE);
  const w = Math.ceil((x1 - x0) / texel);
  const h = Math.ceil((z1 - z0) / texel);
  const light = [new Float32Array(w * h), new Float32Array(w * h)];

  for (const l of lamps) {
    const kind = KINDS[l.kind] ?? KINDS[1];
    const out = REACH_OUT[l.kind] ?? 0;
    const a = (l.heading * Math.PI) / 180;
    const cx = l.x + Math.sin(a) * out;
    const cz = l.z + Math.cos(a) * out;
    const field = light[CHANNEL[l.kind] ?? 1];
    const h2 = kind.height * kind.height;
    const r = Math.ceil(kind.reach / texel);
    const gx = Math.floor((cx - x0) / texel);
    const gz = Math.floor((cz - z0) / texel);
    for (let j = Math.max(gz - r, 0); j <= Math.min(gz + r, h - 1); j++) {
      const dz = z0 + (j + 0.5) * texel - cz;
      for (let i = Math.max(gx - r, 0); i <= Math.min(gx + r, w - 1); i++) {
        const dx = x0 + (i + 0.5) * texel - cx;
        const d2 = dx * dx + dz * dz;
        const d = Math.sqrt(d2);
        if (d >= kind.reach) continue;
        // A point source over flat ground (cosine over distance squared), fading out at the reach.
        const cos3 = (h2 / (h2 + d2)) ** 1.5;
        const t = d / kind.reach;
        const fade = t < 0.55 ? 1 : 1 - ((t - 0.55) / 0.45) ** 2;
        field[j * w + i] += kind.peak * cos3 * fade;
      }
    }
  }

  const data = new Uint8Array(w * h * 2);
  for (let k = 0; k < w * h; k++) {
    // Overlapping pools add up but saturate softly, like an eye adapting to a bright square.
    data[k * 2] = Math.round(255 * Math.min(light[0][k] / FULL, 1));
    data[k * 2 + 1] = Math.round(255 * Math.min(light[1][k] / FULL, 1));
  }
  const texture = new DataTexture(data, w, h, RGFormat, UnsignedByteType);
  texture.wrapS = texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.unpackAlignment = 2;
  texture.needsUpdate = true;
  lampLightUniforms.lampMap.value = texture;
  lampLightUniforms.lampRect.value.set(x0, z0, 1 / (w * texel), 1 / (h * texel));
}

export interface LampLightOptions {
  /**
   * For walls: a GLSL expression for the height above the ground in meters.
   * Walls catch the light from the side, mostly below the lamp heads.
   */
  height?: string;
  /**
   * For small things (people, cars, leaves): read the map once per vertex, a
   * step to the side each vertex faces, which is much cheaper than per pixel
   * on dense geometry and overdraw like foliage.
   */
  perVertex?: boolean;
  /** Overall strength (1 for the ground). */
  strength?: number;
}

/** Light colors (linear): the lanterns are an amber like old sodium lamps, the LED street lights a warm white. */
const CLASSIC = 'vec3( 1.0, 0.6, 0.28 )';
const MODERN = 'vec3( 1.0, 0.78, 0.54 )';
// Light falling on a white surface under a lamp, before exposure (cityLights is 0.7 at full night).
const LAMP_RADIANCE = 0.75;

const UNIFORMS = `uniform sampler2D lampMap;\nuniform vec4 lampRect;\nuniform float lampCityLights;${BEAM ? '\nuniform vec4 carBeam;\nuniform vec3 carBeamDir;' : ''}`;

/** GLSL: the lamp light (linear color) at world point `w` on a surface facing `n`. */
function lampSample(w: string, n: string, height: string | null, strength: number, vertex = false): string {
  // Vertex shaders have no screen derivatives to pick a mip level from.
  const fetch = (uv: string) => (vertex ? `textureLod( lampMap, ${uv}, 0.0 )` : `texture( lampMap, ${uv} )`);
  const facing = height === null
    ? `vec2 l = ${fetch(`( ${w}.xz - lampRect.xy ) * lampRect.zw`)}.rg;`
    : /* glsl */ `vec3 ln = normalize( ${n} );
	// In front of the surface, where the street and its lamps are.
	vec2 lp = ${w}.xz + normalize( ln.xz + 1e-4 ) * 2.5;
	vec2 l = ${fetch('( lp - lampRect.xy ) * lampRect.zw')}.rg;
	float lh = ${height};
	// Lanterns light the ground floor; the tall street lights reach the first few storeys.
	l *= vec2( exp( - max( lh - 3.0, 0.0 ) / 3.0 ), exp( - max( lh - 7.0, 0.0 ) / 5.0 ) );
	l *= ln.y > 0.5 ? 0.35 : 0.7;`;
  return `${facing}
	vec3 lampLight = ( l.r * ${CLASSIC} + l.g * ${MODERN} ) * ${(strength * 1.6).toFixed(4)};${beamSample(w, n)}`;
}

/**
 * Lights the material with the street lamps after dark. Ground surfaces read
 * the map where they are; walls and small things read it a little in front of
 * themselves, walls fading with height above the lamps.
 */
export function addLampLight(material: Material, options: LampLightOptions = {}): void {
  const strength = (options.strength ?? 1) * LAMP_RADIANCE;
  const mode = options.perVertex ? 'vertex' : options.height !== undefined ? 'wall' : 'ground';
  patchMaterial(material, `lamp-light-${mode}-${strength.toFixed(3)}`, (shader) => {
    shader.uniforms.lampMap = lampLightUniforms.lampMap;
    shader.uniforms.lampRect = lampLightUniforms.lampRect;
    if (BEAM) Object.assign(shader.uniforms, carBeamUniforms);
    // Under its own name: other patches on the same material may declare cityLights.
    shader.uniforms.lampCityLights = cityLightUniforms.cityLights;
    const world = /* glsl */ `
	vec4 lw = vec4( transformed, 1.0 );
	vec3 ln0 = objectNormal;
	#ifdef USE_INSTANCING
	lw = instanceMatrix * lw;
	ln0 = mat3( instanceMatrix ) * ln0;
	#endif
	lw = modelMatrix * lw;
	ln0 = mat3( modelMatrix ) * ln0;`;
    if (mode === 'vertex') {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${UNIFORMS}\nvarying vec3 vLampLight;`)
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>\nvLampLight = vec3( 0.0 );\nif ( lampCityLights > 0.0 ) {${world}\n\t${lampSample('lw', 'ln0', options.height ?? '0.0', strength, true)}\n\tvLampLight = lampLight;\n}`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float lampCityLights;\nvarying vec3 vLampLight;')
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vLampLight * ( lampCityLights / 0.7 );',
        );
      return;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLampWorld;\nvarying vec3 vLampNormal;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n{${world}\n\tvLampWorld = lw.xyz;\n\tvLampNormal = ln0;\n}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${UNIFORMS}\nvarying vec3 vLampWorld;\nvarying vec3 vLampNormal;`)
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( lampCityLights > 0.0 ) {
	${lampSample('vLampWorld', 'vLampNormal', mode === 'wall' ? options.height! : null, strength)}
	totalEmissiveRadiance += diffuseColor.rgb * lampLight * ( lampCityLights / 0.7 );
}`,
      );
  });
}
