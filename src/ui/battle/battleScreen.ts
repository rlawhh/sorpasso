import { loadMini } from '../../twin/miniRunner';
import {
  openRace,
  raceScore,
  unknownPlace,
  type RaceMoment,
  type RaceVoice,
} from '../versus/groupScreen';
import type { VersusOptions, VersusScreen } from '../versus/pairScreen';
import {
  behindText,
  cleanName,
  lookOf,
  raceOf,
  ranks,
  type Entrant,
} from './entrants';
import { openPodium } from './podiumScreen';
import './battle.css';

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

/**
 * The standings beside the track, as a game shows them: one row a runner, and a row slides to its place when the
 * order changes. The rows stay in the order people were entered; `--at` says where each one stands.
 */
function createBoard(names: readonly string[], colours: readonly string[]) {
  const element = document.createElement('aside');
  element.className = 'bt-board';
  // The title and the lanes say the same in words.
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = `<h2>지금 순위</h2><ol style="--n:${names.length}">${names
    .map(() => '<li><b></b><i></i><span></span><small></small></li>')
    .join('')}</ol>`;
  const rows = [...element.querySelectorAll('li')].map((row, i) => {
    const [place, dot, name, note] = row.children as unknown as HTMLElement[];
    dot.style.background = colours[i];
    name.textContent = names[i];
    return { row, place, note };
  });
  return {
    element,
    show(moment: RaceMoment): void {
      const places = moment.starting
        ? names.map(() => 0)
        : ranks(raceScore(moment));
      // By place, those without one last; people who share a place keep the order they were entered in.
      const order = names
        .map((_, i) => i)
        .sort(
          (a, b) =>
            (places[a] || names.length + 1) - (places[b] || names.length + 1) ||
            a - b,
        );
      rows.forEach(({ row, place, note }, i) => {
        row.style.setProperty('--at', String(order.indexOf(i)));
        row.classList.toggle('bt-first', places[i] === 1);
        place.textContent = places[i] ? String(places[i]) : '–';
        note.textContent =
          BATTLE.lane(i, moment).replace(/^\d+등( · )?/, '') || '선두';
      });
    },
  };
}

/** Two to four people run side by side, in the order they were entered. The first one is me. */
export function openBattleScreen(
  root: HTMLElement,
  entrants: readonly Entrant[],
  options: VersusOptions = {},
): VersusScreen {
  const versus = raceOf(entrants);
  // A line has the colour of its runner's shirt, also when a twin brings its own.
  const colours = entrants.map((entrant, lane) => lookOf(entrant, lane).shirt);
  const board = createBoard(
    entrants.map(({ name }, lane) => cleanName(name, lane)),
    colours,
  );
  const voice: RaceVoice = {
    ...BATTLE,
    // Asked once for every moment shown, so the board follows the same moments as the title.
    title(moment, distance) {
      board.show(moment);
      return BATTLE.title(moment, distance);
    },
    colours,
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
  screen.element.querySelector('.vs-stage')?.after(board.element);
  return screen;
}
