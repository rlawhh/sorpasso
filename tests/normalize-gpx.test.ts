import { normalizeGpx } from '../src/align/normalizeGpx';
import { parseGpx } from '../src/parse/gpx';
import type { GpxTrack } from '../src/parse/gpx';

interface Fixture {
  id: string;
  file: string;
  expectedInput: { durationSeconds: number };
  candidateOutput: {
    length: number | null;
    gapRangesInclusive: [number, number][];
    checkpoints: {
      index: number;
      expected: Partial<Record<'lat' | 'lng' | 'speed' | 'gap', number | true>>;
      distanceEqualsIndex?: number;
    }[];
  };
}

const results: string[] = [];
let failures = 0;
const directory = '/samples/normalization/';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function test(name: string, verify: () => void | Promise<void>) {
  try {
    await verify();
    results.push(`PASS ${name}`);
  } catch (error) {
    failures++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

async function readFixture(file: string): Promise<Response> {
  const response = await fetch(directory + file);
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return response;
}

await test('Load fixture manifest and verify all seven GPX files', async () => {
  const { cases } = (await (await readFixture('expectations.json')).json()) as {
    cases: Fixture[];
  };
  assert(cases.length === 7, 'Expected seven fixtures');
  for (const fixture of cases) {
    await test(fixture.id, async () => {
      const xml = await (await readFixture(fixture.file)).text();
      const { durationSeconds, samples } = normalizeGpx(
        parseGpx(xml).tracks[0],
      );
      const expected = fixture.candidateOutput;
      assert(
        durationSeconds === fixture.expectedInput.durationSeconds,
        'Duration',
      );
      assert(samples.length === (expected.length ?? 4), 'Sample count');
      const gapIndices: number[] = [];
      for (const [index, sample] of samples.entries()) {
        assert(!('section' in sample), 'Leaked an internal section identifier');
        assert(sample.breakBefore === undefined, 'Unexpected gapless break');
        assert(
          [sample.lat, sample.lng, sample.speed, sample.distance].every(
            Number.isFinite,
          ) &&
            sample.speed >= 0 &&
            sample.distance >= (samples[index - 1]?.distance ?? 0),
          `Invalid value at ${index}s`,
        );
        if (sample.gap) {
          gapIndices.push(index);
          assert(
            sample.speed === 0 &&
              sample.elevation === null &&
              sample.distance === samples[index - 1].distance,
            `Gap values at ${index}s`,
          );
        }
      }
      const expectedIndices = expected.gapRangesInclusive.flatMap(
        ([first, last]) =>
          Array.from(
            { length: last - first + 1 },
            (_, offset) => first + offset,
          ),
      );
      assert(String(gapIndices) === String(expectedIndices), 'Gap indices');
      for (const checkpoint of expected.checkpoints) {
        const sample = samples[checkpoint.index];
        for (const key of ['lat', 'lng', 'speed', 'gap'] as const) {
          const value = checkpoint.expected[key];
          if (value === undefined) continue;
          const actual = sample[key];
          assert(
            typeof value === 'number' && typeof actual === 'number'
              ? Math.abs(actual - value) < 1e-9
              : actual === value,
            `${key} at ${checkpoint.index}s`,
          );
        }
        if (checkpoint.distanceEqualsIndex !== undefined) {
          assert(
            sample.distance ===
              samples[checkpoint.distanceEqualsIndex].distance,
            'Distance across gap',
          );
        }
      }
      if (fixture.id === 'steady') {
        assert(
          samples.every(({ speed }) => Math.abs(speed - 2.49) < 0.02),
          'Steady speed',
        );
      }
      if (fixture.id === 'stop-jitter') {
        const anchor = samples[4];
        assert(
          samples
            .slice(4, 9)
            .every(
              (p) =>
                p.lat === anchor.lat && p.lng === anchor.lng && p.speed === 0,
            ),
          'Stationary position from 4s to 8s',
        );
        assert(
          samples[3].speed > 0 && samples[9].speed > 0,
          'Approach and departure',
        );
      }
      if (fixture.id === 'fractional-end') {
        assert(
          samples[3].lat === 0.001025 && samples[3].lng === 0.00205,
          'Final coordinate',
        );
      }
    });
  }
});

function trackFromMeters(distances: number[]): GpxTrack {
  return {
    name: null,
    segments: [
      distances.map((distance, second) => ({
        timestampMs: second * 1000,
        lat: 0,
        lng: distance / 111_195,
        elevationMeters: null,
      })),
    ],
  };
}

await test('Adjacent seconds across a segment break keep separate speeds', () => {
  const track = trackFromMeters([0, 1, 2, 100, 105, 110]);
  const [points] = track.segments;
  track.segments = [points.slice(0, 3), points.slice(3)];

  const { samples } = normalizeGpx(track);
  assert(samples.length === 6, 'The playback timeline changed');
  assert(
    samples.every(({ gap }) => !gap),
    'Added an extra gap slot',
  );
  assert(
    samples.filter(({ breakBefore }) => breakBefore).length === 1,
    'Expected one break',
  );
  assert(
    samples[3].breakBefore === true && samples[3].lng === points[3].lng,
    'New section point',
  );
  assert(
    samples[3].distance === samples[2].distance,
    'Counted distance across the break',
  );
  assert(
    Math.abs(samples[5].distance - 12) < 0.01,
    'Lost distance within a section',
  );
  assert(Math.abs(samples[2].speed - 1) < 0.01, 'Speed before the break');
  assert(Math.abs(samples[3].speed - 5) < 0.01, 'Speed after the break');
});

await test('A fractional final point can begin a new section without a gap slot', () => {
  const track = trackFromMeters([0, 1, 2, 100]);
  const [points] = track.segments;
  points[3].timestampMs = 2400;
  track.segments = [points.slice(0, 3), points.slice(3)];

  const { durationSeconds, samples } = normalizeGpx(track);
  const last = samples[3];
  assert(
    durationSeconds === 2.4 && samples.length === 4,
    'Timing of fractional endpoint',
  );
  assert(
    last.breakBefore === true && !last.gap && last.lng === points[3].lng,
    'Missing final position or break',
  );
  assert(
    last.distance === samples[2].distance && last.speed === 0,
    'Distance or speed crossed a break',
  );
});

await test('Walking at 0.8 m/s stays moving', () => {
  const { samples } = normalizeGpx(
    trackFromMeters([0, 0.8, 1.6, 2.4, 3.2, 4, 4.8]),
  );
  assert(
    samples.every(({ speed }) => Math.abs(speed - 0.8) < 0.01),
    'Walking speed was suppressed',
  );
});

await test('Walking at 0.5 m/s keeps its positions and speed', () => {
  const track = trackFromMeters([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
  const { samples } = normalizeGpx(track);
  assert(
    samples.every(
      ({ lng, speed }, index) =>
        lng === track.segments[0][index].lng && Math.abs(speed - 0.5) < 0.01,
    ),
    'A slow walk lost its position or speed',
  );
});

await test('GPS jitter with net drift still freezes during a stop', () => {
  const { samples } = normalizeGpx(trackFromMeters([0, 1, -0.5, 1.3, 2]));
  assert(
    samples.every(
      ({ lat, lng, speed }) => lat === 0 && lng === 0 && speed === 0,
    ),
    'Stationary GPS jitter was treated as movement',
  );
  assert(samples[4].distance > 2, 'GPS-derived distance was changed');
});

await test('Brief slowdown stays moving and lowers averaged speed', () => {
  const { samples } = normalizeGpx(
    trackFromMeters([0, 3, 6, 6.5, 7, 10, 13, 16]),
  );
  assert(
    samples.every(({ speed }) => speed > 0),
    'Short slowdown was classified as a stop',
  );
  assert(
    samples[3].speed < samples[0].speed,
    'Average did not reflect slowdown',
  );
});

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nFAILED ${failures}`;
document.body.dataset.testStatus = failures === 0 ? 'passed' : 'failed';
