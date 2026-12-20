import { openGroupScreen, spreadOut } from '../src/ui/versus/groupScreen';
import {
  brokenLine,
  carried,
  lastPassing,
  openPairScreen,
} from '../src/ui/versus/pairScreen';
import {
  aheadOnStage,
  clockAt,
  finishedBefore,
  leadAt,
  metresAhead,
  metresAt,
  readVersus,
} from '../src/ui/versus/versusData';
import { createMiniMap } from '../src/ui/versus/miniMap';
import { readRun } from '../src/ui/course/run';
import { gapTable } from '../src/ui/versus/splitTable';
import type { UploadedRecord } from '../src/ui/upload/records';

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

const METRES_PER_DEGREE = 6_371_000 * (Math.PI / 180);
const NOON = new Date(2026, 0, 20, 12).getTime();
const DAY = 86_400_000;

/** A made-up run north over the sea. `paces` are seconds per km, one for every km. Not anyone's real run. */
function madeUp(startMs: number, paces: number[], lng = 125.5): UploadedRecord {
  const points = [];
  let metres = 0;
  const ends = paces.map((_, i) =>
    paces.slice(0, i + 1).reduce((a, b) => a + b, 0),
  );
  for (let second = 0; second <= ends[ends.length - 1]; second++) {
    points.push({
      lat: 33 + metres / METRES_PER_DEGREE,
      lng,
      timestampMs: startMs + second * 1000,
      elevationMeters: null,
    });
    const km = ends.findIndex((end) => second < end);
    metres += 1000 / paces[Math.max(km, 0)];
  }
  return {
    id: `made-up-${startMs}-${lng}`,
    fileName: 'made-up.gpx',
    startMs,
    endMs: points[points.length - 1].timestampMs,
    segments: [points],
  };
}
const today = madeUp(NOON, [360, 300]);
const lastWeek = madeUp(NOON - 7 * DAY, [330, 360]);
const text = (element: Element | null) =>
  (element?.textContent ?? '(none)').replace(/\s+/g, ' ').trim();

await test('numbers: who is ahead by seconds and metres, and at the finish', () => {
  const versus = readVersus([lastWeek, today], 12, NOON);
  equal(versus.names, ['오늘', '1월 13일'], 'newest first');
  equal([versus.same, Math.round(versus.total)], [true, 2000], 'course');
  equal(Math.round(leadAt(versus, 1, 1000)!), 30, 'last week leads at 1 km');
  equal(Math.round(metresAhead(versus, 1, 360)!), 83, 'that is 83 m');
  equal(finishedBefore(versus, 1), -30, 'and comes in 30 s later');
  equal(clockAt(versus, versus.total), 660, 'clock at the finish');
  equal(
    Math.round(clockAt(versus, 1000)),
    330,
    'when the first one is at 1 km',
  );
  equal(
    versus.splits.map((own) => own.map(({ pace }) => Math.round(pace))),
    [
      [360, 300],
      [330, 360],
    ],
    'paces',
  );
});

await test('after its finish a run stays at its finish, and has nothing to compare', () => {
  const versus = readVersus([today, lastWeek], 12, NOON);
  equal(Math.round(metresAt(versus.runs[0], 660)), 2000, 'finish');
  equal(Math.round(metresAt(versus.runs[0], 693)), 2000, '33 s later');
  equal(metresAhead(versus, 1, 691), null, 'last week has ended by then');
});

/** A made-up run in parts: `[second, metres]` each, north over the sea. Between two parts GPS was lost. */
function inParts(
  startMs: number,
  ...parts: [number, number][][]
): UploadedRecord {
  const segments = parts.map((part) =>
    part.map(([second, metres]) => ({
      lat: 33 + metres / METRES_PER_DEGREE,
      lng: 125.5,
      timestampMs: startMs + second * 1000,
      elevationMeters: null,
    })),
  );
  return {
    id: `in-parts-${startMs}`,
    fileName: 'made-up.gpx',
    startMs,
    endMs: segments.at(-1)!.at(-1)!.timestampMs,
    segments,
  };
}
/** 100 m in 20 s, a point every second. */
const whole = inParts(
  NOON,
  Array.from({ length: 21 }, (_, second): [number, number] => [
    second,
    second * 5,
  ]),
);
/** The same 100 m, but GPS was lost from second 4 to second 16. */
const broken = inParts(
  NOON - DAY,
  [
    [0, 0],
    [4, 20],
  ],
  [
    [16, 80],
    [20, 100],
  ],
);

