import {
  addProtocol,
  type ExpressionSpecification,
  type GeoJSONSource,
  type Map as MapLibreMap,
} from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import {
  FLOOR_METRES,
  officialBuildings,
  placeNames,
  VWORLD_CREDIT,
  VWORLD_KEY,
  type Box,
  type OfficialBuilding,
  type Place,
  type Ring,
} from './vworld';

addProtocol('pmtiles', new Protocol().tile);

/** Nobody knows this building's height: about two floors, so it is there without standing out. */
const UNKNOWN_HEIGHT = 7;

/** 'has' first: multiplying a missing num_floors is an error, and MapLibre then draws the building 0 m high. */
export const BUILDING_HEIGHT: ExpressionSpecification = [
  'coalesce',
  ['get', 'height'],
  ['feature-state', 'height'],
  [
    'case',
    ['has', 'num_floors'],
    ['*', ['get', 'num_floors'], FLOOR_METRES],
    UNKNOWN_HEIGHT,
  ],
];

const boxOf = (ring: Ring): Box => {
  const lngs = ring.map(([lng]) => lng);
  const lats = ring.map(([, lat]) => lat);
  return [
    Math.min(...lngs),
    Math.min(...lats),
    Math.max(...lngs),
    Math.max(...lats),
  ];
};
const middleOf = ([w, s, e, n]: Box): [number, number] => [
  (w + e) / 2,
  (s + n) / 2,
];
const apart = (a: Box, b: Box) =>
  a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3];

function inside([x, y]: number[], ring: Ring): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) {
      hit = !hit;
    }
  }
  return hit;
}

const GRID = 7;
const SHARED = 0.4;

/** Two outlines of one building rarely agree exactly: it is the same one when they share 40% of the smaller outline. */
function sameBuilding(a: Ring, b: Ring): boolean {
  const [boxA, boxB] = [boxOf(a), boxOf(b)];
  if (apart(boxA, boxB)) return false;
  const size = ([w, s, e, n]: Box) => (e - w) * (n - s);
  const [small, big] = size(boxA) <= size(boxB) ? [a, b] : [b, a];
  const [w, s, e, n] = boxOf(small);
  let own = 0;
  let shared = 0;
  for (let i = 0; i < GRID * GRID; i++) {
    const spot = [
      w + ((e - w) * ((i % GRID) + 0.5)) / GRID,
      s + ((n - s) * (Math.floor(i / GRID) + 0.5)) / GRID,
    ];
    if (!inside(spot, small)) continue;
    own++;
    if (inside(spot, big)) shared++;
  }
  return own > 0 && shared >= own * SHARED;
}

export interface Footprint {
  id: string;
  ring: Ring;
}

/** Puts official buildings on the map's footprints they belong to; `missing` are the ones the map doesn't have. */
export function matchOfficial(
  footprints: readonly Footprint[],
  official: readonly OfficialBuilding[],
): { known: Map<string, OfficialBuilding>; missing: OfficialBuilding[] } {
  const known = new Map<string, OfficialBuilding>();
  const missing: OfficialBuilding[] = [];
  for (const building of official) {
    const hits = footprints.filter(({ ring }) =>
      sameBuilding(building.ring, ring),
    );
    for (const { id } of hits) {
      // Two official buildings on one footprint: the taller one decides how it looks.
      if ((known.get(id)?.height ?? -1) < building.height) {
        known.set(id, building);
      }
    }
    if (hits.length > 0) continue;
    // The register and the address list often both have it.
    const twin = missing.find((other) =>
      sameBuilding(building.ring, other.ring),
    );
    if (!twin) {
      missing.push({ ...building });
    } else {
      twin.height = Math.max(twin.height, building.height);
      twin.name ||= building.name;
    }
  }
  return { known, missing };
}

/** A tile set is deleted 60 days after its release, so always ask for the latest one. */
async function overtureTiles(): Promise<string> {
  const answer = await fetch('https://stac.overturemaps.org/catalog.json');
  const { latest } = (await answer.json()) as { latest?: string };
  if (!latest || !/^\d{4}-\d{2}-\d{2}\.\d+$/.test(latest)) {
    throw new Error(`Overture: unexpected release "${latest}"`);
  }
  return `pmtiles://https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/${latest}/buildings.pmtiles`;
}

const NO_FEATURES = { type: 'FeatureCollection' as const, features: [] };

/**
 * Adds buildings under the layer `before`: Overture's (OpenStreetMap plus outlines drawn from satellite pictures)
 * and, with a V-World key, the official heights, names and still-missing buildings around the middle of the view.
 * Off until showBuildings is called.
 */
