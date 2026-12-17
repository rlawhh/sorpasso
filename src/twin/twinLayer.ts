import {
  MercatorCoordinate,
  type CustomLayerInterface,
  type CustomRenderMethodInput,
  type Map,
} from 'maplibre-gl';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { RunPoint } from '../types';
import type { PlayClock } from './playClock';

/**
 * For every second, the first and last second of its stretch. A stretch ends where the data breaks:
 * at breakBefore, and where gap seconds begin or end (the converter puts no breakBefore right after a gap).
 * The avatar never slides, turns toward or blends speed across the end of a stretch.
 */
export interface RunSections {
  start: number[];
  end: number[];
}

export interface TwinLayerOptions {
  id: string;
  /** glTF/GLB character with idle, walk and run animations. */
  modelUrl: string;
  /** One run per avatar (as normalizeGpx returns it), all driven by the same clock. */
  runs: { durationSeconds: number; samples: RunPoint[] }[];
  clock: PlayClock;
  /** Called once per avatar copy before it is shown, e.g. to paint its clothes. */
  dress?: (avatar: THREE.Object3D, index: number) => void;
}

/** How tall an avatar looks on screen. A real-size person would be a dot at running-map zoom levels. */
const AVATAR_SCREEN_HEIGHT_PX = 70;
const EARTH_CIRCUMFERENCE_M = 40075016.686;
/** MapLibre's world is 512 px wide at zoom 0. */
const WORLD_SIZE_AT_ZOOM_0_PX = 512;

/** Look this many seconds back and ahead to get the running direction; smooths out GPS jitter. */
const HEADING_WINDOW_S = 2;
/** Below this move inside the heading window, keep the last direction instead of spinning in place. */
const MIN_HEADING_MOVE_M = 0.5;
/** How fast the body turns toward the running direction (higher = snappier). */
const TURN_RATE_PER_S = 8;

/** Speeds (m/s) where the avatar switches from standing to walking, and from walking to running (8:20/km). */
export const STAND_MAX_SPEED = 0.5;
const WALK_MAX_SPEED = 2.0;
/**
 * Leg speed: a clip plays at time scale (speed / clip speed), kept between the limits below. Tune per model.
 * Kenney Mini Characters: walk cycle 0.667 s, sprint cycle 0.5 s. These give about 1.8 steps/s at 1.4 m/s
 * and 2.8 steps/s at 3 m/s, close to real walking and running cadence.
 */
const WALK_CLIP_SPEED = 2.3;
const RUN_CLIP_SPEED = 4.3;
/**
 * Leg speed limits, so very slow or very fast records don't make the legs crawl or blur.
 * The top limit caps running at about 3.2 steps/s (192 a minute), a fast but real cadence.
 */
const MIN_LEG_TIME_SCALE = 0.55;
const MAX_LEG_TIME_SCALE = 0.8;
/** How fast one motion blends into the next (higher = quicker switch). */
const BLEND_RATE_PER_S = 6;
/** Keep redrawing this long after the clock stops or changes, so turns and blends can finish. */
const SETTLE_MS = 1000;

type Gait = 'idle' | 'walk' | 'run';
const GAITS: Gait[] = ['idle', 'walk', 'run'];
/** Clip names tried for each motion, in order. Kenney calls running "sprint". */
const CLIP_NAMES: Record<Gait, string[]> = {
  idle: ['idle'],
  walk: ['walk'],
  run: ['run', 'sprint'],
};

/** One avatar copy's standing, walking and running clips, all playing at once and mixed by weight. */
export interface Motion {
  mixer: THREE.AnimationMixer;
  /** Missing when the model has no clip of that name. */
  actions: Record<Gait, THREE.AnimationAction | undefined>;
  weights: Record<Gait, number>;
}

interface Twin extends Motion {
  root: THREE.Object3D;
  run: RunPoint[];
  /** Exact length of the run; its last slot holds the point recorded at this time (see sampleSeconds). */
  durationSeconds: number;
  /** Scene position of each second of the run. */
  points: THREE.Vector3[];
  sections: RunSections;
  /** frameStretch of the last frame (-1 = hidden or not drawn yet); a change means the avatar jumped or reappeared. */
  stretch: number;
  /** Running direction of each second, worked out from the data alone (not from what was played before). */
  headings: number[];
  heading: number;
}

