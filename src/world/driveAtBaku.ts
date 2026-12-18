import {
  BufferAttribute,
  Group,
  Matrix3,
  Mesh,
  MeshStandardMaterial,
  Vector3,
  type Camera,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { CityData } from '../data/cityData';
import type { PropsData } from '../data/propsData';
import { addFarShadow, type FarShadow } from '../render/farShadow';
import { addLampLight } from '../render/lampLight';
import { addBounce, addHaze, cityLightUniforms, patchMaterial } from '../render/patches';
import { QUALITY } from '../render/quality';
import { setDrapeHole } from './drape';
import { makeDabArea, type DabArea } from './driveAtBakuArea';
import { DAB_OUTLINE } from './driveAtBakuOutline';
import { DAB_REGION, DAB_TRANSFORM } from './driveAtBakuRegion';
import type { Terrain } from './terrain';

/**
 * The district drawn from DriveAtBaku's map (see CREDITS.md and
 * driveAtBakuRegion.ts): photo-textured buildings, roads with their curbs and
 * markings, pavements and plazas, cut to the district by `npm run data:dab`.
 * On desktops it follows his whole circuit (driveAtBakuOutline.ts); phones
 * get the Government House district only. Our own buildings, roads and
 * ground stand aside inside it; our landmarks stay, Government House included
 * (unless `?dab-gh=1`).
 */

const params = new URLSearchParams(location.search);
/** `?dab=0` draws the district from OpenStreetMap like the rest of the city. */
export const DAB_ON = params.get('dab') !== '0';
/** Phones, and `?dab=gh` anywhere, get the Government House district only (the phone version). */
export const DAB_SMALL = QUALITY.low || params.get('dab') === 'gh';
/** `?dab-gh=1` shows DriveAtBaku's Government House instead of ours, for comparing them. */
export const DAB_THEIR_GOVERNMENT_HOUSE = params.get('dab-gh') === '1';
/** Whose trees stand in the district: ours (default) or theirs (`?dab-trees=theirs`). */
export const DAB_TREES: 'ours' | 'theirs' = params.get('dab-trees') === 'theirs' ? 'theirs' : 'ours';

let area: DabArea | null = null;
/** The district's outline, cut into indexed triangles on first use. */
export function dabArea(): DabArea {
  return (area ??= DAB_SMALL ? makeDabArea([[DAB_REGION]]) : makeDabArea(DAB_OUTLINE, 0.1));
}

/** Before the city is built: the land, roads and areas leave the district bare for their ground. */
export function prepareDriveAtBaku(): void {
  if (!DAB_ON) return;
  const a = dabArea();
  setDrapeHole({ box: a.box, outside: (poly) => a.outside(poly) });
}

/** OSM buildings the district draws instead: those whose outline's middle lies inside it. */
export function dabBuildings(data: CityData): Set<number> {
  const out = new Set<number>();
  if (!DAB_ON) return out;
  const s = 1 / data.precision;
  const { inside } = dabArea();
  for (const [id, , , , polygon] of data.buildings) {
    const r = polygon[0];
    let a = 0;
    let cx = 0;
    let cz = 0;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const cross = r[j] * r[i + 1] - r[i] * r[j + 1];
      a += cross;
      cx += (r[j] + r[i]) * cross;
      cz += (r[j + 1] + r[i + 1]) * cross;
    }
    if (Math.abs(a) < 1e-9) continue;
    if (inside((cx / (3 * a)) * s, (cz / (3 * a)) * s)) out.add(id);
  }
  return out;
}

/** Our trees, less those in the district when theirs stand there instead. */
export function dabProps(props: PropsData): PropsData {
  if (!DAB_ON || DAB_TREES === 'ours') return props;
  const s = 1 / props.precision;
  const { inside } = dabArea();
  const trees: number[] = [];
  let beds = '';
  for (let i = 0; i < props.trees.length; i += 4) {
    if (inside(props.trees[i] * s, props.trees[i + 1] * s)) continue;
    trees.push(...props.trees.slice(i, i + 4));
    // Each tree's bed is one character, so it has to go with its tree.
    if (props.treeBeds) beds += props.treeBeds[i / 4] ?? '';
  }
  return { ...props, trees, treeBeds: props.treeBeds ? beds : undefined };
}

interface DistrictInfo {
  version: 2;
  /** Grid points at whole cells from (x0, z0). */
  relief: { x0: number; z0: number; cell: number; w: number; h: number; step: number };
}

