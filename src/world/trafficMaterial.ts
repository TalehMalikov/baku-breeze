import { Color, MeshPhysicalMaterial } from 'three';
import { VEHICLE_UNIT, VM_SURFACES } from '../player/models/vehicleParts';
import { addLampLight } from '../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../render/patches';
import { seasonUniforms } from '../render/season';

const f = (v: number): string => v.toFixed(4);

/** GLSL constant tables of the surfaces (see VM in vehicleParts.ts). */
function tables(): string {
  const n = VM_SURFACES.length;
  const surf = VM_SURFACES.map((s) => `vec4( ${s.surf.map(f).join(', ')} )`).join(',\n\t');
  const emit = VM_SURFACES.map((s) => {
    const c = new Color(s.emit);
    return `vec3( ${[c.r, c.g, c.b].map(f).join(', ')} )`;
  }).join(',\n\t');
  const glow = VM_SURFACES.map((s) => `vec2( ${f(s.day)}, ${f(s.night)} )`).join(',\n\t');
  return /* glsl */ `
const vec4 VM_SURF[ ${n} ] = vec4[ ${n} ](
	${surf} );
const vec3 VM_EMIT[ ${n} ] = vec3[ ${n} ](
	${emit} );
const vec2 VM_GLOW[ ${n} ] = vec2[ ${n} ](
	${glow} );`;
}

/**
 * Winter: the slush thrown up off the road. A car being driven is wet all over, glossier and a
 * little darker on its sides, with gray-brown grime sprayed up its lower body (thicker behind the
 * wheels, in streaks); one that has stood a long while has dried off and kept only a little.
 */
const WINTER_GRIME = /* glsl */ `
float vmWet = 0.0;
if ( vmWinter > 0.0 ) {
	float side = 1.0 - abs( ( vec4( normalize( vNormal ), 0.0 ) * viewMatrix ).y );
	float driven = floor( floor( vVmSnow.x * 31.0 + 0.5 ) / 4.0 ) / 7.0;
	float streak = 0.5 + 0.5 * sin( vVmSnow.w * 23.0 + sin( vVmSnow.w * 7.1 ) * 2.5 );
	float grime = ( 1.0 - smoothstep( 0.18, 0.72, vVmSnow.z - streak * 0.12 ) ) * mix( 0.35, 0.8, driven );
	if ( vVmSurf.x > 0.3 && vVmSurf.x < 0.7 ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.075, 0.066, 0.055 ), grime * vmWinter );
	vmWet = side * driven * vmWinter;
	diffuseColor.rgb *= 1.0 - 0.18 * vmWet;
}`;

function replace(source: string, find: string, code: string, before = false): string {
  if (!source.includes(find)) throw new Error(`Shader chunk ${find} not found`);
  return source.replace(find, before ? `${code}\n${find}` : `${find}\n${code}`);
}

/**
 * The one material every traffic vehicle is drawn with. Each vertex says which
 * surface it is (paint, glass, tyre, chrome, a lamp...) and its color, and the
 * shader looks up that surface's roughness, metalness, clearcoat and glow.
 * Only the paint takes the instance color; metallic paints come with 2 added
 * to the red channel (see paintColor). Lamps glow brighter after dark and dim
 * with distance, so a queue of headlights far off stays a row of points.
 */
