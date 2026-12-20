import {
  openCourseScreen,
  type CourseScreenOptions,
} from '../src/ui/course/courseScreen';
import { readRun, sameCourse } from '../src/ui/course/run';
import {
  colourOf,
  formatSlope,
  paceTint,
  slopeTint,
} from '../src/ui/course/tints';
import type { UploadedRecord } from '../src/ui/upload/records';
import { formatPace } from '../src/ui/upload/totals';

const results: string[] = [];
let failed = 0;

function equal(actual: unknown, expected: unknown, what: string): void {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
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

const START_MS = Date.UTC(2026, 0, 1, 22, 12);
const METRES_PER_DEGREE = 6_371_000 * (Math.PI / 180);

/**
 * A made-up run north over the sea: the first km at 5:00, the second at 6:00 and uphill, then 500 m at 5:00.
 * Not anyone's real run.
 */
function madeUpRecord(
  heightAt: (metres: number) => number | null,
  lostSeconds = 0,
  { daysAgo = 0, slower = 1, lng = 125.5 } = {},
): UploadedRecord {
  const startMs = START_MS - daysAgo * 86_400_000;
  const points = [];
  for (let second = 0; second <= 810; second++) {
    const metres =
      second <= 300
        ? second / 0.3
        : second <= 660
          ? 1000 + (second - 300) / 0.36
          : 2000 + (second - 660) / 0.3;
    points.push({
      lat: 33 + metres / METRES_PER_DEGREE,
      lng,
      timestampMs:
        startMs + (second * slower + (second > 100 ? lostSeconds : 0)) * 1000,
      elevationMeters: heightAt(metres),
    });
  }
  return {
    id: `made-up-${daysAgo}`,
    fileName: 'made-up.gpx',
    startMs,
    endMs: points[points.length - 1].timestampMs,
    segments: [points],
  };
}
const hill = (metres: number) =>
  10 + 40 * Math.min(Math.max((metres - 1000) / 1000, 0), 1);

async function withScreen(
  record: UploadedRecord,
  check: (
    screen: ReturnType<typeof openCourseScreen>,
    root: HTMLElement,
  ) => void | Promise<void>,
  options: CourseScreenOptions = {},
): Promise<void> {
  const root = document.createElement('div');
  root.innerHTML = '<button class="under">아래 화면</button>';
  document.body.append(root);
  root.querySelector('button')!.focus();
  const screen = openCourseScreen(root, record, options);
  try {
    await check(screen, root);
  } finally {
    screen.close();
    root.remove();
  }
}
const text = (element: Element | null) =>
  (element?.textContent ?? '(none)').replace(/\s+/g, ' ').trim();

await test('numbers: time, distance, pace, climb, km table and the slowest km', () =>
  withScreen(madeUpRecord(hill), async ({ element, ready }) => {
    await ready;
    const facts = [...element.querySelectorAll('.cs-facts dd')].map(text);
    equal(facts.slice(0, 3), ['13:30', '2.50 km', `5'24"`], 'facts');
    const climb = parseInt(facts[3]);
    if (climb < 38 || climb > 40) throw new Error(`climb ${facts[3]}`);
    const column = (selector: string) =>
      [...element.querySelectorAll(`.cs-splits tbody ${selector}`)].map(text);
    equal(column('th'), ['1 km', '2 km', '0.50 km'], 'km names');
    equal(column('.cs-pace'), [`5'00"`, `6'00"`, `5'00"`], 'km paces');
    equal(/^\+\d+ m$/.test(column('.cs-rise')[1]), true, 'height');
    const why = text(element.querySelector('.cs-why'));
    equal(
      /^2 km가 제일 느렸는데, \d+ m를 올라간 구간이에요\.$/.test(why),
      true,
      why,
    );
    equal(
      text(element.querySelector('.cs-height-from')),
      '높이는 기록 파일에 있는 값이에요.',
      'where heights come from',
    );
    equal(element.querySelector('.cs-compare'), null, 'nothing to compare');
  }));

await test('two minutes without GPS count in the time, not in the pace', () =>
  withScreen(madeUpRecord(hill, 120), ({ element }) => {
    const facts = [...element.querySelectorAll('.cs-facts dd')].map(text);
    equal([facts[0], facts[2]], ['15:30', `5'24"`], 'time and pace');
    const line = element.querySelector('.plot-line')!.getAttribute('d')!;
    equal(line.split('M').length - 1, 2, 'the graph has a hole');
  }));

await test('the same course is told from another one', () => {
  const run = (daysAgo: number, options = {}) =>
    readRun(madeUpRecord(hill, 0, { daysAgo, ...options }));
  equal(sameCourse(run(0), run(1, { slower: 1.2 })), true, 'slower day');
  equal(sameCourse(run(0), run(1, { lng: 125.5003 })), true, 'other pavement');
  equal(sameCourse(run(0), run(1, { lng: 125.52 })), false, 'elsewhere');
  const there = madeUpRecord(hill);
  const turned = { ...there, segments: [[...there.segments[0]].reverse()] };
  turned.segments = [
    turned.segments[0].map((point, i) => ({
      ...point,
      timestampMs: there.segments[0][i].timestampMs,
    })),
  ];
  equal(sameCourse(readRun(there), readRun(turned)), false, 'other way round');
});

await test('every km is set against the last time on the same course', () => {
  const today = madeUpRecord(hill);
  const elsewhere = madeUpRecord(hill, 0, { daysAgo: 2, lng: 125.52 });
  const lastTime = madeUpRecord(hill, 0, { daysAgo: 7, slower: 1.1 });
  const older = madeUpRecord(hill, 0, { daysAgo: 14, slower: 0.5 });
  let compared: string[] = [];
  return withScreen(
    today,
    ({ element }) => {
      equal(
        [...element.querySelectorAll('.cs-splits tbody td:last-child')].map(
          text,
        ),
        ['30초 빠름', '36초 빠름', '15초 빠름'],
        'changes',
      );
      element.querySelector<HTMLElement>('.cs-compare')!.click();
      equal(compared, [today.id, lastTime.id], 'compared');
    },
    {
      records: [today, elsewhere, lastTime, older],
      onCompare: (records) => (compared = records.map(({ id }) => id)),
    },
  );
});

// Needs the network: without heights in the file they come from the map.
await test('slope: off until heights are in, then the graph is the hill', () =>
  withScreen(
    madeUpRecord(() => null),
    async ({ element, ready }) => {
      const slope = element.querySelector<HTMLButtonElement>(
        '[data-tint="slope"]',
      )!;
      equal(slope.disabled, true, 'off at first');
      // Until the heights are in, their places say so; nothing is left blank to jump later.
      equal(
        [
          text(element.querySelector('.cs-rise')),
          text(element.querySelector('.cs-height-from')),
        ],
        ['–', '높이를 불러오는 중이에요.'],
        'waiting is said',
      );
      const scale = () => [...element.querySelectorAll('.plot-y')].map(text);
      equal(
        scale().map((words) => /^\d+'\d\d"( 이상)?$/.test(words)),
        [true, true],
        `the graph's scale in pace: ${scale().join(' / ')}`,
      );
      equal(scale()[1].endsWith('이상'), true, 'the slowest are cut off there');
      await ready;
      equal(slope.disabled, false, 'on after');
      equal(
        text(element.querySelector('.cs-height-from')),
        '높이는 지도의 땅 높이로 계산했어요.',
        'where heights come from',
      );
      const line = element.querySelector('.plot-line')!;
      const before = line.getAttribute('d');
      slope.click();
      equal(line.getAttribute('d') === before, false, 'redrawn');
      equal(
        scale().map((words) => /^\d+ m$/.test(words)),
        [true, true],
        `the scale in metres of height: ${scale().join(' / ')}`,
      );
      equal(slope.getAttribute('aria-pressed'), 'true', 'pressed');
    },
  ));

await test('arrow keys on the graph move the spot on the map', () =>
  withScreen(madeUpRecord(hill), async ({ element, ready }) => {
    await ready;
    const plot = element.querySelector<HTMLElement>('.plot')!;
    const spot = element.querySelector<HTMLElement>('.cs-spot')!;
    equal(spot.hidden, true, 'nothing shown at first');
    plot.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    equal(spot.hidden, false, 'spot');
    equal(plot.getAttribute('aria-valuenow'), '2500', 'metres');
    equal(
      text(element.querySelector('.cs-now')),
      `5'00", 평지 2.50 km`,
      'words',
    );
  }));

await test('closing gives the panel and its focus back', () => {
  const root = document.createElement('div');
  root.innerHTML = '<button class="under">아래 화면</button>';
  document.body.append(root);
  const under = root.querySelector<HTMLElement>('.under')!;
  under.focus();
  let closed = 0;
  const { element } = openCourseScreen(root, madeUpRecord(hill), {
    onClose: () => closed++,
  });
  element.querySelector<HTMLElement>('.cs-back')!.click();
  equal([closed, under.inert, root.children.length], [1, false, 1], 'state');
  equal(document.activeElement === under, true, 'focus');
  root.remove();
});

await test('buildings that arrive after the screen was closed cause no error', async () => {
  const errors: string[] = [];
  const listen = (event: PromiseRejectionEvent) =>
    errors.push(String(event.reason));
  window.addEventListener('unhandledrejection', listen);
  await withScreen(madeUpRecord(hill), async ({ course }) => {
    if (!course.map.loaded()) await course.map.once('load');
  });
  await new Promise((done) => setTimeout(done, 3000));
  window.removeEventListener('unhandledrejection', listen);
  equal(errors, [], 'errors');
});

await test('colours: the ends of the scale, flat in the middle, no numbers outside it', () => {
  const tint = slopeTint([-1, 0, 1]);
  equal(tint.range, [-3, 3], 'a flat course keeps a calm scale');
  equal(
    [-9, 0, 9].map((value) => colourOf(tint, value)),
    ['rgb(79,115,145)', 'rgb(211,216,215)', 'rgb(179,104,63)'],
    'slope colours',
  );
  const even = paceTint([300, 300]);
  equal(colourOf(even, -300).startsWith('rgb('), true, 'one pace all the way');
  equal([formatPace(299.6), formatPace(NaN)], [`5'00"`, '–'], 'pace text');
  equal(
    [1, 2, -4.6].map(formatSlope),
    ['평지', '오르막 2%', '내리막 5%'],
    'slope text',
  );
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
