import { slideAlong } from '../plot';

/** The whole course goes by in this many seconds, long or short. */
const PLAY_SECONDS = 15;
/** Jogging steps in pairs per second, as people do at an easy pace. */
const STRIDES_PER_SECOND = 1.36;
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
}

/** Runs along the course by itself (the button) or by hand (the graph). It opens at the finish, where the result is. */
export function createPlayback(
  button: HTMLButtonElement,
  plot: HTMLElement,
  total: number,
  onMove: () => void,
  { seconds: whole = PLAY_SECONDS, onEnd }: PlaybackOptions = {},
): Playback {
  let metres = total;
  let strides = 0;
  let playing = false;
  let last = 0;
  let frame = 0;

  function showButton(): void {
    button.innerHTML = playing ? ICONS.pause : ICONS.play;
    button.setAttribute(
      'aria-label',
      playing
        ? '멈추기'
        : metres >= total
          ? '처음부터 달리기'
          : '이어서 달리기',
    );
  }
  function tick(now: number): void {
    const seconds = Math.min(Math.max(now - last, 0) / 1000, LONGEST_FRAME_S);
    last = now;
    strides += seconds * STRIDES_PER_SECOND;
    metres = Math.min(metres + (total / whole) * seconds, total);
    if (metres >= total) stop();
    else frame = requestAnimationFrame(tick);
    onMove();
    if (metres >= total) onEnd?.();
  }
  function start(): void {
    if (playing) return;
    if (metres >= total) metres = 0;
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
    get strides() {
      return strides;
    },
    get atEnd() {
      return metres >= total;
    },
    get playing() {
      return playing;
    },
    start,
    stop,
    seek,
  };
}
