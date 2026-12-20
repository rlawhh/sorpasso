import * as THREE from 'three';
import { loadMini } from '../src/twin/miniRunner';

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
const LOOK = { character: 'male-f', shirt: '#a4513f' } as const;

await test('a mini runner stands on the ground, small enough to stay in its lane', async () => {
  const { root, pose, dispose } = await loadMini(LOOK);
  pose(0);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  assert(box.max.y > 0.9 && box.max.y < 1.3, `top at ${box.max.y} m`);
  assert(Math.abs(box.min.y) < 0.25, `feet at ${box.min.y} m`);
  dispose();
});

await test('the legs swap over half a stride, and whole strides change nothing', async () => {
  const { root, pose, dispose } = await loadMini(LOOK);
  const ahead = () => where(root, 'leg-left').z - where(root, 'leg-right').z;
  const foot = () => {
    // The leg bones turn at the hip, so read where a point below the hip ends up.
    const point = new THREE.Vector3(0, -0.2, 0);
    return root.getObjectByName('leg-left')!.localToWorld(point).z;
  };
  pose(0.25);
  const first = foot();
  pose(0.75);
  assert(Math.abs(foot() - first) > 0.05, `leg ${first} then ${foot()}`);
  pose(3.25);
  assert(Math.abs(foot() - first) < 1e-4, 'three strides later');
  pose(-0.75);
  assert(Math.abs(foot() - first) < 1e-4, 'going backwards');
  assert(Number.isFinite(ahead()), 'bones are there');
  dispose();
});

await test('a mini runner can stand and breathe, and runs as before after that', async () => {
  const { root, pose, dispose } = await loadMini(LOOK);
  const leg = () => root.getObjectByName('leg-left')!.quaternion.clone();
  pose(0.25);
  const running = leg();
  pose(0.25, { going: 0, breath: 0.3 });
  const standing = leg();
  assert(standing.angleTo(running) > 0.2, 'the legs come to rest');
  pose(0.75, { going: 0, breath: 0.3 });
  assert(leg().angleTo(standing) < 1e-6, 'standing, strides change nothing');
  pose(0.25, { going: 0, joy: 1, leap: 0.4 });
  assert(leg().angleTo(standing) > 0.1, 'glad, it jumps');
  pose(0.25);
  assert(leg().angleTo(running) < 1e-6, 'and off again');
  dispose();
});

await test('two mini runners move on their own and wear their own shirts', async () => {
  const [a, b] = await Promise.all([
    loadMini(LOOK),
    loadMini({ character: 'male-f', shirt: '#7190a6' }),
  ]);
  const turn = ({ root }: typeof a) =>
    root.getObjectByName('leg-left')!.quaternion.clone();
  a.pose(0.25);
  b.pose(0.25);
  const before = turn(b);
  a.pose(0.75);
  assert(turn(b).angleTo(before) < 1e-6, 'b moved with a');
  const shirts = [a, b].map(({ root }) => {
    const colours = (
      root.getObjectByName('body-mesh') as THREE.Mesh
    ).geometry.getAttribute('color');
    const seen = new Set<string>();
    for (let i = 0; i < colours.count; i++) {
      seen.add(
        `#${new THREE.Color().fromBufferAttribute(colours, i).getHexString()}`,
      );
    }
    return seen;
  });
  assert(shirts[0].has('#a4513f') && !shirts[0].has('#7190a6'), 'shirt a');
  assert(shirts[1].has('#7190a6') && !shirts[1].has('#a4513f'), 'shirt b');
  a.dispose();
  b.dispose();
});

await test('a mini runner can wear a whole outfit and glasses', async () => {
  const { root, dispose } = await loadMini({
    character: 'female-c',
    shirt: '#2f7d5b',
    bottom: '#222222',
    shoes: '#eeeeee',
    accessory: 'aid-glasses',
  });
  const colours = (
    root.getObjectByName('body-mesh') as THREE.Mesh
  ).geometry.getAttribute('color');
  const seen = new Set<string>();
  for (let i = 0; i < colours.count; i++) {
    seen.add(
      `#${new THREE.Color().fromBufferAttribute(colours, i).getHexString()}`,
    );
  }
  assert(
    ['#2f7d5b', '#222222', '#eeeeee'].every((colour) => seen.has(colour)),
    [...seen].join(' '),
  );
  assert(
    root.getObjectByName('outfit-accessory') !== undefined,
    'glasses on the head',
  );
  dispose();
});

document.querySelector('#results')!.textContent =
  `${failed ? 'FAIL' : 'PASS'}\n${results.join('\n')}`;
