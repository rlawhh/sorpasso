import type { KenneyCharacter } from '../../outfit/kenneyOutfit';
import type { TwinFile } from '../../parse/twinFile';
import { loadMini, type MiniLook } from '../../twin/miniRunner';
import { readRun, trackRun, type Run } from '../course/run';
import type { UploadedRecord } from '../upload/records';
import {
  openRace,
  raceScore,
  unknownPlace,
  type RaceVoice,
} from '../versus/groupScreen';
import type { VersusOptions, VersusScreen } from '../versus/pairScreen';
import { tableColumns } from '../versus/splitTable';
import { SHIRTS } from '../versus/stage';
import { setAgainst } from '../versus/versusData';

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
  if (!('twin' in entrant))
    return { character: CAST[lane], shirt: SHIRTS[lane] };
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

/** Must match the phone layout in versus.css. There the lanes are short, so the characters are smaller. */
const PHONE_PX = 820;
const PHONE_TALL_M = 0.86;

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
function behindText(behind: number, inSeconds: boolean): string {
  if (!inSeconds)
    return behind < 0.5 ? '바로 뒤' : `${Math.round(behind)} m 뒤`;
  return `${behind < 1 ? behind.toFixed(1) : Math.round(behind)}초 뒤`;
}

/** A battle: everyone has a place, and what is said is how far behind the first one they are. */
const BATTLE: Omit<RaceVoice, 'cast'> = {
  label: '대결',
  title(moment, distance) {
    const { names, starting, atEnd, finished } = moment;
    if (starting) return '다 같이 출발해요';
    const place = ranks(raceScore(moment));
    const first = names.filter((_, i) => place[i] === 1);
    if (first.length === 0) return 'GPS가 끊긴 곳이라 순위를 알 수 없어요';
    if (first.length > 1) return `${first.join('·')}, 나란히 1등이에요`;
    if (finished) return `${first[0]}, 1등으로 들어왔어요`;
    // Different courses end where the shortest one does: nobody has "come in" there.
    return atEnd
      ? `${first[0]}, ${distance}까지 1등이에요`
      : `${first[0]}, 1등으로 달리고 있어요`;
  },
  aside: () => '',
  lane(i, moment) {
    if (moment.starting) return '출발';
    const score = raceScore(moment);
    const own = score[i];
    if (own === null) return unknownPlace(moment, i);
    const place = ranks(score)[i];
    const best = Math.max(...score.map((value) => value ?? -Infinity));
    return place === 1
      ? '1등'
      : `${place}등 · ${behindText(best - own, moment.finished)}`;
  },
};

/** Two to four people run side by side, in the order they were entered. The first one is me. */
export function openBattleScreen(
  root: HTMLElement,
  entrants: readonly Entrant[],
  options: VersusOptions = {},
): VersusScreen {
  const versus = setAgainst(
    entrants.map(entrantRun),
    entrants.map(({ name }, lane) => cleanName(name, lane)),
    tableColumns(),
  );
  const voice: RaceVoice = {
    ...BATTLE,
    // A line has the colour of its runner's shirt, also when a twin brings its own.
    colours: entrants.map((entrant, lane) => lookOf(entrant, lane).shirt),
    cast: (lane) =>
      loadMini({
        ...lookOf(entrants[lane], lane),
        // ponytail: sized once, when the screen opens; turning a phone or resizing across the limit keeps that size.
        tall: window.innerWidth <= PHONE_PX ? PHONE_TALL_M : undefined,
      }),
  };
  return openRace(root, versus, voice, { backTo: '참가자', ...options });
}
