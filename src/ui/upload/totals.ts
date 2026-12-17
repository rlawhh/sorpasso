import { normalizeGpx } from '../../align/normalizeGpx';
import type { UploadedRecord } from './records';

export interface RunTotals {
  metres: number;
  /** Elapsed time, stops and GPS gaps included. */
  seconds: number;
  /** Seconds per km without the time GPS was lost; null when the run has no distance. */
  pace: number | null;
}

/**
 * Distance, time and average pace of one record, by the rules of #21.
 * ponytail: replace the body with 김재환's summary function once #21 is merged.
 */
export function runTotals(record: UploadedRecord): RunTotals {
  const { durationSeconds: seconds, samples } = normalizeGpx({
    name: null,
    segments: record.segments,
  });
  const metres = samples[samples.length - 1].distance;
  const lost = samples.filter(
    (sample, second) =>
      second > 0 &&
      (sample.gap || sample.breakBefore || samples[second - 1].gap),
  ).length;
  return {
    metres,
    seconds,
    pace: metres > 0 ? ((seconds - lost) / metres) * 1000 : null,
  };
}

/** "3.62 km" */
export function formatKm(metres: number, digits = 2): string {
  return `${(metres / 1000).toFixed(digits)} km`;
}

/** Pace per km: 5'40" */
export function formatPace(secondsPerKm: number | null): string {
  if (secondsPerKm === null || !Number.isFinite(secondsPerKm)) return '–';
  const total = Math.round(secondsPerKm);
  return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, '0')}"`;
}
