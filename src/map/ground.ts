import type { RasterDEMSourceSpecification } from 'maplibre-gl';
import type { LngLat } from './routeMap';

/** The finest zoom that exists for the whole world; one pixel is about 16 m in Korea. */
const ZOOM = 12;
const TILE_PX = 512;

const tileUrl = (z: number | string, x: number | string, y: number | string) =>
  `https://tiles.mapterhorn.com/${z}/${x}/${y}.webp`;

/**
 * Ground heights: Copernicus GLO-30 (one height about every 30 m) through Mapterhorn, no key needed.
 * Against the heights the weather service publishes for 38 stations on Jeju it is typically 1.6 m off,
 * so it is good for long climbs, not for steps and bridges.
 */
export const GROUND_SOURCE: RasterDEMSourceSpecification = {
  type: 'raster-dem',
  tiles: [tileUrl('{z}', '{x}', '{y}')],
  encoding: 'terrarium',
  tileSize: TILE_PX,
  maxzoom: ZOOM,
  attribution:
    '<a href="https://mapterhorn.com/attribution" target="_blank">© Mapterhorn</a>, Copernicus DEM',
};

async function loadTile(x: number, y: number): Promise<Uint8ClampedArray> {
  const answer = await fetch(tileUrl(ZOOM, x, y));
  if (!answer.ok) throw new Error(`Ground heights: ${answer.status}`);
  // The numbers are stored as colours, so the browser must not correct them.
  const image = await createImageBitmap(await answer.blob(), {
    colorSpaceConversion: 'none',
  });
  const context = new OffscreenCanvas(TILE_PX, TILE_PX).getContext('2d')!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, TILE_PX, TILE_PX).data;
}

/** Ground height in metres at each place, blended from the four nearest pixels. Throws when the tiles can't be read. */
export async function groundHeights(
  places: readonly LngLat[],
): Promise<number[]> {
  const worldPx = 2 ** ZOOM * TILE_PX;
  const tiles = new Map<string, Promise<Uint8ClampedArray>>();
  const heightAt = async (px: number, py: number): Promise<number> => {
    // The map is a ring from west to east: the pixel beside 180° is the one at -180°. North and south it just ends.
    px = ((px % worldPx) + worldPx) % worldPx;
    py = Math.min(Math.max(py, 0), worldPx - 1);
    const x = Math.floor(px / TILE_PX);
    const y = Math.floor(py / TILE_PX);
    const id = `${x}/${y}`;
    if (!tiles.has(id)) tiles.set(id, loadTile(x, y));
    const data = await tiles.get(id)!;
    const i = ((py - y * TILE_PX) * TILE_PX + (px - x * TILE_PX)) * 4;
    return data[i] * 256 + data[i + 1] + data[i + 2] / 256 - 32768;
  };
  return Promise.all(
    places.map(async ([lng, lat]) => {
      const mercator = Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI;
      const px = ((lng + 180) / 360) * worldPx - 0.5;
      const py = ((1 - mercator) / 2) * worldPx - 0.5;
      const x = Math.floor(px);
      const y = Math.floor(py);
      const [a, b] = [px - x, py - y];
      const [nw, ne, sw, se] = await Promise.all([
        heightAt(x, y),
        heightAt(x + 1, y),
        heightAt(x, y + 1),
        heightAt(x + 1, y + 1),
      ]);
      return (nw * (1 - a) + ne * a) * (1 - b) + (sw * (1 - a) + se * a) * b;
    }),
  );
}
