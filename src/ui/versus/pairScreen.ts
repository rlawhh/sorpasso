import { openOverlay } from '../overlay';
import { linePath, PLOT_HEIGHT, PLOT_WIDTH } from '../plot';
import { formatDuration, type UploadedRecord } from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { STEP_M } from '../course/courseProfile';
import type { Run } from '../course/run';
import { hostStage } from './hostStage';
import { createMiniMap, type MiniMap } from './miniMap';
import { createPlayback } from './playback';
import { DIFFERENT_COURSE, splitTable, tableColumns } from './splitTable';
import { createPair, SHIRTS, type Pair } from './stage';
import {
  clockAt,
  finishedBefore,
  leadCurve,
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
const CLAY = '#c3c9ca';
const CLAY_LINE = '#a9b0b2';
/** Who leads changes all the time in the first metres, so an overtaking there is not told. */
const SETTLED = 0.04;
/** Runners closer than this (pixels) get their names on the outside. */
const CLOSE_PX = 150;
/** Room a name needs to the right of its runner. */
const NAME_PX = 84;
/** The gap's number stands between the runners when it fits there, else below. */
const NARROW_GAP_PX = 110;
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
  const { runs, names, total, same } = versus;
  // Seconds the newest run is ahead, along the course; null where one of them had no GPS.
  const leads = leadCurve(versus, 1, STEPS).map((seconds) =>
    seconds === null ? null : -seconds,
  );
  const known = leads.filter((lead) => lead !== null);
  const leadNow = (metres: number) =>
    leads[Math.round((metres / total) * STEPS)];
  const reach = Math.max(...known.map(Math.abs), LEAST_REACH_S);
  /** Metres between the two as the picture shows them: where each was last seen. */
  const gapAt = (metres: number) => {
    const clock = clockAt(versus, metres);
    return metresAt(runs[0], clock) - metresAt(runs[1], clock);
  };
  const widest = Math.max(
    ...leads.map((_, k) => Math.abs(gapAt((k / STEPS) * total))),
  );
  // Who led is only asked where it is known; a hole in between changes nothing about who passed whom.
  const passed = lastPassing(carried(leads));

  const element = document.createElement('section');
  element.className = 'versus-screen';
  element.setAttribute('aria-label', '기록 비교');
  element.innerHTML = `
    <header class="vs-head">
      <button type="button" class="vs-back btn-plain btn-back">${backTo}</button>
      <h1 class="vs-title"></h1>
      <p class="vs-sub"></p>
      ${same ? '' : `<p class="vs-sub">${DIFFERENT_COURSE}</p>`}
    </header>
    ${same ? '<div class="vs-map" aria-hidden="true" inert></div>' : ''}
    <div class="vs-stage">
      <canvas aria-hidden="true"></canvas>
      ${names.map((name) => `<div class="vs-who"><b>${name}</b><span></span></div>`).join('')}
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

  /** Names who leads in a half of the graph, on the empty side of the zero line. */
  function nameLeader(label: Element, lead: number | null): void {
    if (lead === null || Math.abs(lead) < 1) return;
    label.textContent = `${names[lead > 0 ? 0 : 1]}이 앞`;
    label.classList.toggle('vs-below', lead > 0);
  }
  const [early, late] = element.querySelectorAll('.vs-ahead');
  if (passed !== null) {
    nameLeader(early, leads[Math.round((passed * STEPS) / 2)]);
  }
  nameLeader(late, known[known.length - 1] ?? null);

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

  const playback = createPlayback(find('.vs-play'), find('.plot'), total, show);

  function title(finished: boolean, lead: number | null): string {
    if (finished && same) {
      const seconds = -finishedBefore(versus, 1);
      return seconds
        ? `${names[seconds > 0 ? 0 : 1]}이 ${Math.abs(seconds)}초 먼저 들어왔어요`
        : '똑같이 들어왔어요';
    }
    if (lead === null) return NO_GPS;
    const seconds = Math.round(lead);
    const leader = names[seconds > 0 ? 0 : 1];
    return seconds
      ? `${leader}이 ${Math.abs(seconds)}초 앞서요`
      : '나란히 달리고 있어요';
  }

  function show(): void {
    const { metres } = playback;
    const clock = clockAt(versus, metres);
    const lead = leadNow(metres);
    const gap = gapAt(metres);
    // What may be said in metres: nothing while GPS is lost for one of them.
    const measured = metresAhead(versus, 1, clock);
    const text = title(metres >= total, lead);
    find('.vs-title').textContent = text;
    find('.vs-sub').textContent =
      `${formatKm(metres)}, ${formatDuration(clock * 1000)}`;
    const left = `${(metres / total) * 100}%`;
    find('.plot-cut').style.left = left;
    find('.vs-knob').style.left = left;
    find('.vs-knob').hidden = lead === null;
    find('.vs-knob').style.top = `${y(lead ?? 0)}%`;
    find('.plot').setAttribute('aria-valuenow', String(Math.round(metres)));
    find('.plot').setAttribute(
      'aria-valuetext',
      `${formatKm(metres)}, ${text}`,
    );
    const places = runs.map((run) => metresAt(run, clock));
    const labels = element.querySelectorAll<HTMLElement>('.vs-who');
    runs.forEach((run, i) => {
      map?.move(i, run, places[i]);
      labels[i].lastElementChild!.textContent = seenAt(run, clock)
        ? formatPace(paceAt(run, places[i]))
        : clock > run.seconds
          ? '기록 끝'
          : 'GPS 끊김';
    });
    const spots = host.stage?.draw(gap, playback.strides);
    if (spots) placeLabels(spots, measured, labels);
  }

  /** Puts the names over the runners and the ruler with the gap under them. */
  function placeLabels(
    spots: ReturnType<Pair['draw']>,
    measured: number | null,
    labels: NodeListOf<HTMLElement>,
  ): void {
    const wide = find('.vs-stage').clientWidth;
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
        `translate(${x}px, ${Math.max(head - 64, 0)}px)`;
    });
    const ruler = find('.vs-gap');
    ruler.hidden = measured !== null && Math.abs(measured) < 1;
    ruler.classList.toggle('vs-tight', apart < NARROW_GAP_PX);
    ruler.style.width = `${apart}px`;
    ruler.style.transform = `translate(${Math.min(a.x, b.x)}px, ${Math.max(a.foot, b.foot) + 34}px)`;
    ruler.firstElementChild!.textContent =
      measured === null ? NO_VALUE : `${Math.round(Math.abs(measured))} m`;
  }

  const host = hostStage(
    element,
    createPair(find<HTMLCanvasElement>('.vs-stage canvas'), widest),
    playback,
    show,
  );
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    host.close();
    map?.close();
    closeOverlay();
    onClose?.();
  }
  find('.vs-back').addEventListener('click', close);
  show();
  find('.vs-back').focus({ preventScroll: true });
  return { element, ready: host.ready, close };
}

function paceAt({ paces }: Run, metres: number): number {
  return paces[
    Math.min(Math.max(Math.round(metres / STEP_M), 0), paces.length - 1)
  ];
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
