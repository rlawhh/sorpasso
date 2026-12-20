import { createHomePage, gapPicture } from '../src/ui/home/homePage';
import { hourAt } from '../src/ui/daylight';
import {
  greetingOf,
  matesOf,
  stretchesOf,
  verdictOf,
  weeksOf,
} from '../src/ui/home/homeData';
import { createPassage } from '../src/ui/passage';
import { readRun, trackRun } from '../src/ui/course/run';
import { setAgainst, type Versus } from '../src/ui/versus/versusData';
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
const NOON = new Date(2026, 11, 13, 12).getTime();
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
const against = (newest: UploadedRecord, before: UploadedRecord) =>
  verdictOf(setAgainst([readRun(newest), readRun(before)], ['a', 'b']), [
    '12월 13일',
    '12월 6일',
  ]);
/** A stand-in for the browser's store of my runs. */
const memory = (records: UploadedRecord[]) => ({
  listRuns: () => Promise.resolve(records),
  saveRun: (record: UploadedRecord) =>
    Promise.resolve(void records.push(record)),
  deleteRun: (id: string) =>
    Promise.resolve(
      void records.splice(
        0,
        records.length,
        ...records.filter((r) => r.id !== id),
      ),
    ),
});
const settle = () => new Promise((done) => setTimeout(done, 60));

await test('behind at first and ahead at the end: the headline says where I passed my past self', () => {
  // 6:00 then 5:00 against 5:30 then 6:00: 30 s behind after 1 km, 30 s ahead at the end.
  const said = against(
    madeUp(NOON, [360, 300]),
    madeUp(NOON - 7 * DAY, [330, 360]),
  );
  equal(/^1\.\d km 지점에서$/.test(said.lead), true, `lead: ${said.lead}`);
  equal(said.head, '지난 나를 앞질렀어요', 'head');
  equal(
    said.say,
    '12월 13일의 내가 12월 6일의 나보다 끝에서 30초 빨랐어요.',
    'say',
  );
  equal(Math.round(said.ahead ?? NaN), 30, 'seconds ahead at the end');
});

await test('ahead all the way: no passing is made up', () => {
  const said = against(
    madeUp(NOON, [300, 300]),
    madeUp(NOON - 7 * DAY, [330, 330]),
  );
  equal(
    [said.lead, said.head],
    ['처음부터 끝까지', '지난 나보다 앞섰어요'],
    'headline',
  );
  equal(said.say.endsWith('1분 0초 빨랐어요.'), true, said.say);
});

await test('slower this time is said plainly, without blame', () => {
  const said = against(
    madeUp(NOON, [360, 360]),
    madeUp(NOON - 7 * DAY, [330, 330]),
  );
  equal(
    [said.lead, said.head],
    ['이번에는', '지난 내가 더 빨랐어요'],
    'headline',
  );
  equal(said.say.endsWith('1분 0초 느렸어요.'), true, said.say);
});

/** A replay with a spot every second; GPS was lost in the seconds of `gaps`. */
const replay = (lng: number, distances: number[], gaps: number[] = []) =>
  trackRun({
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

await test('when nobody saw who was ahead at the end, no earlier number is given instead', () => {
  // The first run passed 5.5 m, where the other one ended, while GPS was lost.
  const said = verdictOf(
    setAgainst(
      [
        replay(125.5, [0, 5, 6, 6, 6, 11], [2, 3]),
        replay(126, [0, 1.1, 2.2, 3.3, 4.4, 5.5]),
      ],
      ['A', 'B'],
    ),
    ['A', 'B'],
  );
  equal(said.leads[said.leads.length - 1], null, 'the end is not known');
  equal([said.ahead, said.passed], [null, null], 'so nothing is claimed');
  equal(said.say.includes('초'), false, said.say);
});

await test('a passing while GPS was lost has no place, and the line has a hole there', () => {
  // Behind until GPS is lost between 10 m and 20 m, ahead when it is back.
  const fast = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 40, 41, 42, 43, 44, 45];
  const versus = setAgainst(
    [
      replay(125.5, fast, [11]),
      replay(
        125.5,
        Array.from({ length: 21 }, (_, second) => second * 2.25),
      ),
    ],
    ['A', 'B'],
  );
  const said = verdictOf(versus, ['A', 'B']);
  equal(said.leads.includes(null), true, 'there is a hole');
  equal([said.passed, said.lead], [null, '이번에는'], 'no place is made up');
  const line = gapPicture(said, versus.total, ['A', 'B']).match(
    /<path d="([^"]+)" class="hm-line"/,
  )![1];
  equal(line.split('M').length > 2, true, 'the line is drawn in pieces');
});

