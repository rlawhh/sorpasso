import {
  compareArrivalTime,
  compareDistanceAtTime,
} from '../src/align/compareRuns';
import { normalizeGpx } from '../src/align/normalizeGpx';
import { summarizeGpx } from '../src/align/summarizeGpx';
import { parseFit } from '../src/parse/fit';
import { parseGpx } from '../src/parse/gpx';
import {
  parseTwinFile,
  serializeTwinFile,
  type TwinFile,
} from '../src/parse/twinFile';
import { RunStorage, type StoredRun } from '../src/store/runStorage';

const DEMOS = [
  { name: 'my-run', seconds: 660, distanceAt300: 910 },
  { name: 'friend-a', seconds: 645, distanceAt300: 870 },
  { name: 'friend-b', seconds: 675, distanceAt300: 953.333 },
  { name: 'friend-c', seconds: 690, distanceAt300: 833.333 },
];
const LOOK = {
  characterId: 'female-a',
  outfit: { top: '#123456', bottom: '#654321', shoes: '#eeeeee' },
} as const;

const results: string[] = [];
let failed = 0;

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function near(
  actual: number | null,
  expected: number,
  message: string,
  tolerance = 0.001,
): void {
  assert(
    actual !== null && Math.abs(actual - expected) < tolerance,
    `${message}: expected ${expected}, got ${actual}`,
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
    failed++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

async function fixture(file: string): Promise<Response> {
  const response = await fetch(`/samples/demo/${file}`);
  if (!response.ok)
    throw new Error(`Missing demo fixture: ${file} (${response.status})`);
  return response;
}

function sameReplay(a: TwinFile['record'], b: TwinFile['record']): void {
  near(a.durationSeconds, b.durationSeconds, 'duration');
  assert(a.samples.length === b.samples.length, 'replay length differs');
  for (const [index, point] of a.samples.entries()) {
    const other = b.samples[index];
    near(point.lng, other.lng, 'longitude', 1e-7);
    near(point.lat, other.lat, 'latitude', 1e-7);
    near(point.distance, other.distance, 'distance');
    near(point.speed, other.speed, 'speed');
    assert(
      point.elevation === null
        ? other.elevation === null
        : other.elevation !== null &&
            Math.abs(point.elevation - other.elevation) < 0.001,
      'elevation differs',
    );
    assert(
      point.gap === other.gap && point.breakBefore === other.breakBefore,
      'GPS boundaries differ',
    );
  }
}

const demos = await Promise.all(
  DEMOS.map(async (demo) => {
    const gpx = parseGpx(await (await fixture(`${demo.name}.gpx`)).text());
    const fit = await parseFit(
      await (await fixture(`${demo.name}.fit`)).arrayBuffer(),
    );
    assert(
      gpx.tracks.length === 1 && fit.tracks.length === 1,
      `${demo.name}: expected one track in each format`,
    );
    const track = gpx.tracks[0];
    const fitTrack = fit.tracks[0];
    return {
      ...demo,
      track,
      fitTrack,
      playback: normalizeGpx(track),
      fitPlayback: normalizeGpx(fitTrack),
      summary: summarizeGpx(track),
      fitSummary: summarizeGpx(fitTrack),
    };
  }),
);

const [mine, ...friends] = demos;
const commonDistance = Math.min(
  ...demos.map(({ summary }) => summary.distanceMeters),
);

for (const demo of demos) {
  await test(`${demo.name}: GPX and FIT agree through parsing, summary and playback`, () => {
    const {
      track,
      fitTrack,
      summary,
      fitSummary,
      playback,
      fitPlayback,
      seconds,
    } = demo;
    assert(
      track.segments.length === 1 && fitTrack.segments.length === 1,
      'expected a single segment',
    );
    assert(
      track.segments[0].length === 201 && fitTrack.segments[0].length === 201,
      'expected 201 GPS points',
    );
    assert(
      track.segments[0].every(
        (point, index) =>
          point.timestampMs === fitTrack.segments[0][index].timestampMs,
      ),
      'timestamps differ',
    );
    near(summary.durationSeconds, seconds, 'expected elapsed time');
    near(summary.distanceMeters, 1999.981, 'expected course distance');
    near(summary.gpsGapSeconds, 0, 'no GPS gap');
    near(
      summary.averagePaceSecondsPerKm,
      (seconds * 1000) / 1999.981,
      'expected average pace',
    );
    near(
      fitSummary.durationSeconds,
      summary.durationSeconds,
      'FIT elapsed time',
    );
    near(fitSummary.distanceMeters, summary.distanceMeters, 'FIT distance');
    near(
      fitSummary.averagePaceSecondsPerKm,
      summary.averagePaceSecondsPerKm!,
      'FIT average pace',
    );
    assert(
      summary.splits.length === 2 && fitSummary.splits.length === 2,
      'expected two splits',
    );
    for (const [index, split] of summary.splits.entries()) {
      near(
        fitSummary.splits[index].distanceMeters,
        split.distanceMeters,
        'split distance',
      );
      near(
        fitSummary.splits[index].durationSeconds,
        split.durationSeconds,
        'split duration',
      );
      near(
        fitSummary.splits[index].paceSecondsPerKm,
        split.paceSecondsPerKm,
        'split pace',
      );
    }
    sameReplay(playback, fitPlayback);
  });
}

await test('Four personal runs compare at the same time and across shared distance', () => {
  const byArrival = demos.map((demo) => ({
    name: demo.name,
    seconds: compareArrivalTime(mine.playback, demo.playback, 1000),
  }));
  assert(
    byArrival.every(({ seconds }) => seconds !== null),
    'unknown 1 km arrival',
  );
  byArrival.sort((a, b) => a.seconds! - b.seconds!);
  assert(byArrival[0].name === 'friend-b', 'friend B should reach 1 km first');
  for (const reference of demos) {
    for (const other of demos) {
      near(
        compareArrivalTime(reference.playback, other.playback, commonDistance),
        other.seconds - reference.seconds,
        'expected finish time difference',
      );
      const delta = compareDistanceAtTime(
        reference.playback,
        other.playback,
        300,
      );
      assert(delta !== null, '300-second distance unavailable');
      // Expected distances from the 10 m fixture points, within geodesic rounding.
      near(
        delta,
        other.distanceAt300 - reference.distanceAt300,
        'expected distance difference',
        0.1,
      );
      near(
        compareDistanceAtTime(other.playback, reference.playback, 300),
        -delta!,
        'distance difference symmetry',
      );
      assert(
        compareDistanceAtTime(reference.playback, other.playback, 691) === null,
        'comparison after finish should be unavailable',
      );
    }
  }
});

const friendFiles = await Promise.all(
  friends.map(async ({ name }) => {
    const json = await (await fixture(`${name}.json`)).text();
    return { name, json, twin: parseTwinFile(json) };
  }),
);

await test('Own record exports and three received twins preserve playback and appearance', () => {
  const own = parseTwinFile(
    serializeTwinFile({ ...LOOK, record: mine.playback }),
  );
  sameReplay(own.record, mine.playback);
  assert(
    JSON.stringify(own.outfit) === JSON.stringify(LOOK.outfit),
    'own outfit differs',
  );
  for (const [index, file] of friendFiles.entries()) {
    sameReplay(file.twin.record, friends[index].playback);
    const roundTrip = parseTwinFile(serializeTwinFile(file.twin));
    assert(
      JSON.stringify(roundTrip) === JSON.stringify(file.twin),
      'received twin changed during export',
    );
  }
});

async function removeDatabase(name: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('Demo test database cleanup blocked'));
  });
}

