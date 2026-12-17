import { createRouteMap, type LngLat } from '../src/map/routeMap';
import { dressKenney, kenneyCharacterUrl } from '../src/outfit/kenneyOutfit';
import { PlayClock } from '../src/twin/playClock';
import { addTwinLayer } from '../src/twin/twinLayer';
import type { RunPoint } from '../src/types';

/** A made-up oval in Yeouido Park, Seoul. Not anyone's real run. */
function fakeLoop(): LngLat[] {
  const points: LngLat[] = [];
  for (let i = 0; i <= 72; i++) {
    const angle = (i / 72) * 2 * Math.PI;
    points.push([
      126.9245 + 0.0035 * Math.cos(angle),
      37.526 + 0.0025 * Math.sin(angle),
    ]);
  }
  return points;
}

/**
 * A made-up 1-second run along the route, in the common RunPoint format:
 * stand 3 s, run, walk a stretch from 40 %, stop 6 s, run faster to the end, then stand.
 * Also a made-up GPS gap at 1:00 (8 s unseen while still running) and a break at 2:30 (the data jumps 30 m on).
 */
function fakeRun(route: LngLat[]): RunPoint[] {
  const metresPerDegLat = 111_320;
  const metresPerDegLng =
    metresPerDegLat * Math.cos((route[0][1] * Math.PI) / 180);
  const cumulative = [0];
  for (let i = 1; i < route.length; i++) {
    const dx = (route[i][0] - route[i - 1][0]) * metresPerDegLng;
    const dy = (route[i][1] - route[i - 1][1]) * metresPerDegLat;
    cumulative.push(cumulative[i - 1] + Math.hypot(dx, dy));
  }
  const total = cumulative[cumulative.length - 1];
  const pointAt = (distance: number): LngLat => {
    let i = 1;
    while (i < cumulative.length - 1 && cumulative[i] < distance) i++;
    const t =
      (distance - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1] || 1);
    return [
      route[i - 1][0] + (route[i][0] - route[i - 1][0]) * t,
      route[i - 1][1] + (route[i][1] - route[i - 1][1]) * t,
    ];
  };

  const GAP_FROM_S = 60;
  const GAP_SECONDS = 8;
  const BREAK_AT_S = 150;
  const BREAK_JUMP_M = 30;
  const samples: RunPoint[] = [];
  let distance = 0;
  let walkStart = -1;
  for (let second = 0; distance < total; second++) {
    let speed = second < 3 ? 0 : 3.2;
    if (distance > total * 0.4) {
      if (walkStart < 0) walkStart = second;
      const sinceWalk = second - walkStart;
      speed = sinceWalk < 20 ? 1.3 : sinceWalk < 26 ? 0 : 3.6;
    }
    if (second >= GAP_FROM_S && second < GAP_FROM_S + GAP_SECONDS) {
      // Like the converter: hold the last seen spot with speed 0, while the runner moves on unseen.
      samples.push({ ...samples[GAP_FROM_S - 1], speed: 0, gap: true });
      distance += speed;
      continue;
    }
    if (second === BREAK_AT_S) distance += BREAK_JUMP_M;
    const [lng, lat] = pointAt(distance);
    samples.push(
      second === BREAK_AT_S
        ? { lng, lat, speed, distance, elevation: null, breakBefore: true }
        : { lng, lat, speed, distance, elevation: null },
    );
    distance += speed;
  }
  const [lng, lat] = route[route.length - 1];
  samples.push({ lng, lat, speed: 0, distance: total, elevation: null });
  return samples;
}

const route = fakeLoop();
const run = fakeRun(route);
const clock = new PlayClock(run.length - 1);
clock.setRate(10);
const map = createRouteMap(document.getElementById('map')!, [route]);
map.on('load', () =>
  addTwinLayer(map, {
    id: 'twins',
    modelUrl: kenneyCharacterUrl('male-f'),
    runs: [{ durationSeconds: run.length - 1, samples: run }],
    clock,
    dress: (avatar) =>
      dressKenney(avatar, {
        top: '#ff5a36',
        bottom: '#23262c',
        shoes: '#f4f4f4',
      }),
  }),
);

let renders = 0;
map.on('render', () => renders++);

const playButton = document.getElementById('play')!;
playButton.addEventListener('click', () =>
  clock.playing ? clock.pause() : clock.play(),
);
document
  .querySelectorAll<HTMLButtonElement>('[data-rate]')
  .forEach((button) =>
    button.addEventListener('click', () =>
      clock.setRate(Number(button.dataset.rate)),
    ),
  );

const timeLabel = document.getElementById('time')!;
const renderLabel = document.getElementById('renders')!;
setInterval(() => {
  const s = Math.floor(clock.now());
  timeLabel.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} / ${Math.floor((run.length - 1) / 60)}:${String((run.length - 1) % 60).padStart(2, '0')} · ×${clock.rate}`;
  playButton.textContent = clock.playing ? '일시정지' : '재생';
  renderLabel.textContent = `지도를 다시 그린 횟수: ${renders}`;
}, 200);
