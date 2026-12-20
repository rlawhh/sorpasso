import * as THREE from 'three';
import { loadMini, type MiniLook } from '../../twin/miniRunner';
import { BREATH_S, createPlace, gladness, LEAP_S, lettering } from './arena';
import { CHEER, type Quiet } from './festive';

export interface Stood {
  /** Pixels from the left, of the middle of somebody's block. */
  x: number;
  /** Of the top of the head, from the top. */
  head: number;
  /** Where the face is, jumping or not: paper keeps away from it. */
  face: Quiet;
  /** Their feet are on their block. */
  landed: boolean;
}

export interface PodiumStage {
  /** Draws the moment, in seconds from the beginning, and says where everyone is. */
  draw(seconds: number): Stood[];
  resize(): void;
  close(): void;
  /** When the winner's feet touch the block (seconds from the beginning): the moment it is all about. */
  readonly won: number;
  /** Pixels of the picture between two blocks, for what is written under them. */
  readonly apart: number;
  /** Where the ground ends and the sky begins, from the top (pixels). */
  readonly horizon: number;
}

/** Where in its picture a podium stands (pixels): the ground it is on, the room over that, and the width there is. */
export interface Room {
  ground: number;
  tall: number;
  wide: number;
}

/** How tall the characters stand here (metres): bigger than on the track, it is their moment. */
const TALL_M = 1.45;
const APART_M = 1.52;
const BLOCK_WIDE_M = 1.5;
const BLOCK_DEEP_M = 1.15;
/** The block of each place (metres). From the fourth on they stand beside them. */
const BLOCK_HIGH_M: Record<number, number> = { 1: 0.95, 2: 0.64, 3: 0.42 };
const CAP_M = 0.07;
/** The low round stage under all of them. */
const STAGE_M = 0.12;
const STAGE_DEEP_M = 1.15;
/** Where the first, second, third and fourth to be placed stand, left to right: the winner in the middle. */
const SPOTS = [0, -1, 1, 2];
/** The highest anything reaches, a jump included, and the room an outermost one needs beside their middle (metres). */
const REACH_M = STAGE_M + 0.95 + TALL_M + 0.42;
const SIDE_M = 0.95;
/** The camera: how far off it stands and how high (metres). */
const AWAY_M = 8;
const EYE_M = 1.75;
/** Where along the track the middle of a stand is (blockWorld.ts). */
const STAND_M = 11.5;

/** The show: the first block comes up after this, the next one after that (seconds), and the winner is waited for. */
const FIRST_S = 0.25;
const NEXT_S = 0.6;
const PAUSE_S = 0.45;
const RISE_S = 0.45;
/** Somebody drops onto a block that is nearly up, from this high (metres), and gives in the knees a little. */
const DROP_AFTER_S = 0.3;
const DROP_S = 0.42;
const DROP_M = 2.6;
/** So long after the winner has landed, everyone stands and the winner is in the middle of a jump (seconds). */
export const POSED_S = 1.3;

/** A colour a white block can carry: a very light shirt is said in the ink of the type instead. */
const onWhite = (shirt: string) =>
  new THREE.Color(shirt).getHSL({ h: 0, s: 0, l: 0 }).l > 0.78
    ? '#1c2a33'
    : shirt;

/**
 * The ceremony in the world of blocks: everyone in the order of `places` (1 for the winner; equal places stand equally
 * high). The blocks come up from the last to the first, each one drops onto their own, and the winner comes last.
 */