await test('nothing can be uploaded before the store has answered, so no upload is overwritten by its answer', async () => {
  let answer = () => {};
  const page = createHomePage({
    storage: {
      ...memory([]),
      listRuns: () =>
        new Promise<UploadedRecord[]>((done) => (answer = () => done([]))),
    },
  });
  document.body.append(page);
  await settle();
  equal(page.querySelector('input[type="file"]'), null, 'no way to upload yet');
  answer();
  await settle();
  equal(
    page.querySelector('input[type="file"]') !== null,
    true,
    'now there is',
  );
  page.remove();
});

await test('only runs on the same course are the days of this course, newest first', () => {
  const mine = [
    madeUp(NOON - 7 * DAY, [330, 360]),
    madeUp(NOON, [360, 300]),
    madeUp(NOON - DAY, [300, 300], 126),
  ].map(readRun);
  equal(
    matesOf(mine[1], mine).map(({ record }) => record.startMs),
    [NOON, NOON - 7 * DAY],
    'the run elsewhere is left out',
  );
});

await test('with nothing uploaded the page says what it is and asks for a record', async () => {
  const page = createHomePage({ storage: memory([]) });
  document.body.append(page);
  await settle();
  equal(text(page.querySelector('h1')), '과거의 나를 추월하다', 'headline');
  equal(
    page.querySelectorAll('.hm-upload').length > 0,
    true,
    'a way to upload',
  );
  equal(page.querySelector('.hm-days'), null, 'no list of days');
  // The bar keeps its tabs: the records tab is there, and my twin says why it cannot be opened yet.
  equal(
    page.querySelector('.hm-rail .hm-to-records') !== null,
    true,
    'the records tab is not hidden',
  );
  const twin = page.querySelector<HTMLButtonElement>('.hm-rail .hm-to-me')!;
  equal(
    [twin.disabled, twin.title],
    [true, '기록을 올리면 열려요'],
    'my twin waits for a record, and says so',
  );
  equal(
    text(page.querySelector('.hm-home .hm-upload')),
    '첫 기록 올리기',
    'the upload action is named in words',
  );
  equal(
    page.querySelector('.hm-rail .hm-upload'),
    null,
    'and is not said a second time in the bar',
  );
  page.remove();
});

await test('with nothing uploaded there is a way in without a file: where files come from, and two sample runs', async () => {
  const kept = memory([]);
  const page = createHomePage({ storage: kept });
  document.body.append(page);
  await settle();
  equal(
    text(page.querySelector('.hm-howto')).includes('스트라바'),
    true,
    'it says where a file comes from',
  );
  const sample = page.querySelector<HTMLButtonElement>('.hm-sample')!;
  sample.click();
  equal(sample.disabled, true, 'it cannot be pressed twice while it loads');
  // The two made-up runs are fetched and read like any upload.
  for (let k = 0; k < 60 && !page.querySelector('.hm-day'); k++) await settle();
  equal(page.querySelectorAll('.hm-day').length, 2, 'both sample runs came');
  equal((await kept.listRuns()).length, 2, 'and are kept like my own');
  page.remove();
});

