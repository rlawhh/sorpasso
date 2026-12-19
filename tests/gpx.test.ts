import { GpxParseError, parseGpx } from '../src/parse/gpx';
import type { GpxErrorCode } from '../src/parse/gpx';
import { normalizeGpx } from '../src/align/normalizeGpx';

const results: string[] = [];
let failed = 0;

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function test(
  name: string,
  run: () => void | Promise<void>,
): Promise<void> {
  try {
    await run();
    results.push(`PASS ${name}`);
  } catch (error) {
    failed++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

function point(time = '2026-01-01T00:00:00Z', extra = ''): string {
  return `<trkpt lat="0" lon="0"><time>${time}</time>${extra}</trkpt>`;
}

function gpx(
  points: string,
  namespace = 'http://www.topografix.com/GPX/1/1',
): string {
  return `<gpx version="1.1" xmlns="${namespace}"><trk><trkseg>${points}</trkseg></trk></gpx>`;
}

function expectError(xml: string, code: GpxErrorCode): void {
  try {
    parseGpx(xml);
  } catch (error) {
    assert(error instanceof GpxParseError, 'expected GpxParseError');
    assert(
      (error as GpxParseError).code === code,
      `expected ${code}, got ${String(error)}`,
    );
    return;
  }
  throw new Error(`expected ${code}, got success`);
}

await test('fictional GPX A retains irregular times and elevation', async () => {
  const response = await fetch('/samples/synthetic-run-a.gpx');
  assert(response.ok, 'fixture fetch failed');
  const record = parseGpx(await response.text());
  const points = record.tracks[0].segments[0];
  assert(record.tracks[0].name === 'Synthetic run A', 'track name');
  assert(points.length === 3, 'no resampling');
  assert(points[0].lat === 0 && points[0].lng === 0, 'zero coordinates');
  assert(
    points[1].timestampMs - points[0].timestampMs === 2000,
    '2-second gap',
  );
  assert(
    points[2].timestampMs - points[0].timestampMs === 5000,
    '5-second end',
  );
  assert(points[1].elevationMeters === 1, 'elevation');
});

await test('File.text input, timezone offset and missing elevation', async () => {
  const response = await fetch('/samples/synthetic-run-b.gpx');
  assert(response.ok, 'fixture fetch failed');
  const file = new File([await response.text()], 'run.gpx');
  const points = parseGpx(await file.text()).tracks[0].segments[0];
  assert(
    points[0].timestampMs === Date.parse('2026-01-02T00:00:00Z'),
    'UTC timestamp',
  );
  assert(
    points[2].timestampMs - points[0].timestampMs === 7000,
    '7-second end',
  );
  assert(
    points.every((value) => value.elevationMeters === null),
    'missing is null',
  );
});

await test('prefixed GPX namespace and extension time isolation', () => {
  const record = parseGpx(
    `<g:gpx version="1.1" xmlns:g="http://www.topografix.com/GPX/1/1" xmlns:x="urn:test"><g:trk><g:trkseg><g:trkpt lat="0" lon="0"><x:time>bad</x:time><g:time>2026-01-01T00:00:00Z</g:time></g:trkpt></g:trkseg></g:trk></g:gpx>`,
  );
  assert(record.tracks.length === 1, 'namespace');
});
await test('GPX 1.0 supported', () => {
  parseGpx(
    gpx(point(), 'http://www.topografix.com/GPX/1/0').replace(
      'version="1.1"',
      'version="1.0"',
    ),
  );
});
await test('GPX without namespace supported', () => {
  parseGpx(gpx(point(), ''));
});
await test('negative elevation retained', () => {
  assert(
    parseGpx(gpx(point(undefined, '<ele>-12.5</ele>'))).tracks[0].segments[0][0]
      .elevationMeters === -12.5,
    'negative elevation',
  );
});
await test('segment boundaries and a long recording gap retained', () => {
  const record = parseGpx(
    `<gpx version="1.1"><trk><trkseg>${point()}</trkseg><trkseg>${point('2026-01-01T01:00:00Z')}</trkseg></trk></gpx>`,
  );
  assert(record.tracks[0].segments.length === 2, 'segments were joined');
  assert(
    record.tracks[0].segments[1][0].timestampMs -
      record.tracks[0].segments[0][0].timestampMs ===
      3600000,
    'gap was filled',
  );
});
await test('separate tracks remain independent', () => {
  const record = parseGpx(
    `<gpx version="1.1"><trk><trkseg>${point()}</trkseg></trk><trk><trkseg>${point()}</trkseg></trk></gpx>`,
  );
  assert(record.tracks.length === 2, 'tracks were merged');
});
await test('fractional seconds retained at millisecond precision', () => {
  assert(
    parseGpx(gpx(point('2026-01-01T00:00:00.123Z'))).tracks[0].segments[0][0]
      .timestampMs %
      1000 ===
      123,
    'fraction',
  );
});
await test('valid leap day', () => {
  parseGpx(gpx(point('2024-02-29T00:00:00Z')));
});

await test('consecutive duplicate timestamps keep the first point and continue', () => {
  const first =
    '<trkpt lat="12.3" lon="45.6"><time>2026-01-01T00:00:00Z</time><ele>7</ele></trkpt>';
  const duplicate =
    '<trkpt lat="20" lon="60"><time>2026-01-01T09:00:00+09:00</time><ele>99</ele></trkpt>';
  const next = point('2026-01-01T00:00:01Z');
  const { tracks } = parseGpx(gpx(first + duplicate + duplicate + next + next));
  const points = tracks[0].segments[0];
  assert(points.length === 2, 'expected two distinct times');
  assert(
    points[0].lat === 12.3 && points[0].lng === 45.6,
    'first point coordinates were lost',
  );
  assert(points[0].elevationMeters === 7, 'first point elevation was lost');
  assert(
    points[1].timestampMs - points[0].timestampMs === 1000,
    'next point was lost',
  );
});

await test('duplicates in separate segments preserve gap and normalized result', () => {
  const start = point();
  const later = point('2026-01-01T00:00:20Z');
  const end = point('2026-01-01T00:00:21.5Z');
  const xml = (first: string, second: string) =>
    `<gpx version="1.1"><trk><trkseg>${first}</trkseg><trkseg>${second}</trkseg></trk></gpx>`;
  const deduplicated = parseGpx(xml(start + start, later + later + end + end))
    .tracks[0];
  const original = parseGpx(xml(start, later + end)).tracks[0];
  assert(deduplicated.segments.length === 2, 'segments were joined');
  const normalized = normalizeGpx(deduplicated);
  assert(normalized.durationSeconds === 21.5, 'duration changed');
  assert(
    normalized.samples.some((sample) => sample.gap),
    'gap was lost',
  );
  assert(
    JSON.stringify(normalized) === JSON.stringify(normalizeGpx(original)),
    'normalization changed',
  );
});

const invalidCases: [string, string, GpxErrorCode][] = [
  ['empty', '  ', 'EMPTY_INPUT'],
  ['malformed XML', '<gpx>', 'INVALID_XML'],
  [
    'mismatched tags',
    gpx(point()).replace('</trkseg>', '</trk>'),
    'INVALID_XML',
  ],
  ['multiple roots', gpx(point()) + '<extra/>', 'INVALID_XML'],
  ['wrong root', '<html/>', 'UNSUPPORTED_GPX'],
  ['wrong namespace', gpx(point(), 'urn:not-gpx'), 'UNSUPPORTED_GPX'],
  [
    'missing version',
    gpx(point()).replace('version="1.1"', ''),
    'UNSUPPORTED_GPX',
  ],
  ['DTD', '<!DOCTYPE gpx><gpx version="1.1"/>', 'UNSUPPORTED_DTD'],
  [
    'route only',
    '<gpx version="1.1"><rte><rtept lat="0" lon="0"/></rte></gpx>',
    'NO_TRACK_POINTS',
  ],
  ['empty track', gpx(''), 'NO_TRACK_POINTS'],
  [
    'missing latitude',
    gpx(point().replace('lat="0"', '')),
    'MISSING_COORDINATE',
  ],
  [
    'blank longitude',
    gpx(point().replace('lon="0"', 'lon=" "')),
    'MISSING_COORDINATE',
  ],
  [
    'latitude range',
    gpx(point().replace('lat="0"', 'lat="91"')),
    'INVALID_COORDINATE',
  ],
  [
    'longitude upper bound',
    gpx(point().replace('lon="0"', 'lon="180"')),
    'INVALID_COORDINATE',
  ],
  [
    'hex coordinate',
    gpx(point().replace('lat="0"', 'lat="0x10"')),
    'INVALID_COORDINATE',
  ],
  [
    'infinite coordinate',
    gpx(point().replace('lat="0"', 'lat="Infinity"')),
    'INVALID_COORDINATE',
  ],
  ['missing time', gpx('<trkpt lat="0" lon="0"/>'), 'MISSING_TIME'],
  ['blank time', gpx(point(' ')), 'MISSING_TIME'],
  ['no timezone', gpx(point('2026-01-01T00:00:00')), 'INVALID_TIME'],
  ['impossible day', gpx(point('2026-02-30T00:00:00Z')), 'INVALID_TIME'],
  ['invalid leap day', gpx(point('2026-02-29T00:00:00Z')), 'INVALID_TIME'],
  ['hour overflow', gpx(point('2026-01-01T24:00:00Z')), 'INVALID_TIME'],
  ['invalid timezone', gpx(point('2026-01-01T00:00:00+14:30')), 'INVALID_TIME'],
  [
    'time reversal',
    gpx(point('2026-01-01T00:00:01Z') + point()),
    'NON_INCREASING_TIME',
  ],
  [
    'time reversal after duplicate',
    gpx(
      point('2026-01-01T00:00:01Z') + point('2026-01-01T00:00:01Z') + point(),
    ),
    'NON_INCREASING_TIME',
  ],
  [
    'duplicate time across segments after a duplicate and empty segment',
    `<gpx version="1.1"><trk><trkseg>${point()}${point()}</trkseg><trkseg/><trkseg>${point()}</trkseg></trk></gpx>`,
    'NON_INCREASING_TIME',
  ],
  [
    'duplicate point still validates coordinates',
    gpx(point() + point().replace('lat="0"', 'lat="91"')),
    'INVALID_COORDINATE',
  ],
  [
    'duplicate point still validates elevation',
    gpx(point() + point(undefined, '<ele>NaN</ele>')),
    'INVALID_ELEVATION',
  ],
  [
    'duplicate time across segments',
    `<gpx version="1.1"><trk><trkseg>${point()}</trkseg><trkseg>${point()}</trkseg></trk></gpx>`,
    'NON_INCREASING_TIME',
  ],
  ['empty elevation', gpx(point(undefined, '<ele/>')), 'INVALID_ELEVATION'],
  [
    'invalid elevation',
    gpx(point(undefined, '<ele>NaN</ele>')),
    'INVALID_ELEVATION',
  ],
  [
    'duplicate time element',
    gpx(point(undefined, '<time>2026-01-01T00:00:01Z</time>')),
    'INVALID_STRUCTURE',
  ],
  [
    'nested time element',
    gpx(point('<value>2026-01-01T00:00:00Z</value>')),
    'INVALID_STRUCTURE',
  ],
];

for (const [name, xml, code] of invalidCases) {
  await test(name, () => expectError(xml, code));
}

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
