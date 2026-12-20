import * as THREE from 'three';
import { loadMini, type MiniLook } from '../twin/miniRunner';
import { loadRunner, type Runner, type RunnerLook } from '../twin/runner';
import { createBlockWorld, GAME } from './blockWorld';
import { createGround } from './stadium';

/** Who goes through: the person on this side and the figure they are on the other. */
export interface Traveller {
  person: Pick<RunnerLook, 'shirt' | 'bottom' | 'shoes'>;
  figure: MiniLook;
}
export type Way = 'in' | 'out';

/** How long a passage takes (s), and when the runner is on the line. */
const LONG_S = { in: 2.7, out: 1.4 };
const CROSS_S = { in: 1.15, out: 0.7 };
const METRES_PER_SECOND = 5;
const STRIDES_PER_SECOND = 2.05;
/** Nearly a person's height: whoever comes through must not seem to shrink away. */
const FIGURE_TALL_M = 1.45;
/** The gate opens in square pieces, from the middle (this high) outwards. */
const PIECE_M = 0.3;
const MIDDLE_M = 0.95;
/** Closer to the gate than this, the camera is through. */
const THROUGH_M = 0.3;

/** The camera over time: seconds, where it is from the runner (metres), and its lens (degrees). */
type Key = [number, number, number, number, number];
const KEYS: Record<Way, Key[]> = {
  in: [
    [0, 0.5, 1.15, 5.4, 34],
    [0.55, -1.6, 1.2, 4.6, 36],
    [1.1, -3.5, 1.35, 1.5, 44],
    [1.75, -2.9, 1.25, 0.9, 60],
    [2.7, -4.6, 1.9, 3.1, 42],
  ],
  out: [
    [0, -3.6, 1.7, 2.9, 42],
    [0.6, -3.2, 1.35, 1.3, 46],
    [1.1, -2.2, 1.2, 0.7, 60],
    // It stays at the gate, and the person runs off into the page.
    [1.6, -4.5, 1.4, 1.1, 46],
  ],
};

const soft = (t: number) => t * t * (3 - 2 * t);
const between = (now: number, from: number, to: number) =>
  Math.min(Math.max((now - from) / (to - from), 0), 1);

function cameraAt(way: Way, now: number): number[] {
  const keys = KEYS[way];
  const k = Math.min(
    Math.max(keys.findIndex(([at]) => at > now) - 1, 0),
    keys.length - 2,
  );
  const [one, other] =
    now >= keys[keys.length - 1][0]
      ? [keys[keys.length - 1], keys[keys.length - 1]]
      : [keys[k], keys[k + 1]];
  const share = other[0] === one[0] ? 1 : soft(between(now, one[0], other[0]));
  return one.slice(1).map((from, i) => from + (other[i + 1] - from) * share);
}

export interface Gate {
  canvas: HTMLCanvasElement;
  /**
   * Draws one way through from the start; the promise is kept when it is over. Going in, the page under the canvas is
   * seen around the gate; going out it is seen through the gate, so it has to be the next one already.
   */
  play(way: Way, faster: number): Promise<void>;
  /** Over with it, now. */
  skip(): void;
  close(): void;
}

/**
 * The gate between the two worlds. A person runs at it, the picture breaks into blocks around a hole, the camera
 * follows through the hole, and on the other side everything is made of blocks, the runner too. The same the other
 * way round on the way out. What is not drawn is clear, so the pages of the app are the world of the person.
 */
