import { MathUtils } from 'three';

/** A place to fly to: where the camera goes (x, z, eye meters above the ground) and where it looks (degrees). */
export interface Place {
  name: string;
  x: number;
  z: number;
  eye: number;
  yaw: number;
  pitch: number;
}

/** Views chosen to show each landmark well, with the sun mostly behind the camera. */
export const PLACES: Place[] = [
  { name: 'Maiden Tower and the Old City', x: 80, z: 90, eye: 45, yaw: 42, pitch: -18 },
  { name: 'Palace of the Shirvanshahs', x: -250, z: 30, eye: 35, yaw: 47, pitch: -20 },
  { name: 'Old City lanes (street level)', x: -150, z: -60, eye: 1.7, yaw: 90, pitch: 2 },
  { name: 'Baku Bay and the Boulevard', x: 500, z: 700, eye: 40, yaw: 20, pitch: -5 },
  { name: 'Flame Towers', x: -900, z: 1180, eye: 70, yaw: 3, pitch: 10 },
  { name: "Highland Park and Martyrs' Lane", x: -640, z: 1240, eye: 60, yaw: 24, pitch: -25 },
  { name: 'Government House', x: 1335, z: -690, eye: 28, yaw: 8, pitch: 4 },
  { name: 'Crescent Hotel and the east seafront', x: 1500, z: -300, eye: 60, yaw: -35, pitch: 2 },
  { name: 'Port Baku Towers', x: 2030, z: -880, eye: 70, yaw: -40, pitch: 6 },
  { name: 'State Flag Square', x: 400, z: 2700, eye: 40, yaw: -43, pitch: 14 },
  { name: 'Baku Crystal Hall', x: 1000, z: 2600, eye: 40, yaw: -35, pitch: -10 },
  { name: 'Whole city from above', x: 900, z: 2200, eye: 900, yaw: -12, pitch: -32 },
];

/** "Go to" menu (top left): picking a place flies the camera there. */
export class PlacesMenu {
  constructor(onPick: (place: Place, yaw: number, pitch: number) => void) {
    const root = document.createElement('div');
    root.className = 'places';
    const select = document.createElement('select');
    select.className = 'places-select';
    select.setAttribute('aria-label', 'Go to a place');
    const prompt = document.createElement('option');
    prompt.textContent = 'Go to…';
    prompt.value = '';
    select.append(prompt);
    PLACES.forEach((p, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = p.name;
      select.append(o);
    });
    select.addEventListener('change', () => {
      const p = PLACES[Number(select.value)];
      select.value = '';
      select.blur(); // give the keys back to the game
      if (p) onPick(p, MathUtils.degToRad(p.yaw), MathUtils.degToRad(p.pitch));
    });
    // Keys pressed while the menu has focus shouldn't move the player.
    select.addEventListener('keydown', (e) => e.stopPropagation());
    root.append(select);
    document.body.append(root);
  }
}
