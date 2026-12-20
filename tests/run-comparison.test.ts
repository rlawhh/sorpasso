import {
  compareArrivalTime,
  compareDistanceAtTime,
  firstArrivalAt,
} from '../src/align/compareRuns';
import { normalizeGpx } from '../src/align/normalizeGpx';
import type { RunPoint } from '../src/types';

const results: string[] = [];
let failures = 0;

function run(samples: RunPoint[], durationSeconds = samples.length - 1) {
  return { durationSeconds, samples };
}

function point(
  distance: number,
  flags: Pick<RunPoint, 'gap' | 'breakBefore'> = {},
): RunPoint {
  return { lng: 0, lat: 0, speed: 0, distance, elevation: null, ...flags };
}

function steady(duration: number, distance: number) {
  return run(
    Array.from({ length: duration + 1 }, (_, index) =>
      point((distance * index) / duration),
    ),
  );
}

function equal(actual: number | null, expected: number | null): void {
  if (
    actual === expected ||
    (actual !== null && expected !== null && Math.abs(actual - expected) < 1e-8)
  )
    return;
  throw new Error('Expected ' + expected + ', got ' + actual);
}

function test(name: string, check: () => void): void {
  try {
    check();
    results.push('PASS ' + name);
  } catch (error) {
    failures++;
    results.push('FAIL ' + name + ': ' + String(error));
  }
}

test('Reaching 1 km in 5:48 instead of 6:00 is 12 seconds faster', () => {
  const reference = steady(360, 1000);
  const comparison = steady(348, 1000);
  equal(compareArrivalTime(reference, comparison, 1000), -12);
  equal(compareArrivalTime(comparison, reference, 1000), 12);
});

test('At five minutes the comparison can be 40 metres ahead', () => {
  const reference = steady(300, 960);
  const comparison = steady(300, 1000);
  equal(compareDistanceAtTime(reference, comparison, 300), 40);
  equal(compareDistanceAtTime(comparison, reference, 300), -40);
});

test('Identical records are tied', () => {
  const reference = steady(10, 25);
  equal(compareArrivalTime(reference, reference, 10), 0);
  equal(compareDistanceAtTime(reference, reference, 5.5), 0);
});

test('Arrival is first reached even when one record pauses on the target', () => {
  const reference = run([point(0), point(2), point(2), point(3)]);
  const comparison = run([point(0), point(1), point(2), point(3)]);
  equal(compareArrivalTime(reference, comparison, 2), 1);
  equal(compareDistanceAtTime(reference, comparison, 1.5), -0.5);
});

test('Distances and times beyond either record are unavailable', () => {
  const short = steady(2, 5);
  const long = steady(3, 9);
  equal(compareArrivalTime(short, long, 6), null);
  equal(compareDistanceAtTime(short, long, 2.01), null);
  equal(compareDistanceAtTime(short, long, 2), 1);
});

test('The exact fractional endpoint sets the last interpolation interval', () => {
  const reference = steady(2, 4);
  const comparison = run([point(0), point(2), point(4)], 1.5);
  equal(compareDistanceAtTime(reference, comparison, 1.25), 0.5);
  equal(compareDistanceAtTime(reference, comparison, 1.5), 1);
  equal(compareDistanceAtTime(reference, comparison, 1.51), null);
  equal(compareArrivalTime(reference, comparison, 3), -0.25);
  equal(compareArrivalTime(reference, comparison, 4), -0.5);
});

test('GPS gaps hide values and do not interpolate over either boundary', () => {
  const reference = steady(5, 10);
  const comparison = run([
    point(0),
    point(2),
    point(3, { gap: true }),
    point(3, { gap: true }),
    point(4),
    point(6),
  ]);
  for (const seconds of [1.5, 2, 2.5, 3.5]) {
    equal(compareDistanceAtTime(reference, comparison, seconds), null);
  }
  equal(compareDistanceAtTime(reference, comparison, 4), -4);
  equal(compareArrivalTime(reference, comparison, 3), null);
  equal(compareArrivalTime(reference, comparison, 4), null);
  equal(compareArrivalTime(reference, comparison, 5), 2);
});

