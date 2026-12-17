import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import {
  compareArrivalTime,
  compareDistanceAtTime,
} from '../../align/compareRuns';
import { normalizeGpx } from '../../align/normalizeGpx';
import { dressKenney, kenneyCharacterUrl } from '../../outfit/kenneyOutfit';
import { PlayClock } from '../../twin/playClock';
import {
  animateMotion,
  createMotion,
  frameStretch,
  isHiddenAt,
  legSeconds,
  runSections,
  sampleSeconds,
  speedAt,
  STAND_MAX_SPEED,
  type Motion,
  type RunSections,
} from '../../twin/twinLayer';
import type { RunPoint } from '../../types';
import { createPlayBar } from '../today/playBar';
import {
  formatClock,
  formatDay,
  formatDuration,
  type UploadedRecord,
} from '../upload/records';
import './compare.css';

/** Pane colours in order: the base (newest) record first. Same order as the Figma P2 mock-ups. */
const COLOURS = ['#ff7a45', '#4a9cf0', '#b07cf0', '#f2c14a'];
/** Shown where there is no value: no pace while standing, no difference across a GPS gap or after an end. */
const NO_VALUE = '—';
const SAME = '같음';
const START_RATE = 10;
/** Card numbers refresh this often while playing; avatars move every frame. */
const REFRESH_MS = 250;
/** ponytail: one model for everyone until the team picks the comparison model; only the shirt takes the pane colour. */
const MODEL = kenneyCharacterUrl('male-f');
/** Avatars are scaled to this height (metres), so the camera framing doesn't depend on the model. */
const AVATAR_HEIGHT = 1.7;
/** Floor stripes this far apart (metres) slide back as the runner moves, so speed shows while running in place. */
const STRIPE_M = 1;

type PaneState = 'run' | 'gap' | 'done';

interface Pane {
  element: HTMLElement;
  run: RunPoint[];
  sections: RunSections;
  durationSeconds: number;
  totalMetres: number;
  colour: string;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  stripes: THREE.Object3D;
  /** Metres the floor has slid, at leg speed (see drawPane). */
  slid: number;
  /** Set once the model has loaded. */
  avatar?: THREE.Object3D;
  motion?: Motion;
  /** frameStretch of the last frame; a change means the avatar came back from a gap or jumped. */
  stretch: number;
}

export interface CompareScreen {
  element: HTMLElement;
  clock: PlayClock;
  /** Stops playback, frees the 3D views, removes the screen, then calls onClose. */
  close(): void;
}

/**
 * "날짜별 비교": one pane per record, side by side (Figma P2 "나눠진 화면"). The newest record is the base.
 * Each pane's avatar runs in place at that record's speed, all on one clock.
 * Opens on top of `root` and leaves what is under it alone, like 오늘 기록.
 */
