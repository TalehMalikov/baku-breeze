import { MathUtils } from 'three';
import type { Mode } from '../player/player';
import { PLACES, type Place } from './placesMenu';

/** What the menu can do to the player. */
export interface MenuActions {
  goTo(place: Place, yaw: number, pitch: number): void;
  mode(): Mode;
  setMode(mode: Mode): void;
  flySpeed(): number;
  scaleFlySpeed(factor: number): void;
  /** Lets go of held keys and the mouse, so nothing keeps moving while the menu is open. */
  release(): void;
  /** Copies a link that opens this exact view and time. */
  copyLink(): void;
}

const MODES: [mode: Mode, label: string, key: string][] = [
  ['walk', 'Walk', '1'],
  ['bike', 'Bike', '2'],
  ['car', 'Car', '3'],
  ['fly', 'Fly', '4'],
];

const CONTROLS: Record<Mode, [keys: string, action: string][]> = {
  walk: [['WASD', 'move'], ['Shift', 'run'], ['Space', 'jump']],
  bike: [['W / S', 'pedal, brake'], ['A / D', 'steer'], ['Shift', 'sprint'], ['Space', 'brake'], ['V', 'chase or first-person view']],
  car: [['W / S', 'drive, reverse'], ['A / D', 'steer'], ['Shift', 'full power'], ['Space', 'handbrake'], ['V', 'chase, bonnet or driver’s view'], ['H', 'horn']],
  fly: [['WASD, arrows', 'move'], ['E / Q', 'up, down'], ['Shift', '4x faster'], ['+ / − or wheel', 'speed'], ['', 'faster the higher you fly']],
};
const COMMON: [string, string][] = [['Click', 'look around (Esc frees the mouse)'], ['Tab, 1–4', 'change mode'], ['[ and ]', 'step the clock'], ['B', 'boat trip ticket, at the kiosk by the Sea Terminal'], ['Right-click', 'this menu']];
const TOUCH: [string, string][] = [['Drag', 'move'], ['Pinch', 'zoom'], ['Twist', 'turn'], ['Two fingers up, down', 'tilt'], ['Double-tap', 'zoom in'], ['Compass', 'tap for north, slide to turn'], ['Left thumb stick', 'walk or drive, on the ground'], ['Hold', 'this menu']];
const COARSE = matchMedia('(pointer: coarse)').matches;

const LONG_PRESS_MS = 550;
const LONG_PRESS_SLOP = 10; // px a finger may wander and still count as holding still
const LONG_PRESS_REST = { ms: 180, px: 1.5 }; // and it must have been at rest for this long: a slow drag never is

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/**
 * The menu that right-click (or a long press on a touch screen) opens over the city:
 * fly to a landmark, change mode, set the fly speed, and look up the controls.
 */
export class ContextMenu {
  private readonly backdrop = el('div', 'menu-backdrop');
  private readonly root = el('div', 'menu');
  private readonly modeButtons = new Map<Mode, HTMLButtonElement>();
  private readonly speed = el('span', 'menu-speed-value');
  private readonly speedRow = el('div', 'menu-row menu-speed');
  private readonly help = el('div', 'menu-sub menu-help');

