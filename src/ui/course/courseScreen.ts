import { groundHeights } from '../../map/ground';
import type { LngLat } from '../../map/routeMap';
import { VWORLD_KEY } from '../../map/vworld';
import { openOverlay } from '../overlay';
import { linePath, PLOT_HEIGHT, PLOT_WIDTH, slideAlong } from '../plot';
import {
  formatClock,
  formatDay,
  formatDuration,
  formatLongDay,
  type UploadedRecord,
} from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { createCourseMap, type Base, type CourseMap } from './courseMap';
import {
  isWholeKm,
  kmSplits,
  recordedHeights,
  slopeAlong,
  slowestKm,
  smoothHeights,
  STEP_M,
  stretches,
  type Split,
} from './courseProfile';
import { openTwinExport } from '../battle/twinExport';
import { readRun, sameCourse, type RecordRun } from './run';
import {
  colourOf,
  formatSlope,
  paceTint,
  slopeTint,
  type TintName,
} from './tints';
import './course.css';

const NO_VALUE = '–';
/** The slowest few spots (stops) are cut off at the bottom, or they would flatten the rest of the curve. */
const CUT_OFF = 0.03;
/** Where the curve lies in its box, so neither end touches the edge. */
const CURVE_BOTTOM = 92;
const CURVE_TALL = 78;

export interface CourseScreenOptions {
  /** Text of the back button: where it leads. */
  backTo?: string;
  /** Every record there is, to compare with the last time on the same course. */
  records?: readonly UploadedRecord[];
  /** Shows the button that compares with that last time. */
  onCompare?(records: UploadedRecord[]): void;
  onClose?(): void;
}

export interface CourseScreen {
  element: HTMLElement;
  course: CourseMap;
  /** Settles once the heights are in (or known to be missing). */
  ready: Promise<void>;
  /** Removes the map and the screen, then calls onClose. */
  close(): void;
}

/** A last bit this short (metres) says nothing about the pace. */
const TELLING_M = 100;
/** How far a split's pace is off the average of the whole run, in seconds a kilometre; above 0 it was slower. */
const offAverage = (split: Split, average: number) =>
  Math.round(split.pace) - Math.round(average);
function offText(split: Split, average: number | null): string {
  if (average === null || split.metres < TELLING_M) return NO_VALUE;
  const seconds = offAverage(split, average);
  return `${seconds > 0 ? '+' : seconds < 0 ? '−' : ''}${Math.abs(seconds)}초`;
}

/** How far the whole kilometres were off the average, on average: how evenly it was run. */
function spread(splits: readonly Split[], average: number | null): string {
  const full = splits.filter(isWholeKm);
  if (average === null || full.length < 2) return NO_VALUE;
  const off = full.reduce(
    (sum, split) => sum + Math.abs(offAverage(split, average)),
    0,
  );
  return `±${Math.round(off / full.length)}초`;
}

/** The newest earlier run on the same course. */
function lastTime(
  run: RecordRun,
  records: readonly UploadedRecord[],
): RecordRun | null {
  return (
    records
      .filter(({ startMs }) => startMs < run.record.startMs)
      .sort((a, b) => b.startMs - a.startMs)
      .map(readRun)
      .find((other) => sameCourse(run, other)) ?? null
  );
}

/** "3초 빠름" for one split against the same one last time; '' when there is none. */
function change(split: Split, before: Split | undefined): string {
  if (!before) return '';
  const seconds = Math.round(
    ((split.pace - before.pace) * split.metres) / 1000,
  );
  if (seconds === 0) return '같음';
  return seconds < 0
    ? `<span class="cs-good">${-seconds}초 빠름</span>`
    : `${seconds}초 느림`;
}

/**
 * One record as a still course: how you ran can be read off the map, the table and the graph without playing anything.
 * Opens on top of `root` and leaves what is under it alone. The record needs at least two points in one part.
 */
