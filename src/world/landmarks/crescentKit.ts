import { BufferAttribute, Color, Mesh, MeshStandardMaterial, type BufferGeometry, type Group, type InstancedMesh } from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { addLampLight } from '../../render/lampLight';
import { cityLightUniforms, patchMaterial } from '../../render/patches';
import { QUALITY } from '../../render/quality';

/** Seconds since the page loaded, for the fountains, the pool's ripples and the banners. */
export const siteUniforms = { siteTime: { value: 0 } };

export const PHASH = /* glsl */ `
float sHash( vec2 p ) {
	vec3 q = fract( vec3( p.xyx ) * vec3( 0.1031, 0.1030, 0.0973 ) );
	q += dot( q, q.yzx + 33.33 );
	return fract( ( q.x + q.y ) * q.z );
}
float sNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( sHash( i ), sHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( sHash( i + vec2( 0.0, 1.0 ) ), sHash( i + 1.0 ), f.x ), f.y );
}`;

/**
 * Patches a standard material to draw in world space: `color` runs after the
 * base color (vSiteWorld is the fragment's world position), `emissive` only
 * after dark (cityLights > 0), the rest where their names say.
 */
export function withWorld(material: MeshStandardMaterial, key: string, color: string, extra: { emissive?: string; roughness?: string; normal?: string; uniforms?: string; vertex?: string } = {}): void {
  patchMaterial(material, `crescent-site-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.uniforms.siteTime = siteUniforms.siteTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSiteWorld;\n${extra.vertex ?? ''}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSiteWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float cityLights;\nuniform float siteTime;\nvarying vec3 vSiteWorld;\n${extra.uniforms ?? ''}\n${PHASH}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${color}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${extra.roughness ?? ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${extra.normal ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nif ( cityLights > 0.0 ) {\n${extra.emissive ?? ''}\n}`);
  });
}

/** A material whose emissive glows after dark (lanterns, lamp heads, lit glass): color times cityLights. */
export function nightGlow(material: MeshStandardMaterial, key: string, glow: [number, number, number], strength: number): MeshStandardMaterial {
  patchMaterial(material, `crescent-glow-${key}`, (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3( ${glow.map((v) => v.toFixed(3)).join(', ')} ) * ${strength.toFixed(3)} * cityLights;`);
  });
  return material;
}

/** Adds a mesh to a group with a name and shadow flags. */
export function addMesh(group: Group, geometry: BufferGeometry, material: MeshStandardMaterial, name: string, cast = true, receive = true): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = cast;
  mesh.receiveShadow = receive;
  group.add(mesh);
  return mesh;
}

/**
 * For phones: several meshes of plain-colored materials merged into one,
 * each keeping its material's color as a vertex color (their shader detail is
 * dropped). One draw call instead of one per material.
 */
export function mergeColored(parts: { mesh: Mesh; color?: number }[], name: string): Mesh {
  const geometries = parts.map(({ mesh: m, color: hex }) => {
    const g = m.geometry.clone();
    const c = hex === undefined ? (m.material as MeshStandardMaterial).color : new Color(hex);
    const n = g.getAttribute('position').count;
    g.setAttribute('color', byteColors(n, () => c));
    // Only what every part has and the merged material reads.
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
    return g;
  });
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.1 });
  addLampLight(material);
  const mesh = new Mesh(mergeGeometries(geometries) ?? geometries[0], material);
  mesh.name = name;
  mesh.receiveShadow = true;
  return mesh;
}

/** A vertex color attribute in bytes (a quarter of the memory of floats): `colorAt(i)` gives vertex i's color. */
export function byteColors(n: number, colorAt: (i: number) => Color): BufferAttribute {
  const color = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = colorAt(i);
    color[i * 3] = Math.round(c.r * 255);
    color[i * 3 + 1] = Math.round(c.g * 255);
    color[i * 3 + 2] = Math.round(c.b * 255);
  }
  return new BufferAttribute(color, 3, true);
}

/**
 * Phones: each mesh's loose triangles indexed, so a vertex its neighbours share
 * is stored once, and its normals in bytes (the same triangles in less GPU
 * memory, which pays for the mall's artwork).
 */
export function indexForPhones(group: Group): void {
  if (!QUALITY.low) return;
  const done = new Map<BufferGeometry, BufferGeometry>();
  group.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || (m as InstancedMesh).isInstancedMesh || m.geometry.index) return;
    let g = done.get(m.geometry);
    if (!g) {
      g = mergeVertices(m.geometry);
      const normal = g.getAttribute('normal');
      if (normal && !normal.normalized) {
        const bytes = new Int8Array(normal.count * 3);
        for (let i = 0; i < normal.count; i++) {
          bytes[i * 3] = Math.round(normal.getX(i) * 127);
          bytes[i * 3 + 1] = Math.round(normal.getY(i) * 127);
          bytes[i * 3 + 2] = Math.round(normal.getZ(i) * 127);
        }
        g.setAttribute('normal', new BufferAttribute(bytes, 3, true));
      }
      done.set(m.geometry, g);
      m.geometry.dispose();
    }
    m.geometry = g;
  });
}
