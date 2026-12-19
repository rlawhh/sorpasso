import type { GpxTrack } from '../parse/gpx';
import { distanceBetween, MAX_GPS_INTERVAL_MS } from './gps';

const METERS_PER_KM = 1000;
// Geodesic sums can end a fraction of a micrometre off a kilometre boundary.
const DISTANCE_TOLERANCE_METERS = 1e-6;

interface PaceSplit {
  distanceMeters: number;
  durationSeconds: number;
  paceSecondsPerKm: number;
}

interface RunSummary {
  durationSeconds: number;
  gpsGapSeconds: number;
  distanceMeters: number;
  averagePaceSecondsPerKm: number | null;
  splits: PaceSplit[];
}

function paceSplit(distanceMeters: number, durationMs: number): PaceSplit {
  const durationSeconds = durationMs / 1000;
  return {
    distanceMeters,
    durationSeconds,
    paceSecondsPerKm: (durationSeconds * METERS_PER_KM) / distanceMeters,
  };
}

/** Summarizes a validated track. Use raw timestamps to exclude even fractional GPS gaps. */
export function summarizeGpx(track: GpxTrack): RunSummary {
  const firstPoint = track.segments.find((segment) => segment.length > 0)?.[0];
  if (!firstPoint) throw new Error('요약할 GPX 지점이 없습니다.');

  let finalTimestampMs = firstPoint.timestampMs;
  let distanceMeters = 0;
  let coveredMs = 0;
  let splitStartMs = 0;
  let nextSplitMeters = METERS_PER_KM;
  const splits: PaceSplit[] = [];

  for (const segment of track.segments) {
    const lastPoint = segment.at(-1);
    if (!lastPoint) continue;
    finalTimestampMs = lastPoint.timestampMs;

    for (let index = 1; index < segment.length; index++) {
      const from = segment[index - 1];
      const to = segment[index];
      const intervalMs = to.timestampMs - from.timestampMs;
      if (intervalMs > MAX_GPS_INTERVAL_MS) continue;

      const intervalMeters = distanceBetween(from, to);
      const endDistanceMeters = distanceMeters + intervalMeters;
      if (intervalMeters > 0) {
        // Match playback's uniform interpolation within an observed interval.
        while (
          nextSplitMeters <=
          endDistanceMeters + DISTANCE_TOLERANCE_METERS
        ) {
          const fraction = Math.min(
            1,
            (nextSplitMeters - distanceMeters) / intervalMeters,
          );
          const boundaryMs = coveredMs + fraction * intervalMs;
          splits.push(paceSplit(METERS_PER_KM, boundaryMs - splitStartMs));
          splitStartMs = boundaryMs;
          nextSplitMeters += METERS_PER_KM;
        }
      }
      distanceMeters = endDistanceMeters;
      coveredMs += intervalMs;
    }
  }

  const remainderMeters = distanceMeters - (nextSplitMeters - METERS_PER_KM);
  if (
    remainderMeters > DISTANCE_TOLERANCE_METERS ||
    (splits.length === 0 && remainderMeters > 0)
  ) {
    splits.push(paceSplit(remainderMeters, coveredMs - splitStartMs));
  } else if (splits.length > 0 && coveredMs > splitStartMs) {
    // Keep any covered stop at the finish in the final full split.
    const lastSplit = splits[splits.length - 1];
    splits[splits.length - 1] = paceSplit(
      METERS_PER_KM,
      lastSplit.durationSeconds * 1000 + coveredMs - splitStartMs,
    );
  }

  const durationMs = finalTimestampMs - firstPoint.timestampMs;
  return {
    durationSeconds: durationMs / 1000,
    gpsGapSeconds: (durationMs - coveredMs) / 1000,
    distanceMeters,
    averagePaceSecondsPerKm:
      distanceMeters === 0
        ? null
        : ((coveredMs / 1000) * METERS_PER_KM) / distanceMeters,
    splits,
  };
}
