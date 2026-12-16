import { DynamicDrawUsage, InstancedBufferAttribute } from 'three';

/**
 * Per-instance data that changes every frame, kept in a small ring of GPU
 * buffers that share one array. Each frame uploads into the buffer used three
 * frames ago, so the CPU never has to wait for the GPU to finish drawing from
 * the buffer it is about to overwrite.
 */
export class InstanceRing {
  readonly array: Float32Array;
  private readonly attributes: InstancedBufferAttribute[];
  private index = 0;

  constructor(
    count: number,
    readonly itemSize: number,
    length = 3,
  ) {
    this.array = new Float32Array(count * itemSize);
    this.attributes = Array.from({ length }, () => new InstancedBufferAttribute(this.array, itemSize).setUsage(DynamicDrawUsage));
  }

  /** The attribute to write through this frame (all of them share the array). */
  get current(): InstancedBufferAttribute {
    return this.attributes[this.index];
  }

  /** Moves to the next buffer and marks the first `used` instances for upload; returns the attribute to draw with. */
  advance(used: number): InstancedBufferAttribute {
    this.index = (this.index + 1) % this.attributes.length;
    const a = this.attributes[this.index];
    if (used > 0) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, used * this.itemSize);
      a.needsUpdate = true;
    }
    return a;
  }
}
