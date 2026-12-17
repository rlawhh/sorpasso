import * as THREE from 'three';
import { normalizeGpx } from '../src/align/normalizeGpx';
import type { GpxPoint } from '../src/parse/gpx';
import { PlayClock } from '../src/twin/playClock';
import {
  animateMotion,
  createMotion,
  frameStretch,
  headingAt,
  headingPerSecond,
  isHiddenAt,
  legSeconds,
  lngLatAt,
  positionAt,
  runSections,
  sampleSeconds,
  speedAt,
} from '../src/twin/twinLayer';
import type { RunPoint } from '../src/types';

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

function test(name: string, run: () => void): void {
  try {
    run();
    results.push(`PASS ${name}`);
  } catch (error) {
    failed++;
    results.push(`FAIL ${name}: ${String(error)}`);
  }
}

/** A made-up second of a run at 0,0; only the flags matter here. */
function second(extra: Partial<RunPoint> = {}): RunPoint {
  return { lng: 0, lat: 0, speed: 3, distance: 0, elevation: null, ...extra };
}
const GAP: Partial<RunPoint> = { gap: true, speed: 0 };
const BREAK: Partial<RunPoint> = { breakBefore: true };

/** Scene points along x (east), one per second. */
const along = (...xs: number[]): THREE.Vector3[] =>
  xs.map((x) => new THREE.Vector3(x, 0, 0));

test('one section when nothing breaks', () => {
  const sections = runSections([second(), second(), second()]);
  equal(sections.start.join(), '0,0,0', 'start');
  equal(sections.end.join(), '2,2,2', 'end');
});

test('breakBefore starts a new section', () => {
  const sections = runSections([second(), second(), second(BREAK), second()]);
  equal(sections.start.join(), '0,0,2,2', 'start');
  equal(sections.end.join(), '1,1,3,3', 'end');
});

test('gap seconds are a section of their own, and the second after a gap starts a new one', () => {
  // The converter does not mark breakBefore right after gap seconds: the gap already is the break.
  const sections = runSections([
    second(),
    second(),
    second(GAP),
    second(GAP),
    second(),
    second(),
  ]);
  equal(sections.start.join(), '0,0,2,2,4,4', 'start');
  equal(sections.end.join(), '1,1,3,3,5,5', 'end');
});

test('hidden only during gap seconds', () => {
  const run = [second(), second(), second(GAP), second(GAP), second()];
  equal(isHiddenAt(run, 1.9), false, 'before the gap');
  equal(isHiddenAt(run, 2), true, 'gap starts');
  equal(isHiddenAt(run, 3.99), true, 'last gap second');
  equal(isHiddenAt(run, 4), false, 'back after the gap');
  equal(isHiddenAt(run, -1), false, 'before the start');
  equal(isHiddenAt(run, 99), false, 'after the end');
});

test('moves smoothly inside a section', () => {
  const run = [second(), second(), second()];
  const out = positionAt(
    along(0, 1, 2),
    runSections(run),
    0.5,
    new THREE.Vector3(),
  );
  equal(out.x, 0.5, 'x');
});

test('does not slide across a break, and jumps to the new spot', () => {
  const run = [second(), second(), second(), second(BREAK), second()];
  const points = along(0, 1, 2, 50, 51);
  const sections = runSections(run);
  const at = (seconds: number) =>
    positionAt(points, sections, seconds, new THREE.Vector3()).x;
  equal(at(2.5), 2, 'just before the break');
  equal(at(3), 50, 'at the break');
  equal(at(3.5), 50.5, 'moving again after the break');
});

/** Heading the model uses: atan2(east, south), so running east is +90 degrees. */
const EAST = Math.PI / 2;
const degrees = (radians: number) => Math.round((radians * 180) / Math.PI);

