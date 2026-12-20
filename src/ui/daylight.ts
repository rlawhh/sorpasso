import type { Hour } from './stadium';

const RAD = Math.PI / 180;
/** The sun lower than this (degrees) and it is dark; up to LOW its light comes from the side and is warm. */
const DARK = -5;
const LOW = 12;

/**
 * Which of the four lights it was at a moment and a place: by how high the sun stood there, so a run at seven is in
 * the dark in December and in the sun in June, whatever time zone the clock was in. Good to about a minute, which is
 * far more than four lights need.
 */
export function hourAt(ms: number, lng: number, lat: number): Hour {
  // The Astronomical Almanac's short formula, days counted from noon on 1 January 2000.
  const days = ms / 86_400_000 - 10_957.5;
  const mean = (357.529 + 0.98560028 * days) * RAD;
  const along =
    (280.459 +
      0.98564736 * days +
      1.915 * Math.sin(mean) +
      0.02 * Math.sin(2 * mean)) *
    RAD;
  const tilt = 23.439 * RAD;
  const right = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
  const up = Math.asin(Math.sin(tilt) * Math.sin(along));
  const turned = (18.697374558 + 24.06570982441908 * days) * 15 + lng;
  // How far past its highest point it is; before it, the sine is below 0.
  const past = turned * RAD - right;
  const height =
    Math.asin(
      Math.sin(lat * RAD) * Math.sin(up) +
        Math.cos(lat * RAD) * Math.cos(up) * Math.cos(past),
    ) / RAD;
  if (height < DARK) return 'night';
  if (height >= LOW) return 'noon';
  return Math.sin(past) < 0 ? 'morning' : 'sunset';
}
