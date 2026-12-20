import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadRunner, type Runner } from '../../twin/runner';
import type { PersonLook } from '../battle/looks';

/**
 * Shirt colours, newest run first. Past runs are clay figures, so the newest stays the only one that looks alive.
 */
export const SHIRTS = ['#c92a17', '#3980ae', '#ab8433', '#424986'];
/** With one past run no colour is needed to tell it: it is the grey one. */
const GREY_SHIRT = '#b4bfc7';
/** Bodies are drawn bigger than the distance between them (a true scale would leave dots): metres in the picture per metre of gap. */
const SPREAD = 0.062;
/** Half a stride and an arm, kept free at the sides (metres in the picture). */
const STRIDE_M = 0.74;
const DEGREES = Math.PI / 180;

export interface View {
  fov: number;
  /** Metres of height the picture shows. */
  tall: number;
  /** Height it looks at (metres). */
  eye: number;
  /** How far it looks down, in degrees. */
  down: number;
}

export interface Studio {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  readonly width: number;
  readonly height: number;
  /** Where a spot of the scene is in the picture, in pixels. */
  pixel(spot: THREE.Vector3): { x: number; y: number };
  render(): void;
  resize(): void;
  close(): void;
}

/** Soft daylight and a floor that shows nothing but shadows, so the page's own ground goes on under the runners. */
export function createStudio(
  canvas: HTMLCanvasElement,
  { fov, tall, eye, down }: View,
): Studio {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
  });
  renderer.setClearColor(0, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.92;

  const scene = new THREE.Scene();
  const light = new THREE.PMREMGenerator(renderer);
  const room = light.fromScene(new RoomEnvironment(), 0.05);
  scene.environment = room.texture;
  scene.environmentIntensity = 0.62;
  const sun = new THREE.DirectionalLight('#fff8ee', 2.1);
  sun.position.set(-3, 9, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 1024);
  sun.shadow.radius = 8;
  sun.shadow.blurSamples = 20;
  sun.shadow.bias = -0.0005;
  Object.assign(sun.shadow.camera, {
    left: -8,
    right: 8,
    top: 6,
    bottom: -6,
    near: 1,
    far: 24,
  });
  scene.add(sun);
  // Smaller than what the sun's shadow covers: at its border the shadow map leaves a line.
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(15, 6.4),
    new THREE.ShadowMaterial({ opacity: 0.17 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 200);
  const away = tall / 2 / Math.tan((fov / 2) * DEGREES);
  camera.position.set(
    0,
    eye + Math.sin(down * DEGREES) * away,
    Math.cos(down * DEGREES) * away,
  );
  camera.lookAt(0, eye, 0);

  let width = 1;
  let height = 1;
  function resize(): void {
    width = canvas.clientWidth || 1;
    height = canvas.clientHeight || 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  resize();
  return {
    scene,
    camera,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    pixel(spot) {
      const { x, y } = spot.clone().project(camera);
      return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
    },
    render: () => renderer.render(scene, camera),
    resize,
    close() {
      room.dispose();
      light.dispose();
      renderer.dispose();
      // A browser keeps only so many 3D pictures alive, and the maps need some too.
      renderer.forceContextLoss();
    },
  };
}

export interface Pair {
  /** Draws both runners `gap` metres apart (above 0: the newest is ahead) and says where they are in the picture (pixels). */
  draw(
    gap: number,
    strides: number,
  ): { x: number; head: number; foot: number }[];
  resize(): void;
  close(): void;
}

/**
 * Two runners side on, the newest first. `widest` is the biggest gap there will be, so every gap fits at one scale.
 * `look` is what was picked for the newest one to wear. Its line and its mark stay red whatever it wears: beside a
 * clay figure and under its own name it cannot be taken for the other. `kept` says how many pixels on the left and on
 * the right belong to the words and to the course.
 */
export async function createPair(
  canvas: HTMLCanvasElement,
  widest: number,
  look: PersonLook | null = null,
  kept: () => readonly [number, number] = () => [0, 0],
): Promise<Pair> {
  const tall = 2.42;
  const studio = createStudio(canvas, { fov: 12, tall, eye: 0.93, down: 4.9 });
  let runners: Runner[];
  try {
    runners = await Promise.all([
      loadRunner(look ?? { shirt: SHIRTS[0] }),
      loadRunner({ shirt: GREY_SHIRT, past: true }),
    ]);
  } catch (error) {
    studio.close();
    throw error;
  }
  // The page may have changed shape while the model was on its way.
  studio.resize();
  runners.forEach(({ root }, i) => {
    root.rotation.y = 79 * DEGREES;
    root.position.z = i ? -0.28 : 0.28;
    studio.scene.add(root);
  });
  return {
    draw(gap, strides) {
      const perPixel = tall / studio.height;
      const [left, right] = kept();
      const room = (studio.width - left - right) * perPixel - STRIDE_M * 2;
      const scale = Math.min(SPREAD, Math.max(room, 0) / Math.max(widest, 1));
      const middle = ((left - right) / 2) * perPixel;
      runners.forEach(({ root, pose }, i) => {
        root.position.x = middle + ((i ? -1 : 1) * gap * scale) / 2;
        pose(0.35 + i * 0.5 + strides * (1 - i * 0.02));
      });
      studio.render();
      return runners.map(({ root: { position } }) => {
        const foot = studio.pixel(position);
        const head = studio.pixel(
          new THREE.Vector3(position.x + 0.1, 1.72, position.z),
        );
        return { x: foot.x, head: head.y, foot: foot.y };
      });
    },
    resize: studio.resize,
    close() {
      for (const runner of runners) runner.dispose();
      studio.close();
    },
  };
}

export interface Track {
  /**
   * Draws every runner `ahead` metres before the first one (below 0: behind) and says where their lanes are (pixels
   * from the top). `at` is how far along the course the first one is, for a picture that shows the way going by.
   */
  draw(ahead: readonly number[], strides: number, at?: number): number[];
  resize(): void;
  close(): void;
}

/** Metres between two lanes in the picture. */
const LANE_M = 1.36;

/**
 * Three or four runners, one lane each like a track seen from the stand, so nobody hides another. The newest run
 * is nearest. `widest` is the biggest distance there will be between the first and the last of them;
 * `namePx` is kept free on the left for the names. `cast` says who stands in each lane.
 */
export async function createTrack(
  canvas: HTMLCanvasElement,
  count: number,
  widest: number,
  namePx: () => number,
  cast: (lane: number) => Promise<Runner> = (lane) =>
    loadRunner({ shirt: SHIRTS[lane], past: lane > 0 }),
): Promise<Track> {
  const tall = 2.2 + count * 0.36;
  const studio = createStudio(canvas, { fov: 10, tall, eye: 0.72, down: 19 });
  let runners: Runner[];
  try {
    runners = await Promise.all(
      Array.from({ length: count }, (_, lane) => cast(lane)),
    );
  } catch (error) {
    studio.close();
    throw error;
  }
  studio.resize();
  const paint = new THREE.MeshBasicMaterial({
    color: '#cfd5d5',
    toneMapped: false,
  });
  for (let i = 0; i <= count; i++) {
    const line = new THREE.Mesh(new THREE.PlaneGeometry(60, 0.022), paint);
    line.rotation.x = -Math.PI / 2;
    line.position.set(0, 0.002, (count / 2 - i) * LANE_M);
    studio.scene.add(line);
  }
  runners.forEach(({ root }, i) => {
    root.rotation.y = 84 * DEGREES;
    root.position.z = ((count - 1) / 2 - i) * LANE_M;
    studio.scene.add(root);
  });
  return {
    draw(ahead, strides) {
      const perPixel = tall / studio.height;
      const half = (studio.width / 2) * perPixel;
      const left = namePx() * perPixel - half + STRIDE_M;
      const right = half - STRIDE_M;
      const scale = Math.min(SPREAD, (right - left) / Math.max(widest, 1));
      const middle = (Math.min(...ahead) + Math.max(...ahead)) / 2;
      runners.forEach(({ root, pose }, i) => {
        root.position.x = (left + right) / 2 + (ahead[i] - middle) * scale;
        pose(0.35 + i * 0.27 + strides * (1 - i * 0.015));
      });
      studio.render();
      return runners.map(({ root }) => studio.pixel(root.position).y);
    },
    resize: studio.resize,
    close() {
      for (const runner of runners) runner.dispose();
      studio.close();
    },
  };
}
