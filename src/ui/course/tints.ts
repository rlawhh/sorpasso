import { formatPace } from '../upload/totals';

/** What the course line and the chart are coloured by. */
export type TintName = 'pace' | 'slope';

export interface Tint {
  /** One value per course point; bigger is "more" (faster, steeper up). */
  values: number[];
  /** Colours from the lowest value to the highest. */
  colours: string[];
  /** Values of the first and last colour. */
  range: [number, number];
  text(value: number): string;
}

/** Map heights and watch heights differ by about 1 point, so anything gentler is called flat. */
const FLAT_SLOPE = 1.5;
/** A flat course must not look like a mountain: the slope colours reach at least this far. */
const MIN_SLOPE_RANGE = 3;

export function formatSlope(percent: number): string {
  if (Math.abs(percent) < FLAT_SLOPE) return '평지';
  return `${percent > 0 ? '오르막' : '내리막'} ${Math.round(Math.abs(percent))}%`;
}

/** The middle 90% sets the scale: one stop at a light must not turn the rest of the course one colour. */
function middle(values: readonly number[]): [number, number] {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share: number) => sorted[Math.floor(sorted.length * share)] ?? 0;
  return [at(0.05), at(0.95)];
}

/** One hue, light to dark: darker is faster. */
export function paceTint(pace: readonly number[]): Tint {
  const values = pace.map((seconds) => -seconds);
  return {
    values,
    colours: ['#e9c3b8', '#9a3a27'],
    range: middle(values),
    text: (value) => formatPace(-value),
  };
}

/** Blue down, grey flat, brown up, with the same reach to both sides so grey always means flat. */
export function slopeTint(slope: readonly number[]): Tint {
  const [low, high] = middle(slope);
  const reach = Math.max(-low, high, MIN_SLOPE_RANGE);
  return {
    values: [...slope],
    colours: ['#4f7391', '#d3d8d7', '#b3683f'],
    range: [-reach, reach],
    text: formatSlope,
  };
}

const channels = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function colourOf(
  { colours, range: [low, high] }: Tint,
  value: number,
): string {
  const share = high > low ? (value - low) / (high - low) : 0.5;
  const place = Math.min(Math.max(share, 0), 1) * (colours.length - 1);
  const i = Math.min(Math.floor(place), colours.length - 2);
  const from = channels(colours[i]);
  const to = channels(colours[i + 1]);
  const mixed = from.map((c, k) => Math.round(c + (to[k] - c) * (place - i)));
  return `rgb(${mixed.join(',')})`;
}
