import { openGroupScreen, spreadOut } from '../src/ui/versus/groupScreen';
import { openPairScreen, lastPassing } from '../src/ui/versus/pairScreen';
import {
  clockAt,
  finishedBefore,
  leadAt,
  metresAhead,
  metresAt,
  readVersus,
} from '../src/ui/versus/versusData';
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
  equal(Math.round(metresAhead(versus, 1, 360)), 83, 'that is 83 m');
  equal(finishedBefore(versus, 1), -30, 'and comes in 30 s later');
  equal(clockAt(versus, versus.total), 660, 'clock at the finish');
  equal(
    versus.splits.map((own) => own.map(({ pace }) => Math.round(pace))),
    [
      [360, 300],
      [330, 360],
    ],
    'paces',
  );
});

await test('after its finish a run goes on at its own average', () => {
  const { runs } = readVersus([today, lastWeek], 12, NOON);
  equal(Math.round(metresAt(runs[0], 660)), 2000, 'finish');
  equal(Math.round(metresAt(runs[0], 693)), 2100, '33 s later');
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
    equal(title(), '1월 20일이 30초 먼저 들어왔어요', 'result');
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
      /^1\.00 km, (5:59|6:00)$/.test(text(element.querySelector('.vs-sub'))),
      true,
      'distance and clock',
    );
    equal(text(element.querySelector('.vs-gap')), '83 m', 'gap');
    equal(
      [...element.querySelectorAll('.vs-win')].map(text),
      [`5'00"`, '11:00', `5'30"`],
      'what stands out',
    );
  }));

await test('different courses: the finishing times are not set against each other', () =>
  withScreen([today, madeUp(NOON - DAY, [400, 400, 400], 125.6)], (screen) => {
    const { element } = screen;
    equal(
      text(element.querySelector('.vs-title')),
      '1월 20일이 140초 앞서요',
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
      ['1월 13일83 m 앞', '1월 6일125 m 앞'],
      'lanes half way',
    );
    equal(element.querySelectorAll('.plot-line').length, 3, 'lines');
  } finally {
    close();
    root.remove();
  }
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
