import {
  KENNEY_CHARACTERS,
  type KenneyCharacter,
} from '../../outfit/kenneyOutfit';

/** What I choose for my twin: who it is and what it wears. Colours are "#rrggbb". */
export interface TwinLook {
  character: KenneyCharacter;
  shirt: string;
  /** Left out, the trousers and shoes everybody wears. */
  bottom?: string;
  shoes?: string;
}

/** Every record keeps the twin that was picked for it, in this browser. */
const KEY = 'sorpasso.look.';
const COLOUR = /^#[0-9a-f]{6}$/i;

/** The twin picked for a record, or null when none was (or what is kept cannot be read). */
export function readLook(id: string): Required<TwinLook> | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY + id) ?? 'null');
    if (typeof kept !== 'object' || kept === null) return null;
    const { character, shirt, bottom, shoes } = kept as Record<string, unknown>;
    const colours = [shirt, bottom, shoes];
    if (
      !KENNEY_CHARACTERS.includes(character as KenneyCharacter) ||
      !colours.every(
        (colour): colour is string =>
          typeof colour === 'string' && COLOUR.test(colour),
      )
    )
      return null;
    return {
      character: character as KenneyCharacter,
      shirt: colours[0],
      bottom: colours[1],
      shoes: colours[2],
    };
  } catch {
    // No store (a private window), or something else's writing under this name.
    return null;
  }
}

export function writeLook(id: string, look: Required<TwinLook>): void {
  try {
    localStorage.setItem(KEY + id, JSON.stringify(look));
  } catch (error) {
    // The twin still shows and exports as picked; it is only not there the next time.
    console.error(error);
  }
}

/** What my human twin wears: the one on home and in comparisons. Colours are "#rrggbb". */
export interface PersonLook {
  shirt: string;
  bottom: string;
  shoes: string;
}

/** What my human twin has on until something is picked for it. */
export const PLAIN_PERSON: PersonLook = {
  shirt: '#ffffff',
  bottom: '#33373a',
  shoes: '#33373a',
};

/** Kept apart from the battle's twin: each of the two keeps its own colours for a record. */
const PERSON_KEY = 'sorpasso.person.';

/** The clothes picked for a record's human twin, or null when none were (or what is kept cannot be read). */
export function readPerson(id: string): PersonLook | null {
  try {
    const kept: unknown = JSON.parse(
      localStorage.getItem(PERSON_KEY + id) ?? 'null',
    );
    if (typeof kept !== 'object' || kept === null) return null;
    const { shirt, bottom, shoes } = kept as Record<string, unknown>;
    const isColour = (colour: unknown): colour is string =>
      typeof colour === 'string' && COLOUR.test(colour);
    return isColour(shirt) && isColour(bottom) && isColour(shoes)
      ? { shirt, bottom, shoes }
      : null;
  } catch {
    return null;
  }
}

export function writePerson(id: string, look: PersonLook): void {
  try {
    localStorage.setItem(PERSON_KEY + id, JSON.stringify(look));
  } catch (error) {
    console.error(error);
  }
}
