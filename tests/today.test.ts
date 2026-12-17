import { openTodayScreen } from '../src/ui/today/todayScreen';
import {
  formatClock,
  formatDay,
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

const wait = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const START_MS = Date.UTC(2026, 0, 1, 22, 12);

/** A made-up 2-minute run heading east, one point a second. Not anyone's real run. */
function madeUpRecord(): UploadedRecord {
  const points = Array.from({ length: 121 }, (_, second) => ({
    lat: 37.52,
    lng: 126.92 + second * 0.00003,
    timestampMs: START_MS + second * 1000,
    elevationMeters: 10,
  }));
  return {
    id: 'made-up',
    fileName: 'made-up.gpx',
    startMs: START_MS,
    endMs: START_MS + 120_000,
    segments: [points],
  };
}

/** Opens the screen in a box of its own, runs `check`, then closes it. */
async function withScreen(
  check: (
    screen: ReturnType<typeof openTodayScreen>,
    root: HTMLElement,
  ) => void | Promise<void>,
  record: UploadedRecord = madeUpRecord(),
): Promise<void> {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = openTodayScreen(root, record);
  try {
    await check(screen, root);
  } finally {
    screen.close();
    root.remove();
  }
}

const text = (element: Element | null) => element?.textContent ?? '(none)';

await test('summary shows its labels with — until the summary calculation lands', () =>
  withScreen(({ element }) => {
    const labels = [...element.querySelectorAll('.td-summary dt')].map(text);
    const values = [...element.querySelectorAll('.td-summary dd')].map(text);
    equal(labels.join(), '거리,총 시간,평균 페이스,고도', 'labels');
    equal(values.join(), '—,—,—,—', 'values');
  }));

await test('title shows the day and start time of the record', () =>
  withScreen(({ element }) => {
    const title = text(element.querySelector('.td-title'));
    assert(title.includes(formatDay(START_MS)), `day in "${title}"`);
    assert(title.includes(formatClock(START_MS)), `time in "${title}"`);
  }));

await test('time shows now and the whole run', () =>
  withScreen(async ({ element }) => {
    await wait(300);
    equal(text(element.querySelector('.td-time')), '0:00 / 2:00', 'time');
    equal(
      element.querySelector<HTMLInputElement>('.td-seek')?.max,
      '120',
      'seek max',
    );
  }));

await test('play button plays and pauses', () =>
  withScreen(async ({ element, clock }) => {
    const play = element.querySelector<HTMLButtonElement>('.td-play')!;
    play.click();
    equal(clock.playing, true, 'playing after first click');
    await wait(300);
    equal(text(play), '일시정지', 'label while playing');
    play.click();
    equal(clock.playing, false, 'playing after second click');
    await wait(300);
    equal(text(play), '재생', 'label while paused');
  }));

await test('speed buttons set the speed and show which one is on', () =>
  withScreen(async ({ element, clock }) => {
    const pressed = () =>
      [...element.querySelectorAll('.td-rates [aria-pressed="true"]')]
        .map(text)
        .join();
    await wait(300);
    equal(clock.rate, 10, 'starting speed');
    equal(pressed(), '×10', 'pressed at start');
    element.querySelector<HTMLButtonElement>('[data-rate="30"]')!.click();
    equal(clock.rate, 30, 'speed');
    await wait(300);
    equal(pressed(), '×30', 'pressed after click');
  }));

await test('moving the slider moves the run', () =>
  withScreen(async ({ element, clock }) => {
    const seek = element.querySelector<HTMLInputElement>('.td-seek')!;
    seek.value = '60';
    seek.dispatchEvent(new Event('input'));
    equal(clock.now(), 60, 'clock');
    await wait(300);
    equal(text(element.querySelector('.td-time')), '1:00 / 2:00', 'time');
  }));

function near(actual: number, expected: number, what: string): void {
  assert(
    Math.abs(actual - expected) < 1e-7,
    `${what}: expected ${expected}, got ${actual}`,
  );
}
/** Longitude of the made-up run at `second`. */
const lngAt = (second: number) => 126.92 + second * 0.00003;

await test('follow keeps the map centred on the avatar; dragging the map stops it', () =>
  withScreen(({ element, map, clock }) => {
    const camera = element.querySelector<HTMLButtonElement>('.td-camera')!;
    const following = () => camera.getAttribute('aria-pressed');
    equal(following(), 'false', 'following at start');
    clock.seek(60);
    camera.click();
    equal(following(), 'true', 'following after click');
    near(map.getCenter().lng, lngAt(60), 'centre when turned on');
    clock.seek(90);
    near(map.getCenter().lng, lngAt(90), 'centre after moving the slider');
    map.fire('dragstart');
    equal(following(), 'false', 'following after dragging the map');
    clock.seek(30);
    near(map.getCenter().lng, lngAt(90), 'centre once no longer following');
  }));

/** Made-up run from the #22 review: ends at 20.25 s with its last point alone in a second trkseg. */
function partSecondRecord(): UploadedRecord {
  const at = (second: number, lng: number) => ({
    lat: 1,
    lng,
    timestampMs: START_MS + second * 1000,
    elevationMeters: null,
  });
  const first = [0, 2, 4, 15, 17, 19, 20].map((second) =>
    at(second, 1 + second * 0.00003),
  );
  return {
    id: 'part-second',
    fileName: 'part-second.gpx',
    startMs: START_MS,
    endMs: START_MS + 20_250,
    segments: [first, [at(20.25, 1.002)]],
  };
}

await test('at the end of a run that ends at 20.25 s, the camera reaches the last point', () =>
  withScreen(({ element, map, clock }) => {
    equal(
      element.querySelector<HTMLInputElement>('.td-seek')?.max,
      '20.25',
      'seek max is the real run time',
    );
    element.querySelector<HTMLButtonElement>('.td-camera')!.click();
    clock.seek(20.25);
    near(map.getCenter().lng, 1.002, 'centre at the end');
  }, partSecondRecord()));

await test('whole view goes back to the route as framed at the start', () =>
  withScreen(({ element, map, clock }) => {
    const start = map.getCenter();
    const camera = element.querySelector<HTMLButtonElement>('.td-camera')!;
    clock.seek(100);
    camera.click();
    camera.click();
    equal(camera.getAttribute('aria-pressed'), 'false', 'following');
    near(map.getCenter().lng, start.lng, 'centre lng');
    near(map.getCenter().lat, start.lat, 'centre lat');
  }));

await test('back closes the screen and its map', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  let closed = 0;
  const screen = openTodayScreen(root, madeUpRecord(), () => closed++);
  try {
    screen.clock.play();
    screen.element.querySelector<HTMLButtonElement>('.td-back')!.click();
    equal(root.querySelector('.today-screen'), null, 'screen left');
    equal(closed, 1, 'onClose calls');
    equal(screen.clock.playing, false, 'still playing');
    equal(
      screen.map.getContainer().querySelector('canvas'),
      null,
      'map canvas left',
    );
  } finally {
    root.remove();
  }
});

await test('keyboard focus moves into the screen and comes back when it closes', () => {
  const root = document.createElement('div');
  const opener = document.createElement('button');
  root.append(opener);
  document.body.append(root);
  opener.focus();
  const screen = openTodayScreen(root, madeUpRecord());
  try {
    equal(
      document.activeElement,
      screen.element.querySelector('.td-play'),
      'focus after opening',
    );
    equal(opener.inert, true, 'what is behind the screen is inert');
    screen.element.querySelector<HTMLButtonElement>('.td-back')!.click();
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
