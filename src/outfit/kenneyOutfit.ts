// Outfits for Kenney Mini Characters (CC0, public/models/kenney/): pick a character, paint its top, bottom and
// shoes, and put glasses on it.
//
// Kenney paints every character from one shared palette picture (Textures/colormap.png): each face's UV points
// at a colour swatch. There are no separate clothing materials, so we find the clothing faces ourselves, by
// bone (torso/arm/leg), swatch and height, then point them at the white swatch and tint them with a vertex colour.
// The rules are tuned to these 13 characters. tests/outfit.html checks them; open it after changing a rule or
// adding a model.
import * as THREE from 'three';

export const KENNEY_CHARACTERS = [
  'female-a',
  'female-b',
  'female-c',
  'female-d',
  'female-e',
  'female-f',
  'male-a',
  'male-b',
  'male-c',
  'male-d',
  'male-e',
  'male-f',
  'male-g',
] as const;
export type KenneyCharacter = (typeof KENNEY_CHARACTERS)[number];

export const KENNEY_ACCESSORIES = ['aid-glasses', 'aid-sunglasses'] as const;
export type KenneyAccessory = (typeof KENNEY_ACCESSORIES)[number];

const MODEL_FOLDER = `${import.meta.env.BASE_URL}models/kenney/`;

export function kenneyCharacterUrl(character: KenneyCharacter): string {
  return `${MODEL_FOLDER}character-${character}.glb`;
}

export function kenneyAccessoryUrl(accessory: KenneyAccessory): string {
  return `${MODEL_FOLDER}${accessory}.glb`;
}

/**
 * Colours as CSS colour strings, e.g. '#e8453c'.
 * The avatar file will carry these colours; the shared shape goes into src/types.ts once agreed with 김재환.
 */
export interface Outfit {
  top: string;
  bottom: string;
  shoes: string;
}
export type OutfitPart = keyof Outfit;

/** The palette is 16 columns of 1/16 width; swatches come in pairs (flat, gradient) in 4 bands of 1/4 height. */
const swatchOf = (u: number, v: number) =>
  Math.min(Math.floor(v * 4), 3) * 8 + (Math.min(Math.floor(u * 16), 15) >> 1);

/** Heights in the model's own units (characters are about 0.7 tall, feet at 0). */
const SOLE_TOP = 0.005;
/** A colour that stays this low on the legs is a sole (0 to 0.029). */
const SOLE_COLOUR_TOP = 0.03;
const SHOE_TOP = 0.1;
/** Shoe faces sit inside the soles' outline (give or take rounding); a flared trouser hem sticks out 0.006 or more. */
const SOLE_FIT = 0.002;
const WAIST = 0.236;
const HIP = 0.15;
/** A skirt hangs just below the hip joint (0.176); belt straps and holsters hang lower, to about 0.12. */
const SKIRT_HEM_MIN = 0.135;
const SKIRT_HEM_MAX = 0.17;
/** A skirt reaches out over the hips; a belt buckle with the same hem height stays near the middle (0.035). */
const SKIRT_MIN_HALF_WIDTH = 0.1;
/** Distance from the body's centre: sleeves start at the shoulder (0.05), gloves and wristbands at 0.2 or more. */
const GLOVE_START = 0.15;
/** A jacket or vest wraps round the body (half width 0.13-0.15); a tie, badge or necklace stays narrower (0.10). */
const GARMENT_MIN_HALF_WIDTH = 0.12;
/** The neck is at about 0.34; the lowest face of the skin starts there, long hair and hoods hang lower. */
const NECK_MIN = 0.33;
const NECK_MAX = 0.35;
/** Glasses hang on the head bone: up from the neck to the eyes, forward to the face. Tuned by eye. */
const GLASSES_OFFSET = new THREE.Vector3(0, 0.09, 0.08);
const ACCESSORY_NAME = 'outfit-accessory';

