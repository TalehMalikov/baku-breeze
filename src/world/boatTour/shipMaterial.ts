import { MeshStandardMaterial } from 'three';
import { cityLightUniforms, patchMaterial } from '../../render/patches';

/** The boat's own light switch (1 with its lights on, lower when laid up for the night). */
export const shipUniforms = { shipLit: { value: 1 } };

/**
 * One material for the tour boat and its pier (see shipBuilder.ts): color per
 * vertex, roughness and metalness per vertex (`aSurf.xy`), and light per vertex,
 * an emission color (`aEmit`) at a strength by day (`aSurf.w`) and at night
 * (`aSurf.z`), both stored as eighths. The night strength follows the city's
 * lights (0 by day, 1 at night) and the boat's switch.
 */
export function createShipMaterial(key: string, lit: { value: number } = shipUniforms.shipLit): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  patchMaterial(material, `ship-surface-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.shipLit = lit;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aSurf;\nattribute vec3 aEmit;\nvarying vec4 vSurf;\nvarying vec3 vEmit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = aSurf;\nvEmit = aEmit;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nuniform float shipLit;\nvarying vec4 vSurf;\nvarying vec3 vEmit;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = max( vSurf.x, 0.04 );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vSurf.y;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vEmit * 8.0 * mix( vSurf.w, vSurf.z * shipLit, clamp( cityLights / 0.7, 0.0, 1.0 ) );',
      );
  });
  return material;
}
