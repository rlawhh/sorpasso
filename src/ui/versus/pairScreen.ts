import { openOverlay } from '../overlay';
import { linePath, plain, PLOT_HEIGHT, PLOT_WIDTH, probeAlong } from '../plot';
import { formatDuration, type UploadedRecord } from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { STEP_M } from '../course/courseProfile';
import type { Run } from '../course/run';
import { readPerson } from '../battle/looks';
import { hostStage } from './hostStage';
import { gapText } from './gapText';
import { createMiniMap, type MiniMap } from './miniMap';
import { createPlayback, STRIDES_PER_SECOND } from './playback';
import {
  DIFFERENT_COURSE,
  gapTable,
  splitTable,
  tableColumns,
} from './splitTable';
import { createPair, SHIRTS, type Pair } from './stage';
import {
  aheadOnStage,
  clockAt,
  finishedBefore,
  leadCurve,
  newestLeadAt,
  metresAhead,
  metresAt,
  readVersus,
  seenAt,
} from './versusData';
import './versus.css';

/** Spots the graph is drawn through. */
const STEPS = 360;
/** The graph reaches at least this many seconds to both sides: a race within 2 seconds must not look dramatic. */
const LEAST_REACH_S = 6;
/** The earlier run's mark in the table and on the small map: the page's grey for a mark that is not the one meant. */
const CLAY = 'var(--bar)';
const CLAY_LINE = '#a9b0b2';
/** Who leads changes all the time in the first metres, so an overtaking there is not told. */
const SETTLED = 0.04;
/** Runners closer than this (pixels) get their names on the outside. */
const CLOSE_PX = 150;
/** Room a name needs to the right of its runner. */
const NAME_PX = 84;
/** The gap's number stands between the runners when it fits there, else below. */
const NARROW_GAP_PX = 110;
/** Room the ruler and its number need above the stage's lower edge; more when the number stands below the ruler. */
const RULER_PX = 34;
const RULER_TIGHT_PX = 58;
/** Room on the stage for the words on the left and the course on the right, as in versus.css; on a phone neither lies there. */
const PHONE_PX = 820;
const WORDS_PX = 380;
const COURSE_PX = 290;
/** After the finish they run on in slow motion, at this share of their steps, and get there in so many seconds. */
const SLOW = 0.3;
const SLOWING_S = 1.2;
const NO_GPS = 'GPS가 끊긴 곳이라 비교할 수 없어요';
const NO_VALUE = '—';

export interface VersusOptions {
  /** Text of the back button: where it leads. */
  backTo?: string;
  onClose?(): void;
}

export interface VersusScreen {
  element: HTMLElement;
  /** Settles once the runners stand there (or are known not to come). */
  ready: Promise<void>;
  /** Removes everything this screen made, then calls onClose. */
  close(): void;
}