export function openCourseScreen(
  root: HTMLElement,
  record: UploadedRecord,
  {
    records = [],
    backTo = '기록 고르기',
    onCompare,
    onClose,
  }: CourseScreenOptions = {},
): CourseScreen {
  const run = readRun(record);
  const { points, metres, paces, splits } = run;
  const last = points.length - 1;
  const before = lastTime(run, records);
  const beforeDay = before && formatDay(before.record.startMs);
  const kmName = (split: Split, i: number) =>
    isWholeKm(split) ? `${i + 1} km` : formatKm(split.metres);

  const element = document.createElement('section');
  element.className = 'course-screen';
  element.setAttribute('aria-label', '코스 기록');
  element.innerHTML = `
    <div class="cs-side">
      <button type="button" class="cs-back btn-plain btn-back">${backTo}</button>
      <h1>${formatLongDay(record.startMs)}</h1>
      <p class="cs-sub">${formatClock(record.startMs)}에 출발했어요</p>
      <dl class="cs-facts">
        <div class="cs-lead"><dt>시간</dt><dd>${formatDuration(run.seconds * 1000)}</dd></div>
        <div><dt>거리</dt><dd>${formatKm(metres)}</dd></div>
        <div><dt>평균</dt><dd>${formatPace(run.pace)}</dd></div>
        <div><dt>페이스 편차</dt><dd class="cs-spread">${spread(splits, run.pace)}</dd></div>
      </dl>
      <table class="cs-splits">
        <thead><tr>
          <th scope="col">구간</th><th scope="col">페이스</th><th scope="col">평균보다</th>
          ${before ? `<th scope="col">${beforeDay}보다</th>` : ''}
        </tr></thead>
        <tbody>${splits
          .map(
            (split, i) => `<tr tabindex="0">
              <th scope="row">${kmName(split, i)}</th>
              <td class="cs-pace">${formatPace(split.pace)}</td>
              <td class="cs-off">${offText(split, run.pace)}</td>
              ${before ? `<td>${change(split, before.splits[i])}</td>` : ''}
            </tr>`,
          )
          .join('')}</tbody>
      </table>
      <p class="cs-note"><span class="cs-why"></span> <span class="cs-no-height"></span></p>
      <div class="cs-foot">
        ${
          before && onCompare
            ? `<button type="button" class="cs-compare btn-main">${beforeDay}과 비교하기</button>`
            : ''
        }
        <button type="button" class="cs-twin btn-plain">기록과 분신 내보내기</button>
      </div>
    </div>
    <div class="cs-map">
      <div class="cs-map-box"></div>
      <div class="tabs cs-tint" role="group" aria-label="코스의 색과 그래프">
        <button type="button" data-tint="pace" aria-pressed="true">페이스</button>
        <button type="button" data-tint="slope" aria-pressed="false" disabled>경사</button>
      </div>
      <div class="tabs cs-base" role="group" aria-label="지도 종류">
        <button type="button" data-base="plain" aria-pressed="true">지도</button>
        ${VWORLD_KEY ? '<button type="button" data-base="photo" aria-pressed="false">위성</button>' : ''}
        <button type="button" data-base="solid" aria-pressed="false">입체</button>
      </div>
    </div>
    <div class="cs-graph">
      <p class="cs-what" aria-hidden="true"></p>
      <p class="cs-key" aria-hidden="true">지도 색 <span></span><i></i><span></span></p>
      <p class="cs-now" aria-live="polite"></p>
      <div class="plot" tabindex="0" role="slider" aria-label="코스 위 위치"
        aria-valuemin="0" aria-valuemax="${Math.round(metres)}" aria-valuenow="0">
        <svg viewBox="0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}" preserveAspectRatio="none" aria-hidden="true">
          <path class="plot-grid" d="M0 ${CURVE_BOTTOM - CURVE_TALL}H${PLOT_WIDTH}M0 ${CURVE_BOTTOM}H${PLOT_WIDTH}" />
          <path class="plot-area" /><path class="plot-line" />
        </svg>
        <span class="plot-y" style="top:${CURVE_BOTTOM - CURVE_TALL}%" aria-hidden="true"></span>
        <span class="plot-y" style="top:${CURVE_BOTTOM}%" aria-hidden="true"></span>
        <i class="plot-cut" hidden></i>
      </div>
      <ol class="cs-km" aria-hidden="true">${kmMarks(metres)}</ol>
    </div>
  `;
  const find = <T extends Element = HTMLElement>(selector: string) =>
    element.querySelector<T>(selector)!;
  const closeOverlay = openOverlay(root, element);

  let tintName: TintName = 'pace';
  let heights: number[] | null = null;
  let slope: number[] | null = null;
  let spot = 0;

  // The map frames the route from its box size, so it is made once the box is on the page.
  const course = createCourseMap(
    find('.cs-map-box'),
    record.segments.flat().map(({ lng, lat }): LngLat => [lng, lat]),
    points,
    { onPoint: point, onNoPhoto: dropPhoto },
  );

  /** Shows one spot of the course on the map and the graph at once. */
  function point(index: number | null): void {
    const cut = find('.plot-cut');
    cut.hidden = index === null;
    if (index === null) {
      course.showSpot(null);
      find('.cs-now').textContent = '';
      return;
    }
    spot = index;
    const { distance } = points[index];
    cut.style.left = `${(distance / metres) * 100}%`;
    const text = [formatPace(paces[index])];
    if (slope) text.push(formatSlope(slope[index]));
    course.showSpot(index, text.join(', '));
    // The value leads, in the type's full colour; where it was read follows.
    const value = document.createElement('b');
    value.textContent = text.join(', ');
    find('.cs-now').replaceChildren(value, ` ${formatKm(distance)}`);
    find('.plot').setAttribute('aria-valuenow', String(Math.round(distance)));
    find('.plot').setAttribute(
      'aria-valuetext',
      `${formatKm(distance)}, ${text.join(', ')}`,
    );
  }

  function showTint(): void {
    const tint = tintName === 'slope' && slope ? slopeTint(slope) : null;
    const { values, ...colours } = tint ?? paceTint(paces);
    course.setColours(
      values.map((value) => colourOf({ values, ...colours }, value)),
    );
    // What the colours on the map mean, said under the map: its two ends and the colours between them.
    const key = find('.cs-key');
    const [from, to] = key.querySelectorAll('span');
    [from.textContent, to.textContent] = tint
      ? ['내리막', '오르막']
      : ['느림', '빠름'];
    key.querySelector('i')!.style.background =
      `linear-gradient(90deg, ${colours.colours.join(', ')})`;
    // The slope curve is the hill itself; its colour on the map says how steep.
    const curve = tint && heights ? heights : values;
    const sorted = [...curve].sort((a, b) => a - b);
    const low = sorted[tint ? 0 : Math.floor(last * CUT_OFF)];
    const high = sorted[last];
    // The two lines the curve lies between, each with its value: the graph can be read without pointing at it.
    const [top, bottom] = element.querySelectorAll('.plot-y');
    const scale = (value: number) =>
      tint ? `${Math.round(value)} m` : colours.text(value);
    top.textContent = scale(high);
    // The slowest few spots are drawn on the bottom line, so it stands for that pace and anything slower.
    bottom.textContent = tint ? scale(low) : `${scale(low)} 이상`;
    find('.cs-what').textContent = tint ? '높이' : '페이스';
    const place = (i: number): [number, number] => [
      (points[i].distance / (metres || 1)) * PLOT_WIDTH,
      CURVE_BOTTOM -
        ((Math.max(curve[i], low) - low) / (high - low || 1)) * CURVE_TALL,
    ];
    const lines: string[] = [];
    const areas: string[] = [];
    // One shape per unbroken stretch: nothing is known while GPS was lost, so that stays a hole.
    for (const [from, to] of stretches(points)) {
      const line = points.slice(from, to + 1).map((_, k) => place(from + k));
      const [start, end] = [line[0][0], line[line.length - 1][0]];
      lines.push(linePath(line));
      areas.push(
        `${linePath([[start, PLOT_HEIGHT], ...line, [end, PLOT_HEIGHT]])}Z`,
      );
    }
    find('.plot-line').setAttribute('d', lines.join(''));
    find('.plot-area').setAttribute('d', areas.join(''));
  }

  /** The watch's own heights when it has them; otherwise the ground under the course. */
  async function loadHeights(): Promise<void> {
    let found = recordedHeights(points);
    try {
      found ??= await groundHeights(points.map(({ at }) => at));
    } catch (error) {
      console.error(error);
    }
    if (closed) return;
    if (!found) {
      find('.cs-no-height').textContent =
        '높이 자료를 불러오지 못해서 경사는 볼 수 없어요.';
      return;
    }
    heights = smoothHeights(points, found);
    slope = slopeAlong(points, heights);
    // Was the slowest kilometre a climb? The table's own stretches, with the rise the heights give each of them.
    const rises = kmSplits(points, heights);
    const withHeights = splits.map((split, i) => ({
      ...split,
      rise: rises[i]?.rise ?? null,
    }));
    find('.cs-why').textContent = slowestKm(withHeights);
    find<HTMLButtonElement>('[data-tint="slope"]').disabled = false;
  }

  function press(group: string, button: HTMLElement): void {
    for (const other of element.querySelectorAll(group)) {
      other.setAttribute('aria-pressed', String(other === button));
    }
  }

  /** The satellite picture is not to be had: its tab stays where it is, switched off, so the tabs beside it do not move under the pointer. */
  function dropPhoto(): void {
    const photo = element.querySelector<HTMLButtonElement>(
      '[data-base="photo"]',
    );
    if (photo) {
      photo.disabled = true;
      photo.setAttribute('aria-pressed', 'false');
    }
    if (!element.querySelector('[data-base][aria-pressed="true"]')) {
      press('[data-base]', find('[data-base="plain"]'));
      course.setBase('plain');
    }
  }

  for (const button of element.querySelectorAll<HTMLElement>('[data-base]')) {
    button.addEventListener('click', () => {
      press('[data-base]', button);
      course.setBase(button.dataset.base as Base);
    });
  }
  for (const button of element.querySelectorAll<HTMLElement>('[data-tint]')) {
    button.addEventListener('click', () => {
      press('[data-tint]', button);
      tintName = button.dataset.tint as TintName;
      showTint();
    });
  }
  element.querySelectorAll('.cs-splits tbody tr').forEach((row, i) => {
    for (const event of ['mouseenter', 'focus']) {
      row.addEventListener(event, () => course.highlight(splits[i]));
    }
    for (const event of ['mouseleave', 'blur']) {
      row.addEventListener(event, () => course.highlight(null));
    }
  });
  slideAlong(find('.plot'), {
    onSlide: (share) =>
      point(Math.min(Math.round((share * metres) / STEP_M), last)),
    now: () => points[spot].distance / (metres || 1),
    onLeave: () => point(null),
  });
  // Reached by keyboard, the graph says where it stands at once; left, it stops saying it.
  find('.plot').addEventListener('focus', () => {
    if (find('.plot').matches(':focus-visible')) point(spot);
  });
  find('.plot').addEventListener('blur', () => point(null));

  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    course.map.remove();
    closeOverlay();
    onClose?.();
  }
  find('.cs-back').addEventListener('click', close);
  find('.cs-twin').addEventListener('click', () => {
    const day = new Date(record.startMs);
    const two = (value: number) => String(value).padStart(2, '0');
    openTwinExport(
      element,
      run,
      `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`,
      record.id,
    );
  });
  element
    .querySelector('.cs-compare')
    ?.addEventListener('click', () => onCompare?.([record, before!.record]));

  find('.cs-why').textContent = slowestKm(splits);
  showTint();
  const ready = loadHeights();
  find('.cs-back').focus({ preventScroll: true });
  return { element, course, ready, close };
}

/** Labels under the graph: the start, then every kilometre, or fewer when they would touch. */
function kmMarks(metres: number): string {
  const km = Math.floor(metres / 1000);
  const step = Math.max(1, Math.ceil(km / 12));
  const marks = ['<li style="left:0">출발</li>'];
  for (let k = step; k <= km; k += step) {
    marks.push(`<li style="left:${(k * 100_000) / metres}%">${k} km</li>`);
  }
  return marks.join('');
}
