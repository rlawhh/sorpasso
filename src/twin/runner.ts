import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const MODEL_URL = `${import.meta.env.BASE_URL}models/runner/runner.glb`;

export interface RunnerLook {
  /** Shirt colour, "#rrggbb". */
  shirt: string;
  /** Trousers and shoes, "#rrggbb"; left out, the dark ones everybody wears. */
  bottom?: string;
  shoes?: string;
  /** A past run: a clay figure, so the newest run stays the only one that looks alive. */
  past?: boolean;
}

export interface Runner {
  /** Feet at the origin, facing +Z, in metres. Position and turn it freely. */
  root: THREE.Object3D;
  /** Puts the body at a point of its stride: 0 and 1 are the same step, whole numbers don't matter. */
  pose(stride: number): void;
  dispose(): void;
}

/** The human runner can change its clothes where it stands. */
export interface HumanRunner extends Runner {
  /** Other colours at once, nothing is loaded again. What is left out goes back to what everybody wears. */
  wear(look: Pick<RunnerLook, 'shirt' | 'bottom' | 'shoes'>): void;
}

/** The clothes, drawn from the skin outwards: how far each stands off the body (m) and how rough it is. */
const GARMENTS = {
  sock: { push: 0.004, roughness: 0.9 },
  bottom: { push: 0.03, roughness: 0.85 },
  top: { push: 0.017, roughness: 0.8 },
  shoes: { push: 0.014, roughness: 0.7 },
  sole: { push: 0.022, roughness: 0.8 },
} as const;
type Garment = keyof typeof GARMENTS;

const ALIVE: Record<Exclude<Garment, 'top'>, string> = {
  sock: '#f4f4f2',
  bottom: '#33373a',
  shoes: '#3b4144',
  sole: '#50575a',
};
const CLAY_CLOTHES: typeof ALIVE = {
  sock: '#e9edef',
  bottom: '#8f9aa2',
  shoes: '#8f9aa2',
  sole: '#e9edef',
};
const CLAY = '#c9cdce';

/** The model is built like a bodybuilder. These widths (of the bones named) and WAIST make a runner of him. */
const SLIM: Record<string, number> = {
  upperarm_l: 0.8,
  upperarm_r: 0.8,
  thigh_l: 0.88,
  thigh_r: 0.88,
  spine_03: 0.9,
  neck_01: 1.08,
  clavicle_l: 0.94,
  clavicle_r: 0.94,
};
const WAIST = 0.88;

let file: Promise<GLTF> | undefined;
/** Every runner is a copy of one file, so it is fetched once. A failed download is forgotten, so the next try asks again. */
function loadFile(): Promise<GLTF> {
  file ??= new GLTFLoader().loadAsync(MODEL_URL).catch((error: unknown) => {
    file = undefined;
    throw error;
  });
  return file;
}

