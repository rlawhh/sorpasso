import { summarizeGpx } from '../../align/summarizeGpx';
import type { UploadedRecord } from './records';

export interface RunTotals {
  metres: number;
  /** Elapsed time, stops and GPS gaps included. */
  seconds: number;
  /** Seconds per km without the time GPS was lost; null when the run has no distance. */
  pace: number | null;
}

/** Distance, time and average pace of one record: 김재환's summary of the GPS points as recorded (#21). */
export function runTotals({ fileName, segments }: UploadedRecord): RunTotals {
  const summary = summarizeGpx({ name: fileName, segments });
  return {
    metres: summary.distanceMeters,
    seconds: summary.durationSeconds,
    pace: summary.averagePaceSecondsPerKm,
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
