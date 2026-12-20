import * as THREE from 'three';
import { dressKenney } from '../../outfit/kenneyOutfit';
import { loadMini } from '../../twin/miniRunner';
import { loadRunner, type HumanRunner, type Runner } from '../../twin/runner';
import { createGround, LIGHTS, skyline } from '../stadium';
import type { PersonLook, TwinLook } from './looks';

/** Who stands there: my human twin or my battle character, in the clothes it has on. */
export type Dressed =
  | { kind: 'person'; look: PersonLook }
  | { kind: 'game'; look: Required<TwinLook> };

const LIGHT = LIGHTS.noon;
/** Jogging steps in pairs per second, and how far a pair of steps goes: the ground must pass as fast as the legs say. */
const STRIDES_PER_SECOND = 1.36;
const METRES_PER_STRIDE = 2.1;
/** The character is drawn nearly as tall as the person, so both fill the same picture. */
const GAME_TALL_M = 1.5;
/** The camera: how far off it stands, its height, the height it looks at (metres), and its angle of view. */
const AWAY_M = 5.8;
const EYE_M = 0.8;
const LOOK_M = 0.95;
const DEGREES = Math.PI / 180;
const HALF_VIEW = Math.tan((21 / 2) * DEGREES);
/** It opens on the face and one side: the runner goes along x, the camera stands this far round from there. */
const FIRST_TURN = 50 * DEGREES;
const TURN_PER_KEY = 15 * DEGREES;
/** Dragging across this many pixels goes once around. */
const PIXELS_PER_TURN = 900;
/** The picture of the trees and lamps repeats after this many pixels (stadium.ts). */
const SKYLINE_PX = 1600;
/** A tab that was in the background must not jump ahead when it comes back. */
const LONGEST_FRAME_S = 0.05;

/**
 * My twin in the app's stadium at noon, running on the spot, large. It can be turned by dragging or with the arrow
 * keys: it is the camera that goes around, so the runner always runs the way the track does. The 3D picture is only
 * kept while `box` is in sight. Colours change on the figure that stands there; only another figure is loaded, and
 * the one before stays until it has come.
 */
