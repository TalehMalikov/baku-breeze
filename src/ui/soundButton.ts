/**
 * A small speaker beside the ⓘ in the bottom-right corner: it mutes and
 * unmutes the New Year music (the choice is remembered). Shown only in the
 * season, when there is music to hear.
 */

const ON = '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M3 7.5h3l4-3.5v12l-4-3.5H3z" fill="currentColor"/><path d="M13 7a4 4 0 0 1 0 6M15 5a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const OFF = '<svg viewBox="0 0 20 20" width="12" height="12" aria-hidden="true"><path d="M3 7.5h3l4-3.5v12l-4-3.5H3z" fill="currentColor"/><path d="M13 7.5l5 5M18 7.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';

export interface SoundSwitch {
  readonly on: boolean;
  setOn(on: boolean): void;
  onChange(fn: (on: boolean) => void): void;
}

export class SoundButton {
  private readonly button: HTMLButtonElement;

  constructor(private readonly music: SoundSwitch) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'credits-button sound-button';
    button.hidden = true;
    this.button = button;
    this.show(music.on);
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      this.music.setOn(!this.music.on);
      button.blur(); // keep the keys for moving around
    });
    // Taps on the button aren't taps on the city (no menu, no gestures).
    for (const type of ['pointerdown', 'touchstart'] as const) button.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    music.onChange((on) => this.show(on));
    const credits = document.querySelector('.credits');
    if (credits) credits.insertBefore(button, credits.lastElementChild);
    else document.body.append(button);
  }

  /** Shown in the New Year season only. */
  setSeason(on: boolean): void {
    this.button.hidden = !on;
  }

  private show(on: boolean): void {
    this.button.innerHTML = on ? ON : OFF;
    const label = on ? 'New Year music: on (click to mute)' : 'New Year music: off (click to play)';
    this.button.title = label;
    this.button.setAttribute('aria-label', label);
    this.button.setAttribute('aria-pressed', String(on));
  }
}
