import { createGate, type Gate, type Traveller, type Way } from './gate';
import './passage.css';

/** How long the next screen may take to bring its own picture before it is shown without (ms). */
const PATIENCE_MS = 900;
/** Once seen, the way through is shorter: it is walked often. */
const AGAIN = 1.45;

/**
 * From one screen of the app to another. The screens of my own runs fade into each other. The battle is another world
 * (blockWorld.ts): the way in and the way out lead through the gate (gate.ts).
 */
export interface Passage {
  /** Brings the gate while nothing is asked of it yet, so that it opens at once when it is. */
  prepare(who: Traveller): void;
  /** `change` puts the next screen in place of this one. `way` is left out where no border is crossed. */
  go(change: () => void | Promise<void>, way?: Way): void;
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** `page` is what is on the screen; the gate is drawn over it. */
export function createPassage(page: HTMLElement): Passage {
  let who = '';
  let coming: Promise<Gate> | null = null;
  let gate: Gate | null = null;
  let walking: Promise<void> | null = null;
  const walked = { in: false, out: false };

  function fade(change: () => void | Promise<void>): void {
    if (!document.startViewTransition || still()) {
      void change();
      return;
    }
    const going = document.startViewTransition(async () => {
      await change();
    });
    // Cut short by the next one: the screen has changed all the same.
    going.ready.catch(() => {});
    going.finished.catch(() => {});
  }

  async function walk(
    change: () => void | Promise<void>,
    way: Way,
    through: Gate,
  ): Promise<void> {
    const { canvas } = through;
    const faster = walked[way] ? AGAIN : 1;
    walked[way] = true;
    document.body.append(canvas);
    // Whoever does not want to wait presses anything.
    const skip = () => through.skip();
    addEventListener('pointerdown', skip);
    addEventListener('keydown', skip);
    try {
      if (way === 'in') {
        page.classList.add('gate-left');
        canvas.classList.add('gate-on');
        await through.play('in', faster);
        await change();
        page.classList.remove('gate-left');
        await settled(page);
      } else {
        // Out of the picture of the battle into the same world here, and only then is the page behind it another.
        const played = through.play('out', faster);
        canvas.classList.add('gate-on');
        await wait(still() ? 0 : 60);
        await change();
        await played;
      }
      canvas.classList.remove('gate-on');
      await wait(260);
    } finally {
      removeEventListener('pointerdown', skip);
      removeEventListener('keydown', skip);
      page.classList.remove('gate-left');
      canvas.classList.remove('gate-on');
      canvas.remove();
    }
  }

  return {
    prepare(next) {
      const wanted = JSON.stringify(next);
      if (wanted === who || still() || walking) return;
      who = wanted;
      const old = gate;
      gate = null;
      const made = createGate(next);
      coming = made;
      made.then(
        (now) => {
          if (coming !== made) return now.close();
          gate = now;
          old?.close();
        },
        (error) => {
          // Without 3D the screens still change.
          console.error(error);
          who = '';
        },
      );
    },
    go(change, way) {
      if (walking) {
        // A press during the walk ends it; what was pressed comes right after.
        gate?.skip();
        void walking.then(() => fade(change));
        return;
      }
      if (!way || !gate || still()) {
        fade(change);
        return;
      }
      walking = walk(change, way, gate)
        .catch((error) => console.error(error))
        .then(() => {
          walking = null;
        });
    },
  };
}

/** When the pictures of the screen that has just come are there, or when that has taken long enough. */
async function settled(page: HTMLElement): Promise<void> {
  const until = performance.now() + PATIENCE_MS;
  do await wait(60);
  while (
    performance.now() < until &&
    page.querySelector('.lu-stage') &&
    !page.querySelector('.lu-stage canvas')
  );
  await wait(120);
}
