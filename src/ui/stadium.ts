import * as THREE from 'three';

/**
 * The one place everything in this app happens: a running track with trees and floodlights behind it. Home shows it at
 * four hours of the day, and a battle is run on it too, so going from one to the other is not going somewhere else.
 * Only its light changes; these are the lights.
 */
export type Hour = 'morning' | 'noon' | 'sunset' | 'night';
export const HOURS: readonly Hour[] = ['morning', 'noon', 'sunset', 'night'];

export interface Light {
  /** The sky from the top down to the trees, as a CSS background. */
  sky: string;
  /** The sky just over the trees, and the haze that far ground goes into. */
  horizon: string;
  haze: string;
  /** Trees and lamp posts, as they stand against that sky, and the lamps on them. */
  trees: string;
  lamps: string;
  /** The rubber of the track and the grass beside it, with their light in them. */
  lane: string;
  grass: string;
  /** Light from the sky and back from the ground: colour, colour, strength. */
  air: [string, string, number];
  /** The sun (at night the floodlights): colour, strength and where it stands for someone running along +x. */
  sun: [string, number, [number, number, number]];
  /** What comes back from the front, so faces can be seen: colour, strength. */
  front: [string, number];
  /** How dark a shadow is. */
  shade: number;
}

export const LIGHTS: Record<Hour, Light> = {
  morning: {
    sky: 'linear-gradient(#6fa3cf, #a9cbe2 45%, #e6dfcf 82%, #f6e3c3)',
    horizon: '#f1e2c8',
    haze: '#e3d6c2',
    trees: '#7d9388',
    lamps: '#f4f1e6',
    lane: '#b9604a',
    grass: '#86a05c',
    air: ['#d6e6f4', '#b58a70', 2.3],
    sun: ['#ffe7bf', 3.6, [-8, 5, -4.5]],
    front: ['#fff1dc', 1.6],
    shade: 0.34,
  },
  noon: {
    sky: 'linear-gradient(#2f7fc4, #6fb0e0 48%, #cfe6f3 86%, #e8f3f7)',
    horizon: '#e0eff6',
    haze: '#d3e4ea',
    trees: '#5f8a66',
    lamps: '#ffffff',
    lane: '#c25a43',
    grass: '#7fa650',
    air: ['#dcecfb', '#b98a72', 2.5],
    sun: ['#fffaf0', 3.4, [-3, 9, 4]],
    front: ['#ffffff', 1],
    shade: 0.36,
  },
  sunset: {
    sky: 'linear-gradient(#34466c, #6b6c90 38%, #c08d8c 66%, #f0b184 88%, #f3bb8b)',
    horizon: '#f0b184',
    haze: '#a8705c',
    trees: '#4d444e',
    lamps: '#ffe9c8',
    lane: '#8f4534',
    grass: '#3a3a2c',
    air: ['#a9b7d0', '#6a453a', 1.7],
    sun: ['#ffbe8c', 5, [-9, 3.3, -5.5]],
    front: ['#ffd2a8', 1.6],
    shade: 0.5,
  },
  night: {
    sky: 'linear-gradient(#0c1526, #14233c 52%, #233753 86%, #2d4460)',
    horizon: '#2d4460',
    haze: '#1b2a3e',
    trees: '#101a28',
    lamps: '#f5f8ff',
    lane: '#5d342f',
    grass: '#1a2722',
    air: ['#6f86ad', '#2b2a35', 1.5],
    sun: ['#eaf1ff', 4.4, [5, 9, -3.5]],
    front: ['#dfe9ff', 2],
    shade: 0.6,
  },
};

/** Metres between two lanes, and of track that one tile of the ground covers along them. */
export const LANE_M = 1.22;
export const TILE_M = 0.61;

/**
 * Rubber and one white line: a tile of one lane, to be repeated along x (every TILE_M) and across (every LANE_M). Its
 * rubber is a light grey grain, so the material's own colour gives it the hour's. Made here, nothing is loaded.
 */
export function laneTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#e4e4e4';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const picture = pen.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < picture.data.length; i += 4) {
    const grain = (Math.random() - 0.5) * 46;
    for (let part = 0; part < 3; part++) picture.data[i + part] += grain;
  }
  pen.putImageData(picture, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 16;
  return texture;
}

/** The tree line and the floodlights as pictures that repeat sideways, in an hour's colours: CSS `background-image`s. */
export function skyline({ trees, lamps }: Light): {
  trees: string;
  lamps: string;
} {
  const url = (wide: number, tall: number, inside: string) =>
    `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${wide}' height='${tall}' viewBox='0 0 ${wide} ${tall}'>${inside}</svg>`)}")`;
  // The same trees every time: they are a place, not weather.
  const crowns: string[] = [];
  let x = 0;
  for (let k = 0; x < 1600; k++) {
    const r = 26 + ((k * 37) % 35);
    for (const at of [x - 1600, x, x + 1600])
      if (at > -70 && at < 1670)
        crowns.push(`<circle cx='${at}' cy='${78 - r * 0.35}' r='${r}'/>`);
    x += 18 + ((k * 53) % 23);
  }
  const post = (at: number, tall: number) =>
    `<path fill='${trees}' d='M${at - 2} ${300 - tall}h4V300h-4zM${at - 34} ${285 - tall}h68v30h-68z'/><g fill='${lamps}'>${Array.from(
      { length: 10 },
      (_, k) =>
        `<circle cx='${at - 27 + (k % 5) * 13.5}' cy='${294 - tall + (k > 4 ? 13 : 0)}' r='4.4'/>`,
    ).join('')}</g>`;
  return {
    trees: url(
      1600,
      90,
      `<g fill='${trees}'>${crowns.join('')}<path d='M0 60H1600V90H0z'/></g>`,
    ),
    lamps: url(1600, 300, post(250, 236) + post(645, 200) + post(1320, 215)),
  };
}