/**
 * Adds the avatars to a map whose style has loaded (call it from the map's 'load' event).
 * On phones MapLibre rebuilds its style when the tab comes back from the background (lost WebGL context or
 * restarted workers) and drops custom layers then, so add the avatars again whenever a style loads.
 */
export function addTwinLayer(map: Map, options: TwinLayerOptions): void {
  const add = () => {
    if (!map.getLayer(options.id)) map.addLayer(createTwinLayer(options));
  };
  add();
  map.on('style.load', add);
}

/**
 * A MapLibre custom layer that draws Three.js avatars on the map.
 * Positions are kept in metres around the first run's start point, so small moves stay precise.
 */
export function createTwinLayer(
  options: TwinLayerOptions,
): CustomLayerInterface {
  if (
    options.runs.length === 0 ||
    options.runs.some((run) => run.samples.length === 0)
  ) {
    throw new Error(
      '분신을 띄우려면 비어 있지 않은 기록이 하나 이상 필요해요.',
    );
  }
  const firstPoint = options.runs[0].samples[0];

  const origin = MercatorCoordinate.fromLngLat([
    firstPoint.lng,
    firstPoint.lat,
  ]);
  const metreInMercator = origin.meterInMercatorCoordinateUnits();
  // Three.js is Y-up; MapLibre's world is Z-up with Y pointing south.
  const sceneToMercator = new THREE.Matrix4()
    .makeTranslation(origin.x, origin.y, origin.z)
    .scale(
      new THREE.Vector3(metreInMercator, -metreInMercator, metreInMercator),
    )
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
  let redrawUntilMs = 0;
  let stopListening: (() => void) | undefined;
  let removed = false;

  /** The map only redraws when asked; ask now and for a short while after. */
  function keepRedrawing(): void {
    redrawUntilMs = performance.now() + SETTLE_MS;
    map.triggerRepaint();
  }

  function buildTwins(gltf: GLTF): void {
    // The model can finish loading after the layer was taken off the map (e.g. a style reload on a phone).
    if (removed) return;
    modelHeight =
      new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3())
        .y || 1;
    twins = options.runs.map(({ durationSeconds, samples: run }, index) => {
      const root = SkeletonUtils.clone(gltf.scene);
      options.dress?.(root, index);
      root.traverse((node) => {
        // Skinned meshes move away from their bind-pose bounds, so culling would wrongly hide them.
        node.frustumCulled = false;
      });
      scene.add(root);
      const points = run.map(toScene);
      const sections = runSections(run);
      const headings = headingPerSecond(points, sections);
      return {
        root,
        ...createMotion(root, gltf.animations),
        run,
        durationSeconds,
        points,
        sections,
        stretch: -1,
        headings,
        heading: headings[0],
      };
    });
    keepRedrawing();
  }

  /** Metres east (x) and south (z) of the origin. */
  function toScene(sample: RunPoint): THREE.Vector3 {
    const point = MercatorCoordinate.fromLngLat([sample.lng, sample.lat]);
    return new THREE.Vector3(
      (point.x - origin.x) / metreInMercator,
      0,
      (point.y - origin.y) / metreInMercator,
    );
  }

  /** Scale that keeps avatars about AVATAR_SCREEN_HEIGHT_PX tall at the current zoom, never below real size. */
  function avatarScale(): number {
    const latRad = (firstPoint.lat * Math.PI) / 180;
    const metresPerPx =
      (EARTH_CIRCUMFERENCE_M * Math.cos(latRad)) /
      (WORLD_SIZE_AT_ZOOM_0_PX * 2 ** map.getZoom());
    return (
      Math.max(AVATAR_SCREEN_HEIGHT_PX * metresPerPx, modelHeight) / modelHeight
    );
  }

  return {
    id: options.id,
    type: 'custom',
    renderingMode: '3d',

    onAdd(addedTo: Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
      map = addedTo;
      // Three draws into MapLibre's own context, so edge smoothing (MSAA) is MapLibre's setting, not Three's.
      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
      });
      renderer.autoClear = false;
      stopListening = options.clock.onChange(keepRedrawing);
      new GLTFLoader()
        .loadAsync(options.modelUrl)
        .then(buildTwins, (error: unknown) => {
          console.error('분신 모델을 불러오지 못했어요.', error);
        });
    },

    onRemove() {
      removed = true;
      stopListening?.();
      // Free what Three made in MapLibre's WebGL context and its listeners on the map canvas:
      // phones add the layer again on every style load, so leftovers would pile up.
      scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.geometry.dispose();
        for (const material of [node.material].flat()) {
          (material as THREE.MeshStandardMaterial).map?.dispose();
          material.dispose();
        }
      });
      renderer.dispose();
      twins = [];
    },

    render(
      _gl: WebGLRenderingContext | WebGL2RenderingContext,
      args: CustomRenderMethodInput,
    ) {
      const nowMs = performance.now();
      const frameSeconds = Math.min((nowMs - lastFrameMs) / 1000, 0.1);
      lastFrameMs = nowMs;
      if (twins.length === 0) return;

      const playSeconds = options.clock.now();
      const scale = avatarScale();
      const turn = 1 - Math.exp(-TURN_RATE_PER_S * frameSeconds);
      for (const twin of twins) {
        const seconds = sampleSeconds(playSeconds, twin.durationSeconds);
        // After a gap or a break the avatar is somewhere new: face the new way and take the new pace at once.
        const stretch = frameStretch(twin.run, twin.sections, seconds);
        const jumped = stretch !== twin.stretch;
        twin.stretch = stretch;
        twin.root.visible = stretch >= 0;
        if (!twin.root.visible) continue;
        positionAt(twin.points, twin.sections, seconds, twin.root.position);
        const second = Math.min(
          Math.max(Math.floor(seconds), 0),
          twin.run.length - 1,
        );
        twin.heading = turnToward(
          twin.heading,
          headingAt(twin.points, twin.sections, seconds, twin.headings[second]),
          jumped ? 1 : turn,
        );
        twin.root.rotation.y = twin.heading;
        twin.root.scale.setScalar(scale);
        animateMotion(
          twin,
          speedAt(twin.run, twin.sections, seconds),
          frameSeconds,
          options.clock,
          jumped,
        );
      }

      camera.projectionMatrix = new THREE.Matrix4()
        .fromArray(args.defaultProjectionData.mainMatrix)
        .multiply(sceneToMercator);
      renderer.resetState();
      // Avatars are the point of the screen: draw them over 3D buildings instead of hiding them behind.
      renderer.clearDepth();
      renderer.render(scene, camera);
      // Redraw the whole map only while something moves: playing, or settling after a change.
      if (options.clock.playing) redrawUntilMs = nowMs + SETTLE_MS;
      if (nowMs < redrawUntilMs) map.triggerRepaint();
    },
  };
}

