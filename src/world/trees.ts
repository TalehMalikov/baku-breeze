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
import { TREE_BEDS, TREE_SPECIES, type PropsData, type TreeBed, type TreeSpecies } from '../data/propsData';
import { addLampLight } from '../render/lampLight';
import { patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import type { Terrain } from './terrain';
import { bedGeometry, bedMaterial } from './treeBeds';
import { CROWNS, crownFit, leafGeometry, leafMaterial, woodGeometry, woodMaterial } from './treeCrowns';

const CHUNK = 250; // meters; trees are instanced per chunk so off-screen chunks get culled
/** Meters from the camera to a chunk's edge within which trees get the detailed mesh (trunk, limbs and leaf cards). */
const NEAR = QUALITY.low ? 120 : 155;
/** Beyond this, trees are lost in the haze and not drawn at all. */
const FAR = QUALITY.low ? 1700 : 2200;
/** Bushes are small: beyond this they aren't drawn either. */
const SHRUB_FAR = QUALITY.low ? 300 : 450;

/**
 * A tree to plant at a spot: the species, where (world meters), its size
 * relative to the species' usual (TREE_SIZE), the ground height if it isn't
 * the terrain's (a courtyard, a terrace), and what it stands in.
 */
export interface TreeSpot {
  species: TreeSpecies;
  x: number;
  z: number;
  scale?: number;
  y?: number;
  bed?: TreeBed;
  /** The bed's turn about +Y in radians (it lines up with the street). */
  bedTurn?: number;
}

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
 * The far level of detail: one lumpy crown on a stub of trunk, shared by all
 * species but the palm. Each instance's scale and color turn it into a broad
 * plane tree, a tall pine, a narrow cypress, a small olive or a bush, fitted
 * to the near model's crown (crownFit).
 */
const FAR_SHAPE: SpeciesShape = { trunk: { height: 0.5, radius: 0.03 }, blobs: [{ x: 0, y: 1, z: 0, r: 0.5 }], leaf: '#4f6b2a', bark: '#5a4a3a' };
const FAR_FIT = Object.fromEntries(TREE_SPECIES.map((sp) => [sp, crownFit(CROWNS[sp])])) as Record<TreeSpecies, [number, number, number]>;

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
function treeGeometry(shape: SpeciesShape): BufferGeometry {
  const { trunk, blobs } = shape;
  const bark = new Color(shape.bark);
  const leaf = new Color(shape.leaf);
  const top = Math.max(...blobs.map((b) => b.y + (b.ry ?? b.r)));
  const bottom = Math.min(...blobs.map((b) => b.y - (b.ry ?? b.r)));
  const center = new Vector3(0, (top + bottom) / 2, 0);
  const parts: BufferGeometry[] = [];

  const trunkGeo = new CylinderGeometry(trunk.radius * 0.7, trunk.radius, trunk.height + 0.6, 3, 1, true);
  trunkGeo.translate(0, (trunk.height + 0.6) / 2 - 0.3, 0);
  parts.push(colored(trunkGeo.toNonIndexed(), () => bark));

  blobs.forEach((b, k) => {
    const g = new IcosahedronGeometry(1, 0);
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const p = new Vector3();
    const n = new Vector3();
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i);
      const bump = 1 + 0.22 * (noise3(p.x * 1.8 + k * 7, p.y * 1.8, p.z * 1.8) - 0.5) * 2;
      p.set(p.x * b.r * bump, p.y * (b.ry ?? b.r) * bump, p.z * b.r * bump);
      p.add(new Vector3(b.x, b.y, b.z));
      pos.setXYZ(i, p.x, p.y, p.z);
      n.copy(p).sub(center);
      if (n.lengthSq() < 1e-8) n.set(0, 1, 0);
      n.normalize().lerp(new Vector3().fromBufferAttribute(nrm, i), 0.35).normalize();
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

/** The far palm: a bare trunk under a flat, spiky head, fitted to the near palm. */
function farPalmGeometry(): BufferGeometry {
  const spec = CROWNS.palm;
  const h = spec.trunk.height;
  const trunk = new CylinderGeometry(spec.trunk.radius * 0.8, spec.trunk.radius, h + 0.3, 4, 1, true).translate(0, (h + 0.3) / 2 - 0.3, 0);
  const bark = new Color(spec.bark);
  const head = new IcosahedronGeometry(1, 0);
  const leaf = new Color(spec.leaf);
  const pos = head.getAttribute('position');
  const reach = spec.palm!.length;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    // Fronds reach out and droop at the rim.
    pos.setXYZ(i, pos.getX(i) * reach, h + 0.2 + y * 0.9 - (1 - Math.abs(y)) * 0.5, pos.getZ(i) * reach);
  }
  head.computeVertexNormals();
  const merged = mergeGeometries([colored(trunk.toNonIndexed(), () => bark), colored(head, (p) => leaf.clone().multiplyScalar(0.7 + 0.3 * Math.min(Math.max(p.y - h, 0), 1)))]);
  if (!merged) throw new Error('Could not merge the far palm');
  return merged;
}

/**
 * Foliage shading for the far trees: leaf clumps from world-space noise (as
 * bump and color variation), and ragged crown edges cut where the surface
 * turns away from the eye, so crowns read as leaves rather than smooth blobs.
 */
function crownMaterial(): MeshStandardMaterial {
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
	vec3 bumped = abs( det ) * normal - sign( det ) * ( dh.x * r1 + dh.y * r2 );
	normal = dot( bumped, bumped ) > 1e-20 ? normalize( bumped ) : normal;
}`,
      );
  });
  addLampLight(material, { perVertex: true, strength: 0.5 });
  return material;
}

interface Chunk {
  cx: number;
  cz: number;
  near: InstancedMesh[];
  far: InstancedMesh[];
  farShrubs: InstancedMesh | null;
}

const chunks: Chunk[] = [];

/** Geometries and materials shared by every chunk, made on first use. */
let kit: {
  crown: MeshStandardMaterial;
  leaves: MeshStandardMaterial;
  wood: MeshStandardMaterial;
  beds: MeshStandardMaterial;
  nearLeaves: BufferGeometry[];
  nearWood: BufferGeometry[];
  bedGeometries: Map<TreeBed, BufferGeometry>;
  far: BufferGeometry;
  farPalm: BufferGeometry;
  farTint: Color[];
} | null = null;

function getKit(): NonNullable<typeof kit> {
  if (kit) return kit;
  const farLeaf = new Color(FAR_SHAPE.leaf);
  kit = {
    crown: crownMaterial(),
    leaves: leafMaterial(),
    wood: woodMaterial(),
    beds: bedMaterial(),
    nearLeaves: TREE_SPECIES.map((sp, k) => leafGeometry(CROWNS[sp], 11 + k)),
    nearWood: TREE_SPECIES.map((sp, k) => woodGeometry(CROWNS[sp], 31 + k)),
    bedGeometries: new Map(TREE_BEDS.filter((b) => b !== 'ground').map((b) => [b, bedGeometry(b)])),
    far: treeGeometry(FAR_SHAPE),
    farPalm: farPalmGeometry(),
    // Per-species color multipliers that turn the far crown's green into each species' own.
    farTint: TREE_SPECIES.map((sp) => {
      const c = new Color(CROWNS[sp].leaf);
      // A single blob is lit all round, so it reads lighter than a clump of them: darken it to match.
      return new Color(c.r / farLeaf.r, c.g / farLeaf.g, c.b / farLeaf.b).multiplyScalar(sp === 'palm' ? 0.9 : 0.78);
    }),
  };
  return kit;
}

let planted: { group: Group; terrain: Terrain } | null = null;
const waiting: TreeSpot[] = [];

/**
 * Plants extra trees (a landmark's garden, say) with the same models and
 * levels of detail as the city's. Before the city's trees are made, the spots
 * wait and go in with them; after, they get chunks of their own.
 */
export function plantTrees(spots: readonly TreeSpot[]): void {
  if (planted) buildChunks(spots, planted.group, planted.terrain);
  else waiting.push(...spots);
}

/** The processed props' trees as spots. */
function propsSpots(props: PropsData): TreeSpot[] {
  const s = 1 / props.precision;
  const t = props.trees;
  const beds = props.treeBeds ?? '';
  const spots: TreeSpot[] = [];
  for (let i = 0, k = 0; i < t.length; i += 4, k++) {
    // One base-36 digit per tree: the bed times 9, plus its turn in 10 degree steps.
    const code = beds ? Number.parseInt(beds[k], 36) : 0;
    spots.push({
      species: TREE_SPECIES[t[i + 2]] ?? 'broadleaf',
      x: t[i] * s,
      z: t[i + 1] * s,
      scale: t[i + 3] / 100,
      bed: TREE_BEDS[Math.floor(code / 9)] ?? 'ground',
      bedTurn: ((code % 9) * 10 * Math.PI) / 180,
    });
  }
  return spots;
}

/** Instanced trees from the processed props, grouped by chunk, species and level of detail. */
export function createTrees(props: PropsData, terrain: Terrain): Group {
  const group = new Group();
  group.name = 'trees';
  buildChunks([...propsSpots(props), ...waiting], group, terrain);
  waiting.length = 0;
  planted = { group, terrain };
  return group;
}

function buildChunks(spots: readonly TreeSpot[], group: Group, terrain: Terrain): void {
  const k = getKit();
  // Bucket trees by chunk.
  const buckets = new Map<string, TreeSpot[]>();
  for (const spot of spots) {
    const key = `${Math.floor(spot.x / CHUNK)},${Math.floor(spot.z / CHUNK)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(spot);
  }

  const m = new Matrix4();
  const q = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const pos = new Vector3();
  const scale = new Vector3();
  const color = new Color();
  for (const [key, list] of buckets) {
    const [gx, gz] = key.split(',').map(Number);
    const chunk: Chunk = { cx: (gx + 0.5) * CHUNK, cz: (gz + 0.5) * CHUNK, near: [], far: [], farShrubs: null };
    const bySpecies = TREE_SPECIES.map((sp) => list.filter((t) => t.species === sp));
    const farCount = list.filter((t) => t.species !== 'shrub' && t.species !== 'palm').length;
    const far = farCount ? new InstancedMesh(k.far, k.crown, farCount) : null;
    const farShrubs = bySpecies[TREE_SPECIES.indexOf('shrub')].length ? new InstancedMesh(k.far, k.crown, bySpecies[TREE_SPECIES.indexOf('shrub')].length) : null;
    const farPalms = bySpecies[TREE_SPECIES.indexOf('palm')].length ? new InstancedMesh(k.farPalm, k.crown, bySpecies[TREE_SPECIES.indexOf('palm')].length) : null;
    let f = 0;
    bySpecies.forEach((trees, si) => {
      if (!trees.length) return;
      const sp = TREE_SPECIES[si];
      const leaves = new InstancedMesh(k.nearLeaves[si], k.leaves, trees.length);
      const wood = new InstancedMesh(k.nearWood[si], k.wood, trees.length);
      const [bottom, height, radius] = FAR_FIT[sp];
      trees.forEach((t, j) => {
        const { x, z } = t;
        const sc = t.scale ?? 1;
        const r = Math.abs(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) % 1;
        const stretch = 0.9 + 0.2 * ((r * 7.3) % 1);
        // A little wider one way than the other, so no two crowns match.
        const sx = sc * (0.92 + 0.16 * ((r * 11.7) % 1));
        const sz = sc * (0.92 + 0.16 * ((r * 13.9) % 1));
        const ground = (t.y ?? terrain.heightAt(x, z)) - 0.15;
        q.setFromAxisAngle(up, r * Math.PI * 2);
        m.compose(pos.set(x, ground, z), q, scale.set(sx, sc * stretch, sz));
        leaves.setMatrixAt(j, m);
        wood.setMatrixAt(j, m);
        // Each tree a slightly different green.
        color.setRGB(0.88 + 0.24 * ((r * 3.7) % 1), 0.9 + 0.2 * ((r * 5.1) % 1), 0.85 + 0.2 * ((r * 2.3) % 1));
        leaves.setColorAt(j, color);
        wood.setColorAt(j, color);
        color.multiply(k.farTint[si]);
        if (sp === 'palm') {
          farPalms!.setMatrixAt(j, m);
          farPalms!.setColorAt(j, color);
          return;
        }
        // The far crown spans 0.5..1.5 in its own units: fit it to the species' crown.
        const sy = height * sc * stretch;
        m.compose(pos.set(x, ground + bottom * sc * stretch - 0.5 * sy, z), q, scale.set((radius * 2 * sx), sy, radius * 2 * sz));
        if (sp === 'shrub') {
          farShrubs!.setMatrixAt(j, m);
          farShrubs!.setColorAt(j, color);
        } else {
          far!.setMatrixAt(f, m);
          far!.setColorAt(f++, color);
        }
      });
      for (const mesh of [leaves, wood]) {
        mesh.computeBoundingSphere();
        mesh.receiveShadow = true;
        // Bushes are many and low: their shadows would cost more than they show.
        mesh.castShadow = sp !== 'shrub';
        group.add(mesh);
        chunk.near.push(mesh);
      }
      leaves.name = `trees-${key}-${sp}`;
      wood.name = `trunks-${key}-${sp}`;
      // Trunks and the opaque crown cores go first, so the leaf cards hidden behind them fail the
      // depth test before they're shaded (about 8% faster in a dense park on an integrated GPU).
      wood.renderOrder = -1;
    });
    // What the street trees stand in.
    for (const [bed, geometry] of k.bedGeometries) {
      const inBed = list.filter((t) => t.bed === bed);
      if (!inBed.length) continue;
      const mesh = new InstancedMesh(geometry, k.beds, inBed.length);
      inBed.forEach((t, j) => {
        q.setFromAxisAngle(up, t.bedTurn ?? 0);
        m.compose(pos.set(t.x, t.y ?? terrain.heightAt(t.x, t.z), t.z), q, scale.set(1, 1, 1));
        mesh.setMatrixAt(j, m);
      });
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.name = `tree-beds-${key}-${bed}`;
      group.add(mesh);
      chunk.near.push(mesh);
    }
    for (const mesh of [far, farPalms, farShrubs]) {
      if (!mesh) continue;
      mesh.computeBoundingSphere();
      mesh.receiveShadow = true;
      mesh.castShadow = mesh !== farShrubs;
      group.add(mesh);
      if (mesh !== farShrubs) chunk.far.push(mesh);
    }
    if (far) far.name = `trees-far-${key}`;
    if (farPalms) farPalms.name = `palms-far-${key}`;
    if (farShrubs) farShrubs.name = `shrubs-far-${key}`;
    chunk.farShrubs = farShrubs;
    chunks.push(chunk);
  }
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
    for (const mesh of c.far) mesh.visible = far;
    if (c.farShrubs) c.farShrubs.visible = far && d < SHRUB_FAR;
  }
}

// Handy in the browser console while developing: plant trees to compare species side by side.
if (import.meta.env.DEV) Object.assign(window, { plantTrees });
