import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map } from 'maplibre-gl';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { PlayClock } from './playClock';

/** One second of a run. The index in the array is the number of seconds since the start. */
export interface TwinSample {
  lng: number;
  lat: number;
  /** metres per second */
  speed: number;
}

export interface TwinLayerOptions {
  id: string;
  /** glTF/GLB character with idle, walk and run animations. */
  modelUrl: string;
  /** One run per avatar, all driven by the same clock. */
  runs: TwinSample[][];
  clock: PlayClock;
}

/** How tall an avatar looks on screen. A real-size person would be a dot at running-map zoom levels. */
const AVATAR_SCREEN_HEIGHT_PX = 70;
const EARTH_CIRCUMFERENCE_M = 40075016.686;
/** MapLibre's world is 512 px wide at zoom 0. */
const WORLD_SIZE_AT_ZOOM_0_PX = 512;

interface Twin {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  run: TwinSample[];
}

/**
 * A MapLibre custom layer that draws Three.js avatars on the map.
 * Positions are kept in metres around the first run's start point, so small moves stay precise.
 */
export function createTwinLayer(options: TwinLayerOptions): CustomLayerInterface {
  const firstPoint = options.runs[0]?.[0];
  if (!firstPoint) throw new Error('분신을 띄우려면 기록이 하나 이상 필요해요.');

  const origin = MercatorCoordinate.fromLngLat([firstPoint.lng, firstPoint.lat]);
  const metreInMercator = origin.meterInMercatorCoordinateUnits();
  // Three.js is Y-up; MapLibre's world is Z-up with Y pointing south.
  const sceneToMercator = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, origin.z)
    .scale(new THREE.Vector3(metreInMercator, -metreInMercator, metreInMercator))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-1, 3, 2);
  scene.add(sun);
  const camera = new THREE.Camera();

  let map: Map;
  let renderer: THREE.WebGLRenderer;
  let twins: Twin[] = [];
  let modelHeight = 1;
  let lastFrameMs = performance.now();

  function buildTwins(gltf: GLTF): void {
    modelHeight = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3()).y || 1;
    const idleClip = findClip(gltf.animations, 'idle');
    twins = options.runs.map((run) => {
      const root = SkeletonUtils.clone(gltf.scene);
      root.traverse((node) => {
        // Skinned meshes move away from their bind-pose bounds, so culling would wrongly hide them.
        node.frustumCulled = false;
      });
      scene.add(root);
      const mixer = new THREE.AnimationMixer(root);
      if (idleClip) mixer.clipAction(idleClip).play();
      return { root, mixer, run };
    });
    map.triggerRepaint();
  }

  /** Metres east (x) and south (z) of the origin. */
  function toScene(sample: TwinSample): THREE.Vector3 {
    const point = MercatorCoordinate.fromLngLat([sample.lng, sample.lat]);
    return new THREE.Vector3((point.x - origin.x) / metreInMercator, 0, (point.y - origin.y) / metreInMercator);
  }

  /** Scale that keeps avatars about AVATAR_SCREEN_HEIGHT_PX tall at the current zoom, never below real size. */
  function avatarScale(): number {
    const latRad = (firstPoint.lat * Math.PI) / 180;
    const metresPerPx = (EARTH_CIRCUMFERENCE_M * Math.cos(latRad)) / (WORLD_SIZE_AT_ZOOM_0_PX * 2 ** map.getZoom());
    return Math.max(AVATAR_SCREEN_HEIGHT_PX * metresPerPx, modelHeight) / modelHeight;
  }

  return {
    id: options.id,
    type: 'custom',
    renderingMode: '3d',

    onAdd(addedTo: Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
      map = addedTo;
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      new GLTFLoader().loadAsync(options.modelUrl).then(buildTwins, (error: unknown) => {
        console.error('분신 모델을 불러오지 못했어요.', error);
      });
    },

    render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput) {
      const nowMs = performance.now();
      const frameSeconds = Math.min((nowMs - lastFrameMs) / 1000, 0.1);
      lastFrameMs = nowMs;
      if (twins.length === 0) return;

      const scale = avatarScale();
      for (const twin of twins) {
        twin.root.position.copy(toScene(twin.run[0]));
        twin.root.scale.setScalar(scale);
        twin.mixer.update(frameSeconds);
      }

      camera.projectionMatrix = new THREE.Matrix4()
        .fromArray(args.defaultProjectionData.mainMatrix)
        .multiply(sceneToMercator);
      renderer.resetState();
      renderer.render(scene, camera);
      map.triggerRepaint();
    },
  };
}

/** Finds an animation by name, ignoring case (models name them "Idle", "idle", ...). */
function findClip(clips: THREE.AnimationClip[], name: string): THREE.AnimationClip | undefined {
  return clips.find((clip) => clip.name.toLowerCase() === name);
}
