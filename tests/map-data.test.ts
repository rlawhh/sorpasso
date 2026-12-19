import { expression } from '@maplibre/maplibre-gl-style-spec';
import { BUILDING_HEIGHT, matchOfficial } from '../src/map/buildings';
import { groundHeights } from '../src/map/ground';
import { readBuildings, shortName } from '../src/map/vworld';

const results: string[] = [];
let failed = 0;

function equal(actual: unknown, expected: unknown, what: string): void {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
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

const square = (x: number, y: number, size = 1) => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size],
  [x, y],
];
const answer = (
  features: { ring: number[][]; properties: Record<string, string> }[],
) => ({
  response: {
    status: 'OK',
    result: {
      featureCollection: {
        features: features.map(({ ring, properties }) => ({
          geometry: { type: 'MultiPolygon', coordinates: [[ring]] },
          properties,
        })),
      },
    },
  },
});

await test('official heights: measured first, then floors, then unknown', () => {
  const buildings = readBuildings(
    answer([
      { ring: square(0, 0), properties: { height: '16.9', grnd_flr: '4' } },
      { ring: square(0, 0), properties: { height: '0', grnd_flr: '2' } },
      { ring: square(0, 0), properties: { gro_flo_co: '0' } },
    ]),
  );
  equal(
    buildings.map(({ height }) => height),
    [16.9, 7.8, 0],
    'heights',
  );
});

await test('an empty area is fine, a wrong key is an error with its reason', () => {
  equal(readBuildings({ response: { status: 'NOT_FOUND' } }), [], 'empty');
  let said = '';
  try {
    readBuildings({
      response: { status: 'ERROR', error: { text: '등록되지 않은 인증키' } },
    });
  } catch (error) {
    said = String(error);
  }
  equal(said.includes('등록되지 않은 인증키'), true, 'reason');
});

await test('the taller official building decides a shared footprint, others are added', () => {
  const { known, missing } = matchOfficial(
    [
      { id: 'a', ring: square(0, 0) },
      { id: 'b', ring: square(5, 5) },
    ],
    [
      { ring: square(0.1, 0.1), height: 16, name: '' },
      { ring: square(0, 0, 0.6), height: 8, name: '' },
      { ring: square(10, 10), height: 12, name: '' },
    ],
  );
  equal(
    [...known].map(([id, { height }]) => [id, height]),
    [['a', 16]],
    'known',
  );
  equal(
    missing.map(({ height }) => height),
    [12],
    'missing',
  );
});

await test('a building in both official lists is drawn once, with its height and name', () => {
  const { missing } = matchOfficial(
    [],
    [
      { ring: square(3, 3), height: 0, name: '' },
      { ring: square(3.02, 3), height: 8, name: '본관' },
    ],
  );
  equal(
    missing.map(({ height, name }) => [height, name]),
    [[8, '본관']],
    'missing',
  );
});

await test('place names leave out whose building it is', () => {
  equal(
    [
      '가나대학교중앙캠퍼스/가나대학교도서관',
      '가나대학교중앙캠퍼스/약학대학',
      '여의도공원',
    ].map(shortName),
    ['도서관', '약학대학', '여의도공원'],
    'names',
  );
});

await test('map heights: unknown, floors, measured, official', () => {
  const made = expression.createExpression(BUILDING_HEIGHT, {
    type: 'number',
    'property-type': 'data-driven',
    expression: {
      interpolated: true,
      parameters: ['zoom', 'feature', 'feature-state'],
    },
  } as never);
  if (made.result !== 'success') throw new Error(JSON.stringify(made.value));
  const height = (properties: object, state = {}) =>
    made.value.evaluate(
      { zoom: 16 } as never,
      { type: 3, properties } as never,
      state,
    );
  equal(
    [
      height({}),
      height({ num_floors: 3 }),
      height({ height: 20 }),
      height({}, { height: 13.6 }),
    ],
    [7, 11.7, 20, 13.6],
    'heights',
  );
});

// Needs the network. 산천단 weather station: 377.0 m in the weather service's public station list.
await test('ground height agrees with a surveyed weather station', async () => {
  const [height] = await groundHeights([[126.56546, 33.44734]]);
  if (Math.abs(height - 377) > 5) throw new Error(`got ${height} m`);
});

// Needs the network. The map is a ring: east of 180° comes -180° again, and there is no tile column 4096.
await test('at the edge of the map only tiles that exist are asked for', async () => {
  const asked: string[] = [];
  const real = window.fetch;
  window.fetch = (input, init) => {
    asked.push(String(input));
    return real(input, init);
  };
  try {
    const heights = await groundHeights([
      [180, 0],
      [-180, 0],
    ]);
    equal(heights.every(Number.isFinite), true, 'heights');
    equal(Math.abs(heights[0] - heights[1]) < 0.001, true, 'the same place');
  } finally {
    window.fetch = real;
  }
  const columns = [
    ...new Set(asked.map((url) => Number(url.split('/').at(-2)))),
  ];
  equal(
    columns.sort((a, b) => a - b),
    [0, 4095],
    'tile columns',
  );
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
