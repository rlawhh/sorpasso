/** One playback point. Its array index is the number of seconds since the start. */
export interface RunPoint {
  lng: number;
  lat: number;
  /** Metres per second. */
  speed: number;
  /** Cumulative GPS distance in metres, excluding jumps across missing data. */
  distance: number;
  /** Metres above sea level, or null when unavailable. */
  elevation: number | null;
  /** This second has no GPS coverage. */
  gap?: true;
  /** Start a new section here without interpolating from the previous point. */
  breakBefore?: true;
}