await test('two runs on one course: the verdict, the days, the gap and the kilometres are all on the page', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON - 7 * DAY, [330, 360]),
      madeUp(NOON, [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  equal(
    text(page.querySelector('.hm-race h1')),
    '지난 나를 앞질렀어요',
    'headline',
  );
  equal(page.querySelectorAll('.hm-day').length, 2, 'days');
  equal(page.querySelectorAll('.hm-split').length, 2, 'kilometres');
  equal(page.querySelector('.hm-gap svg') !== null, true, 'the gap is drawn');
  equal(
    ['.hm-stage', '.hm-scrub', '.hm-gap'].map(
      (part) => page.querySelector(`.hm-reading ${part}`) !== null,
    ),
    [true, true, true],
    'the runners, the ruler and the gap are read in one panel',
  );
  equal(
    text(page.querySelector('.hm-stat-diff')).includes('30초'),
    true,
    'the difference',
  );
  equal(
    text(page.querySelector('.hm-top .hm-what')),
    '12월 13일과 12월 6일, 같은 길',
    'which run is set against which, in words',
  );
  equal(
    text(page.querySelector('.hm-days h2')).includes('2번'),
    true,
    'how often this course was run, at the head of its list',
  );
  equal(
    page.querySelector('.hm-reading .plot-table') !== null,
    true,
    'the gap can be read as a table too',
  );
  page.remove();
});

await test('the kilometres stand under the gap as columns, as wide as their metres, with both paces', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON - 7 * DAY, [330, 360]),
      madeUp(NOON, [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  const columns = [
    ...page.querySelectorAll<HTMLElement>('.hm-reading .hm-split'),
  ];
  equal(columns.length, 2, 'one column for each kilometre');
  const grown = columns.map(({ style }) => Number(style.flexGrow));
  equal(
    grown.every((metres) => metres > 900 && metres < 1100),
    true,
    `each is as wide as its metres: ${grown.join(', ')}`,
  );
  equal(
    [`6'00"`, `5'30"`, '30초 느림'].map((words) =>
      text(columns[0]).includes(words),
    ),
    [true, true, true],
    `the first kilometre: my pace, the pace before, the difference: ${text(columns[0])}`,
  );
  equal(
    columns[1].classList.contains('hm-fast'),
    true,
    'the kilometre I was faster in is marked',
  );
  page.remove();
});

await test('one run alone: its numbers, and what to do to get a comparison', async () => {
  const page = createHomePage({ storage: memory([madeUp(NOON, [360, 300])]) });
  document.body.append(page);
  await settle();
  equal(
    text(page.querySelector('.hm-race h1')),
    '2.00 km를 달렸어요',
    'headline',
  );
  equal(
    text(page.querySelector('.hm-say')).includes('같은 길을 한 번 더'),
    true,
    'what to do',
  );
  equal(page.querySelector('.hm-gap'), null, 'nothing to compare yet');
  page.remove();
});

await test('home opens with the newest run in four things: distance, pace, time and the course', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON - 7 * DAY, [330, 360]),
      madeUp(NOON, [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  equal(
    [...page.querySelectorAll('.hm-home .hm-sum > div')].map(text),
    ['거리2.00 km', `페이스5'30" /km`, '시간11분 00초'],
    'the numbers',
  );
  equal(
    page.querySelector('.hm-home .hm-way path') !== null,
    true,
    'the course is drawn',
  );
  equal(
    [
      text(page.querySelector('.hm-home h1')),
      text(page.querySelector('.hm-greet')),
    ],
    ['지난 나를 앞서다', '12월 6일과 같은 길 2.00 km, 30초 더 빠르게.'],
    'the greeting',
  );
  page.remove();
});

await test('the greeting says only what the records show', () => {
  const said = (before: string | null, ahead: number | null) =>
    Object.values(greetingOf(3620, before, ahead));
  equal(
    said('12월 6일', -75),
    ['지난 내가 앞서다', '12월 6일과 같은 길 3.62 km, 1분 15초 더 느리게.'],
    'slower',
  );
  equal(
    said('12월 6일', 0.2),
    ['지난 나와 나란히', '12월 6일과 같은 길 3.62 km, 같은 기록으로.'],
    'the same',
  );
  equal(
    said('12월 6일', null)[1].includes('알 수 없어요'),
    true,
    'an unknown gap stays unknown',
  );
  equal(said(null, null)[0], '이 길의 첫 기록', 'alone');
});

