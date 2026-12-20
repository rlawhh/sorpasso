import { openOverlay } from '../overlay';
import { plain, PLOT_HEIGHT, PLOT_WIDTH, probeAlong } from '../plot';
import { formatDuration, type UploadedRecord } from '../upload/records';
import { formatKm } from '../upload/totals';
import { gapText } from './gapText';
import { hostStage } from './hostStage';
import { createMiniMap } from './miniMap';
import {
  brokenLine,
  carried,
  type VersusOptions,
  type VersusScreen,
} from './pairScreen';
import {
  createPlayback,
  planFinish,
  PLAY_SECONDS,
  type Playback,
} from './playback';
import {
  DIFFERENT_COURSE,
  gapTable,
  splitTable,
  tableColumns,
} from './splitTable';
import type { Runner } from '../../twin/runner';
import { createTrack, SHIRTS, type Track } from './stage';
import {
  aheadOnStage,
  clockAt,
  finishedBefore,
  leadAt,
  leadCurve,
  metresAhead,
  metresAt,
  readVersus,
  secondsAt,
  seenAt,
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
const NO_VALUE = '—';
/** Longer than any run takes (seconds): it puts those still running behind all who are in. */
const NEVER_S = 1e7;

/** What a race shows at one spot of the course. Everyone is set against the first runner. */
export interface RaceMoment {
  names: string[];
  /** So early that nobody leads yet. */
  starting: boolean;
  atEnd: boolean;
  /** At the end of a course everyone ran: the finishing times count. */
  finished: boolean;
  /** Metres each one is ahead of the first runner at this moment; null for one whose GPS is lost just then. */
  metres: (number | null)[];
  /** Seconds each one is ahead of the first runner: at this spot, or by the finishing times once those count. Null where it isn't known. */
  seconds: (number | null)[];
  /** The same in whole numbers, as they are shown; the finishing times as the table rounds them. */
  whole: { metres: (number | null)[]; seconds: (number | null)[] };
  /** Whose GPS is lost at this moment. */
  lost: boolean[];
  /** In a race that everyone finishes (see `finish`): seconds of playing since each one came in, null for one still running. */
  since: (number | null)[];
  /** Metres of the course each one has behind them. */
  covered: number[];
  /** From the first arrival of such a race on, what the places go by, the higher the better: the times of those who are in, then the metres of those who are not. */
  score?: (number | null)[];
  /** Metres of the course the first runner has behind them, and the whole course. */
  at: number;
  total: number;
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
  /** One more thing to do with the result, as a button under the title: `open` gets the race screen to lay it over. */
  after?: { label: string; open(screen: HTMLElement): void };
  /** The colour of each runner's line and dot, when it isn't the lane's own: the shirt the runner wears. */
  colours?: readonly string[];
  /** Makes the picture of the runners, when it isn't the plain track. `total` is the course in metres. */
  track?: (
    canvas: HTMLCanvasElement,
    count: number,
    widest: number,
    total: number,
  ) => Promise<RaceTrack>;
  /** Starts the first run its own way: calls `go` when it is time, and returns what calls it off. */
  launch?: (go: () => void) => () => void;
  /** The run played to its end by itself. */
  ended?: () => void;
  /** Seconds the whole course takes to play. */
  seconds?: number;
  /**
   * Seconds each runner takes to the end of the course, null where nobody knows. Given, the race goes on until the
   * last one is in; left out, it is over when the first one is.
   */
  finish?: readonly (number | null)[];
}

/** A picture of a race that everyone finishes: told, too, how long ago each one came in (see RaceMoment.since). */
export interface RaceTrack extends Track {
  draw(
    ahead: readonly number[],
    strides: number,
    at?: number,
    since?: readonly (number | null)[],
  ): number[];
}

/** A race screen, and the hand on its playing. */
export interface RaceScreen extends VersusScreen {
  playback: Playback;
}

/** By seconds once the finishing times count, by metres before; to the fraction, so only a real tie is one. */
export const raceScore = ({ finished, seconds, metres, score }: RaceMoment) =>
  score ?? (finished ? seconds : metres);

/** Said under a runner there is no number for. */
export const unknownPlace = ({ lost }: RaceMoment, i: number) =>
  lost[i] ? 'GPS 끊김' : NO_VALUE;

/** My own runs: the newest is the one the others are measured by, and nobody gets a place. */
const OWN_RUNS: RaceVoice = {
  label: '기록 비교',
  title(moment) {
    const { names, starting, finished } = moment;
    if (starting) return '다 같이 출발해요';
    const score = shownScore(moment);
    const best = Math.max(...score.map((value) => value ?? -Infinity));
    const leaders = names.filter((_, i) => score[i] === best);
    return leaders.length > 1
      ? `${leaders.join(', ')}이 ${finished ? '같이 제일 빨랐어요' : '나란히 앞서요'}`
      : `${leaders[0]}이 제일 ${finished ? '빨랐어요' : '앞서요'}`;
  },
  aside(moment) {
    const lead = moment.whole.seconds[topOf(shownScore(moment))];
    return lead !== null && lead > 0
      ? `. ${moment.names[0]}은 ${gapText(lead)} 뒤예요`
      : '';
  },
  lane(i, moment) {
    const { metres, seconds } = moment.whole;
    if (i === 0) return '기준';
    const early = moment.finished ? (seconds[i] ?? 0) : 0;
    if (early > 0) return `${gapText(early)} 먼저 도착`;
    if (metres[i] === null) return unknownPlace(moment, i);
    if (metres[i] === 0) return '나란히';
    return `${Math.abs(metres[i])} m ${metres[i] > 0 ? '앞' : '뒤'}`;
  },
};

/** For my own runs the whole numbers decide, the way they are shown: two that show the same are level. */
const shownScore = ({ finished, whole }: RaceMoment) =>
  finished ? whole.seconds : whole.metres;

const topOf = (score: readonly (number | null)[]) =>
  score.indexOf(Math.max(...score.map((value) => value ?? -Infinity)));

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
): RaceScreen {
  const { runs, names, total, same } = versus;
  // Null where a run passed without GPS: nothing is drawn or said there.
  const curves = runs.map((_, i) => leadCurve(versus, i, STEPS));
  const all = curves.flat().filter((lead) => lead !== null);
  const high = Math.max(LEAST_REACH_S, ...all);
  const low = Math.min(-LEAST_REACH_S, ...all);
  const y = (seconds: number) => 6 + ((high - seconds) / (high - low)) * 88;
  /** Metres everyone is ahead of the first one in the picture, without the jitter of GPS. */
  const aheadAt = (metres: number) => aheadOnStage(versus, metres);
  const widest = Math.max(
    ...curves[0].map((_, k) => {
      const ahead = aheadAt((k / STEPS) * total);
      return Math.max(...ahead) - Math.min(...ahead);
    }),
  );
  // How a race that everyone finishes ends. Someone whose time nobody knows still comes in, by the distances in the
  // record, but gets no place for it.
  const reached = Math.min(...runs.map((run) => secondsAt(run, total)));
  const finish =
    voice.finish &&
    planFinish(
      reached,
      voice.finish.map((seconds, i) => seconds ?? secondsAt(runs[i], total)),
      Math.max(reached, 1) / (voice.seconds ?? PLAY_SECONDS),
    );
  const colours = voice.colours ?? SHIRTS.slice(0, runs.length);
  // What only the comparison of my own runs gets: the battle is a game and reads its race off the board.
  const own = voice === OWN_RUNS;

  const element = document.createElement('section');
  element.className = 'versus-screen vs-group';
  element.setAttribute('aria-label', voice.label);
  element.innerHTML = `
    <header class="vs-head">
      <button type="button" class="vs-back btn-plain btn-back">${backTo}</button>
      <h1 class="vs-title"></h1>
      <p class="vs-sub"></p>
      ${same ? '' : `<p class="vs-sub">${DIFFERENT_COURSE}</p>`}
      ${voice.after ? `<button type="button" class="vs-after btn-line">${voice.after.label}</button>` : ''}
    </header>
    ${same ? '<div class="vs-map" aria-hidden="true" inert></div>' : ''}
    <div class="vs-stage">
      <canvas aria-hidden="true"></canvas>
      ${names.map((name) => `<div class="vs-lane"><b>${plain(name)}</b><span></span></div>`).join('')}
      <p class="vs-wait" role="status">분신을 불러오는 중이에요</p>
    </div>
    <div class="vs-race">
      <button type="button" class="vs-play"></button>
      <div class="plot" tabindex="0" role="slider" aria-label="달린 거리"
        aria-valuemin="0" aria-valuemax="${Math.round(total)}">
        <svg viewBox="0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}" preserveAspectRatio="none" aria-hidden="true"></svg>
        <span class="vs-ahead" ${Math.max(...all) < SIDE_S ? 'hidden' : ''}>${plain(names[0])}보다 앞</span>
        <span class="vs-ahead vs-below" ${Math.min(...all) > -SIDE_S ? 'hidden' : ''}>${plain(names[0])}보다 뒤</span>
        <i class="plot-cut"></i>
      </div>
      ${own ? '<svg class="vs-leads" aria-hidden="true"></svg>' : ''}
      <ol class="vs-ends" aria-hidden="true"></ol>
      ${splitTable(versus, colours)}
      ${
        own
          ? gapTable(
              names.slice(1),
              runs
                .slice(1)
                .map(
                  (_, i) => (metres: number) => leadAt(versus, i + 1, metres),
                ),
              total,
            )
          : ''
      }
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
  const tops = spreadOut(ends, NAME_PX, GRAPH_PX);
  find('.vs-ends').innerHTML = tops
    .map(
      (top, i) =>
        `<li style="top:${top}px"><i style="background:${colours[i]}"></i>${plain(names[i])}</li>`,
    )
    .join('');
  // A name moved away from the end of its line is tied back to it.
  if (own)
    find('.vs-leads').innerHTML = tops
      .map((top, i) =>
        Math.abs(top - ends[i]) < 1
          ? ''
          : `<path d="M0 ${ends[i].toFixed(1)}L10 ${top.toFixed(1)}" />`,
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
  const playback = createPlayback(
    find('.vs-play'),
    find('.plot'),
    total,
    show,
    { seconds: voice.seconds, onEnd: voice.ended, tail: finish?.seconds },
  );
  const lanes = element.querySelectorAll<HTMLElement>('.vs-lane');
  // Found once: `show` runs on every frame of a replay.
  const plot = find('.plot');
  const titleEl = find('.vs-title');
  const subEl = find('.vs-sub');
  const cut = find('.plot-cut');
  // Pointing at the graph reads every line there; only pressing or dragging moves the runners.
  if (own)
    probeAlong(
      plot,
      (share) =>
        curves.map((curve, i) => {
          const lead = curve[Math.round(share * STEPS)];
          return {
            colour: colours[i],
            value:
              i === 0
                ? '기준'
                : lead === null
                  ? 'GPS 끊김'
                  : Math.round(lead) === 0
                    ? '나란히'
                    : `${gapText(Math.abs(lead))} ${lead > 0 ? '앞' : '뒤'}`,
            label: names[i],
          };
        }),
      () => playback.metres / total,
    );

  function show(): void {
    const { metres } = playback;
    // Past the first arrival the clock goes on by itself: the course is covered, but not by everyone.
    const ending = finish && metres >= total ? finish : null;
    const clock = ending
      ? ending.clock(playback.after)
      : clockAt(versus, metres);
    const since = runs.map((_, i) =>
      ending && playback.after >= ending.when[i]
        ? playback.after - ending.when[i]
        : null,
    );
    const covered = runs.map((run, i) =>
      since[i] === null ? Math.min(metresAt(run, clock), total) : total,
    );
    const ahead = ending
      ? covered.map((own) => own - covered[0])
      : aheadAt(metres);
    const { atEnd } = playback;
    const finished = atEnd && same;
    const whole = (value: number | null) =>
      value === null ? null : Math.round(value);
    // What may be said in metres: nothing for a run whose GPS is lost at that moment.
    const measured = runs.map((_, i) => metresAhead(versus, i, clock));
    const leads = runs.map(
      (_, i) => curves[i][Math.round((metres / total) * STEPS)],
    );
    const moment: RaceMoment = {
      names,
      starting: metres < START_M && !ending,
      atEnd,
      finished,
      metres: measured,
      seconds: finished
        ? runs.map(({ seconds }) => runs[0].seconds - seconds)
        : leads,
      whole: {
        metres: measured.map(whole),
        // At the end by the finishing times, as the table shows them.
        seconds: finished
          ? runs.map((_, i) => finishedBefore(versus, i))
          : leads.map(whole),
      },
      lost: runs.map((run) => !seenAt(run, clock)),
      since,
      covered,
      score: ending
        ? runs.map((run, i) => {
            const seconds = voice.finish![i];
            if (since[i] !== null) return seconds === null ? null : -seconds;
            // Still running: behind everyone who is in, nearest to the line first.
            return seenAt(run, clock) ? covered[i] - total - NEVER_S : null;
          })
        : undefined,
      at: metres,
      total,
    };
    const text = voice.title(moment, formatKm(metres));
    titleEl.textContent = text;
    subEl.textContent =
      `${formatKm(metres)}, ${formatDuration(clock * 1000)}` +
      voice.aside(moment);
    cut.style.left = `${(metres / total) * 100}%`;
    plot.setAttribute('aria-valuenow', String(Math.round(metres)));
    plot.setAttribute('aria-valuetext', `${formatKm(metres)}, ${text}`);
    runs.forEach((run, i) => {
      map?.move(i, run, metresAt(run, clock));
      lanes[i].lastElementChild!.textContent = voice.lane(i, moment);
    });
    // The one in front is at `metres`; from the first arrival on, everyone is where they are.
    const at = ending ? covered[0] : metres - Math.max(...ahead);
    host.stage?.draw(ahead, playback.strides, at, since).forEach((top, i) => {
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
  const canvas = find<HTMLCanvasElement>('.vs-stage canvas');
  const host = hostStage<RaceTrack>(
    element,
    voice.track
      ? voice.track(canvas, runs.length, widest, total)
      : createTrack(canvas, runs.length, widest, namesEnd, voice.cast),
    playback,
    show,
    voice.launch,
  );
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    host.close();
    closeOverlay();
    onClose?.();
  }
  find('.vs-back').addEventListener('click', close);
  element.querySelector('.vs-after')?.addEventListener('click', () => {
    playback.stop();
    voice.after?.open(element);
  });
  show();
  find('.vs-back').focus({ preventScroll: true });
  return { element, ready: host.ready, close, playback };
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