export function createTrafficMaterial(): MeshPhysicalMaterial {
  const material = new MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.5, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05 });
  material.name = 'traffic-vehicles';
  patchMaterial(material, 'vehicle-surfaces', (shader) => {
    shader.uniforms.vmCityLights = cityLightUniforms.cityLights;
    shader.uniforms.vmWinter = seasonUniforms.winter;
    let vs = shader.vertexShader;
    vs = replace(
      vs,
      '#include <common>',
      /* glsl */ `attribute vec4 vmat;
uniform float vmCityLights;
varying vec3 vVmColor;
varying vec4 vVmSurf;
varying vec3 vVmEmit;
varying float vVmAO;
varying vec4 vVmSnow;
${tables()}`,
    );
    vs = replace(
      vs,
      '#include <begin_vertex>',
      /* glsl */ `{
	int vmId = int( vmat.a * 255.0 + 0.5 );
	// sRGB bytes to linear.
	vec3 c = vmat.rgb;
	vec3 base = mix( c / 12.92, pow( ( c + 0.055 ) / 1.055, vec3( 2.4 ) ), step( 0.04045, c ) );
	vec4 surf = VM_SURF[ vmId ];
	// Winter's snow on it (render/snowCover.ts): how clean it's kept and how much lies on top (packed,
	// see below), and where on the car this is, in meters across, up and along (the nose toward -z).
	vVmSnow = vec4( 1.0, position.xyz * ${f(VEHICLE_UNIT)} );
	#ifdef USE_INSTANCING_COLOR
	vec3 paint = instanceColor.rgb;
	float metallic = step( 1.5, paint.r );
	paint.r -= 2.0 * metallic;
	// In winter the traffic adds 2 x how clean the car is kept (0-7) to green and 2 x its snow load (0-3) to blue.
	vec2 snowState = floor( paint.gb * 0.5 );
	paint.gb -= 2.0 * snowState;
	vVmSnow.x = ( snowState.x * 4.0 + snowState.y ) / 31.0;
	if ( vmId == 0 ) {
		base *= paint;
		// Metallic paint: flakes under the clearcoat tint the reflections and darken the shade.
		surf.xy = mix( surf.xy, vec2( 0.3, 0.5 ), metallic );
	}
	#endif
	vVmColor = base;
	vVmSurf = surf;
	vVmEmit = VM_EMIT[ vmId ] * mix( VM_GLOW[ vmId ].x, VM_GLOW[ vmId ].y, clamp( vmCityLights / 0.7, 0.0, 1.0 ) );
	// Less sky reaches low down, under the sills and in the wheel arches.
	vVmAO = mix( 0.45, 1.0, smoothstep( 0.08, 0.6, position.y * ${f(VEHICLE_UNIT)} ) );
}`,
    );
    shader.vertexShader = vs;
    let fs = shader.fragmentShader;
    fs = replace(fs, '#include <common>', `#define SNOW_VEHICLE\nuniform float vmWinter;\nvarying vec3 vVmColor;\nvarying vec4 vVmSurf;\nvarying vec3 vVmEmit;\nvarying float vVmAO;\nvarying vec4 vVmSnow;`);
    fs = fs.replace('#include <color_fragment>', `diffuseColor.rgb = vVmColor;\n${WINTER_GRIME}`);
    fs = replace(fs, '#include <roughnessmap_fragment>', 'roughnessFactor = vVmSurf.x;\nroughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.22 ), vmWet );');
    fs = replace(fs, '#include <metalnessmap_fragment>', 'metalnessFactor = vVmSurf.y;');
    fs = replace(fs, '#include <emissivemap_fragment>', 'totalEmissiveRadiance += vVmEmit * mix( 1.0, 0.25, smoothstep( 120.0, 600.0, length( vViewPosition ) ) );');
    fs = replace(fs, '#include <lights_physical_fragment>', 'material.clearcoat = vVmSurf.z;');
    // The scene's environment map is dimmed to serve as ambient light: glossy surfaces get the sky back
    // at its real brightness (as addSkyReflection does), each by its own amount.
    fs = replace(
      fs,
      '#include <lights_fragment_end>',
      /* glsl */ `#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
if ( vVmSurf.w > 0.0 ) {
	float skyGain = clamp( vVmSurf.w / max( envMapIntensity, 1e-3 ), 1.0, 3.0 );
	radiance *= skyGain;
	clearcoatRadiance *= skyGain;
}
#endif`,
      true,
    );
    fs = replace(fs, '#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= vVmAO;\nreflectedLight.indirectSpecular *= mix( 1.0, vVmAO, 0.6 );');
    shader.fragmentShader = fs;
  });
  addLampLight(material, { perVertex: true, strength: 0.8 });
  return material;
}
