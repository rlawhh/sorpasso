import * as THREE from 'three';
import { MINI_TALL_M, type MiniRunner } from '../../twin/miniRunner';
import { createGround, LANE_M, LIGHTS, skyline, type Hour } from '../stadium';
import type { RaceTrack } from '../versus/groupScreen';

/** Picture metres one real metre takes at most: a close pack still shows who leads, and the way does not blur by. */
const MOST_SCALE = 0.12;
/** Picture metres the pack may spread over, first to last. */
const ROOM_M = 8;
/** Lines across the track about this far apart in the picture, as many as are ever in sight. */
const MARK_GAP_M = 3.4;
const MARKS = 16;
/** What is painted on the track here lies over the ground's own layers, the shadows among them. */
const PAINT_M = 0.012;
/** Real metres between two lines: the round number that comes nearest to the gap wanted. */
const ROUND_M = [10, 20, 25, 50, 100, 200, 250, 500, 1000];
/** A jump this big (real metres) was made by hand: the picture goes there at once instead of gliding. */
const JUMP_M = 150;
/** The start line lies this far in front of everyone's feet, and lane numbers are painted beyond it (picture metres). */
const LINE_M = 0.42;
const NUMBER_M = 2.2;
/** Behind the finish everyone runs on this far (picture metres): in lanes of their own, so nobody stands before another. */
const RUN_OUT_M = 3.2;
/** Seconds in which that run gets slower, and in which running turns into standing. */
const RUN_OUT_S = 0.45;
const SLOW_DOWN_S = 0.5;
/** Then they turn round to the line, from so many seconds after they came in, in so many, and wait there cheering. */
const TURN_AFTER_S = 0.75;
const TURN_S = 0.5;
/** One breath of someone who stands (seconds). */
export const BREATH_S = 2.4;
/** One jump for joy takes this long (seconds). */
export const LEAP_S = 0.9;

/** The camera at the start line: in front of everyone, this far off and this high (metres). */
const FRONT_M = 7.5;
const FRONT_HIGH_M = 0.8;
/** Where the middle of the four lanes is in the picture: the words have the left. Then the horizon, from the top. */
const FRONT_X = 0.655;
const FRONT_HORIZON = 0.57;
/** The lanes take this share of the width, and nobody is taller than this share of the height. */
const FRONT_WIDE = 0.64;
const FRONT_TALL = 0.42;
/** The camera of the race: behind and beside the pack. Angle round from the front, distance, height (metres). */
const RACE_ROUND = (133 * Math.PI) / 180;
const RACE_M = 10.6;
const RACE_HIGH_M = 2.6;
const RACE_LOOK_M = 0.8;
/** Where the spot it looks at lies in the picture, from the top. */
const RACE_Y = 0.58;
/** A pack this long fills the picture (metres). */
const FITS_M = 6.4;
const RACE_FOV = (30 * Math.PI) / 180;

const INK = '#1c2a33';
/** The picture of the trees and lamps repeats after this many pixels (stadium.ts). */
const SKYLINE_PX = 1600;

/** Height of a name over a head, and the room to the next one above it (pixels). */
const TAG_PX = 30;

export interface ArenaSpot {
  /** Pixels from the left, and of the top of the head from the top. */
  x: number;
  head: number;
}

/** A camera: where it stands, what it looks at, its lens (pixels one metre takes at one metre's distance), and where in the picture that spot lies. */
export interface Shot {
  from: THREE.Vector3;
  to: THREE.Vector3;
  lens: number;
  x: number;
  y: number;
}

export interface Place {
  scene: THREE.Scene;
  readonly width: number;
  readonly height: number;
  /** Points the camera. The sky, the trees and the floodlights go along with it. */
  look(shot: Shot): void;
  /** Lets the trees go by (pixels). */
  drift(pixels: number): void;
  /** Where a spot of the scene is in the picture, in pixels. */
  pixel(spot: THREE.Vector3): { x: number; y: number };
  ground: ReturnType<typeof createGround>;
  render(): void;
  resize(): void;
  close(): void;
}