await test('my last runs stand on home as pictures, newest first, four at most; one opens its course', async () => {
  const opened: number[] = [];
  const page = createHomePage({
    storage: memory(
      [3, 0, 1, 4, 2].map((back) => madeUp(NOON - back * DAY, [300, 300])),
    ),
    onCourse: (record) => void opened.push(record.startMs),
  });
  document.body.append(page);
  await settle();
  const shots = [...page.querySelectorAll<HTMLElement>('.hm-home .hm-shot')];
  equal(
    shots.map((shot) => text(shot.querySelector('b'))),
    [
      '12월 13일 일요일',
      '12월 12일 토요일',
      '12월 11일 금요일',
      '12월 10일 목요일',
    ],
    'the days',
  );
  shots[1].click();
  equal(opened, [NOON - DAY], 'the run that was pressed');
  page.remove();
});

await test('the light of a run is that of its own time and place', () => {
  const on = (time: string, lng = 126.5, lat = 33.5) =>
    hourAt(Date.parse(time), lng, lat);
  equal(
    [
      on('2026-12-13T07:40:00+09:00'),
      on('2026-12-13T12:00:00+09:00'),
      on('2026-12-13T17:10:00+09:00'),
      on('2026-12-13T21:00:00+09:00'),
    ],
    ['morning', 'noon', 'sunset', 'night'],
    'a winter day on Jeju',
  );
  // At the same time of the clock it is dark in December and bright in June.
  equal(
    [on('2026-12-13T06:30:00+09:00'), on('2026-06-21T07:00:00+09:00')],
    ['night', 'noon'],
    'by the season',
  );
  // Ten in the morning on Jeju is the middle of the night in London.
  equal(on('2026-12-13T10:00:00+09:00', -0.1, 51.5), 'night', 'by the place');
});