export async function createGate({ person, figure }: Traveller): Promise<Gate> {
  const canvas = document.createElement('canvas');
  canvas.className = 'gate';
  canvas.setAttribute('aria-hidden', 'true');
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    stencil: true,
  });
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.localClippingEnabled = true;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(GAME.haze, 22, 120);
  const sun = new THREE.DirectionalLight(GAME.sun[0], GAME.sun[1]);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, {
    left: -5,
    right: 5,
    top: 5,
    bottom: -5,
    near: 0.5,
    far: 30,
  });
  scene.add(new THREE.HemisphereLight(...GAME.air), sun, sun.target);

  const world = new THREE.Group();
  const ground = createGround(6, 8);
  ground.light(GAME);
  const blocks = createBlockWorld(-7);
  const sky = createSky();
  world.add(ground.root, blocks.root, sky);
  scene.add(world);
  const worldly: THREE.Material[] = [];
  world.traverse((node) => {
    if (node instanceof THREE.Mesh)
      worldly.push(...([node.material].flat() as THREE.Material[]));
  });

  // The shadow on the page, where there is no ground.
  const shade = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 20),
    new THREE.ShadowMaterial({ opacity: 0.2 }),
  );
  shade.rotation.x = -Math.PI / 2;
  shade.receiveShadow = true;
  scene.add(shade);

  // The hole: every piece marks its pixels, and the world is only drawn there (or everywhere else).
  const pieces: { y: number; z: number; off: number }[] = [];
  for (let row = 0; row < 18; row++)
    for (let column = -22; column <= 22; column++) {
      const [y, z] = [(row + 0.5) * PIECE_M, column * PIECE_M];
      const k = row * 45 + column;
      pieces.push({
        y,
        z,
        off: Math.hypot(y - MIDDLE_M, z) + any(k) * 0.35,
      });
    }
  const mark = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilRef: 1,
    stencilZPass: THREE.ReplaceStencilOp,
  });
  const flat = new THREE.PlaneGeometry(1, 1).rotateY(-Math.PI / 2);
  const hole = new THREE.InstancedMesh(flat, mark, pieces.length);
  hole.frustumCulled = false;
  hole.renderOrder = -10;
  const cube = new THREE.BoxGeometry(1, 1, 1);
  const stone = new THREE.MeshLambertMaterial({ fog: false });
  const flying = new THREE.InstancedMesh(cube, stone, pieces.length);
  flying.frustumCulled = false;
  scene.add(hole, flying);

  const giveBack = () => {
    ground.dispose();
    blocks.dispose();
    sky.geometry.dispose();
    sky.material.map?.dispose();
    sky.material.dispose();
    shade.geometry.dispose();
    shade.material.dispose();
    for (const thing of [flat, cube, mark, stone]) thing.dispose();
    hole.dispose();
    flying.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  const before = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
  const behind = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  let runners: [Runner, Runner];
  try {
    runners = await Promise.all([
      loadRunner(person),
      loadMini({ ...figure, tall: FIGURE_TALL_M }),
    ]);
  } catch (error) {
    giveBack();
    throw error;
  }
  const bodies = runners.map(({ root }, i) => {
    const materials: THREE.Material[] = [];
    root.rotation.y = Math.PI / 2;
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = node.receiveShadow = true;
      node.frustumCulled = false;
      // A figure shares the material of its head with every other one: this one is cut at the gate, they must not be.
      if (i === 1)
        node.material = Array.isArray(node.material)
          ? node.material.map((one: THREE.Material) => one.clone())
          : (node.material as THREE.Material).clone();
      materials.push(...([node.material].flat() as THREE.Material[]));
    });
    for (const material of materials) {
      material.clipShadows = true;
      // Looking into the cut, the inside is seen: it must not be a hole.
      material.side = THREE.DoubleSide;
    }
    scene.add(root);
    return materials;
  });

  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 400);
  const place = new THREE.Matrix4();
  const spin = new THREE.Euler();
  const turn = new THREE.Quaternion();
  const spot = new THREE.Vector3();
  const size = new THREE.Vector3();

  function set(way: Way): void {
    // Going in, what is behind the gate is the world; going out, what is before it.
    for (const material of worldly) {
      material.stencilWrite = true;
      material.stencilRef = 1;
      material.clippingPlanes = way === 'in' ? [behind] : null;
    }
    const [real, small] = bodies;
    for (const material of real)
      material.clippingPlanes = [way === 'in' ? before : behind];
    for (const material of small)
      material.clippingPlanes = [way === 'in' ? behind : before];
    // Pieces of what breaks: the light page, or the world of blocks.
    const colours =
      way === 'in'
        ? ['#ffffff', '#f2f5f6', '#dfe7ea', '#ffffff', '#e27456', '#86c9ea']
        : ['#93c86b', '#e27456', '#86c9ea', '#f7f6f1', '#f0c24b', '#6fb58a'];
    const colour = new THREE.Color();
    pieces.forEach((_, k) =>
      flying.setColorAt(
        k,
        colour.set(colours[Math.floor(any(k + 900) * colours.length)]),
      ),
    );
    flying.instanceColor!.needsUpdate = true;
  }

  function draw(way: Way, now: number): void {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const x = (now - CROSS_S[way]) * METRES_PER_SECOND;
    const [dx, dy, dz, lens] = cameraAt(way, now);
    camera.position.set(x + dx, dy, dz);
    camera.fov = lens;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    camera.lookAt(x + 1.1, 0.95, 0);
    sky.position.copy(camera.position);
    sun.position.set(x + GAME.sun[2][0], GAME.sun[2][1], GAME.sun[2][2]);
    sun.target.position.set(x, 0, 0);

    const through = camera.position.x > -THROUGH_M;
    world.visible = way === 'in' || !through;
    for (const material of worldly)
      material.stencilFunc = through
        ? THREE.AlwaysStencilFunc
        : way === 'in'
          ? THREE.EqualStencilFunc
          : THREE.NotEqualStencilFunc;
    // The page ends where the world begins.
    shade.position.x = way === 'in' ? -20 : 20;
    shade.position.y = 0.002;

    // It is open enough for the runner when the runner is there, and wider than the picture when the camera is.
    const start = CROSS_S[way] - 0.75;
    const open = (off: number) => start + Math.sqrt(off / 6.6) * 1.15;
    pieces.forEach(({ y, z, off }, k) => {
      const since = now - open(off);
      const grown = soft(between(since, 0, 0.16)) * PIECE_M * 1.02;
      place.makeScale(1, grown, grown).setPosition(0, y, z);
      hole.setMatrixAt(k, place);
      // Every third piece is seen flying: towards us, outwards, and down.
      const life = k % 3 ? 1 : between(since, -0.04, 0.95);
      const left = life > 0 && life < 1 ? (1 - life) ** 0.6 * PIECE_M : 0;
      const t = Math.max(since, 0);
      const away = 1 / Math.max(off, 0.5);
      size.setScalar(left * (0.55 + any(k + 70) * 0.5));
      spot.set(
        -(0.1 + t * (1.2 + any(k + 20) * 2.6)),
        Math.max(
          y + t * ((y - MIDDLE_M) * away * 2.2 + 1.4) - 4.2 * t * t,
          0.05,
        ),
        z + t * z * away * (1.4 + any(k + 30) * 1.8),
      );
      spin.set(t * 5 * any(k + 40), t * 6 * any(k + 50), t * 4);
      place.compose(spot, turn.setFromEuler(spin), size);
      flying.setMatrixAt(k, place);
    });
    hole.instanceMatrix.needsUpdate = true;
    flying.instanceMatrix.needsUpdate = true;

    const strides = now * STRIDES_PER_SECOND + 0.3;
    runners.forEach((runner, i) => {
      const first = (way === 'in') === (i === 0);
      runner.root.position.x = x;
      runner.root.visible = first ? x < 1 : x > -1;
      if (runner.root.visible) runner.pose(strides);
    });
    renderer.render(scene, camera);
  }
  function resize(): void {
    if (!canvas.clientWidth) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  }
  const sized = new ResizeObserver(resize);
  sized.observe(canvas);

  let frame = 0;
  let over: (() => void) | null = null;
  const skip = () => {
    cancelAnimationFrame(frame);
    over?.();
    over = null;
  };
  return {
    canvas,
    play(way, faster) {
      skip();
      set(way);
      resize();
      return new Promise((done) => {
        over = done;
        let now = 0;
        let last = performance.now();
        const tick = (time: number) => {
          // A slow moment stretches the scene, it does not cut a piece out.
          now += Math.min(Math.max(time - last, 0) / 1000, 0.04) * faster;
          last = time;
          draw(way, now);
          if (now >= LONG_S[way]) skip();
          else frame = requestAnimationFrame(tick);
        };
        draw(way, 0);
        frame = requestAnimationFrame(tick);
      });
    },
    skip,
    close() {
      skip();
      sized.disconnect();
      for (const runner of runners) runner.dispose();
      for (const material of bodies.flat()) material.dispose();
      giveBack();
      canvas.remove();
    },
  };
}

/** A number from 0 to 1 that belongs to `k`. */
function any(k: number): number {
  const wild = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return wild - Math.floor(wild);
}

/** The sky of the world of blocks, around the camera: the colours of its CSS sky from straight up to the horizon. */
function createSky() {
  const paint = document.createElement('canvas');
  paint.width = 4;
  paint.height = 512;
  const pen = paint.getContext('2d')!;
  const colours = GAME.sky.match(/#\w+/g)!;
  // The top half of the ball, of which only the lower part is ever in the picture.
  const fall = pen.createLinearGradient(0, 130, 0, 256);
  colours.forEach((colour, i) =>
    fall.addColorStop(i / (colours.length - 1), colour),
  );
  pen.fillStyle = fall;
  pen.fillRect(0, 0, 4, 512);
  const map = new THREE.CanvasTexture(paint);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(300, 24, 24),
    new THREE.MeshBasicMaterial({
      map,
      side: THREE.BackSide,
      fog: false,
      toneMapped: false,
      depthWrite: false,
    }),
  );
}
