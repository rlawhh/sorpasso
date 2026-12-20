import { FitBaseType, FitEncoder } from 'fit-file-parser/encoder';
import { createUploadPanel } from '../src/ui/upload/uploadPanel';
import type { UploadedRecord } from '../src/ui/upload/records';
import {
  formatClock,
  formatDay,
  formatDuration,
  formatLongDay,
  readRecordFiles,
  splitAtGaps,
} from '../src/ui/upload/records';
import { togglePick } from '../src/ui/upload/pick';
import { formatPace, runTotals } from '../src/ui/upload/totals';

const results: string[] = [];
let failed = 0;

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function equal<T>(actual: T, expected: T, what: string): void {
  assert(
    actual === expected,
    `${what}: expected ${String(expected)}, got ${String(actual)}`,
  );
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

/** Made-up points at 0,0. Not anyone's real run. */
function trackAt(lat: number, ...times: string[]): string {
  const points = times
    .map((time) => `<trkpt lat="${lat}" lon="0"><time>${time}</time></trkpt>`)
    .join('');
  return `<trk><trkseg>${points}</trkseg></trk>`;
}
const track = (...times: string[]): string => trackAt(0, ...times);

function gpxFile(name: string, ...tracks: string[]): File {
  const xml = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">${tracks.join('')}</gpx>`;
  return new File([xml], name);
}

const NONE = new Set<string>();
const RUN = track('2026-01-01T00:00:00Z', '2026-01-01T00:25:41Z');

await test('good gpx becomes one record', async () => {
  const { added, problems } = await readRecordFiles(
    [gpxFile('a.gpx', RUN)],
    NONE,
  );
  equal(added.length, 1, 'records');
  equal(added[0].startMs, Date.UTC(2026, 0, 1), 'startMs');
  equal(added[0].endMs - added[0].startMs, 1_541_000, 'duration');
  equal(added[0].fileName, 'a.gpx', 'fileName');
  equal(problems.length, 0, 'problems');
});

await test('two tracks become two records, newest first', async () => {
  const { added } = await readRecordFiles(
    [
      gpxFile(
        'two.gpx',
        track('2026-01-01T00:00:00Z', '2026-01-01T00:10:00Z'),
        track('2026-01-01T01:00:00Z', '2026-01-01T01:10:00Z'),
      ),
    ],
    NONE,
  );
  equal(added.length, 2, 'records');
  assert(added[0].startMs > added[1].startMs, 'newest first');
});

/** A made-up FIT activity: a point every second north along a line. Not anyone's real run. */
function fitFile(name: string, seconds: number): File {
  const encoder = new FitEncoder();
  const epoch = FitEncoder.toFitTimestamp(new Date(Date.UTC(2026, 0, 6)));
  const maker = FitEncoder.string('Made-up watch');
  encoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    {
      number: 8,
      size: maker.byteLength,
      baseType: FitBaseType.String,
      value: maker,
    },
  ]);
  const degrees = (value: number) => Math.round((value * 2 ** 31) / 180);
  for (let second = 0; second <= seconds; second++) {
    encoder.writeMessage(20, [
      {
        number: 253,
        size: 4,
        baseType: FitBaseType.Uint32,
        value: epoch + second,
      },
      {
        number: 0,
        size: 4,
        baseType: FitBaseType.Sint32,
        value: degrees(33 + second * 0.00003),
      },
      {
        number: 1,
        size: 4,
        baseType: FitBaseType.Sint32,
        value: degrees(125.5),
      },
    ]);
  }
  return new File([Uint8Array.from(encoder.close())], name);
}

await test('a FIT file becomes a record like a GPX one', async () => {
  const { added, problems } = await readRecordFiles(
    [fitFile('watch.FIT', 60)],
    NONE,
  );
  equal(problems.length, 0, 'problems');
  equal(added.length, 1, 'records');
  equal(added[0].fileName, 'watch.FIT', 'file name');
  equal(added[0].endMs - added[0].startMs, 60_000, 'a minute long');
  const { metres, pace } = runTotals(added[0]);
  assert(metres > 190 && metres < 210, `${metres} m`);
  assert(pace !== null && pace > 290 && pace < 310, `pace ${pace}`);
});

