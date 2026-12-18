import { openOverlay } from '../overlay';
import { linePath, PLOT_HEIGHT, PLOT_WIDTH } from '../plot';
import { formatDuration, type UploadedRecord } from '../upload/records';
import { formatKm } from '../upload/totals';
import { hostStage } from './hostStage';
import { createMiniMap } from './miniMap';
import type { VersusOptions, VersusScreen } from './pairScreen';
import { createPlayback } from './playback';
import { DIFFERENT_COURSE, splitTable, tableColumns } from './splitTable';
import type { Runner } from '../../twin/runner';
import { createTrack, SHIRTS } from './stage';
import {
  clockAt,
  finishedBefore,
  leadCurve,
  metresAhead,
  readVersus,
  type Versus,
} from './versusData';
import './versus.css';

/** Spots the graph is drawn through. */
const STEPS = 360;
/** The graph reaches at least this many seconds to both sides. */
const LEAST_REACH_S = 6;
/** Must match the phone layout in versus.css. */
const PHONE_PX = 820;
/** A side of the graph is named only when somebody is this many seconds into it: with nobody there the first runner's line lies at that edge, under the words. */
const SIDE_S = 1;
const GREY_LINE = '#a9b0b2';
/** Before this many metres nobody leads yet. */
const START_M = 20;
/** Heights of the graph and of one name at the end of a line (pixels). */
const GRAPH_PX = 104;
const NAME_PX = 19;

/** What a race shows at one spot of the course. Everyone is set against the first runner. */
export interface RaceMoment {
  names: string[];
  /** So early that nobody leads yet. */
  starting: boolean;
  atEnd: boolean;
  /** At the end of a course everyone ran: the finishing times count. */
  finished: boolean;
  /** Whole metres each one is ahead of the first runner. */
  metres: number[];
  /** Whole seconds each one is ahead of the first runner. */
  seconds: number[];
}

/** The words of a race screen, and who runs on it. */
export interface RaceVoice {
  label: string;
  title(moment: RaceMoment, distance: string): string;
  /** Goes after the distance and the clock under the title. */
  aside(moment: RaceMoment): string;
  /** Under a runner's name. */
  lane(i: number, moment: RaceMoment): string;
  cast?: (lane: number) => Promise<Runner>;
}

/** By seconds once the finishing times count, by metres before. */
export const raceScore = ({ finished, seconds, metres }: RaceMoment) =>
  finished ? seconds : metres;

/** My own runs: the newest is the one the others are measured by, and nobody gets a place. */
const OWN_RUNS: RaceVoice = {
  label: '기록 비교',
  title(moment) {
    const { names, starting, finished } = moment;
    if (starting) return '다 같이 출발해요';
    const score = raceScore(moment);
    const best = Math.max(...score);
    const leaders = names.filter((_, i) => score[i] === best);
    return leaders.length > 1
      ? `${leaders.join(', ')}이 ${finished ? '같이 제일 빨랐어요' : '나란히 앞서요'}`
      : `${leaders[0]}이 제일 ${finished ? '빨랐어요' : '앞서요'}`;
  },
  aside(moment) {
    const lead = moment.seconds[topOf(raceScore(moment))];
    return lead > 0 ? `. ${moment.names[0]}은 ${lead}초 뒤예요` : '';
  },
  lane(i, { finished, metres, seconds }) {
    if (i === 0) return '기준';
    if (finished && seconds[i] > 0) return `${seconds[i]}초 먼저 도착`;
    if (metres[i] === 0) return '나란히';
    return `${Math.abs(metres[i])} m ${metres[i] > 0 ? '앞' : '뒤'}`;
  },
};

const topOf = (score: readonly number[]) => score.indexOf(Math.max(...score));

/**
 * Three or four records: one lane each, and a graph in which the newest run is the straight line and the others
 * go above it where they were ahead.
 */
export function openGroupScreen(
  root: HTMLElement,
  records: readonly UploadedRecord[],
  options: VersusOptions = {},
): VersusScreen {
  return openRace(root, readVersus(records, tableColumns()), OWN_RUNS, options);
}

/** Two to four runners, one lane each, said in the words of `voice`. */
export function openRace(
  root: HTMLElement,
  versus: Versus,
  voice: RaceVoice,
  { backTo = '기록 고르기', onClose }: VersusOptions = {},
): VersusScreen {
  const { runs, names, total, same } = versus;
  const curves = runs.map((_, i) => leadCurve(versus, i, STEPS));
  const all = curves.flat();
  const high = Math.max(LEAST_REACH_S, ...all);
  const low = Math.min(-LEAST_REACH_S, ...all);
  const y = (seconds: number) => 6 + ((high - seconds) / (high - low)) * 88;
  const aheadAt = (metres: number) => {
    const clock = clockAt(versus, metres);
    return runs.map((_, i) => metresAhead(versus, i, clock));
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
  element.setAttribute('aria-label', voice.label);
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
        <span class="vs-ahead" ${Math.max(...all) < SIDE_S ? 'hidden' : ''}>${names[0]}보다 앞</span>
        <span class="vs-ahead vs-below" ${Math.min(...all) > -SIDE_S ? 'hidden' : ''}>${names[0]}보다 뒤</span>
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
      const line = curve.map((seconds, k): [number, number] => [
        (k / STEPS) * PLOT_WIDTH,
        y(seconds),
      ]);
      return `<path class="plot-line" style="stroke:${colours[i]}" d="${linePath(line)}" />`;
    })
    .reverse()
    .join('');
  const ends = curves.map((curve) => (y(curve[STEPS]) / 100) * GRAPH_PX);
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
    const moment: RaceMoment = {
      names,
      starting: metres < START_M,
      atEnd,
      finished,
      metres: ahead.map(Math.round),
      // At the end by the finishing times, as the table shows them.
      seconds: runs.map((_, i) =>
        finished
          ? finishedBefore(versus, i)
          : Math.round(curves[i][Math.round((metres / total) * STEPS)]),
      ),
    };
    const text = voice.title(moment, formatKm(metres));
    find('.vs-title').textContent = text;
    find('.vs-sub').textContent =
      `${formatKm(metres)}, ${formatDuration(clock * 1000)}` +
      voice.aside(moment);
    find('.plot-cut').style.left = `${(metres / total) * 100}%`;
    find('.plot').setAttribute('aria-valuenow', String(Math.round(metres)));
    find('.plot').setAttribute(
      'aria-valuetext',
      `${formatKm(metres)}, ${text}`,
    );
    runs.forEach((run, i) => {
      map?.move(i, run, metres + ahead[i]);
      lanes[i].lastElementChild!.textContent = voice.lane(i, moment);
    });
    host.stage?.draw(ahead, playback.strides).forEach((top, i) => {
      lanes[i].style.transform = `translateY(${top}px) translateY(-50%)`;
    });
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
      voice.cast,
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
