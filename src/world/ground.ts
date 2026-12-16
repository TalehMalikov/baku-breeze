import { Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';

const GROUND_SIZE = 40000; // meters; its edge stays deep in the haze even from the farthest camera position

/** Flat ground at sea level for the world beyond the terrain (deep in the haze). */
export function createGround(): Mesh {
  const geometry = new PlaneGeometry(GROUND_SIZE, GROUND_SIZE);
  geometry.rotateX(-Math.PI / 2);

  const material = new MeshStandardMaterial({
    color: 0xb3a994,
    roughness: 0.95,
    metalness: 0,
    // Push the ground back in depth so lines drawn on it don't z-fight at grazing angles.
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 4,
  });

  const ground = new Mesh(geometry, material);
  ground.name = 'ground';
  ground.receiveShadow = true;
  return ground;
}
