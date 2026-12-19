import { loadMini } from '../../twin/miniRunner';
import {
  openRace,
  raceScore,
  unknownPlace,
  type RaceVoice,
} from '../versus/groupScreen';
import type { VersusOptions, VersusScreen } from '../versus/pairScreen';
import { behindText, lookOf, raceOf, ranks, type Entrant } from './entrants';
import { openPodium } from './podiumScreen';

export * from './entrants';

/** Must match the phone layout in versus.css. There the lanes are short, so the characters are smaller. */
const PHONE_PX = 820;
const PHONE_TALL_M = 0.86;

/** A battle: everyone has a place, and what is said is how far behind the first one they are. */
const BATTLE: Omit<RaceVoice, 'cast' | 'after' | 'colours'> = {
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
  const versus = raceOf(entrants);
  const voice: RaceVoice = {
    ...BATTLE,
    // A line has the colour of its runner's shirt, also when a twin brings its own.
    colours: entrants.map((entrant, lane) => lookOf(entrant, lane).shirt),
    after: {
      label: '시상대 보기',
      open: (screen) => openPodium(screen, entrants, versus),
    },
    cast: (lane) =>
      loadMini({
        ...lookOf(entrants[lane], lane),
        // ponytail: sized once, when the screen opens; turning a phone or resizing across the limit keeps that size.
        tall: window.innerWidth <= PHONE_PX ? PHONE_TALL_M : undefined,
      }),
  };
  const screen = openRace(root, versus, voice, {
    backTo: '참가자',
    ...options,
  });
  // The dark look of a battle (theme.css); the podium opens inside it and takes it over.
  screen.element.classList.add('vs-battle');
  return screen;
}
