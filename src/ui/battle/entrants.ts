import { readLook } from './looks';
import type { KenneyCharacter } from '../../outfit/kenneyOutfit';
import type { TwinFile } from '../../parse/twinFile';
import type { MiniLook } from '../../twin/miniRunner';
import { readRun, trackRun, type Run } from '../course/run';
import type { UploadedRecord } from '../upload/records';
import { tableColumns } from '../versus/splitTable';
import { SHIRTS } from '../versus/stage';
import { setAgainst, type Versus } from '../versus/versusData';

/**
 * One person in a battle and what to call them: with a record of my own kind (a GPX or FIT file), or with the twin
 * file a friend sent, which brings its run, its character and its clothes.
 */
export type Entrant =
  | { name: string; record: UploadedRecord }
  | {
      name: string;
      twin: TwinFile;
      /** '' when it was not picked as a file just now but taken from the ones kept in the browser. */
      fileName: string;
      /** Its id in the browser's store, when it is kept there. */
      keptId?: string;
    };

/** What an entrant ran, ready for the race. */
export const entrantRun = (entrant: Entrant): Run =>
  'twin' in entrant ? trackRun(entrant.twin.record) : readRun(entrant.record);

/** Who stands in an entrant's lane: a twin as its file says, anyone else in the colour of the lane. */
export function lookOf(entrant: Entrant, lane: number): MiniLook {
  // My own record runs as the twin I picked for it, when I did.
  if (!('twin' in entrant))
    return (
      readLook(entrant.record.id) ?? {
        character: CAST[lane],
        shirt: SHIRTS[lane],
      }
    );
  const { characterId, outfit, accessory } = entrant.twin;
  return {
    character: characterId,
    shirt: outfit.top,
    bottom: outfit.bottom,
    shoes: outfit.shoes,
    ...(accessory ? { accessory } : {}),
  };
}

export const MAX_ENTRANTS = 4;
const NAME_LENGTH = 10;
/** Who stands in each lane. Four that are easy to tell apart at a glance. */
const CAST: KenneyCharacter[] = ['male-f', 'female-a', 'male-c', 'female-d'];

/** What a lane is called when its name is left empty: the first lane is mine. */
export const defaultName = (lane: number) => (lane ? `친구 ${lane}` : '나');

/**
 * A name as it may be shown. Names are typed in (and will come out of files friends send), and the screen builds
 * its markup from them, so anything that could start a tag or an entity is dropped here.
 */
export function cleanName(name: string, lane: number): string {
  const clean = name
    .replace(/[<>&"']/g, '')
    .trim()
    .slice(0, NAME_LENGTH)
    .trim();
  return clean || defaultName(lane);
}

/**
 * Places, 1 for the highest score. Only scores that are really equal share a place, and the next one is skipped.
 * Someone without a score (GPS lost just then) has no place: 0.
 */
export function ranks(score: readonly (number | null)[]): number[] {
  return score.map((own) =>
    own === null
      ? 0
      : 1 + score.filter((other) => other !== null && other > own).length,
  );
}

/** How far behind, as it is shown: whole numbers, but tenths under a second so that "2등 · 0초 뒤" never appears. */
export function behindText(behind: number, inSeconds: boolean): string {
  if (!inSeconds) {
    if (behind >= 1000) return `${(behind / 1000).toFixed(1)} km 뒤`;
    return behind < 0.5 ? '바로 뒤' : `${Math.round(behind)} m 뒤`;
  }
  return `${behind < 1 ? behind.toFixed(1) : Math.round(behind)}초 뒤`;
}

/** The entrants set against the first of them, under their names as they may be shown. */
export function raceOf(entrants: readonly Entrant[]): Versus {
  return setAgainst(
    entrants.map(entrantRun),
    entrants.map(({ name }, lane) => cleanName(name, lane)),
    tableColumns(),
  );
}