await test('where GPS was lost there is no number, only where each one was last seen', () => {
  // Distance only counts where GPS saw it: the broken run has 20 m before the gap and 20 m after it.
  const versus = readVersus([whole, broken], 12, NOON);
  equal(Math.round(versus.total), 40, 'what both have');
  equal(metresAhead(versus, 1, 10), null, 'in the gap');
  equal(Math.round(metresAt(versus.runs[1], 10)), 20, 'drawn where it was');
  equal(Math.round(metresAhead(versus, 1, 18)!), -60, 'after it');
  equal(metresAhead(versus, 1, 21), null, 'after the end');
});

await test('the table asks at the kilometre itself, not at the nearest point of the graph', () => {
  const steady = (startMs: number) =>
    inParts(
      startMs,
      Array.from({ length: 421 }, (_, second): [number, number] => [
        second,
        second * 5,
      ]),
    );
  const versus = readVersus([steady(NOON), steady(NOON - DAY)], 12, NOON);
  const lead = (metres: number) => leadAt(versus, 1, metres);
  const cells = () =>
    [
      ...gapTable(['어제'], [lead], versus.total).matchAll(/<td>(.*?)<\/td>/g),
    ].map(([, words]) => words);
  equal(cells(), ['같음', '같음', '같음'], '1 km, 2 km and the end');
  // Seen up to 998 m, and again from 1,000 m on.
  const { samples } = versus.runs[1].track;
  samples[199].distance = 998;
  samples[200].distance = 1000;
  samples[200].breakBefore = true;
  equal(lead(997.5) === null, false, 'known just before');
  equal(lead(1000), null, 'not known at 1 km');
  equal(cells(), ['GPS 끊김', '같음', '같음'], '1 km was not seen');
});

await test('the course on the comparison has a hole where GPS was lost, also in one colour', () => {
  const lines = (record: UploadedRecord) => {
    const run = readRun(record);
    const box = document.createElement('div');
    createMiniMap(
      box,
      run,
      run.points.map(() => '#888888'),
      [],
    );
    return [...box.querySelectorAll('path')]
      .map((path) => path.getAttribute('d')!)
      .join('');
  };
  equal(lines(whole).split('M').length - 1, 1, 'one line without a gap');
  // 100 m northwards drawn from 100 (the start) to 0: seen up to 20 m, and again from 80 m on.
  const seen = lines(broken)
    .split('M')
    .slice(1)
    .map((line) =>
      line.split('L').map((spot) => Math.round(Number(spot.split(' ')[1]))),
    );
  equal(seen.length, 2, 'two lines');
  equal(Math.min(...seen[0]) >= 70, true, `the first ends at 20 m: ${seen[0]}`);
  equal(Math.max(...seen[1]) <= 30, true, `then on from 80 m: ${seen[1]}`);
});

await test('a graph line stops where the lead is not known', () => {
  equal(
    brokenLine([[0, 0], [1, 1], null, [3, 3], [4, 4]]),
    'M0.0 0.0L1.0 1.0M3.0 3.0L4.0 4.0',
    'two pieces',
  );
  equal(
    carried([null, 1, null, -2]),
    [0, 1, 1, -2],
    'who led, for asking only',
  );
});

await test('the stage shows the moment the one in front is at a spot, so nobody has finished yet', () => {
  const versus = readVersus([lastWeek, today], 12, NOON);
  equal(Math.round(clockAt(versus, 1000)), 330, 'last week is at 1 km first');
  equal(Math.round(metresAhead(versus, 1, 330)!), 83, 'today is 83 m back');
  equal(clockAt(versus, versus.total), 660, 'the first one in ends it');
  equal(Math.round(metresAhead(versus, 1, 660)!), -83, 'last week 83 m back');
});

