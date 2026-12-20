import type { FacadeStyle } from '../../data/cityData';

/**
 * Proportions and colors of each facade style. A facade is a grid of tiles:
 * one bay wide and one storey tall, with a taller ground floor below and a
 * cornice or parapet band on top. Bays and storeys stretch a little so a whole
 * number fits each wall and each building height.
 */
export interface StyleSpec {
  /** Typical bay width, storey height, ground-floor height and top band, meters. */
  bay: number;
  floor: number;
  ground: number;
  top: number;
  /** How far the roof sits below the top of the walls (the parapet), meters. */
  parapet: number;
  /** Wall colors (sRGB), picked per building. The stone and render in the tiles take this tint. */
  walls: string[];
  roofs: string[];
  /** Hipped roofs' sheet metal (sRGB): galvanized and painted, picked per building. */
  metalRoofs: string[];
  /** Share of windows lit at night. */
  occupancy: number;
  /** Stone grain in the tiles. */
  grain: number;
  /** How far the window glass sits back from the wall face, meters. */
  recess: number;
}

export const STYLE_SPECS: Record<FacadeStyle, StyleSpec> = {
  oldcity: {
    bay: 3.2, floor: 3.3, ground: 3.3, top: 0.6, parapet: 0.5,
    walls: ['#dcc9a0', '#d3be92', '#e2d2ad', '#cdb68a', '#d8c39b'],
    roofs: ['#5a544b', '#4e4942', '#645c50', '#6e6252'], // kir (bitumen), some sun-bleached
    metalRoofs: ['#8f9596'],
    occupancy: 0.45, grain: 0.16, recess: 0.3,
  },
  classic: {
    bay: 3.4, floor: 4.0, ground: 4.6, top: 1.5, parapet: 0.9,
    walls: ['#e6d6b4', '#dccaa2', '#ead9b9', '#d4bf96', '#e3cfa6', '#efe2c7', '#d9c0a0', '#e0c99a'],
    roofs: ['#9a948a', '#a5a29b', '#8b7a66', '#b0aca4', '#8e8a82'], // gravel and bitumen
    // Galvanized sheet (pale, weathered, darkened) on most, then painted brick red, green and slate.
    metalRoofs: ['#a5a29b', '#b0aca4', '#9aa09f', '#8d9496', '#a3a8a6', '#7f8584', '#8f6450', '#9c5e48', '#8f6450', '#6f7f6c', '#64776b', '#646b6e'],
    occupancy: 0.5, grain: 0.1, recess: 0.24,
  },
  soviet: {
    bay: 3.2, floor: 3.0, ground: 3.4, top: 0.8, parapet: 0.7,
    walls: ['#e2ddd2', '#d6cdb8', '#dcc8b4', '#cfcbc2', '#e6dcc6', '#c9c0ae'],
    roofs: ['#8e8a82', '#9a958b', '#857f75', '#a7a197'],
    metalRoofs: ['#9a9d9b', '#8a8f90', '#a7a59e', '#7e8282', '#8f6450'], // galvanized or asbestos-cement sheet
    occupancy: 0.55, grain: 0.08, recess: 0.12,
  },
  glass: {
    bay: 1.6, floor: 3.7, ground: 5.0, top: 1.0, parapet: 1.0,
    walls: ['#7fa3b0', '#6f90a8', '#8a9fa6', '#a09682', '#6d8f96'],
    roofs: ['#b2b0ab', '#a19f9a'],
    metalRoofs: ['#8d9496'],
    occupancy: 0.4, grain: 0.02, recess: 0,
  },
  modern: {
    // Baku's new-builds: cream, beige and sandy stone or composite panels, some near white,
    // pinkish or pale grey (storeys of about 3.3 m, a podium of shops, a frieze on top).
    bay: 3.0, floor: 3.3, ground: 4.8, top: 1.4, parapet: 0.9,
    walls: ['#dccdb0', '#cbb594', '#e6dccb', '#bfae94', '#d2c2a6', '#e0d4bd', '#e9e4da', '#d8c4a4', '#dbc9bb', '#d6c09c'],
    roofs: ['#b5b1a9', '#a29e96', '#aaa69e', '#94897a'],
    metalRoofs: ['#8a3f33', '#7c3b30', '#94523f', '#5e6366'], // new blocks: red or graphite tile-profile sheet
    occupancy: 0.5, grain: 0.05, recess: 0.1,
  },
};
