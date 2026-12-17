import type { Map as MapLibreMap } from 'maplibre-gl';
import { normalizeGpx } from '../../align/normalizeGpx';
import { createRouteMap, type LngLat } from '../../map/routeMap';
import { dressKenney, kenneyCharacterUrl } from '../../outfit/kenneyOutfit';
import { PlayClock } from '../../twin/playClock';
import {
  addTwinLayer,
  lngLatAt,
  runSections,
  sampleSeconds,
} from '../../twin/twinLayer';
import {
  formatClock,
  formatDay,
  splitAtGaps,
  type UploadedRecord,
} from '../upload/records';
import { createPlayBar } from './playBar';
import './today.css';

/** Shown until the summary calculation (김재환, #21) is connected. */
const NOT_YET = '—';
const NOT_YET_TITLE = '요약 계산 준비 중';
const SUMMARY_LABELS = ['거리', '총 시간', '평균 페이스', '고도'];
const START_RATE = 10;
const TWIN_LAYER_ID = 'today-twin';
/** ponytail: one fixed outfit until the customize screen (on hold) lets the runner pick. */
const OUTFIT = { top: '#ff5a36', bottom: '#23262c', shoes: '#f4f4f4' };
/** How close the camera comes while following the avatar. */
const FOLLOW_ZOOM = 17;
/** Time and buttons refresh this often; the avatar itself moves every frame. */
const REFRESH_MS = 250;

export interface TodayScreen {
  element: HTMLElement;
  map: MapLibreMap;
  clock: PlayClock;
  /** Stops playback, removes the map and the screen, then calls onClose. */
  close(): void;
}

/**
 * "오늘 기록": one avatar replays one record on its route map (look P, Figma "20 오늘 기록 PC").
 * Opens on top of `root` and leaves what is under it alone, so the upload panel keeps its records.
 * The record needs at least two points in one part (createRouteMap throws otherwise).
 */
export function openTodayScreen(
  root: HTMLElement,
  record: UploadedRecord,
  onClose?: () => void,
): TodayScreen {
  const { durationSeconds, samples } = normalizeGpx({
    name: null,
    segments: record.segments,
  });

  const element = document.createElement('section');
  element.className = 'today-screen';
  element.setAttribute('aria-label', '오늘 기록');
  element.innerHTML = `
    <div class="td-map"></div>
    <div class="td-ui">
      <header class="td-top">
        <div class="td-card td-title">
          <b>Sorpasso</b>
          <span>${formatDay(record.startMs)} ${formatClock(record.startMs)}</span>
        </div>
        <button type="button" class="td-btn td-camera" aria-pressed="false">카메라: 따라가기</button>
        <button type="button" class="td-btn td-back">기록 고르기</button>
      </header>
      <section class="td-card td-summary">
        <h2>오늘 기록</h2>
        <dl>
          ${SUMMARY_LABELS.map(
            (label) =>
              `<div><dt>${label}</dt><dd title="${NOT_YET_TITLE}">${NOT_YET}</dd></div>`,
          ).join('')}
        </dl>
      </section>
    </div>
  `;
  // Like a dialog: what is behind can't be reached by keyboard while the screen is open,
  // and focus goes back to where it was (the "기록 보기" button) when it closes.
  const opener =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const behind = [...root.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  for (const child of behind) child.inert = true;
  // The map frames the route from its box size, so the box must be on the page first.
  root.append(element);

  const clock = new PlayClock(durationSeconds);
  clock.setRate(START_RATE);
  const bar = createPlayBar(clock, durationSeconds);
  element.querySelector('.td-ui')!.append(bar.element);
  const route = splitAtGaps(record.segments).map((part) =>
    part.map((point): LngLat => [point.lng, point.lat]),
  );
  const map = createRouteMap(element.querySelector('.td-map')!, route);
  map.on('load', () =>
    addTwinLayer(map, {
      id: TWIN_LAYER_ID,
      modelUrl: kenneyCharacterUrl('male-f'),
      runs: [{ durationSeconds, samples }],
      clock,
      dress: (avatar) => dressKenney(avatar, OUTFIT),
    }),
  );

  // Following: the camera stays on the avatar. Off: back to the whole route as createRouteMap framed it.
  const sections = runSections(samples);
  const wholeView = {
    center: map.getCenter(),
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
  };
  const cameraButton = element.querySelector<HTMLButtonElement>('.td-camera')!;
  let following = false;
  function followAvatar(): void {
    if (!following) return;
    const [lng, lat] = lngLatAt(
      samples,
      sections,
      sampleSeconds(clock.now(), durationSeconds),
    );
    const center = map.getCenter();
    // Moving the camera draws a frame, which calls this again: stop once it is there.
    if (center.lng === lng && center.lat === lat) return;
    map.jumpTo({ center: [lng, lat] });
  }
  function setFollowing(on: boolean): void {
    following = on;
    cameraButton.setAttribute('aria-pressed', String(on));
  }
  cameraButton.addEventListener('click', () => {
    setFollowing(!following);
    if (following) {
      map.jumpTo({ zoom: FOLLOW_ZOOM });
      followAvatar();
    } else {
      map.jumpTo(wholeView);
    }
  });
  // While playing, the avatar layer draws every frame; following each frame keeps the camera on it.
  map.on('render', followAvatar);
  const stopFollowingClock = clock.onChange(followAvatar);
  // Dragging the map means the runner wants to look around: let go, without flying back.
  map.on('dragstart', () => setFollowing(false));

  const timer = setInterval(bar.refresh, REFRESH_MS);
  bar.playButton.focus();

  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    stopFollowingClock();
    clock.pause();
    // Removing the layer first lets it free its renderer and models (see twinLayer onRemove).
    if (map.getLayer(TWIN_LAYER_ID)) map.removeLayer(TWIN_LAYER_ID);
    map.remove();
    element.remove();
    for (const child of behind) child.inert = false;
    opener?.focus();
    onClose?.();
  }
  element
    .querySelector<HTMLButtonElement>('.td-back')!
    .addEventListener('click', close);

  return { element, map, clock, close };
}