await test('home turns from run to run: the numbers, the words and the light go together, and the race follows', async () => {
  const at = (daysAgo: number, hour: number) =>
    new Date(2026, 11, 13 - daysAgo, hour).getTime();
  const page = createHomePage({
    storage: memory([
      madeUp(at(14, 12), [330, 330]),
      madeUp(at(7, 21), [320, 320]),
      madeUp(at(0, 12), [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  const days = [
    ...page.querySelectorAll<HTMLButtonElement>(
      '.hm-turns button:not(.hm-hold)',
    ),
  ];
  const skyNow = () =>
    ['morning', 'noon', 'sunset', 'night'][
      [...page.querySelectorAll('.hm-open .hm-sky')].findIndex((sky) =>
        sky.classList.contains('hm-now-sky'),
      )
    ];
  equal(days.map(text), ['12월 13일', '12월 6일', '11월 29일'], 'the days');
  equal(skyNow(), 'noon', 'the newest was run at noon');
  days[1].click();
  await new Promise((done) => setTimeout(done, 320));
  equal(
    [
      [...page.querySelectorAll('.hm-sum dd')].map(text)[2],
      text(page.querySelector('.hm-greet')),
      skyNow(),
    ],
    ['10분 40초', '11월 29일과 같은 길 2.00 km, 20초 더 빠르게.', 'night'],
    'the second run, in the evening',
  );
  // The line under its day has filled: the next one comes by itself, and after the last the first.
  for (const next of [2, 0]) {
    page
      .querySelector('.hm-turns [aria-pressed="true"] i')!
      .dispatchEvent(new Event('animationend', { bubbles: true }));
    equal(
      days.findIndex((day) => day.getAttribute('aria-pressed') === 'true'),
      next,
      'the next day',
    );
  }
  days[1].click();
  page.querySelector<HTMLElement>('.hm-together')!.click();
  equal(
    [
      page.querySelector<HTMLElement>('.hm-race')!.hidden,
      text(page.querySelector('.hm-race .hm-what')),
    ],
    [false, '12월 6일과 11월 29일, 같은 길'],
    'the race is that of the run that was shown',
  );
  page.remove();
});

await test('only the way into the battle leads through the gate, and coming from the list draws nothing anew', async () => {
  const ways: boolean[] = [];
  const page = createHomePage({
    storage: memory([madeUp(Date.UTC(2026, 11, 13, 3), [300, 300])]),
    battle: () => document.createElement('section'),
    records: () => document.createElement('section'),
    passage: {
      prepare: () => {},
      go: (change, gated) => {
        ways.push(gated);
        void change();
      },
    },
  });
  document.body.append(page);
  await settle();
  const picture = page.querySelector('.hm-open');
  const seen = () => text(page.querySelector('[aria-current]'));
  const open: string[] = [];
  for (const tab of ['battle', 'records', 'home', 'home']) {
    page.querySelector<HTMLElement>(`.hm-to-${tab}`)!.click();
    await settle();
    open.push(seen());
  }
  equal(open, ['대결', '기록', '홈', '홈'], 'the screens');
  // The tab that is open already leads nowhere.
  equal(ways, [true, false, false], 'the ways');
  equal(page.querySelector('.hm-open') === picture, true, 'the same picture');
  page.remove();
});

await test('the bar lies white over the picture again whenever home comes back', async () => {
  const page = createHomePage({
    storage: memory([madeUp(NOON, [360, 300])]),
    records: () => document.createElement('section'),
  });
  document.body.append(page);
  await settle();
  page.classList.add('hm-past');
  page.querySelector<HTMLElement>('.hm-rail .hm-to-records')!.click();
  equal(page.classList.contains('hm-front'), false, 'a bar of its own there');
  page.classList.add('hm-past');
  page.querySelector<HTMLElement>('.hm-to-home')!.click();
  await settle();
  equal(
    [page.classList.contains('hm-front'), page.classList.contains('hm-past')],
    [true, false],
    'over the picture',
  );
  page.remove();
});

await test('picking another day changes who I run against', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON - 14 * DAY, [300, 300]),
      madeUp(NOON - 7 * DAY, [330, 360]),
      madeUp(NOON, [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  equal(
    text(page.querySelector('.hm-race h1')),
    '지난 나를 앞질렀어요',
    'against the run before',
  );
  // The newest and the one it runs against have no such button: the only one is the oldest day's.
  page.querySelector<HTMLButtonElement>('.hm-day .hm-with')!.click();
  await settle();
  equal(
    text(page.querySelector('.hm-race h1')),
    '지난 내가 더 빨랐어요',
    'against the oldest, faster one',
  );
  page.remove();
});

await test('the battle tab opens the line-up inside the app, and home leads back', async () => {
  const lineup = document.createElement('section');
  lineup.textContent = '참가자';
  let made = 0;
  const page = createHomePage({
    storage: memory([madeUp(NOON, [360, 300])]),
    battle: () => {
      made++;
      return lineup;
    },
  });
  document.body.append(page);
  await settle();
  const arena = page.querySelector<HTMLElement>('.hm-arena')!;
  const home = page.querySelector<HTMLElement>('.hm-home')!;
  equal(arena.hidden, true, 'not shown before it is asked for');
  page.querySelector<HTMLElement>('.hm-rail .hm-to-battle')!.click();
  equal([arena.hidden, home.hidden], [false, true], 'the line-up is shown');
  equal(arena.contains(lineup), true, 'it is the one that was given');
  equal(
    page.querySelector('.hm-rail [aria-current]')?.textContent?.trim(),
    '대결',
    'the rail marks it',
  );
  page.querySelector<HTMLElement>('.hm-to-home')!.click();
  equal([arena.hidden, home.hidden], [true, false], 'home again');
  page.querySelector<HTMLElement>('.hm-invite .hm-battle')!.click();
  equal(arena.hidden, false, 'the card on the home screen leads there too');
  equal(made, 1, 'the same line-up, with whoever was already entered');
  page.remove();
});

await test('picking records opens the list inside the app, made anew each time, and home reads the store again after it', async () => {
  const [newest, older] = [
    madeUp(NOON, [360, 300]),
    madeUp(NOON - 7 * DAY, [330, 360]),
  ];
  const store = memory([newest, older]);
  let made = 0;
  const page = createHomePage({
    storage: store,
    records: () => {
      const list = document.createElement('section');
      list.textContent = `목록 ${++made}`;
      return list;
    },
  });
  document.body.append(page);
  await settle();
  equal(page.querySelectorAll('.hm-day').length, 2, 'two days at first');
  page.querySelector<HTMLElement>('.hm-pick')!.click();
  const list = () => page.querySelector<HTMLElement>('.hm-records')!;
  equal([list().hidden, text(list())], [false, '목록 1'], 'the list is shown');
  equal(
    page.querySelector('.hm-rail [aria-current]')?.textContent?.trim(),
    '기록',
    'it belongs to the records tab',
  );
  // A record is thrown away on that screen: home must not go on showing it.
  await store.deleteRun(older.id);
  page.querySelector<HTMLElement>('.hm-to-home')!.click();
  await settle();
  equal(page.querySelectorAll('.hm-day').length, 1, 'home follows the store');
  page.querySelector<HTMLElement>('.hm-pick')!.click();
  equal(text(list()), '목록 2', 'a list made anew, with what is kept now');
  page.remove();
});

await test('the twin tab shows the twin of my newest run inside the app', async () => {
  const [newest, older] = [
    madeUp(NOON, [360, 300]),
    madeUp(NOON - 7 * DAY, [330, 360]),
  ];
  const asked: string[] = [];
  const page = createHomePage({
    storage: memory([older, newest]),
    twin: (run) => {
      asked.push(run.record.id);
      const made = document.createElement('section');
      made.textContent = '분신';
      return made;
    },
  });
  document.body.append(page);
  await settle();
  page.querySelector<HTMLElement>('.hm-rail .hm-to-me')!.click();
  const me = page.querySelector<HTMLElement>('.hm-me')!;
  equal(
    [me.hidden, text(me.lastElementChild)],
    [false, '분신'],
    'my twin is shown',
  );
  equal(
    page.querySelector('.hm-rail [aria-current]')?.textContent?.trim(),
    '내 분신',
    'the rail marks it',
  );
  page.querySelector<HTMLElement>('.hm-to-home')!.click();
  page.querySelector<HTMLElement>('.hm-rail .hm-to-me')!.click();
  equal(asked, [newest.id], 'made once, for the newest run');
  // Every record has a twin of its own: the tab offers them all, newest first.
  const whose = () => [
    ...me.querySelectorAll<HTMLButtonElement>('.hm-whose button'),
  ];
  equal(
    whose().map((button) => button.getAttribute('aria-pressed')),
    ['true', 'false'],
    'the newest is the one shown',
  );
  whose()[1].click();
  equal(asked, [newest.id, older.id], 'the twin of the other record');
  equal(
    whose().map((button) => button.getAttribute('aria-pressed')),
    ['false', 'true'],
    'and it is marked',
  );
  page.remove();
});

await test('the records tab lists all my records; the replay is not what it opens', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON, [360, 300]),
      madeUp(NOON - 7 * DAY, [330, 360]),
    ]),
    records: () => {
      const list = document.createElement('section');
      list.textContent = '전체 기록';
      return list;
    },
  });
  document.body.append(page);
  await settle();
  page.querySelector<HTMLElement>('.hm-rail .hm-to-records')!.click();
  equal(
    [
      page.querySelector<HTMLElement>('.hm-records')!.hidden,
      page.querySelector<HTMLElement>('.hm-home')!.hidden,
    ],
    [false, true],
    'the list, not the replay',
  );
  page.querySelector<HTMLElement>('.hm-to-home')!.click();
  await settle();
  // Home only greets; the replay against my past self is one press away and starts at once.
  equal(page.querySelector<HTMLElement>('.hm-race')!.hidden, true, 'not yet');
  page.querySelector<HTMLElement>('.hm-home .hm-together')!.click();
  equal(
    [
      page.querySelector<HTMLElement>('.hm-home')!.hidden,
      page.querySelector<HTMLElement>('.hm-race')!.hidden,
      page.querySelector('.hm-play')!.getAttribute('aria-label'),
      page.querySelector('.hm-rail [aria-current]')?.textContent?.trim(),
    ],
    [true, false, '멈추기', '홈'],
    'the two run, under the home tab',
  );
  page.querySelector<HTMLElement>('.hm-race .hm-to-home')!.click();
  equal(page.querySelector<HTMLElement>('.hm-home')!.hidden, false, 'and back');
  page.remove();
});

