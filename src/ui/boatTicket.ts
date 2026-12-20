import type { Vector3 } from 'three';
import { TOUCH_FIRST } from '../render/quality';
import type { BoatTour } from '../world/boatTour';
import { FARE, type BoatRide } from '../world/boatTour/ride';
import { HOURS } from '../world/boatTour/route';

const CSS = `
.boat-ticket {
  position: fixed;
  left: 50%;
  bottom: calc(70px + env(safe-area-inset-bottom));
  transform: translateX(-50%);
  display: none;
  align-items: center;
  gap: 12px;
  max-width: min(600px, calc(100vw - 28px));
  box-sizing: border-box;
  padding: 8px 8px 8px 16px;
  border-radius: 999px;
  font-size: 13px;
  line-height: 1.35;
  color: #f4f7fb;
  background: linear-gradient(160deg, rgba(32, 44, 62, 0.72), rgba(14, 20, 32, 0.6));
  backdrop-filter: blur(16px) saturate(150%);
  -webkit-backdrop-filter: blur(16px) saturate(150%);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  user-select: none;
  z-index: 5;
}
.boat-ticket.visible { display: flex; }
.boat-ticket .boat-text b { font-weight: 600; }
.boat-ticket .boat-sub { opacity: 0.72; font-size: 12px; }
.boat-ticket button {
  flex: none;
  font: inherit;
  font-weight: 600;
  color: #0b2a4f;
  background: #f4f7fb;
  border: 0;
  border-radius: 999px;
  padding: 7px 14px;
  cursor: pointer;
  white-space: nowrap;
}
.boat-ticket button:hover { background: #ffffff; }
.boat-ticket button kbd { margin-left: 6px; color: #0b2a4f; background: rgba(11, 42, 79, 0.12); border-color: transparent; }
.boat-ticket button[hidden] { display: none; }
`;

const clock = (s: number) => {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/**
 * The boat trip's prompt: at the kiosk it offers a ticket and says when she
 * next sails; with a ticket it counts down to boarding (and can skip the wait);
 * aboard it says when she'll be back and offers to get off. B does what the
 * button says.
 */
export class BoatTicket {
  private readonly root: HTMLDivElement;
  private readonly text: HTMLDivElement;
  private readonly button: HTMLButtonElement;
  private shown = '';
  private age = 1;
  private visible = false;

  constructor(
    private readonly tour: BoatTour,
    private readonly ride: BoatRide,
  ) {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.className = 'boat-ticket';
    this.text = document.createElement('div');
    this.text.className = 'boat-text';
    this.button = document.createElement('button');
    this.button.type = 'button';
    this.root.append(this.text, this.button);
    document.body.appendChild(this.root);
    const act = () => {
      this.ride.action();
      this.age = 1;
    };
    this.button.addEventListener('click', (e) => {
      e.stopPropagation();
      act();
    });
    // Keep taps on the panel from reaching the 3D view's gestures.
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyB' || e.repeat || !this.visible || this.button.hidden) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      act();
    });
  }

  update(dt: number, at: Vector3): void {
    this.age += dt;
    if (this.age < 0.25) return;
    this.age = 0;
    const tour = this.tour;
    const ride = this.ride;
    let line = '';
    let sub = '';
    let action = '';
    if (ride.state === 'aboard') {
      line = '<b>Aboard the Mirvari</b>';
      sub =
        tour.phase === 'docked' && tour.untilDocked === 0 && tour.clock >= tour.times.board
          ? `Sails in ${clock(tour.untilDeparture)}`
          : `Back at the pier in ${clock(tour.untilDocked)}${TOUCH_FIRST ? '' : ' · walk the deck with WASD'}`;
      action = 'Get off';
    } else if (ride.state === 'ticket') {
      line = `<b>Ticket: Mirvari boat trip, ${FARE} AZN</b>`;
      sub = `Boarding in ${clock(tour.untilBoarding)}`;
      action = tour.speedup > 1 ? 'Wait normally' : 'Skip the wait';
    } else if (ride.nearKiosk(at)) {
      line = '<b>Boat trip round Baku Bay</b>';
      if (!tour.open) sub = `Trips run ${HOURS.open}:00–${HOURS.close}:00`;
      else {
        sub = tour.boarding ? `Boarding now · sails in ${clock(tour.untilDeparture)}` : `Next departure in ${clock(tour.untilDeparture)}`;
        action = `Buy a ticket — ${FARE} AZN`;
      }
    }
    const key = `${line}|${sub}|${action}`;
    if (key === this.shown) return;
    this.shown = key;
    this.visible = line !== '';
    this.root.classList.toggle('visible', this.visible);
    this.text.innerHTML = line ? `${line}<div class="boat-sub">${sub}</div>` : '';
    this.button.hidden = !action;
    this.button.innerHTML = action ? `${action}${TOUCH_FIRST ? '' : '<kbd>B</kbd>'}` : '';
  }
}