/**
 * The stadium of the app (stadium.ts) around a picture: its track and light are drawn on `canvas`, its sky, trees and
 * floodlights are laid behind the canvas, the way home does it. `skyTall` is how many pixels the sky reaches up.
 */
export function createPlace(
  canvas: HTMLCanvasElement,
  hour: Hour,
  skyTall: () => number,
  /** Lanes beyond the one at z = 0, and before it. */
  [beyond, before] = [6, 2],
): Place {
  const light = LIGHTS[hour];
  // As home draws it, so the same colours come out.
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
  });
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const scene = new THREE.Scene();
  // Seen from higher up than on home, the far ground is a wide band: it goes into the foot of the trees.
  const far = new THREE.Color(light.trees).lerp(
    new THREE.Color(light.haze),
    0.3,
  );
  scene.fog = new THREE.Fog(far, 14, 80);
  const air = new THREE.HemisphereLight(...light.air);
  const sun = new THREE.DirectionalLight(light.sun[0], light.sun[1]);
  sun.position.set(...light.sun[2]);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 3;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, {
    left: -12,
    right: 12,
    top: 9,
    bottom: -9,
    near: 0.5,
    far: 60,
  });
  const front = new THREE.DirectionalLight(light.front[0], light.front[1]);
  front.position.set(7, 2.5, 5);
  const ground = createGround(beyond, before);
  ground.light(light);
  scene.add(air, sun, front, ground.root);

  const sky = document.createElement('div');
  sky.className = 'bt-sky';
  sky.setAttribute('aria-hidden', 'true');
  sky.innerHTML = '<b></b><i class="bt-lamps"></i><i class="bt-trees"></i>';
  const [air2d, lamps, trees] = sky.children as unknown as HTMLElement[];
  const pictures = skyline(light);
  sky.style.background = light.horizon;
  // Where the canvas ends in haze, the page under it must not show through.
  sky.style.setProperty('--far', `#${far.getHexString()}`);
  air2d.style.background = light.sky;
  // And over the sky, should the horizon stand low, it goes on as it ends.
  sky.style.setProperty('--high', /#\w+/.exec(light.sky)?.[0] ?? '');
  lamps.style.backgroundImage = pictures.lamps;
  trees.style.backgroundImage = pictures.trees;
  canvas.before(sky);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400);
  let width = 1;
  let height = 1;
  let drifted = 0;
  let turned = 0;
  const strip = (element: HTMLElement, pixels: number) => {
    const by = ((pixels % SKYLINE_PX) + SKYLINE_PX) % SKYLINE_PX;
    element.style.transform = `translateX(${-by.toFixed(1)}px)`;
  };
  const shift = (): void => {
    strip(trees, turned + drifted);
    strip(lamps, turned + drifted * 1.5);
  };
  function resize(): void {
    width = canvas.clientWidth || 1;
    height = canvas.clientHeight || 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
  }
  resize();
  return {
    scene,
    ground,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    look({ from, to, lens, x, y }) {
      camera.position.copy(from);
      camera.lookAt(to);
      camera.fov = (2 * Math.atan(height / 2 / lens) * 180) / Math.PI;
      camera.setViewOffset(
        width,
        height,
        width / 2 - x,
        height / 2 - y,
        width,
        height,
      );
      const flat = Math.hypot(to.x - from.x, to.z - from.z);
      const horizon = y - (lens * (from.y - to.y)) / flat;
      const tall = skyTall();
      // The ground ends in haze a little under the horizon; the trees stand in that haze.
      sky.style.height = `${tall}px`;
      sky.style.transform = `translateY(${(horizon - tall + 3).toFixed(1)}px)`;
      // Turning the camera right moves what is far off to the left, by the lens.
      turned = Math.atan2(to.z - from.z, to.x - from.x) * lens;
      shift();
    },
    drift(pixels) {
      drifted = pixels;
      shift();
    },
    pixel(spot) {
      const { x, y } = spot.clone().project(camera);
      return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
    },
    render: () => renderer.render(scene, camera),
    resize,
    close() {
      sky.remove();
      ground.dispose();
      renderer.dispose();
      // A browser keeps only so many 3D pictures alive, and the maps need some too.
      renderer.forceContextLoss();
    },
  };
}

