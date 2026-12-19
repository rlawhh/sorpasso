import { openOverlay } from '../overlay';
import { PLOT_HEIGHT, PLOT_WIDTH } from '../plot';
import { formatDuration, type UploadedRecord } from '../upload/records';
import { formatKm } from '../upload/totals';
import { hostStage } from './hostStage';
import { createMiniMap } from './miniMap';
import {
  brokenLine,
  carried,
  type VersusOptions,
  type VersusScreen,
} from './pairScreen';
import { createPlayback } from './playback';
import { DIFFERENT_COURSE, splitTable, tableColumns } from './splitTable';
import { createTrack, SHIRTS } from './stage';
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
/** The graph reaches at least this many seconds to both sides. */
const LEAST_REACH_S = 6;
/** Must match the phone layout in versus.css. */
const PHONE_PX = 820;
const GREY_LINE = '#a9b0b2';
/** Before this many metres nobody leads yet. */
const START_M = 20;
/** Heights of the graph and of one name at the end of a line (pixels). */
const GRAPH_PX = 104;
const NAME_PX = 19;
const NO_VALUE = '—';

/**
 * Three or four records: one lane each, and a graph in which the newest run is the straight line and the others
 * go above it where they were ahead.
 */
export function openGroupScreen(
  root: HTMLElement,
  records: readonly UploadedRecord[],
  { backTo = '기록 고르기', onClose }: VersusOptions = {},
): VersusScreen {
  const versus = readVersus(records, tableColumns());
  const { runs, names, total, same } = versus;
  // Null where a run passed without GPS: nothing is drawn or said there.
  const curves = runs.map((_, i) => leadCurve(versus, i, STEPS));
  const all = curves.flat().filter((lead) => lead !== null);
  const high = Math.max(LEAST_REACH_S, ...all);
  const low = Math.min(-LEAST_REACH_S, ...all);
  const y = (seconds: number) => 6 + ((high - seconds) / (high - low)) * 88;
  /** Metres everyone is ahead of the first one in the picture: where each was last seen at that moment. */
  const aheadAt = (metres: number) => {
    const clock = clockAt(versus, metres);
    return runs.map((run) => metresAt(run, clock) - metresAt(runs[0], clock));
  };
  const widest = Math.max(
    ...curves[0].map((_, k) => {
      const ahead = aheadAt((k / STEPS) * total);
      return Math.max(...ahead) - Math.min(...ahead);
    }),
  );
  const colours = SHIRTS.slice(0, runs.length);

  const element = document.createElement('section');
  element.className = 'versus-screen vs-group';
  element.setAttribute('aria-label', '기록 비교');
  element.innerHTML = `
    <header class="vs-head">
      <button type="button" class="vs-back btn-plain btn-back">${backTo}</button>
      <h1 class="vs-title"></h1>
      <p class="vs-sub"></p>
      ${same ? '' : `<p class="vs-sub">${DIFFERENT_COURSE}</p>`}
    </header>
    ${same ? '<div class="vs-map" aria-hidden="true"></div>' : ''}
    <div class="vs-stage">
      <canvas aria-hidden="true"></canvas>
      ${names.map((name) => `<div class="vs-lane"><b>${name}</b><span></span></div>`).join('')}
      <p class="vs-wait" role="status">분신을 부르는 중이에요</p>
    </div>
    <div class="vs-race">
      <button type="button" class="vs-play"></button>
      <div class="plot" tabindex="0" role="slider" aria-label="달린 거리"
        aria-valuemin="0" aria-valuemax="${Math.round(total)}">
        <svg viewBox="0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}" preserveAspectRatio="none" aria-hidden="true"></svg>
        <span class="vs-ahead">${names[0]}보다 앞</span>
        <span class="vs-ahead vs-below">${names[0]}보다 뒤</span>
        <i class="plot-cut"></i>
      </div>
      <ol class="vs-ends" aria-hidden="true"></ol>
      ${splitTable(versus, colours)}
    </div>
  `;
  const find = <T extends Element = HTMLElement>(selector: string) =>
    element.querySelector<T>(selector)!;
  const closeOverlay = openOverlay(root, element);

  // The newest run goes on last, so its line lies on top.
  find('.plot svg').innerHTML = curves
    .map((curve, i) => {
      const line = curve.map((seconds, k): [number, number] | null =>
        seconds === null ? null : [(k / STEPS) * PLOT_WIDTH, y(seconds)],
      );
      return `<path class="plot-line" style="stroke:${colours[i]}" d="${brokenLine(line)}" />`;
    })
    .reverse()
    .join('');
  const ends = curves.map(
    (curve) => (y(carried(curve)[STEPS]) / 100) * GRAPH_PX,
  );
  find('.vs-ends').innerHTML = spreadOut(ends, NAME_PX, GRAPH_PX)
    .map(
      (top, i) =>
        `<li style="top:${top}px"><i style="background:${colours[i]}"></i>${names[i]}</li>`,
    )
    .join('');

  const map = same
    ? createMiniMap(
        find('.vs-map'),
        runs[0],
        runs[0].points.map(() => GREY_LINE),
        colours,
      )
    : null;
  const playback = createPlayback(find('.vs-play'), find('.plot'), total, show);
  const lanes = element.querySelectorAll<HTMLElement>('.vs-lane');

  function show(): void {
    const { metres } = playback;
    const clock = clockAt(versus, metres);
    const ahead = aheadAt(metres);
    const atEnd = metres >= total;
    const finished = atEnd && same;
    // What may be said: nothing for a run whose GPS is lost at that moment.
    const measured = runs.map((_, i) => metresAhead(versus, i, clock));
    // In seconds: at the end by the finishing times, as the table shows them.
    const leads = runs.map((_, i) =>
      finished
        ? finishedBefore(versus, i)
        : curves[i][Math.round((metres / total) * STEPS)],
    );
    const whole = (value: number | null) =>
      value === null ? null : Math.round(value);
    const rounded = measured.map(whole);
    const score = (finished ? leads : rounded).map(whole);
    const best = Math.max(...score.map((value) => value ?? -Infinity));
    const leaders = names.filter((_, i) => score[i] === best);
    const top = score.indexOf(best);
    const text =
      metres < START_M
        ? '다 같이 출발해요'
        : leaders.length > 1
          ? `${leaders.join(', ')}이 ${finished ? '같이 제일 빨랐어요' : '나란히 앞서요'}`
          : `${names[top]}이 제일 ${finished ? '빨랐어요' : '앞서요'}`;
    const behind = whole(leads[top]);
    find('.vs-title').textContent = text;
    find('.vs-sub').textContent =
      `${formatKm(metres)}, ${formatDuration(clock * 1000)}` +
      (behind !== null && behind > 0
        ? `. ${names[0]}은 ${behind}초 뒤예요`
        : '');
    find('.plot-cut').style.left = `${(metres / total) * 100}%`;
    find('.plot').setAttribute('aria-valuenow', String(Math.round(metres)));
    find('.plot').setAttribute(
      'aria-valuetext',
      `${formatKm(metres)}, ${text}`,
    );
    runs.forEach((run, i) => {
      map?.move(i, run, metresAt(run, clock));
      lanes[i].lastElementChild!.textContent = laneText(
        i,
        rounded[i],
        (finished && whole(leads[i])) || 0,
        seenAt(run, clock) ? NO_VALUE : 'GPS 끊김',
      );
    });
    host.stage?.draw(ahead, playback.strides).forEach((top, i) => {
      lanes[i].style.transform = `translateY(${top}px) translateY(-50%)`;
    });
  }

  function laneText(
    i: number,
    metres: number | null,
    secondsEarly: number,
    unknown: string,
  ): string {
    if (i === 0) return '기준';
    if (secondsEarly > 0) return `${secondsEarly}초 먼저 도착`;
    if (metres === null) return unknown;
    if (metres === 0) return '나란히';
    return `${Math.abs(metres)} m ${metres > 0 ? '앞' : '뒤'}`;
  }

  /** Where the runners may begin. Only the names count: the text under them changes, and the scale must not. */
  const namesEnd = () =>
    Math.max(
      find('.vs-stage').clientWidth > PHONE_PX ? 200 : 84,
      ...[...lanes].map(
        (lane) =>
          lane.offsetLeft + (lane.firstElementChild as HTMLElement).offsetWidth,
      ),
    );
  const host = hostStage(
    element,
    createTrack(
      find<HTMLCanvasElement>('.vs-stage canvas'),
      runs.length,
      widest,
      namesEnd,
    ),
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

/** Moves labels apart that would touch, keeping their order and all of them within `height`. */
export function spreadOut(
  tops: readonly number[],
  gap: number,
  height: number,
): number[] {
  const order = tops.map((_, i) => i).sort((a, b) => tops[a] - tops[b]);
  const placed: number[] = [];
  order.forEach((i, k) => {
    placed[k] = k ? Math.max(tops[i], placed[k - 1] + gap) : tops[i];
  });
  for (let k = placed.length - 1; k >= 0; k--) {
    const most = k === placed.length - 1 ? height : placed[k + 1] - gap;
    placed[k] = Math.min(placed[k], most);
  }
  const result: number[] = [];
  order.forEach((i, k) => (result[i] = placed[k]));
  return result;
}
