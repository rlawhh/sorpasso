import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { JSDOM } from 'jsdom';
import 'fake-indexeddb/auto';
import { createServer } from 'vite';

const suites = ['gpx', 'run-samples', 'normalize-gpx', 'run-comparison'];
const upcomingSuites = [
  ['run-summary', 'src/align/summarizeGpx.ts'],
  ['fit', 'src/parse/fit.ts'],
  ['twin-file', 'src/parse/twinFile.ts'],
  ['run-storage', 'src/store/runStorage.ts'],
];

for (const [name, source] of upcomingSuites) {
  if (existsSync(source) || existsSync(`tests/${name}.test.ts`)) {
    suites.push(name);
  } else {
    console.log(`SKIP ${name}: feature not present`);
  }
}

const storageSource = existsSync('src/store/runStorage.ts')
  ? await readFile('src/store/runStorage.ts', 'utf8')
  : '';
if (
  storageSource.includes('saveReceivedTwin') ||
  existsSync('tests/received-twin-storage.test.ts')
) {
  suites.push('received-twin-storage');
} else {
  console.log('SKIP received-twin-storage: feature not present');
}
suites.push('demo-integration');

const dom = new JSDOM('<!doctype html><body></body>', {
  url: 'https://sorpasso.test/',
});
globalThis.window = dom.window;
for (const name of [
  'document',
  'DOMParser',
  'HTMLElement',
  'Element',
  'Event',
  'CustomEvent',
  'MouseEvent',
]) {
  globalThis[name] = dom.window[name];
}

// Existing data tests fetch only the public synthetic sample files.
const samplesRoot = path.resolve('public', 'samples');
globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input.url;
  const file = path.resolve('public', `.${url}`);
  if (
    !url.startsWith('/samples/') ||
    !file.startsWith(samplesRoot + path.sep)
  ) {
    throw new Error(`Unexpected test fixture: ${url}`);
  }
  try {
    return new Response(await readFile(file));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return new Response(null, { status: 404 });
  }
};

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, watch: null, ws: false },
  appType: 'custom',
});
let failedSuites = 0;
let passedCases = 0;
try {
  for (const name of suites) {
    document.body.innerHTML = '<pre id="results">RUNNING</pre>';
    delete document.body.dataset.testStatus;
    try {
      await server.ssrLoadModule(`/tests/${name}.test.ts`);
      const result = document.querySelector('#results')?.textContent ?? '';
      console.log(`\n${name}\n${result}`);
      const passes = (result.match(/^PASS /gm) ?? []).length;
      if (
        document.body.dataset.testStatus !== 'passed' ||
        /^FAIL /m.test(result) ||
        passes === 0
      ) {
        throw new Error('Suite did not report a successful test result');
      }
      passedCases += passes;
    } catch (error) {
      failedSuites++;
      console.error(`FAIL ${name}:`, error);
    }
  }
} finally {
  await server.close();
  dom.window.close();
}

console.log(
  `\n${suites.length - failedSuites}/${suites.length} suites passed; ${passedCases} cases passed`,
);
process.exitCode = failedSuites > 0 ? 1 : 0;
