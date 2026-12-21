/** A place to fly to: where the camera goes (x, z, eye meters above the ground) and where it looks (degrees). */
export interface Place {
  name: string;
  x: number;
  z: number;
  eye: number;
  yaw: number;
  pitch: number;
}

/** Views chosen to show each landmark well, with the sun mostly behind the camera. Listed under "Go to" in the right-click menu. */
export const PLACES: Place[] = [
  { name: 'Maiden Tower and the Old City', x: 80, z: 90, eye: 45, yaw: 42, pitch: -18 },
  { name: 'Palace of the Shirvanshahs', x: -250, z: 30, eye: 35, yaw: 47, pitch: -20 },
  { name: 'Old City lanes (street level)', x: -150, z: -60, eye: 1.7, yaw: 90, pitch: 2 },
  { name: 'Baku Bay and the Boulevard', x: 500, z: 700, eye: 40, yaw: 20, pitch: -5 },
  { name: 'Deniz Mall from the sea', x: 345.6, z: 916.2, eye: 3.8, yaw: 82, pitch: 5 },
  { name: 'Baku Eye', x: -70, z: 1288, eye: 10, yaw: -78, pitch: 11 },
  { name: 'Boat trip pier by the Sea Terminal (B for a ticket)', x: 1679, z: -757, eye: 1.7, yaw: -150, pitch: 0 },
  { name: 'Flame Towers', x: -900, z: 1180, eye: 70, yaw: 3, pitch: 10 },
  { name: "Highland Park and Martyrs' Lane", x: -640, z: 1240, eye: 60, yaw: 24, pitch: -25 },
  { name: 'Baku TV Tower', x: -1000, z: 1840, eye: 30, yaw: 38, pitch: 22 },
  { name: 'Government House', x: 1335, z: -690, eye: 28, yaw: 8, pitch: 4 },
  { name: 'Crescent Hotel and the east seafront', x: 1500, z: -300, eye: 60, yaw: -35, pitch: 2 },
  { name: 'Port Baku Towers', x: 2030, z: -880, eye: 70, yaw: -40, pitch: 6 },
  { name: 'State Flag Square', x: 400, z: 2700, eye: 40, yaw: -43, pitch: 14 },
  { name: 'Baku Crystal Hall', x: 1000, z: 2600, eye: 40, yaw: -35, pitch: -10 },
  { name: 'Whole city from above', x: 900, z: 2200, eye: 900, yaw: -12, pitch: -32 },
];
