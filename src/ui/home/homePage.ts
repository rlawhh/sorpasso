import { createCourseMap, type CourseMap } from '../course/courseMap';
import { readRun, type RecordRun, type Run } from '../course/run';
import { colourOf, paceTint } from '../course/tints';
import type { LngLat } from '../../map/routeMap';
import { Marker } from 'maplibre-gl';
import { isWholeKm, STEP_M, type Split } from '../course/courseProfile';
import {
  formatDay,
  formatDuration,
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
import { formatGap, matesOf, verdictOf, type Verdict } from './homeData';
import { createPlayer, type Player } from './player';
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
  /** Gather people for a battle. */
  onBattle?(): void;
  /** Pick three or four records to compare. */
  onPick?(): void;
  /** Make a twin file of a run. */
  onTwin?(run: RecordRun): void;
}

const NOT_KEPT =
  '이 브라우저에 저장하지 못했어요. 창을 닫으면 이 기록은 사라져요.';
const NOT_FORGOTTEN = '지우지 못했어요. 아직 이 브라우저에 남아 있어요.';
const ICON_UP =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 20h14"/></svg>';
const ICON_PAUSE =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
const ICON_PLAY =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';

/** The gap along the course as a picture: the run before is the level line, above it the newest is ahead. */
function gapPicture(
  { leads, passed, ahead }: Verdict,
  total: number,
  names: readonly [string, string],
): string {
  const [W, H, MID] = [1296, 330, 214];
  const shape = carried(leads);
  const reach = Math.max(...shape.map(Math.abs), 5);
  const scale = Math.min(150 / reach, 30);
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
      `<path d="M${at.toFixed(1)} 0V${H}" class="hm-grid"/><text x="${(at + 8).toFixed(1)}" y="${H - 4}" class="hm-km">${km} km</text>`,
    );
  }
  const cross = passed === null ? null : passed * W;
  const faster = (ahead ?? 0) > 0;
  const passing =
    cross === null
      ? ''
      : `<circle cx="${cross.toFixed(1)}" cy="${MID}" r="11" class="hm-cross"/>
         <path d="M${cross.toFixed(1)} ${MID - 16}V${MID - 84}" class="hm-stem"/>
         <text x="${(cross + 4).toFixed(1)}" y="${MID - 96}" text-anchor="${cross > W / 2 ? 'end' : 'start'}" class="hm-here">${faster ? '여기서 앞질렀어요' : '여기서 따라잡혔어요'}</text>
         <text x="${(cross + 4).toFixed(1)}" y="${MID - 150}" text-anchor="${cross > W / 2 ? 'end' : 'start'}" class="hm-where">${formatKm(passed! * total, 1)}</text>`;
  return `<svg viewBox="0 -10 ${W} ${H + 20}" role="img" aria-label="${names[1]}과 비교한 차이">
    <defs>
      <clipPath id="hm-up"><rect x="0" y="-10" width="${W}" height="${MID + 10}"/></clipPath>
      <clipPath id="hm-down"><rect x="0" y="${MID}" width="${W}" height="${H - MID + 10}"/></clipPath>
    </defs>
    ${marks.join('')}
    <path d="${area}" class="hm-ahead" clip-path="url(#hm-up)"/>
    <path d="${area}" class="hm-behind" clip-path="url(#hm-down)"/>
    <path d="M0 ${MID}H${W}" class="hm-level"/>
    <path d="${line}" class="hm-line"/>
    ${passing}
  </svg>`;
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

  const nav = () => `
    <nav class="hm-nav">
      <span class="hm-logo">SORPASSO</span>
      ${records.length ? '<a href="#hm-days">달린 날들</a>' : ''}
      <a href="#hm-invite">대결</a>
      <label class="hm-upload hm-pill hm-light">${ICON_UP}기록 올리기
        <input type="file" multiple accept=".gpx,.fit" hidden />
      </label>
    </nav>
    ${
      problems.length
        ? `<ul class="hm-problems" aria-live="polite">${problems.map(({ fileName, message }) => `<li>${fileName}: ${message}</li>`).join('')}</ul>`
        : ''
    }`;

  const invite = (newest: RecordRun | null) => `
    <section class="hm-invite" id="hm-invite">
      <div class="hm-track" aria-hidden="true"></div>
      <div class="hm-wrap">
        <h2>친구랑 붙어 보기</h2>
        <p>따로 달린 기록도 같은 출발선에 세울 수 있어요. 친구가 보낸 분신 파일을 넣으면 캐릭터가 대신 달려요.</p>
        <div class="hm-actions">
          <button type="button" class="hm-pill hm-dark hm-battle">${ICON_PLAY}대결하러 가기</button>
          ${newest ? '<button type="button" class="hm-pill hm-outline hm-twin">내 분신 내보내기</button>' : ''}
        </div>
      </div>
    </section>`;

  function show(): void {
    closeStage();
    const all = records.map(runOf).filter(({ points }) => points.length > 1);
    const newest =
      [...all].sort((a, b) => b.record.startMs - a.record.startMs)[0] ?? null;

    if (!newest) {
      page.innerHTML = `
        <section class="hm-hero hm-empty">
          ${nav()}
          <div class="hm-wrap hm-copy">
            <h1>과거의 나를 추월하다</h1>
            <p class="hm-say">시계나 러닝 앱에서 내보낸 GPX·FIT 파일을 올리면, 지난 나와 나란히 달리게 해 줘요.</p>
            <div class="hm-actions">
              <label class="hm-upload hm-pill hm-accent">${ICON_UP}첫 기록 올리기
                <input type="file" multiple accept=".gpx,.fit" hidden />
              </label>
            </div>
          </div>
        </section>
        ${invite(null)}`;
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

    page.innerHTML = `
      <section class="hm-hero">
        ${nav()}
        ${said?.ahead ? `<div class="hm-ghost" aria-hidden="true">${Math.round(Math.abs(said.ahead))}</div>` : ''}
        ${versus ? '<div class="hm-stage"><canvas aria-hidden="true"></canvas><span class="hm-tag"></span><span class="hm-tag"></span><b class="hm-apart"></b><b class="hm-flash" aria-hidden="true"></b></div>' : ''}
        <div class="hm-wrap hm-copy">
          <p class="hm-lead" aria-live="off">${said ? said.lead : days[0]}</p>
          <h1>${said ? said.head : `${formatKm(newest.metres)}를 달렸어요`}</h1>
          <p class="hm-say">${said ? said.say : '같은 길을 한 번 더 달리면 지난 나와 나란히 달리게 할 수 있어요.'}</p>
          <div class="hm-actions">
            ${versus ? `<button type="button" class="hm-pill hm-accent hm-replay">${ICON_PLAY}다시 달리게 하기</button>` : ''}
            <button type="button" class="hm-pill hm-outline hm-course">달린 길 보기</button>
          </div>
        </div>
        <dl class="hm-stats">
          <div><dd>${formatKm(newest.metres)}</dd><dt>${days[0]}에 달린 거리</dt></div>
          <div><dd>${formatDuration(newest.seconds * 1000)}</dd><dt>걸린 시간</dt></div>
          <div><dd>${formatPace(newest.pace)}</dd><dt>1 km 페이스</dt></div>
          ${
            said && said.ahead !== null
              ? `<div class="hm-stat-diff"><dd>${said.ahead > 0 ? '−' : '+'}${formatGap(said.ahead)}</dd><dt>${days[1]}보다</dt></div>`
              : `<div><dd>${mates.length}번</dd><dt>이 길을 달린 횟수</dt></div>`
          }
        </dl>
      </section>
      <section class="hm-map" id="hm-map">
        <div class="hm-mapbox"></div>
        <div class="hm-mapcopy">
          <h2>달린 길</h2>
          <p>선이 진할수록 빨리 달린 구간이에요.${versus ? ' 재생하면 두 점이 같이 움직여요.' : ''}</p>
          <div class="hm-legend">느림<i></i>빠름</div>
        </div>
      </section>
      ${
        versus && said
          ? `<section class="hm-gap hm-white">
              <div class="hm-wrap">
                <header><h2>어디서 벌어졌나</h2><p>가운데 줄이 ${days[1]}의 나.<br>그 위로 올라가면 ${days[0]}의 내가 앞이에요.</p></header>
                <div class="hm-plot" tabindex="0" role="slider" aria-label="달린 거리" aria-valuemin="0" aria-valuemax="100">
                  ${gapPicture(said, versus.total, days)}
                  <i class="hm-veil"></i><i class="hm-cut"></i>
                </div>
                <div class="hm-splits" style="grid-template-columns:${versus.splits[0].map(({ metres }) => `${metres}fr`).join(' ')}">
                  ${versus.splits[0]
                    .map((split, i, list) => {
                      const other = versus.splits[1][i];
                      const seconds = other
                        ? Math.round(
                            ((split.pace - other.pace) * split.metres) / 1000,
                          )
                        : null;
                      const chip =
                        seconds === null
                          ? ''
                          : seconds === 0
                            ? '<span class="hm-chip">같음</span>'
                            : seconds < 0
                              ? `<span class="hm-chip hm-good">${formatGap(seconds)} 빠름</span>`
                              : `<span class="hm-chip">${formatGap(seconds)} 느림</span>`;
                      return `<div class="hm-split"><span class="hm-k">${splitName(split, i, versus.every, i === list.length - 1)} ${chip}</span><b>${formatPace(split.pace)}</b>${other ? `<span class="hm-o">지난번 ${formatPace(other.pace)}</span>` : ''}</div>`;
                    })
                    .join('')}
                </div>
              </div>
            </section>`
          : ''
      }
      <section class="hm-days hm-white" id="hm-days">
        <div class="hm-wrap">
          <header><h2>이 길을 달린 날들</h2><p>고른 날의 내가 같이 달려요.<br>막대가 짧을수록 빨리 달린 날이에요.</p></header>
          <ol>
            ${mates
              .map((run) => {
                const state =
                  run === newest ? 'new' : run === base ? 'base' : '';
                return `<li class="hm-day${state ? ` hm-${state}` : ''}">
                  <i aria-hidden="true"></i>
                  <b>${formatDay(run.record.startMs)}</b>
                  <span class="hm-bar"><span style="width:${((run.seconds / slowest) * 100).toFixed(1)}%"></span><small>${formatPace(run.pace)}/km · ${formatKm(run.metres)}</small></span>
                  ${state === 'new' ? '<span class="hm-chip hm-good">달리는 중</span>' : state === 'base' ? '<span class="hm-chip hm-ink">같이 달리는 중</span>' : '<button type="button" class="hm-chip hm-with">같이 달리게 하기</button>'}
                  <span class="hm-time">${formatDuration(run.seconds * 1000)}</span>
                  <button type="button" class="hm-forget" aria-label="${formatDay(run.record.startMs)} 기록 지우기">지우기</button>
                </li>`;
              })
              .join('')}
          </ol>
          <p class="hm-more">${all.length > mates.length ? `다른 길을 달린 기록이 ${all.length - mates.length}개 더 있어요.` : '기록은 이 브라우저에만 저장돼요.'} <button type="button" class="hm-pick">기록을 골라서 서너 개 비교하기</button></p>
        </div>
      </section>
      ${invite(newest)}
      ${
        versus
          ? `<div class="hm-player" role="group" aria-label="다시 보기">
              <button type="button" class="hm-play" aria-label="달리기"></button>
              <b class="hm-clock">0:00</b>
              <div class="hm-scrub" tabindex="0" role="slider" aria-label="달린 거리" aria-valuemin="0" aria-valuemax="100"><i class="hm-fill"></i>${said?.passed ? `<i class="hm-tick" style="left:${(said.passed * 100).toFixed(1)}%"></i>` : ''}<i class="hm-knob"></i></div>
              <span class="hm-at"></span>
              <span class="hm-now"></span>
              <button type="button" class="hm-speed">천천히 보기</button>
            </div>`
          : ''
      }`;
    wire(newest, base, all, versus, mates, said);
  }

  function wire(
    newest: RecordRun | null,
    base: RecordRun | null,
    all: RecordRun[],
    versus: Versus | null = null,
    mates: RecordRun[] = [],
    said: Verdict | null = null,
  ): void {
    reveal();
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
    on('.hm-battle', () => options.onBattle?.());
    on('.hm-pick', () => options.onPick?.());
    if (!newest) return;
    const everyone = all.map(({ record }) => record);
    on('.hm-twin', () => options.onTwin?.(newest));
    on('.hm-course', () => options.onCourse?.(newest.record, everyone));
    on(
      '.hm-replay',
      () => base && options.onReplay?.([newest.record, base.record]),
    );
    on('.hm-forget', (index) => void forget(mates[index].record));
    page.querySelectorAll<HTMLElement>('.hm-day').forEach((row, index) =>
      row.querySelector('.hm-with')?.addEventListener('click', () => {
        baseId = mates[index].record.id;
        show();
      }),
    );
    bringMap(newest, versus);
    if (versus && said) void replay(versus, said);
  }

  /** Sections come in as they are scrolled to; once. */
  function reveal(): void {
    const sections = page.querySelectorAll('section');
    if (!('IntersectionObserver' in window)) {
      sections.forEach((section) => section.classList.add('hm-seen'));
      return;
    }
    const seen = new IntersectionObserver(
      (entries) =>
        entries.forEach(({ isIntersecting, target }) => {
          if (isIntersecting) target.classList.add('hm-seen');
        }),
      { threshold: 0.18 },
    );
    sections.forEach((section) => seen.observe(section));
    const before = watching;
    watching = {
      disconnect() {
        seen.disconnect();
        before?.disconnect();
      },
    } as IntersectionObserver;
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
      spots?.forEach(({ x, head }, i) => {
        tags[i].style.transform =
          `translate(${x}px, ${head}px) translate(-50%, -160%)`;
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
      if (made.playing && side !== 0 && sign !== 0 && sign !== side) {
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
    if (mine === drawn && !still) made.play();
    else moved();
  }

  show();
  void storage
    ?.listRuns()
    .then((kept) => {
      records = [...kept];
      show();
    })
    .catch((error: unknown) => console.error(error));
  return page;
}