test('A break without a gap slot makes fractional values unavailable', () => {
  const reference = steady(3, 6);
  const comparison = run([
    point(0),
    point(2),
    point(3, { breakBefore: true }),
    point(5),
  ]);
  equal(compareDistanceAtTime(reference, comparison, 1.5), null);
  equal(compareDistanceAtTime(reference, comparison, 2), -1);
  equal(compareArrivalTime(reference, comparison, 2.5), null);
  equal(compareArrivalTime(reference, comparison, 4), 0.5);
});

test('Normalization output can be passed directly into the comparison', () => {
  const reference = normalizeGpx({
    name: null,
    segments: [
      [
        { timestampMs: 0, lat: 0, lng: 0, elevationMeters: null },
        { timestampMs: 1500, lat: 0.0001, lng: 0, elevationMeters: null },
      ],
    ],
  });
  equal(
    compareArrivalTime(reference, reference, reference.samples[2].distance),
    0,
  );
  equal(compareDistanceAtTime(reference, reference, 1.5), 0);
});

test('Single-point, empty and invalid queries are handled', () => {
  const single = run([point(0)]);
  const empty = run([], 0);
  equal(compareArrivalTime(single, single, 0), 0);
  equal(compareDistanceAtTime(single, single, 0), 0);
  equal(compareArrivalTime(single, empty, 0), null);
  equal(compareDistanceAtTime(single, empty, 0), null);
  equal(compareArrivalTime(single, single, Number.NaN), null);
  equal(compareDistanceAtTime(single, single, -1), null);
});

test('Absolute arrival time excludes the stop after first reaching a distance', () => {
  const record = run(
    Array.from({ length: 61 }, (_, second) =>
      point(Math.min(second, 40) * 2.5),
    ),
  );
  equal(firstArrivalAt(record, 95), 38);
  equal(firstArrivalAt(record, 100), 40);
  equal(firstArrivalAt(record, 0), 0);
  equal(firstArrivalAt(record, 101), null);
});

test('Arrival after a GPS gap uses actual neighbouring playback samples', () => {
  const a = run([
    point(0),
    point(5),
    point(6, { gap: true }),
    point(6, { gap: true }),
    point(6),
    point(11),
  ]);
  const b = run(
    [0, 1, 2, 3, 4, 4.2].map((seconds) => point((seconds * 8) / 4.2)),
    4.2,
  );
  equal(firstArrivalAt(a, 5.5), null);
  equal(firstArrivalAt(a, 6), null);
  equal(firstArrivalAt(a, 8), 4.4);
  equal(firstArrivalAt(b, 8), 4.2);
  equal(compareArrivalTime(a, b, 8), -0.2);
});

test('Absolute arrival respects fractional final slots and segment breaks', () => {
  const fractional = run([point(0), point(2), point(4)], 1.5);
  equal(firstArrivalAt(fractional, 3), 1.25);
  equal(firstArrivalAt(fractional, 4), 1.5);
  const broken = run([
    point(0),
    point(2),
    point(3, { breakBefore: true }),
    point(5),
  ]);
  equal(firstArrivalAt(broken, 2.5), null);
  equal(firstArrivalAt(broken, 4), 2.5);
});

test('Absolute arrival handles ties, no distance and invalid queries', () => {
  const reference = steady(10, 25);
  const same = steady(10, 25);
  equal(firstArrivalAt(reference, 10), firstArrivalAt(same, 10));
  equal(firstArrivalAt(run([point(0)]), 0), 0);
  equal(firstArrivalAt(run([], 0), 0), null);
  equal(firstArrivalAt(reference, -1), null);
  equal(firstArrivalAt(reference, Number.NaN), null);
  equal(firstArrivalAt(reference, Infinity), null);
});

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent =
  results.join('\n') + '\nTOTAL ' + results.length + '; FAILED ' + failures;
document.body.dataset.testStatus = failures === 0 ? 'passed' : 'failed';