export function openCompareScreen(
  root: HTMLElement,
  records: UploadedRecord[],
  onClose?: () => void,
): CompareScreen {
  const newestFirst = [...records].sort((a, b) => b.startMs - a.startMs);
  const runs = newestFirst.map((record) =>
    normalizeGpx({ name: null, segments: record.segments }),
  );
  const longest = Math.max(...runs.map((run) => run.durationSeconds));

  const element = document.createElement('section');
  element.className = 'compare-screen';
  element.setAttribute('aria-label', '날짜별 비교');
  element.innerHTML = `
    <header class="td-top">
      <div class="td-card td-title">
        <b>Sorpasso</b>
        <span>기록 ${records.length}개 비교</span>
      </div>
      <button type="button" class="td-btn td-back">기록 고르기</button>
    </header>
    <div class="cp-panes" style="--count: ${records.length}"></div>
  `;
  const panesBox = element.querySelector<HTMLElement>('.cp-panes')!;
  const panes = newestFirst.map((record, i) =>
    createPane(
      record,
      runs[i].samples,
      runs[i].durationSeconds,
      i === 0,
      COLOURS[i % COLOURS.length],
    ),
  );
  panesBox.append(...panes.map((pane) => pane.element));

  const clock = new PlayClock(longest);
  clock.setRate(START_RATE);
  const bar = createPlayBar(clock, longest);
  element.append(bar.element);

  // Like a dialog: what is behind can't be reached by keyboard, and focus goes back when it closes.
  const opener =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const behind = [...root.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  for (const child of behind) child.inert = true;
  root.append(element);

  // Canvases follow their pane's size (it changes with the window and on phones with rotation).
  const resizer = new ResizeObserver(() => {
    for (const pane of panes) fitCanvas(pane);
  });
  for (const pane of panes) resizer.observe(pane.element);

  let closed = false;
  new GLTFLoader().loadAsync(MODEL).then(
    (gltf) => {
      if (!closed) for (const pane of panes) addAvatar(pane, gltf);
    },
    (error: unknown) => console.error('분신 모델을 불러오지 못했어요.', error),
  );

  function refresh(): void {
    bar.refresh();
    const seconds = clock.now();
    for (const pane of panes) refreshCard(pane, panes[0], seconds);
  }
  refresh();
  const timer = setInterval(refresh, REFRESH_MS);
  const stopListening = clock.onChange(refresh);

  // ponytail: draws every frame while open, even when paused; skip unchanged frames if phones run hot.
  let lastFrameMs = performance.now();
  let frame = requestAnimationFrame(function draw(nowMs) {
    const frameSeconds = Math.min((nowMs - lastFrameMs) / 1000, 0.1);
    lastFrameMs = nowMs;
    const seconds = clock.now();
    for (const pane of panes) drawPane(pane, seconds, frameSeconds, clock);
    frame = requestAnimationFrame(draw);
  });
  bar.playButton.focus();

  function close(): void {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    clearInterval(timer);
    stopListening();
    resizer.disconnect();
    clock.pause();
    for (const pane of panes) disposePane(pane);
    element.remove();
    for (const child of behind) child.inert = false;
    opener?.focus();
    onClose?.();
  }
  element
    .querySelector<HTMLButtonElement>('.td-back')!
    .addEventListener('click', close);

  return { element, clock, close };
}

function createPane(
  record: UploadedRecord,
  run: RunPoint[],
  durationSeconds: number,
  base: boolean,
  colour: string,
): Pane {
  const totalMetres = run[run.length - 1].distance;
  const element = document.createElement('section');
  element.className = 'cp-pane';
  element.style.setProperty('--c', colour);
  element.innerHTML = `
    <div class="td-card cp-card">
      <h3><b>${formatDay(record.startMs)} ${formatClock(record.startMs)}</b>${base ? ' <span class="cp-base">기준</span>' : ''}</h3>
      <dl>
        <div><dt>지금 거리</dt><dd class="cp-now"></dd></div>
        <div><dt>지금 페이스</dt><dd class="cp-pace"></dd></div>
        <div><dt>기준과 차이</dt><dd class="cp-diff">${base ? '기준' : NO_VALUE}</dd></div>
        <div><dt>그날 전체</dt><dd>${km(totalMetres)} km · ${formatDuration(durationSeconds * 1000)}</dd></div>
      </dl>
    </div>
    <p class="cp-tag"></p>
    <div class="cp-progress">
      <span class="cp-progress-text"></span><span class="cp-pct"></span>
      <div class="cp-track"><div class="cp-fill"></div></div>
    </div>
  `;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.className = 'cp-canvas';
  element.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(-1, 3, 2);
  scene.add(sun);
  // Side view: the runner faces right (+x) and the camera looks from the front of the "treadmill".
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 1.3, 8.5);
  camera.lookAt(0, 1.2, 0);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 4),
    new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.25,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const stripePoints: THREE.Vector3[] = [];
  for (let x = -20; x <= 20; x += STRIPE_M) {
    stripePoints.push(new THREE.Vector3(x, 0.005, -2));
    stripePoints.push(new THREE.Vector3(x + 0.6, 0.005, 2));
  }
  const stripes = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(stripePoints),
    new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.12,
    }),
  );
  scene.add(stripes);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.55, 48),
    new THREE.MeshBasicMaterial({ color: colour }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.01;
  scene.add(ring);

  return {
    element,
    run,
    sections: runSections(run),
    durationSeconds,
    totalMetres,
    colour,
    renderer,
    scene,
    camera,
    stripes,
    slid: 0,
    stretch: -1,
  };
}

function addAvatar(pane: Pane, gltf: GLTF): void {
  const avatar = SkeletonUtils.clone(gltf.scene);
  dressKenney(avatar, {
    top: pane.colour,
    bottom: '#23262c',
    shoes: '#f4f4f4',
  });
  const height =
    new THREE.Box3().setFromObject(avatar).getSize(new THREE.Vector3()).y || 1;
  avatar.scale.setScalar(AVATAR_HEIGHT / height);
  // Kenney characters face +z (toward the camera, as twinLayer's headingAt assumes); turn them to run toward the right.
  avatar.rotation.y = Math.PI / 2;
  avatar.traverse((node) => {
    // Skinned meshes move away from their bind-pose bounds, so culling would wrongly hide them.
    node.frustumCulled = false;
  });
  pane.scene.add(avatar);
  pane.avatar = avatar;
  pane.motion = createMotion(avatar, gltf.animations);
}

function fitCanvas(pane: Pane): void {
  const { clientWidth: width, clientHeight: height } = pane.element;
  if (width === 0 || height === 0) return;
  pane.renderer.setSize(width, height, false);
  pane.camera.aspect = width / height;
  pane.camera.updateProjectionMatrix();
}

