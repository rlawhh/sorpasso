import type { Map as MapLibreMap } from 'maplibre-gl';
import './style.css';
import { createRouteMap, type LngLat } from './map/routeMap';
import { splitAtGaps, type UploadedRecord } from './ui/upload/records';
import { openTodayScreen } from './ui/today/todayScreen';
import { createUploadPanel } from './ui/upload/uploadPanel';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('앱을 표시할 요소를 찾을 수 없습니다.');
}

app.innerHTML = `
  <main class="start-screen">
    <p class="eyebrow">Overtake My Past</p>
    <h1>Sorpasso</h1>
    <p class="description">과거의 나를 추월하다.</p>
    <p class="intro">러닝 기록을 함께 달리는 3D 분신으로 비교합니다.</p>
    <button type="button" class="start-button">내 기록 올리기</button>
  </main>
`;
app
  .querySelector('.start-button')
  ?.addEventListener('click', () => showUploadScreen(app));

function showUploadScreen(root: HTMLElement): void {
  const screen = document.createElement('div');
  screen.className = 'upload-screen';
  // A file dropped beside the panel would make the browser open it and lose the uploaded records.
  screen.addEventListener('dragover', (event) => event.preventDefault());
  screen.addEventListener('drop', (event) => event.preventDefault());
  const mapBox = document.createElement('div');
  mapBox.className = 'upload-map';
  const showBaseRoute = baseRouteMap(mapBox);
  const panel = createUploadPanel({
    onPickChange: showBaseRoute,
    onStart: (records) => {
      const note = panel.querySelector('.up-note')!;
      // ponytail: placeholder until the split-screen comparison exists; then hand the picked records to it.
      if (records.length > 1) {
        note.textContent = '비교 화면은 다음 작업에서 연결해요.';
      } else if (!hasLine(records[0])) {
        note.textContent = '점이 하나뿐인 기록은 지도에서 다시 달릴 수 없어요.';
      } else {
        openTodayScreen(root, records[0]);
      }
    },
  });
  screen.append(mapBox, panel);
  root.replaceChildren(screen);
}

/** True when the record has two points in a row to draw a line between (createRouteMap needs that). */
function hasLine(record: UploadedRecord): boolean {
  return splitAtGaps(record.segments).some((part) => part.length >= 2);
}

/** Draws the base record's route on the map behind the panel; a plain dark background when there is none. */
function baseRouteMap(
  container: HTMLElement,
): (base: UploadedRecord | null) => void {
  let map: MapLibreMap | null = null;
  let shownId: string | null = null;
  return (base) => {
    const id = base?.id ?? null;
    if (id === shownId) return;
    shownId = id;
    // ponytail: a new map per base change; keep one map and swap the route source if the reload flickers.
    map?.remove();
    map = null;
    if (!base) return;
    const route = splitAtGaps(base.segments).map((part) =>
      part.map((point): LngLat => [point.lng, point.lat]),
    );
    // A record of single points has no line to draw (createRouteMap would throw): keep the plain background.
    if (hasLine(base)) {
      map = createRouteMap(container, route);
    }
  };
}