/** Starts the model's idle, walk and run clips on `root` (a copy of the model), showing it standing. */
export function createMotion(
  root: THREE.Object3D,
  clips: THREE.AnimationClip[],
): Motion {
  const mixer = new THREE.AnimationMixer(root);
  const actions = {} as Motion['actions'];
  for (const gait of GAITS) {
    const clip = CLIP_NAMES[gait]
      .map((name) => findClip(clips, name))
      .find((found) => found !== undefined);
    // All three play at once; their weights decide what is visible.
    actions[gait] = clip ? mixer.clipAction(clip).play() : undefined;
    actions[gait]?.setEffectiveWeight(gait === 'idle' ? 1 : 0);
  }
  return { mixer, actions, weights: { idle: 1, walk: 0, run: 0 } };
}

/**
 * Moves the avatar's body on by one frame of `frameSeconds`: blends toward the gait for `speed`
 * (at once when `snap`, e.g. after a jump) and moves the legs.
 */
export function animateMotion(
  motion: Motion,
  speed: number,
  frameSeconds: number,
  clock: Pick<PlayClock, 'playing' | 'rate'>,
  snap = false,
): void {
  setGait(
    motion,
    speed,
    snap ? 1 : 1 - Math.exp(-BLEND_RATE_PER_S * frameSeconds),
  );
  motion.mixer.update(legSeconds(frameSeconds, clock));
}

