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
