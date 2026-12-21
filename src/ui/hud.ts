import type { Mode } from '../player/player';

export interface HudState {
  mode: Mode;
  flySpeed: number; // m/s setting
}

const INTRO = 'Right-click for places, modes and controls';
/** While the city loads, only the logo shows (the words stay for screen readers); other messages, such as errors, show in a box. */
const LOADING = 'Loading Baku…';
const INTRO_SECONDS = 6;
const TOAST_SECONDS = 1.8;
const TOUCH_HINT = 'Drag to move · pinch to zoom · twist to turn · two fingers up or down to tilt · hold for the menu';
const TOUCH_HINT_GESTURES = 4; // the touch hint fades after this many gestures...
const TOUCH_HINT_SECONDS = 25; // ...or this long

const LABEL: Record<Mode, string> = { walk: 'Walking', bike: 'Cycling', car: 'Driving', fly: 'Flying' };

/**
 * Nothing stays on screen: a short message fades in at the bottom when the mode or the fly
 * speed changes, plus a one-time hint about the right-click menu (the touch gestures on phones).
 */
export class Hud {
  private readonly toast: HTMLElement;
  private readonly status: HTMLElement;
  private last = '';
  private timer = 0;
  private touch = false;
  private shownFor = 0;

  constructor() {
    this.toast = document.createElement('div');
    this.toast.className = 'toast';
    this.status = document.createElement('div');
    this.status.className = 'status';
    this.status.setAttribute('role', 'status');
    document.body.append(this.toast, this.status);
  }

  setStatus(text: string | null): void {
    this.status.textContent = text ?? '';
    this.status.hidden = !text;
    this.status.classList.toggle('status-loading', text === LOADING);
    if (!text && !this.touch) this.show(INTRO, INTRO_SECONDS);
  }

  /** Phones and tablets: show the gestures until they're learned. */
  useTouch(): void {
    this.touch = true;
    this.toast.classList.add('toast-touch');
    this.show(TOUCH_HINT, Infinity);
  }

  /** Per frame on touch screens: fades the hint after a few gestures or some time. */
  updateTouch(dt: number, gestures: number): void {
    this.shownFor += dt;
    if (this.toast.classList.contains('toast-touch') && (gestures >= TOUCH_HINT_GESTURES || this.shownFor > TOUCH_HINT_SECONDS)) {
      this.toast.classList.remove('toast-touch');
      this.hide();
    }
  }

  update(s: HudState): void {
    const key = s.mode === 'fly' ? `fly ${Math.round(s.flySpeed)}` : s.mode;
    if (key === this.last) return;
    const first = !this.last;
    this.last = key;
    if (first || this.toast.classList.contains('toast-touch')) return;
    this.show(s.mode === 'fly' ? `${LABEL.fly} · ${Math.round(s.flySpeed)} m/s` : LABEL[s.mode], TOAST_SECONDS);
  }

  /** A one-off message, e.g. after copying a link. */
  flash(text: string): void {
    this.show(text, TOAST_SECONDS);
  }

  private show(text: string, seconds: number): void {
    this.toast.textContent = text;
    this.toast.classList.add('visible');
    clearTimeout(this.timer);
    if (Number.isFinite(seconds)) this.timer = window.setTimeout(() => this.hide(), seconds * 1000);
  }

  private hide(): void {
    this.toast.classList.remove('visible');
  }
}
