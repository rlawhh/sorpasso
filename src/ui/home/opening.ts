import * as THREE from 'three';
import { loadRunner, type HumanRunner } from '../../twin/runner';
import { createGround, LIGHTS, type Hour } from '../stadium';
import type { PersonLook } from '../battle/looks';

/** Jogging steps in pairs per second, and how far a pair of steps goes: the ground must pass as fast as the legs say. */
const STRIDES_PER_SECOND = 1.36;
const METRES_PER_STRIDE = 2.1;
/** The two stand right of the middle by this share of the width: the rest is kept for the numbers. */
const ASIDE = 0.2;
/** A tab that was in the background must not jump ahead when it comes back. */
const LONGEST_FRAME_S = 0.05;
/** Seconds one hour takes to become the next. The sky behind fades as long (home.css). */
const TURN_S = 1.1;

export interface Opening {
  /** Runs on, or stands still where it is. */
  run(on: boolean): void;
  /** The hour it is, what my newest self wears, and whether a run before is there to be ahead of. */
  show(hour: Hour, look: PersonLook, withPast: boolean, atOnce: boolean): void;
  close(): void;
}

/**
 * The picture home opens with: a running track, the run that is shown in front and, when there is one, the run before
 * it behind. The sky and the trees are the page's own (home.css); this draws the ground and whoever is on it.
 */
export async function createOpening(
  canvas: HTMLCanvasElement,
  look: PersonLook,
): Promise<Opening> {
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
  const haze = new THREE.Fog('#ffffff', 14, 80);
  scene.fog = haze;
  const air = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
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
  const front = new THREE.DirectionalLight();
  front.position.set(7, 2.5, 5);
  const ground = createGround(5);
  scene.add(air, sun, front, ground.root);

  const camera = new THREE.PerspectiveCamera(27, 1, 0.1, 400);
  camera.position.set(3.3, 0.5, 5.6);
  camera.lookAt(0, 1.02, 0);

  const giveBack = () => {
    ground.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };
  let runners: HumanRunner[];
  try {
    runners = await Promise.all([
      loadRunner(look),
      loadRunner({ shirt: '#b4bfc7', past: true }),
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
  /** From which hour to which, and how far. */
  let from: Hour = 'morning';
  let to: Hour = 'morning';
  let turned = 1;
  const a = new THREE.Color();
  const mix = (one: string, other: string, share: number) =>
    a.set(one).lerp(new THREE.Color(other), share);
  const light = (): void => {
    // Slow at both ends, like the fade behind it.
    const t = turned * turned * (3 - 2 * turned);
    const [one, other] = [LIGHTS[from], LIGHTS[to]];
    const between = (x: number, y: number) => x + (y - x) * t;
    ground.light(one, other, t);
    haze.color.copy(mix(one.haze, other.haze, t));
    air.color.copy(mix(one.air[0], other.air[0], t));
    air.groundColor.copy(mix(one.air[1], other.air[1], t));
    air.intensity = between(one.air[2], other.air[2]);
    sun.color.copy(mix(one.sun[0], other.sun[0], t));
    sun.intensity = between(one.sun[1], other.sun[1]);
    sun.position.set(...one.sun[2]).lerp(new THREE.Vector3(...other.sun[2]), t);
    front.color.copy(mix(one.front[0], other.front[0], t));
    front.intensity = between(one.front[1], other.front[1]);
  };
  const draw = () => {
    runners.forEach(({ pose }, i) => pose(strides + i * 0.5));
    ground.pass(strides * METRES_PER_STRIDE);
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
  light();
  resize();
  const size = new ResizeObserver(resize);
  size.observe(canvas);

  let frame = 0;
  let last = 0;
  const tick = (now: number) => {
    const seconds = Math.min(Math.max(now - last, 0) / 1000, LONGEST_FRAME_S);
    last = now;
    strides += seconds * STRIDES_PER_SECOND;
    if (turned < 1) {
      turned = Math.min(turned + seconds / TURN_S, 1);
      light();
    }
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
    show(hour, wears, withPast, atOnce) {
      from = to;
      to = hour;
      turned = atOnce ? 1 : 0;
      if (atOnce) light();
      runners[0].wear(wears);
      runners[1].root.visible = withPast;
      if (!frame) {
        turned = 1;
        light();
        draw();
      }
    },
    close() {
      cancelAnimationFrame(frame);
      size.disconnect();
      for (const runner of runners) runner.dispose();
      giveBack();
    },
  };
}
