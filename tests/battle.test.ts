import {
  behindText,
  cleanName,
  holdPlaces,
  lookOf,
  openBattleScreen,
  raceOf,
  raceSeconds,
  ranks,
  standings,
  standingsOf,
} from '../src/ui/battle/battleScreen';
import { normalizeGpx } from '../src/align/normalizeGpx';
import { parseTwinFile, serializeTwinFile } from '../src/parse/twinFile';
import { createLineupPanel } from '../src/ui/battle/lineupPanel';
import {
  battleOf,
  forgetBattle,
  keepBattle,
  MOST_BATTLES,
  objectOf,
  readBattles,
  resultText,
  wordsOf,
} from '../src/ui/battle/battleHistory';
import { makePicture } from '../src/ui/battle/shareResult';
import {
  createTwinPanel,
  openTwinExport,
  twinFileOf,
} from '../src/ui/battle/twinExport';
import { readRun, trackRun } from '../src/ui/course/run';
import { LONGEST_WAIT_S, planFinish } from '../src/ui/versus/playback';
import { secondsAt, setAgainst } from '../src/ui/versus/versusData';
import type { Entrant } from '../src/ui/battle/battleScreen';
import type { ReceivedTwin } from '../src/store/runStorage';
import type { UploadedRecord } from '../src/ui/upload/records';

/** These tests run where the app itself keeps its battles: what was there is put back at the end. */
const BATTLES_KEY = 'sorpasso.battles';
const battlesBefore = localStorage.getItem(BATTLES_KEY);
localStorage.removeItem(BATTLES_KEY);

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
  equal(ranks([0, 0.8]), [2, 1], 'less than a second apart is not a tie');
  equal(ranks([3, null, 7]), [2, 0, 1], 'no place without a number');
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
    press(element.querySelector('.plot')!, 'End');
    equal(title(), '지호, 1등으로 들어왔어요', 'result');
    equal(
      lanes(),
      ['나2등, 20초 뒤', '민수3등, 50초 뒤', '지호1등'],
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
      ['나3등, 111 m 뒤', '민수2등, 30 m 뒤', '지호1등'],
      'places half way',
    );
    equal(text(element.querySelector('.vs-ahead')), '나보다 앞', 'graph');
    equal(element.querySelectorAll('.plot-line').length, 3, 'lines');
  }));

await test('the board lists everyone by place, and follows the race', () =>
  withBattle([ME, MINSU, JIHO], async ({ element, ready }) => {
    await ready;
    press(element.querySelector('.plot')!, 'End');
    // The rows keep the order people were entered in; each is moved down to where it stands.
    const down = ({ style }: HTMLElement) =>
      Number(/translateY\((\d+)px\)/.exec(style.transform)?.[1] ?? NaN);
    const board = () =>
      [...element.querySelectorAll<HTMLElement>('.bt-board li')]
        .sort((a, b) => down(a) - down(b))
        .map(text);
    equal(
      board(),
      ['1지호도착', '2나20초 뒤', '3민수50초 뒤'],
      'at the finish',
    );
    const plot = element.querySelector('.plot')!;
    press(plot, 'Home');
    equal(board(), ['–나출발', '–민수출발', '–지호출발'], 'at the start');
    for (let i = 0; i < 50; i++) press(plot, 'ArrowRight');
    equal(board(), ['1지호선두', '2민수30 m 뒤', '3나111 m 뒤'], 'half way');
  }));

/** Long enough for a battle played at test speed (see `quick`) to do its next thing. */
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Waits for something to be there, and fails when it does not come. */
async function until(there: () => boolean, what: string): Promise<void> {
  for (let k = 0; k < 400 && !there(); k++) await wait(20);
  equal(there(), true, what);
}
/** A battle that counts and runs fast, so a test can watch all of it. */
const quick = { seconds: 0.3, beat: 30 };

await test('a battle is a game: it opens at the start line and counts down', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, [ME, MINSU, JIHO], { beat: 5000 });
  try {
    await screen.ready;
    equal(
      text(screen.element.querySelector('.vs-title')),
      '다 같이 출발해요',
      'everyone stands at the start',
    );
    equal(text(screen.element.querySelector('.bt-count')), '3', 'the count');
    equal(
      text(screen.element.querySelector('.bt-me')),
      '3명 중–등',
      'no place yet',
    );
    equal(
      screen.element.querySelectorAll('.bt-way .bt-pin').length,
      3,
      'everyone has a pin on the way',
    );
    press(screen.element.querySelector('.plot')!, 'Tab');
    equal(
      text(screen.element.querySelector('.bt-count')),
      '3',
      'passing the graph with Tab leaves the count alone',
    );
    // Taking the race in hand calls the count off.
    press(screen.element.querySelector('.plot')!, 'End');
    equal(text(screen.element.querySelector('.bt-count')), '', 'no count');
    equal(
      text(screen.element.querySelector('.bt-me')),
      '3명 중2등',
      'my place',
    );
    const pins = [
      ...screen.element.querySelectorAll<HTMLElement>('.bt-way .bt-pin'),
    ].map(({ style }) => parseFloat(style.left));
    equal(pins, [100, 100, 100], 'put at the end by hand, everyone is in');
  } finally {
    screen.close();
    root.remove();
  }
});

await test('the race runs after the count, and at the finish the ceremony comes by itself', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, [ME, MINSU, JIHO], quick);
  try {
    await screen.ready;
    equal(screen.element.querySelector('.podium-screen'), null, 'not yet');
    await until(
      () => screen.element.querySelector('.podium-screen') !== null,
      'the ceremony opened without being asked',
    );
    const podium = screen.element.querySelector('.podium-screen');
    equal(text(podium!.querySelector('h1')), '지호 우승', 'the winner');
    // Another go: the ceremony leaves, and the count starts again at the start line.
    podium!.querySelector<HTMLButtonElement>('.pd-again')!.click();
    equal(screen.element.querySelector('.podium-screen'), null, 'it left');
    equal(
      text(screen.element.querySelector('.vs-title')),
      '다 같이 출발해요',
      'back at the start',
    );
    equal(text(screen.element.querySelector('.bt-count')), '3', 'counting');
  } finally {
    screen.close();
    root.remove();
  }
});

await test('asking for the result during the finish brings one ceremony, not two', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, [ME, MINSU, JIHO], {
    seconds: 0.2,
    beat: 150,
  });
  try {
    await screen.ready;
    const said = () => text(screen.element.querySelector('.bt-count'));
    await until(() => said() === '지호도착!', 'the first one in is named');
    equal(
      screen.element.querySelector('.podium-screen'),
      null,
      'the others are still running',
    );
    await until(() => said() === '경기 끝', 'over once everyone is in');
    screen.element.querySelector<HTMLButtonElement>('.vs-after')!.click();
    await wait(150 * 2 + 150);
    equal(
      screen.element.querySelectorAll('.podium-screen').length,
      1,
      'the one that was asked for',
    );
  } finally {
    screen.close();
    root.remove();
  }
});