/** The same made-up run, with every GPS point off by about `metres`. The same jitter every time. */
function jittered(record: UploadedRecord, metres: number, seed: number) {
  let state = seed;
  const off = () => {
    state = (state * 16807) % 2147483647;
    return ((state / 2147483647) * 2 - 1) * metres;
  };
  return {
    ...record,
    segments: record.segments.map((points) =>
      points.map((point) => ({
        ...point,
        lat: point.lat + off() / METRES_PER_DEGREE,
        lng: point.lng + off() / METRES_PER_DEGREE,
      })),
    ),
  };
}

await test('GPS jitter does not shake the runners in a replay', () => {
  const versus = readVersus(
    [jittered(today, 4, 11), jittered(lastWeek, 4, 23)],
    12,
    NOON,
  );
  const { total } = versus;
  // The quick look: the whole course in 15 seconds, 60 pictures a second.
  const FRAMES = 900;
  const gaps = Array.from(
    { length: FRAMES + 1 },
    (_, k) => aheadOnStage(versus, (k / FRAMES) * total)[1],
  );
  const steps = gaps.slice(1).map((gap, k) => gap - gaps[k]);
  // Turning back from one picture to the next by 10 cm or more both ways is what is seen as trembling.
  const shakes = steps.filter(
    (step, k) =>
      k > 0 &&
      step * steps[k - 1] < 0 &&
      Math.min(Math.abs(step), Math.abs(steps[k - 1])) > 0.1,
  ).length;
  equal(shakes, 0, 'times they were thrown back');
  const hardest = Math.max(
    ...steps.slice(1).map((step, k) => Math.abs(step - steps[k])),
  );
  equal(hardest < 0.5, true, `no sudden step (${hardest.toFixed(2)} m)`);
});

await test('the picture still agrees with the numbers at the start, at the passing and at the finish', () => {
  for (const jitter of [0, 4]) {
    const versus = readVersus(
      [jittered(today, jitter, 11), jittered(lastWeek, jitter, 23)],
      12,
      NOON,
    );
    const { total } = versus;
    const drawn = (metres: number) => aheadOnStage(versus, metres)[1];
    const told = (metres: number) =>
      metresAhead(versus, 1, clockAt(versus, metres))!;
    equal(Math.abs(drawn(0)) < 0.01, true, 'one start line');
    equal(drawn(total).toFixed(3), told(total).toFixed(3), 'the finish');
    const leads = Array.from(
      { length: 201 },
      (_, k) => leadAt(versus, 1, (k / 200) * total) ?? 0,
    );
    const passing = lastPassing(leads)! * total;
    equal(
      Math.abs(drawn(passing)) < 5,
      true,
      `side by side where one passes: ${drawn(passing).toFixed(1)} m`,
    );
    for (let k = 0; k <= 100; k++) {
      const metres = (k / 100) * total;
      const off = Math.abs(drawn(metres) - told(metres));
      equal(off < 12, true, `${off.toFixed(1)} m off at ${metres.toFixed(0)}`);
    }
    // Scrubbing back to a moment shows it as it was.
    const once = drawn(total * 0.37);
    drawn(total * 0.9);
    equal(drawn(total * 0.37), once, 'the same moment, the same picture');
  }
});

await test('a longer course is cut into as many stretches as there is room for', () => {
  const long = [0, 1].map((i) =>
    madeUp(NOON - i * DAY, Array<number>(13).fill(300 + i)),
  );
  equal(readVersus(long, 12, NOON).every, 2, '13 km, 12 columns');
  equal(readVersus(long, 5, NOON).every, 5, '13 km, 5 columns');
  equal(readVersus(long, 5, NOON).splits[0].length, 3, '5, 10 and 3 km');
});

await test('two runs of one day are told apart by their time', () => {
  const early = madeUp(NOON - 4 * 3_600_000, [300, 300]);
  equal(
    readVersus([today, early], 12, NOON).names,
    ['오늘 오후 12:00', '오늘 오전 8:00'],
    'names',
  );
});

await test('where the winner took the lead for good', () => {
  equal(lastPassing([0, -1, -2, -1, 1, 2]), 0.8, 'once');
  equal(lastPassing([0, 1, -1, -1, 1, 2]), 0.8, 'the last time counts');
  equal(lastPassing([0, 1, 2, 3, 4, 5]), null, 'ahead all along');
  equal(lastPassing([0, 1, 1, 1, 1, 0]), null, 'level at the end');
});

