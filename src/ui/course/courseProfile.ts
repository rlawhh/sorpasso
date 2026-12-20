import type { LngLat } from '../../map/routeMap';
import type { RunPoint } from '../../types';

/** The course is cut into points this far apart (metres), so a chart and a map line can share one index. */
export const STEP_M = 10;
/** Pace and slope are measured over this many points to each side: 100 m and 200 m in all. */
const PACE_REACH = 5;
const SLOPE_REACH = 10;
/** Running averages that take out GPS and barometer jitter. */
const PACE_SMOOTH = 6;
const HEIGHT_SMOOTH = 8;
const KM_POINTS = 1000 / STEP_M;

/** What is left after the last whole kilometre is left out when it is shorter than this (metres): it would show as 0.00 km. */
const SHORTEST_SPLIT_M = 5;

/** One spot on the course, every STEP_M metres of GPS distance, and the finish. */
export interface CoursePoint {
  at: LngLat;
  /** Metres from the start. */
  distance: number;
  /** Seconds since the start, GPS gaps included: the same clock the replay shows. */
  seconds: number;
  /** Seconds since the start without the GPS gaps: what a pace may be measured with. */
  covered: number;
  /** Which unbroken stretch it belongs to; no line is drawn from one stretch to the next. */
  part: number;
  /** Metres above sea level as recorded, or null when the file doesn't say. */
  elevation: number | null;
}

/**
 * Cuts a played-back run into evenly spaced points. Only the last one, the finish, can be closer than STEP_M.
 * A run that stays on one spot gives a single point. `durationSeconds` is how long the run really took: the last
 * sample stands for the end of the run, which is rarely a whole second after the one before it.
 */
export function coursePoints(
  samples: readonly RunPoint[],
  durationSeconds = samples.length - 1,
): CoursePoint[] {
  const points: CoursePoint[] = [];
  const timeOf = (second: number) => Math.min(second, durationSeconds);
  let part = 0;
  let covered = 0;
  let wasGap = false;
  samples.forEach((sample, second) => {
    if (sample.gap) {
      wasGap = true;
      return;
    }
    const broken = wasGap || sample.breakBefore === true || second === 0;
    wasGap = false;
    const previous = samples[second - 1];
    const took = broken ? 0 : timeOf(second) - timeOf(second - 1);
    if (broken && second > 0) part++;
    covered += took;
    const finish = second === samples.length - 1;
    while (
      points.length * STEP_M <= sample.distance ||
      (finish && points[points.length - 1].distance < sample.distance)
    ) {
      const distance = Math.min(points.length * STEP_M, sample.distance);
      // How far between the two seconds this spot is. Right after a gap there is nothing to come from.
      const run = broken ? 0 : sample.distance - previous.distance;
      const f = run > 0 ? (distance - previous.distance) / run : 1;
      const from = broken ? sample : previous;
      const mix = (a: number, b: number) => a + (b - a) * f;
      points.push({
        at: [mix(from.lng, sample.lng), mix(from.lat, sample.lat)],
        distance,
        seconds: timeOf(second) - took * (1 - f),
        covered: covered - took * (1 - f),
        part,
        elevation:
          from.elevation === null || sample.elevation === null
            ? null
            : mix(from.elevation, sample.elevation),
      });
    }
    if (finish) {
      // A runner who stood at the finish for a while got there when they got there (`seconds`), but the stop still
      // counts in the pace (`covered`), as it does anywhere else on the course.
      points[points.length - 1].covered = covered;
    }
  });
  return points;
}

/** Index pairs [from, to] of stretches with no gap inside, each at most `most` steps long. */
export function stretches(
  points: readonly CoursePoint[],
  most = Infinity,
): [number, number][] {
  const found: [number, number][] = [];
  let from = 0;
  for (let i = 1; i <= points.length; i++) {
    const broken = i === points.length || points[i].part !== points[from].part;
    if (broken) {
      if (i - 1 > from) found.push([from, i - 1]);
      from = i;
    } else if (i - from === most) {
      found.push([from, i]);
      from = i;
    }
  }
  return found;
}

/** First and last index within `reach` points of `i` that lie on the same unbroken stretch. */
function around(
  points: readonly CoursePoint[],
  i: number,
  reach: number,
): [number, number] {
  let a = i;
  let b = i;
  while (a > 0 && i - a < reach && points[a - 1].part === points[i].part) a--;
  while (
    b < points.length - 1 &&
    b - i < reach &&
    points[b + 1].part === points[i].part
  )
    b++;
  return [a, b];
}

function smooth(
  points: readonly CoursePoint[],
  values: readonly number[],
  reach: number,
): number[] {
  return values.map((_, i) => {
    const [a, b] = around(points, i, reach);
    let sum = 0;
    for (let k = a; k <= b; k++) sum += values[k];
    return sum / (b - a + 1);
  });
}

