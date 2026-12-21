/**
 * The loading card for a link to a view (intro/card.ts puts it on screen): the logo and a thin gold
 * line that fills as the city is built, then a fade into the view. Each step sets where the line
 * should be by the time the next one starts and eases it there on the compositor, so it keeps
 * moving while a step holds up the page.
 */
export class LoadingCard {
  private readonly root = document.querySelector<HTMLElement>('.intro');
  private readonly fill = this.root?.querySelector<HTMLElement>('.intro-progress-fill') ?? null;

  /** Eases the line toward `to` (0 to 1) over about `seconds`, and lets a frame be drawn so it starts. */
  step(to: number, seconds: number): Promise<void> {
    if (this.fill) {
      this.fill.style.transition = `transform ${seconds}s cubic-bezier(0.25, 0.7, 0.35, 1)`;
      this.fill.style.transform = `scaleX(${to})`;
    }
    return new Promise((resolve) => {
      // A frame (so the line's new course is on the compositor before the page is busy), or a moment in a hidden tab.
      requestAnimationFrame(() => window.setTimeout(resolve, 0));
      window.setTimeout(resolve, 120);
    });
  }

  /** The city is ready: the line completes and the card fades into the view. */
  done(): void {
    const root = this.root;
    if (!root) return;
    if (this.fill) {
      this.fill.style.transition = 'transform 0.35s ease-out';
      this.fill.style.transform = 'scaleX(1)';
    }
    window.setTimeout(() => {
      root.classList.add('landed');
      document.documentElement.classList.remove('intro-playing');
    }, 300);
    window.setTimeout(() => root.classList.add('gone'), 2600);
  }

  /** The city couldn't load: the card goes, for the error message. */
  fail(): void {
    this.root?.classList.add('gone');
    document.documentElement.classList.remove('intro-playing');
  }
}
