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

/** The moves these characters bring along that the app uses. */
export type MiniMotion = 'sprint' | 'idle' | 'jump' | 'emote-yes';

export interface MiniLook {
  character: KenneyCharacter;
  /** Shirt colour, "#rrggbb". */
  shirt: string;
  /** Trousers and shoes; left out, everybody wears the same below the shirt, so the shirt alone says who is who. */
  bottom?: string;
  shoes?: string;
  accessory?: KenneyAccessory;
  /** What it does while it is posed: it runs unless told otherwise. */
  motion?: MiniMotion;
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

export interface MiniRunner extends Runner {
  /**
   * As for any runner, and `going` is how much of the move there is: 0 stands and breathes (`breath` counts the
   * breaths), 1 moves, and between them is the way from one to the other.
   */
  pose(stride: number, going?: number, breath?: number): void;
}

/** A small, round character for the battle mode. It stands in for a person the same way the human runner does. */
export async function loadMini({
  character,
  shirt,
  bottom = MINI_BOTTOM,
  shoes = MINI_SHOES,
  accessory,
  tall = MINI_TALL_M,
  motion = 'sprint',
}: MiniLook): Promise<MiniRunner> {
  const { scene, animations } = await loadFile(character);
  const clip = THREE.AnimationClip.findByName(animations, motion);
  if (!clip) throw new Error(`${character}: ${motion} 동작이 없어요.`);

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
  const action = mixer.clipAction(clip).play();
  const still = THREE.AnimationClip.findByName(animations, 'idle');
  let rest: THREE.AnimationAction | null = null;
  const part = (count: number) => count - Math.floor(count);
  return {
    root,
    pose(stride, going = 1, breath = 0) {
      // Only who ever stands still needs the second move.
      if (going < 1 && still) rest ??= mixer.clipAction(still).play();
      action.time = part(stride) * clip.duration;
      action.setEffectiveWeight(rest ? going : 1);
      if (rest && still) {
        rest.time = part(breath) * still.duration;
        rest.setEffectiveWeight(1 - going);
      }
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
