import type { UploadedRecord } from '../upload/records';
import { normalizeGpx } from '../../align/normalizeGpx';
import { summarizeGpx } from '../../align/summarizeGpx';
import { runTotals, type RunTotals } from '../upload/totals';
import {
  coursePoints,
  paceAlong,
  STEP_M,
  summarySplits,
  type CoursePoint,
  type Split,
} from './courseProfile';

/** One record with everything the course and comparison screens read from it. */
export interface Run extends RunTotals {
  record: UploadedRecord;
  points: CoursePoint[];
  /** Seconds per km at every point. */
  paces: number[];
  splits: Split[];
}

export function readRun(record: UploadedRecord): Run {
  const track = { name: record.fileName, segments: record.segments };
  const { durationSeconds, samples } = normalizeGpx(track);
  const points = coursePoints(samples, durationSeconds);
  return {
    ...runTotals(record),
    record,
    points,
    paces: paceAlong(points),
    splits: summarySplits(points, null, summarizeGpx(track).splits),
  };
}

/** Two runs on one course may lie this far apart at the same distance (metres): GPS error and the other side of the road. */
const APART_M = 60;
/** Two watches also count distance a little differently, and that adds up along the way. */
const APART_SHARE = 0.03;
/** This share of the checked spots has to fit; a short detour is still the same course. */
const MOSTLY = 0.9;
const CHECK_EVERY = 10;

/** Did both runs follow the same course, in the same direction? Only then can "the same kilometre" be compared. */
export function sameCourse(a: Run, b: Run): boolean {
  const [short, long] = a.metres < b.metres ? [a, b] : [b, a];
  if (long.metres - short.metres > APART_M + long.metres * APART_SHARE) {
    return false;
  }
  const spots = short.points.filter((_, i) => i % CHECK_EVERY === 0);
  const near = spots.filter(({ at, distance }) => {
    const other = long.points[Math.round(distance / STEP_M)]?.at;
    return (
      other && metresBetween(at, other) <= APART_M + distance * APART_SHARE
    );
  });
  return near.length >= spots.length * MOSTLY;
}

/** Nearly flat maths is fine over a few kilometres. */
export function metresBetween(
  [lngA, latA]: CoursePoint['at'],
  [lngB, latB]: CoursePoint['at'],
): number {
  return Math.hypot(
    (lngA - lngB) * 111_320 * Math.cos((latA * Math.PI) / 180),
    (latA - latB) * 111_320,
  );
}
