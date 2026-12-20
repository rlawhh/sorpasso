import { createCourseMap, type CourseMap } from '../course/courseMap';
import { readRun, type RecordRun, type Run } from '../course/run';
import { colourOf, paceTint } from '../course/tints';
import type { LngLat } from '../../map/routeMap';
import { Marker } from 'maplibre-gl';
import { STEP_M } from '../course/courseProfile';
import {
  formatDay,
  formatDuration,
  formatLongDay,
  readRecordFiles,
  type UploadedRecord,
  type UploadProblem,
} from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { plain, probeAlong, slideAlong } from '../plot';
import { carried } from '../versus/pairScreen';
import { gapTable } from '../versus/splitTable';
import { createPair, type Pair } from '../versus/stage';
import {
  aheadOnStage,
  clockAt,
  metresAt,
  newestLeadAt,
  setAgainst,
  type Versus,
} from '../versus/versusData';
import {
  beforeOf,
  formatGap,
  greetingOf,
  matesOf,
  stretchesOf,
  verdictOf,
  weeksOf,
  type Verdict,
} from './homeData';
import { createChange } from './change';
import { createFlight } from './flight';
import { createOpening, type Opening } from './opening';
import { createPlayer, type Player } from './player';
import { askTwice } from '../twice';
import { readLook, readPerson, type PersonLook } from '../battle/looks';
import { HOURS, LIGHTS, skyline } from '../stadium';
import { routeGlyph } from '../upload/routeGlyph';
import shotA from './art/run-1.jpg';
import shotB from './art/run-2.jpg';
import shotC from './art/run-3.jpg';
import shotD from './art/run-4.jpg';
import './home.css';

/** What the page needs of the browser's store of my runs. */
export interface HomeStore {
  listRuns(): Promise<UploadedRecord[]>;
  saveRun(record: UploadedRecord): Promise<void>;
  deleteRun(id: string): Promise<void>;
}

