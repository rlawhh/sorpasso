import { readRun, type RecordRun } from '../course/run';
import { isWholeKm, type Split } from '../course/courseProfile';
import {
  formatDay,
  formatDuration,
  readRecordFiles,
  type UploadedRecord,
  type UploadProblem,
} from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { carried } from '../versus/pairScreen';
import { createPair, type Pair } from '../versus/stage';
import {
  clockAt,
  metresAt,
  setAgainst,
  type Versus,
} from '../versus/versusData';
import { formatGap, matesOf, verdictOf, type Verdict } from './homeData';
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

/** The picture shows the two this far apart (metres) when it can: close enough to stand in one frame. */
const NEAR_M = 12;

/**
 * The moment the first screen shows: after the lead changed hands (or from the start), the first spot where the two
 * are NEAR_M apart; when they never are, the end. Always a real moment of both runs, never a made-up gap.
 */
function momentOf(
  versus: Versus,
  passed: number | null,
): { metres: number; gap: number } {
  const { runs, total } = versus;
  const from = (passed ?? 0) * total;
  const gapAt = (metres: number) => {
    const clock = clockAt(versus, metres);
    return metresAt(runs[0], clock) - metresAt(runs[1], clock);
  };
  for (let k = 0; k <= 60; k++) {
    const metres = from + ((total - from) * k) / 60;
    if (Math.abs(gapAt(metres)) >= NEAR_M)
      return { metres, gap: gapAt(metres) };
  }
  return { metres: total, gap: gapAt(total) };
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
  let frame = 0;
  let drawn = 0;
  function closeStage(): void {
    drawn++;
    cancelAnimationFrame(frame);
    pair?.close();
    pair = null;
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
        ${versus ? '<div class="hm-stage"><canvas aria-hidden="true"></canvas><span class="hm-tag"></span><span class="hm-tag"></span><b class="hm-apart"></b></div>' : ''}
        <div class="hm-wrap hm-copy">
          <p class="hm-lead">${said ? said.lead : days[0]}</p>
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
      ${
        versus && said
          ? `<section class="hm-gap hm-white">
              <div class="hm-wrap">
                <header><h2>어디서 벌어졌나</h2><p>가운데 줄이 ${days[1]}의 나.<br>그 위로 올라가면 ${days[0]}의 내가 앞이에요.</p></header>
                ${gapPicture(said, versus.total, days)}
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
      ${invite(newest)}`;
    wire(newest, base, all, versus, mates, said?.passed ?? null);
  }

  function wire(
    newest: RecordRun | null,
    base: RecordRun | null,
    all: RecordRun[],
    versus: Versus | null = null,
    mates: RecordRun[] = [],
    passed: number | null = null,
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
    if (versus) void bringRunners(versus, passed);
  }

  /** Both runners at one real moment of the two runs, as far apart as they were then. */
  async function bringRunners(
    versus: Versus,
    passed: number | null,
  ): Promise<void> {
    const canvas = page.querySelector<HTMLCanvasElement>('.hm-stage canvas');
    if (!canvas) return;
    const mine = drawn;
    const { metres, gap } = momentOf(versus, passed);
    const apart = page.querySelector<HTMLElement>('.hm-apart')!;
    apart.textContent =
      Math.abs(gap) < 1
        ? '나란히'
        : `${formatKm(metres, 1)} 지점 · ${Math.round(Math.abs(gap))} m 차이`;
    let made: Pair;
    try {
      made = await createPair(canvas, Math.max(Math.abs(gap), 6));
    } catch (error) {
      // Without 3D the page still says everything in words and numbers.
      console.error(error);
      return;
    }
    if (mine !== drawn) {
      made.close();
      return;
    }
    pair = made;
    page.querySelector('.hm-stage')!.classList.add('hm-ready');
    const tags = page.querySelectorAll<HTMLElement>('.hm-tag');
    tags.forEach((tag, i) => (tag.textContent = versus.names[i]));
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const size = new ResizeObserver(() => pair?.resize());
    size.observe(canvas);
    const draw = (now: number) => {
      if (mine !== drawn || !pair) {
        size.disconnect();
        return;
      }
      pair
        .draw(gap, still ? 0.3 : (now / 1000) * 2.7)
        .forEach(({ x, head }, i) => {
          tags[i].style.transform =
            `translate(${x}px, ${head}px) translate(-50%, -160%)`;
        });
      if (!still) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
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
