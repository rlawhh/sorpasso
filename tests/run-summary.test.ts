import { normalizeGpx } from '../src/align/normalizeGpx';
import { summarizeGpx } from '../src/align/summarizeGpx';
import { parseGpx, type GpxPoint, type GpxTrack } from '../src/parse/gpx';

const results: string[] = [];
let failures = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function near(actual: number | null, expected: number): void {
  assert(
    actual !== null && Math.abs(actual - expected) < 1e-6,
    `Expected ${expected}, got ${actual}`,
  );
}

async function test(
  name: string,
  check: () => void | Promise<void>,
): Promise<void> {
  try {
    await check();
    results.push(`PASS ${name}`);
  } catch (error) {
    failures++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

function point(seconds: number, meters: number): GpxPoint {
  return {
    timestampMs: Math.round(seconds * 1000),
    lat: ((meters / 6_371_000) * 180) / Math.PI,
    lng: 0,
    elevationMeters: null,
  };
}

function stretch(
  start: number,
  duration: number,
  startMeters: number,
  distance: number,
): GpxPoint[] {
  const intervals = Math.ceil(duration / 10);
  return Array.from({ length: intervals + 1 }, (_, index) => {
    const progress = index / intervals;
    return point(
      start + progress * duration,
      startMeters + progress * distance,
    );
  });
}

function summarize(...segments: GpxTrack['segments']) {
  return summarizeGpx({ name: null, segments });
}

await test('One kilometre in six minutes creates one 6:00/km split', () => {
  const summary = summarize(stretch(0, 360, 0, 1000));
  near(summary.durationSeconds, 360);
  near(summary.gpsGapSeconds, 0);
  near(summary.distanceMeters, 1000);
  near(summary.averagePaceSecondsPerKm, 360);
  assert(summary.splits.length === 1, 'Expected one full split');
  near(summary.splits[0].distanceMeters, 1000);
  near(summary.splits[0].paceSecondsPerKm, 360);
});

await test('A 20-second GPS gap counts toward total time only', () => {
  const summary = summarize([
    ...stretch(0, 180, 0, 500),
    ...stretch(200, 180, 2500, 500),
  ]);
  near(summary.durationSeconds, 380);
  near(summary.gpsGapSeconds, 20);
  near(summary.distanceMeters, 1000);
  near(summary.averagePaceSecondsPerKm, 360);
  near(summary.splits[0].paceSecondsPerKm, 360);
});

await test('An 800-metre run keeps its partial split', () => {
  const summary = summarize(stretch(0, 320, 0, 800));
  assert(summary.splits.length === 1, 'Expected one partial split');
  near(summary.splits[0].distanceMeters, 800);
  near(summary.splits[0].durationSeconds, 320);
  near(summary.splits[0].paceSecondsPerKm, 400);
});

await test('Kilometre boundaries interpolate time and keep the final 350 m', () => {
  const summary = summarize(stretch(0, 940, 0, 2350));
  assert(
    summary.splits.length === 3,
    'Expected two full splits and a remainder',
  );
  near(summary.splits[0].durationSeconds, 400);
  near(summary.splits[1].durationSeconds, 400);
  near(summary.splits[2].distanceMeters, 350);
  near(summary.splits[2].durationSeconds, 140);
  // Also put a split boundary inside a single recorded interval.
  const uneven = summarize([...stretch(0, 396, 0, 990), point(406, 1015)]);
  near(uneven.splits[0].durationSeconds, 400);
  near(uneven.splits[1].durationSeconds, 6);
});

await test('A fractional GPX segment break is excluded without rounding', () => {
  const summary = summarize(
    [point(0, 0), point(2.25, 5)],
    [point(2.75, 500), point(5, 505)],
  );
  near(summary.durationSeconds, 5);
  near(summary.gpsGapSeconds, 0.5);
  near(summary.distanceMeters, 10);
  near(summary.splits[0].durationSeconds, 4.5);
  near(summary.averagePaceSecondsPerKm, 450);
});

await test('Identical playback samples can have different exact GPS gaps', () => {
  const tracks = [1.2, 1.4].map((lastSecond) => ({
    name: null,
    segments: [
      [point(0, 0), point(lastSecond, 0)],
      [point(1.6, 100), point(2.4, 104)],
    ],
  }));
  assert(
    JSON.stringify(normalizeGpx(tracks[0])) ===
      JSON.stringify(normalizeGpx(tracks[1])),
    'The playback timelines should match',
  );
  near(summarizeGpx(tracks[0]).gpsGapSeconds, 0.4);
  near(summarizeGpx(tracks[1]).gpsGapSeconds, 0.2);
});

await test('Recorded stops count toward pace, including at an exact finish', () => {
  const summary = summarize([
    ...stretch(0, 360, 0, 1000),
    point(10 + 360, 1000),
  ]);
  near(summary.averagePaceSecondsPerKm, 370);
  assert(summary.splits.length === 1, 'Added a zero-distance split');
  near(summary.splits[0].durationSeconds, 370);
  near(summary.splits[0].paceSecondsPerKm, 370);
});

await test('No movement produces no pace or splits', () => {
  for (const points of [[point(0, 0)], [point(0, 0), point(10, 0)]]) {
    const summary = summarize(points);
    near(summary.distanceMeters, 0);
    assert(summary.averagePaceSecondsPerKm === null, 'No distance has no pace');
    assert(summary.splits.length === 0, 'No distance has no splits');
  }
});

await test('Parsed GPX distance agrees with the playback conversion', async () => {
  const response = await fetch('/samples/normalization/long-gap-far.gpx');
  assert(response.ok, `Fixture HTTP ${response.status}`);
  const track = parseGpx(await response.text()).tracks[0];
  const summary = summarizeGpx(track);
  const playback = normalizeGpx(track);
  near(summary.durationSeconds, playback.durationSeconds);
  near(summary.distanceMeters, playback.samples.at(-1)!.distance);
  near(summary.splits[0].durationSeconds, 4);
});

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failures}`;
document.body.dataset.testStatus = failures === 0 ? 'passed' : 'failed';