function drawPane(
  pane: Pane,
  seconds: number,
  frameSeconds: number,
  clock: PlayClock,
): void {
  const slot = sampleSeconds(seconds, pane.durationSeconds);
  const stretch = frameStretch(pane.run, pane.sections, slot);
  const jumped = stretch !== pane.stretch;
  pane.stretch = stretch;
  const speed = speedAt(pane.run, pane.sections, slot);
  // The floor slides at the speed the legs move, not the playback speed: stripes 1 m apart that jump
  // half a metre or more a frame (x10 and up) look still or backwards.
  pane.slid = (pane.slid + speed * legSeconds(frameSeconds, clock)) % STRIPE_M;
  pane.stripes.position.x = -pane.slid;
  if (pane.avatar && pane.motion) {
    pane.avatar.visible = stretch >= 0;
    animateMotion(pane.motion, speed, frameSeconds, clock, jumped);
  }
  pane.renderer.render(pane.scene, pane.camera);
}

function refreshCard(pane: Pane, base: Pane, seconds: number): void {
  const slot = sampleSeconds(seconds, pane.durationSeconds);
  const state: PaneState = isHiddenAt(pane.run, slot)
    ? 'gap'
    : seconds >= pane.durationSeconds
      ? 'done'
      : 'run';
  pane.element.dataset.state = state;
  // The last sample sits at durationSeconds, which can fall inside a second: once ended, show the whole run.
  const moved = state === 'done' ? pane.totalMetres : movedAt(pane, seconds);
  const speed = speedAt(pane.run, pane.sections, slot);
  const element = pane.element;
  if (pane !== base) {
    element.querySelector('.cp-diff')!.textContent = difference(
      base,
      pane,
      seconds,
    );
  }
  element.querySelector('.cp-now')!.textContent = `${km(moved)} km`;
  element.querySelector('.cp-pace')!.textContent =
    state === 'run' && speed >= STAND_MAX_SPEED
      ? `${formatDuration((1000 / speed) * 1000)} /km`
      : NO_VALUE;
  const tag = element.querySelector<HTMLElement>('.cp-tag')!;
  tag.textContent =
    state === 'gap' ? 'GPS 끊김' : state === 'done' ? '기록 끝' : '';
  tag.hidden = tag.textContent === '';
  const share =
    state === 'done' ? 1 : pane.totalMetres > 0 ? moved / pane.totalMetres : 0;
  element.querySelector('.cp-progress-text')!.textContent =
    `${km(moved)} / ${km(pane.totalMetres)} km`;
  element.querySelector('.cp-pct')!.textContent = `${Math.round(share * 100)}%`;
  element.querySelector<HTMLElement>('.cp-fill')!.style.width =
    `${share * 100}%`;
}

function disposePane(pane: Pane): void {
  pane.scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh || node instanceof THREE.LineSegments))
      return;
    node.geometry.dispose();
    for (const material of [node.material].flat()) {
      (material as THREE.MeshStandardMaterial).map?.dispose();
      material.dispose();
    }
  });
  pane.renderer.dispose();
  // Browsers keep only about 16 WebGL contexts; give these back now instead of waiting for garbage collection.
  pane.renderer.forceContextLoss();
}

/**
 * "40m 앞 · 8초 빠름" against the base, from 김재환's comparison functions (#25): metres at the same playback
 * time, and seconds to reach the distance both have run so far. — once either record has ended.
 */
function difference(base: Pane, pane: Pane, seconds: number): string {
  if (seconds >= Math.min(base.durationSeconds, pane.durationSeconds))
    return NO_VALUE;
  const baseRun = { durationSeconds: base.durationSeconds, samples: base.run };
  const run = { durationSeconds: pane.durationSeconds, samples: pane.run };
  const shared = Math.min(movedAt(base, seconds), movedAt(pane, seconds));
  const metres = signed(
    compareDistanceAtTime(baseRun, run, seconds),
    'm 앞',
    'm 뒤',
  );
  const time = signed(
    compareArrivalTime(baseRun, run, shared),
    '초 느림',
    '초 빠름',
  );
  // Only — and 같음 can match; say them once.
  return metres === time ? metres : `${metres} · ${time}`;
}

/** A whole number with the word for its sign; 0 is 같음 and null (not comparable) is —. */
function signed(
  value: number | null,
  positive: string,
  negative: string,
): string {
  if (value === null) return NO_VALUE;
  const whole = Math.round(value);
  if (whole === 0) return SAME;
  return whole > 0 ? `${whole}${positive}` : `${-whole}${negative}`;
}

/** Metres a pane's run has covered at playback time `seconds`, the way its avatar moves. */
function movedAt(pane: Pane, seconds: number): number {
  return distanceAt(
    pane.run,
    pane.sections,
    sampleSeconds(seconds, pane.durationSeconds),
  );
}

/** Metres covered at `seconds`, sliding between samples inside a stretch and holding at its end, like the avatar. */
function distanceAt(
  run: RunPoint[],
  sections: RunSections,
  seconds: number,
): number {
  const last = run.length - 1;
  const t = Math.min(Math.max(seconds, 0), last);
  const i = Math.floor(t);
  if (i >= last || sections.end[i] === i) return run[i].distance;
  return run[i].distance + (run[i + 1].distance - run[i].distance) * (t - i);
}

const km = (metres: number): string => (metres / 1000).toFixed(2);
