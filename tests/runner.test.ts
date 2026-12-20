import * as THREE from 'three';
import { loadRunner } from '../src/twin/runner';

const results: string[] = [];
let failed = 0;

function assert(condition: boolean, message: string): void {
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

const where = (root: THREE.Object3D, bone: string) =>
  root.getObjectByName(bone)!.getWorldPosition(new THREE.Vector3());
const material = (root: THREE.Object3D, mesh: string) =>
  (root.getObjectByName(mesh) as THREE.Mesh)
    .material as THREE.MeshStandardMaterial;

await test('the model file stays small enough for a phone (1 MB)', async () => {
  const bytes = (await (await fetch('/models/runner/runner.glb')).arrayBuffer())
    .byteLength;
  assert(bytes < 1_000_000, `${bytes} bytes`);
});

await test('a runner stands on the ground at human height', async () => {
  const { root, pose, dispose } = await loadRunner({ shirt: '#a4513f' });
  pose(0.35); // the tall part of the stride, between two steps
  const head = where(root, 'Head').y;
  assert(head > 1.4 && head < 1.8, `head at ${head} m`);
  const foot = Math.min(where(root, 'foot_l').y, where(root, 'foot_r').y);
  assert(foot > -0.05 && foot < 0.5, `foot at ${foot} m`);
  dispose();
});

await test('the legs swap over half a stride, and whole strides change nothing', async () => {
  const { root, pose, dispose } = await loadRunner({ shirt: '#a4513f' });
  const ahead = () => where(root, 'foot_l').z - where(root, 'foot_r').z;
  pose(0.35);
  const first = ahead();
  pose(0.85);
  assert(first * ahead() < 0, `feet ${first} then ${ahead()}`);
  pose(3.35);
  assert(Math.abs(ahead() - first) < 1e-4, 'three strides later');
  pose(-0.65);
  assert(Math.abs(ahead() - first) < 1e-4, 'going backwards');
  dispose();
});

await test('the trousers close around the waist: they do not stand off the shirt', async () => {
  const { root, dispose } = await loadRunner({ shirt: '#a4513f' });
  const values = (garment: string, name: string) =>
    (root.getObjectByName(garment) as THREE.Mesh).geometry.getAttribute(name);
  const height = values('bottom', 'position');
  const inside = values('bottom', 'inside');
  const shirt = values('top', 'stand');
  const trousers = values('bottom', 'stand');
  let top = -Infinity;
  for (let i = 0; i < height.count; i++)
    if (inside.getX(i) >= 0) top = Math.max(top, height.getY(i));
  let widest = 0;
  let seen = 0;
  for (let i = 0; i < height.count; i++) {
    if (inside.getX(i) < 0 || height.getY(i) < top - 0.02) continue;
    seen++;
    widest = Math.max(widest, Math.abs(trousers.getX(i) - shirt.getX(i)));
  }
  // Lower down the shirt goes on under the trousers: it must never come through them.
  const shirtInside = values('top', 'inside');
  let closest = Infinity;
  for (let i = 0; i < height.count; i++)
    if (inside.getX(i) >= -0.01 && shirtInside.getX(i) >= -0.02)
      closest = Math.min(closest, trousers.getX(i) - shirt.getX(i));
  assert(closest > 0.002, `shirt ${(closest * 1000).toFixed(1)} mm under`);
  assert(seen > 10, `${seen} points on the waistband`);
  assert(widest < 0.006, `${(widest * 1000).toFixed(1)} mm open`);
  dispose();
});

await test('two runners move on their own', async () => {
  const [a, b] = await Promise.all([
    loadRunner({ shirt: '#a4513f' }),
    loadRunner({ shirt: '#7190a6', past: true }),
  ]);
  a.pose(0.35);
  b.pose(0.35);
  const before = where(b.root, 'foot_l');
  a.pose(0.85);
  assert(where(b.root, 'foot_l').distanceTo(before) < 1e-6, 'b moved with a');
  a.dispose();
  b.dispose();
});

await test('a past run is clay with its own shirt; today keeps skin', async () => {
  const today = await loadRunner({ shirt: '#a4513f' });
  const past = await loadRunner({ shirt: '#7190a6', past: true });
  assert(material(today.root, 'body').map !== null, 'today has skin');
  assert(material(past.root, 'body').map === null, 'past has no skin');
  const shirt = (root: THREE.Object3D) =>
    `#${material(root, 'top').color.getHexString()}`;
  assert(shirt(today.root) === '#a4513f', shirt(today.root));
  assert(shirt(past.root) === '#7190a6', shirt(past.root));
  today.dispose();
  past.dispose();
});

await test('a runner changes clothes where it stands, and goes back to the usual ones', async () => {
  const { root, wear, dispose } = await loadRunner({ shirt: '#a4513f' });
  const colour = (mesh: string) =>
    `#${material(root, mesh).color.getHexString()}`;
  const usual = [colour('bottom'), colour('shoes')];
  const shirt = material(root, 'top');
  wear({ shirt: '#2f65b8', bottom: '#f2c84b', shoes: '#ffffff' });
  assert(
    [colour('top'), colour('bottom'), colour('shoes')].join() ===
      '#2f65b8,#f2c84b,#ffffff',
    'not what was picked',
  );
  assert(material(root, 'top') === shirt, 'a new material was made');
  wear({ shirt: '#a4513f' });
  assert([colour('bottom'), colour('shoes')].join() === usual.join(), 'usual');
  dispose();
});

const output = document.querySelector<HTMLPreElement>('#results');
if (!output) throw new Error('Missing test output element');
output.textContent = `${results.join('\n')}\nTOTAL ${results.length}; FAILED ${failed}`;
document.body.dataset.testStatus = failed === 0 ? 'passed' : 'failed';
