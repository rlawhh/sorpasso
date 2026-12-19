import { createCourseMap, type CourseMap } from '../course/courseMap';
import { readRun, type RecordRun, type Run } from '../course/run';
import { colourOf, paceTint } from '../course/tints';
import type { LngLat } from '../../map/routeMap';
import { Marker } from 'maplibre-gl';
import { isWholeKm, STEP_M, type Split } from '../course/courseProfile';
import {
  formatDay,
  formatDuration,
  formatLongDay,
  readRecordFiles,
  type UploadedRecord,
  type UploadProblem,
} from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { slideAlong } from '../plot';
import { carried } from '../versus/pairScreen';
import { createPair, type Pair } from '../versus/stage';
import {
  clockAt,
  metresAt,
  setAgainst,
  type Versus,
} from '../versus/versusData';
import {
  formatGap,
  matesOf,
  verdictOf,
  weeksOf,
  type Verdict,
} from './homeData';
import { createPlayer, type Player } from './player';
import { askTwice } from '../twice';
import './home.css';

/** What the page needs of the browser's store of my runs. */
export interface HomeStore {
  listRuns(): Promise<UploadedRecord[]>;
  saveRun(record: UploadedRecord): Promise<void>;
  deleteRun(id: string): Promise<void>;
}

export interface HomeOptions {
  storage?: HomeStore;
  /** Play two runs side by side (the newest first). */
  onReplay?(pair: [UploadedRecord, UploadedRecord]): void;
  /** Look at one run on the map. */
  onCourse?(record: UploadedRecord, all: UploadedRecord[]): void;
  /** Gather people for a battle, on a screen of its own. Not asked when `battle` is given. */
  onBattle?(): void;
  /** Makes the battle line-up, shown inside the app under the battle tab. Asked once, when first opened. */
  battle?(): HTMLElement;
  /** Pick records to look at or compare, on a screen of its own. Not asked when `records` is given. */
  onPick?(): void;
  /** Makes the list of all my records, shown inside the app. Asked every time it is opened: it reads the store itself. */
  records?(): HTMLElement;
  /** Make a twin file of a run, on a sheet. Not asked when `twin` is given. */
  onTwin?(run: RecordRun): void;
  /** Makes the screen of the twin of a run, shown inside the app under its tab: every record has its own. Asked once for a run. */
  twin?(run: RecordRun): HTMLElement;
}

const NOT_KEPT =
  '이 브라우저에 저장하지 못했어요. 창을 닫으면 이 기록은 사라져요.';
const NOT_FORGOTTEN = '지우지 못했어요. 아직 이 브라우저에 남아 있어요.';
const ICON_UP =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>';
const ICON_MARK =
  '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l6 6-6 6" stroke="currentColor" opacity=".4"/><path d="M12 6l6 6-6 6" stroke="#ff4d2e"/></svg>';
/** Made-up runs that come with the app (public/samples). */
const SAMPLES = ['sample-run-1.gpx', 'sample-run-2.gpx'];
const ICON_PAUSE =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
const ICON_PLAY =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';

/**
 * The gap along the course as a picture: the run before is the level line, above it the newest is ahead. The level
 * line lies where both the highest and the lowest of the curve fit, so a run that was behind all the way is drawn
 * as fully as one that was ahead.
 */
