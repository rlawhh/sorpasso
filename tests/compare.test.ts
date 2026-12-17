import {
  compareArrivalTime,
  compareDistanceAtTime,
} from '../src/align/compareRuns';
import { normalizeGpx } from '../src/align/normalizeGpx';
import { runSections, speedAt } from '../src/twin/twinLayer';
import { openCompareScreen } from '../src/ui/compare/compareScreen';
import {
  formatClock,
  formatDay,
  formatDuration,
  type UploadedRecord,
} from '../src/ui/upload/records';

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

const DAY_MS = 86_400_000;
const NEWEST_MS = Date.UTC(2026, 0, 8, 22, 5);

/**
 * A made-up run heading east, one point a second, `step` degrees of longitude a second.
 * Seconds inside `gap` (exclusive) have no point, as when GPS was lost. Not anyone's real run.
 */
function madeUpRecord(
  id: string,
  startMs: number,
  seconds: number,
  step: number,
  gap?: [number, number],
): UploadedRecord {
  const points = [];
  for (let second = 0; second <= seconds; second++) {
    if (gap && second > gap[0] && second < gap[1]) continue;
    points.push({
      lat: 37.52,
      lng: 126.92 + second * step,
      timestampMs: startMs + second * 1000,
      elevationMeters: 10,
    });
  }
  return {
    id,
    fileName: `${id}.gpx`,
    startMs,
    endMs: startMs + seconds * 1000,
    segments: [points],
  };
}

const newest = madeUpRecord('newest', NEWEST_MS, 120, 0.00003);
const older = madeUpRecord('older', NEWEST_MS - 7 * DAY_MS, 90, 0.00004);
const oldest = madeUpRecord(
  'oldest',
  NEWEST_MS - 14 * DAY_MS,
  110,
  0.00003,
  [40, 80],
);

/** Opens the screen with the records in the order given, runs `check`, then closes it. */
async function withScreen(
  records: UploadedRecord[],
  check: (screen: ReturnType<typeof openCompareScreen>) => void | Promise<void>,
): Promise<void> {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openCompareScreen(root, records);
  try {
    await check(screen);
  } finally {
    screen.close();
    root.remove();
  }
}

const text = (element: Element | null) => element?.textContent ?? '(none)';
const panesOf = (element: HTMLElement) => [
  ...element.querySelectorAll<HTMLElement>('.cp-pane'),
];
/** The card value under the label `label` in `pane`. */
function value(pane: HTMLElement, label: string): string {
  const term = [...pane.querySelectorAll('dt')].find(
    (dt) => dt.textContent === label,
  );
  return text(term?.nextElementSibling ?? null);
}

await test('one pane per record, newest first as the base, whatever the order given', () =>
  withScreen([older, oldest, newest], ({ element }) => {
    const panes = panesOf(element);
    equal(panes.length, 3, 'panes');
    const titles = panes.map((pane) => text(pane.querySelector('h3')));
    for (const [i, record] of [newest, older, oldest].entries()) {
      assert(
        titles[i].includes(
          `${formatDay(record.startMs)} ${formatClock(record.startMs)}`,
        ),
        `pane ${i} title: ${titles[i]}`,
      );
    }
    equal(value(panes[0], '기준과 차이'), '기준', 'base difference');
    equal(value(panes[1], '기준과 차이'), '같음', 'other difference at 0:00');
    equal(value(panes[2], '기준과 차이'), '같음', 'other difference at 0:00');
  }));

await test('the clock runs to the end of the longest record', () =>
  withScreen([newest, older], ({ element, clock }) => {
    equal(text(element.querySelector('.td-time')), '0:00 / 2:00', 'time');
    equal(
      element.querySelector<HTMLInputElement>('.td-seek')?.max,
      '120',
      'max',
    );
    equal(clock.rate, 10, 'start rate');
  }));

await test('cards show where each run is at the playback second', () =>
  withScreen([newest, older], ({ element, clock }) => {
    clock.seek(60);
    const pane = panesOf(element)[1];
    const { durationSeconds, samples } = normalizeGpx({
      name: null,
      segments: older.segments,
    });
    const km = (metres: number) => (metres / 1000).toFixed(2);
    const total = samples[samples.length - 1].distance;
    const speed = speedAt(samples, runSections(samples), 60);
    equal(value(pane, '지금 거리'), `${km(samples[60].distance)} km`, 'now');
    equal(
      value(pane, '지금 페이스'),
      `${formatDuration((1000 / speed) * 1000)} /km`,
      'pace',
    );
    equal(
      value(pane, '그날 전체'),
      `${km(total)} km · ${formatDuration(durationSeconds * 1000)}`,
      'whole run',
    );
    equal(
      text(pane.querySelector('.cp-progress-text')),
      `${km(samples[60].distance)} / ${km(total)} km`,
      'progress',
    );
    equal(
      text(pane.querySelector('.cp-pct')),
      `${Math.round((samples[60].distance / total) * 100)}%`,
      'percent',
    );
  }));

const runOf = (record: UploadedRecord) =>
  normalizeGpx({ name: null, segments: record.segments });