export async function loadRunner({
  past,
  ...look
}: RunnerLook): Promise<HumanRunner> {
  const { scene, animations } = await loadFile();
  const root = SkeletonUtils.clone(scene);
  root.scale.set(WAIST, 1, WAIST);

  const bones = new Map<string, THREE.Object3D>();
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((node) => {
    if (node instanceof THREE.Bone) bones.set(node.name, node);
    if (node instanceof THREE.SkinnedMesh) meshes.push(node);
  });
  const body = meshes.find(({ name }) => name === 'body');
  if (!body) throw new Error('분신 모델에서 몸을 찾을 수 없습니다.');

  const made: THREE.Material[] = [];
  for (const mesh of meshes) {
    const own = (mesh.material as THREE.MeshStandardMaterial).clone();
    if (past) {
      own.map = null;
      own.color.set(CLAY);
      own.roughness = 1;
    } else if (mesh === body) {
      // The skin texture is dark; this lifts it to daylight.
      own.color.setRGB(1.45, 1.36, 1.32);
    }
    mesh.material = own;
    made.push(own);
  }

  const dressed = ({
    shirt,
    bottom,
    shoes,
  }: Pick<RunnerLook, 'shirt' | 'bottom' | 'shoes'>) => {
    const usual = past ? CLAY_CLOTHES : ALIVE;
    return {
      ...usual,
      top: shirt,
      bottom: bottom ?? usual.bottom,
      shoes: shoes ?? usual.shoes,
    };
  };
  const clothes = dressed(look);
  const worn = new Map<Garment, THREE.MeshStandardMaterial>();
  (Object.keys(GARMENTS) as Garment[]).forEach((garment, i) => {
    const material = garmentMaterial(garment, clothes[garment]);
    const shell = new THREE.SkinnedMesh(
      garmentGeometry(body, garment),
      material,
    );
    shell.name = garment;
    shell.bind(body.skeleton, body.bindMatrix);
    shell.renderOrder = i + 1;
    body.parent!.add(shell);
    meshes.push(shell);
    made.push(material);
    worn.set(garment, material);
  });
  for (const mesh of meshes) {
    // The bounds are those of the rest pose: a swung arm would make the whole runner vanish at the edge.
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }

  const clip = animations[0];
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clip).play();
  const pose = (stride: number) => {
    mixer.setTime((((stride % 1) + 1) % 1) * clip.duration);
    slim(bones);
    root.updateMatrixWorld(true);
  };
  pose(0);

  return {
    root,
    pose,
    wear(next) {
      const colours = dressed(next);
      for (const [garment, material] of worn)
        material.color.set(colours[garment]);
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      // The geometry and the skin texture belong to the file every runner shares.
      for (const material of made) material.dispose();
    },
  };
}

/** Thins the bones across their length. The clip sets the bones again every time, so this runs after it. */
function slim(bones: ReadonlyMap<string, THREE.Object3D>): void {
  for (const [name, width] of Object.entries(SLIM)) {
    const bone = bones.get(name);
    if (!bone) continue;
    const { x, y, z } =
      bone.children.find((child) => child instanceof THREE.Bone)?.position ??
      new THREE.Vector3(0, 1, 0);
    const along = [x, y, z].map(Math.abs);
    const longest = along.indexOf(Math.max(...along));
    bone.scale.set(
      longest === 0 ? 1 : width,
      longest === 1 ? 1 : width,
      longest === 2 ? 1 : width,
    );
  }
}

/** The body again, pushed out along its normals by `stand`, showing only where `inside` is above 0. */
function garmentMaterial(
  garment: Garment,
  color: string,
): THREE.MeshStandardMaterial {
  const { roughness } = GARMENTS[garment];
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float inside;\nattribute float stand;\nvarying float vInside;',
      )
      .replace(
        '#include <begin_vertex>',
        `vInside = inside;
        vec3 transformed = position + normal * stand;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vInside;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (vInside < 0.0) discard;
        if (vInside < 0.006) diffuseColor.rgb *= 0.82; // the hem`,
      );
  };
  material.customProgramCacheKey = () => `garment-${garment}`;
  return material;
}

const cut = new Map<Garment, THREE.BufferGeometry>();

/** The waistband lies on the shirt (m off the body); the trousers get their width from there down. */
const WAISTBAND = 0.0125;

/** How far the cloth stands off the body (m): the whole of it at the edge of the garment, where it hangs loose. */
function standOf(garment: Garment, inside: number, underWaist: number): number {
  const edge = 1 - THREE.MathUtils.smoothstep(inside, 0, 0.16);
  const loose = GARMENTS[garment].push * (0.45 + 0.55 * edge);
  // Tucked in, the shirt lies flat: loose, its hem would come through the trousers.
  if (garment === 'top' && underWaist > 0)
    return Math.min(loose, WAISTBAND - 0.003);
  if (garment !== 'bottom') return loose;
  const down = THREE.MathUtils.smoothstep(underWaist, 0, 0.12);
  return THREE.MathUtils.lerp(WAISTBAND, loose, down);
}