/** The heights of their walkable ground above their road level, sampled bilinearly (8 bits per point). */
async function loadRelief(url: string, info: DistrictInfo['relief']): Promise<(x: number, z: number) => number> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('No 2D canvas for the district heights');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const { x0, z0, cell, w, h, step } = info;
  const grid = new Uint8Array(w * h);
  // A band of rows at a time, so the RGBA copy stays small.
  for (let r = 0; r < h; r += 256) {
    const rows = Math.min(256, h - r);
    const px = ctx.getImageData(0, r, w, rows).data;
    for (let k = 0; k < w * rows; k++) grid[r * w + k] = px[k * 4];
  }
  return (x, z) => {
    const u = (x - x0) / cell;
    const v = (z - z0) / cell;
    if (!(u >= 0 && v >= 0 && u < w - 1 && v < h - 1)) return 0;
    const i = Math.floor(u);
    const j = Math.floor(v);
    const fu = u - i;
    const fv = v - j;
    const k = j * w + i;
    const top = grid[k] * (1 - fu) + grid[k + 1] * fu;
    const bottom = grid[k + w] * (1 - fu) + grid[k + w + 1] * fu;
    return (top * (1 - fv) + bottom * fv - 128) * step;
  };
}

/** Resolves on the next animation frame: long jobs yield to rendering between slices. */
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
/** Milliseconds of loading work per frame. */
const SLICE_MS = 6;

/**
 * Their facades are photographs with dark glass: after dark the glass in
 * about half the rooms (cells a storey high and a bay wide) lights up in
 * warm or cool shades, like the windows of our own buildings.
 */