await test('a broken FIT file and a zip each say what is wrong', async () => {
  const { added, problems } = await readRecordFiles(
    [new File(['x'], 'run.FIT'), new File(['x'], 'export.Zip')],
    NONE,
  );
  equal(added.length, 0, 'records');
  assert(
    problems[0].message.length > 0 && !problems[0].message.includes('아직'),
    `fit message: ${problems[0].message}`,
  );
  equal(
    problems[1].message,
    'zip 파일은 풀어서 올려 주세요. Apple 건강은 apple_health_export/workout-routes 폴더 안의 GPX 파일이에요.',
    'zip message',
  );
});

await test('parser error message is shown with file name', async () => {
  const { problems } = await readRecordFiles(
    [new File(['<gpx'], 'bad.gpx')],
    NONE,
  );
  equal(problems.length, 1, 'problems');
  equal(problems[0].fileName, 'bad.gpx', 'fileName');
  equal(
    problems[0].message,
    'GPX XML이 손상되었거나 올바르지 않습니다.',
    'message',
  );
});

await test('good and bad in one batch', async () => {
  const { added, problems } = await readRecordFiles(
    [gpxFile('a.gpx', RUN), new File(['<gpx'], 'bad.gpx')],
    NONE,
  );
  equal(added.length, 1, 'records');
  equal(problems.length, 1, 'problems');
});

await test('the same record uploaded again is skipped', async () => {
  const twice = await readRecordFiles(
    [gpxFile('a.gpx', RUN), gpxFile('a copy.gpx', RUN)],
    NONE,
  );
  equal(twice.added.length, 1, 'records in one batch');
  equal(twice.problems[0].message, '이미 올린 기록이에요.', 'message');
  equal(twice.problems[0].fileName, 'a copy.gpx', 'fileName');

  const again = await readRecordFiles(
    [gpxFile('a.gpx', RUN)],
    new Set([twice.added[0].id]),
  );
  equal(again.added.length, 0, 'records already known');
});

await test('different records that start at the same time are both kept', async () => {
  const { added, problems } = await readRecordFiles(
    [
      gpxFile('a.gpx', RUN),
      gpxFile(
        'b.gpx',
        trackAt(1, '2026-01-01T00:00:00Z', '2026-01-01T00:25:41Z'),
      ),
    ],
    NONE,
  );
  equal(added.length, 2, 'records');
  equal(problems.length, 0, 'problems');
  assert(added[0].id !== added[1].id, 'different ids');
});

await test('records that differ only in the middle are both kept', async () => {
  // Same start and end time and spot, same number of points; only the middle point moved.
  const via = (lat: number) =>
    `<trk><trkseg>${[
      [0, '00:00:00'],
      [lat, '00:10:00'],
      [0, '00:25:41'],
    ]
      .map(
        ([pointLat, time]) =>
          `<trkpt lat="${pointLat}" lon="0"><time>2026-01-01T${time}Z</time></trkpt>`,
      )
      .join('')}</trkseg></trk>`;
  const { added, problems } = await readRecordFiles(
    [gpxFile('a.gpx', via(1)), gpxFile('b.gpx', via(2))],
    NONE,
  );
  equal(added.length, 2, 'records');
  equal(problems.length, 0, 'problems');
});

await test('single point track has zero duration', async () => {
  const { added } = await readRecordFiles(
    [gpxFile('one.gpx', track('2026-01-01T00:00:00Z'))],
    NONE,
  );
  equal(added[0].endMs, added[0].startMs, 'endMs');
  equal(formatDuration(0), '0:00', 'duration');
});

/** Hands files to the panel the way the file picker does. */
function choose(panel: HTMLElement, files: File[]): void {
  const input = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
}

/** Resolves once the panel has finished reading every file handed to it (its list stops being aria-busy). */
function whenRead(panel: HTMLElement): Promise<void> {
  const list = panel.querySelector('.up-list')!;
  const busy = (): boolean => list.getAttribute('aria-busy') === 'true';
  return new Promise((resolve) => {
    if (!busy()) return resolve();
    new MutationObserver((_, observer) => {
      if (busy()) return;
      observer.disconnect();
      resolve();
    }).observe(list, { attributes: true, attributeFilter: ['aria-busy'] });
  });
}

