import type { Mode } from '../player/player';

export interface HudState {
  mode: Mode;
  speed: number; // m/s
  flySpeed: number; // m/s setting
  running: boolean;
  firstPerson: boolean;
  locked: boolean;
}

const MODE_KEYS = 'Tab next mode (1 walk · 2 bike · 3 car · 4 fly) · Go to menu top left';
const TOUCH_HINT = 'Drag to move · pinch to zoom · twist to turn · two fingers up or down to tilt · double-tap to zoom in';
const TOUCH_HINT_GESTURES = 4; // the touch hint fades after this many gestures...
const TOUCH_HINT_SECONDS = 25; // ...or this long

/** A small, quiet overlay: current mode, speed, and the controls. */
export class Hud {
  private readonly root: HTMLElement;
  private readonly mode: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly status: HTMLElement;
  private last = '';
  private touch = false;
  private shownFor = 0;

  constructor() {
    const root = document.createElement('div');
    root.className = 'hud';
    this.root = root;
    this.mode = document.createElement('div');
    this.mode.className = 'hud-mode';
    this.hint = document.createElement('div');
    this.hint.className = 'hud-hint';
    root.append(this.mode, this.hint);
    this.status = document.createElement('div');
    this.status.className = 'status';
    document.body.append(root, this.status);
  }

  setStatus(text: string | null): void {
    this.status.textContent = text ?? '';
    this.status.hidden = !text;
  }

  /** Phones and tablets: show the touch gestures instead of the keys, and let them fade once learned. */
  useTouch(): void {
    this.touch = true;
    this.root.classList.add('hud-touch');
    this.mode.textContent = '';
    this.hint.textContent = TOUCH_HINT;
  }

  /** Per frame on touch screens: fades the hint after a few gestures or some time. */
  updateTouch(dt: number, gestures: number): void {
    this.shownFor += dt;
    if (gestures >= TOUCH_HINT_GESTURES || this.shownFor > TOUCH_HINT_SECONDS) this.root.classList.add('hud-faded');
  }

  update(s: HudState): void {
    if (this.touch) return;
    const kmh = Math.round(s.speed * 3.6);
    const label =
      s.mode === 'fly'
        ? `Flying · ${Math.round(s.flySpeed)} m/s`
        : s.mode === 'walk'
          ? s.running
            ? 'Running'
            : 'Walking'
          : `${s.mode === 'car' ? 'Driving' : 'Cycling'} · ${kmh} km/h`;
    const look = s.locked ? 'Esc frees the mouse' : 'Click to look around';
    const controls = {
      walk: 'WASD move · Shift run · Space jump',
      bike: `W/S pedal and brake · A/D steer · Shift sprint · Space brake · V ${s.firstPerson ? 'chase view' : 'first person'}`,
      car: `W/S drive and reverse · A/D steer · Shift boost · Space handbrake · V ${s.firstPerson ? 'chase view' : 'first person'}`,
      fly: 'WASD or arrows move · E/Q up/down · Shift 4x faster · wheel sets speed · faster the higher you fly',
    }[s.mode];
    const hint = `${look} · ${controls} · ${MODE_KEYS}`;

    const key = label + hint;
    if (key === this.last) return;
    this.last = key;
    this.mode.textContent = label;
    this.hint.textContent = hint;
  }
}
