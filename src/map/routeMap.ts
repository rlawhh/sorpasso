import {
  LngLatBounds,
  Map,
  setWorkerUrl,
  type MapOptions,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

// MapLibre v6 with a bundler (Vite): the worker URL must be set once, before any map is created.
setWorkerUrl(workerUrl);

/** OpenFreeMap: free vector map tiles, no API key needed. */
export const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** Used when the map style can't be fetched: no streets, but the route and avatars can still be drawn on it. */
const PLAIN_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: 'plain-background',
      type: 'background',
      paint: { 'background-color': '#e9ece6' },
    },
  ],
};

/** One route point as [longitude, latitude] (GeoJSON order). */
export type LngLat = [number, number];

const ROUTE_SOURCE_ID = 'route';
const ROUTE_LAYER_ID = 'route-line';
const TILT_DEGREES = 60;
const EDGE_PADDING_PX = 40;

/** Creates a map on the OpenFreeMap style that stays usable when that style can't be fetched. */
export function createMap(options: Omit<MapOptions, 'style'>): Map {
  const map = new Map({ ...options, style: MAP_STYLE_URL });
  // If the style can't be fetched (OpenFreeMap down, offline, wifi blocking it), 'load' never fires and the
  // screen stays empty. Errors before 'style.load' can only come from that fetch, so switch to the plain style.
  // An 'error' listener stops MapLibre's own logging, so log every error here.
  let styleSettled = false;
  map.once('style.load', () => (styleSettled = true));
  map.on('error', (event) => {
    console.error(event.error);
    if (styleSettled) return;
    styleSettled = true;
    map.setStyle(PLAIN_STYLE, { diff: false });
  });
  return map;
}

/**
 * Creates a tilted map that frames the whole route and draws it as lines.
 * The route comes in parts split where GPS was lost, so no straight line is drawn across a gap.
 */
export function createRouteMap(container: HTMLElement, route: LngLat[][]): Map {
  // A one-point part has no line to draw; it still counts for framing.
  const lines = route.filter((part) => part.length >= 2);
  if (lines.length === 0) {
    throw new Error('경로를 그리려면 이어진 점이 2개 이상 필요해요.');
  }

  const points = route.flat();
  const bounds = points.reduce(
    (box, point) => box.extend(point),
    new LngLatBounds(points[0], points[0]),
  );

  const map = createMap({
    container,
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
        geometry: { type: 'MultiLineString', coordinates: lines },
      },
    });
    map.addLayer({
      id: ROUTE_LAYER_ID,
      type: 'line',
      source: ROUTE_SOURCE_ID,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#c92a17', 'line-width': 5 },
    });
  });

  return map;
}

/** True when all four corners of the box sit inside the map view, with the edge padding kept free. */
function cornersOnScreen(map: Map, bounds: LngLatBounds): boolean {
  const width = map.getContainer().clientWidth;
  const height = map.getContainer().clientHeight;
  // Hidden or tiny container: there is no screen to fit into, so don't zoom out for nothing.
  if (width <= 2 * EDGE_PADDING_PX || height <= 2 * EDGE_PADDING_PX)
    return true;
  const corners = [
    bounds.getNorthWest(),
    bounds.getNorthEast(),
    bounds.getSouthEast(),
    bounds.getSouthWest(),
  ];
  return corners.every((corner) => {
    const { x, y } = map.project(corner);
    return (
      x >= EDGE_PADDING_PX &&
      x <= width - EDGE_PADDING_PX &&
      y >= EDGE_PADDING_PX &&
      y <= height - EDGE_PADDING_PX
    );
  });
}
