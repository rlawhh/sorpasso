import {
  LngLatBounds,
  Marker,
  type GeoJSONSource,
  type Map as MapLibreMap,
  type PaddingOptions,
} from 'maplibre-gl';
import { addBuildings, showBuildings } from '../../map/buildings';
import { calmStyle } from '../../map/calmStyle';
import { GROUND_SOURCE } from '../../map/ground';
import { createMap, type LngLat } from '../../map/routeMap';
import { satelliteTiles, VWORLD_CREDIT, VWORLD_KEY } from '../../map/vworld';
import { stretches, type CoursePoint } from './courseProfile';
import { metresBetween } from './run';

/** 지도: the quiet flat map. 위성: satellite pictures from above. 입체: tilted, with hills and buildings. */
export type Base = 'plain' | 'photo' | 'solid';

const INK = '#1f2426';
/** Start and finish closer than this (metres) share one label. */
const LOOP_M = 40;
/** Longer courses than this (km) get a dot every 5 km: more would cover the line. */
const EVERY_KM_UP_TO = 12;
const PHONE_PX = 820;
const SOLID_PITCH = 55;
const SOLID_BEARING = 25;
/** fitting a tilted map leaves the course small: come this much closer. */
const SOLID_CLOSER = 0.55;
const MAX_FIT_ZOOM = 17;
const MOVE_MS = 900;
/** The map's own roads lie over the satellite pictures; this much of them stays visible. */
const ROADS_ON_PHOTO = 0.28;
const COURSE_BOTTOM_LAYER = 'course-case';

export interface CourseMap {
  map: MapLibreMap;
  setBase(base: Base): void;
  /** One colour per course point. */
  setColours(colours: readonly string[]): void;
  /** Shows the dot with its text at a course point, or hides it. */
  showSpot(index: number | null, text?: string): void;
  /** Marks a stretch of the course, or nothing. */
  highlight(stretch: { from: number; to: number } | null): void;
}

interface Events {
  /** Pointed at the course (index), or away from it (null). */
  onPoint(index: number | null): void;
  /** Satellite pictures can't be had here: the key doesn't fit this web address, or there are none for the place. */
  onNoPhoto(): void;
}

function label(text: string): HTMLElement {
  const element = document.createElement('div');
  element.className = 'cs-end';
  element.textContent = text;
  return element;
}