await test('uploading can be reached with the keyboard, and the rail says which tab is open', async () => {
  const page = createHomePage({
    storage: memory([]),
    battle: () => document.createElement('section'),
  });
  document.body.append(page);
  await settle();
  const inputs = [
    ...page.querySelectorAll<HTMLInputElement>('.hm-upload input'),
  ];
  equal(inputs.length > 0, true, 'there is a way to upload');
  equal(
    inputs.map((input) => input.hidden || input.tabIndex < 0),
    inputs.map(() => false),
    'the file input takes the focus',
  );
  page.querySelector<HTMLElement>('.hm-rail .hm-to-battle')!.click();
  equal(
    text(page.querySelector('.hm-rail [aria-current="page"]')),
    '대결',
    'said as the current page, not as an empty attribute',
  );
  page.remove();
});

await test('a file name is shown as text: it cannot bring markup onto the page', async () => {
  const page = createHomePage({ storage: memory([]) });
  document.body.append(page);
  await settle();
  const input = page.querySelector<HTMLInputElement>('.hm-upload input')!;
  const files = new DataTransfer();
  files.items.add(new File(['not a run'], '<b>x</b>.gpx'));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  await settle();
  const problems = page.querySelector('.hm-problems')!;
  equal(problems.getAttribute('role'), 'alert', 'said as an alert');
  equal(problems.querySelector('b'), null, 'no element came out of the name');
  equal(text(problems).includes('<b>x</b>.gpx'), true, 'the name as it is');
  page.remove();
});