await test('기준과 차이 shows metres ahead or behind and seconds faster or slower than the base', () => {
  const slower = madeUpRecord('slower', NEWEST_MS - 21 * DAY_MS, 120, 0.00002);
  return withScreen([newest, older, slower], ({ element, clock }) => {
    clock.seek(60);
    const base = runOf(newest);
    const panes = panesOf(element);
    // Time difference is taken at the distance both have already run.
    const shared = (run: ReturnType<typeof runOf>) =>
      Math.min(base.samples[60].distance, run.samples[60].distance);

    const faster = runOf(older);
    const ahead = compareDistanceAtTime(base, faster, 60)!;
    const quicker = compareArrivalTime(base, faster, shared(faster))!;
    assert(ahead > 0 && quicker < 0, `older runs faster: ${ahead}, ${quicker}`);
    equal(
      value(panes[1], '기준과 차이'),
      `${Math.round(ahead)}m 앞 · ${Math.round(-quicker)}초 빠름`,
      'faster record',
    );

    const slow = runOf(slower);
    const behind = compareDistanceAtTime(base, slow, 60)!;
    const later = compareArrivalTime(base, slow, shared(slow))!;
    assert(behind < 0 && later > 0, `slower runs slower: ${behind}, ${later}`);
    equal(
      value(panes[2], '기준과 차이'),
      `${Math.round(-behind)}m 뒤 · ${Math.round(later)}초 느림`,
      'slower record',
    );
  });
});

await test('기준과 차이 says 같음 for the same pace, and — once either record has ended', async () => {
  await withScreen([newest, oldest], ({ element, clock }) => {
    clock.seek(30);
    equal(value(panesOf(element)[1], '기준과 차이'), '같음', 'same pace');
  });
  await withScreen([newest, older], ({ element, clock }) => {
    clock.seek(100);
    equal(value(panesOf(element)[1], '기준과 차이'), '—', 'this record ended');
  });
  const shortBase = madeUpRecord('short', NEWEST_MS + DAY_MS, 60, 0.00003);
  await withScreen([shortBase, newest], ({ element, clock }) => {
    clock.seek(75);
    const pane = panesOf(element)[1];
    equal(pane.dataset.state, 'run', 'still running');
    equal(value(pane, '기준과 차이'), '—', 'the base ended');
  });
});

await test('during a GPS gap the pane says so and shows no pace', () =>
  withScreen([newest, oldest], ({ element, clock }) => {
    const pane = panesOf(element)[1];
    clock.seek(30);
    equal(pane.dataset.state, 'run', 'state before the gap');
    clock.seek(55);
    equal(pane.dataset.state, 'gap', 'state in the gap');
    equal(text(pane.querySelector('.cp-tag')), 'GPS 끊김', 'tag');
    equal(value(pane, '지금 페이스'), '—', 'pace');
  }));

await test('a record that ended waits at its end while longer ones go on', () =>
  withScreen([newest, older], ({ element, clock }) => {
    const pane = panesOf(element)[1];
    clock.seek(100);
    equal(pane.dataset.state, 'done', 'state');
    equal(text(pane.querySelector('.cp-tag')), '기록 끝', 'tag');
    equal(text(pane.querySelector('.cp-pct')), '100%', 'percent');
    equal(value(pane, '지금 페이스'), '—', 'pace');
    equal(panesOf(element)[0].dataset.state, 'run', 'longest still runs');
  }));

await test('at its end a record shows its whole distance and 100%, even ending part-way through a second or never moving', () => {
  // Ends at 9.5 s; and one that stands on one spot for 20 s.
  const partSecond = madeUpRecord(
    'part-second',
    NEWEST_MS - DAY_MS,
    9,
    0.00003,
  );
  const last = partSecond.segments[0][9];
  partSecond.segments[0].push({
    ...last,
    lng: last.lng + 0.000015,
    timestampMs: last.timestampMs + 500,
  });
  const standing = madeUpRecord('standing', NEWEST_MS - 2 * DAY_MS, 20, 0);
  return withScreen([newest, partSecond, standing], ({ element, clock }) => {
    const [, partPane, standingPane] = panesOf(element);
    clock.seek(9.75);
    equal(partPane.dataset.state, 'done', 'part-second state');
    const { samples } = normalizeGpx({
      name: null,
      segments: partSecond.segments,
    });
    const total = (samples[samples.length - 1].distance / 1000).toFixed(2);
    equal(value(partPane, '지금 거리'), `${total} km`, 'part-second now');
    equal(
      text(partPane.querySelector('.cp-pct')),
      '100%',
      'part-second percent',
    );
    clock.seek(30);
    equal(
      text(standingPane.querySelector('.cp-pct')),
      '100%',
      'standing percent',
    );
  });
});

await test('each pane draws its avatar on a canvas of its own', () =>
  withScreen([newest, older, oldest], ({ element }) => {
    for (const pane of panesOf(element)) {
      assert(pane.querySelector('canvas') !== null, 'canvas in pane');
    }
  }));

await test('closing removes the screen, stops playback and gives focus back', () => {
  const root = document.createElement('div');
  const opener = document.createElement('button');
  root.append(opener);
  document.body.append(root);
  opener.focus();
  let closed = 0;
  const screen = openCompareScreen(root, [newest, older], () => closed++);
  try {
    equal(
      document.activeElement,
      screen.element.querySelector('.td-play'),
      'focus after opening',
    );
    equal(opener.inert, true, 'behind is inert');
    screen.clock.play();
    screen.element.querySelector<HTMLButtonElement>('.td-back')!.click();
    equal(root.querySelector('.compare-screen'), null, 'screen left');
    equal(closed, 1, 'onClose calls');
    equal(screen.clock.playing, false, 'still playing');
    equal(document.activeElement, opener, 'focus after closing');
    equal(opener.inert, false, 'inert after closing');
  } finally {
    screen.close();
    root.remove();
  }
});

document.getElementById('results')!.textContent = [
  ...results,
  `TOTAL ${results.length}; FAILED ${failed}`,
].join('\n');
