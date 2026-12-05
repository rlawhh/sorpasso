import { LngLatBounds, Map, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// MapLibre v6 with a bundler (Vite): the worker URL must be set once, before any map is created.
setWorkerUrl(workerUrl);

/** OpenFreeMap: free vector map tiles, no API key needed. */
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** One route point as [longitude, latitude] (GeoJSON order). */
export type LngLat = [number, number];

const ROUTE_SOURCE_ID = 'route';
const ROUTE_LAYER_ID = 'route-line';
const TILT_DEGREES = 60;
const EDGE_PADDING_PX = 40;

/** Creates a tilted map that frames the whole route and draws it as a line. */
export function createRouteMap(container: HTMLElement, route: LngLat[]): Map {
  if (route.length < 2) {
    throw new Error('경로를 그리려면 점이 2개 이상 필요해요.');
  }

  const bounds = route.reduce((box, point) => box.extend(point), new LngLatBounds(route[0], route[0]));

  const map = new Map({
    container,
    style: MAP_STYLE_URL,
    bounds,
    // pitch goes here (not as a top-level option) so the first fit already accounts for the tilt.
    fitBoundsOptions: { padding: EDGE_PADDING_PX, pitch: TILT_DEGREES },
  });

  map.on('load', () => {
    map.addSource(ROUTE_SOURCE_ID, {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: route },
      },
    });
    map.addLayer({
      id: ROUTE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#ff4d2e', 'line-width': 5 },
    });
  });

  return map;
}
