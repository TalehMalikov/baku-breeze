/**
 * Things standing in the carriageway that traffic must not drive through: wrecks left by crashes, a car the
 * player has stopped in a lane. Crash code adds them; traffic reads them each frame and waits behind them or
 * goes round them. World space, meters; heading is the yaw in radians (0 faces -Z, as the vehicles use).
 */
export interface TrafficBlocker {
  x: number;
  z: number;
  heading: number;
  halfLength: number;
  halfWidth: number;
  /** Moves it, if it's something another car can push out of itself (a wreck). */
  push?(dx: number, dz: number): void;
}

const blockers = new Map<number, TrafficBlocker>();
let nextId = 1;

export const trafficBlockers = {
  /** Adds a blocker and returns its id (keep the object: moving it moves the blocker). */
  add(b: TrafficBlocker): number {
    const id = nextId++;
    blockers.set(id, b);
    return id;
  },
  remove(id: number): void {
    blockers.delete(id);
  },
  /** Every blocker, for traffic to look through (don't keep the iterator across frames). */
  all(): IterableIterator<TrafficBlocker> {
    return blockers.values();
  },
  get size(): number {
    return blockers.size;
  },
};
