import type { GpxPoint } from '../parse/gpx';

/** Adjacent points in a GPX segment are connected only up to this interval. */
export const MAX_GPS_INTERVAL_MS = 10_000;

const EARTH_RADIUS_METERS = 6_371_000;
const TO_RADIANS = Math.PI / 180;

export function longitudeDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

export function distanceBetween(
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
