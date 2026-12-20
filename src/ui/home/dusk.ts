import * as THREE from 'three';
import { loadRunner, type Runner } from '../../twin/runner';

/** Jogging steps in pairs per second, and how far a pair of steps goes: the ground must pass as fast as the legs say. */
const STRIDES_PER_SECOND = 1.36;
const METRES_PER_STRIDE = 2.1;
const LANE_M = 1.22;
const LANES = 8;
/** Metres of track one picture of the ground covers, along and across. */
const TILE_M = 0.61;
/** The two stand right of the middle by this share of the width: the left is kept for the numbers. */
const ASIDE = 0.15;
/** A tab that was in the background must not jump ahead when it comes back. */
const LONGEST_FRAME_S = 0.05;

export interface Dusk {
  /** Runs on, or stands still where it is. */
  run(on: boolean): void;
  close(): void;
}

/** Rubber and one white line: a tile of one lane, made here so that nothing has to be loaded. */
function laneTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 1024;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#8f4534';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  const picture = pen.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < picture.data.length; i += 4) {
    const grain = (Math.random() - 0.5) * 34;
    for (let part = 0; part < 3; part++) picture.data[i + part] += grain;
  }
  pen.putImageData(picture, 0, 0);
  pen.fillStyle = 'rgba(240, 232, 222, 0.85)';
  pen.fillRect(0, 0, canvas.width, 42);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 16;
  return texture;
}

/**
 * The picture home opens with: a running track at the end of the day, the newest run in front and, when there is one,
 * the run before behind it. The sky and the trees are the page's own (home.css); this draws the ground and whoever is
 * on it over them. `shirt` is what my twin wears.
 */
export async function createDusk(
  canvas: HTMLCanvasElement,
  shirt: string,
  withPast: boolean,
): Promise<Dusk> {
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
  scene.fog = new THREE.Fog('#a8705c', 14, 80);
  scene.add(new THREE.HemisphereLight('#a9b7d0', '#6a453a', 1.7));
  // The sun stands low behind them and lights their edges; a little of it comes back from the front.
  const sun = new THREE.DirectionalLight('#ffbe8c', 5);
  sun.position.set(-9, 3.3, -5.5);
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
  const front = new THREE.DirectionalLight('#ffd2a8', 1.6);
  front.position.set(7, 2.5, 5);
  scene.add(sun, front);

  // The ground has its light painted in: only the shadows on it are cast.
  const lanes = laneTexture();
  lanes.repeat.set(160 / TILE_M, LANES);
  const flat = (width: number, depth: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      material,
    );
    mesh.rotation.x = -Math.PI / 2;
    scene.add(mesh);
    return mesh;
  };
  flat(400, 400, new THREE.MeshBasicMaterial({ color: '#3a3a2c' })).position.y =
    -0.02;
  flat(
    160,
    LANES * LANE_M,
    new THREE.MeshBasicMaterial({ map: lanes }),
  ).position.z = -LANE_M / 2;
  const shade = flat(40, 30, new THREE.ShadowMaterial({ opacity: 0.5 }));
  shade.position.y = 0.004;
  shade.receiveShadow = true;

  const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 400);
  camera.position.set(3.3, 0.5, 5.6);
  camera.lookAt(0, 1.02, 0);

  const giveBack = () => {
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) node.geometry.dispose();
    });
    lanes.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  let runners: Runner[];
  try {
    runners = await Promise.all([
      loadRunner({ shirt }),
      ...(withPast ? [loadRunner({ shirt: '#b4bfc7', past: true })] : []),
    ]);
  } catch (error) {
    giveBack();
    throw error;
  }
  runners.forEach(({ root }, i) => {
    root.rotation.y = Math.PI / 2;
    root.position.set(i ? -0.95 : 0.8, 0, i ? -0.9 : 0);
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = node.receiveShadow = true;
    });
    scene.add(root);
  });

  let strides = 0.35;
  const draw = () => {
    runners.forEach(({ pose }, i) => pose(strides + i * 0.5));
    lanes.offset.x = ((strides * METRES_PER_STRIDE) / TILE_M) % 1;
    renderer.render(scene, camera);
  };
  const resize = () => {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    // Behind another screen it has no size: it is measured again when it is shown.
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.setViewOffset(width, height, -width * ASIDE, 0, width, height);
    draw();
  };
  resize();
  const size = new ResizeObserver(resize);
  size.observe(canvas);

  let frame = 0;
  let last = 0;
  const tick = (now: number) => {
    strides +=
      Math.min(Math.max(now - last, 0) / 1000, LONGEST_FRAME_S) *
      STRIDES_PER_SECOND;
    last = now;
    draw();
    frame = requestAnimationFrame(tick);
  };
  return {
    run(on) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!on) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    close() {
      cancelAnimationFrame(frame);
      size.disconnect();
      for (const runner of runners) runner.dispose();
      giveBack();
    },
  };
}
