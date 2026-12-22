/**
 * A small compass over the bottom-right corner on phones and tablets: its red
 * tip points north. A tap turns the view to face north; a thumb drawn
 * sideways across it turns the view.
 */
const TURN_PER_PX = 0.012; // radians
const TAP_PX = 6;

export interface CompassActions {
  /** Turns the view by an angle (radians, positive to the left), eased or at once. */
  turn(angle: number, eased: boolean): void;
}

export class Compass {
  private readonly button = document.createElement('button');
  private readonly needle: SVGElement;
  private shown = NaN;
  private yaw = 0;

  constructor(private readonly actions: CompassActions) {
    const b = this.button;
    b.type = 'button';
    b.className = 'compass';
    b.title = 'Face north';
    b.setAttribute('aria-label', 'Compass: tap to face north, drag sideways to turn');
    b.innerHTML =
      '<svg viewBox="0 0 40 40" width="38" height="38" aria-hidden="true">' +
      '<g fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1.2" stroke-linecap="round"><path d="M33 20h2M20 33v2M5 20h2"/></g>' +
      '<path d="M20 7l4.4 13h-8.8z" fill="#ff5a4e"/><path d="M20 33l-4.4-13h8.8z" fill="#eef3f9"/><circle cx="20" cy="20" r="1.5" fill="#1a2433"/></svg>';
    this.needle = b.firstElementChild as SVGElement;

    let from = 0;
    let last = 0;
    let turned = false;
    b.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      b.setPointerCapture(e.pointerId);
      from = last = e.clientX;
      turned = false;
    });
    b.addEventListener('pointermove', (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      if (!turned && Math.abs(e.clientX - from) < TAP_PX) return;
      if (turned) this.actions.turn((e.clientX - last) * TURN_PER_PX, false);
      turned = true;
      last = e.clientX;
    });
    b.addEventListener('click', () => {
      if (!turned) this.actions.turn(-Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw)), true);
      turned = false;
      b.blur();
    });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(b);
  }

  /** Per frame: the view's yaw (radians, 0 = north, positive to the left), and whether there's a view to turn. */
  update(yaw: number, visible: boolean): void {
    this.yaw = yaw;
    if (this.button.hidden === visible) this.button.hidden = !visible;
    if (!visible || Math.abs(yaw - this.shown) < 0.004) return;
    this.shown = yaw;
    this.needle.style.transform = `rotate(${yaw}rad)`;
  }
}
