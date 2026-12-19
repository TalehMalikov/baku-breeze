import { BoxGeometry, Color, CylinderGeometry, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { AZADLIQ, AZADLIQ_HEADING, azadliqWorld, insideAzadliq } from './azadliqLayout';
import { addLandmarkLamps } from '../render/lampLight';
import { QUALITY } from '../render/quality';
import { DAB_ON } from './driveAtBaku';
import { at, merge, part } from './propKit';
import { propMaterial } from './streetFurniture';
import type { Terrain } from './terrain';

/**
 * The floodlight masts that light Neftchilar Avenue and Azadliq Square at
 * night: slender gray poles standing in the Boulevard's first row of trees,
 * just behind the sidewalk, each with a frame of six floodlights at the top
 * aimed down at the avenue (as in the parade photos from above). Their light
 * is an even wash over the avenue and the square, baked into the lamp map with
 * the street lamps' (a grid of broad, dim pools), rather than the street
 * lights' pools with dark gaps between them.
 */

const POLE = 16; // meters to the top of the pole
const PALE = new Color('#a9adb0');
const HOUSING = new Color('#3b3e41');
const FACE = new Color('#f2eee4');

/** Along the avenue, between the Boulevard's trees; across: in their first row, behind the sidewalk. */
const MASTS_ALONG = [11.5, 77.3, 139, 209.3, 271.5, 331];
const MASTS_ACROSS = -29.6;

/** A mast, its floodlights facing +Z. */
function mast(): BufferGeometry {
  const parts: BufferGeometry[] = [
    part(at(new CylinderGeometry(0.36, 0.42, 0.5, 10), 0, 0.25, 0), PALE),
    part(at(new CylinderGeometry(0.11, 0.24, POLE - 0.5, 10, 1, true), 0, 0.5 + (POLE - 0.5) / 2, 0), PALE),
    part(at(new CylinderGeometry(0.13, 0.11, 0.2, 10), 0, POLE + 0.1, 0), PALE),
  ];
  // The frame: a stub out of the pole's top, two uprights and three rails across.
  const y0 = POLE - 0.9;
  const z = 0.32;
  parts.push(part(at(new BoxGeometry(0.12, 0.12, z), 0, POLE - 0.2, z / 2), PALE));
  for (const x of [-1.05, 1.05]) parts.push(part(at(new BoxGeometry(0.08, 2.1, 0.08), x, y0 + 0.75, z), PALE));
  for (let r = 0; r < 3; r++) parts.push(part(at(new BoxGeometry(2.18, 0.07, 0.07), 0, y0 + r * 0.75, z), PALE));
  // Six floodlights, two by three, tilted to throw their light down onto the avenue.
  const tilt = 0.55;
  const dy = -Math.sin(tilt);
  const dz = Math.cos(tilt);
  for (let r = 0; r < 3; r++) {
    for (const x of [-0.53, 0.53]) {
      const y = y0 + r * 0.75 + 0.02;
      const zc = z + 0.16;
      const housing = new BoxGeometry(0.62, 0.46, 0.24);
      housing.rotateX(tilt);
      parts.push(part(at(housing, x, y, zc), HOUSING));
      const face = new BoxGeometry(0.54, 0.38, 0.02);
      face.rotateX(tilt);
      parts.push(part(at(face, x, y + dy * 0.125, zc + dz * 0.125), FACE, 1));
    }
  }
  return merge(parts);
}

/**
 * The masts, and their light added to the lamp map (before the street
 * furniture bakes it). Null where the square isn't ours; on phones only the
 * light, which costs nothing to draw (the masts would be a draw call more).
 */
export function createAzadliqMasts(terrain: Terrain): InstancedMesh | null {
  if (!DAB_ON) return null;
  // The floodlights face the square, across the avenue from the Boulevard.
  const heading = AZADLIQ_HEADING - Math.PI / 2;
  addLight(heading);
  if (QUALITY.low) return null;
  const mesh = new InstancedMesh(mast(), propMaterial(), MASTS_ALONG.length);
  mesh.name = 'azadliq-masts';
  const m = new Matrix4();
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), heading);
  const one = new Vector3(1, 1, 1);
  MASTS_ALONG.forEach((a, k) => {
    const [x, z] = azadliqWorld(a, MASTS_ACROSS);
    mesh.setMatrixAt(k, m.compose(new Vector3(x, terrain.heightAt(x, z) - 0.05, z), q, one));
  });
  mesh.computeBoundingSphere();
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function addLight(heading: number): void {
  // An even wash of the lamp map's floodlight kind (4: high, broad and dim) in staggered rows,
  // about as bright over the avenue as the city's lit streets, dimming across the square toward
  // the building; the lamps along the building's foot (kind 3) light the forecourt warmer.
  const deg = (heading * 180) / Math.PI;
  const rows: [across: number, step: number, kind: number][] = [
    [-10, 20, 4],
    [8, 20, 4],
    [28, 26, 4],
    [50, 26, 4],
    [63, 24, 3],
    // The forecourt, lit up before the building as in the night photos.
    [84, 18, 3],
  ];
  const lamps: { x: number; z: number; kind: number; heading: number }[] = [];
  rows.forEach(([c, step, kind], i) => {
    for (let a = -8 + (i % 2) * step * 0.5; a <= 342; a += step) {
      const [x, z] = azadliqWorld(a, c);
      if (c > AZADLIQ.avenueEdge && !insideAzadliq(x, z)) continue;
      lamps.push({ x, z, kind, heading: deg });
    }
  });
  addLandmarkLamps(lamps);
}