export function showTwin(
  box: HTMLElement,
  first: Dressed,
): { show(next: Dressed): void } {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sky = document.createElement('div');
  sky.className = 'twin-sky';
  sky.setAttribute('aria-hidden', 'true');
  sky.innerHTML = '<i></i><i></i>';
  sky.style.background = LIGHT.sky;
  const far = [...sky.children] as HTMLElement[];
  const { trees, lamps } = skyline(LIGHT);
  far[0].style.backgroundImage = lamps;
  far[1].style.backgroundImage = trees;
  // Down to where the ground ends, and a little behind it: the camera looks up by a little.
  sky.style.height = `calc(${(0.5 + (LOOK_M - EYE_M) / AWAY_M / HALF_VIEW / 2) * 100}% + 6px)`;
  box.prepend(sky);

  let dressed = first;
  let turn = FIRST_TURN;
  let strides = 0.35;
  let scene: ReturnType<typeof createScene> | null = null;

  function createScene() {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
    });
    renderer.setClearColor(0, 0);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // The one that changes colours least: what was picked has to be recognised on the twin.
    renderer.toneMapping = THREE.NeutralToneMapping;
    sky.after(canvas);

    const stage = new THREE.Scene();
    stage.fog = new THREE.Fog(LIGHT.haze, 30, 420);
    const [above, below, air] = LIGHT.air;
    const sun = new THREE.DirectionalLight(LIGHT.sun[0], LIGHT.sun[1]);
    sun.position.set(...LIGHT.sun[2]);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 3;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, {
      left: -3,
      right: 3,
      top: 3,
      bottom: -3,
      near: 0.5,
      far: 20,
    });
    // This one goes around with the camera, so no side of the twin is dark.
    const front = new THREE.DirectionalLight(LIGHT.front[0], 2.2);
    const ground = createGround(5);
    ground.light(LIGHT);
    stage.add(new THREE.HemisphereLight(above, below, air), sun, front);
    stage.add(ground.root);
    const camera = new THREE.PerspectiveCamera(21, 1, 0.1, 400);

    let figure: Runner | null = null;
    /** Who `figure` is; its clothes are not part of that. */
    let who = '';
    let asked = '';
    let closed = false;
    let frame = 0;
    let last = performance.now();

    function dress(): void {
      if (!figure) return;
      const { kind, look } = dressed;
      if (kind === 'person') (figure as HumanRunner).wear(look);
      else dressKenney(figure.root, { ...look, top: look.shirt });
    }
    async function show(): Promise<void> {
      const { kind, look } = dressed;
      const wanted = kind === 'person' ? kind : look.character;
      asked = wanted;
      if (wanted === who) {
        dress();
        if (still) draw();
        return;
      }
      let next: Runner;
      try {
        next = await (kind === 'person'
          ? loadRunner(look)
          : loadMini({ ...look, tall: GAME_TALL_M }));
      } catch (error) {
        // Everything can still be picked and exported without the picture.
        console.error(error);
        if (!figure)
          box.querySelector('.vs-wait')!.textContent =
            '분신을 불러오지 못했어요. 색은 고를 수 있어요.';
        return;
      }
      // Someone else was picked while this one was on its way, or the same one came twice.
      if (closed || asked !== wanted || who === wanted) return next.dispose();
      if (figure) {
        figure.root.removeFromParent();
        figure.dispose();
      }
      figure = next;
      who = wanted;
      next.root.rotation.y = Math.PI / 2;
      next.root.traverse((node) => {
        if (node instanceof THREE.Mesh)
          node.castShadow = node.receiveShadow = true;
      });
      stage.add(next.root);
      // Its clothes may have changed on the way.
      dress();
      box.classList.add('vs-ready');
      if (still) draw();
    }
    function draw(): void {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      camera.position.set(
        Math.cos(turn) * AWAY_M,
        EYE_M,
        Math.sin(turn) * AWAY_M,
      );
      camera.lookAt(0, LOOK_M, 0);
      front.position.copy(camera.position).setY(2.5);
      // The sky is a flat picture: it goes by as fast as the middle of it would, against the way the twin turns.
      const by = (-turn * height) / 2 / HALF_VIEW;
      const along = ((by % SKYLINE_PX) + SKYLINE_PX) % SKYLINE_PX;
      for (const layer of far)
        layer.style.transform = `translateX(${(along - SKYLINE_PX).toFixed(1)}px)`;
      figure?.pose(strides);
      ground.pass(strides * METRES_PER_STRIDE);
      renderer.render(stage, camera);
    }
    function resize(): void {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      draw();
    }
    const tick = (now: number): void => {
      strides +=
        Math.min(Math.max(now - last, 0) / 1000, LONGEST_FRAME_S) *
        STRIDES_PER_SECOND;
      last = now;
      draw();
      frame = requestAnimationFrame(tick);
    };
    const size = new ResizeObserver(resize);
    size.observe(canvas);
    resize();
    if (!still) frame = requestAnimationFrame(tick);
    void show();
    return {
      show: () => void show(),
      draw,
      close() {
        closed = true;
        cancelAnimationFrame(frame);
        size.disconnect();
        figure?.dispose();
        ground.dispose();
        renderer.dispose();
        // A browser keeps only so many 3D pictures alive.
        renderer.forceContextLoss();
        canvas.remove();
        box.classList.remove('vs-ready');
      },
    };
  }

  const sayTurn = () => {
    const round =
      ((Math.round((turn - FIRST_TURN) / DEGREES) % 360) + 360) % 360;
    box.setAttribute('aria-valuenow', String(round));
    box.setAttribute('aria-valuetext', `${round}도 돌림`);
    if (still) scene?.draw();
  };
  sayTurn();
  let held: number | null = null;
  box.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    held = event.clientX;
    box.setPointerCapture(event.pointerId);
  });
  box.addEventListener('pointermove', ({ clientX }) => {
    if (held === null) return;
    turn += ((clientX - held) / PIXELS_PER_TURN) * Math.PI * 2;
    held = clientX;
    sayTurn();
  });
  for (const end of ['pointerup', 'pointercancel'])
    box.addEventListener(end, () => (held = null));
  box.addEventListener('keydown', (event) => {
    const way = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!way) return;
    event.preventDefault();
    turn += way * TURN_PER_KEY;
    sayTurn();
  });

  new IntersectionObserver((seen) => {
    const inSight = seen[seen.length - 1].isIntersecting;
    if (inSight && !scene) {
      try {
        scene = createScene();
      } catch (error) {
        console.error(error);
        box.querySelector('.vs-wait')!.textContent =
          '이 브라우저에서는 3D 분신을 볼 수 없어요. 색은 고를 수 있어요.';
      }
    } else if (!inSight) {
      scene?.close();
      scene = null;
    }
  }).observe(box);
  return {
    show(next) {
      dressed = next;
      scene?.show();
    },
  };
}