await test('the week bars are calendar weeks counted from today, Monday first', () => {
  // Saturday 19 December 2026. This week began on Monday the 14th.
  const today = new Date(2026, 11, 19, 15).getTime();
  const on = (month: number, day: number, metres: number) => ({
    startMs: new Date(2026, month, day, 7).getTime(),
    metres,
  });
  equal(
    weeksOf(
      [on(11, 14, 1000), on(11, 13, 200), on(11, 7, 30), on(10, 23, 4)],
      today,
    ),
    [4, 0, 230, 1000],
    'three weeks ago, two weeks ago, last week, this week',
  );
});

await test('the gap picture stays inside its frame also when the newest run was behind all the way', () => {
  const said = against(
    madeUp(NOON, [420, 420]),
    madeUp(NOON - 7 * DAY, [300, 300]),
  );
  const picture = gapPicture(said, 2000, ['12월 13일', '12월 6일']);
  const line = /class="hm-line"/.test(picture)
    ? picture.match(/<path d="([^"]+)" class="hm-line"/)![1]
    : '';
  const heights = [...line.matchAll(/[ML][\d.]+ (-?[\d.]+)/g)].map((m) =>
    Number(m[1]),
  );
  equal(heights.length > 10, true, 'there is a line');
  equal(
    [Math.min(...heights) >= 0, Math.max(...heights) <= 170],
    [true, true],
    'all of it is in the picture',
  );
  equal(picture.includes('초 뒤'), true, 'and it says by how much at the end');
});