/**
 * How far the body's own motion moves on in a frame: real time while playing, never faster.
 * At x10 playback the avatar glides instead of sprinting frantically (and a treadmill floor doesn't strobe).
 */
export function legSeconds(
  frameSeconds: number,
  clock: Pick<PlayClock, 'playing' | 'rate'>,
): number {
  return clock.playing ? frameSeconds * Math.min(clock.rate, 1) : 0;
}

/** Blends toward standing, walking or running for this speed, and matches leg speed to it. */
function setGait(motion: Motion, speed: number, blend: number): void {
  const target: Gait =
    speed < STAND_MAX_SPEED ? 'idle' : speed < WALK_MAX_SPEED ? 'walk' : 'run';
  for (const gait of GAITS) {
    motion.weights[gait] +=
      ((gait === target ? 1 : 0) - motion.weights[gait]) * blend;
    motion.actions[gait]?.setEffectiveWeight(motion.weights[gait]);
  }
  motion.actions.walk?.setEffectiveTimeScale(
    legTimeScale(speed / WALK_CLIP_SPEED),
  );
  motion.actions.run?.setEffectiveTimeScale(
    legTimeScale(speed / RUN_CLIP_SPEED),
  );
}

function legTimeScale(ratio: number): number {
  return Math.min(Math.max(ratio, MIN_LEG_TIME_SCALE), MAX_LEG_TIME_SCALE);
}

/** Speed (m/s) between the two samples around `seconds`. 0 once the run is over, so a finished runner stands. */
export function speedAt(
  run: RunPoint[],
  sections: RunSections,
  seconds: number,
): number {
  const last = run.length - 1;
  if (seconds >= last) return 0;
  const t = Math.max(seconds, 0);
  const i = Math.floor(t);
  // The position holds still in the last second of a stretch (see positionAt), so the legs stand still too.
  if (sections.end[i] === i) return 0;
  return run[i].speed + (run[i + 1].speed - run[i].speed) * (t - i);
}

export function runSections(run: RunPoint[]): RunSections {
  const start: number[] = [];
  for (let i = 0; i < run.length; i++) {
    const breaks =
      i === 0 ||
      run[i].breakBefore === true ||
      (run[i].gap === true) !== (run[i - 1].gap === true);
    start.push(breaks ? i : start[i - 1]);
  }
  const end = new Array<number>(run.length);
  for (let i = run.length - 1; i >= 0; i--) {
    end[i] = i === run.length - 1 || start[i + 1] === i + 1 ? i : end[i + 1];
  }
  return { start, end };
}

/** True during a gap second (no GPS), when the avatar is not shown. */
export function isHiddenAt(run: RunPoint[], seconds: number): boolean {
  const i = Math.min(Math.max(Math.floor(seconds), 0), run.length - 1);
  return run[i].gap === true;
}

/** First second of the stretch shown at `seconds`, or -1 while the avatar is hidden in a gap. */
export function frameStretch(
  run: RunPoint[],
  sections: RunSections,
  seconds: number,
): number {
  if (isHiddenAt(run, seconds)) return -1;
  return sections.start[
    Math.min(Math.max(Math.floor(seconds), 0), run.length - 1)
  ];
}

/** Position between the two samples around `seconds`, written into `out`. Holds still at the end of a stretch. */
export function positionAt(
  points: THREE.Vector3[],
  sections: RunSections,
  seconds: number,
  out: THREE.Vector3,
): THREE.Vector3 {
  const last = points.length - 1;
  const t = Math.min(Math.max(seconds, 0), last);
  const i = Math.floor(t);
  if (i >= last || sections.end[i] === i) return out.copy(points[i]);
  return out.lerpVectors(points[i], points[i + 1], t - i);
}