await test('overlapping uploads do not add a record twice', async () => {
  const panel = createUploadPanel();
  choose(panel, [gpxFile('a.gpx', RUN)]);
  choose(panel, [gpxFile('a again.gpx', RUN)]); // picked while the first is still being read
  await whenRead(panel);
  equal(panel.querySelectorAll('.up-row').length, 1, 'rows');
  equal(
    panel.querySelector('.up-problems')?.textContent,
    'a again.gpx: 이미 올린 기록이에요.',
    'problem',
  );
});

await test('problems are announced to screen readers', () => {
  const panel = createUploadPanel();
  equal(
    panel.querySelector('.up-problems')?.getAttribute('aria-live'),
    'polite',
    'aria-live',
  );
});

await test('formats', () => {
  const morning = new Date(2026, 11, 6, 7, 12).getTime();
  equal(formatDay(morning), '12월 6일', 'day');
  equal(formatLongDay(morning), '12월 6일 일요일', 'long day');
  equal(formatClock(morning), '오전 7:12', 'morning');
  equal(
    formatClock(new Date(2026, 11, 6, 12, 5).getTime()),
    '오후 12:05',
    'noon',
  );
  equal(formatDuration(1_541_000), '25:41', 'minutes');
  equal(formatDuration(3_725_000), '1:02:05', 'hours');
  equal(formatDuration(59_999), '0:59', 'floor');
});

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.join(',') === b.join(',');

await test('pick adds and removes', () => {
  assert(same(togglePick([], 'a'), ['a']), 'add');
  assert(same(togglePick(['a'], 'a'), []), 'remove');
});

await test('fifth pick is refused', () => {
  const full = ['a', 'b', 'c', 'd'];
  const after = togglePick(full, 'e');
  assert(same(after, full), `got ${after.join(',')}`);
  assert(after !== full, 'returns a copy');
});

await test('checkbox is named by its whole row', async () => {
  const panel = createUploadPanel();
  choose(panel, [gpxFile('a.gpx', RUN)]);
  await whenRead(panel);
  const box = panel.querySelector<HTMLInputElement>('label.up-row .up-box')!;
  equal(box.hasAttribute('aria-label'), false, 'aria-label hiding the row');
  assert(
    box.closest('label')?.textContent?.includes('a.gpx') ?? false,
    'row text names the checkbox',
  );
});

/** A made-up run north over the sea, one point a second at 1 km per 6 minutes. `lost` drops those seconds. */
function seaRun(name: string, seconds: number, day: number, lost = [0, 0]) {
  const points = Array.from({ length: seconds + 1 }, (_, second) => second)
    .filter((second) => second <= lost[0] || second >= lost[1])
    .map((second) => {
      const lat = 33 + ((second / 360) * 1000) / (6_371_000 * (Math.PI / 180));
      const time = new Date(Date.UTC(2026, 0, day, 0, 0, second)).toISOString();
      return `<trkpt lat="${lat}" lon="125.5"><time>${time}</time></trkpt>`;
    });
  return gpxFile(name, `<trk><trkseg>${points.join('')}</trkseg></trk>`);
}

await test('totals follow #21: a GPS gap counts in the time, not in the pace', async () => {
  const { added } = await readRecordFiles(
    [seaRun('whole.gpx', 720, 2), seaRun('gap.gpx', 720, 1, [300, 420])],
    NONE,
  );
  const [whole, gap] = added.map(runTotals);
  equal(Math.round(whole.metres), 2000, 'distance');
  equal(formatPace(whole.pace), `6'00"`, 'pace');
  equal(gap.seconds, 720, 'time with a gap');
  equal(formatPace(gap.pace), `6'00"`, 'pace with a gap');
  equal(formatPace(null), '–', 'no pace');
});

