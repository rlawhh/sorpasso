import { splitAtGaps, type UploadedRecord } from './records';

const SIZE = 48;
const DRAWN = 40;
/** Enough corners to recognise a course at this size. */
const MOST_POINTS = 160;

/** A thumbnail of the course: its outline alone, north up, so runs on the same course are seen at a glance. */
export function routeGlyph(record: UploadedRecord): SVGSVGElement {
  const parts = splitAtGaps(record.segments);
  const points = parts.flat();
  const shrink = Math.cos((points[0].lat * Math.PI) / 180);
  const xs = points.map(({ lng }) => lng * shrink);
  const ys = points.map(({ lat }) => -lat);
  const [left, right] = [min(xs), max(xs)];
  const [top, bottom] = [min(ys), max(ys)];
  const scale = DRAWN / (Math.max(right - left, bottom - top) || 1);
  const every = Math.max(1, Math.ceil(points.length / MOST_POINTS));
  const place = ({ lng, lat }: { lng: number; lat: number }) =>
    [
      SIZE / 2 + (lng * shrink - (left + right) / 2) * scale,
      SIZE / 2 + (-lat - (top + bottom) / 2) * scale,
    ]
      .map((value) => value.toFixed(1))
      .join(' ');

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
  svg.setAttribute('class', 'up-glyph');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute(
    'd',
    parts
      .map(
        (part) =>
          `M${part
            .filter((_, i) => i % every === 0 || i === part.length - 1)
            .map(place)
            .join('L')}`,
      )
      .join(''),
  );
  svg.append(path);
  return svg;
}

// Not Math.min(...values): a long run has more points than a call may have arguments.
const min = (values: number[]) => values.reduce((a, b) => Math.min(a, b));
const max = (values: number[]) => values.reduce((a, b) => Math.max(a, b));
