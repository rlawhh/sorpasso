import { STEP_M, stretches } from '../course/courseProfile';
import type { Run } from '../course/run';

/** How many units the longer side of the course is drawn in; the strokes are given in pixels (versus.css). */
const SIZE = 100;

export interface MiniMap {
  /** Moves the dot of run `i` to where that run is after so many metres. */
  move(i: number, run: Run, metres: number): void;
}

/**
 * Where everyone is, and nothing else: the course as a line, north up, and one dot per run. `lineColours` has a colour
 * for every point of the course.
 */
export function createMiniMap(
  container: HTMLElement,
  run: Run,
  lineColours: readonly string[],
  dotColours: readonly string[],
): MiniMap {
  const route = run.points.map(({ at }) => at);
  const shrink = Math.cos((route[0][1] * Math.PI) / 180);
  const box = route.reduce(
    ([left, top, right, bottom], [lng, lat]) => [
      Math.min(left, lng * shrink),
      Math.min(top, -lat),
      Math.max(right, lng * shrink),
      Math.max(bottom, -lat),
    ],
    [Infinity, Infinity, -Infinity, -Infinity],
  );
  const scale = SIZE / (Math.max(box[2] - box[0], box[3] - box[1]) || 1);
  const place = ([lng, lat]: readonly [number, number]) =>
    `${((lng * shrink - box[0]) * scale).toFixed(2)} ${((-lat - box[1]) * scale).toFixed(2)}`;

  // One path per stretch of one colour, each beginning where the one before it ends. Where GPS was lost no line is drawn.
  let lines = '';
  for (const [start, end] of stretches(run.points))
    for (let from = start; from < end;) {
      let to = from + 1;
      while (to < end && lineColours[to] === lineColours[from]) to++;
      lines += `<path style="stroke:${lineColours[from]}" d="M${route
        .slice(from, to + 1)
        .map(place)
        .join('L')}" />`;
      from = to;
    }
  const wide = (box[2] - box[0]) * scale;
  const tall = (box[3] - box[1]) * scale;
  // The newest run goes on last, so its dot lies on top. A dot is a line of no length with round ends: those keep
  // their size in pixels however large the course is drawn.
  container.innerHTML = `<svg viewBox="0 0 ${wide || 1} ${tall || 1}" aria-hidden="true">${lines}${dotColours
    .map(
      (colour) =>
        `<g class="vs-dot"><path /><path style="stroke:${colour}" /></g>`,
    )
    .reverse()
    .join('')}</svg>`;
  const dots = [...container.querySelectorAll('.vs-dot')].reverse();
  return {
    move(i, { points }, metres) {
      const k = Math.min(Math.round(metres / STEP_M), points.length - 1);
      for (const path of dots[i].children)
        path.setAttribute('d', `M${place(points[k].at)}h0`);
    },
  };
}
