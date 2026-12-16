import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Camera,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { TREE_SPECIES, type PropsData, type TreeSpecies } from '../data/propsData';
import { patchMaterial } from '../render/patches';
import type { Terrain } from './terrain';

const CHUNK = 250; // meters; trees are instanced per chunk so off-screen chunks get culled
const NEAR = 170; // meters from the camera to a chunk's edge within which trees get the detailed mesh
const FAR = 2200; // beyond this, trees are lost in the haze and not drawn at all

/** One crown blob: center and radii, before the instance's scale. */
interface Blob {
  x: number;
  y: number;
  z: number;
  r: number;
  ry?: number;
}

interface SpeciesShape {
  trunk: { height: number; radius: number };
  blobs: Blob[];
  leaf: string;
  bark: string;
}

/**
 * The four tree types of Baku's streets and parks: broad plane trees and
 * mulberries, Eldar pines, columnar cypresses, and small grey-green olives.
 * Sizes are for an average tree in meters; each instance is scaled.
 */
const SHAPES: Record<TreeSpecies, SpeciesShape> = {
  broadleaf: {
    trunk: { height: 3.6, radius: 0.2 },
    blobs: [
      { x: 0, y: 5.6, z: 0, r: 2.5 },
      { x: 1.5, y: 4.9, z: 0.6, r: 1.8 },
      { x: -1.3, y: 5.0, z: -0.9, r: 1.9 },
      { x: 0.3, y: 4.7, z: -1.6, r: 1.6 },
      { x: -0.5, y: 6.7, z: 0.9, r: 1.7 },
      { x: 0.8, y: 4.4, z: 1.6, r: 1.5 },
    ],
    leaf: '#4f6b2a',
    bark: '#5a4a3a',
  },
  pine: {
    trunk: { height: 4.2, radius: 0.22 },
    blobs: [
      { x: 0, y: 4.6, z: 0, r: 2.6, ry: 1.5 },
      { x: 0.4, y: 6.4, z: 0.2, r: 2.0, ry: 1.4 },
      { x: -0.2, y: 8.0, z: -0.3, r: 1.4, ry: 1.2 },
      { x: 0.1, y: 9.2, z: 0.1, r: 0.8, ry: 0.9 },
    ],
    leaf: '#2f4a2c',
    bark: '#5b4636',
  },
  cypress: {
    trunk: { height: 1.0, radius: 0.15 },
    blobs: [
      { x: 0, y: 4.6, z: 0, r: 0.95, ry: 3.9 },
      { x: 0.15, y: 3.0, z: 0.1, r: 1.05, ry: 2.2 },
    ],
    leaf: '#26381f',
    bark: '#4d3d30',
  },
  olive: {
    trunk: { height: 1.4, radius: 0.14 },
    blobs: [
      { x: 0, y: 2.7, z: 0, r: 1.4 },
      { x: 0.8, y: 2.4, z: 0.4, r: 1.0 },
      { x: -0.7, y: 2.5, z: -0.5, r: 1.05 },
    ],
    leaf: '#6b7a4a',
    bark: '#6a5a48',
  },
};

/**
 * The far level of detail: one lumpy crown on a stub of trunk, shared by all
 * species. Each instance's scale and color turn it into a broad plane tree, a
 * tall pine, a narrow cypress or a small olive: [crown bottom, crown height,
 * crown radius] in meters for an average tree.
 */
const FAR_SHAPE: SpeciesShape = { trunk: { height: 0.5, radius: 0.03 }, blobs: [{ x: 0, y: 1, z: 0, r: 0.5 }], leaf: '#4f6b2a', bark: '#5a4a3a' };
const FAR_FIT: Record<TreeSpecies, [number, number, number]> = {
  broadleaf: [2.9, 5.5, 3.4],
  pine: [3.1, 7.0, 2.5],
  cypress: [0.8, 7.7, 1.05],
  olive: [1.3, 2.8, 1.85],
};

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(Math.floor(x) * 73856093 ^ Math.floor(y) * 19349663 ^ Math.floor(z) * 83492791, 0x27d4eb2d);
  h ^= h >>> 15;
  return ((h >>> 0) % 10000) / 10000;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const s = (t: number) => t * t * (3 - 2 * t);
  const [u, v, w] = [s(fx), s(fy), s(fz)];
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(ix + dx, iy + dy, iz + dz);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

function colored(g: BufferGeometry, color: (p: Vector3) => Color): BufferGeometry {
  g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const p = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    const c = color(p.fromBufferAttribute(pos, i));
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return g;
}

/**
 * A tree mesh: a tapered trunk and lumpy crown blobs. Crown normals lean
 * outward from the crown's middle, so light wraps around the tree as a whole;
 * the crown darkens toward its underside and core (self-shading).
 */