/** Kenney's own body geometry and material for each painted geometry, so an avatar (or a copy of it) can be dressed again. */
const originals = new WeakMap<
  THREE.BufferGeometry,
  { geometry: THREE.BufferGeometry; material: THREE.Material }
>();

/**
 * Paints the clothes of one avatar copy; call again to change colours.
 * Copies made with SkeletonUtils.clone share geometry, so the body geometry is cloned per copy.
 * Returns how many vertices each part got (a part missing here means the model was not split well).
 */
export function dressKenney(
  root: THREE.Object3D,
  outfit: Outfit,
): Map<OutfitPart, number> {
  const meshes: Record<string, THREE.SkinnedMesh> = {};
  root.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh) meshes[node.name] = node;
  });
  const body = meshes['body-mesh'];
  const head = meshes['head-mesh'];
  const counts = new Map<OutfitPart, number>();
  if (!body || !head) return counts;

  const painted = originals.get(body.geometry);
  const original = painted ?? {
    geometry: body.geometry,
    material: body.material as THREE.Material,
  };
  if (painted) {
    // A copy made from this avatar may still draw these; three.js uploads them again if so.
    body.geometry.dispose();
    (body.material as THREE.Material).dispose();
  }
  const geometry = original.geometry.clone();
  originals.set(geometry, original);
  const part = classify(geometry, body.skeleton, faceSwatch(head.geometry));

  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  const colors = new Float32Array(uv.count * 3).fill(1);
  const tint: Record<OutfitPart, THREE.Color> = {
    top: new THREE.Color(outfit.top),
    bottom: new THREE.Color(outfit.bottom),
    shoes: new THREE.Color(outfit.shoes),
  };
  for (let i = 0; i < uv.count; i++) {
    const p = part[i];
    if (!p) continue;
    counts.set(p, (counts.get(p) ?? 0) + 1);
    // Same place inside the swatch (keeps Kenney's soft gradient), but in the white pair: columns 14-15, band 3.
    const u = uv.getX(i) * 16;
    const column = Math.min(Math.floor(u), 15);
    uv.setXY(
      i,
      (14 + (column % 2) + (u - column)) / 16,
      0.75 + (uv.getY(i) % 0.25),
    );
    tint[p].toArray(colors, i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  body.geometry = geometry;
  const material = original.material.clone() as THREE.MeshStandardMaterial;
  material.vertexColors = true;
  body.material = material;
  return counts;
}

/** Puts a loaded accessory (glasses) on the avatar's head, replacing the last one. Pass undefined to take it off. */
export function wearAccessory(
  root: THREE.Object3D,
  accessory: THREE.Object3D | undefined,
): void {
  const head = root.getObjectByName('head');
  if (!head) return;
  head.getObjectByName(ACCESSORY_NAME)?.removeFromParent();
  if (!accessory) return;
  const item = accessory.clone();
  item.name = ACCESSORY_NAME;
  item.position.copy(GLASSES_OFFSET);
  // The map draws avatars with its own camera matrix, so Three's view culling would wrongly hide them.
  item.traverse((node) => (node.frustumCulled = false));
  head.add(item);
}

/** Skin colour = the biggest head swatch that starts right at the neck. */
function faceSwatch(geometry: THREE.BufferGeometry): number {
  const uv = geometry.getAttribute('uv');
  const position = geometry.getAttribute('position');
  const lowest = new Map<number, number>();
  const count = new Map<number, number>();
  for (let i = 0; i < uv.count; i++) {
    const s = swatchOf(uv.getX(i), uv.getY(i));
    lowest.set(s, Math.min(lowest.get(s) ?? Infinity, position.getY(i)));
    count.set(s, (count.get(s) ?? 0) + 1);
  }
  let best = -1;
  for (const [s, n] of count) {
    const start = lowest.get(s) ?? Infinity;
    const atNeck = start >= NECK_MIN && start <= NECK_MAX;
    if (atNeck && (best < 0 || n > (count.get(best) ?? 0))) best = s;
  }
  return best;
}

/** Which clothing part each vertex belongs to, judged per connected piece (mostly one face each). */
function classify(
  geometry: THREE.BufferGeometry,
  skeleton: THREE.Skeleton,
  skin: number,
): (OutfitPart | undefined)[] {
  const uv = geometry.getAttribute('uv');
  const position = geometry.getAttribute('position');
  const joints = geometry.getAttribute('skinIndex');
  const weights = geometry.getAttribute('skinWeight');
  const index = geometry.getIndex();
  if (!index) return [];

  // Group vertices into connected pieces.
  const parent = Array.from({ length: uv.count }, (_, i) => i);
  const find = (x: number): number =>
    parent[x] === x ? x : (parent[x] = find(parent[x]));
  for (let t = 0; t < index.count; t += 3) {
    const a = find(index.getX(t));
    parent[find(index.getX(t + 1))] = a;
    parent[find(index.getX(t + 2))] = a;
  }
  const pieces = new Map<number, number[]>();
  for (let i = 0; i < uv.count; i++) {
    const r = find(i);
    const list = pieces.get(r);
    if (list) list.push(i);
    else pieces.set(r, [i]);
  }

  /** Name of the bone that moves this vertex most, without -left/-right. */
  const bone = (i: number) => {
    let best = 0;
    for (let k = 1; k < 4; k++) {
      if (weights.getComponent(i, k) > weights.getComponent(i, best)) best = k;
    }
    const joint = skeleton.bones[joints.getComponent(i, best)];
    return joint ? joint.name.replace(/-(left|right)$/, '') : '';
  };
  const info = [...pieces.values()].map((vertices) => {
    const ys = vertices.map((i) => position.getY(i));
    const xs = vertices.map((i) => Math.abs(position.getX(i)));
    const zs = vertices.map((i) => position.getZ(i));
    return {
      vertices,
      bone: bone(vertices[0]),
      swatch: swatchOf(uv.getX(vertices[0]), uv.getY(vertices[0])),
      min: Math.min(...ys),
      max: Math.max(...ys),
      minX: Math.min(...xs),
      maxX: Math.max(...xs),
      minZ: Math.min(...zs),
      maxZ: Math.max(...zs),
    };
  });

  const part: (OutfitPart | undefined)[] = [];
  const assign = (piece: (typeof info)[number], p: OutfitPart) =>
    piece.vertices.forEach((i) => (part[i] = p));

  // Legs first. Soles keep their colour; bare shins are skin. Shoes are the colours that stay below
  // SHOE_TOP (the soles can share the shoe colour, so they are left out of that; shoes can share the skin
  // colour, but bare shins reach higher than SHOE_TOP). When shoes and trousers
  // share one colour (a suit, boots), shoes are the faces standing on the soles; a trouser hem flares out past them.
  // Some trousers use the skin swatch too; then that swatch reaches up to the hips, which bare shins never do.
  const legs = info.filter((x) => x.bone === 'leg');
  const soles = legs.filter((x) => x.min < SOLE_TOP);
  const aboveSoles = legs.filter((x) => x.min >= SOLE_TOP);
  const skinTrousers = legs.some((x) => x.swatch === skin && x.max > HIP);
  const legTop = new Map<number, number>();
  for (const piece of aboveSoles) {
    legTop.set(
      piece.swatch,
      Math.max(legTop.get(piece.swatch) ?? 0, piece.max),
    );
  }
  const isSole = (swatch: number) =>
    (legTop.get(swatch) ?? 0) <= SOLE_COLOUR_TOP;
  const shoeSwatches = new Set(
    [...legTop]
      .filter(([swatch, top]) => !isSole(swatch) && top <= SHOE_TOP)
      .map(([swatch]) => swatch),
  );
  const outline = {
    minX: Math.min(...soles.map((x) => x.minX)) - SOLE_FIT,
    maxX: Math.max(...soles.map((x) => x.maxX)) + SOLE_FIT,
    minZ: Math.min(...soles.map((x) => x.minZ)) - SOLE_FIT,
    maxZ: Math.max(...soles.map((x) => x.maxZ)) + SOLE_FIT,
  };
  const onSoles = (piece: (typeof info)[number]) =>
    piece.minX >= outline.minX &&
    piece.maxX <= outline.maxX &&
    piece.minZ >= outline.minZ &&
    piece.maxZ <= outline.maxZ;
  const pantsSwatches = new Set<number>();
  for (const piece of aboveSoles) {
    if (isSole(piece.swatch)) continue;
    const shoe =
      shoeSwatches.size > 0
        ? shoeSwatches.has(piece.swatch)
        : piece.max <= SHOE_TOP && onSoles(piece);
    if (shoe) assign(piece, 'shoes');
    else if (piece.swatch !== skin || skinTrousers) {
      assign(piece, 'bottom');
      // Socks and boot tops are bottom here, but only colours reaching the hips are trousers on the torso.
      if (piece.max > HIP) pantsSwatches.add(piece.swatch);
    }
  }

  // Arms and torso are decided per colour swatch, not per face: the arm is slanted and a glove, jacket or skirt
  // is a box of many faces, so a per-face cut-off would paint half a glove or half a jacket.
  const armStart = new Map<number, number>();
  for (const piece of info) {
    if (piece.bone !== 'arm') continue;
    const start = armStart.get(piece.swatch) ?? Infinity;
    armStart.set(piece.swatch, Math.min(start, piece.minX));
  }
  /** A sleeve colour starts at the shoulder; a glove colour only near the hand. */
  const isSleeve = (swatch: number) =>
    (armStart.get(swatch) ?? Infinity) < GLOVE_START;
  for (const piece of info) {
    const sleeve = piece.swatch !== skin && isSleeve(piece.swatch);
    if (piece.bone === 'arm' && sleeve) assign(piece, 'top');
  }

  const torso = new Map<number, typeof info>();
  for (const piece of info) {
    if (piece.bone !== 'torso' || piece.swatch === skin) continue;
    const list = torso.get(piece.swatch);
    if (list) list.push(piece);
    else torso.set(piece.swatch, [piece]);
  }
  for (const [swatch, pieces] of torso) {
    const lowest = Math.min(...pieces.map((x) => x.min));
    const widest = Math.max(...pieces.map((x) => x.maxX));
    const upper = pieces.filter((x) => x.max > WAIST);
    // A naive hem-height rule that fits the 13 Kenney humans; tests/outfit.html checks it.
    const skirt =
      upper.length === 0 &&
      lowest > SKIRT_HEM_MIN &&
      lowest < SKIRT_HEM_MAX &&
      widest >= SKIRT_MIN_HALF_WIDTH;
    // Measured above the waist only: suspenders share their colour with a belt that is wide below it.
    const wraps =
      Math.max(0, ...upper.map((x) => x.maxX)) >= GARMENT_MIN_HALF_WIDTH;
    let p: OutfitPart | undefined;
    let targets = pieces;
    // The shirt shares its colour with the sleeves; a dress or a suit jacket over the hips stays with it.
    if (isSleeve(swatch)) p = 'top';
    else if (pantsSwatches.has(swatch)) {
      // Trousers reach up over the hips; a tie in the trouser colour hangs above the waist and stays.
      p = 'bottom';
      targets = pieces.filter((x) => x.max <= WAIST);
    } else if (skirt) p = 'bottom';
    // A vest or jacket in another colour wraps the body above the waist.
    else if (wraps) p = 'top';
    // Anything else keeps its colour: belts, buckles, suspenders, badges, ties, necklaces.
    if (p) for (const piece of targets) assign(piece, p);
  }
  return part;
}
