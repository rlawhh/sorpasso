import * as THREE from 'three';
import { dressKenney } from '../../outfit/kenneyOutfit';
import { loadMini } from '../../twin/miniRunner';
import { loadRunner, type HumanRunner, type Runner } from '../../twin/runner';
import { LANE_M } from '../stadium';
import type { PersonLook, TwinLook } from './looks';

/** Who stands there: my human twin or my battle character, in the clothes it has on. */
export type Dressed =
  | { kind: 'person'; look: PersonLook }
  | { kind: 'game'; look: Required<TwinLook> };

/** The floor is the page itself: only lines on it, which fade into the page where they are far. */
const PAPER = '#ffffff';
const LINES = '#b4c0c6';
/** Metres between two marks across the lane, and how far the lines go. */
const MARK_M = 2;
const FLOOR_M = 60;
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
/** It opens on the face and one side: the runner goes along x, the camera stands this far round from there. */
const FIRST_TURN = 50 * DEGREES;
const TURN_PER_KEY = 15 * DEGREES;
/** Dragging across this many pixels goes once around. */
const PIXELS_PER_TURN = 900;
/** A tab that was in the background must not jump ahead when it comes back. */
const LONGEST_FRAME_S = 0.05;

/** The lane my twin runs in, as fine lines, marks across it that pass by, and the shadow on the page. */
function createFloor() {
  const root = new THREE.Group();
  const marks = new THREE.Group();
  const ink = new THREE.MeshBasicMaterial({ color: LINES, toneMapped: false });
  const dark = new THREE.ShadowMaterial({ opacity: 0.2 });
  const lay = (
    into: THREE.Group,
    [long, across]: [number, number],
    material: THREE.Material,
    [x, y, z]: [number, number, number],
  ) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(long, across),
      material,
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    into.add(mesh);
    return mesh;
  };
  for (const side of [-1.5, -0.5, 0.5, 1.5])
    lay(root, [FLOOR_M, 0.02], ink, [0, 0, side * LANE_M]);
  for (let x = -FLOOR_M / 2; x <= FLOOR_M / 2; x += MARK_M)
    lay(marks, [0.02, 0.24], ink, [x, 0, -0.5 * LANE_M + 0.12]);
  lay(root, [30, 30], dark, [0, 0.004, 0]).receiveShadow = true;
  root.add(marks);
  return {
    root,
    pass: (metres: number) => (marks.position.x = -(metres % MARK_M)),
    dispose() {
      root.traverse((node) => {
        if (node instanceof THREE.Mesh) node.geometry.dispose();
      });
      ink.dispose();
      dark.dispose();
    },
  };
}

/**
 * My twin running on the spot, large, on the page itself: no place around it, so nothing stands between it and the
 * colours beside it. It can be turned by dragging or with the arrow keys: it is the camera that goes around, so the runner always runs the way the track does. The 3D picture is only
 * kept while `box` is in sight. Colours change on the figure that stands there; only another figure is loaded, and
 * the one before stays until it has come.
 */
export function showTwin(
  box: HTMLElement,
  first: Dressed,
): { show(next: Dressed): void } {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    box.prepend(canvas);

    const stage = new THREE.Scene();
    stage.fog = new THREE.Fog(PAPER, AWAY_M, AWAY_M + 9);
    const sun = new THREE.DirectionalLight('#fffaf2', 3.2);
    sun.position.set(-3, 9, 4);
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
    const front = new THREE.DirectionalLight('#ffffff', 1.9);
    const ground = createFloor();
    stage.add(new THREE.HemisphereLight('#f2f7fb', '#aab3b8', 2.3), sun, front);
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
