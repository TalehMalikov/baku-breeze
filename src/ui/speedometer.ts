import { REDLINE, type CarDynamics } from '../player/carDynamics';

/**
 * Speed, gear and revs in a small frosted panel, only while driving the car. The page is touched
 * only when what it says changes.
 */
export class Speedometer {
  private readonly root = document.createElement('div');
  private readonly speed = document.createElement('span');
  private readonly gear = document.createElement('span');
  private readonly revs = document.createElement('span');
  private shown = false;
  private lastSpeed = -1;
  private lastGear = '';
  private lastRevs = -1;

  constructor() {
    this.root.className = 'speedo';
    this.root.setAttribute('aria-hidden', 'true');
    this.speed.className = 'speedo-speed';
    this.gear.className = 'speedo-gear';
    const unit = document.createElement('span');
    unit.className = 'speedo-unit';
    unit.textContent = 'km/h';
    const bar = document.createElement('div');
    bar.className = 'speedo-revs';
    bar.append(this.revs);
    this.root.append(this.gear, this.speed, unit, bar);
    document.body.append(this.root);
  }

  /** `car`: the car being driven, or null; `speed` m/s. */
  update(car: CarDynamics | null, speed: number): void {
    const show = car !== null;
    if (show !== this.shown) {
      this.shown = show;
      this.root.classList.toggle('visible', show);
    }
    if (!car) return;
    const kmh = Math.round(Math.abs(speed) * 3.6);
    if (kmh !== this.lastSpeed) this.speed.textContent = String((this.lastSpeed = kmh));
    const gear = car.gear < 0 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    if (gear !== this.lastGear) this.gear.textContent = this.lastGear = gear;
    const revs = Math.round((car.rpm / REDLINE) * 60) / 60;
    if (revs !== this.lastRevs) {
      this.lastRevs = revs;
      this.revs.style.transform = `scaleX(${revs.toFixed(3)})`;
      this.revs.classList.toggle('high', revs > 0.9);
    }
  }
}
