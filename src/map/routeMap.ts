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
    fitBoundsOptions: { padding: EDGE_PADDING_PX, pitch: TILT_DEGREES },
  });
  // fitBounds tilts the map but picks the zoom as if it were flat, so the near edge can be cut off.
  // Zoom out until the four corners of the route's box are on screen.
  for (let step = 0; step < 40 && !cornersOnScreen(map, bounds); step++) {
    map.setZoom(map.getZoom() - 0.25);
  }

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

/** True when all four corners of the box sit inside the map view, with the edge padding kept free. */
function cornersOnScreen(map: Map, bounds: LngLatBounds): boolean {
  const width = map.getContainer().clientWidth;
  const height = map.getContainer().clientHeight;
  // Hidden or tiny container: there is no screen to fit into, so don't zoom out for nothing.
  if (width <= 2 * EDGE_PADDING_PX || height <= 2 * EDGE_PADDING_PX) return true;
  const corners = [bounds.getNorthWest(), bounds.getNorthEast(), bounds.getSouthEast(), bounds.getSouthWest()];
  return corners.every((corner) => {
    const { x, y } = map.project(corner);
    return x >= EDGE_PADDING_PX && x <= width - EDGE_PADDING_PX && y >= EDGE_PADDING_PX && y <= height - EDGE_PADDING_PX;
  });
}