  constructor(canvas: HTMLElement, private readonly actions: MenuActions) {
    this.root.setAttribute('role', 'menu');
    this.backdrop.hidden = true;
    this.root.hidden = true;

    // Go to: a flyout with the landmarks.
    const places = el('div', 'menu-sub menu-places');
    for (const p of PLACES) {
      const b = el('button', 'menu-item', p.name);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.close();
        actions.goTo(p, MathUtils.degToRad(p.yaw), MathUtils.degToRad(p.pitch));
      });
      places.append(b);
    }
    this.root.append(this.submenu('Go to', places));

    this.root.append(el('div', 'menu-sep'));
    this.root.append(el('div', 'menu-label', 'Mode'));
    const modes = el('div', 'menu-row menu-modes');
    for (const [mode, label, key] of MODES) {
      const b = el('button', 'menu-mode');
      b.type = 'button';
      b.title = `${label} (${key})`;
      b.append(el('span', '', label), el('kbd', '', key));
      b.addEventListener('click', () => {
        actions.setMode(mode);
        this.refresh();
      });
      this.modeButtons.set(mode, b);
      modes.append(b);
    }
    this.root.append(modes);

    const slower = el('button', 'menu-step', '−');
    const faster = el('button', 'menu-step', '+');
    slower.type = faster.type = 'button';
    slower.title = 'Slower (−)';
    faster.title = 'Faster (+)';
    slower.addEventListener('click', () => this.stepSpeed(1 / 1.5));
    faster.addEventListener('click', () => this.stepSpeed(1.5));
    this.speedRow.append(el('span', 'menu-speed-label', 'Fly speed'), slower, this.speed, faster);
    this.root.append(this.speedRow);

    this.root.append(el('div', 'menu-sep'));
    const copy = el('button', 'menu-item', 'Copy link to this view');
    copy.type = 'button';
    copy.addEventListener('click', () => {
      this.close();
      actions.copyLink();
    });
    this.root.append(copy);
    this.root.append(this.submenu('Controls', this.help));

    document.body.append(this.backdrop, this.root);

    // Right-click opens the menu where the mouse is; with the mouse captured, in the middle.
    canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!document.pointerLockElement) this.open(e.clientX, e.clientY);
    });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button !== 2 || !document.pointerLockElement) return;
      document.exitPointerLock();
      this.open(innerWidth / 2, innerHeight / 2);
    });
    this.backdrop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.close();
    });
    this.backdrop.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.open(e.clientX, e.clientY);
    });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !this.root.hidden) this.close();
    });
    window.addEventListener('resize', () => this.close());
    this.longPress(canvas);
  }

  private submenu(label: string, sub: HTMLElement): HTMLElement {
    const item = el('div', 'menu-item menu-has-sub');
    item.tabIndex = 0;
    item.append(el('span', '', label), el('span', 'menu-chevron', '›'), sub);
    // Hover opens it with a mouse; a tap toggles it on a touch screen.
    item.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') this.openSub(item);
    });
    item.addEventListener('click', (e) => {
      if (sub.contains(e.target as Node)) return;
      if (item.classList.contains('open')) item.classList.remove('open');
      else this.openSub(item);
    });
    return item;
  }

  private openSub(item: HTMLElement): void {
    for (const other of this.root.querySelectorAll('.menu-has-sub.open')) if (other !== item) other.classList.remove('open');
    item.classList.add('open');
    this.fit();
  }

  /** Keeps the menu on screen; on a phone the flyouts open in place and make it taller. */
  private fit(): void {
    const r = this.root.getBoundingClientRect();
    if (r.bottom > innerHeight - 8) this.root.style.top = `${Math.max(8, innerHeight - 8 - r.height)}px`;
  }

  private stepSpeed(factor: number): void {
    this.actions.scaleFlySpeed(factor);
    this.refresh();
  }

  private refresh(): void {
    const mode = this.actions.mode();
    for (const [m, b] of this.modeButtons) b.classList.toggle('active', m === mode);
    this.speed.textContent = `${Math.round(this.actions.flySpeed())} m/s`;
    this.speedRow.classList.toggle('menu-dim', mode !== 'fly');
    this.help.replaceChildren();
    for (const [keys, action] of COARSE ? TOUCH : [...CONTROLS[mode], ...COMMON]) {
      const row = el('div', 'menu-help-row');
      row.append(el('kbd', '', keys), el('span', '', action));
      this.help.append(row);
    }
  }

  open(x: number, y: number): void {
    this.actions.release();
    this.refresh();
    for (const s of this.root.querySelectorAll('.menu-has-sub.open')) s.classList.remove('open');
    this.backdrop.hidden = false;
    this.root.hidden = false;
    const w = this.root.offsetWidth;
    const h = this.root.offsetHeight;
    const left = Math.min(Math.max(8, x), innerWidth - w - 8);
    const top = Math.min(Math.max(8, y), innerHeight - h - 8);
    this.root.style.left = `${left}px`;
    this.root.style.top = `${top}px`;
    // Flyouts open to the right unless there's no room, and upward near the bottom.
    this.root.classList.toggle('menu-flip', left + w + 300 > innerWidth);
    this.root.classList.toggle('menu-up', top > innerHeight * 0.55);
  }

  close(): void {
    this.backdrop.hidden = true;
    this.root.hidden = true;
    (document.activeElement as HTMLElement | null)?.blur?.(); // give the keys back to the game
  }

  /** A finger held still on the city opens the menu, as right-click does with a mouse. */
  private longPress(canvas: HTMLElement): void {
    let timer = 0;
    let x0 = 0;
    let y0 = 0;
    let restX = 0; // where the finger last came to rest, and when
    let restY = 0;
    let restAt = 0;
    const cancel = () => {
      clearTimeout(timer);
      timer = 0;
    };
    canvas.addEventListener(
      'touchstart',
      (e) => {
        cancel();
        if (e.touches.length !== 1) return;
        x0 = e.touches[0].clientX;
        y0 = e.touches[0].clientY;
        restX = x0;
        restY = y0;
        restAt = 0;
        const check = () => {
          timer = 0;
          if (performance.now() - restAt > LONG_PRESS_REST.ms) this.open(x0, y0);
          else timer = window.setTimeout(check, 90);
        };
        timer = window.setTimeout(check, LONG_PRESS_MS);
      },
      { passive: true },
    );
    canvas.addEventListener(
      'touchmove',
      (e) => {
        if (timer && (e.touches.length !== 1 || Math.hypot(e.touches[0].clientX - x0, e.touches[0].clientY - y0) > LONG_PRESS_SLOP)) cancel();
        if (timer && Math.hypot(e.touches[0].clientX - restX, e.touches[0].clientY - restY) > LONG_PRESS_REST.px) {
          restX = e.touches[0].clientX;
          restY = e.touches[0].clientY;
          restAt = performance.now();
        }
      },
      { passive: true },
    );
    canvas.addEventListener('touchend', cancel, { passive: true });
    canvas.addEventListener('touchcancel', cancel, { passive: true });
  }
}