export async function addBuildings(
  map: MapLibreMap,
  before: string,
): Promise<void> {
  const tiles = await overtureTiles();
  let removed = false;
  map.once('remove', () => (removed = true));
  // The screen may have been closed while waiting for the answer.
  if (!map.getLayer(before)) return;
  map.addSource('buildings', {
    type: 'vector',
    url: tiles,
    promoteId: { building: 'id' },
    attribution: '© OpenStreetMap, Overture Maps, Shi et al. (CC BY 4.0)',
  });
  map.addSource('buildings-extra', {
    type: 'geojson',
    data: NO_FEATURES,
    attribution: VWORLD_KEY && VWORLD_CREDIT,
  });
  const flat = { 'fill-color': '#dadedf', 'fill-outline-color': '#c5cbcd' };
  const solid = {
    'fill-extrusion-color': '#f7f8f8',
    'fill-extrusion-opacity': 0.95,
  };
  const layout = { visibility: 'none' } as const;
  const overture = { source: 'buildings', 'source-layer': 'building' };
  const extra = { source: 'buildings-extra' };
  const filter: ExpressionSpecification = [
    '!=',
    ['get', 'is_underground'],
    true,
  ];
  map.addLayer(
    {
      id: 'buildings-flat',
      type: 'fill',
      ...overture,
      filter,
      layout,
      paint: flat,
    },
    before,
  );
  map.addLayer(
    { id: 'extra-flat', type: 'fill', ...extra, layout, paint: flat },
    before,
  );
  map.addLayer(
    {
      id: 'buildings-solid',
      type: 'fill-extrusion',
      ...overture,
      filter,
      layout,
      paint: { ...solid, 'fill-extrusion-height': BUILDING_HEIGHT },
    },
    before,
  );
  map.addLayer(
    {
      id: 'extra-solid',
      type: 'fill-extrusion',
      ...extra,
      layout,
      paint: { ...solid, 'fill-extrusion-height': ['get', 'height'] },
    },
    before,
  );
  if (VWORLD_KEY) fillFromVWorld(map, () => removed);
}

export function showBuildings(
  map: MapLibreMap,
  look: 'flat' | 'solid' | 'none',
): void {
  for (const source of ['buildings', 'extra']) {
    for (const kind of ['flat', 'solid']) {
      const id = `${source}-${kind}`;
      if (!map.getLayer(id)) continue;
      map.setLayoutProperty(
        id,
        'visibility',
        kind === look ? 'visible' : 'none',
      );
    }
  }
}

/** Names show from this zoom, and only from here is the view small enough to ask V-World about. */
const CLOSE_ZOOM = 14.5;
/** Degrees: one request may cover at most 2 km². */
const CELL = 0.012;
/** Cells this many steps around the middle of the view: about 3 x 4 km. */
const CELL_REACH = 1;
/** A name from the register needs a building this big (m²), or sheds and booths crowd the map. */
const NAMED_SIZE = 1200;
/** Two names this close (m) mean one building. */
const NAME_NEAR_M = 45;

/** Answers already had, so opening a course again asks nothing. Refused questions are forgotten. */
const officialByCell = new Map<string, Promise<OfficialBuilding[]>>();

function officialInCell(id: string, cell: Box): Promise<OfficialBuilding[]> {
  let answer = officialByCell.get(id);
  if (!answer) {
    answer = officialBuildings(cell);
    officialByCell.set(id, answer);
    answer.catch(() => officialByCell.delete(id));
  }
  return answer;
}

interface Label extends Place {
  size: number;
}

const metresBetween = ([lngA, latA]: number[], [lngB, latB]: number[]) =>
  Math.hypot(
    (lngA - lngB) * 111_320 * Math.cos((latA * Math.PI) / 180),
    (latA - latB) * 111_320,
  );