async function withScreen(
  records: [UploadedRecord, UploadedRecord],
  check: (
    screen: ReturnType<typeof openPairScreen>,
    root: HTMLElement,
  ) => void | Promise<void>,
): Promise<void> {
  const root = document.createElement('div');
  root.innerHTML = '<button class="under">아래 화면</button>';
  document.body.append(root);
  root.querySelector('button')!.focus();
  const screen = openPairScreen(root, records);
  try {
    await check(screen, root);
  } finally {
    screen.close();
    root.remove();
  }
}
const press = (element: Element, key: string) =>
  element.dispatchEvent(new KeyboardEvent('keydown', { key }));

await test('the screen opens with the result, and the graph goes back along the course', () =>
  withScreen([lastWeek, today], async ({ element, ready }) => {
    await ready;
    const title = () => text(element.querySelector('.vs-title'));
    equal(title(), '나란히 달리고 있어요', 'at the start');
    press(element.querySelector('.plot')!, 'End');
    equal(title(), '1월 20일이 30초 먼저 들어왔어요', 'result');
    equal(element.classList.contains('vs-done'), true, 'over');
    // Level after the first kilometre's loss: the second one made up for it and won the race.
    equal(
      text(element.querySelector('.vs-sub')),
      '2 km 구간에서 가장 크게 벌렸어요, 1분',
      'where it was won',
    );
    equal(
      text(element.querySelector('.plot em')),
      '1.5 km에서 앞질렀어요',
      'passing',
    );
    const plot = element.querySelector('.plot')!;
    press(plot, 'Home');
    equal(title(), '나란히 달리고 있어요', 'start');
    for (let i = 0; i < 50; i++) press(plot, 'ArrowRight');
    equal(title(), '1월 13일이 30초 앞서요', 'half way');
    equal(
      /^1\.00 km, (5:29|5:30)$/.test(text(element.querySelector('.vs-sub'))),
      true,
      'distance and clock',
    );
    equal(text(element.querySelector('.vs-gap')), '83 m', 'gap');
    equal(
      [...element.querySelectorAll('.vs-win')].map(text),
      [`5'00"`, '11:00', `5'30"`],
      'what stands out',
    );
    // The graph's own numbers can be read as a table: seconds ahead at every kilometre and at the end.
    const rows = [...element.querySelectorAll('.plot-table tbody tr')].map(
      text,
    );
    equal(
      [rows[0], rows[rows.length - 1]],
      ['1 km30초 뒤', '끝30초 앞'],
      'the graph as a table',
    );
    // Pointing at the graph reads it there, value first, and moves nothing.
    const { left, width } = plot.getBoundingClientRect();
    plot.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerType: 'mouse',
        clientX: left + width / 2,
      }),
    );
    equal(
      text(element.querySelector('.plot-tip')),
      '30초1월 13일이 앞, 1.00 km',
      'what the pointer reads',
    );
    equal(title(), '1월 13일이 30초 앞서요', 'the title stays');
  }));

await test('different courses: the finishing times are not set against each other', () =>
  withScreen([today, madeUp(NOON - DAY, [400, 400, 400], 125.6)], (screen) => {
    const { element } = screen;
    equal(
      text(element.querySelector('.vs-title')),
      '1월 20일이 2분 20초 앞서요',
      'title',
    );
    equal(text(element).includes('같은 거리끼리 비교했어요'), true, 'note');
    equal(element.querySelector('.vs-map'), null, 'no shared map');
    equal(
      [...element.querySelectorAll('.vs-win')].map(text),
      [`6'00"`, `5'00"`],
      'only the paces',
    );
  }));

await test('in a GPS gap the screen shows a dash instead of a gap in metres', () =>
  withScreen([whole, broken], async ({ element, ready }) => {
    await ready;
    const plot = element.querySelector('.plot')!;
    const ruler = element.querySelector<HTMLElement>('.vs-gap')!;
    press(plot, 'Home');
    for (let i = 0; i < 25; i++) press(plot, 'ArrowRight');
    equal(
      [text(element.querySelector('.vs-title')), ruler.hidden],
      ['나란히 달리고 있어요', true],
      'side by side before the gap',
    );
    // 25 m: the whole run is there after 5 s, when the other one's GPS has been lost for a second.
    for (let i = 0; i < 38; i++) press(plot, 'ArrowRight');
    equal([text(ruler), ruler.hidden], ['—', false], 'no metres');
    equal(
      text(element.querySelectorAll('.vs-who')[1]).endsWith('GPS 끊김'),
      true,
      'whose GPS it was',
    );
    equal(
      text(element.querySelector('.vs-title')),
      '1월 20일이 12초 앞서요',
      'the time at that distance is known',
    );
  }));

