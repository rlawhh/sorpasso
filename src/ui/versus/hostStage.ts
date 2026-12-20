import type { Playback } from './playback';

const START_AFTER_MS = 500;

interface Stage {
  resize(): void;
  close(): void;
}

export interface StageHost<T> {
  /** The runners, once they are there. */
  readonly stage: T | null;
  /** Settles once the runners stand there (or are known not to come). */
  ready: Promise<void>;
  close(): void;
}

/**
 * Brings the 3D runners onto a comparison screen: waits for them, keeps them the size of the page, and lets them run
 * once by themselves. Without them (no 3D, no network) the rest of the screen still works, so it only says so.
 */
export function hostStage<T extends Stage>(
  screen: HTMLElement,
  coming: Promise<T>,
  playback: Playback,
  show: () => void,
  /** Starts the first run its own way (a countdown, say): calls `go` when it is time, and returns what calls it off. */
  launch?: (go: () => void) => () => void,
): StageHost<T> {
  let stage: T | null = null;
  let closed = false;
  let starting = 0;
  let callOff: (() => void) | undefined;
  const size = new ResizeObserver(() => {
    stage?.resize();
    show();
  });
  size.observe(screen.querySelector('.vs-stage')!);

  const ready = coming.then(
    (made) => {
      if (closed) {
        made.close();
        return;
      }
      stage = made;
      screen.classList.add('vs-ready');
      show();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        // Nothing starts by itself: what would have been launched stands at its start and waits to be played.
        if (launch) playback.seek(0);
        return;
      }
      if (launch) {
        callOff = launch(() => playback.start());
        return;
      }
      // Not when the person has already taken the graph in hand.
      if (!playback.atEnd) return;
      playback.seek(0);
      starting = window.setTimeout(() => {
        if (playback.metres === 0) playback.start();
      }, START_AFTER_MS);
    },
    (error: unknown) => {
      console.error(error);
      screen.classList.add('vs-alone');
      screen.querySelector('.vs-wait')!.textContent =
        '분신을 불러오지 못했어요. 그래프와 표는 볼 수 있어요.';
    },
  );
  return {
    get stage() {
      return stage;
    },
    ready,
    close() {
      closed = true;
      clearTimeout(starting);
      callOff?.();
      playback.stop();
      size.disconnect();
      stage?.close();
    },
  };
}
