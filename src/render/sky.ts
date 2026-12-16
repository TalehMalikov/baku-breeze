import { Mesh, PMREMGenerator, Scene, type Texture, type Vector3, type WebGLRenderer } from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const SKY_SIZE = 10000; // box edge in meters; its corners must stay inside the camera's far plane

/**
 * Preetham daylight sky with drifting clouds, plus an environment map baked
 * from it so materials pick up the sky's ambient color.
 */
export class Atmosphere {
  readonly sky = new Sky();
  private readonly pmrem: PMREMGenerator;
  private readonly envScene = new Scene();
  private envTarget: ReturnType<PMREMGenerator['fromScene']> | null = null;

  constructor(renderer: WebGLRenderer) {
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4;
    u.rayleigh.value = 1.2;
    u.mieCoefficient.value = 0.005;
    u.mieDirectionalG.value = 0.8;
    u.cloudCoverage.value = 0.3;
    u.cloudDensity.value = 0.35;

    this.sky.scale.setScalar(SKY_SIZE);
    this.sky.renderOrder = -1; // draw first; it doesn't write depth
    this.sky.frustumCulled = false;

    // A second mesh sharing the sky's material, used only for baking the environment.
    const envSky = new Mesh(this.sky.geometry, this.sky.material);
    envSky.scale.setScalar(SKY_SIZE);
    this.envScene.add(envSky);

    this.pmrem = new PMREMGenerator(renderer);
  }

  /** Moves the sun in the sky and re-bakes the environment map. */
  setSunDirection(direction: Vector3): Texture {
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(direction);

    // The sun disc is far too bright for an environment map, so hide it while baking.
    u.showSunDisc.value = 0;
    const previous = this.envTarget;
    this.envTarget = this.pmrem.fromScene(this.envScene, 0, 1, SKY_SIZE);
    previous?.dispose();
    u.showSunDisc.value = 1;

    return this.envTarget.texture;
  }

  /** Per-frame update: keeps the sky centered on the camera and drifts the clouds. */
  update(elapsedSeconds: number, cameraPosition: Vector3): void {
    this.sky.position.copy(cameraPosition);
    this.sky.material.uniforms.time.value = elapsedSeconds;
  }

  dispose(): void {
    this.envTarget?.dispose();
    this.pmrem.dispose();
  }
}
