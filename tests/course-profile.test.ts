import { normalizeGpx } from '../src/align/normalizeGpx';
import type { RunPoint } from '../src/types';
import {
  climbed,
  coursePoints,
  isWholeKm,
  kmSplits,
  paceAlong,
  recordedHeights,
  slopeAlong,
  slowestKm,
  smoothHeights,
} from '../src/ui/course/courseProfile';

const results: string[] = [];
let failed = 0;

function equal(actual: unknown, expected: unknown, what: string): void {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

function near(actual: number, expected: number, by: number, what: string) {
  if (!(Math.abs(actual - expected) <= by))
    throw new Error(`${what}: expected about ${expected}, got ${actual}`);
}

function test(name: string, run: () => void): void {
  try {
    run();
    results.push(`PASS ${name}`);
  } catch (error) {
    failed++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

/** A made-up run: metresAt(second) along a line, height from the distance. Not anyone's real run. */
function made(
  seconds: number,
  metresAt: (second: number) => number,
  heightAt: (metres: number) => number | null = () => 0,
): RunPoint[] {
  return Array.from({ length: seconds + 1 }, (_, second) => {
    const distance = metresAt(second);
    return {
      lng: 126 + distance / 100_000,
      lat: 33,
      speed: 0,
      distance,
      elevation: heightAt(distance),
    };
  });
}
/** 1 km in 6 minutes. */
const steady = (second: number) => (second * 1000) / 360;

test('a km in 6 minutes is 6:00 per km everywhere', () => {
  const points = coursePoints(made(360, steady));
  equal(points.length, 101, 'points');
  near(points[100].covered, 360, 0.01, 'time at 1 km');
  for (const pace of paceAlong(points)) near(pace, 360, 0.01, 'pace');
  const splits = kmSplits(points, null);
  equal(splits.length, 1, 'no extra split of 0 m');
  near(splits[0].pace, 360, 0.01, 'split pace');
});

test('a 20 s GPS gap counts in the clock but not in the pace', () => {
  const before = made(180, steady);
  const gap = Array.from({ length: 19 }, () => ({
    ...before[180],
    speed: 0,
    elevation: null,
    gap: true as const,
  }));
  // Back on a spot about 1 km further on; the distance picks up where it stopped.
  const after = made(180, (second) => 500 + steady(second)).map((point) => ({
    ...point,
    lng: point.lng + 0.01,
  }));
  const points = coursePoints([...before, ...gap, ...after]);
  const last = points[points.length - 1];
  near(last.seconds, 380, 0.01, 'clock');
  near(last.covered, 360, 0.01, 'covered time');
  equal([points[0].part, last.part], [0, 1], 'parts');
  near(kmSplits(points, null)[0].pace, 360, 0.01, 'split pace');
  for (const pace of paceAlong(points)) near(pace, 360, 0.01, 'pace');
  const jump = points.findIndex(({ part }) => part === 1);
  near(
    points[jump].at[0] - points[jump - 1].at[0],
    0.0101,
    1e-6,
    'no point in the gap',
  );
});

test('standing still counts in the pace of that kilometre', () => {
  const points = coursePoints(
    made(420, (second) =>
      second < 180 ? steady(second) : second < 240 ? 500 : steady(second - 60),
    ),
  );
  near(kmSplits(points, null)[0].pace, 420, 0.01, 'split pace');
});

test('800 m gives one split of 800 m', () => {
  const splits = kmSplits(coursePoints(made(288, steady)), null);
  equal(
    splits.map(({ metres }) => metres),
    [800],
    'splits',
  );
});

test('a steady 5% climb reads as 5%', () => {
  const points = coursePoints(made(360, steady, (metres) => metres * 0.05));
  const heights = smoothHeights(points, recordedHeights(points)!);
  near(slopeAlong(points, heights)[50], 5, 0.01, 'slope');
  near(climbed(points, heights), 50, 5, 'climb');
  equal(kmSplits(points, heights)[0].rise! > 40, true, 'rise');
});

test('heights that are missing or all the same are not used', () => {
  equal(
    recordedHeights(coursePoints(made(360, steady, () => null))),
    null,
    'missing',
  );
  equal(
    recordedHeights(coursePoints(made(360, steady, () => 0))),
    null,
    'all 0',
  );
});

test('a run of one spot, and one shorter than 10 m, still work', () => {
  const spot = coursePoints(made(5, () => 0));
  equal(
    [spot.length, kmSplits(spot, null), paceAlong(spot)],
    [1, [], [0]],
    'spot',
  );
  const short = coursePoints(made(3, (second) => second * 2));
  equal(
    short.map(({ distance }) => distance),
    [0, 6],
    'short',
  );
});

test('the last metres count, and the splits add up to the whole run', () => {
  const points = coursePoints(
    made(900, steady).map((p) => ({ ...p, distance: p.distance * 0.9999 })),
  );
  const splits = kmSplits(points, null);
  near(
    splits.reduce((sum, { metres }) => sum + metres, 0),
    2499.75,
    0.01,
    'sum',
  );
  equal(splits.length, 3, 'splits');
});

test('a hair under or over a km is one whole km', () => {
  for (const factor of [0.99997, 1.00003]) {
    const points = coursePoints(made(360, (second) => steady(second) * factor));
    equal(kmSplits(points, null).map(isWholeKm), [true], String(factor));
  }
});

test('the slowest km names a climb only when there is one', () => {
  const split = (pace: number, rise: number | null, metres = 1000) => ({
    from: 0,
    to: 0,
    metres,
    pace,
    rise,
  });
  equal(
    slowestKm([split(300, 0), split(330, 32), split(400, 0, 600)]),
    '2 km가 제일 느렸는데, 32 m를 올라간 구간이에요.',
    'climb',
  );
  equal(
    slowestKm([split(330, 2), split(300, 0)]),
    '1 km가 제일 느렸어요.',
    'flat',
  );
  equal(
    slowestKm([split(330, null), split(300, null)]),
    '1 km가 제일 느렸어요.',
    'no heights',
  );
  equal(slowestKm([split(330, 32)]), '', 'only one km');
});

test('works on what the playback converter really returns', () => {
  const points = Array.from({ length: 121 }, (_, second) => ({
    lat: 37.52,
    lng: 126.92 + second * 0.00003 + (second > 60 ? 0.01 : 0),
    timestampMs: second * 1000 + (second > 60 ? 30_000 : 0),
    elevationMeters: 10 + second / 10,
  }));
  const { samples } = normalizeGpx({ name: null, segments: [points] });
  const course = coursePoints(samples);
  const total = samples[samples.length - 1].distance;
  equal(course.length, Math.ceil(total / 10) + 1, 'points');
  equal(course[course.length - 1].part, 1, 'two parts');
  for (const pace of paceAlong(course)) near(pace, 378, 6, 'pace');
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