/** Two records side by side: two runners as far apart as they really were, the gap along the course, and every kilometre. */
export function openPairScreen(
  root: HTMLElement,
  records: readonly [UploadedRecord, UploadedRecord],
  { backTo = '기록 고르기', onClose }: VersusOptions = {},
): VersusScreen {
  const versus = readVersus(records, tableColumns());
  const { runs, names, total, same, every } = versus;
  const newest = records[records[0].startMs < records[1].startMs ? 1 : 0];
  // Seconds the newest run is ahead, along the course; null where one of them had no GPS.
  const leads = leadCurve(versus, 1, STEPS).map((seconds) =>
    seconds === null ? null : -seconds,
  );
  const known = leads.filter((lead) => lead !== null);
  const leadNow = (metres: number) =>
    leads[Math.round((metres / total) * STEPS)];
  const reach = Math.max(...known.map(Math.abs), LEAST_REACH_S);
  /** Metres between the two as the picture shows them. */
  const gapAt = (metres: number) => -aheadOnStage(versus, metres)[1];
  const widest = Math.max(
    ...leads.map((_, k) => Math.abs(gapAt((k / STEPS) * total))),
  );
  const passed = seenPassing(leads);

  const element = document.createElement('section');
  element.className = 'versus-screen vs-pair';
  element.setAttribute('aria-label', '기록 비교');
  element.innerHTML = `
    <header class="vs-head">
      <button type="button" class="vs-back btn-plain btn-back">${backTo}</button>
    </header>
    <div class="vs-say">
      <h1 class="vs-title"></h1>
      <p class="vs-sub"></p>
      ${same ? '' : `<p class="vs-sub">${DIFFERENT_COURSE}</p>`}
      <button type="button" class="vs-again btn-line">다시 보기</button>
    </div>
    ${same ? '<div class="vs-map" aria-hidden="true" inert></div>' : ''}
    <div class="vs-stage">
      <canvas aria-hidden="true"></canvas>
      ${names.map((name) => `<div class="vs-who"><b>${plain(name)}</b><span></span></div>`).join('')}
      <div class="vs-gap"><span></span></div>
      <p class="vs-wait" role="status">분신을 불러오는 중이에요</p>
    </div>
    <div class="vs-race">
      <button type="button" class="vs-play"></button>
      <div class="plot" tabindex="0" role="slider" aria-label="달린 거리"
        aria-valuemin="0" aria-valuemax="${Math.round(total)}">
        <svg viewBox="0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}" preserveAspectRatio="none" aria-hidden="true"></svg>
        <span class="vs-ahead"></span><span class="vs-ahead vs-late"></span>
        <i class="plot-cut"></i><i class="vs-knob"></i>
        ${passed === null ? '' : `<em style="left:${passed * 100}%"${passed > 0.5 ? ' class="vs-right"' : ''}>${formatKm(passed * total, 1)}에서 ${(known[known.length - 1] ?? 0) > 0 ? '앞질렀어요' : '따라잡혔어요'}</em>`}
      </div>
      ${splitTable(versus, [SHIRTS[0], CLAY])}
      ${gapTable([names[0]], [(metres) => newestLeadAt(versus, metres)], total)}
    </div>
  `;
  const find = <T extends Element = HTMLElement>(selector: string) =>
    element.querySelector<T>(selector)!;
  const closeOverlay = openOverlay(root, element);

  const y = (seconds: number) => 50 - (seconds / reach) * 42;
  const spot = (value: number, k: number): [number, number] => [
    (k / STEPS) * PLOT_WIDTH,
    y(value),
  ];
  /** The room between the curve and the zero line, on one side of it. Nothing is filled where the lead isn't known. */
  const side = (clip: (seconds: number) => number) =>
    `${linePath([[0, y(0)], ...leads.map((lead, k) => spot(clip(lead ?? 0), k)), [PLOT_WIDTH, y(0)]])}Z`;
  find('.plot svg').innerHTML = `
    <path class="vs-mine" d="${side((lead) => Math.max(lead, 0))}" />
    <path class="vs-theirs" d="${side((lead) => Math.min(lead, 0))}" />
    <path class="vs-level" d="M0 ${y(0)}H${PLOT_WIDTH}" />
    <path class="plot-line" d="${brokenLine(leads.map((lead, k) => (lead === null ? null : spot(lead, k))))}" />`;

  /** Names who leads in a half of the graph, on the empty side of the zero line; at the line's end, by how much. */
  function nameLeader(label: Element, lead: number | null, by = false): void {
    if (lead === null || Math.abs(lead) < 1) return;
    label.textContent = `${names[lead > 0 ? 0 : 1]}이 ${by ? `${gapText(Math.abs(lead))} ` : ''}앞`;
    label.classList.toggle('vs-below', lead > 0);
  }
  const [early, late] = element.querySelectorAll('.vs-ahead');
  if (passed !== null) {
    nameLeader(early, leads[Math.round((passed * STEPS) / 2)]);
  }
  // On one course by the finishing times, as the result and the table say it.
  nameLeader(late, same ? -finishedBefore(versus, 1) : leads[STEPS], true);

  const map: MiniMap | null = same
    ? createMiniMap(
        find('.vs-map'),
        runs[0],
        runs[0].points.map(({ distance }) =>
          (leadNow(Math.min(distance, total)) ?? -1) >= 0
            ? SHIRTS[0]
            : CLAY_LINE,
        ),
        [SHIRTS[0], CLAY],
      )
    : null;

  // Found once: `show` runs on every frame of a replay.
  const plot = find('.plot');
  const titleEl = find('.vs-title');
  const subEl = find('.vs-sub');
  const cut = find('.plot-cut');
  const knob = find('.vs-knob');
  const stageEl = find('.vs-stage');
  const ruler = find('.vs-gap');
  const labels = element.querySelectorAll<HTMLElement>('.vs-who');

  const playback = createPlayback(find('.vs-play'), plot, total, show, {
    onEnd: runOn,
  });
  const best = bestStretch(leads, total, every);

  /** Strides made since a finish, on top of those of the race. */
  let further = 0;
  let frame = 0;
  /** The race is over, but nobody freezes in the middle of a step: both go on in slow motion beside the result. */
  function runOn(): void {
    let last = performance.now();
    let since = 0;
    const tick = (now: number) => {
      if (closed || !playback.atEnd) return;
      const seconds = Math.min(Math.max(now - last, 0) / 1000, 0.05);
      last = now;
      since += seconds;
      const share = 1 - (1 - SLOW) * Math.min(since / SLOWING_S, 1);
      further += seconds * STRIDES_PER_SECOND * share;
      drawRunners();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  // Pointing at the graph reads it there; only pressing or dragging moves the runners.
  probeAlong(
    plot,
    (share) => {
      const lead = leads[Math.round(share * STEPS)];
      const level = lead === null || Math.round(lead) === 0;
      return [
        {
          value:
            lead === null
              ? 'GPS 끊김'
              : level
                ? '나란히'
                : gapText(Math.abs(lead)),
          label: `${level ? '' : `${names[lead > 0 ? 0 : 1]}이 앞, `}${formatKm(share * total)}`,
        },
      ];
    },
    () => playback.metres / total,
  );

  /** One sentence, with how much it is about as the largest thing on the screen. */
  function title(finished: boolean, lead: number | null): string {
    const ended = finished && same;
    if (!ended && lead === null) return NO_GPS;
    const seconds = ended ? -finishedBefore(versus, 1) : Math.round(lead ?? 0);
    if (!seconds) return ended ? '똑같이 들어왔어요' : '나란히 달리고 있어요';
    const ahead = seconds > 0;
    return `${plain(names[ahead ? 0 : 1])}이 <b${ahead ? ' class="vs-first"' : ''}>${gapText(Math.abs(seconds))}</b> ${ended ? '먼저 들어왔어요' : '앞서요'}`;
  }

  let said = '';
  /** Metres between the two: in the picture, and as it may be said. */
  let apart: [number, number | null] = [0, null];
  function show(): void {
    const { metres } = playback;
    const clock = clockAt(versus, metres);
    const lead = leadNow(metres);
    const gap = gapAt(metres);
    // What may be said in metres: nothing while GPS is lost for one of them.
    const measured = metresAhead(versus, 1, clock);
    const ended = metres >= total;
    const words = title(ended, lead);
    if (words !== said) titleEl.innerHTML = said = words;
    const text = titleEl.textContent;
    subEl.textContent =
      ended && best
        ? `${best.name} 구간에서 가장 크게 벌렸어요, ${gapText(best.seconds)}`
        : `${formatKm(metres)}, ${formatDuration(clock * 1000)}`;
    element.classList.toggle('vs-done', ended);
    const left = `${(metres / total) * 100}%`;
    cut.style.left = left;
    knob.style.left = left;
    knob.hidden = lead === null;
    knob.style.top = `${y(lead ?? 0)}%`;
    plot.setAttribute('aria-valuenow', String(Math.round(metres)));
    plot.setAttribute('aria-valuetext', `${formatKm(metres)}, ${text}`);
    const places = runs.map((run) => metresAt(run, clock));
    runs.forEach((run, i) => {
      map?.move(i, run, places[i]);
      labels[i].lastElementChild!.textContent = seenAt(run, clock)
        ? formatPace(paceAt(run, places[i]))
        : clock > run.seconds
          ? '기록 끝'
          : 'GPS 끊김';
    });
    apart = [gap, measured];
    drawRunners();
  }
  function drawRunners(): void {
    const spots = host.stage?.draw(apart[0], playback.strides + further);
    if (spots) placeLabels(spots, apart[1]);
  }

  /** Puts the names over the runners and the ruler with the gap under them. */
  function placeLabels(
    spots: ReturnType<Pair['draw']>,
    measured: number | null,
  ): void {
    const wide = stageEl.clientWidth;
    const [a, b] = spots;
    const apart = Math.abs(a.x - b.x);
    spots.forEach(({ x, head }, i) => {
      const onLeft = x < spots[1 - i].x || (x === spots[1 - i].x && i === 1);
      // To the left of its line: the left one of a close pair, and one at the right edge.
      labels[i].classList.toggle(
        'vs-flip',
        apart < CLOSE_PX ? onLeft : x > wide - NAME_PX,
      );
      labels[i].style.transform =
        `translate(${x}px, ${Math.max(head - 64, 12)}px)`;
    });
    const tight = apart < NARROW_GAP_PX;
    ruler.hidden = measured !== null && Math.abs(measured) < 1;
    ruler.classList.toggle('vs-tight', tight);
    ruler.style.width = `${apart}px`;
    // Under the feet, and never past the stage's lower edge: the number stands on the ruler, or below a short one.
    const lowest = stageEl.clientHeight - (tight ? RULER_TIGHT_PX : RULER_PX);
    ruler.style.transform = `translate(${Math.min(a.x, b.x)}px, ${Math.min(Math.max(a.foot, b.foot) + 34, lowest)}px)`;
    ruler.firstElementChild!.textContent =
      measured === null ? NO_VALUE : `${Math.round(Math.abs(measured))} m`;
  }

  const host = hostStage(
    element,
    createPair(
      find<HTMLCanvasElement>('.vs-stage canvas'),
      widest,
      readPerson(newest.id),
      () => (stageEl.clientWidth > PHONE_PX ? [WORDS_PX, COURSE_PX] : [0, 0]),
    ),
    playback,
    show,
  );
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    host.close();
    closeOverlay();
    onClose?.();
  }
  find('.vs-back').addEventListener('click', close);
  find('.vs-again').addEventListener('click', () => {
    playback.start();
    // The button goes away now, and the keyboard must not be left nowhere.
    find('.vs-play').focus({ preventScroll: true });
  });
  show();
  find('.vs-back').focus({ preventScroll: true });
  return { element, ready: host.ready, close };
}

function paceAt({ paces }: Run, metres: number): number {
  return paces[
    Math.min(Math.max(Math.round(metres / STEP_M), 0), paces.length - 1)
  ];
}

/**
 * The stretch in which the one in front at the end got the most out of the other, in seconds; null when nobody won
 * any, or when it isn't known. The last bit of a course counts only when it is a whole stretch.
 */
export function bestStretch(
  leads: readonly (number | null)[],
  total: number,
  every: number,
): { name: string; seconds: number } | null {
  const end = leads[leads.length - 1];
  if (end === null || Math.round(end) === 0) return null;
  const at = (metres: number) =>
    leads[
      Math.min(
        Math.round((metres / total) * (leads.length - 1)),
        leads.length - 1,
      )
    ];
  let best: { name: string; seconds: number } | null = null;
  for (let km = every; km * 1000 <= total + 5; km += every) {
    const [from, to] = [at((km - every) * 1000), at(km * 1000)];
    if (from === null || to === null) continue;
    const seconds = (to - from) * Math.sign(end);
    if (Math.round(seconds) > (best?.seconds ?? 0))
      best = {
        name: every === 1 ? `${km} km` : `${km - every}~${km} km`,
        seconds,
      };
  }
  return best;
}

/** An SVG path through the spots that are there; where one is missing the line stops and starts again after it. */
export function brokenLine(
  spots: readonly (readonly [number, number] | null)[],
): string {
  const parts: (readonly [number, number])[][] = [];
  spots.forEach((spot, k) => {
    if (!spot) return;
    if (k === 0 || !spots[k - 1]) parts.push([]);
    parts[parts.length - 1].push(spot);
  });
  return parts.map(linePath).join('');
}

/** Every unknown lead takes the one before it (0 at the start): for asking who led, never for showing a number. */
export function carried(leads: readonly (number | null)[]): number[] {
  const filled: number[] = [];
  leads.forEach((lead, k) => filled.push(lead ?? filled[k - 1] ?? 0));
  return filled;
}

/**
 * The same for a curve with holes. Null too when GPS was lost just before the passing or after it: then nobody saw
 * where the lead changed hands for good.
 */
export function seenPassing(leads: readonly (number | null)[]): number | null {
  const share = lastPassing(carried(leads));
  if (share === null) return null;
  const spot = Math.round(share * (leads.length - 1));
  return leads.slice(spot - 1).includes(null) ? null : share;
}

/** Where (share of the course) the one leading at the end took the lead for good; null when they led all along. */
export function lastPassing(leads: readonly number[]): number | null {
  const last = leads.length - 1;
  const winner = Math.sign(leads[last]);
  if (winner === 0) return null;
  for (let k = last; k > last * SETTLED; k--) {
    if (Math.sign(leads[k - 1]) === -winner) return k / last;
  }
  return null;
}