await test('pressing play during the count means go: the count is called off', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, [ME, MINSU], { beat: 5000 });
  try {
    await screen.ready;
    equal(text(screen.element.querySelector('.bt-count')), '3', 'counting');
    screen.element.querySelector<HTMLButtonElement>('.vs-play')!.click();
    equal(text(screen.element.querySelector('.bt-count')), '', 'no count');
    // Escape leaves the battle, as it leaves any screen laid over another.
    screen.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    equal(root.querySelector('.versus-screen'), null, 'closed');
  } finally {
    screen.close();
    root.remove();
  }
});

await test('places that flip back within a moment are not taken up; ones that stand are', () => {
  let now = 0;
  const hold = holdPlaces(400, () => now);
  equal(hold([1, 2], false), [1, 2], 'the first order is taken at once');
  now = 100;
  equal(hold([2, 1], false), [1, 2], 'a new order waits');
  now = 300;
  equal(hold([1, 2], false), [1, 2], 'and is dropped when it flips back');
  now = 400;
  equal(hold([2, 1], false), [1, 2], 'it starts waiting anew');
  now = 900;
  equal(hold([2, 1], false), [2, 1], 'once it has stood, it counts');
  equal(hold([1, 2], true), [1, 2], 'a jump made by hand counts at once');
});

await test('far behind is said in kilometres', () => {
  equal(behindText(1234, false), '1.2 km 뒤', 'a kilometre and more');
  equal(behindText(999, false), '999 m 뒤', 'less than that');
});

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
        text(element.querySelectorAll('.vs-lane')[1]),
        '친구 12등, 2분 20초 뒤',
        'the friend without a name, by the time to that distance',
      );
    },
  ));

/** A made-up 50 m along a line that ends between two seconds. Not anyone's real run. */
function sprint(startMs: number, seconds: number): UploadedRecord {
  const spots: [number, number][] = [
    [0, 0],
    [5, 25],
    [seconds, 50],
  ];
  const points = spots.map(([second, metres]) => ({
    lat: 33 + metres / METRES_PER_DEGREE,
    lng: 125.5,
    timestampMs: startMs + second * 1000,
    elevationMeters: null,
  }));
  return {
    id: `sprint-${startMs}`,
    fileName: 'made-up.gpx',
    startMs,
    endMs: points[2].timestampMs,
    segments: [points],
  };
}

await test('finishing less than a second apart is first and second, not a tie', () =>
  withBattle(
    [
      { name: '느린', record: sprint(NOON, 10.9) },
      { name: '빠른', record: sprint(NOON - DAY, 10.1) },
    ],
    ({ element }) => {
      equal(
        text(element.querySelector('.vs-title')),
        '빠른, 1등으로 들어왔어요',
        'title',
      );
      equal(
        [...element.querySelectorAll('.vs-lane')].map(text),
        ['느린2등, 0.8초 뒤', '빠른1등'],
        'places',
      );
    },
  ));

await test('level runners share the first place', () =>
  withBattle([ME, { name: '쌍둥이', record: ME.record }], ({ element }) => {
    equal(
      text(element.querySelector('.vs-title')),
      '나, 쌍둥이 나란히 1등이에요',
      'title',
    );
  }));

await test('the graph only names a side somebody is on', () =>
  withBattle(
    [ME, { name: '느림보', record: madeUp(NOON - DAY, [400, 400]) }],
    ({ element }) => {
      const [ahead, behind] = [
        ...element.querySelectorAll<HTMLElement>('.vs-ahead'),
      ];
      equal([ahead.hidden, behind.hidden], [true, false], 'nobody is ahead');
    },
  ));

/** A made-up GPX file: a point every 5 seconds along a line, on day `hour` of January. Not anyone's real run. */
function gpxFile(name: string, hour: number): File {
  const points = [0, 1, 2, 3]
    .map(
      (i) =>
        `<trkpt lat="${33 + i * 0.0001}" lon="125.5"><time>2026-01-0${hour}T00:00:${String(i * 5).padStart(2, '0')}Z</time></trkpt>`,
    )
    .join('');
  return new File(
    [
      `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>${points}</trkseg></trk></gpx>`,
    ],
    name,
  );
}

/** Hands files to the panel the way the file picker does, and waits until they are read. */
async function choose(panel: HTMLElement, files: File[]): Promise<void> {
  const input = panel.querySelector<HTMLInputElement>('input[type="file"]')!;
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
  const list = panel.querySelector('.lu-list')!;
  while (list.getAttribute('aria-busy') === 'true') {
    await new Promise((done) => setTimeout(done, 10));
  }
}

await test('the line-up: two people are needed, names can be typed, and one can leave', async () => {
  let started: Entrant[] = [];
  const panel = createLineupPanel({
    onStart: (entrants) => (started = entrants),
  });
  document.body.append(panel);
  try {
    const start = panel.querySelector<HTMLButtonElement>('.up-start')!;
    const names = () => [
      ...panel.querySelectorAll<HTMLInputElement>('.lu-name'),
    ];
    await choose(panel, [gpxFile('mine.gpx', 1)]);
    equal([names().length, start.disabled], [1, true], 'alone');
    equal(names()[0].placeholder, '나', 'the first is me');
    await choose(panel, [gpxFile('friend.gpx', 2)]);
    equal([names().length, start.disabled], [2, false], 'two');
    equal(names()[1].placeholder, '친구 1', 'then a friend');
    names()[1].value = '민수';
    names()[1].dispatchEvent(new Event('input'));
    start.click();
    equal(
      started.map(({ name, record }) => [name, record.fileName]),
      [
        ['', 'mine.gpx'],
        ['민수', 'friend.gpx'],
      ],
      'who starts',
    );
    panel.querySelector<HTMLButtonElement>('.lu-row .lu-leave')!.click();
    equal([names().length, start.disabled], [1, true], 'one left');
    equal([names()[0].value, names()[0].placeholder], ['민수', '나'], 'kept');
  } finally {
    panel.remove();
  }
});

await test('with nobody there the line-up says how to begin; more people come in by the sheet', async () => {
  const record = JIHO.record;
  const own = { ...record, id: 'own', fileName: 'own.gpx' };
  const panel = createLineupPanel({
    storage: {
      listReceivedTwins: () => Promise.resolve([]),
      saveReceivedTwin: () => Promise.reject(new Error('not asked for')),
      deleteReceivedTwin: () => Promise.resolve(),
      listRuns: () => Promise.resolve([own]),
    },
  });
  document.body.append(panel);
  const seen = () =>
    [...panel.querySelectorAll<HTMLElement>('.lu-acts button')]
      .filter((button) => !button.hidden && !button.matches('.lu-older'))
      .map(text);
  const sheet = panel.querySelector<HTMLDialogElement>('.lu-give')!;
  const open = () =>
    panel.querySelector<HTMLButtonElement>('.lu-more')!.click();
  try {
    await new Promise((done) => setTimeout(done, 30));
    equal(
      seen(),
      ['기록 파일 올리기', '내 기록에서 넣기'],
      'the two ways to put somebody in',
    );
    open();
    equal(sheet.open, true, 'my own records');
    sheet.querySelector<HTMLButtonElement>('.lu-mine .lu-join')!.click();
    await choose(panel, [new File(['nothing'], 'broken.gpx')]);
    equal(seen(), ['대결 시작', '사람 넣기'], 'one is in');
    equal(
      [sheet.open, panel.querySelector('.lu-words .up-problems li') !== null],
      [false, true],
      'what went wrong with a file is said on the screen itself',
    );
    open();
    await choose(
      panel,
      [1, 2, 3].map((hour) => gpxFile(`run-${hour}.gpx`, hour)),
    );
    equal(sheet.open, false, 'nobody else fits');
    equal(
      panel.querySelector<HTMLButtonElement>('.lu-more')!.disabled,
      true,
      'four are in',
    );
  } finally {
    panel.remove();
  }
});

