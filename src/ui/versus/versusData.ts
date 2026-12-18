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
  return setAgainst(sorted, nameDays(sorted, now), columns);
}

/** The records in the order given, under the names given: all are compared with the first. */
export function setAgainst(
  records: readonly UploadedRecord[],
  names: string[],
  columns = 12,
): Versus {
  const runs = records.map(readRun);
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

/** Seconds since its start when a run reaches a distance. */
export function secondsAt({ points }: Run, metres: number): number {
  const i = Math.min(Math.floor(metres / STEP_M), points.length - 2);
  if (i < 0) return 0;
  const [a, b] = [points[i], points[i + 1]];
  const share = (metres - a.distance) / (b.distance - a.distance);
  return a.seconds + (b.seconds - a.seconds) * Math.min(Math.max(share, 0), 1);
}

/** How far a run is after some seconds. Past its finish it goes on at its own average, so who came in first stays ahead. */
export function metresAt(run: Run, seconds: number): number {
  const { samples } = run.track;
  if (seconds >= run.seconds) {
    return run.metres + ((seconds - run.seconds) * run.metres) / run.seconds;
  }
  const i = Math.floor(seconds);
  const next = samples[Math.min(i + 1, samples.length - 1)];
  return (
    samples[i].distance + (next.distance - samples[i].distance) * (seconds - i)
  );
}

/** Seconds run `i` is ahead of the first one at the same distance; null at a spot where GPS was lost. */
export function leadAt(
  { runs }: Versus,
  i: number,
  metres: number,
): number | null {
  const late = compareArrivalTime(runs[0].track, runs[i].track, metres);
  return late === null ? null : -late;
}

/** The lead at `steps` + 1 spots from start to `total`. A spot without GPS keeps the lead from just before it. */
export function leadCurve(versus: Versus, i: number, steps: number): number[] {
  const curve: number[] = [];
  for (let k = 0; k <= steps; k++) {
    curve.push(
      leadAt(versus, i, (k / steps) * versus.total) ?? curve[k - 1] ?? 0,
    );
  }
  return curve;
}

/** Metres run `i` is ahead of the first one after the same time. */
export function metresAhead(
  { runs }: Versus,
  i: number,
  seconds: number,
): number {
  return (
    compareDistanceAtTime(runs[0].track, runs[i].track, seconds) ??
    // One of them has finished, or lost GPS just then.
    metresAt(runs[i], seconds) - metresAt(runs[0], seconds)
  );
}

/** Seconds on the first run's clock when it is at `metres`; at the very end that is its finishing time. */
export function clockAt(
  { runs: [first], total, same }: Versus,
  metres: number,
): number {
  return same && metres >= total ? first.seconds : secondsAt(first, metres);
}

/** Whole seconds run `i` finished before the first one, by the finishing times as the table shows them. */
export function finishedBefore({ runs }: Versus, i: number): number {
  return Math.floor(runs[0].seconds) - Math.floor(runs[i].seconds);
}
