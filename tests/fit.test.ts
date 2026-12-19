import {
  FitBaseType,
  FitEncoder,
  type FitEncoderField,
} from 'fit-file-parser/encoder';
import { normalizeGpx } from '../src/align/normalizeGpx';
import { FitParseError, parseFit, type FitErrorCode } from '../src/parse/fit';

const results: string[] = [];
let failed = 0;
const START = Date.UTC(2026, 0, 1);
const FIT_EPOCH = FitEncoder.toFitTimestamp(new Date(START));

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

type Point = {
  time?: number;
  lat?: number;
  lng?: number;
  altitude?: number;
  enhanced?: number;
};

function field(
  number: number,
  size: number,
  baseType: FitBaseType,
  value: number,
): FitEncoderField {
  return { number, size, baseType, value };
}

function makeFit(points: Point[], fileType = 4, sessions = 0): ArrayBuffer {
  const encoder = new FitEncoder();
  const productName = FitEncoder.string('Synthetic watch');
  encoder.writeMessage(0, [
    field(0, 1, FitBaseType.Enum, fileType),
    {
      number: 8,
      size: productName.byteLength,
      baseType: FitBaseType.String,
      value: productName,
    },
  ]);
  for (const point of points) {
    const fields: FitEncoderField[] = [];
    if (point.time !== undefined)
      fields.push(field(253, 4, FitBaseType.Uint32, FIT_EPOCH + point.time));
    if (point.lat !== undefined)
      fields.push(
        field(
          0,
          4,
          FitBaseType.Sint32,
          Math.round((point.lat * 2 ** 31) / 180),
        ),
      );
    if (point.lng !== undefined)
      fields.push(
        field(
          1,
          4,
          FitBaseType.Sint32,
          Math.round((point.lng * 2 ** 31) / 180),
        ),
      );
    if (point.altitude !== undefined)
      fields.push(field(2, 2, FitBaseType.Uint16, (point.altitude + 500) * 5));
    if (point.enhanced !== undefined)
      fields.push(field(78, 4, FitBaseType.Uint32, (point.enhanced + 500) * 5));
    encoder.writeMessage(20, fields);
  }
  for (let i = 0; i < sessions; i++) {
    encoder.writeMessage(18, [
      field(253, 4, FitBaseType.Uint32, FIT_EPOCH + i + 1),
    ]);
  }
  return Uint8Array.from(encoder.close()).buffer;
}

async function expectError(
  bytes: ArrayBuffer,
  code: FitErrorCode,
): Promise<void> {
  try {
    await parseFit(bytes);
  } catch (error) {
    assert(
      error instanceof FitParseError && error.code === code,
      `expected ${code}, got ${String(error)}`,
    );
    return;
  }
  throw new Error(`expected ${code}, got success`);
}

await test('Read FIT File.arrayBuffer and convert coordinates, timestamp, enhanced altitude', async () => {
  const bytes = makeFit([
    { time: 0, lat: -12.3, lng: 45.6, altitude: 10, enhanced: 20 },
    { time: 2, lat: -12.2999, lng: 45.6 },
  ]);
  const file = new File([bytes], 'synthetic.fit');
  const { tracks } = await parseFit(await file.arrayBuffer());
  const points = tracks[0].segments[0];
  assert(points.length === 2, 'missing points');
  assert(
    Math.abs(points[0].lat + 12.3) < 1e-6 &&
      Math.abs(points[0].lng - 45.6) < 1e-6,
    'semicircle conversion',
  );
  assert(
    points[0].timestampMs === START && points[1].timestampMs === START + 2000,
    'UTC timestamp',
  );
  assert(
    points[0].elevationMeters === 20 && points[1].elevationMeters === null,
    'elevation',
  );
  const run = normalizeGpx(tracks[0]);
  assert(
    run.durationSeconds === 2 &&
      run.samples.length === 3 &&
      run.samples[2].distance > 10,
    'normalization',
  );
});