/**
 * Slot time (index into the run) for a playback time. normalizeGpx keeps the last point, recorded at
 * `durationSeconds`, in slot ceil(durationSeconds); the last part-second is stretched to reach that slot,
 * so the end of playback lands on the last point. Runs that end on a whole second are unchanged.
 */
export function sampleSeconds(
  seconds: number,
  durationSeconds: number,
): number {
  const lastWhole = Math.ceil(durationSeconds) - 1;
  if (seconds <= lastWhole) return seconds;
  return lastWhole + (seconds - lastWhole) / (durationSeconds - lastWhole);
}

/** Where the avatar stands at `seconds` as [lng, lat], by the same rule as positionAt; for a camera to follow it. */
export function lngLatAt(
  run: RunPoint[],
  sections: RunSections,
  seconds: number,
): [number, number] {
  const last = run.length - 1;
  const t = Math.min(Math.max(seconds, 0), last);
  const i = Math.floor(t);
  const here = run[i];
  if (i >= last || sections.end[i] === i) return [here.lng, here.lat];
  const next = run[i + 1];
  const f = t - i;
  return [
    here.lng + (next.lng - here.lng) * f,
    here.lat + (next.lat - here.lat) * f,
  ];
}

/**
 * Body rotation (Three.js Y angle) for the running direction around `seconds`.
 * The model faces +Z; in the scene +X is east and +Z is south, so the angle is atan2(east, south).
 */
export function headingAt(
  points: THREE.Vector3[],
  sections: RunSections,
  seconds: number,
  fallback: number,
): number {
  // Look only inside this stretch: across a break the "direction" would point at the jump.
  const i = Math.min(Math.max(Math.floor(seconds), 0), points.length - 1);
  const behind = positionAt(
    points,
    sections,
    Math.max(seconds - HEADING_WINDOW_S, sections.start[i]),
    new THREE.Vector3(),
  );
  const ahead = positionAt(
    points,
    sections,
    Math.min(seconds + HEADING_WINDOW_S, sections.end[i]),
    new THREE.Vector3(),
  );
  const dx = ahead.x - behind.x;
  const dz = ahead.z - behind.z;
  if (Math.hypot(dx, dz) < MIN_HEADING_MOVE_M) return fallback;
  return Math.atan2(dx, dz);
}

/**
 * Direction of the first real move in the stretch that begins at `start`, so an avatar standing there
 * already faces the way it will run. A stretch with no move gets 0, the same for every run.
 */
function firstHeading(
  points: THREE.Vector3[],
  sections: RunSections,
  start: number,
): number {
  for (let second = start; second <= sections.end[start]; second++) {
    const heading = headingAt(points, sections, second, Number.NaN);
    if (!Number.isNaN(heading)) return heading;
  }
  return 0;
}

/**
 * Direction for every second; while standing, the direction carries over from the last move in the
 * same stretch. A new stretch starts from its own first move, never from the direction before a break.
 */
export function headingPerSecond(
  points: THREE.Vector3[],
  sections: RunSections,
): number[] {
  const headings: number[] = [];
  let previous = 0;
  for (let second = 0; second < points.length; second++) {
    if (sections.start[second] === second) {
      previous = firstHeading(points, sections, second);
    }
    previous = headingAt(points, sections, second, previous);
    headings.push(previous);
  }
  return headings;
}

/** Moves an angle part of the way toward a target, along the shorter way round. */
function turnToward(current: number, target: number, amount: number): number {
  const diff = Math.atan2(
    Math.sin(target - current),
    Math.cos(target - current),
  );
  return current + diff * amount;
}

/**
 * Finds an animation by name, ignoring case and the armature prefix
 * (models name them "Idle", "idle", "CharacterArmature|Idle", ...).
 */
function findClip(
  clips: THREE.AnimationClip[],
  name: string,
): THREE.AnimationClip | undefined {
  return clips.find(
    (clip) => clip.name.toLowerCase().replace(/^.*\|/, '') === name,
  );
}