/** The body's geometry with "how far inside this garment" for every vertex (metres, below 0 = bare). */
function garmentGeometry(
  body: THREE.SkinnedMesh,
  garment: Garment,
): THREE.BufferGeometry {
  if (cut.size === 0) {
    const { inside, underWaist } = measureGarments(body);
    for (const name of Object.keys(GARMENTS) as Garment[]) {
      const geometry = body.geometry.clone();
      geometry.setAttribute(
        'inside',
        new THREE.BufferAttribute(inside[name], 1),
      );
      geometry.setAttribute(
        'stand',
        new THREE.BufferAttribute(
          inside[name].map((deep, i) => standOf(name, deep, underWaist[i])),
          1,
        ),
      );
      cut.set(name, geometry);
    }
  }
  return cut.get(garment)!;
}

/** Cuts the clothes by distances from the joints in the rest pose: sleeves to mid-arm, shorts to mid-thigh. */
function measureGarments(body: THREE.SkinnedMesh): {
  inside: Record<Garment, Float32Array>;
  /** How far below the top of the trousers (m). */
  underWaist: Float32Array;
} {
  const { skeleton, bindMatrix, geometry } = body;
  const position = geometry.getAttribute('position');
  const joint = geometry.getAttribute('skinIndex');
  const weight = geometry.getAttribute('skinWeight');
  const names = skeleton.bones.map(({ name }) => name);
  const rest = new Map(
    skeleton.bones.map((bone, i) => [
      bone.name,
      new THREE.Vector3().setFromMatrixPosition(
        skeleton.boneInverses[i].clone().invert(),
      ),
    ]),
  );
  const at = (name: string) => rest.get(name)!;
  const hip = at('thigh_l').y;
  const knee = at('calf_l').y;
  const ankle = at('foot_l').y;
  const neck = at('neck_01');
  const leftSide = Math.sign(at('upperarm_l').x);

  const { count } = position;
  const inside: Record<Garment, Float32Array> = {
    sock: new Float32Array(count),
    bottom: new Float32Array(count),
    top: new Float32Array(count),
    shoes: new Float32Array(count),
    sole: new Float32Array(count),
  };
  const underWaist = new Float32Array(count);
  const BARE = -0.1;
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(bindMatrix);
    let arm = 0;
    let leg = 0;
    let head = 0;
    for (let k = 0; k < 4; k++) {
      const name = names[joint.getComponent(i, k)];
      const share = weight.getComponent(i, k);
      if (/arm|hand|thumb|index|middle|ring|pinky/.test(name)) arm += share;
      if (/thigh|calf|foot|ball/.test(name)) leg += share;
      if (/head|neck/i.test(name)) head += share;
    }
    const side = Math.sign(v.x) === leftSide ? 'l' : 'r';
    const shoulder = at(`upperarm_${side}`);
    const upperArm = at(`lowerarm_${side}`).clone().sub(shoulder);
    const length = upperArm.length();
    /** 0 at the shoulder, 1 at the elbow. */
    const downArm = v.clone().sub(shoulder).dot(upperArm) / length ** 2;
    const collar =
      Math.hypot(
        v.x - neck.x,
        (v.y - neck.y - 0.005) * 1.25,
        (v.z - neck.z - 0.025) * 0.9,
      ) - 0.07;
    inside.top[i] =
      head > 0.6
        ? BARE
        : Math.min(
            v.y - hip,
            collar,
            neck.y + 0.06 - v.y,
            (0.62 - downArm) * length,
          );
    underWaist[i] = hip + 0.11 - v.y;
    inside.bottom[i] =
      downArm > 0.8 && arm > 0.3
        ? BARE
        : Math.min(underWaist[i], v.y - (hip - (hip - knee) * 0.52));
    const foot = leg > 0.4;
    inside.shoes[i] = foot ? ankle - 0.018 - v.y : BARE;
    inside.sole[i] = foot ? 0.026 - v.y : BARE;
    inside.sock[i] = foot ? ankle + 0.075 - v.y : BARE;
  }
  return { inside, underWaist };
}
