import type { GpxPoint, GpxTrack } from '../parse/gpx';
import type { RunPoint } from '../types';

const MAX_INTERVAL_MS = 10_000;
const EARTH_RADIUS_METERS = 6_371_000;
const TO_RADIANS = Math.PI / 180;
const STOP_WINDOW_SECONDS = 4;
const STOP_RADIUS_METERS = 3;
const MIN_DIRECTED_MOVEMENT_METERS = 1.5;
const MIN_DIRECTED_MOVEMENT_RATIO = 0.8;
const SPEED_WINDOW_RADIUS = 2;

interface SampleOrigin {
  section: number;
  observed: boolean;
}

function longitudeDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

function distanceBetween(
  from: Pick<GpxPoint, 'lat' | 'lng'>,
  to: Pick<GpxPoint, 'lat' | 'lng'>,
): number {
  const latitude = (to.lat - from.lat) * TO_RADIANS;
  const longitude = longitudeDelta(from.lng, to.lng) * TO_RADIANS;
  const h =
    Math.sin(latitude / 2) ** 2 +
    Math.cos(from.lat * TO_RADIANS) *
      Math.cos(to.lat * TO_RADIANS) *
      Math.sin(longitude / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, h)));
}

function freezeStops(
  samples: RunPoint[],
  durationSeconds: number,
  origins: SampleOrigin[],
): boolean[] {
  const stopped = samples.map(() => false);
  for (let start = 0; start + STOP_WINDOW_SECONDS <= durationSeconds; start++) {
    const anchor = samples[start];
    const origin = origins[start];
    if (anchor.gap || !origin.observed) continue;

    let end = start + 1;
    while (
      end < samples.length &&
      !samples[end].gap &&
      origins[end].section === origin.section &&
      distanceBetween(anchor, samples[end]) <= STOP_RADIUS_METERS
    ) {
      end++;
    }
    // Interpolated points alone cannot establish where a stop starts or ends.
    while (end > start + 1 && !origins[end - 1].observed) end--;
    if (end - start <= STOP_WINDOW_SECONDS) continue;

    // A slow walk can stay inside the stop radius while consistently moving away.
    const last = samples[end - 1];
    const displacement = distanceBetween(anchor, last);
    const traveled = last.distance - anchor.distance;
    if (
      displacement >= MIN_DIRECTED_MOVEMENT_METERS &&
      displacement >= traveled * MIN_DIRECTED_MOVEMENT_RATIO
    ) {
      continue;
    }

    // Keep GPS-derived distance intact. This correction only affects playback.
    for (let index = start; index < end; index++) {
      stopped[index] = true;
      samples[index].lat = anchor.lat;
      samples[index].lng = anchor.lng;
      samples[index].speed = 0;
    }
    start = end - 1;
  }
  return stopped;
}

function smoothSpeeds(
  samples: RunPoint[],
  origins: SampleOrigin[],
  stopped: boolean[],
): void {
  const rawSpeeds = samples.map(({ speed }) => speed);
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    if (sample.gap || stopped[index]) continue;

    let sum = rawSpeeds[index];
    let count = 1;
    for (const direction of [-1, 1]) {
      for (let offset = 1; offset <= SPEED_WINDOW_RADIUS; offset++) {
        const neighborIndex = index + direction * offset;
        const neighbor = samples[neighborIndex];
        if (
          !neighbor ||
          neighbor.gap ||
          stopped[neighborIndex] ||
          origins[neighborIndex].section !== origins[index].section
        )
          break;
        sum += rawSpeeds[neighborIndex];
        count++;
      }
    }
    sample.speed = sum / count;
  }
}

/** Keep the exact elapsed time separate from the whole-second playback timeline. */
export function normalizeGpx(track: GpxTrack): {
  durationSeconds: number;
  samples: RunPoint[];
} {
  const points: { point: GpxPoint; section: number; distance: number }[] = [];
  let section = 0;
  let distance = 0;
  for (const segment of track.segments) {
    section++;
    let previous: GpxPoint | undefined;
    for (const point of segment) {
      if (previous) {
        if (point.timestampMs - previous.timestampMs <= MAX_INTERVAL_MS) {
          distance += distanceBetween(previous, point);
        } else {
          section++;
        }
      }
      points.push({ point, section, distance });
      previous = point;
    }
  }
  if (!points.length) throw new Error('변환할 GPX 지점이 없습니다.');

  const start = points[0].point.timestampMs;
  const end = points[points.length - 1].point.timestampMs;
  const durationSeconds = (end - start) / 1000;
  const samples: RunPoint[] = [];
  const origins: SampleOrigin[] = [];
  let index = 0;
  for (let second = 0; second <= Math.ceil(durationSeconds); second++) {
    const timestamp = Math.min(start + second * 1000, end);
    while (
      index + 1 < points.length &&
      points[index + 1].point.timestampMs <= timestamp
    ) {
      index++;
    }
    const current = points[index];
    const next = points[index + 1];
    const { point } = current;
    const gap =
      timestamp !== point.timestampMs && next?.section !== current.section;
    const neighbor = next?.section === current.section ? next : undefined;
    const prior = points[index - 1];
    const speed = neighbor
      ? ((neighbor.distance - current.distance) * 1000) /
        (neighbor.point.timestampMs - point.timestampMs)
      : prior?.section === current.section
        ? ((current.distance - prior.distance) * 1000) /
          (point.timestampMs - prior.point.timestampMs)
        : 0;
    const sample: RunPoint = {
      lat: point.lat,
      lng: point.lng,
      elevation: gap ? null : point.elevationMeters,
      distance: current.distance,
      speed: gap ? 0 : speed,
    };
    if (gap) sample.gap = true;
    const previousSample = samples[second - 1];
    if (
      !gap &&
      previousSample &&
      !previousSample.gap &&
      origins[second - 1].section !== current.section
    ) {
      sample.breakBefore = true;
    }
    if (neighbor && timestamp !== point.timestampMs) {
      const target = neighbor.point;
      const fraction =
        (timestamp - point.timestampMs) /
        (target.timestampMs - point.timestampMs);
      const lng = point.lng + fraction * longitudeDelta(point.lng, target.lng);
      sample.lng = ((lng + 540) % 360) - 180;
      sample.lat += fraction * (target.lat - point.lat);
      sample.distance += fraction * (neighbor.distance - current.distance);
      sample.elevation =
        point.elevationMeters === null || target.elevationMeters === null
          ? null
          : point.elevationMeters +
            fraction * (target.elevationMeters - point.elevationMeters);
    }
    samples.push(sample);
    origins.push({
      section: current.section,
      observed: timestamp === point.timestampMs,
    });
  }
  smoothSpeeds(
    samples,
    origins,
    freezeStops(samples, durationSeconds, origins),
  );
  return { durationSeconds, samples };
}