export function gapPicture(
  { leads, passed, ahead }: Verdict,
  total: number,
  names: readonly [string, string],
): string {
  const [W, H] = [1296, 330];
  const shape = carried(leads);
  const up = Math.max(...shape, 5);
  const down = Math.max(...shape.map((lead) => -lead), 5);
  const scale = Math.min((H - 70) / (up + down), 30);
  const MID = 40 + up * scale;
  const x = (k: number) => (k / (shape.length - 1)) * W;
  const line = shape
    .map(
      (lead, k) =>
        `${k ? 'L' : 'M'}${x(k).toFixed(1)} ${(MID - lead * scale).toFixed(1)}`,
    )
    .join('');
  const area = `${line}L${W} ${MID}L0 ${MID}Z`;
  const marks = [];
  for (let km = 1; km * 1000 < total; km++) {
    const at = ((km * 1000) / total) * W;
    marks.push(
      `<path d="M${at.toFixed(1)} 0V${H}" class="hm-rule"/><text x="${(at + 8).toFixed(1)}" y="${H - 4}" class="hm-km">${km} km</text>`,
    );
  }
  const cross = passed === null ? null : passed * W;
  const faster = (ahead ?? 0) > 0;
  // The words stand over the crossing, on the side of the level line that has room for them.
  const over = MID >= 170;
  const [here, where] = over ? [MID - 96, MID - 150] : [MID + 150, MID + 96];
  const passing =
    cross === null
      ? ''
      : `<circle cx="${cross.toFixed(1)}" cy="${MID.toFixed(1)}" r="11" class="hm-cross"/>
         <path d="M${cross.toFixed(1)} ${(MID + (over ? -16 : 16)).toFixed(1)}V${(MID + (over ? -84 : 84)).toFixed(1)}" class="hm-stem"/>
         <text x="${(cross + 4).toFixed(1)}" y="${here.toFixed(1)}" text-anchor="${cross > W / 2 ? 'end' : 'start'}" class="hm-here">${faster ? '여기서 앞질렀어요' : '여기서 따라잡혔어요'}</text>
         <text x="${(cross + 4).toFixed(1)}" y="${where.toFixed(1)}" text-anchor="${cross > W / 2 ? 'end' : 'start'}" class="hm-where">${formatKm(passed! * total, 1)}</text>`;
  // How it ended, written at the end of the line: the picture alone must say which way and by how much.
  const last = shape[shape.length - 1];
  const ending =
    ahead === null || Math.round(Math.abs(ahead)) === 0
      ? ''
      : `<text x="${W - 10}" y="${Math.min(Math.max(MID - last * scale + (last > 0 ? -18 : 40), 30), H - 34).toFixed(1)}" text-anchor="end" class="hm-end">${formatGap(ahead)} ${ahead > 0 ? '앞' : '뒤'}</text>`;
  return `<svg viewBox="0 -10 ${W} ${H + 20}" role="img" aria-label="${names[1]}과 비교한 차이">
    <defs>
      <clipPath id="hm-up"><rect x="0" y="-10" width="${W}" height="${(MID + 10).toFixed(1)}"/></clipPath>
      <clipPath id="hm-down"><rect x="0" y="${MID.toFixed(1)}" width="${W}" height="${(H - MID + 10).toFixed(1)}"/></clipPath>
    </defs>
    ${marks.join('')}
    <path d="${area}" class="hm-ahead" clip-path="url(#hm-up)"/>
    <path d="${area}" class="hm-behind" clip-path="url(#hm-down)"/>
    <path d="M0 ${MID.toFixed(1)}H${W}" class="hm-level"/>
    <path d="${line}" class="hm-line"/>
    ${passing}
    ${ending}
  </svg>`;
}

/** The course as a line drawing, the way a running app shows it on a share card. */
function outline({ points }: RecordRun): string {
  const lats = points.map(({ at }) => at[1]);
  const squeeze = Math.cos((lats[0] * Math.PI) / 180);
  const xs = points.map(({ at }) => at[0] * squeeze);
  const [left, top] = [Math.min(...xs), Math.max(...lats)];
  const size = Math.max(Math.max(...xs) - left, top - Math.min(...lats)) || 1;
  const d = points
    .map(
      (_, i) =>
        `${i ? 'L' : 'M'}${(((xs[i] - left) / size) * 100).toFixed(1)} ${(((top - lats[i]) / size) * 100).toFixed(1)}`,
    )
    .join('');
  return `<svg class="hm-outline" viewBox="-6 -6 112 112" aria-hidden="true"><path d="${d}" class="hm-glow"/><path d="${d}"/></svg>`;
}

/** "3 km", or what is left at the end: "마지막 0.62 km". */
const splitName = (split: Split, i: number, every: number, last: boolean) =>
  isWholeKm(split) || !last
    ? `${(i + 1) * every} km`
    : `마지막 ${formatKm(split.metres)}`;

/**
 * The whole app as one page to scroll: what happened (the newest run against my past self), where the gap opened,
 * the days I ran this course, and the way into a battle. Deeper screens open on top of it.
 */
