import type { Mode } from '../player/player';

/** A small, quiet overlay: current mode and the controls. */
export class Hud {
  private readonly root: HTMLElement;
  private readonly mode: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly status: HTMLElement;
  private lastMode = '';

  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.mode = document.createElement('div');
    this.mode.className = 'hud-mode';
    this.hint = document.createElement('div');
    this.hint.className = 'hud-hint';
    this.root.append(this.mode, this.hint);
    this.status = document.createElement('div');
    this.status.className = 'status';
    document.body.append(this.root, this.status);
  }

  setStatus(text: string | null): void {
    this.status.textContent = text ?? '';
    this.status.hidden = !text;
  }

  update(mode: Mode, flySpeed: number, locked: boolean): void {
    const label = mode === 'fly' ? `Flying · ${Math.round(flySpeed)} m/s` : 'Walking';
    const key = `${label}|${locked}`;
    if (key === this.lastMode) return;
    this.lastMode = key;
    this.mode.textContent = label;
    const look = locked ? 'Esc frees the mouse' : 'Click to look around';
    this.hint.textContent =
      mode === 'fly'
        ? `${look} · WASD move · E/Q up/down · Shift faster · wheel speed · F walk`
        : `${look} · WASD move · Shift run · Space jump · F fly`;
  }
}
