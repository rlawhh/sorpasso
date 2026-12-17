import type { Map } from 'maplibre-gl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { kenneyCharacterUrl } from '../src/outfit/kenneyOutfit';
import { PlayClock } from '../src/twin/playClock';
import { createTwinLayer } from '../src/twin/twinLayer';

const results: string[] = [];
let failed = 0;

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function equal<T>(actual: T, expected: T, what: string): void {
  assert(
    actual === expected,
    `${what}: expected ${String(expected)}, got ${String(actual)}`,
  );
}

async function test(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
    results.push(`PASS ${name}`);
  } catch (error) {
    failed++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

/** Just enough of a MapLibre map for the layer: its canvas and a repaint counter. */
function fakeMap() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) throw new Error('이 브라우저에서 WebGL2를 쓸 수 없어요.');
  let contextLostListeners = 0;
  const add = canvas.addEventListener.bind(canvas);
  const remove = canvas.removeEventListener.bind(canvas);
  canvas.addEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (type === 'webglcontextlost') contextLostListeners++;
    add(type, listener, options);
  };
  canvas.removeEventListener = (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) => {
    if (type === 'webglcontextlost') contextLostListeners--;
    remove(type, listener, options);
  };
  const map = {
    repaints: 0,
    getCanvas: () => canvas,
    getZoom: () => 15,
    triggerRepaint() {
      map.repaints++;
    },
  };
  return {
    map,
    gl,
    asMap: map as unknown as Map,
    listeners: () => contextLostListeners,
  };
}

/** Two made-up seconds at 0,0. Not anyone's real run. */
const options = () => ({
  id: 'twins',
  modelUrl: kenneyCharacterUrl('male-a'),
  runs: [
    {
      durationSeconds: 1,
      samples: [
        { lng: 0, lat: 0, speed: 0, distance: 0, elevation: null },
        { lng: 0, lat: 0, speed: 0, distance: 0, elevation: null },
      ],
    },
  ],
  clock: new PlayClock(1),
});

await test('removing the layer frees the renderer on the map canvas', async () => {
  // Phones re-add the layer on every style load, so listeners must not pile up.
  const { gl, asMap, listeners } = fakeMap();
  for (let i = 0; i < 2; i++) {
    const layer = createTwinLayer(options());
    layer.onAdd?.(asMap, gl);
    layer.onRemove?.(asMap, gl);
  }
  equal(listeners(), 0, 'webglcontextlost listeners left');
});

await test('a model that finishes loading after removal is not set up', async () => {
  const { map, gl, asMap } = fakeMap();
  const layer = createTwinLayer(options());
  layer.onAdd?.(asMap, gl);
  layer.onRemove?.(asMap, gl);
  const repaintsAtRemoval = map.repaints;
  // Load the same model here: the layer asked first, so its copy is ready by the time this one is.
  await new GLTFLoader().loadAsync(options().modelUrl);
  await new Promise((resolve) => setTimeout(resolve, 0));
  equal(map.repaints, repaintsAtRemoval, 'repaints asked after removal');
});

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