await test('someone whose record never moved cannot start, and the line-up says why', async () => {
  const panel = createLineupPanel();
  const spot = new File(
    [
      '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg><trkpt lat="33" lon="125.5"><time>2026-01-09T00:00:00Z</time></trkpt></trkseg></trk></gpx>',
    ],
    'spot.gpx',
  );
  await choose(panel, [gpxFile('mine.gpx', 1), spot]);
  const start = panel.querySelector<HTMLButtonElement>('.up-start')!;
  equal(start.disabled, true, 'two people, one of them 0 m');
  equal(
    text(panel.querySelector('.lu-standing')),
    '움직인 거리가 없는 기록은 겨룰 수 없어요. 빼 주세요.',
    'why',
  );
  panel.querySelectorAll<HTMLButtonElement>('.lu-leave')[1].click();
  await choose(panel, [gpxFile('friend.gpx', 2)]);
  equal(start.disabled, false, 'two who ran');
});

await test('the line-up takes four people and says so for a fifth', async () => {
  const panel = createLineupPanel();
  await choose(
    panel,
    [1, 2, 3, 4, 5].map((hour) => gpxFile(`run-${hour}.gpx`, hour)),
  );
  equal(panel.querySelectorAll('.lu-row').length, 4, 'rows');
  equal(
    text(panel.querySelector('.up-problems')).includes('네 명까지'),
    true,
    'why the fifth is missing',
  );
  await choose(panel, [gpxFile('run-1 again.gpx', 1)]);
  equal(
    text(panel.querySelector('.up-problems')).includes('이미 올린'),
    true,
    'the same run twice',
  );
});

/** A made-up friend's twin file: 2 km in 640 s, as a girl in a green top with glasses. */
const FRIEND_TWIN = serializeTwinFile({
  record: normalizeGpx({ name: null, segments: JIHO.record.segments }),
  characterId: 'female-c',
  outfit: { top: '#2f7d5b', bottom: '#222222', shoes: '#eeeeee' },
  accessory: 'aid-glasses',
});

await test('a twin file from a friend joins the line-up and runs in the race', async () => {
  let started: Entrant[] = [];
  const panel = createLineupPanel({
    onStart: (entrants) => (started = entrants),
  });
  await choose(panel, [
    gpxFile('mine.gpx', 1),
    new File([FRIEND_TWIN], 'friend.json'),
  ]);
  const rows = [...panel.querySelectorAll('.lu-row')].map(text);
  equal(rows.length, 2, 'rows');
  equal(rows[1].includes('분신 파일'), true, 'said to be a twin file');
  equal(rows[1].includes('2.00 km'), true, 'its distance');
  panel.querySelector<HTMLButtonElement>('.up-start')!.click();
  equal('twin' in started[1], true, 'the twin goes on to the race');

  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, [ME, started[1]]);
  try {
    await screen.ready;
    press(screen.element.querySelector('.plot')!, 'End');
    equal(
      text(screen.element.querySelector('.vs-title')),
      '친구 1, 1등으로 들어왔어요',
      'the twin is 20 s faster than me',
    );
    equal(
      [...screen.element.querySelectorAll('.vs-lane')].map(text),
      ['나2등, 20초 뒤', '친구 11등'],
      'places',
    );
    equal(
      [
        ...screen.element.querySelectorAll<HTMLElement>('.vs-table tbody th i'),
      ].map((dot) => dot.style.background),
      ['rgb(201, 42, 23)', 'rgb(47, 125, 91)'],
      "my lane colour, and the colour of the twin's own shirt",
    );
  } finally {
    screen.close();
    root.remove();
  }
});

await test('a twin wears what its file says, anyone else the colour of their lane', () => {
  equal(
    lookOf(
      { name: '', twin: parseTwinFile(FRIEND_TWIN), fileName: 'f.json' },
      2,
    ),
    {
      character: 'female-c',
      shirt: '#2f7d5b',
      bottom: '#222222',
      shoes: '#eeeeee',
      accessory: 'aid-glasses',
    },
    'from the file',
  );
  equal(
    lookOf(MINSU, 1),
    { character: 'female-a', shirt: '#3980ae' },
    'by the lane',
  );
});

/** A stand-in for the browser's store of received twins: the file's own text is its id. */
function memoryTwins() {
  const kept = new Map<string, ReceivedTwin>();
  return {
    kept,
    listReceivedTwins: () => Promise.resolve([...kept.values()]),
    saveReceivedTwin: (json: string, displayName?: string) => {
      const file = parseTwinFile(json);
      const id = JSON.stringify(file);
      const before = kept.get(id);
      const saved: ReceivedTwin = {
        id,
        file,
        receivedAtMs: before?.receivedAtMs ?? 1,
        displayName:
          displayName === undefined
            ? before?.displayName
            : displayName.trim() || undefined,
      };
      kept.set(id, saved);
      return Promise.resolve(saved);
    },
    deleteReceivedTwin: (id: string) => Promise.resolve(void kept.delete(id)),
  };
}
/** Lets what a click started (a save, a load) finish. */
const settle = () => new Promise((done) => setTimeout(done, 30));

await test("a friend's twin is kept: next time it is there to put in again, with its name", async () => {
  const storage = memoryTwins();
  const first = createLineupPanel({ storage });
  await choose(first, [
    gpxFile('mine.gpx', 1),
    new File([FRIEND_TWIN], 'friend.json'),
  ]);
  equal(storage.kept.size, 1, 'kept when it came in');
  const name = first.querySelectorAll<HTMLInputElement>('.lu-name')[1];
  name.value = '지호';
  name.dispatchEvent(new Event('input'));
  name.dispatchEvent(new Event('change'));
  await settle();
  equal([...storage.kept.values()][0].displayName, '지호', 'with its name');

  const again = createLineupPanel({ storage });
  await choose(again, [gpxFile('mine.gpx', 1)]);
  const kept = () => [...again.querySelectorAll('.lu-kept li')];
  equal(kept().map(text).length, 1, 'offered again');
  equal(text(kept()[0]).startsWith('지호'), true, 'by name');
  kept()[0].querySelector<HTMLButtonElement>('.lu-join')!.click();
  await settle();
  equal(
    [...again.querySelectorAll<HTMLInputElement>('.lu-name')].map(
      (input) => input.value,
    ),
    ['', '지호'],
    'in the line-up, named',
  );
  equal(kept().length, 0, 'and no longer offered');
});