test('direction does not look across a break', () => {
  // Runs east, then the data jumps 100 m north and runs east again.
  const run = [0, 1, 2, 3, 4, 5, 6].map((i) => second(i === 4 ? BREAK : {}));
  const points = [
    ...along(0, 1, 2, 3),
    ...along(10, 11, 12).map((point) => point.setZ(-100)),
  ];
  const sections = runSections(run);
  equal(
    degrees(headingAt(points, sections, 3, NaN)),
    degrees(EAST),
    'just before the break',
  );
  equal(
    degrees(headingAt(points, sections, 4, NaN)),
    degrees(EAST),
    'right after the break',
  );
});

test('speed is not blended across a break', () => {
  const run = [
    second({ speed: 2 }),
    second({ speed: 4 }),
    second({ speed: 1, ...BREAK }),
    second({ speed: 1 }),
  ];
  const sections = runSections(run);
  equal(speedAt(run, sections, 0.5), 3, 'inside a stretch');
  // The avatar holds still in the last second of a stretch, so its legs stand still too.
  equal(speedAt(run, sections, 1.5), 0, 'held before the break');
  equal(speedAt(run, sections, 2.5), 1, 'running again after the break');
});

test('direction right after a gap does not look back at the spot held during the gap', () => {
  // Runs east, GPS drops for 2 s (the spot is held), then the runner shows up 100 m north, running east.
  const run = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
    second(i === 3 || i === 4 ? GAP : {}),
  );
  const points = [
    ...along(0, 1, 2, 2, 2),
    ...along(10, 11, 12).map((point) => point.setZ(-100)),
  ];
  equal(
    degrees(headingAt(points, runSections(run), 5, NaN)),
    degrees(EAST),
    'first second after the gap',
  );
});

test('position stays inside the run before the start and after the end', () => {
  const run = [second(), second(), second(BREAK)];
  const points = along(0, 1, 9);
  const sections = runSections(run);
  const at = (seconds: number) =>
    positionAt(points, sections, seconds, new THREE.Vector3()).x;
  equal(at(-3), 0, 'before the start');
  equal(at(2), 9, 'last second, which starts a stretch');
  equal(at(99), 9, 'after the end');
});

test('the stretch drawn this frame is -1 while hidden, so coming back always counts as a jump', () => {
  const run = [second(), second(), second(GAP), second()];
  const sections = runSections(run);
  equal(frameStretch(run, sections, 1.5), 0, 'first stretch');
  equal(frameStretch(run, sections, 2.5), -1, 'hidden in the gap');
  equal(frameStretch(run, sections, 3), 3, 'back after the gap');
});

test('the spot the camera follows slides inside a stretch and holds at its end, like the avatar', () => {
  const run = [
    second({ lng: 0 }),
    second({ lng: 2 }),
    second({ lng: 10, ...BREAK }),
    second({ lng: 12 }),
  ];
  const sections = runSections(run);
  const lngAt = (seconds: number) => lngLatAt(run, sections, seconds)[0];
  equal(lngAt(0.5), 1, 'inside a stretch');
  equal(lngAt(1.5), 2, 'last second of a stretch');
  equal(lngAt(2.5), 11, 'next stretch');
  equal(lngAt(99), 12, 'after the end');
});

test('an avatar off the map stands, walks or runs by speed like on the map, legs never faster than real time', () => {
  const clip = (name: string) => new THREE.AnimationClip(name, 1, []);
  const motion = createMotion(new THREE.Object3D(), [
    clip('CharacterArmature|Idle'),
    clip('Walk'),
    clip('sprint'),
  ]);
  assert(
    motion.actions.run !== undefined,
    'Kenney "sprint" is used for running',
  );
  const clock = new PlayClock(60);
  animateMotion(motion, 3, 0.05, clock, true);
  equal(motion.weights.run, 1, 'run weight at 3 m/s');
  animateMotion(motion, 0, 0.05, clock, true);
  equal(motion.weights.idle, 1, 'idle weight at 0 m/s');
  animateMotion(motion, 1.4, 0.05, clock);
  assert(
    motion.weights.walk > 0 && motion.weights.walk < 1,
    `walk weight blends in, got ${motion.weights.walk}`,
  );
  equal(motion.mixer.time, 0, 'legs while paused');
  clock.play();
  clock.setRate(10);
  animateMotion(motion, 3, 0.05, clock);
  equal(motion.mixer.time, 0.05, 'legs at x10');
});

