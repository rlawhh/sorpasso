import { normalizeGpx } from '../src/align/normalizeGpx';
import {
  RunStorage,
  RunStorageError,
  type StoredRun,
} from '../src/store/runStorage';

const results: string[] = [];
let failed = 0;
const databaseName = `sorpasso-test-runs-${crypto.randomUUID()}`;
const storage = new RunStorage(databaseName);
const BASE_TIME = Date.UTC(2026, 0, 1);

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

function record(id: string, startMs = BASE_TIME): StoredRun {
  return {
    id,
    fileName: `${id}.gpx`,
    startMs,
    endMs: startMs + 12500,
    segments: [
      [
        { lat: 0, lng: 125, timestampMs: startMs, elevationMeters: null },
        {
          lat: 0.0001,
          lng: 125,
          timestampMs: startMs + 1000,
          elevationMeters: 3,
        },
      ],
      [
        {
          lat: 0.001,
          lng: 125,
          timestampMs: startMs + 12500,
          elevationMeters: 5,
        },
      ],
    ],
  };
}

function deleteTestDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('Test database cleanup blocked'));
  });
}

await test('A new database has no saved records', async () => {
  assert((await storage.listRuns()).length === 0, 'initial list is not empty');
  assert(
    (await storage.getRun('missing')) === null,
    'missing record should be null',
  );
});

await test('Save and reopen raw record without losing timestamps, elevation or gaps', async () => {
  const uploaded = record('first');
  await storage.saveRun(uploaded);
  const reopened = await new RunStorage(databaseName).getRun('first');
  assert(reopened !== null, 'saved record missing');
  assert(
    JSON.stringify(reopened) === JSON.stringify(uploaded),
    'record changed',
  );
  const normalized = normalizeGpx({ name: null, segments: reopened!.segments });
  assert(
    normalized.durationSeconds === 12.5 &&
      normalized.samples.some((sample) => sample.gap),
    'normalization changed',
  );
});

await test('Updating the same id replaces the stored record without duplicating it', async () => {
  const updated = { ...record('first'), fileName: 'renamed.gpx' };
  await storage.saveRun(updated);
  const records = await storage.listRuns();
  assert(
    records.length === 1 && records[0].fileName === 'renamed.gpx',
    'duplicate or stale record',
  );
});

await test('Optional appearance survives a new database connection', async () => {
  const dressed: StoredRun = {
    ...record('dressed', BASE_TIME + 1000),
    appearance: {
      characterId: 'female-a',
      outfit: { top: '#ff0044', bottom: '#222222', shoes: '#ffffff' },
      accessory: 'aid-glasses',
    },
  };
  await storage.saveRun(dressed);
  const restored = await new RunStorage(databaseName).getRun(dressed.id);
  assert(
    JSON.stringify(restored?.appearance) === JSON.stringify(dressed.appearance),
    'appearance changed',
  );
});

await test('Re-uploading a dressed record without appearance preserves its saved outfit', async () => {
  const before = await storage.getRun('dressed');
  await storage.saveRun({
    ...record('dressed', BASE_TIME + 1000),
    fileName: 'reuploaded.gpx',
  });
  const after = await storage.getRun('dressed');
  assert(after?.fileName === 'reuploaded.gpx', 'record update was lost');
  assert(
    JSON.stringify(after?.appearance) === JSON.stringify(before?.appearance),
    'saved outfit was lost',
  );
});

await test('Concurrent saves persist separate records and list is sorted newest first', async () => {
  const newer = record('newest', BASE_TIME + 3000);
  const sameTimeA = record('same-a', BASE_TIME + 2000);
  const sameTimeB = record('same-b', BASE_TIME + 2000);
  await Promise.all([
    storage.saveRun(newer),
    storage.saveRun(sameTimeB),
    new RunStorage(databaseName).saveRun(sameTimeA),
  ]);
  const ids = (await storage.listRuns()).map(({ id }) => id);
  assert(
    JSON.stringify(ids) ===
      JSON.stringify(['newest', 'same-a', 'same-b', 'dressed', 'first']),
    'missing record or wrong order',
  );
});

await test('IndexedDB keeps a copy independent of the in-memory objects', async () => {
  const original = record('snapshot');
  await storage.saveRun(original);
  original.segments[0][0].lat = 10;
  const first = await storage.getRun(original.id);
  assert(first?.segments[0][0].lat === 0, 'original mutation affected storage');
  first!.segments[0][0].lat = 20;
  const second = await storage.getRun(original.id);
  assert(
    second?.segments[0][0].lat === 0,
    'returned mutation affected storage',
  );
});

await test('A failed write does not persist an invalid or uncloneable record', async () => {
  for (const invalid of [
    record(''),
    { ...record('bad'), invalid: () => null },
  ]) {
    try {
      await storage.saveRun(invalid);
      throw new Error('invalid write accepted');
    } catch (error) {
      assert(error instanceof RunStorageError, 'write error was not handled');
    }
    assert(
      (await storage.getRun(invalid.id)) === null,
      'failed write left a record',
    );
  }
});

await test('Delete one record and retain all other records after reopening', async () => {
  const previousCount = (await storage.listRuns()).length;
  await storage.deleteRun('first');
  await storage.deleteRun('first');
  const reopened = new RunStorage(databaseName);
  assert(
    (await reopened.getRun('first')) === null,
    'deleted record still exists',
  );
  assert(
    (await reopened.listRuns()).length === previousCount - 1,
    'another record was deleted',
  );
  assert(
    (await reopened.getRun('dressed')) !== null,
    'unrelated record was lost',
  );
});

await test('Incompatible database version returns a readable error', async () => {
  const name = `${databaseName}-future`;
  const connection = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 2);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  connection.close();
  try {
    try {
      await new RunStorage(name).listRuns();
      throw new Error('incompatible version accepted');
    } catch (error) {
      assert(error instanceof RunStorageError, 'open error was not handled');
    }
  } finally {
    await deleteTestDatabase(name);
  }
});

await test('Remove only the isolated test database after all connections close', () =>
  deleteTestDatabase(databaseName));

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
