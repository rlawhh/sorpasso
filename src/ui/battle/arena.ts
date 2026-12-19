import * as THREE from 'three';
import { MINI_TALL_M } from '../../twin/miniRunner';
import type { Runner } from '../../twin/runner';
import { createStudio, type Track } from '../versus/stage';

const DEGREES = Math.PI / 180;
/** Metres between two lanes. */
const LANE_M = 1.5;
/** Picture metres one real metre takes at most: a close pack still shows who leads, and the way does not blur by. */
const MOST_SCALE = 0.12;
/** Picture metres the pack may spread over, first to last. */
const ROOM_M = 9;
/** Lines across the track about this far apart in the picture, as many as are ever in sight. */
const MARK_GAP_M = 3.4;
const MARKS = 16;
/** Real metres between two lines: the round number that comes nearest to the gap wanted. */
const ROUND_M = [10, 20, 25, 50, 100, 200, 250, 500, 1000];
/** A jump this big (real metres) was made by hand: the picture goes there at once instead of gliding. */
const JUMP_M = 150;

const SKY = '#cfeaff';
const GRASS = '#7fcf6a';
const TRACK = '#e8694a';

export interface ArenaSpot {
  /** Pixels from the left, and of the top of the head from the top. */
  x: number;
  head: number;
}

export interface ArenaOptions {
  count: number;
  /** The biggest distance there will be between the first and the last (real metres). */
  widest: number;
  /** The course (real metres): where the finish stands. */
  total: number;
  cast: (lane: number) => Promise<Runner>;
  /** Told after every drawing where each runner is in the picture, for what is written over their heads. */
  onDraw?: (spots: ArenaSpot[]) => void;
}

/** Black and white squares, for the finish. */
function chequer(across: number, along: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [across * 16, along * 16];
  const pen = canvas.getContext('2d')!;
  for (let x = 0; x < across; x++)
    for (let y = 0; y < along; y++) {
      pen.fillStyle = (x + y) % 2 ? '#14171f' : '#ffffff';
      pen.fillRect(x * 16, y * 16, 16, 16);
    }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  return texture;
}

/**
 * The battle's own picture: a running track under an open sky, seen from behind the pack. The way goes by under
 * the runners (lines across the track, flags beside it), the start lies behind them and the finish gate comes
 * towards them, so it reads as a race and not as a diagram. Who is ahead is to scale; how fast the ground passes
 * follows from that scale.
 */