/** Asks V-World about the middle of the view whenever the map comes to rest, each cell once. */
function fillFromVWorld(map: MapLibreMap, removed: () => boolean): void {
  const askedCells = new Set<string>();
  /** Not drawn yet: whether the map already has them can only be seen while they are in view. */
  let waiting: OfficialBuilding[] = [];
  const extra: OfficialBuilding[] = [];
  const places: Place[] = [];
  const registerNames = new Map<string, Label>();
  let failed = false;

  map.addSource('building-names', { type: 'geojson', data: NO_FEATURES });
  if (map.getStyle().glyphs) {
    map.addLayer({
      id: 'building-names',
      type: 'symbol',
      source: 'building-names',
      minzoom: CLOSE_ZOOM,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Regular'],
        'text-size': 12.5,
        'text-max-width': 7,
        'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'],
        'text-radial-offset': 0.4,
        'text-padding': 2,
        'symbol-sort-key': ['-', ['get', 'size']],
      },
      paint: {
        'text-color': '#3c454b',
        'text-halo-color': '#fff',
        'text-halo-width': 1.5,
      },
    });
  }

  const setPoints = () => {
    // Place names are newer and cleaner than the register's, so they win where both name one building.
    const labels: Label[] = [
      ...places.map((place) => ({ ...place, size: 1e6 })),
      ...[...registerNames.values()].filter(
        ({ at, size }) =>
          size > NAMED_SIZE &&
          !places.some((place) => metresBetween(place.at, at) < NAME_NEAR_M),
      ),
    ];
    map.getSource<GeoJSONSource>('building-names')?.setData({
      type: 'FeatureCollection',
      features: labels.map(({ name, size, at }) => ({
        type: 'Feature',
        properties: { name, size },
        geometry: { type: 'Point', coordinates: at },
      })),
    });
  };

  const draw = () => {
    const view = map.getBounds();
    const inView: OfficialBuilding[] = [];
    const later: OfficialBuilding[] = [];
    for (const building of waiting) {
      const seen = view.contains(middleOf(boxOf(building.ring)));
      (seen ? inView : later).push(building);
    }
    if (inView.length === 0) return;
    waiting = later;

    const footprints = map
      .querySourceFeatures('buildings', { sourceLayer: 'building' })
      .flatMap(({ id, geometry }): Footprint[] => {
        const polygons: Ring[][] =
          geometry.type === 'Polygon'
            ? [geometry.coordinates]
            : geometry.type === 'MultiPolygon'
              ? geometry.coordinates
              : [];
        return polygons.map((rings) => ({ id: String(id), ring: rings[0] }));
      });
    const { known, missing } = matchOfficial(footprints, inView);
    for (const [id, { height }] of known) {
      if (height === 0) continue;
      map.setFeatureState(
        { source: 'buildings', sourceLayer: 'building', id },
        { height },
      );
    }
    for (const building of missing) {
      // A building on the edge of two cells comes twice.
      if (!extra.some((other) => sameBuilding(other.ring, building.ring))) {
        extra.push(building);
      }
    }
    map.getSource<GeoJSONSource>('buildings-extra')?.setData({
      type: 'FeatureCollection',
      features: extra.map(({ ring, height }) => ({
        type: 'Feature',
        properties: { height: height || UNKNOWN_HEIGHT },
        geometry: { type: 'Polygon', coordinates: [ring] },
      })),
    });
    for (const { name: fullName, ring } of [...known.values(), ...missing]) {
      // The register adds numbers like "(21-1호)": leave them out. One label per name, on the biggest outline.
      const name = fullName.replace(/\s*\([^)]*\)/g, '').trim();
      const [w, s, e, n] = boxOf(ring);
      const size =
        metresBetween([w, s], [e, s]) * metresBetween([w, s], [w, n]);
      if (name && size > (registerNames.get(name)?.size ?? 0)) {
        registerNames.set(name, { name, at: middleOf([w, s, e, n]), size });
      }
    }
    setPoints();
  };

  const onRest = () => {
    if (map.getZoom() < CLOSE_ZOOM) return;
    draw();
    if (failed) return;
    const { lng, lat } = map.getCenter();
    const [column, row] = [Math.floor(lng / CELL), Math.floor(lat / CELL)];
    const cells: { id: string; box: Box }[] = [];
    for (let x = column - CELL_REACH; x <= column + CELL_REACH; x++) {
      for (let y = row - CELL_REACH; y <= row + CELL_REACH; y++) {
        const id = `${x},${y}`;
        if (askedCells.has(id)) continue;
        askedCells.add(id);
        cells.push({
          id,
          box: [x * CELL, y * CELL, (x + 1) * CELL, (y + 1) * CELL],
        });
      }
    }
    if (cells.length === 0) return;
    // One failure (a wrong key, no network) would repeat for every cell: say it once and stop asking.
    const stop = (error: unknown) => {
      if (!failed && !removed()) console.error(error);
      failed = true;
    };
    // Names for all new cells at once: that is one question instead of nine.
    const whole = cells
      .map(({ box }) => box)
      .reduce((a, b) => [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[2], b[2]),
        Math.max(a[3], b[3]),
      ]);
    placeNames(whole).then((found) => {
      if (removed()) return;
      for (const place of found) {
        if (!places.some(({ name }) => name === place.name)) places.push(place);
      }
      setPoints();
    }, stop);
    for (const { id, box } of cells) {
      officialInCell(id, box).then((found) => {
        if (removed()) return;
        waiting.push(...found);
        // Matching needs the map's own buildings on screen, so wait until it is at rest again.
        map.once('idle', draw);
        map.triggerRepaint();
      }, stop);
    }
  };
  map.on('idle', onRest);
}
