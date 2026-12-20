import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import {
  dressKenney,
  kenneyAccessoryUrl,
  kenneyCharacterUrl,
  wearAccessory,
  type KenneyAccessory,
  type KenneyCharacter,
} from '../outfit/kenneyOutfit';
import type { Runner } from './runner';

export interface MiniLook {
  character: KenneyCharacter;
  /** Shirt colour, "#rrggbb". */
  shirt: string;
  /** Trousers and shoes; left out, everybody wears the same below the shirt, so the shirt alone says who is who. */
  bottom?: string;
  shoes?: string;
  accessory?: KenneyAccessory;
  /** How tall it is drawn, in metres. */
  tall?: number;
}

/**
 * How tall they are drawn unless told otherwise (metres). They are about 0.7 units in their files; at a person's
 * height their big heads would reach into the next lane.
 */
export const MINI_TALL_M = 1.12;
export const MINI_BOTTOM = '#3d4447';
export const MINI_SHOES = '#f1f1ee';

const files = new Map<KenneyCharacter, Promise<GLTF>>();
/** Every copy of a character comes from one download. A failed one is forgotten, so the next try asks again. */
function loadFile(character: KenneyCharacter): Promise<GLTF> {
  let file = files.get(character);
  if (!file) {
    file = new GLTFLoader()
      .loadAsync(kenneyCharacterUrl(character))
      .catch((error: unknown) => {
        files.delete(character);
        throw error;
      });
    files.set(character, file);
  }
  return file;
}

const accessories = new Map<KenneyAccessory, Promise<GLTF>>();
function loadAccessory(accessory: KenneyAccessory): Promise<GLTF> {
  let file = accessories.get(accessory);
  if (!file) {
    file = new GLTFLoader()
      .loadAsync(kenneyAccessoryUrl(accessory))
      .catch((error: unknown) => {
        accessories.delete(accessory);
        throw error;
      });
    accessories.set(accessory, file);
  }
  return file;
}

/** What someone does who does not just run. */
export interface MiniMood {
  /** How much they run: 1 runs, 0 stands and breathes, and between them is the way from one to the other. */
  going?: number;
  /** Breaths taken so far. */
  breath?: number;
  /** How much of all that is jumping for joy instead, 0 to 1, and the jumps made so far. */
  joy?: number;
  leap?: number;
}

export interface MiniRunner extends Runner {
  pose(stride: number, mood?: MiniMood): void;
}

/** A small, round character for the battle mode. It stands in for a person the same way the human runner does. */
export async function loadMini({
  character,
  shirt,
  bottom = MINI_BOTTOM,
  shoes = MINI_SHOES,
  accessory,
  tall = MINI_TALL_M,
}: MiniLook): Promise<MiniRunner> {
  const { scene, animations } = await loadFile(character);
  if (!THREE.AnimationClip.findByName(animations, 'sprint'))
    throw new Error(`${character}: sprint 동작이 없어요.`);

  const root = SkeletonUtils.clone(scene);
  dressKenney(root, { top: shirt, bottom, shoes });
  if (accessory) wearAccessory(root, (await loadAccessory(accessory)).scene);
  const height = new THREE.Box3()
    .setFromObject(scene)
    .getSize(new THREE.Vector3());
  root.scale.setScalar(tall / (height.y || 1));
  root.traverse((node) => {
    // Skinned meshes move away from their bind-pose bounds, so culling would wrongly hide them.
    node.frustumCulled = false;
    if (node instanceof THREE.Mesh) node.castShadow = true;
  });

  const mixer = new THREE.AnimationMixer(root);
  const moves = new Map<string, THREE.AnimationAction>();
  /** Takes part in the pose by `share`, so far into the move. One that was never needed is never made. */
  const move = (name: string, count: number, share: number): void => {
    if (share <= 0 && !moves.has(name)) return;
    const clip = THREE.AnimationClip.findByName(animations, name);
    if (!clip) return;
    const action = moves.get(name) ?? mixer.clipAction(clip).play();
    moves.set(name, action);
    action.time = (count - Math.floor(count)) * clip.duration;
    action.setEffectiveWeight(share);
  };
  return {
    root,
    pose(stride, { going = 1, breath = 0, joy = 0, leap = 0 } = {}) {
      move('sprint', stride, going * (1 - joy));
      move('idle', breath, (1 - going) * (1 - joy));
      move('jump', leap, joy);
      mixer.update(0);
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      // Only the painted body is this copy's own; the head and the palette picture belong to the shared file.
      const body = root.getObjectByName('body-mesh');
      if (body instanceof THREE.Mesh) {
        (body.geometry as THREE.BufferGeometry).dispose();
        (body.material as THREE.Material).dispose();
      }
    },
  };
}
