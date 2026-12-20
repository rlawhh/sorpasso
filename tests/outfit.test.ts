import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import {
  dressKenney,
  KENNEY_ACCESSORIES,
  KENNEY_CHARACTERS,
  kenneyAccessoryUrl,
  kenneyCharacterUrl,
  wearAccessory,
  type KenneyCharacter,
  type Outfit,
  type OutfitPart,
} from '../src/outfit/kenneyOutfit';
import { readLook, readPerson, writePerson } from '../src/ui/battle/looks';
import { createTwinPanel } from '../src/ui/battle/twinExport';
import { readRun } from '../src/ui/course/run';

const results: string[] = [];
let failed = 0;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function test(
  name: string,
  run: () => void | Promise<void>,
): Promise<void> {
  try {
    await run();
    results.push(`PASS ${name}`);
  } catch (error) {
    failed++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

/** Pure colours, so each painted vertex can be read back as its part. */
const DEBUG: Outfit = { top: '#ff0000', bottom: '#0000ff', shoes: '#00ff00' };
/** Only arms reach this far from the middle of the body: sleeve ends, gloves and hands. */
const ARM_ENDS = 0.237;

/**
 * Colour swatches that must keep Kenney's colours, on the arms (gloves, wristbands, a dumbbell) and on the body
 * (belts, buckles, suspenders, backpacks, ties, necklaces). Found by eye in the picture below.
 */
const KEEP: Record<KenneyCharacter, { arm: number[]; torso: number[] }> = {
  'female-a': { arm: [8, 26], torso: [16] },
  'female-b': { arm: [], torso: [] },
  'female-c': { arm: [], torso: [31] },
  'female-d': { arm: [31], torso: [31] },
  'female-e': { arm: [8], torso: [16] },
  'female-f': { arm: [24], torso: [24, 25, 26] },
  'male-a': { arm: [], torso: [16] },
  'male-b': { arm: [], torso: [16] },
  'male-c': { arm: [27], torso: [24] },
  'male-d': { arm: [31], torso: [23, 31] },
  'male-e': { arm: [27], torso: [24] },
  'male-f': { arm: [18], torso: [25, 27] },
  'male-g': { arm: [16], torso: [16] },
};

const swatchOf = (u: number, v: number) =>
  Math.min(Math.floor(v * 4), 3) * 8 + (Math.min(Math.floor(u * 16), 15) >> 1);

const loader = new GLTFLoader();
const models = new Map<KenneyCharacter, GLTF>();
for (const character of KENNEY_CHARACTERS) {
  models.set(character, await loader.loadAsync(kenneyCharacterUrl(character)));
}

function model(character: KenneyCharacter): THREE.Object3D {
  const gltf = models.get(character);
  assert(gltf, `${character} not loaded`);
  return gltf.scene;
}

function bodyOf(root: THREE.Object3D): THREE.SkinnedMesh {
  const body = root.getObjectByName('body-mesh');
  assert(body instanceof THREE.SkinnedMesh, 'body-mesh missing');
  return body;
}

function dressed(character: KenneyCharacter, outfit = DEBUG): THREE.Object3D {
  const root = SkeletonUtils.clone(model(character));
  dressKenney(root, outfit);
  return root;
}

/** Part of every body vertex of a copy dressed in DEBUG colours, read back from its vertex colours. */
function partsOf(root: THREE.Object3D): (OutfitPart | undefined)[] {
  const color = bodyOf(root).geometry.getAttribute('color');
  assert(color, 'no vertex colours');
  return Array.from({ length: color.count }, (_, i) => {
    const [r, g, b] = [color.getX(i), color.getY(i), color.getZ(i)];
    if (r === 1 && g === 1 && b === 1) return undefined;
    return r === 1 ? 'top' : b === 1 ? 'bottom' : 'shoes';
  });
}

/**
 * Parts that each original colour swatch got inside a region of the body (positions in the model's units).
 * A swatch with both a painted and an unpainted part means half a glove, buckle or jacket changed colour.
 */
function swatchParts(
  character: KenneyCharacter,
  inRegion: (x: number, y: number, z: number, bone: string) => boolean,
): Map<number, Set<string>> {
  const body = bodyOf(model(character));
  const original = body.geometry;
  const position = original.getAttribute('position');
  const uv = original.getAttribute('uv');
  const joints = original.getAttribute('skinIndex');
  const weights = original.getAttribute('skinWeight');
  const parts = partsOf(dressed(character));
  const seen = new Map<number, Set<string>>();
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    let strongest = 0;
    for (let k = 1; k < 4; k++) {
      if (weights.getComponent(i, k) > weights.getComponent(i, strongest)) {
        strongest = k;
      }
    }
    const bone = body.skeleton.bones[joints.getComponent(i, strongest)].name;
    if (!inRegion(Math.abs(x), y, z, bone)) continue;
    const swatch = swatchOf(uv.getX(i), uv.getY(i));
    seen.set(swatch, (seen.get(swatch) ?? new Set()).add(String(parts[i])));
  }
  return seen;
}

/** The one part a swatch got inside the region; fails if it was split or is not there. */
function onePart(
  character: KenneyCharacter,
  swatch: number,
  inRegion: (x: number, y: number, z: number, bone: string) => boolean,
): string {
  const got = swatchParts(character, inRegion).get(swatch);
  assert(got?.size === 1, `swatch ${swatch} is ${got ? [...got] : 'missing'}`);
  return [...got][0];
}

/** Inside the region, each original colour swatch must come out as one part: no two-colour gloves or sleeves. */
function expectOnePartPerSwatch(
  character: KenneyCharacter,
  inRegion: (x: number, y: number, z: number, bone: string) => boolean,
): void {
  for (const [swatch, got] of swatchParts(character, inRegion)) {
    assert(got.size === 1, `swatch ${swatch} split into ${[...got]}`);
  }
}

/** Top and bottom may share a colour (a suit), but no swatch may be half painted and half left alone. */
function expectNoHalfPainted(
  character: KenneyCharacter,
  inRegion: (x: number, y: number, z: number) => boolean,
  except: number[] = [],
): void {
  for (const [swatch, got] of swatchParts(character, inRegion)) {
    if (except.includes(swatch)) continue;
    const halfPainted = got.has('undefined') && got.size > 1;
    assert(!halfPainted, `swatch ${swatch} split into ${[...got]}`);
  }
}

/** Every shoe vertex sits inside the outline of the soles (everything below 0.03) and below the shoe tops (0.093): a trouser hem flaring out past them is not a shoe. */
function expectShoesOnSoles(character: KenneyCharacter): void {
  const position = bodyOf(model(character)).geometry.getAttribute('position');
  const parts = partsOf(dressed(character));
  const soles = [...Array(position.count).keys()].filter(
    (i) => position.getY(i) < 0.03,
  );
  const xs = soles.map((i) => Math.abs(position.getX(i)));
  const zs = soles.map((i) => position.getZ(i));
  const [minX, maxX] = [Math.min(...xs) - 0.002, Math.max(...xs) + 0.002];
  const [minZ, maxZ] = [Math.min(...zs) - 0.002, Math.max(...zs) + 0.002];
  for (let i = 0; i < position.count; i++) {
    if (parts[i] !== 'shoes') continue;
    const [x, y, z] = [
      Math.abs(position.getX(i)),
      position.getY(i),
      position.getZ(i),
    ];
    assert(
      x >= minX && x <= maxX && z >= minZ && z <= maxZ && y <= 0.095,
      `shoe vertex ${i} at x ${x.toFixed(3)}, y ${y.toFixed(3)}, z ${z.toFixed(3)}`,
    );
  }
}

for (const character of KENNEY_CHARACTERS) {
  await test(`${character} gets top, bottom and shoes`, () => {
    const counts = dressKenney(SkeletonUtils.clone(model(character)), DEBUG);
    for (const part of ['top', 'bottom', 'shoes'] as const) {
      assert((counts.get(part) ?? 0) > 0, `no ${part}`);
    }
  });
  await test(`${character} sleeve ends, gloves and hands keep one colour`, () =>
    expectOnePartPerSwatch(character, (x) => x >= ARM_ENDS));
  await test(`${character} gloves, belts and other extras keep their colours`, () => {
    for (const bone of ['arm', 'torso'] as const) {
      for (const swatch of KEEP[character][bone]) {
        const got = onePart(character, swatch, (_x, _y, _z, b) =>
          b.startsWith(bone),
        );
        assert(got === 'undefined', `${bone} swatch ${swatch} is ${got}`);
      }
    }
  });
  // These two use one colour for trousers and shoes, so their legs are split by where the soles are instead.
  const sharedShoeColour = ['male-c', 'male-d'].includes(character);
  if (!sharedShoeColour) {
    await test(`${character} trousers and shoes keep one colour each`, () =>
      expectOnePartPerSwatch(
        character,
        (_x, y, _z, bone) => bone.startsWith('leg') && y > 0.03,
      ));
  }
  await test(`${character} shoes stay on the soles`, () =>
    expectShoesOnSoles(character));
  await test(`${character} jackets, vests and belts are not half painted`, () =>
    // male-c's tie shares his trouser colour and stays as it is; it has its own test below.
    expectNoHalfPainted(
      character,
      (x, y) => x < 0.16 && y > 0.15,
      character === 'male-c' ? [27] : [],
    ));
}

await test('female-c skirt takes the bottom colour', () =>
  assert(onePart('female-c', 23, () => true) === 'bottom', 'skirt not bottom'));

await test('female-c shoes take the shoe colour, though they share her skin colour', () =>
  assert(
    onePart('female-c', 16, (_x, _y, _z, bone) => bone.startsWith('leg')) ===
      'shoes',
    'shoes not painted',
  ));

await test('female-e vest takes the top colour', () =>
  assert(
    onePart('female-e', 26, (_x, _y, _z, bone) => bone === 'torso') === 'top',
    'vest not top',
  ));

await test('male-c tie keeps its colour while his trousers change', () => {
  // Swatch 27 is his trousers, belt and holsters below the waist, and his tie above it.
  const tie = (_x: number, y: number, z: number, bone: string) =>
    bone === 'torso' && y > 0.25 && z > 0.07;
  assert(onePart('male-c', 27, tie) === 'undefined', 'tie painted');
  const hips = (_x: number, y: number, _z: number, bone: string) =>
    bone === 'torso' && y < 0.227;
  assert(onePart('male-c', 27, hips) === 'bottom', 'trousers on the hips');
});

await test('dressing again changes colours and keeps the loaded model', () => {
  const root = dressed('male-a');
  const first = partsOf(root);
  dressKenney(root, { top: '#00ff00', bottom: '#ff0000', shoes: '#0000ff' });
  const color = bodyOf(root).geometry.getAttribute('color');
  const i = first.indexOf('top');
  assert(i >= 0, 'no top vertex');
  assert(color.getY(i) === 1 && color.getX(i) === 0, 'top did not turn green');
  const loaded = bodyOf(model('male-a')).geometry;
  assert(!loaded.getAttribute('color'), 'the loaded model got painted');
  assert(
    bodyOf(root).geometry !== loaded,
    'the copy shares geometry with the model',
  );
});

await test('dressing again, or dressing a copy of a dressed one, picks the same parts', () => {
  for (const character of KENNEY_CHARACTERS) {
    const root = dressed(character);
    const first = partsOf(root).join();
    dressKenney(root, { top: '#00ff00', bottom: '#ff0000', shoes: '#0000ff' });
    dressKenney(root, DEBUG);
    assert(partsOf(root).join() === first, `${character} dressed again`);
    const copy = SkeletonUtils.clone(root);
    dressKenney(copy, DEBUG);
    assert(partsOf(copy).join() === first, `${character} copy`);
  }
});

await test('two copies keep their own colours', () => {
  const first = dressed('female-b');
  const i = partsOf(first).indexOf('top');
  const blue = '#0000ff';
  const second = dressed('female-b', { top: blue, bottom: blue, shoes: blue });
  const color = bodyOf(second).geometry.getAttribute('color');
  assert(color.getZ(i) === 1 && color.getX(i) === 0, 'second copy not blue');
  assert(partsOf(first)[i] === 'top', 'first copy changed');
});

await test('glasses replace each other and come off', async () => {
  const root = dressed('male-a');
  const head = root.getObjectByName('head');
  assert(head, 'no head bone');
  for (const accessory of KENNEY_ACCESSORIES) {
    const item = (await loader.loadAsync(kenneyAccessoryUrl(accessory))).scene;
    wearAccessory(root, item);
    assert(head.children.length === 1, `${accessory}: ${head.children.length}`);
  }
  wearAccessory(root, undefined);
  assert(head.children.length === 0, 'glasses did not come off');
});

/** The twin screen of a record, on the page, with what is kept for it taken away afterwards. */
async function withPanel(
  check: (panel: HTMLElement, id: string) => void | Promise<void>,
): Promise<void> {
  const id = 'made-up-for-the-twin-screen';
  const points = Array.from({ length: 61 }, (_, second) => ({
    lat: 33 + second * 0.00003,
    lng: 125.5,
    timestampMs: second * 1000,
    elevationMeters: null,
  }));
  const run = readRun({
    id,
    fileName: 'made-up.gpx',
    startMs: 0,
    endMs: 60_000,
    segments: [points],
  });
  const panel = createTwinPanel(run, '2026-01-20', id);
  document.body.append(panel);
  try {
    await check(panel, id);
  } finally {
    panel.remove();
    localStorage.removeItem(`sorpasso.look.${id}`);
    localStorage.removeItem(`sorpasso.person.${id}`);
  }
}
const kindButton = (panel: HTMLElement, kind: string) =>
  panel.querySelector<HTMLButtonElement>(`.twin-kinds [value="${kind}"]`)!;
const simple = (panel: HTMLElement, part: string, colour: string) =>
  panel.querySelector<HTMLButtonElement>(
    `[data-part="${part}"] button[aria-label="${colour}"]`,
  )!;
const picker = (panel: HTMLElement, part: string) =>
  panel.querySelector<HTMLInputElement>(`input[name="${part}"]`)!;

await test('what the human twin wears is kept by record, and nothing else is taken for it', () => {
  const id = 'made-up-person';
  const look = { shirt: '#112233', bottom: '#445566', shoes: '#778899' };
  try {
    assert(readPerson(id) === null, 'something before anything was picked');
    writePerson(id, look);
    assert(
      JSON.stringify(readPerson(id)) === JSON.stringify(look),
      JSON.stringify(readPerson(id)),
    );
    assert(readLook(id) === null, 'the battle character got it too');
    for (const bad of ['{', '[]', '{"shirt":"red"}']) {
      localStorage.setItem(`sorpasso.person.${id}`, bad);
      assert(readPerson(id) === null, `taken: ${bad}`);
    }
  } finally {
    localStorage.removeItem(`sorpasso.person.${id}`);
  }
});

await test('the person and the battle character each keep their own clothes', () =>
  withPanel((panel, id) => {
    const who = panel.querySelector<HTMLElement>('.twin-who')!;
    kindButton(panel, 'person').click();
    assert(who.hidden, 'the person is asked for a character');
    simple(panel, 'shirt', '파랑').click();
    kindButton(panel, 'game').click();
    assert(!who.hidden, 'no characters to pick from');
    simple(panel, 'shirt', '노랑').click();
    simple(panel, 'shoes', '분홍').click();
    const [person, game] = [readPerson(id), readLook(id)];
    const value = (colour: string) => simple(panel, 'shirt', colour).value;
    assert(person?.shirt === value('파랑'), `person ${person?.shirt}`);
    assert(game?.shirt === value('노랑'), `game ${game?.shirt}`);
    assert(game?.shoes === value('분홍'), `game shoes ${game?.shoes}`);
    assert(person?.shoes !== game?.shoes, 'the person got the shoes too');
    kindButton(panel, 'person').click();
    assert(
      picker(panel, 'shirt').value === value('파랑'),
      'the form still shows the other one',
    );
  }));

await test('a colour is shown on every move in the picker and kept when it is settled', () =>
  withPanel((panel, id) => {
    kindButton(panel, 'person').click();
    const names = [
      ...panel.querySelectorAll('[data-part="bottom"] button'),
    ].map((button) => button.getAttribute('aria-label'));
    assert(
      names.join() === '빨강,주황,노랑,초록,하늘,파랑,보라,분홍,흰색,검정',
      names.join(),
    );
    const red = simple(panel, 'bottom', '빨강');
    red.click();
    assert(red.getAttribute('aria-pressed') === 'true', 'red is not marked');
    const input = picker(panel, 'bottom');
    assert(input.value === red.value, 'the picker stands at another colour');
    input.value = '#123456';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    assert(red.getAttribute('aria-pressed') === 'false', 'red still marked');
    assert(input.classList.contains('twin-on'), 'the picker is not marked');
    assert(readPerson(id)?.bottom === red.value, 'kept on the way');
    input.dispatchEvent(new Event('change', { bubbles: true }));
    assert(readPerson(id)?.bottom === '#123456', 'not kept at the end');
  }));

// Picture for checking new models or rules by eye: every character from the front and from behind.
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.setSize(1300, 200);
renderer.setClearColor(0xf2f2ee);
document.body.append(renderer.domElement);
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 2.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-1, 3, 2);
scene.add(sun);
KENNEY_CHARACTERS.forEach((character, i) => {
  for (const back of [false, true]) {
    const root = dressed(character);
    root.position.set(i, back ? 0 : 1, 0);
    root.rotation.y = back ? Math.PI : 0;
    scene.add(root);
  }
});
const camera = new THREE.OrthographicCamera(-0.5, 12.5, 1.9, -0.1, 0.1, 50);
camera.position.set(0, 0, 10);
renderer.render(scene, camera);

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