await test('Save and restore all demo runs and received twins, preserving four-way finish order', async () => {
  const databaseName = `sorpasso-demo-test-${crypto.randomUUID()}`;
  try {
    const storage = new RunStorage(databaseName);
    for (const { name, track } of demos) {
      const record: StoredRun = {
        id: name,
        fileName: `${name}.gpx`,
        startMs: track.segments[0][0].timestampMs,
        endMs: track.segments.at(-1)!.at(-1)!.timestampMs,
        segments: track.segments,
      };
      await storage.saveRun(record);
    }
    for (const file of friendFiles)
      await storage.saveReceivedTwin(file.json, file.name);
    const duplicate = await storage.saveReceivedTwin(
      friendFiles[0].json,
      friendFiles[0].name,
    );
    const reopened = new RunStorage(databaseName);
    const records = await reopened.listRuns();
    assert(
      records.map(({ id }) => id).join(',') ===
        'my-run,friend-c,friend-b,friend-a',
      'personal record order differs',
    );
    for (const record of records) {
      const expected = demos.find(({ name }) => name === record.id)!;
      sameReplay(
        normalizeGpx({ name: record.fileName, segments: record.segments }),
        expected.playback,
      );
    }
    const received = await reopened.listReceivedTwins();
    assert(
      received.length === 3 && received.some(({ id }) => id === duplicate.id),
      'received twin duplication or loss',
    );
    for (const saved of received) {
      const expected = friendFiles.find(
        ({ name }) => name === saved.displayName,
      );
      assert(
        expected !== undefined &&
          JSON.stringify(saved.file) === JSON.stringify(expected.twin),
        'received twin changed during storage',
      );
    }
    const own = records.find(({ id }) => id === 'my-run')!;
    const ownPlayback = normalizeGpx({
      name: own.fileName,
      segments: own.segments,
    });
    const entrants = [
      { name: 'my-run', record: ownPlayback },
      ...received.map(({ displayName, file }) => ({
        name: displayName!,
        record: file.record,
      })),
    ];
    const shared = Math.min(
      ...entrants.map(({ record }) => record.samples.at(-1)!.distance),
    );
    const scores = entrants.map(({ name, record }) => ({
      name,
      difference: compareArrivalTime(ownPlayback, record, shared),
    }));
    assert(
      scores.every(({ difference }) => difference !== null),
      'unknown finish time',
    );
    scores.sort((a, b) => a.difference! - b.difference!);
    assert(
      scores.map(({ name }) => name).join(',') ===
        'friend-a,my-run,friend-b,friend-c',
      'unexpected four-person order',
    );
    for (const [index, expected] of [-15, 0, 15, 30].entries())
      near(scores[index].difference, expected, 'expected finish gap');
  } finally {
    await removeDatabase(databaseName);
  }
});

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