test('body time never runs faster than real time, so legs and a treadmill floor stay readable at x10', () => {
  const clock = new PlayClock(60);
  equal(legSeconds(0.05, clock), 0, 'paused');
  clock.play();
  equal(legSeconds(0.05, clock), 0.05, 'x1');
  clock.setRate(10);
  equal(legSeconds(0.05, clock), 0.05, 'x10');
});

test('after a GPS gap, the avatar faces the way the new stretch goes, whatever it did before', () => {
  // Two made-up runs that differ only before the gap: one runs east, the other west (0-2 s).
  // Both come back at the same spot at 5 s, stand until 9 s, then run north (10-11 s).
  const startMs = Date.UTC(2026, 0, 1);
  const at = (s: number, lng: number, lat: number): GpxPoint => ({
    lng,
    lat,
    timestampMs: startMs + s * 1000,
    elevationMeters: null,
  });
  // Rough metres are enough here: only the direction matters.
  const toPoint = (sample: RunPoint) =>
    new THREE.Vector3(sample.lng * 1e5, 0, -sample.lat * 1e5);
  const headingAtFive = (step: number, after: GpxPoint[]) => {
    const before = [0, 1, 2].map((s) => at(s, 126.92 + step * s, 37.52));
    const { samples } = normalizeGpx({ name: null, segments: [before, after] });
    return degrees(
      headingPerSecond(samples.map(toPoint), runSections(samples))[5],
    );
  };
  const standThenNorth = [
    ...[5, 6, 7, 8, 9].map((s) => at(s, 126.93, 37.53)),
    at(10, 126.93, 37.53002),
    at(11, 126.93, 37.53004),
  ];
  equal(headingAtFive(0.00003, standThenNorth), 180, 'was running east');
  equal(headingAtFive(-0.00003, standThenNorth), 180, 'was running west');

  // A stretch with no move at all gets the same default direction for both runs.
  const standOnly = [5, 6, 7, 8, 9].map((s) => at(s, 126.93, 37.53));
  equal(headingAtFive(0.00003, standOnly), 0, 'standing only, was east');
  equal(headingAtFive(-0.00003, standOnly), 0, 'standing only, was west');
});

test('the last part-second of a run is stretched so the end of playback lands on the last slot', () => {
  // normalizeGpx keeps a point recorded at 20.25 s in slot 21.
  equal(sampleSeconds(20.25, 20.25), 21, 'end of playback');
  equal(
    sampleSeconds(20.125, 20.25),
    20.5,
    'halfway through the last part-second',
  );
  equal(sampleSeconds(20, 20.25), 20, 'last whole second');
  equal(sampleSeconds(7.5, 20.25), 7.5, 'earlier seconds stay as they are');
  equal(
    sampleSeconds(6.5, 7),
    6.5,
    'a run ending on a whole second is unchanged',
  );
});

test('at the end of a run that ends at 20.25 s in a part of its own, the avatar stands on the last point', () => {
  // Made-up run from the #22 review: the last point (20.25 s) is alone in a second trkseg.
  const startMs = Date.UTC(2026, 0, 1);
  const at = (s: number, lng: number): GpxPoint => ({
    lng,
    lat: 1,
    timestampMs: startMs + s * 1000,
    elevationMeters: null,
  });
  const first = [0, 2, 4, 15, 17, 19, 20].map((s) => at(s, 1 + s * 0.00003));
  const { durationSeconds, samples } = normalizeGpx({
    name: null,
    segments: [first, [at(20.25, 1.002)]],
  });
  const points = samples.map(
    (sample) => new THREE.Vector3(sample.lng * 1e5, 0, -sample.lat * 1e5),
  );
  const x = positionAt(
    points,
    runSections(samples),
    sampleSeconds(durationSeconds, durationSeconds),
    new THREE.Vector3(),
  ).x;
  assert(
    Math.abs(x - 1.002 * 1e5) < 1e-6,
    `x at the end: expected ${1.002 * 1e5}, got ${x}`,
  );
});

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