function addWindowLights(material: MeshStandardMaterial): void {
  patchMaterial(material, 'dab-windows', (shader) => {
    shader.uniforms.cityLights = cityLightUniforms.cityLights;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float dabAbove;\nvarying float vDabAbove;\nvarying vec3 vDabWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDabAbove = dabAbove;\nvDabWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float cityLights;\nvarying float vDabAbove;\nvarying vec3 vDabWorld;')
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
if ( cityLights > 0.0 && vDabAbove > 2.4 ) {
	vec3 c = diffuseColor.rgb;
	float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
	// Dark, not brown (wooden doors, stone recesses), or clearly blue curtain glass.
	float dark = smoothstep( 0.07, 0.02, lum ) * step( c.r, c.b + 0.02 );
	float blue = smoothstep( 0.04, 0.12, c.b - c.r ) * smoothstep( 0.02, 0.08, c.b );
	float glass = max( dark, blue * 0.45 );
	vec3 cell = floor( vec3( vDabWorld.x / 3.4, vDabAbove / 3.3, vDabWorld.z / 3.4 ) );
	float h = fract( sin( dot( cell, vec3( 12.9898, 78.233, 37.719 ) ) ) * 43758.5453 );
	float h2 = fract( h * 13.37 + 0.17 );
	float lit = step( 0.5, h ) * ( 0.35 + 0.65 * h2 );
	vec3 shade = mix( vec3( 1.0, 0.6, 0.3 ), vec3( 0.75, 0.85, 1.0 ), step( 0.82, h2 ) );
	totalEmissiveRadiance += shade * glass * ( lit * 0.75 + 0.03 ) * cityLights;
}`,
      );
  });
}

export class DriveAtBaku {
  readonly group = new Group();
  private theirs: Object3D | null = null;

  constructor() {
    this.group.name = 'drive-at-baku';
  }

  /**
   * Loads the district in the background and adds it to the scene, a little
   * per frame: meshopt decodes in workers and images decode off the main
   * thread; laying it onto the terrain, compiling its shaders and uploading
   * its textures and geometry are spread over frames.
   */
  async load(
    base: string,
    terrain: Terrain,
    scene: Scene,
    farShadow: FarShadow,
    renderer?: WebGLRenderer,
    camera?: Camera,
    /** Readies the district before it's first seen (shaders, textures, buffers); called with it in the scene but hidden. */
    prepare?: (root: Object3D) => Promise<void>,
  ): Promise<void> {
    const suffix = DAB_SMALL ? '-low' : '';
    const infoRes = await fetch(`${base}district${suffix}.json`);
    if (!infoRes.ok) throw new Error(`Failed to load the district: ${infoRes.status}`);
    const info = (await infoRes.json()) as DistrictInfo;
    MeshoptDecoder.useWorkers(2);
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const [gltf, relief] = await Promise.all([loader.loadAsync(`${base}district${suffix}.glb`), loadRelief(`${base}relief${suffix}.png`, info.relief)]);

    // Lay their flat district onto our terrain, in world coordinates.
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const meshes: Mesh[] = [];
    root.traverse((o) => {
      if ((o as Mesh).isMesh) meshes.push(o as Mesh);
    });
    const p = new Vector3();
    const n = new Vector3();
    const normalMatrix = new Matrix3();
    const groups = new Map<string, Group>();
    const y0 = DAB_TRANSFORM.y0;
    let start = performance.now();
    for (const mesh of meshes) {
      if (performance.now() - start > SLICE_MS) {
        await nextFrame();
        start = performance.now();
      }
      const kind = String((mesh.material as MeshStandardMaterial).userData.kind ?? 'building');
      const g = mesh.geometry;
      const pos = g.getAttribute('position');
      const nrm = g.getAttribute('normal');
      const count = pos.count;
      const out = new Float32Array(count * 3);
      const outN = new Float32Array(count * 3);
      const above = new Float32Array(count);
      normalMatrix.getNormalMatrix(mesh.matrixWorld);
      for (let i = 0; i < count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        above[i] = p.y - y0;
        out[i * 3] = p.x;
        out[i * 3 + 1] = terrain.heightIn(terrain.col(p.x), terrain.row(p.z), p.x, p.z) + p.y - y0;
        out[i * 3 + 2] = p.z;
        if (nrm) {
          n.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
          outN[i * 3] = n.x;
          outN[i * 3 + 1] = n.y;
          outN[i * 3 + 2] = n.z;
        }
      }
      g.setAttribute('position', new BufferAttribute(out, 3));
      if (nrm) g.setAttribute('normal', new BufferAttribute(outN, 3));
      if (kind === 'building' || kind === 'gh') g.setAttribute('dabAbove', new BufferAttribute(above, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      mesh.position.set(0, 0, 0);
      mesh.quaternion.identity();
      mesh.scale.set(1, 1, 1);
      mesh.updateMatrix();
      let parent = groups.get(kind);
      if (!parent) {
        groups.set(kind, (parent = new Group()));
        parent.name = `drive-at-baku-${kind}`;
        this.group.add(parent);
      }
      mesh.removeFromParent();
      this.setUp(mesh, kind);
      mesh.userData.dabParent = parent;
    }
    this.theirs = groups.get('gh') ?? null;
    const trees = groups.get('tree');
    if (trees) trees.visible = DAB_TREES === 'theirs';

    // Shaders compile in parallel before anything is drawn (the meshes stand in a scratch group).
    if (renderer && camera) {
      const staging = new Group();
      for (const mesh of meshes) staging.add(mesh);
      await renderer.compileAsync(staging, camera, scene);
      // Textures go up a few at a time.
      const textures = new Set<Texture>();
      for (const mesh of meshes) {
        const parent = mesh.userData.dabParent as Group;
        if (!parent.visible || (parent === this.theirs && !DAB_THEIR_GOVERNMENT_HOUSE)) continue;
        const map = (mesh.material as MeshStandardMaterial).map;
        if (map) textures.add(map);
      }
      start = performance.now();
      for (const t of textures) {
        if (performance.now() - start > SLICE_MS) {
          await nextFrame();
          start = performance.now();
        }
        renderer.initTexture(t);
      }
    }

    // Into the scene a slice at a time, so their geometry uploads over several frames (unless
    // `prepare` readies it all at once, hidden, first).
    if (prepare) this.group.visible = false;
    scene.add(this.group);
    this.showTheirGovernmentHouse(DAB_THEIR_GOVERNMENT_HOUSE, scene);
    let budget = 0;
    for (const mesh of meshes) {
      (mesh.userData.dabParent as Group).add(mesh);
      delete mesh.userData.dabParent;
      budget += mesh.geometry.getAttribute('position').count;
      if (budget > 150_000) {
        await nextFrame();
        budget = 0;
      }
    }
    if (prepare) {
      await prepare(this.group).catch(() => undefined);
      this.group.visible = true;
    }
    terrain.relief = relief;
    // The far shadow map ignores cutouts: only solid walls go in.
    for (const mesh of meshes) if (mesh.castShadow && !((mesh.material as MeshStandardMaterial).alphaTest > 0)) farShadow.addCasters(mesh);
    farShadow.invalidate();
  }

  /** Shows their Government House instead of ours (or ours again). */
  showTheirGovernmentHouse(on: boolean, scene: Scene): void {
    if (this.theirs) this.theirs.visible = on;
    const ours = scene.getObjectByName('government-house');
    if (ours) ours.visible = !on;
  }

  private setUp(mesh: Mesh, kind: string): void {
    const m = mesh.material as MeshStandardMaterial;
    mesh.receiveShadow = true;
    mesh.castShadow = kind === 'building' || kind === 'gh' || kind === 'tree';
    mesh.matrixAutoUpdate = false;
    if (kind === 'decal') {
      // Paint lies a centimeter over the asphalt: drawn on top of it.
      m.polygonOffset = true;
      m.polygonOffsetFactor = -1;
      m.polygonOffsetUnits = -4;
      mesh.renderOrder = 1;
    }
    if (m.map) m.map.anisotropy = kind === 'ground' || kind === 'decal' ? 8 : 4;
    if (kind === 'building' || kind === 'gh') {
      addWindowLights(m);
      addLampLight(m, { height: 'vDabAbove' });
    } else if (kind === 'ground' || kind === 'decal') {
      addLampLight(m);
    } else {
      addLampLight(m, { perVertex: true });
    }
    addHaze(m);
    addBounce(m);
    addFarShadow(m);
  }
}