await test('the same twin cannot stand in the line-up twice', async () => {
  const panel = createLineupPanel({ storage: memoryTwins() });
  await choose(panel, [
    gpxFile('mine.gpx', 1),
    new File([FRIEND_TWIN], 'friend.json'),
    new File([FRIEND_TWIN], 'friend copy.json'),
  ]);
  equal(panel.querySelectorAll('.lu-row').length, 2, 'rows');
  equal(
    text(panel.querySelector('.up-problems')),
    'friend copy.json: 이미 넣은 분신이에요.',
    'why',
  );
  const bare = createLineupPanel();
  await choose(bare, [
    new File([FRIEND_TWIN], 'a.json'),
    new File([FRIEND_TWIN], 'b.json'),
  ]);
  equal(bare.querySelectorAll('.lu-row').length, 1, 'also without a store');
});

await test('a kept twin can be thrown away', async () => {
  const storage = memoryTwins();
  await storage.saveReceivedTwin(FRIEND_TWIN, '지호');
  const panel = createLineupPanel({ storage });
  await choose(panel, []);
  await settle();
  // Throwing a twin away takes two presses, like a record: the first only asks.
  const forget = panel.querySelector<HTMLButtonElement>('.lu-kept .lu-forget')!;
  forget.click();
  await settle();
  equal(panel.querySelectorAll('.lu-kept li').length, 1, 'one press: kept');
  equal(storage.kept.size, 1, 'and still in the store');
  forget.click();
  await settle();
  equal(panel.querySelectorAll('.lu-kept li').length, 0, 'not offered');
  equal(storage.kept.size, 0, 'gone from the store');
});

await test('a twin that stood still at its finish keeps that time in its pace', () => {
  // 100 m in 40 s, then 20 s on the spot: 60 s in all. A stop counts, so that is 10:00 per km, not 6:40.
  const samples = Array.from({ length: 61 }, (_, second) => {
    const distance = Math.min(second, 40) * 2.5;
    return {
      lat: 33 + distance / METRES_PER_DEGREE,
      lng: 125.5,
      speed: second > 0 && second <= 40 ? 2.5 : 0,
      distance,
      elevation: null,
    };
  });
  const twin = parseTwinFile(
    serializeTwinFile({
      record: { durationSeconds: 60, samples },
      characterId: 'male-a',
      outfit: { top: '#111111', bottom: '#222222', shoes: '#333333' },
    }),
  );
  const run = trackRun(twin.record);
  equal(
    [Math.round(run.metres), run.seconds, Math.round(run.pace ?? NaN)],
    [100, 60, 600],
    'distance, time, pace',
  );
  equal(
    Math.round(run.splits[run.splits.length - 1].pace),
    600,
    'last stretch',
  );
  // The stop is in the pace, not in when the runner got there: 95 m was reached after 38 s, the finish after 40 s.
  equal(run.points[run.points.length - 1].seconds, 40, 'reached the finish');
  equal(Math.round(secondsAt(run, 95)), 38, 'reached 95 m');
});

await test('a kept twin that cannot be deleted stays offered, and the line-up says so', async () => {
  const storage = memoryTwins();
  await storage.saveReceivedTwin(FRIEND_TWIN, '지호');
  const panel = createLineupPanel({
    storage: {
      ...storage,
      deleteReceivedTwin: () => Promise.reject(new Error('deletion denied')),
    },
  });
  await choose(panel, []);
  await settle();
  const forget = panel.querySelector<HTMLButtonElement>('.lu-kept .lu-forget')!;
  forget.click();
  forget.click();
  await settle();
  equal(panel.querySelectorAll('.lu-kept li').length, 1, 'still offered');
  equal(
    text(panel.querySelector('.up-problems')).includes('지우지 못했어요'),
    true,
    'warning',
  );
});

await test('a kept twin put in while the same file is still being saved stands there once', async () => {
  const storage = memoryTwins();
  await storage.saveReceivedTwin(FRIEND_TWIN, '지호');
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const panel = createLineupPanel({
    storage: {
      ...storage,
      saveReceivedTwin: async (json: string, name?: string) => {
        await held;
        return storage.saveReceivedTwin(json, name);
      },
    },
  });
  await choose(panel, []);
  await settle();
  const uploading = choose(panel, [new File([FRIEND_TWIN], 'again.json')]);
  await settle();
  panel.querySelector<HTMLButtonElement>('.lu-kept .lu-join')?.click();
  release();
  await uploading;
  await settle();
  equal(panel.querySelectorAll('.lu-row').length, 1, 'one row');
  equal(storage.kept.size, 1, 'one in the store');
});

await test('a new name that cannot be saved says so, and the store keeps the old one', async () => {
  const storage = memoryTwins();
  await storage.saveReceivedTwin(FRIEND_TWIN, 'Before');
  const panel = createLineupPanel({
    storage: {
      ...storage,
      saveReceivedTwin: (json: string, name?: string) =>
        name === 'After'
          ? Promise.reject(new Error('rename denied'))
          : storage.saveReceivedTwin(json, name),
    },
  });
  await choose(panel, []);
  await settle();
  panel.querySelector<HTMLButtonElement>('.lu-kept .lu-join')!.click();
  await settle();
  const name = panel.querySelector<HTMLInputElement>('.lu-name')!;
  name.value = 'After';
  name.dispatchEvent(new Event('input'));
  name.dispatchEvent(new Event('change'));
  await settle();
  equal(
    text(panel.querySelector('.up-problems')).includes(
      '이름을 저장하지 못했어요',
    ),
    true,
    'says so',
  );
  equal([...storage.kept.values()][0].displayName, 'Before', 'old name kept');
});

await test('a file that is not a twin file says what is wrong', async () => {
  const panel = createLineupPanel();
  await choose(panel, [new File(['{"version":2}'], 'old.json')]);
  equal(panel.querySelectorAll('.lu-row').length, 0, 'rows');
  equal(
    text(panel.querySelector('.up-problems')).startsWith('old.json: '),
    true,
    'why',
  );
});

await test('my run becomes a twin file a friend can read: the run, a character and colours, nothing else', () => {
  const run = readRun(ME.record);
  const file = parseTwinFile(
    twinFileOf(run, { character: 'male-b', shirt: '#123456' }),
  );
  equal(
    [file.characterId, file.outfit.top, file.record.durationSeconds],
    ['male-b', '#123456', 660],
    'what was chosen, and the run',
  );
  equal(file.record.samples.length, run.track.samples.length, 'every second');
  equal(
    Object.keys(file).sort(),
    ['characterId', 'outfit', 'record', 'version'],
    'no name, no date',
  );
});

