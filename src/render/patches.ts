import type { Material, Texture, WebGLProgramParametersWithUniforms } from 'three';

type Apply = (shader: WebGLProgramParametersWithUniforms) => void;

/**
 * Adds a named shader change to a built-in material. Several can stack on one
 * material; the names also keep three.js from sharing a compiled program
 * between materials with different changes.
 */
export function patchMaterial(material: Material, key: string, apply: Apply): void {
  const patches: { key: string; apply: Apply }[] = (material.userData.patches ??= []);
  if (patches.some((p) => p.key === key)) return;
  patches.push({ key, apply });
  material.onBeforeCompile = (shader) => {
    for (const p of patches) p.apply(shader);
  };
  material.customProgramCacheKey = () => patches.map((p) => p.key).join('|');
  material.needsUpdate = true;
}

function replace(source: string, find: string, add: string): string {
  if (!source.includes(find)) throw new Error(`Shader chunk ${find} not found`);
  return source.replace(find, `${find}\n${add}`);
}

/**
 * Light bounced off sunlit walls and pavement. The sky alone lights a shaded
 * street a deep blue, nearly black on asphalt; in a real street much of the
 * light in the shade has bounced off the sunlit buildings and paving around
 * it, warm from the limestone. This adds that share of the sun's light (the
 * directional light, so it fades out at night by itself) to the ambient light
 * of every surface, a little less on surfaces facing straight up, which see
 * mostly sky.
 */
const BOUNCE = { side: 0.034, up: 0.024, tint: [1.0, 0.96, 0.9] };

export function addBounce(material: Material): void {
  patchMaterial(material, 'bounce', (shader) => {
    shader.fragmentShader = replace(
      shader.fragmentShader,
      '#include <lights_fragment_maps>',
      /* glsl */ `#if NUM_DIR_LIGHTS > 0
{
	float bounceUp = clamp( dot( normal, ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz ), 0.0, 1.0 );
	irradiance += directionalLights[ 0 ].color * vec3( ${BOUNCE.tint.map((v) => v.toFixed(2)).join(', ')} ) * mix( ${BOUNCE.side.toFixed(3)}, ${BOUNCE.up.toFixed(3)}, bounceUp ) * PI;
}
#endif`,
    );
  });
}

/** Shared by every hazed material; the atmosphere updates it when the sky changes. */
export const hazeUniforms = {
  hazeHorizon: { value: null as Texture | null },
};

/** The linear part of the haze, relative to the fog density (the squared part is 1). */
const HAZE_LINEAR = 0.91;

/**
 * Aerial perspective: distant surfaces fade to the color of the sky's horizon
 * behind them (warm toward the sun, cooler away from it) instead of one flat
 * fog color, so the ground melts into the sky at every bearing.
 */
export function addHaze(material: Material): void {
  patchMaterial(material, 'haze', (shader) => {
    shader.uniforms.hazeHorizon = hazeUniforms.hazeHorizon;
    shader.vertexShader = replace(shader.vertexShader, '#include <fog_pars_vertex>', '#ifdef USE_FOG\nvarying vec3 vHazeDir;\n#endif');
    shader.vertexShader = replace(
      shader.vertexShader,
      '#include <fog_vertex>',
      '#ifdef USE_FOG\nvHazeDir = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz - cameraPosition;\n#endif',
    );
    shader.fragmentShader = replace(
      shader.fragmentShader,
      '#include <fog_pars_fragment>',
      '#ifdef USE_FOG\nvarying vec3 vHazeDir;\nuniform sampler2D hazeHorizon;\n#endif',
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      /* glsl */ `#ifdef USE_FOG
	// Air dims distance exponentially, as real haze does (a tenth by 1 km, a fifth by 2 km),
	// with a squared term that thickens it toward the horizon. Pure squared falloff kept the
	// middle distance crisp as a scale model.
	float hazeDepth = fogDensity * vFogDepth;
	float hazeFactor = 1.0 - exp( - hazeDepth * ( ${HAZE_LINEAR.toFixed(2)} + hazeDepth ) );
	// Compass bearing of this point from the camera, 0..1 clockwise from north (-Z).
	float hazeU = fract( atan( vHazeDir.x, - vHazeDir.z ) / 6.28318530718 + 1.0 );
	gl_FragColor.rgb = mix( gl_FragColor.rgb, texture2D( hazeHorizon, vec2( hazeU, 0.5 ) ).rgb, hazeFactor );
#endif`,
    );
  });
}

/** Night-time light level shared by lit windows, streets and lamps: 0 by day, 1 at night. */
export const cityLightUniforms = {
  cityLights: { value: 0 },
};

/**
 * Warm floodlighting on landmark stone after dark, from a `glow` attribute:
 * meters above the ground (negative for unlit parts). Uplights are brightest at
 * the foot of a wall and fade with height; tops and roofs catch less of it.
 * The light is multiplied by the surface color so the masonry still reads.
 */
export function addFloodlight(material: Material, strength = 0.42, falloff = 9): void {
  patchMaterial(material, `floodlight-${strength}-${falloff}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = replace(
      shader.vertexShader,
      '#include <common>',
      'attribute float glow;\nvarying float vGlow;\nvarying float vGlowUp;',
    );
    shader.vertexShader = replace(
      shader.vertexShader,
      '#include <begin_vertex>',
      'vGlow = glow;\nvGlowUp = normalize( mat3( modelMatrix ) * objectNormal ).y;',
    );
    shader.fragmentShader = replace(
      shader.fragmentShader,
      '#include <common>',
      'uniform float cityLights;\nvarying float vGlow;\nvarying float vGlowUp;',
    );
    shader.fragmentShader = replace(
      shader.fragmentShader,
      '#include <emissivemap_fragment>',
      /* glsl */ `if ( cityLights > 0.0 && vGlow >= 0.0 ) {
	float flood = exp( - vGlow / ${falloff.toFixed(2)} ) * 0.7 + 0.3;
	flood *= 1.0 - 0.75 * max( vGlowUp, 0.0 );
	totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.0, 0.72, 0.42 ) * ( ${strength.toFixed(3)} * flood * cityLights );
}`,
    );
  });
}

/**
 * The scene's environment map is dimmed to serve as ambient light, which
 * leaves glossy things (car glass, clearcoat, chrome) reflecting a sky a third
 * as bright as the one overhead, so they read as flat plastic. This scales
 * the reflected sky back up toward its real brightness (relative strength 1 =
 * as bright as the sky looks), leaving the diffuse ambient light alone.
 */
export function addSkyReflection(material: Material, strength: number): void {
  patchMaterial(material, `sky-reflection-${strength}`, (shader) => {
    const find = '#include <lights_fragment_end>';
    if (!shader.fragmentShader.includes(find)) throw new Error(`Shader chunk ${find} not found`);
    shader.fragmentShader = shader.fragmentShader.replace(
      find,
      /* glsl */ `#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
{
	float skyGain = clamp( ${strength.toFixed(2)} / max( envMapIntensity, 1e-3 ), 1.0, 3.0 );
	radiance *= skyGain;
	#ifdef USE_CLEARCOAT
		clearcoatRadiance *= skyGain;
	#endif
}
#endif
${find}`,
    );
  });
}