await test('a last stretch too short to hold its own words is counted with the one before', () => {
  /** A course of whole kilometres at `pace`, then `tail` metres, against a run that was 30 s per km slower. */
  const course = (kms: number, tail: number): Versus => {
    const lengths = [...Array<number>(kms).fill(1000), tail];
    const splits = (pace: number) =>
      lengths.map((metres, i) => ({
        from: i * 100,
        to: i * 100 + metres / 10,
        metres,
        pace: i < kms ? pace : pace + 60,
        rise: null,
      }));
    return {
      total: kms * 1000 + tail,
      every: 1,
      splits: [splits(300), splits(330)],
    } as unknown as Versus;
  };
  const short = stretchesOf(course(3, 50));
  equal(
    short.map(({ name }) => name),
    ['1 km', '2 km', '마지막 1.05 km'],
    '50 m at the end of 3 km have no column of their own',
  );
  // 1000 m at 5:00 and 50 m at 6:00 took 318 s: 5:03 per km over the 1050 m.
  equal(
    [Math.round(short[2].metres), Math.round(short[2].pace), short[2].to],
    [1050, 303, 305],
    'the two are one stretch: their metres, their time, and where they end',
  );
  equal(Math.round(short[2].before ?? NaN), 333, 'the run before as well');
  equal(
    stretchesOf(course(3, 620)).map(({ name }) => name),
    ['1 km', '2 km', '3 km', '마지막 0.62 km'],
    'a longer rest keeps its column and its name',
  );
  equal(
    stretchesOf(course(10, 900))[10].name,
    '0.90 km',
    'in a narrow column the name is only the distance',
  );
});

await test('the gap picture names the far side too: how far behind I was before I passed', () => {
  // 30 s behind after 1 km, level at 1.5 km, 30 s ahead at the end.
  const said = against(
    madeUp(NOON, [360, 300]),
    madeUp(NOON - 7 * DAY, [330, 360]),
  );
  const picture = gapPicture(said, 2000, ['12월 13일', '12월 6일']);
  equal(
    [picture.includes('30초 앞'), picture.includes('30초 뒤')],
    [true, true],
    'the end and the lowest point are both written',
  );
});

await test('running together starts at the start, not after the passing', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON - 7 * DAY, [330, 360]),
      madeUp(NOON, [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  page.querySelector<HTMLElement>('.hm-home .hm-together')!.click();
  equal(text(page.querySelector('.hm-now')), '출발선', 'from the start line');
  page.remove();
});

await test('one bar moves everything: the start, a spot on the way and the finish each say where the two are', async () => {
  const page = createHomePage({
    storage: memory([
      madeUp(NOON - 7 * DAY, [330, 360]),
      madeUp(NOON, [360, 300]),
    ]),
  });
  document.body.append(page);
  await settle();
  const scrub = page.querySelector<HTMLElement>('.hm-scrub')!;
  const key = (name: string) =>
    scrub.dispatchEvent(new KeyboardEvent('keydown', { key: name }));
  const now = () => text(page.querySelector('.hm-now'));
  key('Home');
  equal(now(), '출발선', 'at the start');
  // Half way is the end of the first kilometre: 6:00 against 5:30.
  for (let k = 0; k < 50; k++) key('ArrowRight');
  equal(now(), '12월 6일이 30초 앞', 'after 1 km');
  equal(
    /km 지점에서$/.test(text(page.querySelector('.hm-lead'))),
    true,
    'the verdict above stays the verdict: the moment is said in the bar',
  );
  equal(
    page.querySelectorAll('.hm-split.hm-on').length,
    1,
    'the kilometre it is in is marked',
  );
  key('End');
  equal(now(), '30초 차이로 도착', 'at the finish');
  page.remove();
});

await test('a gate that is no longer wanted is closed, also when the next ones come quickly', async () => {
  const closed: string[] = [];
  const ready = new Map<string, () => void>();
  const passage = createPassage(
    document.createElement('div'),
    ({ figure }) =>
      new Promise((done) => {
        ready.set(figure.character, () =>
          done({
            canvas: document.createElement('canvas'),
            play: () => Promise.resolve(),
            skip: () => {},
            close: () => closed.push(figure.character),
          }),
        );
      }),
  );
  const traveller = (character: 'male-a' | 'male-b' | 'male-c') => ({
    person: { shirt: '#ffffff' },
    figure: { shirt: '#ffffff', character },
  });
  const soon = () => new Promise((done) => setTimeout(done));
  passage.prepare(traveller('male-a'));
  ready.get('male-a')!();
  await soon();
  passage.prepare(traveller('male-b'));
  passage.prepare(traveller('male-c'));
  ready.get('male-b')!();
  ready.get('male-c')!();
  await soon();
  equal(closed.sort(), ['male-a', 'male-b'], 'only the last one stays');
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
