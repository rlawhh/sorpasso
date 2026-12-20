import {
  compareArrivalTime,
  compareDistanceAtTime,
} from '../../align/compareRuns';
import { kmSplits, STEP_M, type Split } from '../course/courseProfile';
import { readRun, sameCourse, type Run } from '../course/run';
import { formatClock, formatDay, type UploadedRecord } from '../upload/records';

/** Two to four runs set against the newest one. Distances count from each run's own start. */
export interface Versus {
  /** Newest first; the first is the one the others are compared with. */
  runs: Run[];
  names: string[];
  /** Metres every run covers: past this there is nothing to compare. */
  total: number;
  /** All on one course, so the finishing times can be compared too. */
  same: boolean;
  /** Kilometres per entry of `splits`. */
  every: number;
  /** The stretches up to `total`, for each run. */
  splits: Split[][];
}

const ROUND_KM = [1, 2, 5, 10, 20];

/** `columns` is how many stretches there is room for; a longer course is cut into 2, 5 or more km each. */
export function readVersus(
  records: readonly UploadedRecord[],
  columns = 12,
  now = Date.now(),
): Versus {
  const sorted = [...records].sort((a, b) => b.startMs - a.startMs);
  return setAgainst(sorted.map(readRun), nameDays(sorted, now), columns);
}

/** The runs in the order given, under the names given: all are compared with the first. */
export function setAgainst(runs: Run[], names: string[], columns = 12): Versus {
  const total = Math.min(...runs.map(({ metres }) => metres));
  const every =
    ROUND_KM.find((km) => total / 1000 / km <= columns) ??
    Math.ceil(total / 1000 / columns);
  return {
    runs,
    names,
    total,
    every,
    same: runs.slice(1).every((run) => sameCourse(runs[0], run)),
    splits: runs.map(({ points }) =>
      kmSplits(
        points.filter(({ distance }) => distance <= total + STEP_M / 2),
        null,
        every,
      ),
    ),
  };
}

/** "오늘" or the date; two runs of one day are told apart by the time they started. */
function nameDays(records: readonly UploadedRecord[], now: number): string[] {
  const days = records.map(({ startMs }) => formatDay(startMs));
  const isToday = ({ startMs }: UploadedRecord) =>
    new Date(startMs).toDateString() === new Date(now).toDateString();
  return records.map((record, i) => {
    const day = isToday(record) ? '오늘' : days[i];
    return days.filter((other) => other === days[i]).length > 1
      ? `${day} ${formatClock(record.startMs)}`
      : day;
  });
}

/** Seconds since its start when a run first reached a distance, or null: not reached, or passed while GPS was lost. */
export function arrivalAt({ track }: Run, metres: number): number | null {
  // 김재환's function compares two runs. Set against someone who stands there from the start, it gives the time itself.
  const there = { lat: 0, lng: 0, speed: 0, elevation: null, distance: metres };
  return compareArrivalTime(
    { durationSeconds: 0, samples: [there] },
    track,
    metres,
  );
}

/** The same for the picture, which needs a time for every spot: where nobody saw when, it is read off the course. */
export function secondsAt(run: Run, metres: number): number {
  const seen = arrivalAt(run, metres);
  if (seen !== null) return seen;
  const { points } = run;
  const i = Math.min(Math.floor(metres / STEP_M), points.length - 2);
  if (i < 0) return 0;
  const [a, b] = [points[i], points[i + 1]];
  const share = (metres - a.distance) / (b.distance - a.distance);
  return a.seconds + (b.seconds - a.seconds) * Math.min(Math.max(share, 0), 1);
}

/** Where a run is after some seconds, for the picture. While GPS is lost it stays where it was last seen, and after its finish it stays there. */
export function metresAt({ track }: Run, seconds: number): number {
  const { samples, durationSeconds } = track;
  const last = samples.length - 1;
  if (seconds >= durationSeconds) return samples[last].distance;
  const i = Math.max(Math.floor(seconds), 0);
  const next = samples[Math.min(i + 1, last)];
  // The last sample stands for the end of the run, which is rarely a whole second after the one before it.
  const took = Math.min(i + 1, durationSeconds) - i;
  return (
    samples[i].distance +
    ((next.distance - samples[i].distance) * (seconds - i)) / took
  );
}

/** Was the run seen by GPS at that moment? Not while GPS was lost, and not after it ended. */
export function seenAt({ track }: Run, seconds: number): boolean {
  return compareDistanceAtTime(track, track, seconds) !== null;
}

/**
 * Seconds run `i` is ahead of the first one at the same distance; null at a spot one of them passed without GPS.
 * The very end is asked for a hair early: the runs' own last metres differ by rounding.
 */
export function leadAt(
  { runs }: Versus,
  i: number,
  metres: number,
): number | null {
  const reach = Math.min(
    ...[runs[0], runs[i]].map(
      ({ track: { samples } }) => samples[samples.length - 1].distance,
    ),
  );
  const late = compareArrivalTime(
    runs[0].track,
    runs[i].track,
    Math.min(metres, reach),
  );
  return late === null ? null : -late;
}

/** Seconds the first run is ahead of the second at the same distance: `leadAt` from the other side. */
export function newestLeadAt(versus: Versus, metres: number): number | null {
  const lead = leadAt(versus, 1, metres);
  return lead === null ? null : -lead;
}

/** The lead at `steps` + 1 spots from start to `total`; null where it isn't known. Nothing is filled in. */
export function leadCurve(
  versus: Versus,
  i: number,
  steps: number,
): (number | null)[] {
  return Array.from({ length: steps + 1 }, (_, k) =>
    leadAt(versus, i, (k / steps) * versus.total),
  );
}

/**
 * Metres run `i` is ahead of the first one after the same time. Null when that can't be said (the rule of #25):
 * GPS was lost for one of them just then, or one has ended.
 */
export function metresAhead(
  { runs }: Versus,
  i: number,
  seconds: number,
): number | null {
  return compareDistanceAtTime(runs[0].track, runs[i].track, seconds);
}

/**
 * The moment the stage shows for a spot of the course: when the one in front gets there. Everyone else is still on
 * the way then, so everyone has a real place and nobody's record has ended. At the very end of a shared course
 * that is the time of the first one in.
 */
export function clockAt({ runs, total, same }: Versus, metres: number): number {
  return Math.min(
    ...runs.map((run) =>
      same && metres >= total ? run.seconds : secondsAt(run, metres),
    ),
  );
}

/** Whole seconds run `i` finished before the first one, by the finishing times as the table shows them. */
export function finishedBefore({ runs }: Versus, i: number): number {
  return Math.floor(runs[0].seconds) - Math.floor(runs[i].seconds);
}
