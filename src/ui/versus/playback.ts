import { slideAlong } from '../plot';

/** The whole course goes by in this many seconds, long or short. */
export const PLAY_SECONDS = 15;
/** Jogging steps in pairs per second, as people do at an easy pace. */
export const STRIDES_PER_SECOND = 1.36;
/** Dragging along the graph moves the legs too: one stride per this many metres, or they would be a blur. */
const METRES_PER_DRAGGED_STRIDE = 90;
/** A tab that was in the background must not jump ahead when it comes back. */
const LONGEST_FRAME_S = 0.05;
const ICONS = {
  play: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5l11 7-11 7z" fill="currentColor"/></svg>',
  pause:
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="3"/></svg>',
};

export interface Playback {
  /** Metres it stands at. */
  readonly metres: number;
  /** Seconds played since the course was covered; only with a `tail` is there anything after that. */
  readonly after: number;
  /** How many times faster than usual it runs. Kept until it is set again. */
  rate: number;
  /** Strides made so far; only the part after the point matters for the pose. */
  readonly strides: number;
  readonly atEnd: boolean;
  /** Running by itself just now (not: standing, or moved by hand). */
  readonly playing: boolean;
  start(): void;
  stop(): void;
  /** Stands at this share of the course (0 to 1), not running. */
  seek(share: number): void;
}

export interface PlaybackOptions {
  /** Seconds the whole course takes, when it isn't the usual quick look. */
  seconds?: number;
  /** It ran to the end by itself (not: was put there by hand). */
  onEnd?: () => void;
  /** Seconds it goes on after the first one is at the end of the course, for the others to come in. */
  tail?: number;
}

/** With a tail, the last stretch goes by in slow motion: from how long before the end (seconds), down to what share. */
const SLOW_FROM_S = 0.8;
const SLOW = 0.3;
/** The slow motion goes on this long after the first one is in. */
const MOMENT_S = 1.2;
/** Nobody waits longer than this (seconds at the usual speed) from the first one in to the last one in. */
export const LONGEST_WAIT_S = 4.5;
/** Then the last one, too, runs out behind the line, stops and turns round to it. */
const RUN_OUT_S = 1.4;

export interface Finish {
  /** Seconds of playing from the moment the course is covered until everything has come to rest. */
  seconds: number;
  /** The race clock after so many seconds of playing. */
  clock(after: number): number;
  /** When each one comes in, in seconds of playing, in the order of `arrivals`. */
  when: number[];
}

/**
 * How the end of a race is played. `from` is the race clock when the course is covered, `arrivals` when each one is
 * in, and `pace` how many race seconds pass in one second of playing. The first one's arrival is played slowly, the
 * rest at the usual speed, or faster when the last one would be waited for too long. The clock only ever goes
 * forward, so everybody comes in in their true order.
 */
export function planFinish(
  from: number,
  arrivals: readonly number[],
  pace: number,
): Finish {
  const first = Math.max(Math.min(...arrivals), from);
  const last = Math.max(...arrivals, first);
  const slowly = Math.min(last - first, pace * SLOW * MOMENT_S);
  const rest = last - first - slowly;
  // Spots the clock goes through: seconds played, race clock. It moves evenly from one to the next.
  const spots: [number, number][] = [[0, from]];
  for (const [took, until] of [
    [Math.min((first - from) / pace, 1), first],
    [slowly / (pace * SLOW), first + slowly],
    [Math.min(rest / pace, LONGEST_WAIT_S - MOMENT_S), last],
  ])
    if (took > 0) spots.push([spots[spots.length - 1][0] + took, until]);
  const read = (value: number, by: 0 | 1): number => {
    const to = (1 - by) as 0 | 1;
    const k = spots.findIndex((spot) => spot[by] >= value);
    if (k === 0) return spots[0][to];
    if (k < 0) return spots[spots.length - 1][to];
    const [a, b] = [spots[k - 1], spots[k]];
    return a[to] + ((b[to] - a[to]) * (value - a[by])) / (b[by] - a[by]);
  };
  return {
    seconds: spots[spots.length - 1][0] + RUN_OUT_S,
    clock: (after) => read(after, 0),
    when: arrivals.map((arrival) => read(arrival, 1)),
  };
}

/** Runs along the course by itself (the button) or by hand (the graph). It opens at the finish, where the result is. */
export function createPlayback(
  button: HTMLButtonElement,
  plot: HTMLElement,
  total: number,
  onMove: () => void,
  { seconds: whole = PLAY_SECONDS, onEnd, tail = 0 }: PlaybackOptions = {},
): Playback {
  let metres = total;
  let after = tail;
  let rate = 1;
  let strides = 0;
  let playing = false;
  let last = 0;
  let frame = 0;

  const atEnd = () => metres >= total && after >= tail;
  function showButton(): void {
    button.innerHTML = playing ? ICONS.pause : ICONS.play;
    button.setAttribute(
      'aria-label',
      playing ? '멈추기' : atEnd() ? '처음부터 달리기' : '이어서 달리기',
    );
  }
  function tick(now: number): void {
    const seconds = Math.min(Math.max(now - last, 0) / 1000, LONGEST_FRAME_S);
    last = now;
    const step = total / whole;
    const slow =
      tail > 0 && metres < total
        ? Math.min(Math.max((total - metres) / (step * SLOW_FROM_S), SLOW), 1)
        : 1;
    // Played faster, the legs go faster too, but not as much: they would be a blur.
    strides += seconds * STRIDES_PER_SECOND * Math.sqrt(rate) * slow;
    if (metres < total)
      metres = Math.min(metres + step * seconds * rate * slow, total);
    else after = Math.min(after + seconds * rate, tail);
    const over = atEnd();
    if (over) stop();
    else frame = requestAnimationFrame(tick);
    onMove();
    if (over) onEnd?.();
  }
  function start(): void {
    if (playing) return;
    if (atEnd()) metres = after = 0;
    playing = true;
    last = performance.now();
    showButton();
    frame = requestAnimationFrame(tick);
  }
  function stop(): void {
    playing = false;
    cancelAnimationFrame(frame);
    showButton();
  }

  function seek(share: number): void {
    stop();
    strides += (share * total - metres) / METRES_PER_DRAGGED_STRIDE;
    metres = share * total;
    // Put at the end by hand: everything is over.
    after = share >= 1 ? tail : 0;
    showButton();
    onMove();
  }
  button.addEventListener('click', () => (playing ? stop() : start()));
  slideAlong(plot, { onSlide: seek, now: () => metres / total });
  showButton();
  return {
    get metres() {
      return metres;
    },
    get after() {
      return after;
    },
    get rate() {
      return rate;
    },
    set rate(times) {
      rate = times;
    },
    get strides() {
      return strides;
    },
    get atEnd() {
      return atEnd();
    },
    get playing() {
      return playing;
    },
    start,
    stop,
    seek,
  };
}
