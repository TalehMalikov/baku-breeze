import { CylinderGeometry, Mesh, MeshStandardMaterial } from 'three';

// Approximate Maiden Tower dimensions, meters.
const HEIGHT = 29.5;
const DIAMETER = 16.5;

/**
 * Gray-box stand-in for the Maiden Tower at the world origin, for scale and
 * to show the sun's light and shadow. Replaced by the real landmark in M4.
 */
export function createOriginMarker(): Mesh {
  const geometry = new CylinderGeometry(DIAMETER / 2, DIAMETER / 2, HEIGHT, 48);
  geometry.translate(0, HEIGHT / 2, 0);

  const material = new MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.9 });
  const marker = new Mesh(geometry, material);
  marker.name = 'maiden-tower-marker';
  marker.castShadow = true;
  marker.receiveShadow = true;
  return marker;
}