export async function createArena(
  canvas: HTMLCanvasElement,
  { count, widest, total, cast, onDraw }: ArenaOptions,
): Promise<Track> {
  const studio = createStudio(canvas, { fov: 30, tall: 7, eye: 0.8, down: 16 });
  let runners: Runner[];
  try {
    runners = await Promise.all(
      Array.from({ length: count }, (_, lane) => cast(lane)),
    );
  } catch (error) {
    studio.close();
    throw error;
  }
  const { scene, camera } = studio;
  // From behind and beside the pack, looking the way they run: the leaders are further off.
  // Far enough back that the last of a spread-out pack and the first are both in the picture.
  camera.position.set(-9.0, 4.3, 9.2);
  camera.lookAt(-0.2, 0.55, -0.5);
  studio.resize();
  scene.fog = new THREE.Fog(SKY, 26, 74);
  // The studio's own floor only shows shadows on a bare page; here the ground takes them.
  for (const child of [...scene.children])
    if (
      child instanceof THREE.Mesh &&
      child.material instanceof THREE.ShadowMaterial
    )
      scene.remove(child);

  const made: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const keep = <
    T extends THREE.BufferGeometry | THREE.Material | THREE.Texture,
  >(
    thing: T,
  ): T => {
    made.push(thing);
    return thing;
  };
  const wide = count * LANE_M + 0.7;
  /** A flat piece of ground, `long` along the way and `across` it. */
  const lay = (
    long: number,
    across: number,
    material: THREE.Material,
    y: number,
  ): THREE.Mesh => {
    const piece = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(long, across)),
      material,
    );
    piece.rotation.x = -Math.PI / 2;
    piece.position.y = y;
    piece.receiveShadow = true;
    scene.add(piece);
    return piece;
  };
  const matte = (color: string) =>
    keep(new THREE.MeshStandardMaterial({ color, roughness: 1 }));
  const white = keep(new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  const faint = keep(
    new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.5,
    }),
  );
  lay(400, 160, matte(GRASS), -0.02);
  lay(400, wide, matte(TRACK), -0.01);
  for (let i = 0; i <= count; i++)
    lay(400, 0.07, white, 0.002).position.z = (count / 2 - i) * LANE_M;

  // What goes by: a line across the track and a flag beside it, at every round distance.
  const pole = keep(new THREE.BoxGeometry(0.09, 1.3, 0.09));
  const cloth = keep(new THREE.BoxGeometry(0.62, 0.4, 0.05));
  const flagColours = ['#ffd43b', '#ffffff'].map((color) =>
    keep(new THREE.MeshStandardMaterial({ color, roughness: 0.8 })),
  );
  const marks = Array.from({ length: MARKS }, (_, k) => {
    const mark = new THREE.Group();
    const line = lay(0.1, wide, faint, 0.003);
    const post = new THREE.Mesh(pole, flagColours[1]);
    post.position.set(0, 0.65, -(wide / 2 + 1.1));
    const flag = new THREE.Mesh(cloth, flagColours[k % 2]);
    flag.position.set(0.31, 1.08, -(wide / 2 + 1.1));
    post.castShadow = flag.castShadow = true;
    mark.add(line, post, flag);
    scene.add(mark);
    return mark;
  });

  const squares = keep(chequer(2, Math.round(wide * 2)));
  const start = lay(0.24, wide, white, 0.004);
  const finish = new THREE.Group();
  finish.add(
    lay(0.9, wide, keep(new THREE.MeshBasicMaterial({ map: squares })), 0.004),
  );
  const dark = matte('#14171f');
  const post = keep(new THREE.BoxGeometry(0.2, 3, 0.2));
  for (const side of [-1, 1]) {
    const stand = new THREE.Mesh(post, dark);
    stand.position.set(0, 1.5, side * (wide / 2 + 0.25));
    stand.castShadow = true;
    finish.add(stand);
  }
  const flagged = keep(
    new THREE.MeshBasicMaterial({ map: keep(chequer(24, 2)) }),
  );
  // A box has its faces in the order +x, -x, +y, -y, +z, -z: the two the runners and the camera look at carry the squares.
  const banner = new THREE.Mesh(
    keep(new THREE.BoxGeometry(0.16, 0.7, wide + 0.7)),
    [flagged, flagged, dark, dark, dark, dark],
  );
  banner.position.y = 3.05;
  finish.add(banner);
  scene.add(finish);

  runners.forEach(({ root }, i) => {
    root.rotation.y = 84 * DEGREES;
    root.position.z = ((count - 1) / 2 - i) * LANE_M;
    scene.add(root);
  });

  const scale = Math.min(MOST_SCALE, ROOM_M / Math.max(widest, 1));
  const wanted = MARK_GAP_M / scale;
  const gap = ROUND_M.reduce((best, step) =>
    Math.abs(step - wanted) < Math.abs(best - wanted) ? step : best,
  );
  /**
   * How far ahead each runner is drawn. It follows the real lead by time (the same at 60 and at 120 pictures a
   * second), so a wobble in the GPS does not make a runner jitter; a jump made by hand is taken at once.
   */
  const EASE_MS = 180;
  let shown: number[] | null = null;
  let was = 0;
  let then = performance.now();

  return {
    draw(ahead, strides, at = 0) {
      const now = performance.now();
      const ease = 1 - Math.exp(-(now - then) / EASE_MS);
      then = now;
      const leads: number[] =
        shown && Math.abs(at - was) < JUMP_M
          ? shown.map((lead, i) => lead + (ahead[i] - lead) * ease)
          : [...ahead];
      shown = leads;
      was = at;
      const middle = (Math.min(...leads) + Math.max(...leads)) / 2;
      // The picture rides with the race itself, so the pack stays in the middle however fast the way goes by.
      const centre = at + middle;
      runners.forEach(({ root, pose }, i) => {
        root.position.x = (leads[i] - middle) * scale;
        pose(0.35 + i * 0.27 + strides * (1 - i * 0.015));
      });
      const first = Math.floor(centre / gap) - MARKS / 2 + 1;
      marks.forEach((mark, k) => {
        const where = (first + k) * gap;
        mark.visible = where > 0 && where < total;
        mark.position.x = (where - centre) * scale;
      });
      start.position.x = (0 - centre) * scale;
      finish.position.x = (total - centre) * scale;
      studio.render();
      onDraw?.(
        runners.map(({ root: { position } }) => {
          const head = studio.pixel(
            new THREE.Vector3(position.x, MINI_TALL_M + 0.18, position.z),
          );
          return { x: head.x, head: head.y };
        }),
      );
      return runners.map(({ root }) => studio.pixel(root.position).y);
    },
    resize: studio.resize,
    close() {
      for (const runner of runners) runner.dispose();
      for (const thing of made) thing.dispose();
      studio.close();
    },
  };
}