function treeGeometry(shape: SpeciesShape, detail: 0 | 1): BufferGeometry {
  const { trunk, blobs } = shape;
  const bark = new Color(shape.bark);
  const leaf = new Color(shape.leaf);
  const top = Math.max(...blobs.map((b) => b.y + (b.ry ?? b.r)));
  const bottom = Math.min(...blobs.map((b) => b.y - (b.ry ?? b.r)));
  const center = new Vector3(0, (top + bottom) / 2, 0);
  const parts: BufferGeometry[] = [];

  const trunkGeo = new CylinderGeometry(trunk.radius * 0.7, trunk.radius, trunk.height + 0.6, detail ? 7 : 4, 1, true);
  trunkGeo.translate(0, (trunk.height + 0.6) / 2 - 0.3, 0);
  parts.push(colored(trunkGeo.toNonIndexed(), () => bark));

  const blobList = detail ? blobs : blobs.slice(0, Math.max(1, Math.ceil(blobs.length / 3)));
  blobList.forEach((b, k) => {
    const g = new IcosahedronGeometry(1, detail);
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const p = new Vector3();
    const n = new Vector3();
    // In the far version, a few big blobs stand in for the whole crown.
    const grow = detail ? 1 : 1 + 0.35 * (blobs.length - blobList.length) ** 0.5 * 0.5;
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const bump = 1 + 0.22 * (noise3(p.x * 1.8 + k * 7, p.y * 1.8, p.z * 1.8) - 0.5) * 2;
      p.set(p.x * b.r * bump * grow, p.y * (b.ry ?? b.r) * bump * grow, p.z * b.r * bump * grow);
      p.add(new Vector3(b.x, b.y, b.z));
      pos.setXYZ(i, p.x, p.y, p.z);
      n.copy(p).sub(center).normalize().lerp(new Vector3().fromBufferAttribute(nrm, i), 0.35).normalize();
      nrm.setXYZ(i, n.x, n.y, n.z);
    }
    parts.push(
      colored(g, (q) => {
        const height = (q.y - bottom) / Math.max(top - bottom, 1e-3);
        const core = Math.min(q.clone().sub(center).length() / Math.max(top - center.y, 1), 1);
        return leaf.clone().multiplyScalar(0.45 + 0.4 * height + 0.25 * core);
      }),
    );
  });
  const merged = mergeGeometries(parts);
  if (!merged) throw new Error('Could not merge tree parts');
  // Indexed, so the many vertices crown blobs share are shaded once.
  return mergeVertices(merged);
}

/**
 * Foliage shading: leaf clumps from world-space noise (as bump and color
 * variation), and ragged crown edges cut where the surface turns away from
 * the eye, so crowns read as leaves rather than smooth blobs.
 */
function foliageMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  patchMaterial(material, 'foliage', (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLeafPos;\nvarying float vLeafy;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vec4 leafWorld = modelMatrix * vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
leafWorld = modelMatrix * instanceMatrix * vec4( transformed, 1.0 );
#endif
vLeafPos = leafWorld.xyz;
vLeafy = color.g > color.r * 1.05 ? 1.0 : 0.0;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vLeafPos;
varying float vLeafy;
float leafHash( vec3 p ) {
	p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
	p += dot( p, p.yzx + 33.33 );
	return fract( ( p.x + p.y ) * p.z );
}
float leafNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix( mix( mix( leafHash( i ), leafHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( leafHash( i + vec3( 0, 1, 0 ) ), leafHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
	            mix( mix( leafHash( i + vec3( 0, 0, 1 ) ), leafHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( leafHash( i + vec3( 0, 1, 1 ) ), leafHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `#include <clipping_planes_fragment>
float leafClump = leafNoise( vLeafPos * 2.0 ) * 0.45 + leafNoise( vLeafPos * 5.0 ) * 0.33 + leafNoise( vLeafPos * 11.0 ) * 0.22;
if ( vLeafy > 0.5 ) {
	float facing = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
	if ( leafClump < ( 1.0 - facing ) * 0.85 - 0.1 ) discard;
}`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\nif ( vLeafy > 0.5 ) diffuseColor.rgb *= mix( vec3( 0.72, 0.74, 0.8 ), vec3( 1.22, 1.2, 1.02 ), leafClump );')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
if ( vLeafy > 0.5 ) {
	// Bump from the clump noise (Mikkelsen's surface-gradient method).
	vec3 sp = - vViewPosition;
	vec3 sx = dFdx( sp );
	vec3 sy = dFdy( sp );
	vec2 dh = vec2( dFdx( leafClump ), dFdy( leafClump ) ) * 1.3;
	vec3 r1 = cross( sy, normal );
	vec3 r2 = cross( normal, sx );
	float det = dot( sx, r1 );
	normal = normalize( abs( det ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 ) );
}`,
      );
  });
  return material;
}

interface Chunk {
  cx: number;
  cz: number;
  near: InstancedMesh[];
  far: InstancedMesh | null;
}

const chunks: Chunk[] = [];

/** Instanced trees from the processed props, grouped by chunk, species and level of detail. */
export function createTrees(props: PropsData, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'trees';
  const s = 1 / props.precision;
  const material = foliageMaterial();
  const nearGeometries = TREE_SPECIES.map((sp) => treeGeometry(SHAPES[sp], 1));
  const farGeometry = treeGeometry(FAR_SHAPE, 0);
  const farLeaf = new Color(FAR_SHAPE.leaf);
  // Per-species color multipliers that turn the far crown's green into each species' own.
  const farTint = TREE_SPECIES.map((sp) => {
    const c = new Color(SHAPES[sp].leaf);
    // A single blob is lit all round, so it reads lighter than a clump of them: darken it to match.
    return new Color(c.r / farLeaf.r, c.g / farLeaf.g, c.b / farLeaf.b).multiplyScalar(0.78);
  });

  // Bucket trees by chunk and species.
  const buckets = new Map<string, number[][]>();
  const t = props.trees;
  for (let i = 0; i < t.length; i += 4) {
    const key = `${Math.floor((t[i] * s) / CHUNK)},${Math.floor((t[i + 1] * s) / CHUNK)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = TREE_SPECIES.map(() => [])));
    b[t[i + 2]].push(i);
  }

  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const pos = new Vector3();
  const scale = new Vector3();
  const color = new Color();
  for (const [key, perSpecies] of buckets) {
    const [gx, gz] = key.split(',').map(Number);
    const chunk: Chunk = { cx: (gx + 0.5) * CHUNK, cz: (gz + 0.5) * CHUNK, near: [], far: null };
    const total = perSpecies.reduce((a, l) => a + l.length, 0);
    const far = new InstancedMesh(farGeometry, material, total);
    let f = 0;
    perSpecies.forEach((list, sp) => {
      if (!list.length) return;
      const near = new InstancedMesh(nearGeometries[sp], material, list.length);
      const [bottom, height, radius] = FAR_FIT[TREE_SPECIES[sp]];
      list.forEach((i, k) => {
        const x = t[i] * s;
        const z = t[i + 1] * s;
        const sc = t[i + 3] / 100;
        const r = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        const stretch = 0.9 + 0.2 * ((r * 7.3) % 1);
        const ground = terrain.heightAt(x, z) - 0.15;
        q.setFromAxisAngle(up, r * Math.PI * 2);
        m.compose(pos.set(x, ground, z), q, scale.set(sc, sc * stretch, sc));
        near.setMatrixAt(k, m);
        // The far crown spans 0.5..1.5 in its own units: fit it to the species' crown.
        const sy = height * sc * stretch;
        m.compose(pos.set(x, ground + bottom * sc * stretch - 0.5 * sy, z), q, scale.set(radius * 2 * sc, sy, radius * 2 * sc));
        far.setMatrixAt(f, m);
        // Each tree a slightly different green.
        color.setRGB(0.88 + 0.24 * ((r * 3.7) % 1), 0.9 + 0.2 * ((r * 5.1) % 1), 0.85 + 0.2 * ((r * 2.3) % 1));
        near.setColorAt(k, color);
        far.setColorAt(f++, color.multiply(farTint[sp]));
      });
      near.computeBoundingSphere();
      near.receiveShadow = near.castShadow = true;
      near.name = `trees-${key}-${TREE_SPECIES[sp]}`;
      group.add(near);
      chunk.near.push(near);
    });
    far.computeBoundingSphere();
    far.receiveShadow = far.castShadow = true;
    far.name = `trees-far-${key}`;
    group.add(far);
    chunk.far = far;
    chunks.push(chunk);
  }
  return group;
}

/** Shows detailed trees near the camera, simple ones beyond, and none in the far haze. */
export function updateTrees(camera: Camera, altitude: number): void {
  const { x, z } = camera.position;
  const above = Math.max(altitude - 10, 0); // flying high drops detail too
  for (const c of chunks) {
    const dx = Math.max(Math.abs(x - c.cx) - CHUNK / 2, 0);
    const dz = Math.max(Math.abs(z - c.cz) - CHUNK / 2, 0);
    const d = Math.hypot(dx, dz, above);
    const near = d < NEAR;
    const far = !near && d < FAR;
    for (const mesh of c.near) mesh.visible = near;
    if (c.far) c.far.visible = far;
  }
}
