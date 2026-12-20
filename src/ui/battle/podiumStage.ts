import * as THREE from 'three';
import { loadMini, type MiniLook } from '../../twin/miniRunner';
import type { Runner } from '../../twin/runner';
import type { Hour } from '../stadium';
import { createStudio } from '../versus/stage';
import { createPlace } from './arena';

export interface PodiumStage {
  /** Poses everyone `seconds` into their cheering and says where each stands in the picture (pixels): the middle of the front of their step, and the top of their head. */
  draw(seconds: number): { x: number; step: number; head: number }[];
  resize(): void;
  close(): void;
}

/** How tall the characters stand here (metres): a little bigger than on the track, it is their moment. */
const TALL_M = 1.25;
const STEP_WIDE_M = 1.3;
const STEP_DEEP_M = 1.1;
/** The step of each place (metres). From the fourth on they stand on the ground. */
const STEP_HIGH_M: Record<number, number> = { 1: 0.8, 2: 0.52, 3: 0.3 };
/** Where the first, second, third and fourth to be placed stand, left to right: the winner in the middle. */
const SPOTS_M = [0, -1.42, 1.42, 2.84];
const STEP_COLOUR = '#d6dbda';
/** Metres of height the picture shows at least, and the room kept free beside the outermost two together. */
const LEAST_TALL_M = 3.3;
const ROOM_M = 2.2;
/** One go through the winner's jump takes this long (seconds); the others stand and breathe more slowly. */
const JUMP_S = 0.9;
const IDLE_S = 2.4;
/** The ceremony in the stadium: how far off the camera stands and how high (metres), and where the horizon is. */
const AWAY_M = 7.5;
const EYE_M = 1.5;
const HORIZON = 0.48;
/** The results lie on the right, this wide (podium.css): the podium stands in the middle of what is left. */
const LIST_PX = 460;
/** Nobody is taller than this share of the height. */
const TALLEST = 0.26;

/**
 * The podium: everyone in the order of `places` (1 for the winner; equal places share a step height), each as
 * `looks` says. The winner jumps, the others stand.
 */
export async function createPodium(
  canvas: HTMLCanvasElement,
  looks: readonly MiniLook[],
  places: readonly number[],
  /** Given, it stands in the app's stadium at that hour; left out, on the bare page. */
  hour?: Hour,
): Promise<PodiumStage> {
  const spots = SPOTS_M.slice(0, looks.length);
  const middle = (Math.min(...spots) + Math.max(...spots)) / 2;
  // ponytail: framed once for the shape the picture has when it opens; a phone turned afterwards keeps that framing.
  const wide = Math.max(...spots) - Math.min(...spots) + ROOM_M;
  const shape = (canvas.clientWidth || 1) / (canvas.clientHeight || 1);
  const place = hour
    ? createPlace(canvas, hour, () => canvas.clientHeight * HORIZON, [4, 5])
    : null;
  const studio =
    place ??
    createStudio(canvas, {
      fov: 14,
      // Everyone has to fit side by side: on a narrow screen the picture shows more height instead.
      tall: Math.max(LEAST_TALL_M, wide / shape),
      eye: 1.02,
      down: 6,
    });
  const aim = (): void => {
    if (!place) return;
    const { width, height } = place;
    const free = width > LIST_PX * 2 ? width - LIST_PX : width;
    place.look({
      from: new THREE.Vector3(0, EYE_M, AWAY_M),
      to: new THREE.Vector3(0, EYE_M, 0),
      lens: Math.min((height * TALLEST) / TALL_M, free / wide) * AWAY_M,
      x: free / 2,
      y: height * HORIZON,
    });
  };
  let runners: Runner[];
  try {
    runners = await Promise.all(
      looks.map((look, k) =>
        loadMini({
          ...look,
          tall: TALL_M,
          motion: places[k] === 1 ? 'jump' : 'idle',
        }),
      ),
    );
  } catch (error) {
    studio.close();
    throw error;
  }
  const resize = (): void => {
    studio.resize();
    aim();
  };
  resize();

  const paint = new THREE.MeshStandardMaterial({
    color: STEP_COLOUR,
    roughness: 1,
  });
  const steps: THREE.Mesh[] = [];
  const stands = runners.map(({ root }, k) => {
    const x = spots[k] - middle;
    const high = STEP_HIGH_M[places[k]] ?? 0;
    if (high > 0) {
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(STEP_WIDE_M, high, STEP_DEEP_M),
        paint,
      );
      step.position.set(x, high / 2, 0);
      step.castShadow = true;
      step.receiveShadow = true;
      studio.scene.add(step);
      steps.push(step);
    }
    root.position.set(x, high, 0);
    studio.scene.add(root);
    return { x, high };
  });

  return {
    draw(seconds) {
      runners.forEach(({ pose }, k) =>
        pose(seconds / (places[k] === 1 ? JUMP_S : IDLE_S) + k * 0.37),
      );
      studio.render();
      return stands.map(({ x, high }) => ({
        x: studio.pixel(new THREE.Vector3(x, 0, 0)).x,
        step: studio.pixel(new THREE.Vector3(x, high / 2, STEP_DEEP_M / 2)).y,
        head: studio.pixel(new THREE.Vector3(x, high + TALL_M, 0)).y,
      }));
    },
    resize,
    close() {
      for (const runner of runners) runner.dispose();
      for (const step of steps) step.geometry.dispose();
      paint.dispose();
      studio.close();
    },
  };
}

