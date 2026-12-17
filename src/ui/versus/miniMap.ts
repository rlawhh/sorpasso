import { LngLatBounds, Marker } from 'maplibre-gl';
import type { LngLat } from '../../map/routeMap';
import { createCourseMap } from '../course/courseMap';
import { STEP_M } from '../course/courseProfile';
import type { Run } from '../course/run';

const LINE_PX = 3;
const CASE_PX = 6;
/** Room around the course: a share of the map's height, up to so many pixels. */
const ROOM_SHARE = 0.2;
const MOST_ROOM_PX = 46;

export interface MiniMap {
  /** Moves the dot of run `i` to where that run is after so many metres. */
  move(i: number, run: Run, metres: number): void;
  close(): void;
}

/** A small map: only the streets, the course and one dot per run. Words would not be readable at this size. */
export function createMiniMap(
  container: HTMLElement,
  run: Run,
  lineColours: readonly string[],
  dotColours: readonly string[],
): MiniMap {
  const route = run.points.map(({ at }): LngLat => at);
  const { map, setColours } = createCourseMap(container, route, run.points, {
    onPoint() {},
    onNoPhoto() {},
  });
  setColours(lineColours);
  // After the course map's own 'load' work, so its layers are there.
  map.once('load', () => {
    const quiet = () => {
      for (const { id, type } of map.getStyle().layers) {
        if (type === 'symbol' || id === 'course-km') {
          map.setLayoutProperty(id, 'visibility', 'none');
        }
      }
    };
    quiet();
    // Building names are added later.
    map.on('styledata', quiet);
    map.setPaintProperty('course-case', 'line-width', CASE_PX);
    map.setPaintProperty('course', 'line-width', LINE_PX);
    const bounds = route.reduce(
      (box, point) => box.extend(point),
      new LngLatBounds(route[0], route[0]),
    );
    map.fitBounds(bounds, {
      padding: Math.min(container.clientHeight * ROOM_SHARE, MOST_ROOM_PX),
      duration: 0,
    });
  });

  const dots: Marker[] = [];
  // The newest run goes on last, so its dot lies on top.
  for (let i = dotColours.length - 1; i >= 0; i--) {
    const element = document.createElement('i');
    element.className = 'vs-dot';
    element.style.background = dotColours[i];
    dots[i] = new Marker({ element }).setLngLat(route[0]).addTo(map);
  }
  return {
    move(i, { points }, metres) {
      const k = Math.min(Math.round(metres / STEP_M), points.length - 1);
      dots[i].setLngLat(points[k].at);
    },
    close: () => map.remove(),
  };
}
