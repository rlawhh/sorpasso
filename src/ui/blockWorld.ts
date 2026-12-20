import * as THREE from 'three';
import type { Light } from './stadium';

/**
 * The other world: the one the battle is run in. It is made of blocks, as its runners are: trees, stands, the people
 * on them and the clouds. Who comes in through the gate (passage.ts) becomes one of its figures, so it must not look
 * like the stadium of home.
 */
export const GAME: Light = {
  sky: 'linear-gradient(#4fa8dc, #86c9ea 52%, #c9eaf2 88%, #e6f6f3)',
  horizon: '#dff3f1',
  haze: '#cfebe6',
  trees: '#6fb58a',
  lamps: '#ffffff',
  lane: '#e27456',
  grass: '#93c86b',
  air: ['#e6f5ff', '#c9b48a', 2.5],
  sun: ['#fff3d6', 3.2, [-5, 10, 6]],
  front: ['#ffffff', 0.9],
  shade: 0.26,
};

/** The same stretch over and over along the track, this long (metres), and how many of them lie there. */
const STRETCH_M = 48;
const STRETCHES = 7;
const LEAVES = ['#5fae6b', '#78c06c', '#4f9d6a', '#8ccb72'];
const CROWD = [
  '#e8705a',
  '#f0c24b',
  '#5b9bd5',
  '#f4f1ea',
  '#7e6bb5',
  '#f09a5e',
  '#4fae93',
];
const SKIN = ['#f1c9a5', '#d9a066', '#a56b46'];

export interface BlockWorld {
  /** Put this beside the ground. It lies along x as the lanes do, the stands behind the far lanes. */
  root: THREE.Group;
  /** Lets it go by under runners who stand still in the picture: metres run so far. */
  pass(metres: number): void;
  dispose(): void;
}

/** A number from 0 to 1 that belongs to `k`: the same trees and the same crowd every time, this is a place. */
const any = (k: number) => {
  const wild = Math.sin(k * 91.7 + 4.1) * 24634.6345;
  return wild - Math.floor(wild);
};
const pick = <T>(from: readonly T[], k: number) =>
  from[Math.floor(any(k) * from.length)];

/** `far` is where the far edge of the track lies (metres along z, below 0). */
export function createBlockWorld(far = -9): BlockWorld {
  type Block = {
    at: [number, number, number];
    size: [number, number, number];
    colour: string;
  };
  const near: Block[] = [];
  const clouds: Block[] = [];
  const put = (
    x: number,
    y: number,
    z: number,
    size: [number, number, number],
    colour: string,
  ) =>
    // `y` is where it stands, not its middle.
    near.push({ at: [x, y + size[1] / 2, z], size, colour });

  const tree = (x: number, z: number, k: number) => {
    const tall = 1.5 + any(k) * 1.3;
    const wide = 2.1 + any(k + 1) * 1.3;
    const leaf = pick(LEAVES, k + 2);
    put(x, 0, z, [0.5, tall, 0.5], '#9a6b4b');
    put(x, tall, z, [wide, wide * 0.72, wide], leaf);
    put(x, tall + wide * 0.72, z, [wide * 0.62, wide * 0.5, wide * 0.62], leaf);
  };

  // Two stands with a gap between them, five steps each, and people on most seats.
  for (const [from, long] of [
    [2, 19],
    [26, 19],
  ]) {
    for (let row = 0; row < 5; row++) {
      const z = far - 3 - row * 1.15;
      put(
        from + long / 2,
        0,
        z,
        [long, 0.7 + row * 0.62, 1.15],
        row % 2 ? '#f3efe6' : '#e4e1d8',
      );
      for (let seat = 0; seat * 0.95 < long - 1; seat++) {
        const k = from * 100 + row * 40 + seat;
        if (any(k) < 0.22) continue;
        const x = from + 0.8 + seat * 0.95;
        const y = 0.7 + row * 0.62;
        put(x, y, z, [0.5, 0.55, 0.36], pick(CROWD, k + 1));
        put(x, y + 0.55, z, [0.4, 0.38, 0.38], pick(SKIN, k + 2));
      }
    }
    // A flag at each end.
    for (const x of [from - 0.6, from + long + 0.6]) {
      put(x, 0, far - 2.6, [0.16, 5.4, 0.16], '#f4f4f0');
      put(
        x + 0.85,
        4.2,
        far - 2.6,
        [1.6, 1, 0.08],
        x > 24 ? '#f0c24b' : '#e8705a',
      );
    }
  }
  for (let k = 0; k < 16; k++)
    tree(k * 3 + any(k + 60) * 1.6, far - 11.5 - any(k + 80) * 6, k * 7 + 300);
  // On this side they stand well away: the camera is here.
  for (let k = 0; k < 8; k++)
    tree(k * 6 + any(k + 160) * 3, 30 + any(k + 180) * 8, k * 7 + 600);
  // Between the track and the stands: a low wall of blocks, two colours in turn.
  for (let k = 0; k < 16; k++)
    put(
      k * 3 + 1.5,
      0,
      far - 1.5,
      [2.96, 0.62, 0.3],
      k % 2 ? '#5b9bd5' : '#f7f6f1',
    );

  for (let k = 0; k < 3; k++) {
    const x = k * 16 + any(k + 400) * 7;
    const y = 17 + any(k + 410) * 8;
    const z = far - 48 - any(k + 420) * 22;
    const wide = 7 + any(k + 430) * 5;
    clouds.push({ at: [x, y, z], size: [wide, 1.7, 4], colour: '#ffffff' });
    clouds.push({
      at: [x + wide * 0.1, y + 1.5, z],
      size: [wide * 0.55, 1.6, 3.2],
      colour: '#ffffff',
    });
  }

  const box = new THREE.BoxGeometry(1, 1, 1);
  const solid = new THREE.MeshLambertMaterial();
  const cloud = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false });
  const root = new THREE.Group();
  const lay = (blocks: Block[], material: THREE.Material) => {
    const mesh = new THREE.InstancedMesh(
      box,
      material,
      blocks.length * STRETCHES,
    );
    const place = new THREE.Matrix4();
    const colour = new THREE.Color();
    for (let n = 0; n < STRETCHES; n++)
      blocks.forEach(({ at, size, colour: painted }, k) => {
        place.makeScale(...size);
        place.setPosition(
          at[0] + (n - (STRETCHES - 1) / 2) * STRETCH_M,
          at[1],
          at[2],
        );
        mesh.setMatrixAt(n * blocks.length + k, place);
        mesh.setColorAt(n * blocks.length + k, colour.set(painted));
      });
    mesh.frustumCulled = false;
    root.add(mesh);
  };
  lay(near, solid);
  lay(clouds, cloud);
  return {
    root,
    pass(metres) {
      root.position.x = -(((metres % STRETCH_M) + STRETCH_M) % STRETCH_M);
    },
    dispose() {
      for (const mesh of root.children) (mesh as THREE.InstancedMesh).dispose();
      box.dispose();
      solid.dispose();
      cloud.dispose();
    },
  };
}