/** Seconds per km at every point. Standing still counts, a GPS gap doesn't (the rule agreed in #21). */
export function paceAlong(points: readonly CoursePoint[]): number[] {
  const raw = points.map((_, i) => {
    const [a, b] = around(points, i, PACE_REACH);
    const metres = points[b].distance - points[a].distance;
    return metres > 0
      ? ((points[b].covered - points[a].covered) / metres) * 1000
      : 0;
  });
  // A stretch of one point has no pace of its own: borrow the one before it.
  for (let i = 1; i < raw.length; i++) if (raw[i] === 0) raw[i] = raw[i - 1];
  return smooth(points, raw, PACE_SMOOTH);
}

/**
 * The heights recorded in the file, or null when it has none to use: some are missing, or every one is the
 * same (phones without a height sensor write 0 everywhere).
 */
export function recordedHeights(
  points: readonly CoursePoint[],
): number[] | null {
  const heights: number[] = [];
  for (const { elevation } of points) {
    if (elevation === null) return null;
    heights.push(elevation);
  }
  return heights.some((height) => height !== heights[0]) ? heights : null;
}

export function smoothHeights(
  points: readonly CoursePoint[],
  heights: readonly number[],
): number[] {
  return smooth(points, heights, HEIGHT_SMOOTH);
}

/** Slope in % at every point, over up to 200 m: map heights are about 30 m apart, so less would be guesswork. */
export function slopeAlong(
  points: readonly CoursePoint[],
  heights: readonly number[],
): number[] {
  return points.map((_, i) => {
    const [a, b] = around(points, i, SLOPE_REACH);
    const metres = points[b].distance - points[a].distance;
    return metres > 0 ? ((heights[b] - heights[a]) / metres) * 100 : 0;
  });
}

/** Metres climbed in all. Height gained while GPS was lost isn't known, so it isn't counted. */
export function climbed(
  points: readonly CoursePoint[],
  heights: readonly number[],
): number {
  let up = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].part === points[i - 1].part)
      up += Math.max(0, heights[i] - heights[i - 1]);
  }
  return up;
}

export interface Split {
  /** First and last index into the course points. */
  from: number;
  to: number;
  metres: number;
  /** Seconds per km. */
  pace: number;
  /** Metres higher (or lower, below 0) at the end than at the start; null without heights. */
  rise: number | null;
}

/** One entry per kilometre (or per `every` kilometres), then what is left over. */
export function kmSplits(
  points: readonly CoursePoint[],
  heights: readonly number[] | null,
  every = 1,
): Split[] {
  const splits: Split[] = [];
  const step = KM_POINTS * every;
  for (let from = 0; from < points.length - 1; from += step) {
    const to = Math.min(from + step, points.length - 1);
    const metres = points[to].distance - points[from].distance;
    // A run that is this short in all still has its one stretch.
    if (metres <= 0 || (metres < SHORTEST_SPLIT_M && splits.length)) break;
    splits.push({
      from,
      to,
      metres,
      pace: ((points[to].covered - points[from].covered) / metres) * 1000,
      rise: heights && Math.round(heights[to] - heights[from]),
    });
  }
  return splits;
}

/**
 * The kilometres of a whole run with the length and pace 김재환's summary gives them. Those come from the GPS
 * times as recorded; the course points come from the one-second replay, which rounds a gap to whole seconds.
 */
export function summarySplits(
  points: readonly CoursePoint[],
  heights: readonly number[] | null,
  exact: readonly { distanceMeters: number; paceSecondsPerKm: number }[],
): Split[] {
  return kmSplits(points, heights).map((split, k) =>
    exact[k]
      ? {
          ...split,
          metres: exact[k].distanceMeters,
          pace: exact[k].paceSecondsPerKm,
        }
      : split,
  );
}

/** GPS distances rarely end on a round number: 999.97 m is a whole kilometre too. */
export const isWholeKm = ({ metres }: Split): boolean => metres > 995;

/** A climb this big (metres in one km) is named as the likely reason for a slow kilometre. */
const CLEAR_CLIMB_M = 10;

/** One sentence about the slowest full kilometre; '' when there are fewer than two to choose from. */
export function slowestKm(splits: readonly Split[]): string {
  const full = splits.filter(isWholeKm);
  if (full.length < 2) return '';
  const slowest = full.reduce((a, b) => (b.pace > a.pace ? b : a));
  const km = `${full.indexOf(slowest) + 1} km가 제일 느렸`;
  return slowest.rise !== null && slowest.rise >= CLEAR_CLIMB_M
    ? `${km}는데, ${slowest.rise} m를 올라간 구간이에요.`
    : `${km}어요.`;
}
