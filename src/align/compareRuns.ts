import type { RunPoint } from '../types';

interface ComparisonRun {
  durationSeconds: number;
  samples: readonly RunPoint[];
}

function distanceAt(run: ComparisonRun, seconds: number): number | null {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > run.durationSeconds)
    return null;

  const rightIndex = Math.ceil(seconds);
  const right = run.samples[rightIndex];
  if (!right || right.gap) return null;

  const rightTime = Math.min(rightIndex, run.durationSeconds);
  if (seconds === rightTime) return right.distance;

  const leftIndex = rightIndex - 1;
  const left = run.samples[leftIndex];
  if (!left || left.gap || right.breakBefore) return null;

  const fraction = (seconds - leftIndex) / (rightTime - leftIndex);
  return left.distance + fraction * (right.distance - left.distance);
}

/** Seconds from the start to the first arrival at a distance in metres.
 * Returns null if the distance was not reached or its arrival is unknown across a GPS gap or break.
 */
export function firstArrivalAt(
  run: ComparisonRun,
  distanceMeters: number,
): number | null {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return null;

  // The cumulative distance never decreases. Use the first point at or above
  // the target so a pause at the target does not delay its arrival time.
  let low = 0;
  let high = run.samples.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (run.samples[middle].distance < distanceMeters) low = middle + 1;
    else high = middle;
  }

  const right = run.samples[low];
  if (!right || right.gap) return null;
  if (low === 0) return right.distance === distanceMeters ? 0 : null;

  const left = run.samples[low - 1];
  if (left.gap || right.breakBefore) return null;

  const leftTime = low - 1;
  const rightTime = Math.min(low, run.durationSeconds);
  const fraction =
    (distanceMeters - left.distance) / (right.distance - left.distance);
  return leftTime + fraction * (rightTime - leftTime);
}

/** Comparison arrival time minus reference arrival time. A negative value is faster. */
export function compareArrivalTime(
  reference: ComparisonRun,
  comparison: ComparisonRun,
  distanceMeters: number,
): number | null {
  const referenceTime = firstArrivalAt(reference, distanceMeters);
  const comparisonTime = firstArrivalAt(comparison, distanceMeters);
  return referenceTime === null || comparisonTime === null
    ? null
    : comparisonTime - referenceTime;
}

/** Comparison distance minus reference distance. A positive value is ahead. */
export function compareDistanceAtTime(
  reference: ComparisonRun,
  comparison: ComparisonRun,
  elapsedSeconds: number,
): number | null {
  const referenceDistance = distanceAt(reference, elapsedSeconds);
  const comparisonDistance = distanceAt(comparison, elapsedSeconds);
  return referenceDistance === null || comparisonDistance === null
    ? null
    : comparisonDistance - referenceDistance;
}
