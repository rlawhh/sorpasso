import { normalizeGpx } from '../src/align/normalizeGpx';
import { compareDistanceAtTime } from '../src/align/compareRuns';
import {
  parseTwinFile,
  serializeTwinFile,
  TwinFileError,
  type TwinFile,
} from '../src/parse/twinFile';

const results: string[] = [];
let failures = 0;

function test(name: string, check: () => void): void {
  try {
    check();
    results.push(`PASS ${name}`);
  } catch (error) {
    failures++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

function assert(condition: boolean): void {
  if (!condition) throw new Error('Unexpected value');
}

function point(timestampMs: number, lat: number, lng: number) {
  return { timestampMs, lat, lng, elevationMeters: 3.5 };
}

const record = normalizeGpx({
  name: null,
  segments: [
    [point(0, 0, 125), point(2000, 0.0001, 125)],
    [point(15000, 0.001, 125), point(16500, 0.0011, 125)],
    [point(16700, 0.002, 125)],
  ],
});
const input: Omit<TwinFile, 'version'> = {
  record,
  characterId: 'female-a',
  outfit: { top: '#e8453c', bottom: '#121212', shoes: '#FFFFFF' },
  accessory: 'aid-glasses',
  startMs: 0,
};
const json = serializeTwinFile(input);

function rejects(change: (value: TwinFile) => void): void {
  const value = parseTwinFile(json);
  change(value);
  try {
    parseTwinFile(JSON.stringify(value));
  } catch (error) {
    assert(error instanceof TwinFileError);
    return;
  }
  throw new Error('Invalid file accepted');
}

test('Round-trip preserves fractional duration, positions, distance, GPS gap and break', () => {
  const restored = parseTwinFile(json);
  assert(restored.record.durationSeconds === 16.7);
  assert(restored.record.samples.some((sample) => sample.gap === true));
  assert(restored.record.samples.some((sample) => sample.breakBefore === true));
  assert(
    restored.record.samples.every((sample, i) =>
      Object.entries(record.samples[i]).every(
        ([key, value]) => sample[key as keyof typeof sample] === value,
      ),
    ),
  );
  assert(compareDistanceAtTime(record, restored.record, 16) === 0);
  assert(compareDistanceAtTime(record, restored.record, 10) === null);
});

test('Character, colours, optional accessory and start time are preserved', () => {
  const restored = parseTwinFile(json);
  assert(restored.characterId === input.characterId);
  assert(JSON.stringify(restored.outfit) === JSON.stringify(input.outfit));
  assert(restored.accessory === 'aid-glasses' && restored.startMs === 0);
  const minimal = parseTwinFile(
    serializeTwinFile({ record, characterId: 'male-g', outfit: input.outfit }),
  );
  assert(minimal.accessory === undefined && minimal.startMs === undefined);
});

test('A single zero-duration sample can round-trip', () => {
  const single = normalizeGpx({ name: null, segments: [[point(0, 0, 125)]] });
  const restored = parseTwinFile(
    serializeTwinFile({ ...input, record: single }),
  );
  assert(
    restored.record.samples.length === 1 &&
      restored.record.durationSeconds === 0,
  );
});

test('Unknown identifying fields are removed from exported/imported files', () => {
  const withName = {
    ...input,
    name: 'private',
    record: { ...record, fileName: 'private.gpx' },
  };
  assert(!serializeTwinFile(withName).includes('private'));
  const restored = parseTwinFile(
    JSON.stringify({ ...JSON.parse(json), name: 'private' }),
  );
  assert(!('name' in restored));
});

test('Reject malformed JSON and unsupported versions', () => {
  try {
    parseTwinFile('{');
    throw new Error('Malformed input accepted');
  } catch (error) {
    assert(error instanceof TwinFileError);
  }
  rejects((value) => Object.assign(value, { version: 2 }));
});

test('Reject unknown character, invalid colour and unknown accessory', () => {
  rejects((value) => Object.assign(value, { characterId: '../unknown' }));
  rejects((value) => Object.assign(value.outfit, { top: 'url(bad)' }));
  rejects((value) => Object.assign(value, { accessory: 'unknown' }));
});

test('Reject invalid time, coordinates, speed, elevation and decreasing distance', () => {
  rejects((value) => Object.assign(value, { startMs: 0.5 }));
  rejects((value) => Object.assign(value.record, { durationSeconds: 0 }));
  rejects((value) => Object.assign(value.record.samples[0], { lng: 180 }));
  rejects((value) => Object.assign(value.record.samples[0], { lat: -91 }));
  rejects((value) => Object.assign(value.record.samples[0], { speed: -1 }));
  rejects((value) =>
    Object.assign(value.record.samples[0], { elevation: 'unknown' }),
  );
  rejects((value) =>
    Object.assign(value.record.samples[1], { distance: 1000 }),
  );
});

test('Reject invalid gap flags, gap speed and missing samples', () => {
  rejects((value) => Object.assign(value.record.samples[2], { gap: false }));
  rejects((value) => Object.assign(value.record.samples[3], { speed: 1 }));
  rejects((value) => value.record.samples.pop());
  rejects((value) =>
    Object.assign(value.record.samples[0], {
      gap: true,
      speed: 0,
      elevation: null,
    }),
  );
});

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failures}`;
document.body.dataset.testStatus = failures === 0 ? 'passed' : 'failed';