/** Who stands in a picture, and how (see createPodium). */
export interface Cast {
  looks: readonly MiniLook[];
  places: readonly number[];
}

/**
 * Keeps a picture of some characters in `box` for as long as it is in sight: a hidden one would hold a 3D picture
 * for nothing. `refresh` draws them anew (someone joined, a colour changed); every change gets a picture of its
 * own, swapped in when it is ready, so the one before stays until then. `onDraw` hears where everyone stands.
 * `make` draws them somewhere else than on a bare page, and then also when nobody is there yet.
 */
export function showCast(
  box: HTMLElement,
  cast: () => Cast | null,
  onDraw?: (spots: ReturnType<PodiumStage['draw']>) => void,
  make?: (canvas: HTMLCanvasElement, cast: Cast) => Promise<PodiumStage>,
): { refresh(): void } {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shown: { stage: PodiumStage; canvas: HTMLCanvasElement } | null = null;
  let asked = 0;
  let frame = 0;
  let inSight = false;
  function put(): void {
    cancelAnimationFrame(frame);
    shown?.stage.close();
    shown?.canvas.remove();
    shown = null;
    box.classList.remove('vs-ready');
  }
  async function dress(): Promise<void> {
    const mine = ++asked;
    const who = inSight ? cast() : null;
    if (!who || (who.looks.length === 0 && !make)) return put();
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    box.prepend(canvas);
    let stage: PodiumStage;
    try {
      stage = make
        ? await make(canvas, who)
        : await createPodium(canvas, who.looks, who.places);
    } catch (error) {
      // Whatever is around the picture does not need it.
      console.error(error);
      canvas.remove();
      return;
    }
    if (mine !== asked) {
      stage.close();
      canvas.remove();
      return;
    }
    put();
    shown = { stage, canvas };
    box.classList.add('vs-ready');
    const draw = (now: number): void => {
      // Drawn whether or not anyone asks where they stand.
      // Under a screen laid over it nobody sees it: the last picture stays.
      if (!box.closest('[inert]')) {
        const spots = stage.draw(still ? 0.3 : now / 1000);
        onDraw?.(spots);
      }
      if (!still) frame = requestAnimationFrame(draw);
    };
    draw(performance.now());
  }
  new IntersectionObserver(([{ isIntersecting }]) => {
    inSight = isIntersecting;
    void dress();
  }).observe(box);
  new ResizeObserver(() => {
    shown?.stage.resize();
    // Without motion nothing draws it again by itself.
    if (still && shown) onDraw?.(shown.stage.draw(0.3));
  }).observe(box);
  return { refresh: () => void dress() };
}