export function createHomePage(options: HomeOptions = {}): HTMLElement {
  const { storage } = options;
  const page = document.createElement('main');
  page.className = 'home';

  let records: UploadedRecord[] = [];
  let baseId: string | null = null;
  let problems: UploadProblem[] = [];
  /** What the last upload brought in, said once. */
  let notice = '';
  /** Which screen is shown; kept while the page is drawn again. */
  let view: 'home' | 'run' | 'battle' | 'records' | 'me' = 'home';
  /** The battle line-up, made once so the people entered stay while other screens are looked at. */
  let lineup: HTMLElement | null = null;
  /** The twin screens made so far, by the record they are for, and the record whose twin is shown. */
  const twins = new Map<string, HTMLElement>();
  let twinOf: string | null = null;
  const runs = new Map<string, RecordRun>();
  const runOf = (record: UploadedRecord) => {
    if (!runs.has(record.id)) runs.set(record.id, readRun(record));
    return runs.get(record.id)!;
  };

  /** The runners of the first screen; taken away before the page is drawn again. */
  let pair: Pair | null = null;
  let player: Player | null = null;
  let course: CourseMap | null = null;
  let watching: IntersectionObserver | null = null;
  let drawn = 0;
  function closeStage(): void {
    drawn++;
    player?.close();
    player = null;
    pair?.close();
    pair = null;
    course?.map.remove();
    course = null;
    dots = [];
    moved = null;
    watching?.disconnect();
    watching = null;
  }

  async function take(files: File[]): Promise<void> {
    if (files.length === 0) return;
    const read = await readRecordFiles(
      files,
      new Set(records.map(({ id }) => id)),
    );
    problems = read.problems;
    notice = read.added.length ? `기록 ${read.added.length}개를 올렸어요.` : '';
    for (const record of read.added) {
      records.push(record);
      try {
        await storage?.saveRun(record);
      } catch (error) {
        console.error(error);
        problems.push({ fileName: record.fileName, message: NOT_KEPT });
      }
    }
    show();
  }

  /** Two made-up runs on one course, for whoever has no file at hand: read and kept like any upload. */
  async function trySamples(): Promise<void> {
    try {
      const files = await Promise.all(
        SAMPLES.map(async (name) => {
          const answer = await fetch(
            `${import.meta.env.BASE_URL}samples/${name}`,
          );
          if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
          return new File([await answer.blob()], name);
        }),
      );
      await take(files);
    } catch (error) {
      console.error(error);
      problems = [
        {
          fileName: '샘플 기록',
          message: '불러오지 못했어요. 다시 눌러 주세요.',
        },
      ];
      show();
    }
  }

  async function forget(record: UploadedRecord): Promise<void> {
    try {
      await storage?.deleteRun(record.id);
    } catch (error) {
      console.error(error);
      problems = [{ fileName: record.fileName, message: NOT_FORGOTTEN }];
      show();
      return;
    }
    records = records.filter((other) => other !== record);
    runs.delete(record.id);
    problems = [];
    show();
  }

  const icon = (path: string) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  /** The app's tab bar, stood on its side for a wide screen; the round button is the main thing to do. */
  const rail = (some: boolean) => `
    <nav class="hm-rail" aria-label="화면">
      <span class="hm-logo" aria-label="Sorpasso">${ICON_MARK}</span>
      <button type="button" class="hm-tab hm-to-home" aria-current="page">${icon('M4 11l8-7 8 7v9H4z M10 20v-6h4v6')}홈</button>
      ${some ? `<button type="button" class="hm-tab hm-to-records">${icon('M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01')}기록</button>` : ''}
      <button type="button" class="hm-tab hm-battle hm-to-battle">${icon('M5 21V4 M5 4h11l-2 4 2 4H5')}대결</button>
      ${some ? `<button type="button" class="hm-tab hm-twin hm-to-me">${icon('M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4 21c1-4 4.5-6 8-6s7 2 8 6')}내 분신</button>` : ''}
      <label class="hm-upload hm-add" aria-label="기록 올리기">${icon('M12 5v14M5 12h14')}
        <input type="file" class="hm-file" multiple accept=".gpx,.fit" />
      </label>
      <span class="hm-add-name" aria-hidden="true">올리기</span>
    </nav>`;
  /** A file's name is whatever its owner called it: shown as text, never read as markup. */
  const plain = (words: string) =>
    words.replace(
      /[&<>"']/g,
      (sign) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[sign]!,
    );
  const trouble = () =>
    `${
      problems.length
        ? `<ul class="hm-problems" aria-live="polite">${problems.map(({ fileName, message }) => `<li>${plain(fileName)}: ${plain(message)}</li>`).join('')}</ul>`
        : ''
    }${notice ? `<p class="hm-note" role="status">${notice}</p>` : ''}`;
  const battleCard = () => `
    <div class="hm-card hm-invite">
      <span class="hm-k">대결</span>
      <b>친구랑<br>붙어 보기</b>
      <div class="hm-track" aria-hidden="true"></div>
      <button type="button" class="hm-pill hm-dark hm-battle">${ICON_PLAY}대결하러 가기</button>
    </div>`;

  function show(): void {
    closeStage();
    const all = records.map(runOf).filter(({ points }) => points.length > 1);
    const newest =
      [...all].sort((a, b) => b.record.startMs - a.record.startMs)[0] ?? null;

    if (!newest) {
      page.innerHTML = `
        ${rail(false)}
        <div class="hm-main">
          ${trouble()}
          <section class="hm-view hm-home">
            <div class="hm-card hm-first">
              <h1>과거의 나를 추월하다</h1>
              <p class="hm-say">시계나 러닝 앱에서 내보낸 GPX·FIT 파일을 올리면, 지난 나와 나란히 달리게 해 줘요.</p>
              <div class="hm-ways">
                <label class="hm-upload hm-pill hm-accent">${ICON_UP}첫 기록 올리기
                  <input type="file" class="hm-file" multiple accept=".gpx,.fit" />
                </label>
                <button type="button" class="hm-pill hm-outline hm-sample">샘플 기록으로 먼저 보기</button>
              </div>
              <p class="hm-howto">파일은 이렇게 받아요. 스트라바와 가민 커넥트는 웹에서 활동을 열고, 내보내기 메뉴에서 GPX를 고르면 돼요. 샘플은 지어낸 기록 두 개이고, 기록 탭에서 지울 수 있어요.</p>
            </div>
            ${battleCard()}
          </section>
          <section class="hm-view hm-arena" hidden></section>
          <section class="hm-view hm-records" hidden></section>
        </div>`;
      wire(null, null, all);
      return;
    }

    const mates = matesOf(newest, all);
    const base =
      mates.find(
        ({ record }) => record.id === baseId && record !== newest.record,
      ) ??
      mates[1] ??
      null;
    const days: [string, string] = [
      formatDay(newest.record.startMs),
      base ? formatDay(base.record.startMs) : '',
    ];
    const versus = base ? setAgainst([newest, base], days) : null;
    const said = versus ? verdictOf(versus, days) : null;
    const slowest = Math.max(...mates.map(({ seconds }) => seconds));
    const [km, unit] = formatKm(newest.metres).split(' ');
    const today = new Date();
    const weeks = weeksOf(
      all.map(({ record, metres }) => ({ startMs: record.startMs, metres })),
      today.getTime(),
    );
    const most = Math.max(...weeks, 1);
    const month = today.getMonth();
    const inMonth = all.filter(({ record }) => {
      const day = new Date(record.startMs);
      return (
        day.getMonth() === month && day.getFullYear() === today.getFullYear()
      );
    });
    const fastestDay = Math.min(...mates.map(({ seconds }) => seconds));
    const fastest = versus
      ? Math.min(...versus.splits[0].map(({ pace }) => pace))
      : 1;
    // The bars run from the slowest kilometre (short) to the fastest (full), so they can be told apart.
    const slowestSplit = versus
      ? Math.max(...versus.splits[0].map(({ pace }) => pace))
      : 1;

    page.innerHTML = `
      ${rail(true)}
      <div class="hm-main">
        ${trouble()}
        <section class="hm-view hm-home">
          <header class="hm-head"><p class="hm-title">홈</p></header>
          <div class="hm-grid">
            <div class="hm-card hm-versus">
              <span class="hm-k">지난 나와 비교</span>
              <div class="hm-slot">${
                versus
                  ? `<div class="hm-stage"><canvas aria-hidden="true"></canvas><span class="hm-tag"></span><span class="hm-tag"></span><b class="hm-apart"></b><b class="hm-flash" aria-hidden="true"></b></div>`
                  : ''
              }</div>
              <p class="hm-lead" aria-live="off">${said ? said.lead : days[0]}</p>
              <h1>${said ? said.head : `${formatKm(newest.metres)}를 달렸어요`}</h1>
              <p class="hm-say">${said ? said.say : '같은 길을 한 번 더 달리면 지난 나와 나란히 달리게 할 수 있어요.'}</p>
              ${
                said && said.ahead !== null
                  ? `<div class="hm-foot"><b class="hm-stat-diff">${said.ahead > 0 ? '−' : '+'}${formatGap(said.ahead)}</b><button type="button" class="hm-pill hm-light hm-to-run hm-go">${ICON_PLAY}같이 달려 보기</button></div>`
                  : ''
              }
            </div>
            <div class="hm-card hm-latest">
              ${outline(newest)}
              <span class="hm-k">최근 달리기 · ${formatLongDay(newest.record.startMs)}</span>
              <div class="hm-big">${km}<small> ${unit}</small></div>
              <dl class="hm-row">
                <div><dd>${formatDuration(newest.seconds * 1000)}</dd><dt>시간</dt></div>
                <div><dd>${formatPace(newest.pace)}</dd><dt>1 km 페이스</dt></div>
                <div><dd>${mates.length}번</dd><dt>이 길을 달린 횟수</dt></div>
              </dl>
              <button type="button" class="hm-pill hm-outline hm-course">코스 보기</button>
            </div>
            <div class="hm-card hm-month">
              <span class="hm-k">${month + 1}월</span>
              <div class="hm-mid">${formatKm(inMonth.reduce((sum, { metres }) => sum + metres, 0))}</div>
              <span class="hm-k">${inMonth.length}번 달렸어요</span>
              <div class="hm-weeks">${weeks.map((metres, i) => `<div><i style="height:${Math.max((metres / most) * 100, 4).toFixed(0)}%"${i === 3 ? ' class="hm-this"' : ''}></i><small>${['3주 전', '2주 전', '지난주', '이번 주'][i]}</small></div>`).join('')}</div>
            </div>
            <div class="hm-card hm-days">
              <span class="hm-k">이 길을 달린 날 · 빠를수록 막대가 길어요</span>
              <ol>
                ${mates
                  .map((run) => {
                    const state =
                      run === newest ? 'new' : run === base ? 'base' : '';
                    return `<li class="hm-day${state ? ` hm-${state}` : ''}">
                      <b>${formatDay(run.record.startMs)}</b>
                      <span class="hm-bar"><span style="width:${(slowest > fastestDay ? 40 + ((slowest - run.seconds) / (slowest - fastestDay)) * 60 : 100).toFixed(1)}%"></span></span>
                      <span class="hm-time">${formatDuration(run.seconds * 1000)}</span>
                      ${state === 'new' ? '<span class="hm-chip hm-good">가장 최근</span>' : state === 'base' ? '<span class="hm-chip hm-ink">비교 중</span>' : '<button type="button" class="hm-chip hm-with">이 날과 비교</button>'}
                      <button type="button" class="hm-forget" aria-label="${formatDay(run.record.startMs)} 기록 지우기">지우기</button>
                    </li>`;
                  })
                  .join('')}
              </ol>
              <p class="hm-more">${all.length > mates.length ? `다른 길 기록 ${all.length - mates.length}개.` : '기록은 이 브라우저에만 저장돼요.'} <button type="button" class="hm-pick">여러 기록 비교하기</button></p>
            </div>
            ${battleCard()}
          </div>
        </section>
        <section class="hm-view hm-run" hidden>
          <header class="hm-head"><h2>${formatLongDay(newest.record.startMs)} 달리기</h2><button type="button" class="hm-pill hm-outline hm-twin">기록과 분신 내보내기</button></header>
          <div class="hm-grid">
            <div class="hm-card hm-mapcard">
              <div class="hm-mapbox"></div>
              <div class="hm-legend">느림<i></i>빠름</div>
              ${
                versus && said
                  ? `<div class="hm-player" role="group" aria-label="다시 보기">
                      <button type="button" class="hm-play" aria-label="달리기"></button>
                      <b class="hm-clock">0:00</b>
                      <div class="hm-scrub" tabindex="0" role="slider" aria-label="달린 거리" aria-valuemin="0" aria-valuemax="100"><i class="hm-fill"></i>${said.passed ? `<i class="hm-tick" style="left:${(said.passed * 100).toFixed(1)}%"></i>` : ''}<i class="hm-knob"></i></div>
                      <span class="hm-at"></span>
                      <span class="hm-now"></span>
                      <button type="button" class="hm-speed">천천히 보기</button>
                    </div>`
                  : ''
              }
            </div>
            <div class="hm-col">
              ${versus ? '<div class="hm-card hm-stagecard"><div class="hm-slot"></div></div>' : ''}
              <div class="hm-tiles">
                <div class="hm-card"><span class="hm-k">거리</span><b>${formatKm(newest.metres)}</b></div>
                <div class="hm-card"><span class="hm-k">시간</span><b>${formatDuration(newest.seconds * 1000)}</b></div>
                <div class="hm-card"><span class="hm-k">1 km 페이스</span><b>${formatPace(newest.pace)}</b></div>
                ${said && said.ahead !== null ? `<div class="hm-card hm-hot"><span class="hm-k">${days[1]}보다</span><b>${said.ahead > 0 ? '−' : '+'}${formatGap(said.ahead)}</b></div>` : `<div class="hm-card"><span class="hm-k">이 길</span><b>${mates.length}번째</b></div>`}
              </div>
              ${
                versus && said
                  ? `<div class="hm-card hm-splitcard">
                      <span class="hm-k">구간별 페이스 · ${days[1]}과 비교</span>
                      ${versus.splits[0]
                        .map((split, i, list) => {
                          const other = versus.splits[1][i];
                          const seconds = other
                            ? Math.round(
                                ((split.pace - other.pace) * split.metres) /
                                  1000,
                              )
                            : null;
                          const note =
                            seconds === null
                              ? ''
                              : seconds === 0
                                ? '같음'
                                : `${formatGap(seconds)} ${seconds < 0 ? '빠름' : '느림'}`;
                          return `<div class="hm-split${seconds !== null && seconds < 0 ? ' hm-fast' : ''}"><span>${splitName(split, i, versus.every, i === list.length - 1)}</span><i style="width:${(slowestSplit > fastest ? 40 + ((slowestSplit - split.pace) / (slowestSplit - fastest)) * 60 : 100).toFixed(0)}%"></i><b>${formatPace(split.pace)}</b><em>${note}</em></div>`;
                        })
                        .join('')}
                    </div>
                    <div class="hm-card hm-gap">
                      <span class="hm-k">차이가 벌어진 곳 · 위가 앞, 아래가 뒤 (초) · 끌어서 옮길 수 있어요</span>
                      <div class="hm-plot" tabindex="0" role="slider" aria-label="달린 거리" aria-valuemin="0" aria-valuemax="100">
                        ${gapPicture(said, versus.total, days)}
                        <i class="hm-veil"></i><i class="hm-cut"></i>
                      </div>
                    </div>`
                  : ''
              }
            </div>
          </div>
        </section>
        <section class="hm-view hm-arena" hidden></section>
        <section class="hm-view hm-records" hidden></section>
        <section class="hm-view hm-me" hidden></section>
      </div>`;
    wire(newest, base, all, versus, mates, said);
    // The cards come in once. After that a tab coming back, or one row changing, does not play it all again.
    if (!page.classList.contains('hm-seen'))
      window.setTimeout(() => page.classList.add('hm-seen'), 1000);
  }

  function wire(
    newest: RecordRun | null,
    base: RecordRun | null,
    all: RecordRun[],
    versus: Versus | null = null,
    mates: RecordRun[] = [],
    said: Verdict | null = null,
  ): void {
    const on = (selector: string, act: (index: number) => void) =>
      page
        .querySelectorAll<HTMLElement>(selector)
        .forEach((element, index) =>
          element.addEventListener('click', () => act(index)),
        );
    page
      .querySelectorAll<HTMLInputElement>('.hm-upload input')
      .forEach((input) =>
        input.addEventListener('change', () => {
          void take([...(input.files ?? [])]);
          input.value = '';
        }),
      );
    // Three screens, as in an app: the home cards, one run on the map, and the battle. The runners go with theirs.
    const views = {
      home: page.querySelector<HTMLElement>('.hm-home'),
      run: page.querySelector<HTMLElement>('.hm-run'),
      battle: page.querySelector<HTMLElement>('.hm-arena'),
      records: page.querySelector<HTMLElement>('.hm-records'),
      me: page.querySelector<HTMLElement>('.hm-me'),
    };
    const go = (to: typeof view): void => {
      const shown = views[to];
      if (!shown) return;
      // Records may have been thrown away on the list: the store is read again before anything else is shown.
      if (view === 'records' && to !== 'records') {
        view = to;
        void restore();
        return;
      }
      view = to;
      for (const screen of Object.values(views))
        if (screen) screen.hidden = screen !== shown;
      page.querySelectorAll('.hm-rail .hm-tab').forEach((tab) => {
        // One run played against another is still a matter of records.
        if (tab.classList.contains(`hm-to-${to === 'run' ? 'records' : to}`))
          tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
      });
      // What an upload said belongs to the screen it was said on.
      if (problems.length || notice) {
        problems = [];
        notice = '';
        page.querySelector('.hm-problems')?.remove();
        page.querySelector('.hm-note')?.remove();
      }
      if (to === 'battle') {
        lineup ??= options.battle?.() ?? null;
        if (lineup && lineup.parentElement !== shown) shown.append(lineup);
      } else if (to === 'records') {
        const list = options.records?.();
        if (list) shown.replaceChildren(list);
      } else if (to === 'me') {
        showTwin(shown);
      } else {
        const slot = shown.querySelector('.hm-slot');
        const stage = page.querySelector('.hm-stage');
        if (slot && stage) slot.append(stage);
        pair?.resize();
      }
      if (to === 'run') {
        // The whole run, from the start line: the passing is what there is to see.
        player?.seek(0);
        player?.play();
      } else {
        player?.pause();
        if (to === 'home') player?.seek(pictured);
      }
      page.querySelector('.hm-main')?.scrollTo({ top: 0 });
    };
    on('.hm-battle', () =>
      options.battle ? go('battle') : options.onBattle?.(),
    );
    // The home card shows a moment just after the lead changed hands, where the two still fit in one picture.
    const pictured = Math.min((said?.passed ?? 0.4) + 0.06, 1);
    on('.hm-to-home', () => go('home'));
    on('.hm-to-run', () => go('run'));
    // The tab is the list of everything I ran; without a list to show, the newest run.
    on('.hm-to-records', () => go(options.records ? 'records' : 'run'));
    /** Every record has a twin of its own: the records to choose from, newest first, and the twin of the one chosen. */
    const showTwin = (shown: HTMLElement): void => {
      if (!options.twin || all.length === 0) return;
      const whose = [...all].sort(
        (a, b) => b.record.startMs - a.record.startMs,
      );
      const run = whose.find(({ record }) => record.id === twinOf) ?? whose[0];
      if (!twins.has(run.record.id))
        twins.set(run.record.id, options.twin(run));
      const choice = document.createElement('div');
      choice.className = 'hm-whose';
      choice.setAttribute('role', 'group');
      choice.setAttribute('aria-label', '어느 기록의 분신인지');
      for (const other of whose) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(other === run));
        button.innerHTML = `<b>${formatDay(other.record.startMs)}</b>${formatKm(other.metres)}`;
        button.addEventListener('click', () => {
          twinOf = other.record.id;
          showTwin(shown);
        });
        choice.append(button);
      }
      const screen = twins.get(run.record.id)!;
      shown.replaceChildren(choice, screen);
      // Under the screen's own title, where one is: the title comes first on every tab.
      screen.querySelector('.twin-head')?.after(choice);
    };
    on('.hm-sample', () => void trySamples());
    on('.hm-pick', () =>
      options.records ? go('records') : options.onPick?.(),
    );
    // Drawn again (a record came in, or the store was read again): the screen that was open stays open.
    const kept = view;
    view = 'home';
    if (kept !== 'home' && views[kept]) go(kept);
    if (!newest) return;
    const everyone = all.map(({ record }) => record);
    on('.hm-twin', () => (options.twin ? go('me') : options.onTwin?.(newest)));
    on('.hm-course', () => options.onCourse?.(newest.record, everyone));
    on(
      '.hm-replay',
      () => base && options.onReplay?.([newest.record, base.record]),
    );
    page
      .querySelectorAll<HTMLButtonElement>('.hm-forget')
      .forEach((button, index) =>
        askTwice(button, () => void forget(mates[index].record)),
      );
    page.querySelectorAll<HTMLElement>('.hm-day').forEach((row, index) =>
      row.querySelector('.hm-with')?.addEventListener('click', () => {
        baseId = mates[index].record.id;
        show();
      }),
    );
    bringMap(newest, versus);
    if (versus && said) void replay(versus, said);
  }

  /** Where a run is on the earth after some seconds. */
  const spotOf = (run: Run, seconds: number): LngLat => {
    const metres = metresAt(run, seconds);
    const points = run.points;
    const i = Math.min(Math.floor(metres / STEP_M), points.length - 2);
    const [a, b] = [
      points[Math.max(i, 0)],
      points[Math.max(i, 0) + 1] ?? points[points.length - 1],
    ];
    const f =
      b.distance > a.distance
        ? (metres - a.distance) / (b.distance - a.distance)
        : 0;
    const t = Math.min(Math.max(f, 0), 1);
    return [
      a.at[0] + (b.at[0] - a.at[0]) * t,
      a.at[1] + (b.at[1] - a.at[1]) * t,
    ];
  };
  let dots: Marker[] = [];

  /** The course on the real map, made when its screen is first scrolled to: a map costs too much to make unseen. */
  function bringMap(newest: RecordRun, versus: Versus | null): void {
    const box = page.querySelector<HTMLElement>('.hm-mapbox');
    if (!box || !('IntersectionObserver' in window)) return;
    const mine = drawn;
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        near.disconnect();
        if (mine !== drawn) return;
        try {
          course = createCourseMap(
            box,
            newest.record.segments
              .flat()
              .map(({ lng, lat }): LngLat => [lng, lat]),
            newest.points,
            { onPoint: () => {}, onNoPhoto: () => {} },
          );
        } catch (error) {
          // No map (no WebGL): the page still says everything in words and numbers.
          console.error(error);
          return;
        }
        // The page scrolls; the map must not swallow the wheel.
        course.map.scrollZoom.disable();
        const tint = paceTint(newest.paces);
        const made = course;
        made.map.once('load', () => {
          if (mine !== drawn) return;
          made.setColours(tint.values.map((value) => colourOf(tint, value)));
          dots = (versus ? [1, 0] : []).map((lane) => {
            const dot = document.createElement('i');
            dot.className = `hm-dot${lane ? '' : ' hm-mine'}`;
            return new Marker({ element: dot })
              .setLngLat(spotOf(versus!.runs[lane], 0))
              .addTo(made.map);
          });
          moved?.();
        });
      },
      { rootMargin: '200px' },
    );
    near.observe(box);
    const before = watching;
    watching = {
      disconnect() {
        near.disconnect();
        before?.disconnect();
      },
    } as IntersectionObserver;
  }

  /** Whatever follows the player: set once it exists. */
  let moved: (() => void) | null = null;

  /**
   * The replay that the whole page follows: the two runners in the first screen, the dots on the map, the graph and
   * the numbers all stand at the same moment, and one bar at the bottom (or a drag along the graph) moves them.
   */
  async function replay(versus: Versus, said: Verdict): Promise<void> {
    const mine = drawn;
    const { runs, total, names } = versus;
    const find = <T extends HTMLElement>(selector: string) =>
      page.querySelector<T>(selector)!;
    const [
      lead,
      apart,
      flash,
      clock,
      at,
      now,
      fill,
      knob,
      veil,
      cut,
      play,
      speed,
    ] = [
      '.hm-lead',
      '.hm-apart',
      '.hm-flash',
      '.hm-clock',
      '.hm-at',
      '.hm-now',
      '.hm-fill',
      '.hm-knob',
      '.hm-veil',
      '.hm-cut',
      '.hm-play',
      '.hm-speed',
    ].map((selector) => find(selector));
    const tags = page.querySelectorAll<HTMLElement>('.hm-tag');
    const splits = page.querySelectorAll<HTMLElement>('.hm-split');
    const ends = versus.splits[0].map(
      ({ to }) => runs[0].points[to]?.distance ?? total,
    );
    const gapAt = (metres: number) => {
      const time = clockAt(versus, metres);
      return metresAt(runs[0], time) - metresAt(runs[1], time);
    };
    const shape = carried(said.leads);
    const widest = Math.max(
      ...shape.map((_, k) => Math.abs(gapAt((k / (shape.length - 1)) * total))),
      6,
    );
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let side = 0;
    let flashing = 0;

    const made = createPlayer(total, () => moved?.());
    player = made;
    moved = () => {
      if (mine !== drawn) return;
      const metres = made.metres;
      const share = total > 0 ? metres / total : 0;
      const time = clockAt(versus, metres);
      const gap = gapAt(metres);
      const ahead = said.leads[Math.round(share * (said.leads.length - 1))];
      const done = metres >= total;

      // The first screen: the runners, and one line that says what is going on right now.
      const spots = pair?.draw(gap, still ? 0.3 : made.strides);
      // Side by side the two names would lie on each other: the second one moves up a line.
      const close = spots ? Math.abs(spots[0].x - spots[1].x) < 96 : false;
      spots?.forEach(({ x, head }, i) => {
        tags[i].style.transform =
          `translate(${x}px, ${head}px) translate(-50%, ${close && i ? -290 : -160}%)`;
      });
      const who = (seconds: number) =>
        `${names[seconds > 0 ? 0 : 1]}이 ${formatGap(seconds)} 앞`;
      const live =
        metres <= 0
          ? '출발선'
          : done
            ? said.ahead === null
              ? '도착'
              : Math.abs(said.ahead) < 0.5
                ? '같이 도착'
                : `${formatGap(said.ahead)} 차이로 도착`
            : ahead === null || ahead === undefined
              ? 'GPS가 끊긴 곳'
              : Math.abs(ahead) < 0.5
                ? '나란히'
                : who(ahead);
      lead.textContent = done ? said.lead : `${formatKm(metres)} · ${live}`;
      lead.classList.toggle('hm-behind-now', !done && (ahead ?? 0) < -0.5);
      apart.textContent =
        Math.abs(gap) < 1 ? '나란히' : `${Math.round(Math.abs(gap))} m 차이`;
      now.textContent = live;

      // The lead changing hands is the moment the whole app is about: say it once, loudly.
      const sign = Math.sign(
        shape[Math.round(share * (shape.length - 1))] ?? 0,
      );
      // Shouted only while the run is playing: standing at a spot, or being put there by hand, passes nobody.
      if (
        made.playing &&
        made.playing &&
        side !== 0 &&
        sign !== 0 &&
        sign !== side
      ) {
        flash.textContent = sign > 0 ? '앞질렀어요' : '따라잡혔어요';
        flash.classList.remove('hm-go');
        void flash.offsetWidth;
        flash.classList.add('hm-go');
        clearTimeout(flashing);
        flashing = window.setTimeout(
          () => flash.classList.remove('hm-go'),
          1800,
        );
      }
      if (sign !== 0) side = sign;

      // The bar, the graph and the kilometres.
      clock.textContent = formatDuration(time * 1000);
      at.textContent = `${formatKm(metres)} / ${formatKm(total)}`;
      fill.style.transform = `scaleX(${share})`;
      knob.style.left = cut.style.left = `${share * 100}%`;
      veil.style.left = `${share * 100}%`;
      veil.hidden = done;
      const current = done ? -1 : ends.findIndex((end) => metres < end);
      splits.forEach((split, i) =>
        split.classList.toggle('hm-on', i === current),
      );
      play.innerHTML = made.playing ? ICON_PAUSE : ICON_PLAY;
      play.setAttribute(
        'aria-label',
        made.playing ? '멈추기' : done ? '처음부터 달리기' : '이어서 달리기',
      );
      for (const slider of [find('.hm-scrub'), find('.hm-plot')]) {
        slider.setAttribute('aria-valuenow', String(Math.round(share * 100)));
        slider.setAttribute('aria-valuetext', `${formatKm(metres)}, ${live}`);
      }

      // The map: both where they were at this moment.
      dots.forEach((dot, i) => dot.setLngLat(spotOf(runs[i ? 0 : 1], time)));
    };

    play.addEventListener('click', () =>
      made.playing ? made.pause() : made.play(),
    );
    speed.addEventListener('click', () => {
      made.pace = made.pace > 30 ? 24 : 72;
      speed.textContent = made.pace > 30 ? '빠르게 보기' : '천천히 보기';
    });
    for (const slider of [find('.hm-scrub'), find('.hm-plot')]) {
      slideAlong(slider, {
        onSlide: (share) => made.seek(share),
        now: () => (total > 0 ? made.metres / total : 0),
      });
    }
    moved();

    const canvas = page.querySelector<HTMLCanvasElement>('.hm-stage canvas');
    if (canvas) {
      try {
        const runners = await createPair(canvas, widest);
        if (mine !== drawn) {
          runners.close();
          return;
        }
        pair = runners;
        tags.forEach((tag, i) => (tag.textContent = names[i]));
        page.querySelector('.hm-stage')!.classList.add('hm-ready');
        const size = new ResizeObserver(() => {
          pair?.resize();
          moved?.();
        });
        size.observe(canvas);
        const before = watching;
        watching = {
          disconnect() {
            size.disconnect();
            before?.disconnect();
          },
        } as IntersectionObserver;
      } catch (error) {
        // Without 3D the page still says everything in words and numbers.
        console.error(error);
      }
    }
    // It opens running: this is something to watch, not a report to read.
    // It waits on the home card at a telling moment; opening the run plays it from where it stands.
    if (mine === drawn) made.seek(Math.min((said.passed ?? 0.4) + 0.06, 1));
    // Drawn again while the run was open: it goes on playing.
    if (mine === drawn && view === 'run') made.play();
  }

  /** What the store holds now. */
  async function restore(): Promise<void> {
    try {
      const kept = await storage?.listRuns();
      if (kept) records = [...kept];
    } catch (error) {
      console.error(error);
    }
    show();
  }

  show();
  if (storage) void restore();
  return page;
}
