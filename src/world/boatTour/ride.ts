import { Vector3 } from 'three';
import type { Player, Ride } from '../../player/player';
import type { Terrain } from '../terrain';
import type { BoatTour } from './index';
import { clampToStandingDeck, SHIP, shipLocal } from './mirvari';
import { KIOSK } from './pier';

/** The fare on the board, AZN (decks 1 and 2; the top deck is 10). */
export const FARE = 5;
const EYE = 1.62; // m above the deck
const DECK_WALK = 1.5; // m/s
const KIOSK_RANGE = 26; // m from the kiosk where the ticket can be bought
const WAIT_SPEEDUP = 40; // how much faster the boat's clock runs while a ticket holder skips the wait
/** Where the rider steps ashore: the quay by the pier's root, facing the boat. */
const ASHORE = { x: 1698.6, z: -750.2, yaw: Math.PI };

export type RideState = 'none' | 'ticket' | 'aboard';

/**
 * Riding the boat: buy a ticket at the kiosk, wait for boarding (or skip the
 * wait), stand on the open deck aft for the trip, walk about it with the move
 * keys and look around freely; step ashore when she's back alongside, or get
 * off early (into the air above her).
 */
export class BoatRide implements Ride {
  state: RideState = 'none';
  /** True once she has sailed with the rider aboard. */
  private sailed = false;
  private readonly local = { x: 0, z: 0 };
  private lastYaw = 0;
  private readonly eye = new Vector3();

  constructor(
    private readonly tour: BoatTour,
    private readonly player: Player,
    private readonly terrain: Terrain,
  ) {}

  /** True when the camera is at the kiosk, near the ground. */
  nearKiosk(at: Vector3): boolean {
    const d = Math.hypot(at.x - KIOSK.x, at.z - KIOSK.z);
    return d < KIOSK_RANGE && at.y - this.terrain.heightAt(at.x, at.z) < 30;
  }

  /** The one control (B, or the button): buy a ticket, skip the wait, or get off. */
  action(): void {
    if (this.state === 'aboard') this.leave(this.tour.phase === 'docked' && !this.sailed);
    else if (this.state === 'ticket') this.tour.speedup = this.tour.speedup > 1 ? 1 : WAIT_SPEEDUP;
    else if (this.tour.open) {
      this.state = 'ticket';
      if (this.tour.boarding) this.embark();
    }
  }

  /** Each frame, before the player moves: board when boarding starts, notice if the player left. */
  update(): void {
    if (this.state === 'ticket') {
      if (!this.tour.open) this.cancel();
      else if (this.tour.boarding) this.embark();
      else if (Math.hypot(this.player.position.x - KIOSK.x, this.player.position.z - KIOSK.z) > 90) this.cancel();
    } else if (this.state === 'aboard' && this.player.ride !== this) {
      // Left by changing mode or jumping somewhere.
      this.state = 'none';
      this.tour.speedup = 1;
    }
  }

  private cancel(): void {
    this.state = 'none';
    this.tour.speedup = 1;
  }

  private embark(): void {
    this.state = 'aboard';
    this.sailed = false;
    this.tour.speedup = 1;
    // On deck 2 aft, by the starboard rail, looking out over the stern to the bay.
    this.local.x = 2.2;
    this.local.z = shipLocal.Z(4.5);
    this.player.board(this);
    this.lastYaw = this.tour.yaw;
    this.player.yaw = this.tour.yaw + Math.PI * 0.78;
    this.player.pitch = -0.06;
    this.place();
  }

  /** Off the boat: ashore at the pier, or (mid-trip) up into the air above her. */
  private leave(ashore: boolean): void {
    this.state = 'none';
    this.tour.speedup = 1;
    if (ashore) {
      const y = this.terrain.heightAt(ASHORE.x, ASHORE.z) + 1.7;
      this.player.restore('walk', ASHORE.x, y, ASHORE.z, ASHORE.yaw, 0);
    } else {
      this.player.ride = null;
      this.player.position.y += 6;
    }
  }

  carry(dt: number, f: number, r: number, player: Player): boolean {
    const tour = this.tour;
    if (tour.phase !== 'docked') this.sailed = true;
    // Back alongside: everyone walks off, the rider too.
    if (this.sailed && tour.phase === 'docked' && tour.disembarking) {
      this.leave(true);
      return false;
    }
    // Walk about the deck: the move keys go where the rider looks, relative to the boat.
    if (f || r) {
      const rel = player.yaw - tour.yaw;
      const fx = -Math.sin(rel);
      const fz = -Math.cos(rel);
      const step = DECK_WALK * dt;
      this.local.x += (fx * f + -fz * r) * step;
      this.local.z += (fz * f + fx * r) * step;
      clampToStandingDeck(this.local);
    }
    // Turn with the boat.
    const turn = tour.yaw - this.lastYaw;
    player.yaw += Math.atan2(Math.sin(turn), Math.cos(turn));
    this.lastYaw = tour.yaw;
    this.place();
    return true;
  }

  /** Puts the player's eye on the deck where they stand, riding the boat's motion. */
  private place(): void {
    this.tour.ship.updateMatrixWorld();
    this.eye.set(this.local.x, SHIP.deck2 + EYE, this.local.z).applyMatrix4(this.tour.ship.matrixWorld);
    this.player.position.copy(this.eye);
  }
}