export async function createPodium(
  canvas: HTMLCanvasElement,
  looks: readonly MiniLook[],
  places: readonly number[],
  room: () => Room,
): Promise<PodiumStage> {
  const runners = await Promise.all(
    looks.map((look) => loadMini({ ...look, tall: TALL_M })),
  );
  let horizon = 1;
  const place = createPlace(canvas, () => horizon, [4, 5]);
  // The crowd is close behind them, and it is not their moment.
  place.haze(10, 58);
  // Before the middle of a stand, so its two flags frame the picture and none is behind the headline.
  place.pass(STAND_M);
  const { scene } = place;
  const made: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    made.push(thing);
    return thing;
  };
  const matte = (color: string) =>
    keep(new THREE.MeshLambertMaterial({ color }));
  const white = matte('#fdfcf8');
  const box = keep(new THREE.BoxGeometry(1, 1, 1));
  const solid = (
    material: THREE.Material,
    wide: number,
    high: number,
    deep: number,
  ) => {
    const mesh = new THREE.Mesh(box, material);
    mesh.scale.set(wide, high, deep);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };

  const spots = SPOTS.slice(0, looks.length).map((spot) => spot * APART_M);
  const [left, right] = [Math.min(...spots), Math.max(...spots)];
  const group = new THREE.Group();
  scene.add(group);
  // White on top, and the colour of the day round its edge.
  const disc = new THREE.Mesh(
    keep(new THREE.CylinderGeometry(1, 1, STAGE_M, 96)),
    [matte(CHEER), white, white],
  );
  disc.castShadow = disc.receiveShadow = true;
  group.add(disc);

  // The last comes first. Two who share a place come together.
  const order = [...new Set(places)].sort(
    (a, b) => (b || Infinity) - (a || Infinity),
  );
  const stands = runners.map(({ root }, k) => {
    const high = BLOCK_HIGH_M[places[k]] ?? 0;
    const turn = order.indexOf(places[k]);
    const from =
      FIRST_S + turn * NEXT_S + (turn === order.length - 1 ? PAUSE_S : 0);
    const block = new THREE.Group();
    block.position.set(spots[k], STAGE_M, 0);
    if (high > 0) {
      const body = solid(white, BLOCK_WIDE_M, high, BLOCK_DEEP_M);
      body.position.y = high / 2;
      const cap = solid(
        matte(looks[k].shirt),
        BLOCK_WIDE_M + 0.02,
        CAP_M,
        BLOCK_DEEP_M + 0.02,
      );
      cap.position.y = high - CAP_M / 2;
      const number = new THREE.Mesh(
        keep(new THREE.PlaneGeometry(high * 1.35, high * 1.35)),
        keep(
          new THREE.MeshBasicMaterial({
            map: keep(
              lettering(String(places[k]), 512, 512, onWhite(looks[k].shirt)),
            ),
            transparent: true,
            toneMapped: false,
          }),
        ),
      );
      number.position.set(0, (high - CAP_M) / 2, BLOCK_DEEP_M / 2 + 0.01);
      block.add(body, cap, number);
    }
    group.add(block, root);
    root.position.set(spots[k], 0, 0);
    root.traverse((node) => {
      if (node instanceof THREE.Mesh) node.receiveShadow = true;
    });
    return { high, block, from, lands: from + DROP_AFTER_S + DROP_S };
  });

  let apart = 1;
  const resize = (): void => {
    place.resize();
    const { ground, tall, wide } = room();
    const most = tall / REACH_M;
    // The winner stands in the middle of the picture where there is room for that; two have no middle between them.
    const round = 2 * (Math.max(-left, right) + SIDE_M);
    const middled = looks.length > 2 && wide / round >= most * 0.9;
    const metre = Math.min(
      most,
      wide / (middled ? round : right - left + SIDE_M * 2),
    );
    group.position.x = middled ? 0 : -(left + right) / 2;
    // Under all of them, and the same to both sides of the middle of the picture.
    disc.position.set(-group.position.x, STAGE_M / 2, 0);
    disc.scale.set(
      (middled ? round / 2 : (right - left) / 2 + SIDE_M) + 0.2,
      1,
      STAGE_DEEP_M,
    );
    apart = APART_M * metre;
    const lens = metre * AWAY_M;
    horizon = ground - (EYE_M * lens) / (AWAY_M - STAGE_DEEP_M);
    place.look({
      from: new THREE.Vector3(0, EYE_M, AWAY_M),
      to: new THREE.Vector3(0, EYE_M, 0),
      lens,
      x: place.width / 2,
      y: horizon,
    });
  };
  resize();
  const won = Math.max(...stands.map(({ lands }) => lands));

  return {
    won,
    get apart() {
      return apart;
    },
    get horizon() {
      return horizon;
    },
    draw(seconds) {
      stands.forEach(({ high, block, from, lands }, k) => {
        const up = Math.min(Math.max((seconds - from) / RISE_S, 0), 1);
        // A little too far, and back.
        const risen = 1 + 2.2 * (up - 1) ** 3 + 1.2 * (up - 1) ** 2;
        block.visible = up > 0;
        block.scale.y = Math.max(risen, 0.001);
        const { root, pose } = runners[k];
        const left = Math.max(lands - seconds, 0) / DROP_S;
        root.visible = left <= 1;
        const since = seconds - lands;
        root.position.y =
          STAGE_M + high * Math.max(risen, 0) + DROP_M * (1 - (1 - left) ** 2);
        const give =
          since > 0 ? 0.2 * Math.exp(-7 * since) * Math.cos(16 * since) : 0;
        root.scale.y = root.scale.x * (1 - give);
        const first = places[k] === 1;
        pose(0, {
          going: 0,
          breath: seconds / BREATH_S + k * 0.37,
          joy:
            left > 0
              ? 0.6
              : gladness(since - (first ? 0.3 : 1.6 + k * 0.5), first ? 4 : 1),
          leap: left > 0 ? 0.35 : since / LEAP_S,
        });
      });
      place.render();
      return stands.map(({ high, lands }, k) => {
        const x = spots[k] + group.position.x;
        const at = place.pixel(
          new THREE.Vector3(x, STAGE_M + high + TALL_M, 0),
        );
        const metre = apart / APART_M;
        return {
          x: at.x,
          head: at.y,
          face: {
            x: at.x,
            y: at.y + 0.36 * metre,
            wide: 0.55 * metre,
            tall: 0.72 * metre,
          },
          landed: seconds >= lands,
        };
      });
    },
    resize,
    close() {
      for (const runner of runners) runner.dispose();
      for (const thing of made) thing.dispose();
      place.close();
    },
  };
}

/**
 * Keeps a 3D picture in `box` for as long as it is in sight: a hidden one would hold it for nothing. `make` draws it;
 * `refresh` has it made anew (someone joined, a colour changed), and the one before stays until that is ready.
 * `onDraw` hears where everyone stands.
 */
export function showCast<T>(
  box: HTMLElement,
  make: (
    canvas: HTMLCanvasElement,
  ) => Promise<{ draw(seconds: number): T; resize(): void; close(): void }>,
  onDraw: (spots: T) => void,
): { refresh(): void } {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let shown: {
    stage: Awaited<ReturnType<typeof make>>;
    canvas: HTMLCanvasElement;
  } | null = null;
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
    if (!inSight) return put();
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    box.prepend(canvas);
    let stage: Awaited<ReturnType<typeof make>>;
    try {
      stage = await make(canvas);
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
      // Under a screen laid over it nobody sees it: the last picture stays.
      if (!box.closest('[inert]')) onDraw(stage.draw(still ? 0.3 : now / 1000));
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
    if (still && shown) onDraw(shown.stage.draw(0.3));
  }).observe(box);
  return { refresh: () => void dress() };
}