export interface HomeOptions {
  storage?: HomeStore;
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
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>';
const ICON_MARK =
  '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l6 6-6 6" stroke="currentColor" opacity=".4"/><path d="M12 6l6 6-6 6" style="stroke:var(--today)"/></svg>';
/** Made-up runs that come with the app (public/samples). */
const SAMPLES = ['sample-run-1.gpx', 'sample-run-2.gpx'];
// The same two drawings as the comparison screens (versus/playback.ts).
const ICON_PAUSE =
  '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="3"/></svg>';
const ICON_PLAY =
  '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>';
/** The grounds my last runs are shown on, in this order. Photos of nobody in particular (public domain). */
const SHOTS = [shotA, shotB, shotC, shotD];
/** What I wear on home when nothing was picked for a run. */
const PLAIN: PersonLook = {
  shirt: '#ffffff',
  bottom: '#33373a',
  shoes: '#3b4144',
};
/** Under this there is no course to fly along. */
const SHORTEST_FLIGHT_M = 300;
/** "20분 29초", "1시간 2분 5초": a time as people say it. */
const spoken = (seconds: number) => {
  const whole = Math.round(seconds);
  const [hours, minutes] = [Math.floor(whole / 3600), Math.floor(whole / 60)];
  return `${hours ? `${hours}시간 ` : ''}${minutes % 60}분 ${String(whole % 60).padStart(2, '0')}초`;
};
/** A figure with its unit: whatever is not a number is set smaller beside it. */
const figure = (words: string) =>
  words.replace(/[^\d\s.:'"–]+/g, '<small>$&</small>');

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
  const [W, H] = [900, 170];
  const shape = carried(leads);
  const up = Math.max(...shape, 5);
  const down = Math.max(...shape.map((lead) => -lead), 5);
  const scale = Math.min((H - 56) / (up + down), 16);
  const MID = 28 + up * scale;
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
    // The kilometres are named on the ruler above; here they are only lines to read down.
    marks.push(`<path d="M${at.toFixed(1)} -10V${H + 10}" class="hm-rule"/>`);
  }
  const cross = passed === null ? null : passed * W;
  const faster = (ahead ?? 0) > 0;
  // The words stand over the crossing, on the side of the level line that has room for them.
  const over = MID >= H / 2;
  const [here, where] = over ? [MID - 44, MID - 64] : [MID + 66, MID + 46];
  // The mark of the passing is drawn with the curve; its words are a picture of their own, laid over the veil that
  // pales what has not been run yet, so they can always be read.
  const mark =
    cross === null
      ? ''
      : `<path d="M${cross.toFixed(1)} ${(MID + (over ? -9 : 9)).toFixed(1)}V${(MID + (over ? -38 : 38)).toFixed(1)}" class="hm-stem"/>
         <circle cx="${cross.toFixed(1)}" cy="${MID.toFixed(1)}" r="5.5" class="hm-cross"/>`;
  const beside = `x="${((cross ?? 0) + ((cross ?? 0) > W / 2 ? -8 : 8)).toFixed(1)}" text-anchor="${(cross ?? 0) > W / 2 ? 'end' : 'start'}"`;
  const words =
    cross === null
      ? ''
      : `<text ${beside} y="${here.toFixed(1)}" class="hm-here">${faster ? '여기서 앞질렀어요' : '여기서 따라잡혔어요'}</text>
         <text ${beside} y="${where.toFixed(1)}" class="hm-where">${formatKm(passed! * total, 1)}</text>`;
  // How it ended, written at the end of the line: the picture alone must say which way and by how much.
  const last = shape[shape.length - 1];
  const ending =
    ahead === null || Math.round(Math.abs(ahead)) === 0
      ? ''
      : `<text x="${W - 6}" y="${Math.min(Math.max(MID - last * scale + (last > 0 ? -10 : 22), 14), H - 6).toFixed(1)}" text-anchor="end" class="hm-end">${formatGap(ahead)} ${ahead > 0 ? '앞' : '뒤'}</text>`;
  // The far side of the level line is named too, at its furthest point: read from what is known, never from what
  // was carried over a gap in the GPS.
  let far: number | null = null;
  let farAt = 0;
  leads.forEach((lead, k) => {
    if (lead !== null && (far === null || (last > 0 ? lead < far : lead > far)))
      [far, farAt] = [lead, k];
  });
  const farX = (farAt / (leads.length - 1)) * W;
  const extreme =
    far === null ||
    Math.abs(far) < 1 ||
    far * last >= 0 ||
    (cross !== null && Math.abs(farX - cross) < 150)
      ? ''
      : `<text x="${Math.min(Math.max(farX, 40), W - 40).toFixed(1)}" y="${(MID - far * scale + (far > 0 ? -10 : 22)).toFixed(1)}" text-anchor="middle" class="hm-end">${formatGap(far)} ${far > 0 ? '앞' : '뒤'}</text>`;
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
    ${mark}
  </svg>
  <svg viewBox="0 -10 ${W} ${H + 20}" class="hm-words" aria-hidden="true">${words}${ending}${extreme}</svg>`;
}

/**
 * The app's shell and its home screen. Home opens on one picture: my newest self running ahead of the one before at
 * the end of the day, with the four things people share of a run (distance, pace, time, the course). Under it are the
 * ways on: my last runs, the battle, my twin. One press away is the race against my past self, read the way a
 * photo-finish is read: the two runners, a ruler of the course, the gap along it and the kilometres under it, all on
 * one distance axis and moved by one line; beside it the answer as numbers, the days I ran this course and the map.
 * The other tabs (records, battle, my twin) are shown in the same shell.
 */
export function createHomePage(options: HomeOptions = {}): HTMLElement {
  const { storage } = options;
  const page = document.createElement('main');
  page.className = 'home';

  let records: UploadedRecord[] = [];
  let baseId: string | null = null;
  /** The run that is raced against a past self: the newest, until another one is picked on home. */
  let racedId: string | null = null;
  /** The race was asked for with a press: it starts as soon as it is drawn. */
  let startRace = false;
  let problems: UploadProblem[] = [];
  /** What the last upload brought in, said once. */
  let notice = '';
  /** Which screen is shown; kept while the page is drawn again. */
  let view: 'home' | 'race' | 'battle' | 'records' | 'me' = 'home';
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

  /** The pictures and what moves them; taken away before the page is drawn again. */
  let opening: Opening | null = null;
  /** What gives the 3D pictures of the page back. */
  let closers: (() => void)[] = [];
  let pair: Pair | null = null;
  /** Brings the race's two runners in, the first time that screen is opened: a 3D picture costs too much unseen. */
  let bringPair: (() => void) | null = null;
  let player: Player | null = null;
  let course: CourseMap | null = null;
  let watching: IntersectionObserver | null = null;
  let drawn = 0;
  function closeStage(): void {
    drawn++;
    closers.forEach((close) => close());
    closers = [];
    opening = null;
    bringPair = null;
    page.classList.remove('hm-past');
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
    // Reading takes a moment: it is said where the upload's own words will stand.
    const note = page.querySelector('.hm-note');
    if (note) note.textContent = '파일을 읽는 중이에요.';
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

  /**
   * The bar across the top: the tabs of the app as words, and what the last upload said. Uploading itself is done where
   * the records are. A tab that cannot be opened yet stays in its place and says why.
   */
  const rail = (some: boolean) => `
    <a class="hm-skip" href="#hm-main">본문으로 건너뛰기</a>
    <nav class="hm-rail" aria-label="화면">
      <div class="hm-strip">
        <span class="hm-logo">${ICON_MARK}Sorpasso</span>
        <button type="button" class="hm-tab hm-to-home" aria-current="page">홈</button>
        <button type="button" class="hm-tab hm-to-records">기록</button>
        <button type="button" class="hm-tab hm-battle hm-to-battle">대결</button>
        <button type="button" class="hm-tab hm-twin hm-to-me"${some ? '' : ' disabled title="기록을 올리면 열려요"'}>내 분신</button>
        <p class="hm-note" role="status">${notice}</p>
      </div>
    </nav>`;
  /** What went wrong with an upload, said at the top of the screen. A file's name is shown as text, never read as markup. */
  const trouble = () =>
    problems.length
      ? `<ul class="hm-problems" role="alert">${problems.map(({ fileName, message }) => `<li>${plain(fileName)}: ${plain(message)}</li>`).join('')}</ul>`
      : '';
  /**
   * The picture home opens on. Its four skies lie over each other and one of them is seen; the track and the runners
   * are drawn over them (opening.ts).
   */
  const picture = (words: string) => `
    <section class="hm-open">
      ${HOURS.map((hour, k) => {
        const { trees, lamps } = skyline(LIGHTS[hour]);
        return `<div class="hm-sky${k ? '' : ' hm-now-sky'}" aria-hidden="true" style='background-image:${LIGHTS[hour].sky}'><i class="hm-lamps" style='background-image:${lamps}'></i><i class="hm-trees" style='background-image:${trees}'></i></div>`;
      }).join('')}
      <canvas class="hm-live hm-track" aria-hidden="true"></canvas>
      <div class="hm-over">${words}</div>
    </section>`;
  /** From a record to a battle: people run over a line and come out as the runners of the game (change.ts). */
  const bridge = (some: boolean) => {
    const { trees, lamps } = skyline(LIGHTS.noon);
    return `
    <section class="hm-change hm-scrolled">
      <div class="hm-pin">
        <div class="hm-sky hm-now-sky" aria-hidden="true" style='background-image:${LIGHTS.noon.sky}'><i class="hm-lamps" style='background-image:${lamps}'></i><i class="hm-trees" style='background-image:${trees}'></i></div>
        <canvas class="hm-live" aria-hidden="true"></canvas>
        <div class="hm-invite">
          <h2><span>혼자 달린 기록이</span> <span>대결이 되는 곳</span></h2>
          <p>친구의 기록 파일만 있으면 네 명까지 한 트랙에서.</p>
          <div class="hm-acts">
            <button type="button" class="btn-main hm-battle">대결하기</button>
            ${some ? '<button type="button" class="btn-line hm-twin">내 분신 꾸미기</button>' : ''}
          </div>
        </div>
      </div>
    </section>`;
  };

  function show(): void {
    closeStage();
    const all = records.map(runOf).filter(({ points }) => points.length > 1);
    const newest =
      [...all].sort((a, b) => b.record.startMs - a.record.startMs)[0] ?? null;

    if (!newest) {
      page.innerHTML = `
        ${rail(false)}
        <div class="hm-main" id="hm-main" tabindex="-1">
          ${trouble()}
          <section class="hm-view hm-home">
            ${picture(`
              <div class="hm-words">
                <h1>과거의 나를 추월하다</h1>
                <p class="hm-greet">러닝 기록을 올리면 지난 나와 나란히 달릴 수 있어요.</p>
                <div class="hm-acts">
                  <label class="hm-upload btn-main">첫 기록 올리기
                    <input type="file" class="hm-file" multiple accept=".gpx,.fit" />
                  </label>
                  <button type="button" class="btn-line hm-sample">샘플로 먼저 보기</button>
                </div>
                <p class="hm-howto">스트라바나 가민 커넥트에서 내보낸 GPX, FIT 파일이면 돼요. 샘플은 지어낸 기록 두 개예요.</p>
              </div>`)}
            ${bridge(false)}
          </section>
          <section class="hm-view hm-arena" hidden></section>
          <section class="hm-view hm-records" hidden></section>
        </div>`;
      wire(null, all);
      return;
    }

    const raced = all.find(({ record }) => record.id === racedId) ?? newest;
    const mates = matesOf(raced, all);
    const base =
      mates.find(
        ({ record }) => record.id === baseId && record !== raced.record,
      ) ?? beforeOf(raced, mates);
    const days: [string, string] = [
      formatDay(raced.record.startMs),
      base ? formatDay(base.record.startMs) : '',
    ];
    const versus = base ? setAgainst([raced, base], days) : null;
    const said = versus ? verdictOf(versus, days) : null;
    const slowest = Math.max(...mates.map(({ seconds }) => seconds));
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

    const kms = versus ? Math.ceil(versus.total / 1000) - 1 : 0;
    // On a long course every kilometre keeps its line on the ruler, but only some keep their name: names must not lie on each other.
    const named = Math.ceil(kms / 14) || 1;
    const marks = versus
      ? Array.from(
          { length: kms },
          (_, k) =>
            // A name beside a line near the end would run out of the ruler: that line goes without one.
            `<i class="hm-mark" style="left:${(((k + 1) * 1000) / versus.total) * 100}%">${(k + 1) % named === 0 && (k + 1) * 1000 < versus.total * 0.95 ? `<small>${k + 1} km</small>` : ''}</i>`,
        ).join('')
      : '';
    // The ruler's small lines, every 200 m, where a kilometre is wide enough to hold them.
    const fine =
      versus && kms < 12
        ? ` style="--km:${((1000 / versus.total) * 100).toFixed(3)}%"`
        : '';
    const even = said?.ahead != null && Math.round(Math.abs(said.ahead)) === 0;
    // Which run is set against which, in words: the scope of everything below.
    const scope = versus
      ? `${days[0]}과 ${days[1]}, ${versus.same ? '같은 길' : `같이 달린 ${formatKm(versus.total)}`}`
      : formatLongDay(raced.record.startMs);
    // The two runs wear the same two marks everywhere: on the stage, the map, the list and the table.
    const keys = `<span><i class="hm-keydot hm-nowdot"></i>${days[0]}</span><span><i class="hm-keydot hm-then"></i>${days[1]}</span>`;
    const tint = paceTint(raced.paces);
    // The colours stop at the 5th and 95th part of the paces, so the ends of the scale are bounds, not the extremes.
    const mapPanel = `
      <section class="hm-mappanel" aria-label="코스 지도">
        <div class="hm-mapbox"></div>
        <div class="hm-legend">
          <span class="hm-ramp">느림 ${tint.text(tint.range[0])} 이상<i></i>${tint.text(tint.range[1])} 이하 빠름</span>
          ${versus ? `<span class="hm-who">${keys}</span>` : ''}
        </div>
      </section>`;
    const latest = [...all]
      .sort((a, b) => b.record.startMs - a.record.startMs)
      .slice(0, SHOTS.length);
    const first = storyOf(latest[0], all);
    page.innerHTML = `
      ${rail(true)}
      <div class="hm-main" id="hm-main" tabindex="-1">
        ${trouble()}
        <section class="hm-view hm-home">
          ${picture(`
            <div class="hm-board">
              <dl class="hm-sum">
                <div><dt>거리</dt><dd>${first.distance}</dd></div>
                <div><dt>페이스</dt><dd>${first.pace}</dd></div>
                <div><dt>시간</dt><dd>${first.time}</dd></div>
              </dl>
              <div class="hm-way"></div>
            </div>
            <div class="hm-words">
              <h1>${first.head}</h1>
              <p class="hm-greet">${first.say}</p>
              <div class="hm-acts">
                <button type="button" class="btn-main hm-together"${first.base ? '' : ' hidden'}>나란히 달리기</button>
                <button type="button" class="btn-line hm-detail">기록 자세히</button>
              </div>
            </div>
            <div class="hm-turns" role="group" aria-label="보여줄 기록">
              ${latest.map(({ record }, i) => `<button type="button" aria-pressed="${!i}">${formatDay(record.startMs)}<i></i></button>`).join('')}
              <button type="button" class="hm-hold" aria-label="멈추기">${ICON_PAUSE}</button>
            </div>`)}
          ${
            latest[0].metres >= SHORTEST_FLIGHT_M
              ? `<section class="hm-fly hm-scrolled">
            <div class="hm-pin">
              <canvas class="hm-live" aria-hidden="true"></canvas>
              <div class="hm-title"><h2>내가 달린 길</h2><p>${formatLongDay(latest[0].record.startMs)}, ${first.distance}. 벽이 높을수록 빨랐던 곳.</p></div>
              <div class="hm-mark-now" aria-hidden="true"><span></span><b></b><small></small></div>
            </div>
          </section>`
              : ''
          }
          <section class="hm-last">
            <div class="hm-khead">
              <h2>최근 러닝</h2>
              <p><span class="hm-count">${month + 1}월 ${inMonth.length}번, ${formatKm(inMonth.reduce((sum, { metres }) => sum + metres, 0))}</span><button type="button" class="hm-to-records">기록 전체 보기</button></p>
            </div>
            <div class="hm-shots">
              ${latest
                .map(
                  (
                    run,
                    i,
                  ) => `<button type="button" class="hm-shot" style="background-image:url('${SHOTS[i]}')">
                <b>${formatLongDay(run.record.startMs)}</b>
                <strong>${formatKm(run.metres)}</strong>
                <span>${formatDuration(run.seconds * 1000)}, ${formatPace(run.pace)} /km</span>
              </button>`,
                )
                .join('')}
              ${latest.length < SHOTS.length ? `<button type="button" class="hm-next hm-to-records">${ICON_UP}기록 추가하기</button>` : ''}
            </div>
          </section>
          ${bridge(true)}
        </section>
        <section class="hm-view hm-race" hidden>
          <button type="button" class="btn-plain btn-back hm-to-home">홈</button>
          <header class="hm-top">
            <div class="hm-verdict">
              <h1>${said ? said.head : `${formatKm(raced.metres)}를 달렸어요`}</h1>
              <p class="hm-say">${
                said
                  ? `${said.say}${said.passed !== null && said.lead ? ` <span class="hm-lead">${said.lead}</span> 순서가 바뀌었어요.` : ''}`
                  : '같은 길을 한 번 더 달리면 지난 나와 나란히 달리게 할 수 있어요.'
              }</p>
            </div>
            <div class="hm-scope">
              <p class="hm-what">${scope}</p>
              <div class="hm-acts">
                <button type="button" class="btn-line hm-course">코스 보기</button>
                <button type="button" class="btn-line hm-twin">기록과 분신 내보내기</button>
              </div>
            </div>
          </header>
          <div class="hm-desk${versus ? '' : ' hm-alone'}">
            ${
              versus && said
                ? `<section class="hm-reading" aria-label="다시 보기">
                    <div class="hm-slot"><div class="hm-stage"><canvas aria-hidden="true"></canvas><span class="hm-tag"></span><span class="hm-tag"></span><b class="hm-apart"></b><b class="hm-flash" aria-hidden="true"></b></div></div>
                    <div class="hm-player" role="group" aria-label="재생">
                      <button type="button" class="hm-play" aria-label="달리기"></button>
                      <b class="hm-clock">0:00</b>
                      <span class="hm-at"><b>0.00</b> / ${(versus.total / 1000).toFixed(2)}<small> km</small></span>
                      <span class="hm-now"></span>
                      <button type="button" class="btn-line hm-go">처음부터 같이 달리기</button>
                      <button type="button" class="btn-line hm-speed">천천히 보기</button>
                    </div>
                    <div class="hm-scrub" tabindex="0" role="slider" aria-label="달린 거리" aria-valuemin="0" aria-valuemax="100"${fine}>${marks}<i class="hm-fill"></i>${said.passed ? `<i class="hm-tick" style="left:${(said.passed * 100).toFixed(1)}%"></i>` : ''}<i class="hm-knob"></i></div>
                    <div class="hm-gap">
                      <div class="hm-plot" tabindex="0" role="slider" aria-label="달린 거리" aria-valuemin="0" aria-valuemax="100">
                        ${gapPicture(said, versus.total, days)}
                        <i class="hm-veil"></i><i class="hm-cut"></i>
                      </div>
                    </div>
                    <div class="hm-splits">
                      <div class="hm-khead"><h2 class="hm-k">구간별 페이스</h2><span class="hm-who">${keys}</span></div>
                      <div class="hm-cols" role="list" aria-label="구간별 페이스">
                        ${stretchesOf(versus)
                          .map(({ name, metres, pace, before }) => {
                            const seconds =
                              before === null
                                ? null
                                : Math.round(((pace - before) * metres) / 1000);
                            const note =
                              seconds === null
                                ? ''
                                : seconds === 0
                                  ? '같음'
                                  : `${formatGap(seconds)} ${seconds < 0 ? '빠름' : '느림'}`;
                            // As wide as its metres, so it stands under its own stretch of the ruler.
                            return `<div class="hm-split${seconds !== null && seconds < 0 ? ' hm-fast' : ''}" role="listitem" style="flex:${metres.toFixed(0)} 1 0"><span>${name}</span><b>${formatPace(pace)}</b><s>${before === null ? '' : formatPace(before)}</s><em>${note}</em></div>`;
                          })
                          .join('')}
                      </div>
                    </div>
                    <p class="hm-key">그래프의 선이 위에 있으면 ${days[0]}의 내가 앞, 아래면 뒤예요. 눈금자나 그래프를 끌면 그 지점으로 가요.</p>
                    ${gapTable([`${days[0]}의 나`], [(metres) => newestLeadAt(versus, metres)], versus.total)}
                  </section>`
                : mapPanel
            }
            <div class="hm-side">
              <dl class="hm-row">
                ${
                  said
                    ? `<div class="hm-delta"><dt>${days[1]}보다</dt><dd class="hm-stat-diff${said.ahead !== null && said.ahead > 0 && !even ? ' hm-fast' : ''}">${figure(said.ahead === null ? '알 수 없음' : even ? '같음' : `${formatGap(said.ahead)} ${said.ahead > 0 ? '빠름' : '느림'}`)}</dd></div>`
                    : ''
                }
                <div><dt>시간</dt><dd>${formatDuration(raced.seconds * 1000)}</dd></div>
                <div><dt>1 km 페이스</dt><dd>${formatPace(raced.pace)}</dd></div>
                <div><dt>거리</dt><dd>${figure(formatKm(raced.metres))}</dd></div>
              </dl>
              <section class="hm-days">
                <div class="hm-khead"><h2 class="hm-k">이 길을 달린 날 <small>${mates.length}번</small></h2><span>빠를수록 막대가 길어요</span></div>
                <ol>
                  ${mates
                    .map((run) => {
                      const state =
                        run === raced ? 'new' : run === base ? 'base' : '';
                      return `<li class="hm-day${state ? ` hm-${state}` : ''}">
                        <b>${formatDay(run.record.startMs)}</b>
                        <span class="hm-bar"><span style="width:${(slowest > fastestDay ? 40 + ((slowest - run.seconds) / (slowest - fastestDay)) * 60 : 100).toFixed(1)}%"></span></span>
                        <span class="hm-time">${formatDuration(run.seconds * 1000)}</span>
                        ${state === 'new' ? `<span class="hm-chip hm-good">${run === newest ? '가장 최근' : '이 기록'}</span>` : state === 'base' ? '<span class="hm-chip hm-ink">비교 중</span>' : '<button type="button" class="hm-chip hm-with">이 날과 비교</button>'}
                        <button type="button" class="hm-forget" aria-label="${formatDay(run.record.startMs)} 기록 지우기">지우기</button>
                      </li>`;
                    })
                    .join('')}
                </ol>
                <p class="hm-more">${all.length > mates.length ? `다른 길 기록 ${all.length - mates.length}개.` : '기록은 이 브라우저에만 저장돼요.'} <button type="button" class="hm-pick">여러 기록 비교하기</button></p>
              </section>
              ${versus && said ? mapPanel : ''}
            </div>
          </div>
          <div class="hm-below">
            <section class="hm-month">
              <div>
                <h2 class="hm-k">${month + 1}월에 달린 거리</h2>
                <div class="hm-mid">${figure(formatKm(inMonth.reduce((sum, { metres }) => sum + metres, 0)))}</div>
                <p class="hm-times">${inMonth.length}번 달렸어요</p>
              </div>
              <figure class="hm-weekly">
                <figcaption>최근 4주 (km)</figcaption>
                <div class="hm-weeks">${weeks.map((metres, i) => `<div><i data-km="${metres ? (metres / 1000).toFixed(1) : '0'}" style="height:${((metres / most) * 100).toFixed(0)}%"${i === 3 ? ' class="hm-this"' : ''}></i><small>${['3주 전', '2주 전', '지난주', '이번 주'][i]}</small></div>`).join('')}</div>
              </figure>
            </section>
          </div>
        </section>
        <section class="hm-view hm-arena" hidden></section>
        <section class="hm-view hm-records" hidden></section>
        <section class="hm-view hm-me" hidden></section>
      </div>`;
    page.querySelector('.hm-way')!.append(routeGlyph(latest[0].record));
    page
      .querySelectorAll('.hm-shot')
      .forEach((shot, i) =>
        shot.querySelector('b')!.after(routeGlyph(latest[i].record)),
      );
    wire(raced, all, versus, mates, said, latest);
  }

  function wire(
    newest: RecordRun | null,
    all: RecordRun[],
    versus: Versus | null = null,
    mates: RecordRun[] = [],
    said: Verdict | null = null,
    latest: RecordRun[] = [],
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
    // One screen for each tab of the rail.
    const views = {
      home: page.querySelector<HTMLElement>('.hm-home'),
      race: page.querySelector<HTMLElement>('.hm-race'),
      battle: page.querySelector<HTMLElement>('.hm-arena'),
      records: page.querySelector<HTMLElement>('.hm-records'),
      me: page.querySelector<HTMLElement>('.hm-me'),
    };
    /** Whatever opens on a picture has the bar lie over it, in white, until the picture is scrolled away. */
    let covered: HTMLElement | null = null;
    const main = page.querySelector<HTMLElement>('.hm-main')!;
    const cover = (shown: HTMLElement): void => {
      covered = shown.querySelector<HTMLElement>('.hm-open, .lu-cover');
      page.classList.toggle('hm-front', covered !== null);
      page.classList.remove('hm-past');
    };
    main.addEventListener(
      'scroll',
      () =>
        page.classList.toggle(
          'hm-past',
          covered !== null && main.scrollTop > covered.offsetHeight - 64,
        ),
      { passive: true },
    );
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
        // The race is a part of home: it is opened from there and leads back there.
        if (tab.classList.contains(`hm-to-${to === 'race' ? 'home' : to}`))
          tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
      });
      // What an upload said belongs to the screen it was said on.
      if (problems.length || notice) {
        problems = [];
        notice = '';
        page.querySelector('.hm-problems')?.remove();
        const note = page.querySelector('.hm-note');
        if (note) note.textContent = '';
      }
      if (to === 'battle') {
        lineup ??= options.battle?.() ?? null;
        if (lineup && lineup.parentElement !== shown) shown.append(lineup);
      } else if (to === 'records') {
        const list = options.records?.();
        if (list) shown.replaceChildren(list);
      } else if (to === 'me') {
        showTwin(shown);
      } else if (to === 'race') {
        // Hidden, the runners' picture had no size.
        pair?.resize();
        bringPair?.();
      }
      // Nothing runs unseen; coming back, it stands where it was left.
      if (to !== 'race') player?.pause();
      page.querySelector('.hm-main')?.scrollTo({ top: 0 });
      cover(shown);
      // My twin may have been given other clothes meanwhile.
      if (to === 'home') dress();
    };
    on('.hm-battle', () =>
      options.battle ? go('battle') : options.onBattle?.(),
    );
    on('.hm-to-home', () => go('home'));
    // The tab is the list of everything I ran.
    on('.hm-to-records', () =>
      options.records ? go('records') : options.onPick?.(),
    );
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
    on('.hm-sample', () => {
      // Two files are on their way: the button says so and cannot be pressed again.
      const button = page.querySelector<HTMLButtonElement>('.hm-sample')!;
      button.disabled = true;
      button.textContent = '샘플을 불러오는 중이에요';
      void trySamples();
    });
    on('.hm-pick', () =>
      options.records ? go('records') : options.onPick?.(),
    );
    // Drawn again (a record came in, or the store was read again): the screen that was open stays open.
    const kept = view;
    view = 'home';
    cover(views.home!);
    if (kept !== 'home' && views[kept]) go(kept);
    const dress = openHome(latest, all, main);
    if (!newest) return;
    const everyone = all.map(({ record }) => record);
    on('.hm-twin', () => (options.twin ? go('me') : options.onTwin?.(newest)));
    on('.hm-course', () => options.onCourse?.(newest.record, everyone));
    on('.hm-detail', () => options.onCourse?.(latest[turned].record, everyone));
    on('.hm-shot', (index) =>
      options.onCourse?.(latest[index].record, everyone),
    );
    // Straight into it, from the start line: the run that is shown against the one before it.
    on('.hm-together', () => {
      racedId = latest[turned].record.id;
      baseId = null;
      view = 'race';
      startRace = true;
      show();
    });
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
    if (versus && said) void replay(versus, said, newest.record.id);
    if (startRace) {
      startRace = false;
      player?.seek(0);
      player?.play();
    }
  }

  /** What home says about one run: its numbers, and how it stands to the one before it on the same course. */
  function storyOf(run: RecordRun, all: readonly RecordRun[]) {
    const mates = matesOf(run, all);
    const base =
      mates.find(({ record }) => record.startMs < run.record.startMs) ?? null;
    const day = base && formatDay(base.record.startMs);
    const versus =
      base && setAgainst([run, base], [formatDay(run.record.startMs), day!]);
    const ahead = versus
      ? verdictOf(versus, [versus.names[0], versus.names[1]]).ahead
      : null;
    return {
      base,
      versus,
      distance: formatKm(run.metres),
      pace: `${formatPace(run.pace)} /km`,
      time: spoken(run.seconds),
      ...greetingOf(run.metres, day, ahead, mates.length - 1),
    };
  }

  const clothesOf = (run: RecordRun | undefined): PersonLook =>
    (run && readPerson(run.record.id)) ?? PLAIN;

  /** Which of my last runs home shows just now. */
  let turned = 0;

  /**
   * Makes a 3D picture when the page comes near it, runs it only while it is seen, and gives it back with the page.
   * Without 3D the words, the skies and the numbers are still there.
   */
  function bring<T extends { run(on: boolean): void; close(): void }>(
    canvas: HTMLCanvasElement | null | undefined,
    make: (canvas: HTMLCanvasElement) => Promise<T>,
    ready: (made: T) => void,
  ): void {
    if (!canvas || !('IntersectionObserver' in window)) return;
    let closed = false;
    let seen = false;
    let made: T | null = null;
    const here = new IntersectionObserver(([{ isIntersecting }]) => {
      seen = isIntersecting;
      made?.run(seen && !still());
    });
    const near = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        near.disconnect();
        make(canvas).then(
          (picture) => {
            if (closed) {
              picture.close();
              return;
            }
            made = picture;
            ready(picture);
            picture.run(seen && !still());
            canvas.classList.add('hm-ready');
          },
          (error) => console.error(error),
        );
      },
      { rootMargin: '80%' },
    );
    near.observe(canvas);
    here.observe(canvas);
    closers.push(() => {
      closed = true;
      near.disconnect();
      here.disconnect();
      made?.close();
    });
  }
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  /**
   * Sets home going: the picture that turns from run to run and from hour to hour, the flight along the course and
   * the way over to the battle, both moved by scrolling. Returns what dresses my twin again.
   */
  function openHome(
    latest: RecordRun[],
    all: RecordRun[],
    main: HTMLElement,
  ): () => void {
    const find = <T extends HTMLElement>(selector: string) =>
      page.querySelector<T>(`.hm-home ${selector}`);
    turned = 0;
    let hour = 0;
    const skies = page.querySelectorAll('.hm-home .hm-open .hm-sky');
    const stories = latest.map(() => null as ReturnType<typeof storyOf> | null);
    const story = (i: number) => (stories[i] ??= storyOf(latest[i], all));
    const paint = (atOnce: boolean): void => {
      skies.forEach((sky, i) =>
        sky.classList.toggle('hm-now-sky', i === hour % HOURS.length),
      );
      opening?.show(
        HOURS[hour % HOURS.length],
        clothesOf(latest[turned]),
        // With nothing uploaded the picture shows what the app is for.
        latest.length === 0 || story(turned).base !== null,
        atOnce,
      );
    };
    bring(
      find<HTMLCanvasElement>('.hm-track'),
      (canvas) => createOpening(canvas, clothesOf(latest[turned])),
      (made) => {
        opening = made;
        paint(true);
      },
    );

    const tabs = [
      ...page.querySelectorAll<HTMLButtonElement>(
        '.hm-turns button:not(.hm-hold)',
      ),
    ];
    const over = find('.hm-over');
    let writing = 0;
    const write = (): void => {
      const { distance, pace, time, head, say, base } = story(turned);
      page.querySelectorAll('.hm-home .hm-sum dd').forEach((number, i) => {
        number.textContent = [distance, pace, time][i];
      });
      find('.hm-way')!.replaceChildren(routeGlyph(latest[turned].record));
      find('h1')!.textContent = head;
      find('.hm-greet')!.textContent = say;
      find('.hm-together')!.hidden = base === null;
      over?.classList.remove('hm-turning');
    };
    /** To one of my last runs. Every turn is another hour of the day, whichever run it shows. */
    const turn = (to: number): void => {
      turned = to;
      hour++;
      tabs.forEach((tab, i) => {
        tab.setAttribute('aria-pressed', String(i === to));
        // The time it stays is drawn under its day, from the start again also when it is the only one.
        const bar = tab.querySelector('i')!;
        bar.replaceWith(bar.cloneNode());
      });
      paint(still());
      over?.classList.add('hm-turning');
      clearTimeout(writing);
      writing = window.setTimeout(write, still() ? 0 : 260);
    };
    closers.push(() => clearTimeout(writing));
    tabs.forEach((tab, i) => tab.addEventListener('click', () => turn(i)));
    const turns = find('.hm-turns');
    // The line under the day has filled up (home.css): the next one's turn.
    turns?.addEventListener('animationend', () =>
      turn((turned + 1) % latest.length),
    );
    const hold = find('.hm-hold');
    hold?.addEventListener('click', () => {
      const held = turns!.classList.toggle('hm-held');
      hold.innerHTML = held ? ICON_PLAY : ICON_PAUSE;
      hold.setAttribute('aria-label', held ? '이어서 넘기기' : '멈추기');
    });

    // What scrolling moves: how far a pinned picture has been scrolled through, from 0 to 1.
    const moves: { section: HTMLElement; to(share: number): void }[] = [];
    const scrolled = (): void => {
      for (const { section, to } of moves) {
        const { top, height } = section.getBoundingClientRect();
        const way = height - main.clientHeight;
        to(way > 0 ? Math.min(Math.max(-top / way, 0), 1) : 1);
      }
    };
    main.addEventListener('scroll', scrolled, { passive: true });

    const fly = find('.hm-fly');
    if (fly && latest.length) {
      const run = latest[0];
      const { base, versus } = story(0);
      const [title, now] = ['.hm-title', '.hm-mark-now'].map((part) =>
        fly.querySelector<HTMLElement>(part)!,
      );
      const [km, pace, beside] = [...now.children] as HTMLElement[];
      const ends = run.splits.map(({ to }) => run.points[to]?.distance ?? 0);
      let shown = -1;
      bring(
        fly.querySelector('canvas'),
        (canvas) =>
          createFlight(canvas, run, {
            look: clothesOf(run),
            past:
              base && versus?.same
                ? (share) =>
                    metresAt(base, clockAt(versus, share * versus.total)) /
                    base.metres
                : null,
            onAt(share, whole) {
              title.classList.toggle('hm-away', !whole);
              now.classList.toggle('hm-away', whole);
              const i = Math.max(
                ends.findIndex((end) => share * run.metres <= end),
                0,
              );
              if (i === shown) return;
              shown = i;
              const last = i === ends.length - 1;
              km.textContent = last
                ? formatKm(run.metres)
                : `${Math.round(ends[i] / 1000) || 1} km`;
              pace.textContent = formatPace(run.splits[i].pace);
              const other = versus?.same ? base?.splits[i] : undefined;
              const gap = other
                ? Math.round(other.pace - run.splits[i].pace)
                : 0;
              beside.textContent = other
                ? gap === 0
                  ? '지난번과 같은 페이스'
                  : `지난번보다 ${formatGap(gap)} ${gap > 0 ? '빠르게' : '느리게'}`
                : '1 km 페이스';
            },
          }),
        (flight) => {
          moves.push({
            section: fly,
            to: (share) => flight.to(still() ? 1 : share),
          });
          scrolled();
        },
      );
    }
    const change = find('.hm-change');
    if (change)
      bring(
        change.querySelector('canvas'),
        (canvas) =>
          createChange(
            canvas,
            clothesOf(latest[0]),
            (latest.length
              ? readLook(latest[0].record.id)?.character
              : undefined) ?? 'female-c',
          ),
        (made) => {
          moves.push({
            section: change,
            to: (share) => made.to(still() ? 1 : share),
          });
          scrolled();
        },
      );

    // The last runs rise as they come into sight, one after the other.
    const shots = page.querySelectorAll('.hm-home .hm-shot, .hm-home .hm-next');
    if ('IntersectionObserver' in window && !still()) {
      const rising = new IntersectionObserver(
        (entries) =>
          entries.forEach(({ target, isIntersecting }) => {
            if (isIntersecting) target.classList.remove('hm-low');
          }),
        { threshold: 0.15 },
      );
      shots.forEach((shot) => {
        shot.classList.add('hm-low');
        rising.observe(shot);
      });
      closers.push(() => rising.disconnect());
    }
    return () => paint(true);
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
          // On a map this small the credits open over the course: they are folded behind their own button.
          const credit = box.querySelector(
            '.maplibregl-ctrl-attrib.maplibregl-compact',
          );
          credit?.classList.remove('maplibregl-compact-show');
          credit?.removeAttribute('open');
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
  async function replay(
    versus: Versus,
    said: Verdict,
    id: string,
  ): Promise<void> {
    const mine = drawn;
    const { runs, total, names } = versus;
    const find = <T extends HTMLElement>(selector: string) =>
      page.querySelector<T>(selector)!;
    const [apart, flash, clock, at, now, fill, knob, veil, cut, play, speed] = [
      '.hm-apart',
      '.hm-flash',
      '.hm-clock',
      '.hm-at b',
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
    const scrub = find('.hm-scrub');
    const sliders = [scrub, find('.hm-plot')];
    const ends = stretchesOf(versus).map(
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
    let marked = -2;
    /** What the play button and the sliders said last: they are written again only when it changes. */
    let shown = '';
    let read = '';
    /** The ruler's width in pixels: the reading line is moved by it, not laid out again every frame. */
    let wide = scrub.clientWidth;
    /** Half of each name's width and a little air, known once the names are written. */
    let halves = [0, 0];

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

      // The stage: the runners, and one line that says what is going on right now.
      const spots = pair?.draw(
        -aheadOnStage(versus, metres)[1],
        still ? 0.3 : made.strides,
      );
      // Side by side the two names would lie on each other: each keeps to its own side of the middle.
      if (spots) {
        const middle = (spots[0].x + spots[1].x) / 2;
        for (let i = 0; i < 2; i++) {
          const { x, head } = spots[i];
          const other = spots[1 - i].x;
          const centre =
            x < other || (x === other && i === 1)
              ? Math.min(x, middle - halves[i])
              : Math.max(x, middle + halves[i]);
          tags[i].style.transform =
            `translate(${centre}px, ${head}px) translate(-50%, -160%)`;
        }
      }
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
                : `${names[ahead > 0 ? 0 : 1]}이 ${formatGap(ahead)} 앞`;
      apart.textContent =
        Math.abs(gap) < 1 ? '나란히' : `${Math.round(Math.abs(gap))} m 차이`;
      now.textContent = live;

      // The lead changing hands is the moment the whole app is about: say it once, loudly. It is one of two states,
      // so a second change while the first is still shown goes on from where the words are, not from nothing.
      const sign = Math.sign(
        shape[Math.round(share * (shape.length - 1))] ?? 0,
      );
      if (made.playing && side !== 0 && sign !== 0 && sign !== side) {
        flash.textContent = sign > 0 ? '앞질렀어요' : '따라잡혔어요';
        flash.classList.add('hm-said');
        clearTimeout(flashing);
        flashing = window.setTimeout(
          () => flash.classList.remove('hm-said'),
          1500,
        );
      }
      if (sign !== 0) side = sign;

      // The bar, the graph and the kilometres.
      clock.textContent = formatDuration(time * 1000);
      at.textContent = (metres / 1000).toFixed(2);
      fill.style.transform = `scaleX(${share})`;
      // Whole pixels: a hairline that stands between two of them is drawn grey and twice as wide.
      knob.style.transform =
        cut.style.transform = `translateX(${Math.round(share * wide)}px)`;
      veil.style.transform = `scaleX(${1 - share})`;
      veil.hidden = done;
      const current = done ? -1 : ends.findIndex((end) => metres < end);
      if (current !== marked) {
        splits[marked]?.classList.remove('hm-on');
        const column = splits[current];
        column?.classList.add('hm-on');
        marked = current;
        // In a narrow window the columns scroll sideways: the one being run is kept in sight.
        const row = column?.parentElement;
        if (column && row && row.scrollWidth > row.clientWidth)
          row.scrollLeft =
            column.offsetLeft - (row.clientWidth - column.offsetWidth) / 2;
      }
      const state = made.playing
        ? '멈추기'
        : done
          ? '처음부터 달리기'
          : '이어서 달리기';
      if (state !== shown) {
        shown = state;
        play.innerHTML = made.playing ? ICON_PAUSE : ICON_PLAY;
        play.setAttribute('aria-label', state);
      }
      const reading = `${formatKm(metres)}, ${live}`;
      if (reading !== read) {
        read = reading;
        for (let i = 0; i < sliders.length; i++) {
          sliders[i].setAttribute(
            'aria-valuenow',
            String(Math.round(share * 100)),
          );
          sliders[i].setAttribute('aria-valuetext', reading);
        }
      }

      // The map: both where they were at this moment.
      for (let i = 0; i < dots.length; i++)
        dots[i].setLngLat(spotOf(runs[i ? 0 : 1], time));
    };

    play.addEventListener('click', () =>
      made.playing ? made.pause() : made.play(),
    );
    // The whole run, from the start line: the passing is what there is to see.
    find('.hm-go').addEventListener('click', () => {
      made.seek(0);
      made.play();
    });
    speed.addEventListener('click', () => {
      made.pace = made.pace > 30 ? 24 : 72;
      speed.textContent = made.pace > 30 ? '빠르게 보기' : '천천히 보기';
    });
    const where = () => (total > 0 ? made.metres / total : 0);
    for (const slider of sliders)
      slideAlong(slider, { onSlide: (share) => made.seek(share), now: where });
    // Pointing at the graph reads the gap there, without moving anything.
    probeAlong(
      sliders[1],
      (share) => {
        const lead = said.leads[Math.round(share * (said.leads.length - 1))];
        return [
          {
            value:
              lead == null
                ? 'GPS 끊김'
                : Math.abs(lead) < 0.5
                  ? '나란히'
                  : `${formatGap(lead)} ${lead > 0 ? '앞' : '뒤'}`,
            label: formatKm(share * total),
          },
        ];
      },
      where,
    );
    // It waits at a telling moment, just after the lead changed hands, where the two still fit in one picture.
    made.seek(Math.min((said.passed ?? 0.4) + 0.06, 1));

    const ruler = new ResizeObserver(() => {
      wide = scrub.clientWidth;
      moved?.();
    });
    ruler.observe(scrub);
    const earlier = watching;
    watching = {
      disconnect() {
        ruler.disconnect();
        earlier?.disconnect();
      },
    } as IntersectionObserver;

    const canvas = page.querySelector<HTMLCanvasElement>('.hm-stage canvas');
    if (view !== 'race')
      await new Promise<void>((opened) => (bringPair = opened));
    bringPair = null;
    if (canvas && mine === drawn) {
      try {
        const runners = await createPair(canvas, widest, readPerson(id));
        if (mine !== drawn) {
          runners.close();
          return;
        }
        pair = runners;
        tags.forEach((tag, i) => (tag.textContent = names[i]));
        halves = [...tags].map((tag) => tag.offsetWidth / 2 + 3);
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

  // Until the store has answered, only the bar is drawn: whoever has records never sees the empty home first.
  if (storage) {
    page.innerHTML = `${rail(false)}<div class="hm-main" id="hm-main" tabindex="-1"></div>`;
    void restore();
  } else show();
  return page;
}
