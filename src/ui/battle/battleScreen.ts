import type { KenneyCharacter } from '../../outfit/kenneyOutfit';
import { loadMini } from '../../twin/miniRunner';
import type { UploadedRecord } from '../upload/records';
import { openRace, raceScore, type RaceVoice } from '../versus/groupScreen';
import type { VersusOptions, VersusScreen } from '../versus/pairScreen';
import { tableColumns } from '../versus/splitTable';
import { SHIRTS } from '../versus/stage';
import { setAgainst } from '../versus/versusData';

/** One person in a battle: their run and what to call them. */
export interface Entrant {
  name: string;
  record: UploadedRecord;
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

/** Places, 1 for the highest score. Equal scores share a place, and the next one is skipped. */
export function ranks(score: readonly number[]): number[] {
  return score.map((own) => 1 + score.filter((other) => other > own).length);
}

/** A battle: everyone has a place, and what is said is how far behind the first one they are. */
const BATTLE: RaceVoice = {
  label: '대결',
  title(moment, distance) {
    const { names, starting, atEnd, finished } = moment;
    if (starting) return '다 같이 출발해요';
    const place = ranks(raceScore(moment));
    const first = names.filter((_, i) => place[i] === 1);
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
    const place = ranks(score)[i];
    const behind = Math.max(...score) - score[i];
    return place === 1
      ? '1등'
      : `${place}등 · ${behind}${moment.finished ? '초' : ' m'} 뒤`;
  },
  cast: (lane) =>
    loadMini({
      character: CAST[lane],
      shirt: SHIRTS[lane],
      // ponytail: sized once, when the screen opens; turning a phone or resizing across the limit keeps that size.
      tall: window.innerWidth <= PHONE_PX ? PHONE_TALL_M : undefined,
    }),
};

/** Two to four people run side by side, in the order they were entered. The first one is me. */
export function openBattleScreen(
  root: HTMLElement,
  entrants: readonly Entrant[],
  options: VersusOptions = {},
): VersusScreen {
  const versus = setAgainst(
    entrants.map(({ record }) => record),
    entrants.map(({ name }, lane) => cleanName(name, lane)),
    tableColumns(),
  );
  return openRace(root, versus, BATTLE, { backTo: '참가자', ...options });
}