await test('the twin file takes the trousers and shoes I choose too', async () => {
  const run = readRun(ME.record);
  const { outfit } = parseTwinFile(
    twinFileOf(run, {
      character: 'male-b',
      shirt: '#123456',
      bottom: '#234567',
      shoes: '#345678',
    }),
  );
  equal(
    outfit,
    { top: '#123456', bottom: '#234567', shoes: '#345678' },
    'all three colours',
  );
  openTwinExport(document.body, run, '2026-01-20');
  const sheet =
    document.querySelector<HTMLDialogElement>('dialog.twin-export')!;
  try {
    equal(
      [...sheet.querySelectorAll<HTMLInputElement>('input[type="color"]')].map(
        ({ name }) => name,
      ),
      ['shirt', 'bottom', 'shoes'],
      'a colour to pick for each',
    );
  } finally {
    sheet.close('cancel');
  }
  // The browser tells that it closed a moment later, and the sheet takes itself away then.
  await settle();
  equal(
    document.querySelector('dialog.twin-export'),
    null,
    'the sheet is gone',
  );
});

await test('the twin screen: every character, three colours, what the file gives away, and the file itself', () => {
  const panel = createTwinPanel(readRun(ME.record), '2026-01-20');
  const characters = [
    ...panel.querySelectorAll<HTMLInputElement>('input[name="character"]'),
  ];
  equal(characters.length, 13, 'every character can be picked');
  equal(characters.filter(({ checked }) => checked).length, 1, 'one is');
  equal(
    [...panel.querySelectorAll<HTMLInputElement>('input[type="color"]')].map(
      ({ name }) => name,
    ),
    ['shirt', 'bottom', 'shoes'],
    'a colour to pick for each',
  );
  equal(
    text(panel).includes('달린 길의 위치가 그대로 들어가요'),
    true,
    'it says what the file gives away',
  );
  // The browser is handed a link to save; here the link is caught before it is followed.
  const saved: string[] = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    saved.push(this.download);
  };
  // A form submits only while it is on the page.
  document.body.append(panel);
  equal(text(panel.querySelector('.twin-said')), '', 'nothing said yet');
  try {
    panel.querySelector('form')!.requestSubmit();
  } finally {
    HTMLAnchorElement.prototype.click = click;
    panel.remove();
  }
  equal(saved, ['sorpasso-twin-2026-01-20.json'], 'the file, named by its day');
  equal(
    text(panel.querySelector('.twin-said')),
    'sorpasso-twin-2026-01-20.json 파일로 내려받았어요.',
    'and the screen says so',
  );
});

await test('the twin of a record is kept: the screen shows it again, and it is how that record stands in a battle', () => {
  const id = ME.record.id;
  const pick = {
    character: 'male-b',
    shirt: '#123456',
    bottom: '#234567',
    shoes: '#345678',
  };
  try {
    const first = createTwinPanel(readRun(ME.record), '2026-01-20', id);
    document.body.append(first);
    const toGame = (panel: HTMLElement) =>
      panel
        .querySelector<HTMLButtonElement>('.twin-kinds [value="game"]')!
        .click();
    toGame(first);
    const set = (name: string, value: string) => {
      const input = first.querySelector<HTMLInputElement>(
        name === 'character'
          ? `input[name="character"][value="${value}"]`
          : `input[name="${name}"]`,
      )!;
      if (name === 'character') input.checked = true;
      else input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    for (const [name, value] of Object.entries(pick)) set(name, value);
    first.remove();
    const again = createTwinPanel(readRun(ME.record), '2026-01-20', id);
    toGame(again);
    equal(
      Object.fromEntries(new FormData(again.querySelector('form')!)),
      pick,
      'what was picked is there again',
    );
    equal(lookOf(ME, 0), pick, 'and it is what runs in a battle');
    equal(
      lookOf({ name: '', record: MINSU.record }, 1).character,
      'female-a',
      'a record nothing was picked for keeps the look of its lane',
    );
  } finally {
    localStorage.removeItem(`sorpasso.look.${id}`);
  }
});

await test('a record nobody dressed gets one twin, the same on its screen and in a battle', () => {
  const id = JIHO.record.id;
  try {
    const shown = (panel: HTMLElement) =>
      new FormData(panel.querySelector('form')!).get('character');
    const first = shown(
      createTwinPanel(readRun(JIHO.record), '2026-01-06', id),
    );
    equal(
      shown(createTwinPanel(readRun(JIHO.record), '2026-01-06', id)),
      first,
      'the same twin every time',
    );
    equal(lookOf(JIHO, 2).character, first, 'and it is the one that runs');
  } finally {
    localStorage.removeItem(`sorpasso.look.${id}`);
  }
});

await test('the line-up offers the records I already have: no looking for the file again', async () => {
  const panel = createLineupPanel({
    storage: {
      ...memoryTwins(),
      listRuns: () => Promise.resolve([MINSU.record, ME.record]),
    },
  });
  document.body.append(panel);
  await settle();
  const mine = () => [...panel.querySelectorAll('.lu-mine li')].map(text);
  equal(mine().length, 2, 'both of my records are offered');
  equal(mine()[0].startsWith('1월 20일'), true, 'the newest first');
  panel.querySelector<HTMLButtonElement>('.lu-mine .lu-join')!.click();
  await settle();
  equal(panel.querySelectorAll('.lu-row').length, 1, 'it is in the line-up');
  equal(mine().length, 1, 'and no longer offered');
  panel.remove();
});

await test('the podium order: by the finishing times, the fastest first', () => {
  const places = standings([ME, MINSU, JIHO]);
  equal(
    places.map(({ name, place, seconds, behind }) => [
      name,
      place,
      Math.round(seconds),
      Math.round(behind),
    ]),
    [
      ['지호', 1, 640, 0],
      ['나', 2, 660, 20],
      ['민수', 3, 690, 50],
    ],
    'who stands where',
  );
  equal(
    places.map(({ lane }) => lane),
    [2, 0, 1],
    'each keeps the lane (and the look) they raced in',
  );
});

await test('the podium order on different courses: by the time to the distance both ran', () => {
  const places = standings([
    { name: '멀리', record: madeUp(NOON - DAY, [400, 400, 400], 125.6) },
    ME,
  ]);
  equal(
    places.map(({ name, place, seconds }) => [
      name,
      place,
      Math.round(seconds ?? NaN),
    ]),
    [
      ['나', 1, 660],
      ['멀리', 2, 800],
    ],
    '2 km each',
  );
});

/** A played-back run as a twin file brings it, on the meridian `lng`: one sample per second. */
const replay = (
  lng: number,
  distances: number[],
  gaps: number[] = [],
): Parameters<typeof trackRun>[0] => ({
  durationSeconds: distances.length - 1,
  samples: distances.map((distance, second) => ({
    lat: 33 + distance / METRES_PER_DEGREE,
    lng,
    speed: second > 0 ? distance - distances[second - 1] : 0,
    distance,
    elevation: null,
    ...(gaps.includes(second) ? { gap: true } : {}),
  })),
});
const podiumOf = (runs: Parameters<typeof trackRun>[0][], names: string[]) =>
  standingsOf(setAgainst(runs.map(trackRun), names));

await test('standing at the finish does not cost a place on a shorter shared distance', () => {
  // A: 100 m in 40 s, then 20 s on the spot. B, elsewhere: 95 m in 45 s. A was at 95 m after 38 s.
  const places = podiumOf(
    [
      replay(
        125.5,
        Array.from({ length: 61 }, (_, s) => Math.min(s, 40) * 2.5),
      ),
      replay(
        126,
        Array.from({ length: 46 }, (_, s) => (s * 95) / 45),
      ),
    ],
    ['A', 'B'],
  );
  equal(
    places.map(({ name, place, seconds }) => [
      name,
      place,
      Math.round(seconds ?? NaN),
    ]),
    [
      ['A', 1, 38],
      ['B', 2, 45],
    ],
    'A first',
  );
});

await test('someone who passed the shared distance without GPS gets no place and no time', () => {
  // A lost GPS in seconds 2 and 3 and came back past 5.5 m: when it got there is not known.
  const places = podiumOf(
    [
      replay(125.5, [0, 5, 6, 6, 6, 11], [2, 3]),
      replay(126, [0, 1.1, 2.2, 3.3, 4.4, 5.5]),
    ],
    ['gap', 'short'],
  );
  equal(
    places.map(({ name, place, seconds }) => [
      name,
      place,
      seconds === null ? null : Math.round(seconds),
    ]),
    [
      ['short', 1, 5],
      ['gap', 0, null],
    ],
    'only the one whose time is known is placed',
  );
});

await test('a time after a GPS gap is the one the replay shows, so nobody is placed too early', () => {
  // A lost GPS in seconds 2 and 3, was at 6 m after 4 s and at 11 m after 5 s: 8 m after 4.4 s. B needed 4.2 s.
  const there = replay(
    126,
    [0, 1, 2, 3, 4, 4.2].map((second) => (second * 8) / 4.2),
  );
  const places = podiumOf(
    [
      replay(125.5, [0, 5, 6, 6, 6, 11], [2, 3]),
      { ...there, durationSeconds: 4.2 },
    ],
    ['gap', 'other'],
  );
  equal(
    places.map(({ name, place, seconds }) => [
      name,
      place,
      Math.round((seconds ?? NaN) * 10) / 10,
    ]),
    [
      ['other', 1, 4.2],
      ['gap', 2, 4.4],
    ],
    'the one really there first wins',
  );
});

await test('two who finish in the same time share the top step', () => {
  equal(
    standings([ME, { name: '쌍둥이', record: ME.record }, MINSU]).map(
      ({ place }) => place,
    ),
    [1, 1, 3],
    'places',
  );
});

await test("the result can be had at once: the winner, everyone's time, and no race left behind it", () =>
  withBattle([ME, MINSU, JIHO], async ({ element, ready }) => {
    await ready;
    const root = element.parentElement!;
    const open = element.querySelector<HTMLButtonElement>('.vs-after')!;
    equal(text(open), '결과 바로 보기', 'the way in');
    open.click();
    const podium = element.querySelector<HTMLElement>('.podium-screen')!;
    equal(text(podium.querySelector('h1')), '지호 우승', 'the winner');
    equal(
      [...podium.querySelectorAll('.pd-list li')].map(text),
      ['1등 지호10:40', '2등 나11:0020초 뒤', '3등 민수11:3050초 뒤'],
      'everyone',
    );
    podium.querySelector<HTMLButtonElement>('.pd-back')!.click();
    equal(
      [root.querySelector('.podium-screen'), root.querySelector('.vs-battle')],
      [null, null],
      'back is the line-up, not the race at its finish',
    );
  }));

await test('every way back from the ceremony leaves the battle, and another go stays in it', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const open = async () => {
    let closed = 0;
    const screen = openBattleScreen(root, [ME, JIHO], {
      beat: 5000,
      onClose: () => closed++,
    });
    await screen.ready;
    screen.element.querySelector<HTMLButtonElement>('.vs-after')!.click();
    return {
      podium: root.querySelector<HTMLElement>('.podium-screen')!,
      closed: () => closed,
    };
  };
  try {
    const ways: ((podium: HTMLElement) => void)[] = [
      (podium) => podium.querySelector<HTMLElement>('.pd-back')!.click(),
      (podium) => podium.querySelector<HTMLElement>('.pd-leave')!.click(),
      (podium) =>
        podium.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        ),
    ];
    for (const [k, leave] of ways.entries()) {
      const { podium, closed } = await open();
      leave(podium);
      equal([root.children.length, closed()], [0, 1], `way ${k + 1}`);
    }
    const { podium, closed } = await open();
    podium.querySelector<HTMLElement>('.pd-again')!.click();
    equal(closed(), 0, 'still in the battle');
    equal(text(root.querySelector('.bt-count')), '3', 'counting again');
    root.querySelector<HTMLElement>('.vs-back')!.click();
  } finally {
    root.remove();
  }
});