/** Where on the page the cover of the line-up is: the race opens on the very same picture. */
export interface Cover {
  top: number;
  height: number;
}

export interface ArenaOptions {
  count: number;
  /** The biggest distance there will be between the first and the last (real metres). */
  widest: number;
  /** The course (real metres): where the finish stands. */
  total: number;
  cast: (lane: number) => Promise<MiniRunner>;
  /** Told after every drawing where each runner is in the picture, for what is written over their heads, and where the gate's sign is. */
  onDraw?: (spots: ArenaSpot[], sign: { top: number; bottom: number }) => void;
  /** Where the picture from the front lies; left out, it fills the canvas. */
  cover?: Cover;
  /** Shown from the front, as on the cover, until it is told to open. */
  fromFront?: boolean;
}

export interface Arena extends RaceTrack {
  /** Everyone stands at the start, seen from the front; then the camera swings round to the race, in `ms`. */
  open(ms: number): void;
  /** The same moment again, `seconds` into standing there, for a picture in which nobody runs. */
  stand(seconds: number): void;
}

/** Writes one word or number on a small picture, to be laid on something. */
export function lettering(
  words: string,
  wide: number,
  tall: number,
  colour: string,
  ground?: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [wide, tall];
  const pen = canvas.getContext('2d')!;
  if (ground) {
    pen.fillStyle = ground;
    pen.fillRect(0, 0, wide, tall);
  }
  pen.fillStyle = colour;
  pen.font = `650 ${tall * 0.62}px "Instrument Sans", "Pretendard Variable", "Apple SD Gothic Neo", sans-serif`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText(words, wide / 2, tall * 0.53);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Slow at both ends. */
const eased = (share: number) =>
  share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2;

/** From 0 to 1 between two moments. */
export const ramp = (now: number, from: number, long: number) =>
  eased(Math.min(Math.max((now - from) / long, 0), 1));

/**
 * How much somebody who is glad jumps just now: `leaps` jumps in a row, then a rest of two, over and over. Between the
 * two they go over softly. `since` counts the seconds of being glad.
 */
export function gladness(since: number, leaps: number): number {
  if (since <= 0) return 0;
  const round = since % ((leaps + 2) * LEAP_S);
  return ramp(round, 0, 0.2) * (1 - ramp(round, leaps * LEAP_S - 0.2, 0.2));
}

/**
 * The battle's picture: the stadium of the app at noon. Before the start it is seen from the front, everyone in their
 * lane (the cover of the line-up shows exactly this); the race is seen from behind the pack. The way goes by under
 * the runners, the start lies behind them and the finish gate comes towards them, so it reads as a race and not as a
 * diagram. Who is ahead is to scale; how fast the ground passes follows from that scale.
 */
export async function createArena(
  canvas: HTMLCanvasElement,
  {
    count,
    widest,
    total,
    cast,
    onDraw,
    cover,
    fromFront = false,
  }: ArenaOptions,
): Promise<Arena> {
  const runners = await Promise.all(
    Array.from({ length: count }, (_, lane) => cast(lane)),
  );
  const front = (): Cover => cover ?? { top: 0, height: place.height };
  const place = createPlace(canvas, 'noon', () =>
    Math.max(front().height * FRONT_HORIZON, 1),
  );
  const { scene, ground } = place;

  const made: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const keep = <
    T extends THREE.BufferGeometry | THREE.Material | THREE.Texture,
  >(
    thing: T,
  ): T => {
    made.push(thing);
    return thing;
  };
  /** Lanes are counted from the one nearest to the race camera; the four of them lie around z = 0. */
  const laneZ = (lane: number) => (1.5 - lane) * LANE_M;
  ground.root.position.z = laneZ(0);
  const wide = 8 * LANE_M;
  const { lamps } = LIGHTS.noon;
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
    return piece;
  };
  const paint = (opacity: number) =>
    keep(
      new THREE.MeshBasicMaterial({ color: lamps, transparent: true, opacity }),
    );
  const white = paint(0.9);

  // What goes by: a line across the track and a low post beside it, at every round distance.
  const faint = paint(0.34);
  const post = keep(new THREE.BoxGeometry(0.07, 0.55, 0.07));
  const chalk = keep(new THREE.MeshLambertMaterial({ color: '#f4f4f0' }));
  const marks = Array.from({ length: MARKS }, () => {
    const mark = new THREE.Group();
    const stick = new THREE.Mesh(post, chalk);
    stick.position.set(0, 0.27, -(wide / 2 + 0.5));
    stick.castShadow = true;
    mark.add(lay(0.07, wide, faint, PAINT_M), stick);
    scene.add(mark);
    return mark;
  });

  const start = new THREE.Group();
  const line = lay(0.09, wide, white, PAINT_M);
  line.position.x = LINE_M;
  start.add(line);
  // The numbers of the lanes, to be read by whoever stands in front of the runners.
  for (let lane = 0; lane < 4; lane++) {
    const number = lay(
      0.8,
      0.8,
      keep(
        new THREE.MeshBasicMaterial({
          map: keep(lettering(String(lane + 1), 128, 128, '#ffffff')),
          transparent: true,
          opacity: 0.86,
        }),
      ),
      PAINT_M,
    );
    number.rotation.z = Math.PI / 2;
    // Drawn out along the way, as on a real track: seen from so low it looks right.
    number.scale.y = 2.8;
    number.position.set(NUMBER_M, PAINT_M, laneZ(lane));
    start.add(number);
  }
  scene.add(start);

  const finish = new THREE.Group();
  finish.add(lay(0.16, wide, white, PAINT_M));
  const dark = keep(
    new THREE.MeshLambertMaterial({ color: INK, transparent: true }),
  );
  // It stands on the far side of the track and reaches over the four lanes: a leg on this side would come between the
  // runners and the camera.
  const reach = 6.6 * LANE_M;
  const leg = keep(new THREE.BoxGeometry(0.16, 3.03, 0.16));
  const stand = new THREE.Mesh(leg, dark);
  stand.position.set(0, 1.5, -(wide / 2 + 0.2));
  stand.castShadow = true;
  const sign = keep(
    new THREE.MeshBasicMaterial({
      map: keep(lettering('도착', 1024, 96, '#ffffff', INK)),
      transparent: true,
    }),
  );
  // A box has its faces in the order +x, -x, +y, -y, +z, -z: the two across the way carry the word.
  const banner = new THREE.Mesh(keep(new THREE.BoxGeometry(0.1, 0.56, reach)), [
    sign,
    sign,
    dark,
    dark,
    dark,
    dark,
  ]);
  banner.position.set(0, 2.75, reach / 2 - (wide / 2 + 0.2));
  const gate = new THREE.Group();
  gate.add(stand, banner);
  finish.add(gate);
  scene.add(finish);

  runners.forEach(({ root }, i) => {
    root.rotation.y = Math.PI / 2;
    root.position.z = laneZ(i);
    root.traverse((node) => {
      if (node instanceof THREE.Mesh) node.receiveShadow = true;
    });
    scene.add(root);
  });

  const scale = Math.min(MOST_SCALE, ROOM_M / Math.max(widest, 1));
  const wanted = MARK_GAP_M / scale;
  const gap = ROUND_M.reduce((best, step) =>
    Math.abs(step - wanted) < Math.abs(best - wanted) ? step : best,
  );

  /**
   * The camera `turn` of the way (0 to 1) from the front to the race. `spread` is how far apart the first and the last
   * are in the picture (metres): when the first waits behind the line, it sees wider, so the last stays in sight.
   */
  function shot(turn: number, spread: number): Shot {
    const { top, height } = front();
    const lens =
      Math.min(
        (height * FRONT_TALL) / MINI_TALL_M,
        (place.width * FRONT_WIDE) / (4.45 * LANE_M),
      ) * FRONT_M;
    const raceLens =
      (place.height / 2 / Math.tan(RACE_FOV / 2)) *
      Math.min(1, FITS_M / Math.max(spread, 1));
    const between = (a: number, b: number) => a + (b - a) * turn;
    const round = RACE_ROUND * turn;
    const away = between(FRONT_M, RACE_M);
    const middle = between(0, count ? (laneZ(0) + laneZ(count - 1)) / 2 : 0);
    return {
      from: new THREE.Vector3(
        Math.cos(round) * away,
        between(FRONT_HIGH_M, RACE_HIGH_M),
        middle + Math.sin(round) * away,
      ),
      to: new THREE.Vector3(0, between(FRONT_HIGH_M, RACE_LOOK_M), middle),
      lens: lens * (raceLens / lens) ** turn,
      x: place.width * between(FRONT_X, 0.5),
      y: between(top + height * FRONT_HORIZON, place.height * RACE_Y),
    };
  }

  /**
   * How far ahead each runner is drawn. It follows the real lead by time (the same at 60 and at 120 pictures a
   * second), so nothing jumps where the numbers do; a jump made by hand is taken at once.
   */
  const EASE_MS = 180;
  let shown: number[] | null = null;
  let going = 0;
  let was = 0;
  let then = performance.now();
  let turn = fromFront ? 0 : 1;
  let last: Parameters<Arena['draw']> = [
    Array.from({ length: count }, () => 0),
    0,
    0,
  ];
  let frame = 0;
  let cheering = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function paintAll(breaths: number): number[] {
    const [ahead, strides, at = 0, since] = last;
    const now = performance.now();
    const ease = 1 - Math.exp(-(now - then) / EASE_MS);
    then = now;
    const near = shown !== null && Math.abs(at - was) < JUMP_M;
    const leads: number[] =
      near && shown
        ? shown.map((lead, i) => lead + (ahead[i] - lead) * ease)
        : [...ahead];
    shown = leads;
    was = at;
    const run = at + Math.max(...ahead, 0) > 0 ? 1 : 0;
    going = near ? going + (run - going) * ease : run;
    // Picture metres from the first lane's runner; those who are in run on behind the line.
    const places = leads.map((lead, i) => {
      const seconds = since?.[i] ?? null;
      const out =
        seconds === null ? 0 : RUN_OUT_M * (1 - Math.exp(-seconds / RUN_OUT_S));
      return lead * scale + out;
    });
    const middle = count ? (Math.min(...places) + Math.max(...places)) / 2 : 0;
    // The picture rides with the race itself, so the pack stays in the middle however fast the way goes by.
    const centre = at + middle / scale;
    runners.forEach(({ root, pose }, i) => {
      root.position.x = places[i] - middle;
      const seconds = since?.[i] ?? null;
      const turned = ramp(seconds ?? 0, TURN_AFTER_S, TURN_S);
      // Round by the side the camera is on, until they look back at the line.
      root.rotation.y = Math.PI * (0.5 - turned);
      const glad = (seconds ?? 0) - TURN_AFTER_S - TURN_S / 2;
      pose(0.35 + i * 0.27 + strides * (1 - i * 0.015), {
        going:
          going * (seconds === null ? 1 : Math.exp(-seconds / SLOW_DOWN_S)),
        breath: breaths + i * 0.37,
        joy: gladness(glad, 2),
        leap: glad / LEAP_S,
      });
    });
    const first = Math.floor(centre / gap) - MARKS / 2 + 1;
    marks.forEach((mark, k) => {
      const where = (first + k) * gap;
      // Not right behind the start, where the numbers of the lanes are.
      mark.visible = where > gap && where < total;
      mark.position.x = (where - centre) * scale;
    });
    start.position.x = (0 - centre) * scale;
    finish.position.x = (total - centre) * scale;
    // Once everyone is past it, the gate would stand between them and the camera: it fades.
    const seen = Math.min(Math.max((finish.position.x + 2.6) / 1.8, 0), 1);
    for (const part of [dark, sign]) part.opacity = seen;
    gate.visible = seen > 0;
    ground.pass(centre * scale);
    place.look(
      shot(eased(turn), count ? Math.max(...places) - Math.min(...places) : 0),
    );
    place.drift(centre * scale * 4);
    place.render();
    onDraw?.(
      runners.map(({ root: { position } }) => {
        const head = place.pixel(
          new THREE.Vector3(position.x, MINI_TALL_M + 0.1, position.z),
        );
        return { x: head.x, head: head.y };
      }),
      {
        top: place.pixel(new THREE.Vector3(finish.position.x, 3.03, -3)).y,
        bottom: place.pixel(new THREE.Vector3(finish.position.x, 2.47, -1)).y,
      },
    );
    return runners.map(({ root }) => place.pixel(root.position).y);
  }

  return {
    draw(ahead, strides, at, since) {
      last = [ahead, strides, at, since];
      const tops = paintAll(performance.now() / 1000 / BREATH_S);
      cancelAnimationFrame(cheering);
      // Everyone is in: the race moves nothing any more, but those who are glad go on being glad.
      if (since?.every((seconds) => seconds !== null) && !still) {
        const from = performance.now();
        const goOn = (now: number): void => {
          const more = Math.max(now - from, 0) / 1000;
          last = [ahead, strides, at, since.map((seconds) => seconds! + more)];
          paintAll(now / 1000 / BREATH_S);
          cheering = requestAnimationFrame(goOn);
        };
        cheering = requestAnimationFrame(goOn);
      }
      return tops;
    },
    open(ms) {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(cheering);
      const from = performance.now();
      turn = 0;
      // Wherever the race stood before, they are at the start at once.
      shown = null;
      const swing = (now: number): void => {
        turn = Math.min(Math.max(now - from, 0) / Math.max(ms, 1), 1);
        // Once the race draws itself, the last of the swing goes on in its drawings.
        paintAll(now / 1000 / BREATH_S);
        const standing = (last[2] ?? 0) + Math.max(...last[0], 0) <= 0;
        if (turn < 1 || standing) frame = requestAnimationFrame(swing);
      };
      swing(from);
    },
    stand(seconds) {
      paintAll(seconds / BREATH_S);
    },
    resize: place.resize,
    close() {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(cheering);
      for (const runner of runners) runner.dispose();
      for (const thing of made) thing.dispose();
      place.close();
    },
  };
}

/** Puts names over heads. Who stands further off moves up where a name would lie on a nearer one's. */
export function nameHeads(
  tags: readonly HTMLElement[],
): (spots: readonly ArenaSpot[]) => void {
  /** How wide each name is, measured once they are on the page. */
  let widths: number[] | null = null;
  return (spots) => {
    if (!widths && tags[0]?.offsetWidth > 0)
      widths = tags.map((tag) => tag.offsetWidth);
    const put: { x: number; y: number; half: number }[] = [];
    const nearest = spots
      .map((_, i) => i)
      .sort((a, b) => spots[b].head - spots[a].head);
    for (const i of nearest) {
      const { x, head } = spots[i];
      const half = (widths?.[i] ?? 0) / 2;
      let y = head;
      // Those put already are sorted from the lowest up, so one look at each is enough.
      for (const other of put)
        if (
          Math.abs(other.x - x) < other.half + half + 6 &&
          Math.abs(other.y - y) < TAG_PX
        )
          y = other.y - TAG_PX;
      put.push({ x, y, half });
      put.sort((a, b) => b.y - a.y);
      tags[i].style.transform =
        `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    }
  };
}