await test('Omit sensor-only points without breaking short GPS intervals', async () => {
  const { tracks } = await parseFit(
    makeFit([
      { time: 0 },
      { time: 1, lat: 0, lng: 0, altitude: -10 },
      { time: 2, lat: 0, lng: 0.0001 },
      { time: 3 },
      { time: 4, lat: 0, lng: 0.0002 },
      { time: 5, lat: 0, lng: 0.0003 },
      { time: 6 },
    ]),
  );
  const segments = tracks[0].segments;
  assert(
    segments.length === 1 && segments[0].length === 4,
    'sensor-only records broke the GPS track',
  );
  assert(segments[0][0].elevationMeters === -10, 'ordinary altitude');
  const run = normalizeGpx(tracks[0]);
  assert(
    run.durationSeconds === 4 && run.samples.every((sample) => !sample.gap),
    'a short interval was incorrectly marked as a gap',
  );
  assert(
    run.samples[4].distance > 30 && run.samples[4].distance < 35,
    'measured distance changed',
  );
});

await test('Long GPS intervals preserve a gap without adding the unseen distance', async () => {
  const { tracks } = await parseFit(
    makeFit([
      { time: 0, lat: 0, lng: 0 },
      { time: 1, lat: 0, lng: 0.0001 },
      { time: 5 },
      { time: 15, lat: 0, lng: 0.01 },
      { time: 16, lat: 0, lng: 0.0101 },
    ]),
  );
  const run = normalizeGpx(tracks[0]);
  assert(
    run.durationSeconds === 16 && run.samples[2].gap === true,
    'long gap was lost',
  );
  assert(
    run.samples[16].distance > 20 && run.samples[16].distance < 25,
    'distance jumped across gap',
  );
});

await test('Keep the first of consecutive duplicate timestamps', async () => {
  const { tracks } = await parseFit(
    makeFit([
      { time: 0, lat: 1, lng: 2 },
      { time: 0, lat: 3, lng: 4 },
      { time: 0 },
      { time: 0, lat: 5, lng: 6 },
      { time: 1, lat: 1, lng: 2.0001 },
    ]),
  );
  const points = tracks[0].segments[0];
  assert(
    points.length === 2 && Math.abs(points[0].lat - 1) < 1e-6,
    'first point not preserved',
  );
});

await test('A valid single point is retained', async () => {
  const { tracks } = await parseFit(makeFit([{ time: 0, lat: 0, lng: 0 }]));
  assert(
    normalizeGpx(tracks[0]).samples.length === 1,
    'single point not retained',
  );
});

await test('Reject empty, non-FIT, truncated, checksum-corrupted and trailing bytes', async () => {
  await expectError(new ArrayBuffer(0), 'EMPTY_INPUT');
  await expectError(new TextEncoder().encode('not fit').buffer, 'INVALID_FIT');
  const valid = makeFit([{ time: 0, lat: 0, lng: 0 }]);
  await expectError(valid.slice(0, -1), 'INVALID_FIT');
  const corrupt = new Uint8Array(valid.slice(0));
  corrupt[corrupt.length - 1] ^= 1;
  await expectError(corrupt.buffer, 'INVALID_FIT');
  const trailing = new Uint8Array(valid.byteLength + 1);
  trailing.set(new Uint8Array(valid));
  await expectError(trailing.buffer, 'INVALID_FIT');
});

await test('Reject GPS-less activities, non-activity files and multiple sessions', async () => {
  await expectError(makeFit([{ time: 0 }]), 'NO_GPS_POINTS');
  await expectError(
    makeFit([{ time: 0, lat: 1, lng: 2 }], 6),
    'UNSUPPORTED_ACTIVITY',
  );
  await expectError(
    makeFit([{ time: 0, lat: 1, lng: 2 }], 4, 2),
    'UNSUPPORTED_ACTIVITY',
  );
});

await test('Reject invalid GPS latitude and missing GPS point time', async () => {
  await expectError(
    makeFit([{ time: 0, lat: 100, lng: 0 }]),
    'INVALID_COORDINATE',
  );
  await expectError(makeFit([{ lat: 1, lng: 2 }]), 'INVALID_TIME');
});

await test('Reject reversed GPS time even when a sensor-only point is between them', async () => {
  await expectError(
    makeFit([
      { time: 1, lat: 0, lng: 0 },
      { time: 1 },
      { time: 0, lat: 0, lng: 0 },
    ]),
    'NON_INCREASING_TIME',
  );
});

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