await test('a gap shorter than a second is left out of the pace exactly', async () => {
  // One point, then (in a new part of the track) 10 m in 0.2 s: 0.4 s in all, 0.2 s of them seen by GPS.
  const at = (ms: number, metres: number) =>
    `<trkpt lat="${33 + metres / (6_371_000 * (Math.PI / 180))}" lon="125.5"><time>${new Date(Date.UTC(2026, 0, 3, 0, 0, 0, ms)).toISOString()}</time></trkpt>`;
  const { added } = await readRecordFiles(
    [
      gpxFile(
        'short gap.gpx',
        `<trk><trkseg>${at(0, 0)}</trkseg><trkseg>${at(200, 0)}${at(400, 10)}</trkseg></trk>`,
      ),
    ],
    NONE,
  );
  const { metres, seconds, pace } = runTotals(added[0]);
  equal(Math.round(metres), 10, 'distance');
  equal(seconds, 0.4, 'time');
  equal(Math.round(pace ?? NaN), 20, 'pace');
});

await test('a row shows the day, distance, pace and time', async () => {
  const panel = createUploadPanel();
  choose(panel, [seaRun('a.gpx', 720, 2)]);
  await whenRead(panel);
  const cell = (name: string) => panel.querySelector(name)?.textContent;
  equal(cell('.up-main b'), '2026년 1월 2일 금요일', 'day');
  equal(cell('.up-distance'), '2.00 km', 'distance');
  equal(cell('.up-pace'), `6'00"`, 'pace');
  equal(cell('.up-time'), '12:00', 'time');
});

await test('a record that never moved cannot be compared, and the screen says why', async () => {
  const panel = createUploadPanel();
  document.body.append(panel);
  choose(panel, [
    seaRun('run.gpx', 60, 2),
    gpxFile('spot.gpx', track('2026-01-01T00:00:00Z')),
  ]);
  await whenRead(panel);
  const button = panel.querySelector<HTMLButtonElement>('.up-start')!;
  const [run, spot] = panel.querySelectorAll<HTMLInputElement>('.up-box');
  run.click();
  spot.click();
  equal(button.disabled, true, 'nothing to compare over 0 m');
  equal(
    panel.querySelector('.up-count')!.textContent,
    '움직인 거리가 없는 기록은 비교할 수 없어요.',
    'why',
  );
  spot.click();
  equal(button.disabled, false, 'the run alone is fine');
  panel.remove();
});

/** A stand-in for the browser's store that keeps records in a plain list. */
function memoryStore(failing = false) {
  const saved = new Map<string, UploadedRecord>();
  return {
    saved,
    listRuns: () => Promise.resolve([...saved.values()]),
    saveRun: (record: UploadedRecord) =>
      failing
        ? Promise.reject(new Error('no room'))
        : Promise.resolve(void saved.set(record.id, record)),
    deleteRun: (id: string) => Promise.resolve(void saved.delete(id)),
  };
}

await test('a record is kept: it is there when the screen opens again, until it is forgotten', async () => {
  const storage = memoryStore();
  const first = createUploadPanel({ storage });
  choose(first, [seaRun('a.gpx', 60, 2)]);
  await whenRead(first);
  equal(storage.saved.size, 1, 'saved');

  const again = createUploadPanel({ storage });
  await whenRead(again);
  equal(again.querySelectorAll('.up-row').length, 1, 'back again');
  // Throwing a record away takes two presses: the first only asks.
  const forget = again.querySelector<HTMLButtonElement>('.up-forget')!;
  forget.click();
  await whenRead(again);
  equal(again.querySelectorAll('.up-row').length, 1, 'one press: still there');
  // Both wordings are in the button from the start, one of them hidden, so the row does not shift when it asks.
  const said = () =>
    [...forget.children]
      .filter((label) => !label.hasAttribute('data-hidden'))
      .map((label) => label.textContent)
      .join(' | ');
  equal(said(), '한 번 더 누르면 지워요', 'it asks once more');
  equal(forget.children.length, 2, 'the other wording keeps its room');
  forget.click();
  await whenRead(again);
  equal(again.querySelectorAll('.up-row').length, 0, 'gone from the list');
  equal(storage.saved.size, 0, 'and from the store');
  const later = createUploadPanel({ storage });
  await whenRead(later);
  equal(later.querySelectorAll('.up-row').length, 0, 'and it stays gone');
});