await test('the end of a race: slow for the first, never long for the last, always in the true order', () => {
  // 50 race seconds pass in one second of playing.
  const near = planFinish(1000, [1000, 1010, 1060], 50);
  equal(near.when[0], 0, 'the first one is in at once');
  equal(near.when[1] > 10 / 50, true, 'slow motion after that');
  equal(near.when[2] < LONGEST_WAIT_S, true, 'the rest at its own speed');
  const far = planFinish(1000, [4000, 1000, 1200, 1199], 50);
  equal(
    Math.round(far.when[0] * 1000) / 1000,
    LONGEST_WAIT_S,
    'an hour behind is played in the longest wait there is',
  );
  equal(
    far.when[1] < far.when[3] &&
      far.when[3] < far.when[2] &&
      far.when[2] < far.when[0],
    true,
    'in their order',
  );
  let before = 0;
  for (let after = 0; after <= far.seconds; after += 0.05) {
    equal(far.clock(after) >= before, true, 'the clock never goes back');
    before = far.clock(after);
  }
  equal(far.clock(far.seconds), 4000, 'and everyone is in at the end');
  const level = planFinish(600, [600, 600], 40);
  equal([level.when, level.clock(1)], [[0, 0], 600], 'all in together');
});

/** Plays a battle to its end and notes down who is said to come in, in that order. */
async function comingIn(entries: Entrant[]): Promise<{
  said: string[];
  board: string[];
  podium: string[];
}> {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openBattleScreen(root, entries, quick);
  const said: string[] = [];
  const note = new MutationObserver(() => {
    for (const where of ['.bt-count', '.bt-shout']) {
      const words = text(screen.element.querySelector(where));
      if (words.includes('도착') && !said.includes(words)) said.push(words);
    }
  });
  note.observe(screen.element, { subtree: true, childList: true });
  try {
    await screen.ready;
    await until(
      () => text(screen.element.querySelector('.bt-count')) === '경기 끝',
      'it ended',
    );
    const board = [...screen.element.querySelectorAll('.vs-lane')].map(text);
    await until(
      () => screen.element.querySelector('.podium-screen') !== null,
      'the ceremony',
    );
    const podium = [...screen.element.querySelectorAll('.pd-list b')].map(text);
    return { said, board, podium };
  } finally {
    note.disconnect();
    screen.close();
    root.remove();
  }
}