await test('the runners come, play and stop, and closing gives the focus back', () =>
  withScreen([lastWeek, today], async ({ element, ready, close }, root) => {
    await ready;
    equal(element.classList.contains('vs-ready'), true, 'runners');
    const play = element.querySelector<HTMLElement>('.vs-play')!;
    play.click();
    equal(play.getAttribute('aria-label'), '멈추기', 'playing');
    await new Promise((done) => setTimeout(done, 400));
    play.click();
    equal(play.getAttribute('aria-label'), '이어서 달리기', 'stopped');
    const metres = Number(
      element.querySelector('.plot')!.getAttribute('aria-valuenow'),
    );
    equal(metres > 0 && metres < 1000, true, `moved ${metres} m`);
    close();
    equal(root.children.length, 1, 'gone');
    equal(
      document.activeElement === root.querySelector('.under'),
      true,
      'focus',
    );
  }));

await test('names at the ends of the lines never touch', () => {
  equal(spreadOut([50, 10, 52], 19, 104), [50, 10, 69], 'pushed down');
  equal(spreadOut([100, 98, 103], 19, 104), [85, 66, 104], 'kept inside');
});

await test('in a laptop window four lanes have room for their names', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const runs = [28, 21].map((days, i) =>
    madeUp(NOON - days * DAY, [310 + i * 20, 330]),
  );
  const { element, ready, close } = openGroupScreen(root, [
    ...runs,
    today,
    lastWeek,
  ]);
  try {
    await ready;
    press(element.querySelector('.plot')!, 'End');
    const boxes = [...element.querySelectorAll('.vs-lane')]
      .map((lane) => lane.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    equal(boxes.length, 4, 'lanes');
    equal(
      boxes.slice(1).every((box, i) => box.top >= boxes[i].bottom - 1),
      true,
      'no name lies on the one above it',
    );
  } finally {
    close();
    root.remove();
  }
});

await test('three runs: a lane each, set against the newest', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const older = madeUp(NOON - 14 * DAY, [320, 320]);
  const { element, ready, close } = openGroupScreen(root, [
    older,
    today,
    lastWeek,
  ]);
  try {
    await ready;
    press(element.querySelector('.plot')!, 'End');
    const title = () => text(element.querySelector('.vs-title'));
    const lanes = () => [...element.querySelectorAll('.vs-lane')].map(text);
    equal(title(), '1월 6일이 제일 빨랐어요', 'result');
    equal(
      text(element.querySelector('.vs-sub')).endsWith('1월 20일은 20초 뒤예요'),
      true,
      'how far behind',
    );
    equal(
      [lanes()[0], lanes()[2]],
      ['1월 20일기준', '1월 6일20초 먼저 도착'],
      'lanes at the finish',
    );
    const plot = element.querySelector('.plot')!;
    press(plot, 'Home');
    equal(title(), '다 같이 출발해요', 'start');
    for (let i = 0; i < 50; i++) press(plot, 'ArrowRight');
    equal(title(), '1월 6일이 제일 앞서요', 'half way');
    equal(
      lanes().slice(1),
      ['1월 13일81 m 앞', '1월 6일111 m 앞'],
      'lanes half way',
    );
    equal(element.querySelectorAll('.plot-line').length, 3, 'lines');
    equal(
      [...element.querySelectorAll('.vs-ends li')].map(text),
      ['1월 20일', '1월 13일', '1월 6일'],
      'a name at the end of every line',
    );
    equal(
      [...element.querySelectorAll('.plot-table thead th')].map(text),
      ['지점', '1월 13일', '1월 6일'],
      'the graph as a table, set against the newest',
    );
  } finally {
    close();
    root.remove();
  }
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
