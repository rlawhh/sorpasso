import { normalizeGpx } from '../src/align/normalizeGpx';
import {
  parseTwinFile,
  serializeTwinFile,
  TwinFileError,
} from '../src/parse/twinFile';
import { RunStorage, type StoredRun } from '../src/store/runStorage';

const results: string[] = [];
let failed = 0;
const databaseName = `sorpasso-test-received-${crypto.randomUUID()}`;
const storage = new RunStorage(databaseName);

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

const personal: StoredRun = {
  id: 'own-run',
  fileName: 'synthetic.gpx',
  startMs: 0,
  endMs: 12500,
  segments: [
    [{ timestampMs: 0, lat: 0, lng: 125, elevationMeters: null }],
    [{ timestampMs: 12500, lat: 0.001, lng: 125, elevationMeters: 3 }],
  ],
  appearance: {
    characterId: 'male-a',
    outfit: { top: '#112233', bottom: '#222222', shoes: '#ffffff' },
  },
};
const record = normalizeGpx({ name: null, segments: personal.segments });
const twin = serializeTwinFile({
  record,
  characterId: 'female-a',
  outfit: { top: '#cc3300', bottom: '#111111', shoes: '#ffffff' },
  accessory: 'aid-glasses',
  startMs: 0,
});
const otherTwin = serializeTwinFile({
  record,
  characterId: 'male-g',
  outfit: { top: '#00cc33', bottom: '#111111', shoes: '#ffffff' },
});

let twinId = '';
let receivedAtMs = 0;

await test('Version 1 personal records survive the version 2 upgrade', async () => {
  const old = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('runs', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = old.transaction('runs', 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.objectStore('runs').put(personal);
    });
  } finally {
    old.close();
  }
  assert(
    (await storage.listReceivedTwins()).length === 0,
    'new store should be empty',
  );
  assert(
    JSON.stringify(await storage.getRun(personal.id)) ===
      JSON.stringify(personal),
    'personal record lost during upgrade',
  );
});

await test('Save validated twin and restore all replay/outfit fields with a new connection', async () => {
  const saved = await storage.saveReceivedTwin(twin, '친구 A');
  twinId = saved.id;
  receivedAtMs = saved.receivedAtMs;
  const restored = await new RunStorage(databaseName).getReceivedTwin(twinId);
  assert(restored?.displayName === '친구 A', 'local name not saved');
  assert(
    JSON.stringify(restored?.file) === JSON.stringify(parseTwinFile(twin)),
    'twin data changed',
  );
  assert(
    restored?.file.record.durationSeconds === 12.5 &&
      restored.file.record.samples.some((sample) => sample.gap),
    'gap or exact time lost',
  );
  assert(
    !('displayName' in restored!.file),
    'local name leaked into share file',
  );
});

await test('Reimporting equivalent JSON updates the label without adding a duplicate', async () => {
  const equivalent = JSON.stringify(
    { ...JSON.parse(twin), name: 'ignored' },
    null,
    2,
  );
  const again = await storage.saveReceivedTwin(equivalent, ' 친구 B ');
  assert(
    again.id === twinId && again.receivedAtMs === receivedAtMs,
    'duplicate identity changed',
  );
  assert(again.displayName === '친구 B', 'name not updated');
  assert(
    (await storage.listReceivedTwins()).length === 1,
    'duplicate inserted',
  );
  assert(
    (await storage.saveReceivedTwin(twin)).displayName === '친구 B',
    'omitted name removed the saved label',
  );
});

await test('Concurrent identical imports create one entry, different outfit creates a distinct one', async () => {
  const [first, second] = await Promise.all([
    storage.saveReceivedTwin(otherTwin, '친구 C'),
    new RunStorage(databaseName).saveReceivedTwin(otherTwin),
  ]);
  assert(
    first.id === second.id && first.id !== twinId,
    'incorrect content IDs',
  );
  const all = await storage.listReceivedTwins();
  assert(
    all.length === 2 && all[0].receivedAtMs >= all[1].receivedAtMs,
    'duplicate or order error',
  );
  assert(
    (await storage.getReceivedTwin(first.id))?.displayName === '친구 C',
    'concurrent import lost the label',
  );
});

await test('Invalid JSON and invalid twin fields are rejected before storage', async () => {
  for (const invalid of [
    '{',
    JSON.stringify({ ...JSON.parse(twin), version: 9 }),
    JSON.stringify({ ...JSON.parse(twin), characterId: 'unknown' }),
  ]) {
    try {
      await storage.saveReceivedTwin(invalid);
      throw new Error('invalid twin accepted');
    } catch (error) {
      assert(
        error instanceof TwinFileError,
        'invalid input did not use the parser error',
      );
    }
  }
  assert(
    (await storage.listReceivedTwins()).length === 2,
    'invalid file was stored',
  );
});

await test('Blank local name clears only the label; a re-export contains no local metadata', async () => {
  const saved = await storage.saveReceivedTwin(twin, ' ');
  assert(saved.displayName === undefined, 'blank label was retained');
  const reexported = serializeTwinFile(saved.file);
  assert(
    !('displayName' in JSON.parse(reexported)) &&
      !('receivedAtMs' in JSON.parse(reexported)),
    'local metadata exported',
  );
});

await test('Deleting a received twin leaves the personal record and other received file intact', async () => {
  await storage.deleteReceivedTwin(twinId);
  await storage.deleteReceivedTwin(twinId);
  assert(
    (await storage.getReceivedTwin(twinId)) === null,
    'deleted file restored',
  );
  assert(
    (await storage.listReceivedTwins()).length === 1,
    'wrong file deleted',
  );
  assert(
    JSON.stringify(await storage.getRun(personal.id)) ===
      JSON.stringify(personal),
    'personal run changed',
  );
});

await test('Remove only the isolated test database', () =>
  new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(databaseName);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('Test database cleanup blocked'));
  }));

const output = document.querySelector('#results');
if (!output) throw new Error('Missing test output');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