await test('everyone comes in, whether I am first, in the middle or last', async () => {
  const last = { name: '나', record: madeUp(NOON - 21 * DAY, [400, 400]) };
  const first = { name: '나', record: madeUp(NOON - 28 * DAY, [300, 300]) };
  equal(
    (await comingIn([ME, MINSU, JIHO])).said,
    ['지호도착!', '나, 2등 도착', '민수, 3등 도착'],
    'in the middle',
  );
  equal(
    (await comingIn([last, JIHO])).said,
    ['지호도착!', '나, 2등 도착'],
    'last',
  );
  const won = await comingIn([first, MINSU, JIHO, { ...ME, name: '하나' }]);
  equal(
    won.said,
    ['나도착!', '지호, 2등 도착', '하나, 3등 도착', '민수, 4등 도착'],
    'first of four',
  );
  equal(
    won.board,
    ['나1등', '민수4등, 1분 30초 뒤', '지호2등, 40초 뒤', '하나3등, 1분 뒤'],
    'the board at the end',
  );
  equal(
    won.podium,
    ['1등 나', '2등 지호', '3등 하나', '4등 민수'],
    'the podium',
  );
});

await test('on different courses the race ends at the distance both ran, for both', async () => {
  const far = {
    name: '멀리',
    record: madeUp(NOON - DAY, [400, 400, 400], 125.6),
  };
  const { said, board, podium } = await comingIn([far, ME]);
  equal(said, ['나도착!', '멀리, 2등 도착'], 'both come in');
  equal(board, ['멀리2등, 2분 20초 뒤', '나1등'], 'by the time to 2 km');
  equal(podium, ['1등 나', '2등 멀리'], 'as on the podium');
});

await test('someone who came in while GPS was lost gets no place in the race either', async () => {
  const twin = (record: Parameters<typeof trackRun>[0], name: string) => ({
    name,
    twin: {
      ...parseTwinFile(FRIEND_TWIN),
      record: record as Parameters<typeof trackRun>[0],
    },
    fileName: '',
  });
  const { said, board, podium } = await comingIn([
    twin(replay(125.5, [0, 5, 6, 6, 6, 11], [2, 3]), 'gap'),
    twin(replay(126, [0, 1.1, 2.2, 3.3, 4.4, 5.5]), 'short'),
  ] as Entrant[]);
  equal(said.length, 2, 'both come in');
  equal(board, ['gap순위 없음', 'short1등'], 'no place without a time');
  equal(podium, ['1등 short', '순위 없음 gap'], 'as on the podium');
});

await test('two watches that measure one course differently still meet at one finish line', () => {
  // The same road and the same pace, but this watch counted 1% more metres.
  const metres = Array.from({ length: 601 }, (_, s) => s * 3.333);
  const versus = raceOf(
    [
      replay(125.5, metres),
      replay(
        125.5,
        metres.map((m) => m * 1.01),
      ),
    ].map((record, k) => ({
      name: String(k),
      twin: { ...parseTwinFile(FRIEND_TWIN), record },
      fileName: '',
    })) as Entrant[],
  );
  equal(versus.same, true, 'one course');
  equal(
    versus.runs.map(({ metres }) => Math.round(metres - versus.total)),
    [0, 0],
    'both end at the line',
  );
  equal(
    versus.runs.map((run) => Math.round(secondsAt(run, versus.total / 2))),
    [300, 300],
    'and are side by side on the way, as their times say',
  );
});

await test('the race takes 18 to 30 seconds and can be watched faster, by name', () =>
  withBattle([ME, JIHO], async ({ element, ready, playback }) => {
    equal(
      [500, 3620, 10_000, 42_195].map((total) =>
        Math.round(raceSeconds(total)),
      ),
      [18, 21, 30, 30],
      'by the length of the course',
    );
    await ready;
    const rates = [
      ...element.querySelectorAll<HTMLButtonElement>('.bt-rates button'),
    ];
    const pressed = () =>
      rates.map((button) => button.getAttribute('aria-pressed') === 'true');
    equal(rates.map(text), ['1배속', '2배속', '4배속'], 'names');
    equal(pressed(), [true, false, false], 'as it is');
    rates[2].click();
    equal([pressed(), playback.rate], [[false, false, true], 4], 'four times');
    press(element.querySelector('.plot')!, 'Home');
    playback.start();
    const from = playback.metres;
    const at = performance.now();
    await wait(600);
    // 2 km in raceSeconds(2000) at the usual speed, four times that here; frames may be dropped, never added.
    const usual =
      ((2000 / raceSeconds(2000)) * (performance.now() - at)) / 1000;
    equal(playback.metres - from > usual * 1.5, true, 'it goes faster');
    element.querySelector<HTMLButtonElement>('.vs-after')!.click();
    element.querySelector<HTMLButtonElement>('.pd-again')!.click();
    equal(playback.rate, 4, 'another go keeps the speed');
  }));

const entered = (entries: Entrant[], at = NOON) =>
  battleOf(entries, raceOf(entries), at);

await test('what is said about a result is true: who passed whom and where, or by how much they won', () => {
  // I ran 6:00 and 5:00, 민수 5:30 and 6:00: he led for the first kilometre, I passed him in the second.
  const passed = wordsOf(entered([ME, MINSU]));
  equal(
    passed.title,
    'SORPASSO!',
    'passing someone for good is what the app is named after',
  );
  const at = /^(1\.\d\d) km에서 민수를 추월했어요$/.exec(passed.say)?.[1];
  // 30 s behind after 1 km, and 60 s per km faster from there on: side by side at 1.5 km.
  equal(Math.abs(Number(at) - 1.5) < 0.02, true, `where: ${passed.say}`);
  equal(
    wordsOf(entered([{ ...JIHO, name: '나' }, MINSU])),
    { title: '나 우승', say: '민수보다 50초 빨랐어요' },
    'led all the way: nobody was passed',
  );
  equal(
    wordsOf(entered([ME, JIHO])),
    { title: '지호 우승', say: '나보다 20초 빨랐어요' },
    'someone else won, however they did it',
  );
  equal(
    wordsOf(entered([ME, { name: '쌍둥이', record: ME.record }, MINSU])),
    { title: '나, 쌍둥이 공동 우승', say: '같은 시간에 들어왔어요' },
    'a tie',
  );
});

await test('a name takes the ending Korean asks for', () => {
  equal(
    ['민수', '지훈', '친구 1', '친구 2', 'Tom'].map(objectOf),
    ['민수를', '지훈을', '친구 1을', '친구 2를', 'Tom 님을'],
    'object particles',
  );
});

