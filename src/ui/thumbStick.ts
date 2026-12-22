/**
 * A thumb stick in the bottom-left corner on phones and tablets, shown only on
 * the ground: it walks, pedals and drives, while another finger looks around.
 */
const REACH = 40; // px from the middle to full speed
const RUN = 1.5; // times the reach: pushed this far out, you run
const DEAD = 0.14;

export interface Stick {
  x: number; // -1 (left) .. 1 (right)
  y: number; // -1 (back) .. 1 (forward)
  run: boolean;
}

export class ThumbStick {
  private readonly base = document.createElement('div');
  private readonly knob = document.createElement('div');
  private finger: number | null = null;

  /** `stick` is written as the thumb moves; `onHold` is called when it's first taken. */
  constructor(
    private readonly stick: Stick,
    private readonly onHold: () => void,
  ) {
    this.base.className = 'stick';
    this.base.hidden = true;
    this.base.setAttribute('aria-hidden', 'true');
    this.knob.className = 'stick-knob';
    this.base.append(this.knob);
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) {
      this.base.addEventListener(
        type,
        (e) => {
          if (e.cancelable) e.preventDefault();
          this.read(e);
        },
        { passive: false },
      );
    }
    this.base.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('visibilitychange', () => this.letGo());
    document.body.append(this.base);
  }

  private read(e: TouchEvent): void {
    const t = this.finger === null ? e.targetTouches[0] : [...e.targetTouches].find((o) => o.identifier === this.finger);
    if (!t) {
      this.letGo();
      return;
    }
    if (this.finger === null) {
      this.finger = t.identifier;
      this.onHold();
    }
    const r = this.base.getBoundingClientRect();
    const dx = (t.clientX - r.left - r.width / 2) / REACH;
    const dy = (t.clientY - r.top - r.height / 2) / REACH;
    const d = Math.hypot(dx, dy);
    const push = Math.min(Math.max((d - DEAD) / (1 - DEAD), 0), 1);
    const k = d > 0 ? push / d : 0;
    this.stick.x = dx * k;
    this.stick.y = -dy * k;
    this.stick.run = d > RUN;
    const edge = REACH / Math.max(d, 1);
    this.knob.style.transform = `translate(${dx * edge}px, ${dy * edge}px)`;
  }

  private letGo(): void {
    this.finger = null;
    this.stick.x = this.stick.y = 0;
    this.stick.run = false;
    this.knob.style.transform = '';
  }

  show(visible: boolean): void {
    if (this.base.hidden !== visible) return;
    this.base.hidden = !visible;
    if (!visible) this.letGo();
  }
}
