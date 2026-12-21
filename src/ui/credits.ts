/**
 * The map credits behind a small ⓘ in the bottom-right corner: a click (or tap) shows the
 * copyright notice and the OpenStreetMap and terrain attribution in small print; another click, or a click elsewhere, hides it.
 */
export class Credits {
  constructor() {
    const root = document.createElement('div');
    root.className = 'credits';
    const text = document.createElement('div');
    text.className = 'credits-text';
    text.hidden = true;
    text.innerHTML =
      '© 2026 Taleh Malikov. All rights reserved.<br>' +
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · ' +
      'terrain: SRTM, courtesy of the <a href="https://www.usgs.gov/" target="_blank" rel="noopener">U.S. Geological Survey</a>';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'credits-button';
    button.textContent = 'i';
    button.title = 'Map data credits';
    button.setAttribute('aria-label', 'Map data credits');
    button.setAttribute('aria-expanded', 'false');
    const toggle = (show: boolean) => {
      text.hidden = !show;
      button.setAttribute('aria-expanded', String(show));
    };
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle(text.hidden !== false);
      button.blur(); // keep the keys for moving around
    });
    window.addEventListener('pointerdown', (e) => {
      if (!text.hidden && !root.contains(e.target as Node)) toggle(false);
    });
    root.append(text, button);
    document.body.append(root);
  }
}
