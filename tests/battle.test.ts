import {
  cleanName,
  openBattleScreen,
  ranks,
} from '../src/ui/battle/battleScreen';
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
const text = (element: Element | null) =>
  (element?.textContent ?? '(none)').replace(/\s+/g, ' ').trim();
const press = (element: Element, key: string) =>
  element.dispatchEvent(new KeyboardEvent('keydown', { key }));

/** 660 s, 690 s and 640 s over the same 2 km. */
const ME = { name: '나', record: madeUp(NOON, [360, 300]) };
const MINSU = { name: '민수', record: madeUp(NOON - 7 * DAY, [330, 360]) };
const JIHO = { name: '지호', record: madeUp(NOON - 14 * DAY, [320, 320]) };

await test('ranks: the highest score is first, and a tie shares its place', () => {
  equal(ranks([5, 12, 12, -3]), [3, 1, 1, 4], 'ranks');
});

await test('a name is kept short and can never be markup', () => {
  equal(cleanName('  민수 ', 1), '민수', 'trimmed');
  equal(cleanName('<img src=x onerror="a()">', 1), 'img src=x', 'no markup');
  equal(cleanName('   ', 0), '나', 'mine, when empty');
  equal(cleanName('', 2), '친구 2', 'a friend, when empty');
});

async function withBattle(
  entries: Parameters<typeof openBattleScreen>[1],
  check: (screen: ReturnType<typeof openBattleScreen>) => void | Promise<void>,
): Promise<void> {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, entries);
  try {
    await check(screen);
  } finally {
    screen.close();
    root.remove();
  }
}

await test('three people: everyone keeps the order they came in, with a place', () =>
  withBattle([ME, MINSU, JIHO], async ({ element, ready }) => {
    await ready;
    equal(element.classList.contains('vs-ready'), true, 'characters came');
    const title = () => text(element.querySelector('.vs-title'));
    const lanes = () => [...element.querySelectorAll('.vs-lane')].map(text);
    equal(title(), '지호, 1등으로 들어왔어요', 'result');
    equal(
      lanes(),
      ['나2등 · 20초 뒤', '민수3등 · 50초 뒤', '지호1등'],
      'places at the finish',
    );
    const plot = element.querySelector('.plot')!;
    press(plot, 'Home');
    equal(title(), '다 같이 출발해요', 'start');
    equal(lanes(), ['나출발', '민수출발', '지호출발'], 'nobody leads yet');
    for (let i = 0; i < 50; i++) press(plot, 'ArrowRight');
    equal(title(), '지호, 1등으로 달리고 있어요', 'half way');
    equal(
      lanes(),
      ['나3등 · 125 m 뒤', '민수2등 · 42 m 뒤', '지호1등'],
      'places half way',
    );
    equal(text(element.querySelector('.vs-ahead')), '나보다 앞', 'graph');
    equal(element.querySelectorAll('.plot-line').length, 3, 'lines');
  }));

await test('two people on different courses race over the distance both ran', () =>
  withBattle(
    [ME, { name: '', record: madeUp(NOON - DAY, [400, 400, 400], 125.6) }],
    ({ element }) => {
      equal(
        text(element.querySelector('.vs-title')),
        '나, 2.00 km까지 1등이에요',
        'title',
      );
      equal(text(element).includes('같은 거리끼리 비교했어요'), true, 'note');
      equal(
        /^친구 12등 · \d+ m 뒤$/.test(
          text(element.querySelectorAll('.vs-lane')[1]),
        ),
        true,
        'the friend without a name',
      );
    },
  ));

await test('level runners share the first place', () =>
  withBattle([ME, { name: '쌍둥이', record: ME.record }], ({ element }) => {
    equal(
      text(element.querySelector('.vs-title')),
      '나·쌍둥이, 나란히 1등이에요',
      'title',
    );
  }));

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
