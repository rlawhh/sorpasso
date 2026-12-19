/** Jogging steps in pairs per second, as people do at an easy pace. */
const STRIDES_PER_SECOND = 1.36;
/** Dragging moves the legs too: one stride per this many metres, or they would be a blur. */
const METRES_PER_DRAGGED_STRIDE = 90;
/** A tab that was in the background must not jump ahead when it comes back. */
const LONGEST_FRAME_S = 0.05;

export interface Player {
  /** Metres along the course it stands at. */
  readonly metres: number;
  /** Strides made so far; only the part after the point matters for the pose. */
  readonly strides: number;
  readonly playing: boolean;
  /** Seconds the whole course takes to go by. */
  pace: number;
  play(): void;
  pause(): void;
  /** To a share of the course (0 to 1), by hand. */
  seek(share: number): void;
  close(): void;
}

/**
 * Goes along a course by itself or by hand, and calls `onMove` every time it has moved (and when it starts or
 * stops). One of these drives everything on the first page: the runners, the map, the graph and the numbers.
 */
export function createPlayer(
  total: number,
  onMove: () => void,
  pace = 24,
): Player {
  let metres = total;
  let strides = 0;
  let playing = false;
  let last = 0;
  let frame = 0;

  function tick(now: number): void {
    const seconds = Math.min(Math.max(now - last, 0) / 1000, LONGEST_FRAME_S);
    last = now;
    strides += seconds * STRIDES_PER_SECOND;
    metres = Math.min(metres + (total / player.pace) * seconds, total);
    if (metres >= total) playing = false;
    else frame = requestAnimationFrame(tick);
    onMove();
  }
  const player: Player = {
    pace,
    get metres() {
      return metres;
    },
    get strides() {
      return strides;
    },
    get playing() {
      return playing;
    },
    play() {
      if (playing) return;
      if (metres >= total) metres = 0;
      playing = true;
      last = performance.now();
      frame = requestAnimationFrame(tick);
      onMove();
    },
    pause() {
      if (!playing) return;
      playing = false;
      cancelAnimationFrame(frame);
      onMove();
    },
    seek(share) {
      playing = false;
      cancelAnimationFrame(frame);
      const to = Math.min(Math.max(share, 0), 1) * total;
      strides += (to - metres) / METRES_PER_DRAGGED_STRIDE;
      metres = to;
      onMove();
    },
    close() {
      playing = false;
      cancelAnimationFrame(frame);
    },
  };
  return player;
}