await test('a battle is kept once, however often it is run, and never with places on the map', () => {
  localStorage.removeItem(BATTLES_KEY);
  try {
    keepBattle(entered([ME, MINSU], NOON));
    keepBattle(entered([ME, JIHO], NOON + 1000));
    equal(
      readBattles().map(({ runners }) => runners.map(({ name }) => name)),
      [
        ['지호', '나'],
        ['나', '민수'],
      ],
      'newest first, the winner first',
    );
    keepBattle(entered([ME, MINSU], NOON + 2000));
    equal(
      readBattles().map(({ at }) => at - NOON),
      [2000, 1000],
      'the same people with the same runs: the same entry, with its new time',
    );
    keepBattle(entered([MINSU, ME], NOON + 3000));
    equal(readBattles().length, 3, 'somebody else is me: another battle');
    const kept = localStorage.getItem(BATTLES_KEY)!;
    equal(/lat|lng|samples|segments|125\.5/.test(kept), false, 'no positions');
    forgetBattle(readBattles()[0].id);
    equal(readBattles().length, 2, 'one can be thrown away');
    const one = readBattles()[0];
    for (let k = 0; k < MOST_BATTLES + 5; k++)
      keepBattle({ ...one, id: `more-${k}` });
    equal(readBattles().length, MOST_BATTLES, 'no more than so many');
  } finally {
    localStorage.removeItem(BATTLES_KEY);
  }
});

await test('what cannot be read as a battle is left out, and a kept name can never be markup', () => {
  try {
    const good = entered([ME, MINSU]);
    const [first, second] = good.runners;
    localStorage.setItem(
      BATTLES_KEY,
      JSON.stringify([
        good,
        null,
        { ...good, at: 'yesterday' },
        { ...good, runners: [first] },
        {
          ...good,
          runners: [
            { ...first, look: { ...first.look, shirt: 'red;x' } },
            second,
          ],
        },
        {
          ...good,
          runners: [
            { ...first, look: { ...first.look, character: '../x' } },
            second,
          ],
        },
        {
          ...good,
          id: 'b',
          runners: [{ ...first, name: '<img src=x>' }, second],
        },
      ]),
    );
    equal(
      readBattles().map(({ runners }) => runners[0].name),
      ['나', 'img src=x'],
      'two can be read',
    );
    localStorage.setItem(BATTLES_KEY, '{"not":"a list"}');
    equal(readBattles(), [], 'something else under this name');
    localStorage.setItem(BATTLES_KEY, 'nonsense');
    equal(readBattles(), [], 'or no JSON at all');
  } finally {
    localStorage.removeItem(BATTLES_KEY);
  }
});

await test('a battle is kept when its result is reached, also by going straight to it', () =>
  withBattle([ME, MINSU, JIHO], async ({ element, ready }) => {
    try {
      await ready;
      equal(readBattles().length, 0, 'not before that');
      element.querySelector<HTMLButtonElement>('.vs-after')!.click();
      equal(readBattles().length, 1, 'kept');
      element.querySelector<HTMLButtonElement>('.pd-again')!.click();
      element.querySelector<HTMLButtonElement>('.vs-after')!.click();
      equal(readBattles().length, 1, 'another go is the same battle');
    } finally {
      localStorage.removeItem(BATTLES_KEY);
    }
  }));

await test('the line-up lists past battles: they open, and go after a second press', async () => {
  const panel = createLineupPanel();
  document.body.append(panel);
  const past = () => [...panel.querySelectorAll('.lu-past li')];
  try {
    equal(
      panel.querySelector<HTMLElement>('.lu-older')!.hidden,
      true,
      'nothing to say about none',
    );
    keepBattle(entered([ME, MINSU, JIHO]));
    keepBattle(entered([ME, MINSU], NOON + DAY));
    equal(past().length, 2, 'they appear as they are kept');
    equal(
      text(past()[1].querySelector('.lu-result')),
      '1월 20일지호 우승지호 10:40, 나 11:00, 민수 11:302.00 km',
      'when, who, the times, how far',
    );
    panel.querySelector<HTMLButtonElement>('.lu-older')!.click();
    const sheet = panel.querySelector<HTMLDialogElement>('.lu-past')!;
    equal(sheet.open, true, 'they open over the line-up');
    past()[1].querySelector<HTMLButtonElement>('.lu-open')!.click();
    equal(sheet.open, false, 'and make way for the ceremony');
    const podium = document.querySelector<HTMLElement>('.podium-screen')!;
    equal(text(podium.querySelector('h1')), '지호 우승', 'its ceremony');
    equal(
      [...podium.querySelectorAll('.pd-actions button')].map(text),
      ['결과 공유'],
      'nothing to run again: the runs are not kept',
    );
    podium.querySelector<HTMLButtonElement>('.pd-back')!.click();
    equal(document.querySelector('.podium-screen'), null, 'and back');
    const forget = past()[0].querySelector<HTMLButtonElement>('.lu-forget')!;
    forget.click();
    equal(past().length, 2, 'one press only asks');
    forget.click();
    equal(past().length, 1, 'two throw it away');
    equal(readBattles().length, 1, 'for good');
  } finally {
    localStorage.removeItem(BATTLES_KEY);
    panel.remove();
  }
});

await test('the result as a picture: 1080 by 1350, and as words', async () => {
  const battle = entered([ME, MINSU, JIHO]);
  const picture = await makePicture(battle);
  equal(picture.type, 'image/png', 'a PNG');
  const { width, height } = await createImageBitmap(picture);
  equal([width, height], [1080, 1350], 'its size');
  equal(
    resultText(battle),
    '지호 우승. 나보다 20초 빨랐어요\n1월 20일, 2.00 km\n1등 지호 10:40\n2등 나 11:00\n3등 민수 11:30\nSorpasso',
    'as words',
  );
});

await test('the sheet to share from: the picture, what can be done with it, and what went wrong', () =>
  withBattle([ME, JIHO], async ({ element, ready }) => {
    const { clipboard } = navigator;
    const put = (fake: unknown) =>
      Object.defineProperty(navigator, 'clipboard', {
        value: fake,
        configurable: true,
      });
    try {
      await ready;
      element.querySelector<HTMLButtonElement>('.vs-after')!.click();
      element.querySelector<HTMLButtonElement>('.pd-share')!.click();
      const sheet =
        element.querySelector<HTMLDialogElement>('dialog.rs-sheet')!;
      const image = () => sheet.querySelector<HTMLImageElement>('img');
      await until(() => Boolean(image()?.src), 'the preview');
      const said = () => text(sheet.querySelector('.rs-said'));
      const copy = sheet.querySelector<HTMLButtonElement>('.rs-copy')!;
      let words = '';
      put({
        write: () => Promise.reject(new Error('no pictures here')),
        writeText: (given: string) => Promise.resolve(void (words = given)),
      });
      copy.click();
      await until(() => said() !== '', 'something is said');
      equal(
        said(),
        '이미지는 복사할 수 없어서 글로 복사했어요.',
        'words instead',
      );
      equal(words.startsWith('지호 우승'), true, 'the result');
      put({
        write: () => Promise.reject(new Error('no')),
        writeText: () => Promise.reject(new Error('no')),
      });
      copy.click();
      await until(
        () => said().startsWith('복사하지 못했어요'),
        'a failure is said',
      );
      // Escape closes the sheet, not the ceremony under it.
      sheet.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      equal(element.querySelector('.podium-screen') !== null, true, 'it stays');
      sheet.close();
    } finally {
      put(clipboard);
      localStorage.removeItem(BATTLES_KEY);
    }
  }));

if (battlesBefore === null) localStorage.removeItem(BATTLES_KEY);
else localStorage.setItem(BATTLES_KEY, battlesBefore);
document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
