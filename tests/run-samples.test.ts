import { parseGpx } from '../src/parse/gpx';

interface ExpectedInputPoint {
  elapsedSeconds: number;
  lat: number;
  lng: number;
  elevationMeters: number | null;
}

interface FixtureManifest {
  status: string;
  cases: {
    id: string;
    file: string;
    expectedInput: {
      startTimestampMs: number;
      durationSeconds: number;
      segments: ExpectedInputPoint[][];
    };
  }[];
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function readText(path: string): Promise<string> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Fixture HTTP ${response.status}: ${path}`);
  return response.text();
}

const lines: string[] = [];
let failed = 0;
try {
  const directory = '/samples/normalization/';
  const manifest = JSON.parse(
    await readText(`${directory}expectations.json`),
  ) as FixtureManifest;
  assert(
    manifest.status === 'partially-agreed',
    'Partial agreement label is missing',
  );
  assert(manifest.cases.length === 7, 'Expected seven input cases');
  for (const fixture of manifest.cases) {
    try {
      const parsed = parseGpx(await readText(`${directory}${fixture.file}`));
      const expected = fixture.expectedInput;
      assert(parsed.tracks.length === 1, 'Expected one track');
      const segments = parsed.tracks[0].segments;
      assert(
        segments.length === expected.segments.length,
        'Segment boundaries',
      );
      for (
        let segmentIndex = 0;
        segmentIndex < segments.length;
        segmentIndex++
      ) {
        const points = segments[segmentIndex];
        const expectedPoints = expected.segments[segmentIndex];
        assert(points.length === expectedPoints.length, 'Raw point count');
        for (let pointIndex = 0; pointIndex < points.length; pointIndex++) {
          const point = points[pointIndex];
          const target = expectedPoints[pointIndex];
          assert(point.lat === target.lat, 'Latitude');
          assert(point.lng === target.lng, 'Longitude');
          assert(point.elevationMeters === target.elevationMeters, 'Elevation');
          assert(
            point.timestampMs ===
              expected.startTimestampMs + target.elapsedSeconds * 1000,
            'Timestamp and original sample interval',
          );
        }
      }
      const lastSegment = segments[segments.length - 1];
      const last = lastSegment[lastSegment.length - 1];
      assert(
        (last.timestampMs - segments[0][0].timestampMs) / 1000 ===
          expected.durationSeconds,
        'Raw duration including fractional seconds',
      );
      lines.push(`PASS ${fixture.id}: raw GPX input matches expectedInput`);
    } catch (error) {
      failed++;
      lines.push(`FAIL ${fixture.id}: ${String(error)}`);
    }
  }
} catch (error) {
  failed++;
  lines.push(`FAIL manifest: ${String(error)}`);
}

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${lines.join('\n')}\nFAILED ${failed}\nCandidate normalization outputs were NOT tested.`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
