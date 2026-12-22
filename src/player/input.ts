/**
 * Keyboard and mouse state. Mouse look uses pointer lock (click the canvas);
 * if pointer lock isn't available, dragging with a button held also looks around.
 */
export class Input {
  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private lookX = 0;
  private lookY = 0;
  private wheelSteps = 0;
  private dragging = false;
  locked = false;
  /** The touch screen's thumb stick (ui/thumbStick.ts): right and forward, -1 to 1. */
  readonly stick = { x: 0, y: 0, run: false };

  constructor(private readonly element: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
      // Keep the page from scrolling or moving focus away from the view.
      if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());

    // Only the left button looks around; the right button opens the menu (see ui/contextMenu.ts).
    element.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      if (!this.locked) element.requestPointerLock?.()?.catch?.(() => undefined);
    });
    window.addEventListener('mouseup', () => (this.dragging = false));
    window.addEventListener('mousemove', (e) => {
      if (!this.locked && !this.dragging) return;
      this.lookX += e.movementX;
      this.lookY += e.movementY;
    });
    element.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // In notches of a mouse wheel (about 100 px each). A touchpad sends many small events
        // per swipe; counting each as a whole notch made the speed jump to its limits.
        const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 300 : 1);
        this.wheelSteps += Math.max(-3, Math.min(3, px / 100));
      },
      { passive: false },
    );
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.element;
    });
  }

  isDown(...codes: string[]): boolean {
    return codes.some((c) => this.down.has(c));
  }

  /** True once per key press. */
  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Adds a finger's look-around to the mouse's, in the mouse's pixels. */
  addLook(x: number, y: number): void {
    this.lookX += x;
    this.lookY += y;
  }

  /** Mouse movement in pixels since the last frame. */
  consumeLook(): { x: number; y: number } {
    const look = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return look;
  }

  consumeWheel(): number {
    const w = this.wheelSteps;
    this.wheelSteps = 0;
    return w;
  }

  /** Lets go of every key, e.g. when a menu takes over. */
  releaseAll(): void {
    this.down.clear();
    this.dragging = false;
  }

  /** Call at the end of each frame. */
  endFrame(): void {
    this.pressed.clear();
  }
}