/** The map of the course screen. `route` is the recorded line (what the map frames), `points` the same cut every 10 m. */
export function createCourseMap(
  container: HTMLElement,
  route: readonly LngLat[],
  points: readonly CoursePoint[],
  { onPoint, onNoPhoto }: Events,
): CourseMap {
  const phone = window.innerWidth <= PHONE_PX;
  const padding: PaddingOptions = phone
    ? { top: 84, bottom: 60, left: 34, right: 34 }
    : { top: 70, bottom: 80, left: 90, right: 90 };
  const bounds = route.reduce(
    (box, point) => box.extend(point),
    new LngLatBounds(route[0], route[0]),
  );
  const map = createMap({
    container,
    bounds,
    fitBoundsOptions: { padding, maxZoom: MAX_FIT_ZOOM },
    attributionControl: { compact: true },
  });

  let loaded = false;
  let base: Base = 'plain';
  let colours: readonly string[] = [];
  const line = ([from, to]: [number, number]) =>
    points.slice(from, to + 1).map(({ at }) => at);
  const source = (id: string) => map.getSource<GeoJSONSource>(id);

  const spot = document.createElement('div');
  spot.className = 'cs-spot';
  const spotText = document.createElement('div');
  spotText.className = 'cs-tip';
  spot.append(spotText);
  spot.hidden = true;
  const spotMarker = new Marker({ element: spot })
    .setLngLat(points[0].at)
    .addTo(map);

  function paint(): void {
    source('course')?.setData({
      type: 'FeatureCollection',
      features: stretches(points, 1).map(([from, to]) => ({
        type: 'Feature',
        properties: { colour: colours[from] ?? INK },
        geometry: { type: 'LineString', coordinates: line([from, to]) },
      })),
    });
  }

  function addCourse(): void {
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    const words = Boolean(map.getStyle().glyphs);
    map.addSource('course-whole', {
      type: 'geojson',
      attribution: GROUND_SOURCE.attribution,
      data: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'MultiLineString',
          coordinates: stretches(points).map(line),
        },
      },
    });
    const nothing = { type: 'FeatureCollection' as const, features: [] };
    // One short line per colour. Without tolerance 0 the map would drop the short ones when zoomed out.
    map.addSource('course', { type: 'geojson', data: nothing, tolerance: 0 });
    map.addSource('course-stretch', { type: 'geojson', data: nothing });
    map.addLayer({
      id: COURSE_BOTTOM_LAYER,
      type: 'line',
      source: 'course-whole',
      layout: round,
      paint: { 'line-color': '#fff', 'line-width': 15 },
    });
    map.addLayer({
      id: 'course',
      type: 'line',
      source: 'course',
      layout: round,
      paint: { 'line-color': ['get', 'colour'], 'line-width': 9 },
    });
    map.addLayer({
      id: 'course-stretch',
      type: 'line',
      source: 'course-stretch',
      layout: round,
      paint: { 'line-color': INK, 'line-width': 3 },
    });
    paint();

    const long = points[points.length - 1].distance > EVERY_KM_UP_TO * 1000;
    const dots = points.filter(
      ({ distance }) => distance > 0 && distance % (long ? 5000 : 1000) === 0,
    );
    map.addSource('course-km', {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: dots.map(({ at, distance }) => ({
          type: 'Feature',
          properties: { km: String(distance / 1000) },
          geometry: { type: 'Point', coordinates: at },
        })),
      },
    });
    if (words) {
      map.addLayer({
        id: 'course-way',
        type: 'symbol',
        source: 'course-whole',
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 110,
          'text-field': '›',
          'text-font': ['Noto Sans Bold'],
          'text-size': 22,
          'text-keep-upright': false,
          'text-offset': [0, -0.12],
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#fff' },
      });
    }
    map.addLayer({
      id: 'course-km',
      type: 'circle',
      source: 'course-km',
      paint: {
        'circle-radius': 12,
        'circle-color': INK,
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 2,
      },
    });
    if (words) {
      map.addLayer({
        id: 'course-km-number',
        type: 'symbol',
        source: 'course-km',
        layout: {
          'text-field': ['get', 'km'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 13,
          'text-allow-overlap': true,
        },
        paint: { 'text-color': '#fff' },
      });
    }

    const [start, end] = [route[0], route[route.length - 1]];
    const loop = metresBetween(start, end) < LOOP_M;
    const put = (text: string, at: LngLat) =>
      new Marker({ element: label(text), anchor: 'top', offset: [0, 12] })
        .setLngLat(at)
        .addTo(map);
    put(loop ? '출발·도착' : '출발', start);
    if (!loop) put('도착', end);
  }

  function addPhoto(): void {
    if (!VWORLD_KEY) return;
    map.addSource('satellite', {
      type: 'raster',
      tiles: [satelliteTiles()],
      tileSize: 256,
      minzoom: 6,
      maxzoom: 19,
      attribution: VWORLD_CREDIT,
    });
    // Over the ground colours, under the roads.
    const below = map.getLayer('road_area_pattern')
      ? 'road_area_pattern'
      : undefined;
    map.addLayer(
      {
        id: 'satellite',
        type: 'raster',
        source: 'satellite',
        layout: { visibility: 'none' },
      },
      below,
    );
    let came = false;
    map.on('data', (event) => {
      if ('sourceId' in event && event.sourceId === 'satellite' && event.tile) {
        came = true;
      }
    });
    map.on('error', (event) => {
      const { sourceId } = event as unknown as { sourceId?: string };
      if (sourceId !== 'satellite' || came || !map.getLayer('satellite')) {
        return;
      }
      map.removeLayer('satellite');
      onNoPhoto();
    });
  }

  function applyBase(): void {
    if (!loaded) return;
    const solid = base === 'solid';
    const photo = base !== 'plain' && Boolean(map.getLayer('satellite'));
    if (map.getLayer('satellite')) {
      map.setLayoutProperty(
        'satellite',
        'visibility',
        photo ? 'visible' : 'none',
      );
    }
    for (const { id, type } of map.getStyle().layers) {
      if (type !== 'line' || !/^(road|bridge|tunnel)_/.test(id)) continue;
      const onPhoto = id.endsWith('_casing') ? 0 : ROADS_ON_PHOTO;
      map.setPaintProperty(id, 'line-opacity', photo ? onPhoto : 1);
    }
    map.setTerrain(solid ? { source: 'ground', exaggeration: 1 } : null);
    showBuildings(map, solid ? 'solid' : photo ? 'none' : 'flat');
  }

  function frame(): void {
    const solid = base === 'solid';
    const bearing = solid ? SOLID_BEARING : 0;
    const camera = map.cameraForBounds(bounds, {
      padding,
      bearing,
      maxZoom: MAX_FIT_ZOOM,
    });
    if (!camera) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    map.easeTo({
      ...camera,
      zoom: (camera.zoom ?? map.getZoom()) + (solid ? SOLID_CLOSER : 0),
      pitch: solid ? SOLID_PITCH : 0,
      bearing,
      duration: calm ? 0 : MOVE_MS,
    });
  }

  function nearest(at: LngLat): number {
    let best = 0;
    let least = Infinity;
    points.forEach((point, i) => {
      const metres = metresBetween(point.at, at);
      if (metres < least) [best, least] = [i, metres];
    });
    return best;
  }

  // The buildings may still be on their way when the map is closed.
  map.once('remove', () => (loaded = false));
  map.on('load', () => {
    calmStyle(map);
    addPhoto();
    map.addSource('ground', GROUND_SOURCE);
    map.setLight({
      anchor: 'viewport',
      color: '#ffffff',
      intensity: 0.22,
      position: [1.3, 200, 30],
    });
    addCourse();
    loaded = true;
    applyBase();
    if (base !== 'plain') frame();
    if (phone) {
      // The credits start open and would cover half of a phone's map; the (i) button opens them.
      container
        .querySelector('.maplibregl-ctrl-attrib')
        ?.classList.remove('maplibregl-compact-show');
    }
    const point = ({ lngLat }: { lngLat: { lng: number; lat: number } }) =>
      onPoint(nearest([lngLat.lng, lngLat.lat]));
    map.on('mousemove', COURSE_BOTTOM_LAYER, point);
    map.on('click', COURSE_BOTTOM_LAYER, point);
    map.on('mouseleave', COURSE_BOTTOM_LAYER, () => onPoint(null));
    // The course is what the screen is for: buildings come after it, and it works without them.
    addBuildings(map, COURSE_BOTTOM_LAYER).then(applyBase, console.error);
  });

  return {
    map,
    setBase(next) {
      base = next;
      applyBase();
      if (loaded) frame();
    },
    setColours(next) {
      colours = next;
      paint();
    },
    showSpot(index, text = '') {
      spot.hidden = index === null;
      if (index === null) return;
      spotText.textContent = text;
      spotMarker.setLngLat(points[index].at);
    },
    highlight(stretch) {
      const inside = stretch
        ? stretches(points.slice(stretch.from, stretch.to + 1)).map(
            ([from, to]) => line([from + stretch.from, to + stretch.from]),
          )
        : [];
      source('course-stretch')?.setData({
        type: 'Feature',
        properties: {},
        geometry: { type: 'MultiLineString', coordinates: inside },
      });
    },
  };
}
