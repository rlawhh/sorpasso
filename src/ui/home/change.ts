import * as THREE from 'three';
import { loadMini } from '../../twin/miniRunner';
import { loadRunner, type Runner } from '../../twin/runner';
import type { PersonLook } from '../battle/looks';
import { createGround, LANE_M, LIGHTS } from '../stadium';

const STRIDES_PER_SECOND = 1.36;
const METRES_PER_STRIDE = 2.1;
/** The small ones are drawn bigger than in a battle, so that nobody seems to shrink away. */
const SMALL_TALL_M = 1.42;
/** Who runs with me. */
const OTHERS = [
  { shirt: '#3980ae', character: 'male-c' },
  { shirt: '#d9a441', character: 'female-d' },
  { shirt: '#5a8f5a', character: 'male-e' },
] as const;

/** The way each of them goes, most of it in sight, and how far along they are when it is first looked at. */
const WAY_M = 17;
const START_M = 1.6;
/** Who comes when: neighbours on the track are far apart along it. */
const ORDER = [2, 0, 3, 1];

export interface Change {
  run(on: boolean): void;
  close(): void;
}

/**
 * How a record becomes a battle: people run in from the left, and whatever of them has crossed the line across the
 * track is the small runner of the game. The same track, the same stride, the same shirt. They come one after the
 * other and without end, so whenever it is looked at somebody is just crossing.
 */
export async function createChange(
  canvas: HTMLCanvasElement,
  look: PersonLook,
  character: Parameters<typeof loadMini>[0]['character'],
): Promise<Change> {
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
  renderer.localClippingEnabled = true;
  const light = LIGHTS.noon;
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(light.haze, 16, 90);
  scene.add(new THREE.HemisphereLight(...light.air));
  const sun = new THREE.DirectionalLight(light.sun[0], light.sun[1]);
  sun.position.set(...light.sun[2]);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.normalBias = 0.02;
  Object.assign(sun.shadow.camera, {
    left: -9,
    right: 9,
    top: 7,
    bottom: -7,
    near: 0.5,
    far: 40,
  });
  scene.add(sun);
  const ground = createGround(6, 8);
  ground.light(light);
  scene.add(ground.root);

  // The line they cross, painted over the lanes.
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(0.24, LANE_M * 4),
    new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  );
  line.rotation.x = -Math.PI / 2;
  line.position.set(0, 0.008, -LANE_M * 1.5);
  scene.add(line);

  const giveBack = () => {
    ground.dispose();
    line.geometry.dispose();
    line.material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  // What is left of the line is the person, what is right of it the small one.
  const left = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0)];
  const right = [new THREE.Plane(new THREE.Vector3(1, 0, 0), 0)];
  const clip = ({ root }: Runner, planes: THREE.Plane[]) =>
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = node.receiveShadow = true;
      for (const material of [node.material].flat() as THREE.Material[]) {
        material.clippingPlanes = planes;
        material.clipShadows = true;
        // Looking into the cut, the inside is seen: it must not be a hole.
        material.side = THREE.DoubleSide;
      }
    });
  let cast: { person: Runner; small: Runner }[];
  try {
    cast = await Promise.all(
      [{ ...look, character }, ...OTHERS].map(
        async ({ character: who, ...wears }, lane) => {
          const [person, small] = await Promise.all([
            loadRunner(wears),
            loadMini({ ...wears, character: who, tall: SMALL_TALL_M }),
          ]);
          small.root.traverse((node) => {
            // The head's material belongs to every copy of the figure: only this one is cut.
            if (node instanceof THREE.Mesh)
              node.material = (node.material as THREE.Material).clone();
          });
          clip(person, left);
          clip(small, right);
          for (const { root } of [person, small]) {
            root.rotation.y = Math.PI / 2;
            root.position.z = -lane * LANE_M;
            scene.add(root);
          }
          return { person, small };
        },
      ),
    );
  } catch (error) {
    giveBack();
    throw error;
  }

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 400);
  camera.position.set(1.9, 1.75, 8.6);
  camera.lookAt(0.5, 0.86, -1.2);
  // The sky and the trees are the page's: they are told where the ground ends.
  const down = Math.asin(-camera.getWorldDirection(new THREE.Vector3()).y);
  const horizon =
    0.5 - Math.tan(down) / (2 * Math.tan((camera.fov * Math.PI) / 360));
  canvas.parentElement?.style.setProperty('--horizon', horizon.toFixed(4));
  let strides = 0.3;
  const draw = () => {
    cast.forEach(({ person, small }, i) => {
      // Each a quarter of the way behind the next, and round again from where nobody sees it.
      const gone =
        strides * METRES_PER_STRIDE +
        ORDER[i] * (WAY_M / cast.length) +
        START_M;
      const x = (gone % WAY_M) - WAY_M * 0.55;
      person.root.position.x = small.root.position.x = x;
      person.root.visible = x < 0.9;
      small.root.visible = x > -0.9;
      const step = strides + i * 0.31;
      if (person.root.visible) person.pose(step);
      if (small.root.visible) small.pose(step);
    });
    renderer.render(scene, camera);
  };
  const resize = () => {
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.setViewOffset(width, height, -width * 0.1, 0, width, height);
    draw();
  };
  resize();
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  let frame = 0;
  let last = 0;
  const tick = (time: number) => {
    const seconds = Math.min(Math.max(time - last, 0) / 1000, 0.05);
    last = time;
    strides += seconds * STRIDES_PER_SECOND;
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
      for (const { person, small } of cast) {
        person.dispose();
        small.dispose();
      }
      giveBack();
    },
  };
}