await test('a record that cannot be deleted stays on the list, and the screen says so', async () => {
  const storage = memoryStore();
  const first = createUploadPanel({ storage });
  choose(first, [seaRun('a.gpx', 60, 2)]);
  await whenRead(first);
  const stubborn = {
    ...storage,
    deleteRun: () => Promise.reject(new Error('deletion denied')),
  };
  const panel = createUploadPanel({ storage: stubborn });
  document.body.append(panel);
  await whenRead(panel);
  panel.querySelector<HTMLInputElement>('.up-box')!.click();
  panel.querySelector<HTMLButtonElement>('.up-forget')!.click();
  panel.querySelector<HTMLButtonElement>('.up-forget')!.click();
  await whenRead(panel);
  equal(panel.querySelectorAll('.up-row').length, 1, 'still listed');
  equal(
    panel.querySelector<HTMLInputElement>('.up-box')!.checked,
    true,
    'still picked',
  );
  assert(
    panel
      .querySelector('.up-problems')!
      .textContent!.includes('지우지 못했어요'),
    'warning',
  );
  equal(storage.saved.size, 1, 'and still in the store');
  panel.remove();
});

await test('when a record cannot be kept it still shows, and the screen says so', async () => {
  const panel = createUploadPanel({ storage: memoryStore(true) });
  choose(panel, [seaRun('a.gpx', 60, 2)]);
  await whenRead(panel);
  equal(panel.querySelectorAll('.up-row').length, 1, 'shown');
  assert(
    panel
      .querySelector('.up-problems')!
      .textContent!.includes('저장하지 못했어요'),
    'warning',
  );
});

await test('the button says what the picks will do, and a fifth pick is off', async () => {
  let started: string[] = [];
  const panel = createUploadPanel({
    onStart: (records) =>
      (started = records.map((record) => formatDay(record.startMs))),
  });
  document.body.append(panel); // a checkbox off the page gives no change event
  choose(
    panel,
    [1, 2, 3, 4, 5].map((day) => seaRun(`${day}.gpx`, 60, day)),
  );
  await whenRead(panel);
  const button = panel.querySelector<HTMLButtonElement>('.up-start')!;
  const boxes = [...panel.querySelectorAll<HTMLInputElement>('.up-box')];
  equal(button.disabled, true, 'nothing picked');
  boxes[1].click();
  equal(button.textContent, '코스 보기', 'one');
  equal(button.disabled, false, 'one is enough');
  boxes[0].click();
  equal(button.textContent, '2개 비교하기', 'two');
  button.click();
  equal(started.join(), '1월 5일,1월 4일', 'picked, newest first');
  boxes[2].click();
  boxes[3].click();
  equal(button.textContent, '4개 비교하기', 'four');
  equal(boxes[4].disabled, true, 'fifth');
  panel.remove();
});

await test('date and file name stay readable on a 320 px phone', async () => {
  // A 320 px screen leaves the panel about 296 px wide.
  const panel = createUploadPanel();
  panel.style.width = '296px';
  document.body.append(panel);
  try {
    choose(panel, [gpxFile('a long file name.gpx', RUN)]);
    await whenRead(panel);
    const row = panel.querySelector<HTMLLabelElement>('label.up-row')!;
    const main = row.querySelector<HTMLElement>('.up-main')!;
    const readable = (when: string) =>
      assert(
        main.getBoundingClientRect().width >= 150,
        `${when}: date and file name get ${Math.round(main.getBoundingClientRect().width)} px`,
      );
    readable('before picking');
    row.click();
    readable('after picking');
  } finally {
    panel.remove();
  }
});

await test('the route is cut where GPS was lost for more than 10 s', async () => {
  // Made-up points; only the times matter. Same 10 s rule as the playback converter (#19).
  const at = (seconds: number) => ({
    lat: 0,
    lng: seconds,
    timestampMs: seconds * 1000,
    elevationMeters: null,
  });
  const parts = splitAtGaps([
    [at(0), at(2), at(25), at(27), at(37)],
    [at(100), at(101)],
  ]);
  equal(
    parts.map((part) => part.map((point) => point.lng).join(' ')).join(' | '),
    '0 2 | 25 27 37 | 100 101',
    'parts',
  );
});

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
