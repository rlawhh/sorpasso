import { loadMini } from '../../twin/miniRunner';
import { formatKm } from '../upload/totals';
import {
  openRace,
  raceScore,
  unknownPlace,
  type RaceMoment,
  type RaceScreen,
  type RaceVoice,
} from '../versus/groupScreen';
import type { VersusOptions } from '../versus/pairScreen';
import { createArena, type ArenaSpot } from './arena';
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

export interface BattleOptions extends VersusOptions {
  /** Seconds the race takes to play; left out, by the length of the course. */
  seconds?: number;
  /** Milliseconds from one count to the next before the start. */
  beat?: number;
}

const BEAT_MS = 800;
const COUNT = ['3', '2', '1', '출발!'];
/** A short course is over quickly, a long one takes its time, and none outstays the patience of whoever watches. */
const raceSeconds = (total: number) =>
  Math.min(60, Math.max(24, 16 + total / 250));

/**
 * What a game writes over its picture: my place in large, everyone on the way from start to finish, the standings,
 * a name over every head, and the words shouted in the middle (the count, an overtaking, the finish).
 */
function createHud(names: readonly string[], colours: readonly string[]) {
  const element = document.createElement('div');
  element.className = 'bt-hud';
  // The title and the lanes say the same in words.
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = `
    <div class="bt-me"><b>–</b><span>등 / ${names.length}</span></div>
    <div class="bt-way">${names.map(() => '<i class="bt-pin"></i>').join('')}<em></em></div>
    <aside class="bt-board"><h2>지금 순위</h2><ol style="--n:${names.length}">${names
      .map(() => '<li><b></b><i></i><span></span><small></small></li>')
      .join('')}</ol></aside>
    <b class="bt-count"></b>
    <b class="bt-shout"></b>`;
  const find = <T extends HTMLElement>(selector: string) =>
    element.querySelector<T>(selector)!;
  const rows = [...element.querySelectorAll('li')].map((row, i) => {
    const [place, dot, name, note] = row.children as unknown as HTMLElement[];
    dot.style.background = colours[i];
    name.textContent = names[i];
    return { row, place, note };
  });
  const pins = [...element.querySelectorAll<HTMLElement>('.bt-pin')];
  pins.forEach((pin, i) => {
    pin.style.background = colours[i];
    // Mine lies on top and is the one that is named.
    pin.style.zIndex = String(names.length - i);
    if (i === 0) pin.classList.add('bt-mine');
  });
  const tags = names.map((name, i) => {
    const tag = document.createElement('span');
    tag.className = i ? 'bt-tag' : 'bt-tag bt-mine';
    tag.setAttribute('aria-hidden', 'true');
    tag.textContent = name;
    return tag;
  });
  /** Says a word in the middle with a pop; said again, it pops again. */
  const say = (where: HTMLElement, word: string): void => {
    where.textContent = word;
    where.classList.remove('bt-pop');
    if (!word) return;
    void where.offsetWidth;
    where.classList.add('bt-pop');
  };
  /** Where the race stood the last time, to tell a step of the race from a jump made by hand. */
  let before: { at: number; place: number } | null = null;

  return {
    element,
    tags,
    count: (word: string) => say(find('.bt-count'), word),
    /** Puts the names over the heads. */
    place(spots: readonly ArenaSpot[]): void {
      spots.forEach(({ x, head }, i) => {
        tags[i].style.transform =
          `translate(${x}px, ${head}px) translate(-50%, -100%)`;
      });
    },
    show(moment: RaceMoment): void {
      const { at, total, starting } = moment;
      const places = starting ? names.map(() => 0) : ranks(raceScore(moment));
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
      // The way back into the ceremony shows once the race is over.
      element.classList.toggle('bt-over', moment.atEnd);
      find('.bt-me b').textContent = places[0] ? String(places[0]) : '–';
      find('.bt-me').classList.toggle('bt-none', !places[0]);
      pins.forEach((pin, i) => {
        const share = (at + (moment.metres[i] ?? 0)) / total;
        pin.style.left = `${(Math.min(Math.max(share, 0), 1) * 100).toFixed(1).replace(/\.0$/, '')}%`;
      });
      find('.bt-way em').textContent = `${formatKm(at)} / ${formatKm(total)}`;
      // My place changed while the race was running (a small step forward, not a jump by hand): that is shouted.
      const mine = places[0];
      const step = before ? at - before.at : 0;
      if (
        before &&
        step > 0 &&
        step < total * 0.02 &&
        mine > 0 &&
        before.place > 0 &&
        mine !== before.place &&
        at < total
      )
        say(
          find('.bt-shout'),
          mine < before.place ? `추월! ${mine}등` : `${mine}등으로 밀렸어요`,
        );
      before = { at, place: mine };
    },
  };
}

/** Two to four people run side by side, in the order they were entered. The first one is me. */
export function openBattleScreen(
  root: HTMLElement,
  entrants: readonly Entrant[],
  { seconds, beat = BEAT_MS, onClose, ...options }: BattleOptions = {},
): RaceScreen {
  const versus = raceOf(entrants);
  // A line has the colour of its runner's shirt, also when a twin brings its own.
  const colours = entrants.map((entrant, lane) => lookOf(entrant, lane).shirt);
  const hud = createHud(
    entrants.map(({ name }, lane) => cleanName(name, lane)),
    colours,
  );
  const cast = (lane: number) =>
    loadMini({
      ...lookOf(entrants[lane], lane),
      // ponytail: sized once, when the screen opens; turning a phone or resizing across the limit keeps that size.
      tall: window.innerWidth <= PHONE_PX ? PHONE_TALL_M : undefined,
    });

  // What is still to come by the clock: the counts, the ceremony after the finish.
  let coming: number[] = [];
  const later = (act: () => void, ms: number) =>
    coming.push(window.setTimeout(act, ms));
  const callOff = (): void => {
    coming.forEach((timer) => clearTimeout(timer));
    coming = [];
    hud.count('');
  };
  /** Everyone to the start line, the count, and off. */
  const countdown = (go: () => void): (() => void) => {
    callOff();
    screen.playback.seek(0);
    COUNT.forEach((word, k) => {
      const call = (): void => {
        hud.count(word);
        if (k === COUNT.length - 1) go();
      };
      if (k) later(call, k * beat);
      else call();
    });
    later(() => hud.count(''), COUNT.length * beat);
    return callOff;
  };
  const ceremony = (): void => {
    openPodium(screen.element, entrants, versus, {
      again: () => countdown(() => screen.playback.start()),
      leave: () => screen.close(),
    });
  };

  const voice: RaceVoice = {
    ...BATTLE,
    // Asked once for every moment shown, so the game's writing follows the same moments as the title.
    title(moment, distance) {
      hud.show(moment);
      return BATTLE.title(moment, distance);
    },
    colours,
    seconds: seconds ?? raceSeconds(versus.total),
    after: { label: '결과 보기', open: ceremony },
    cast,
    track: (canvas, count, widest, total) =>
      createArena(canvas, { count, widest, total, cast, onDraw: hud.place }),
    launch: countdown,
    // The finish is a moment of its own; then the ceremony comes without being asked for.
    ended() {
      hud.count('도착!');
      later(() => {
        hud.count('');
        ceremony();
      }, beat * 2);
    },
  };
  const screen = openRace(root, versus, voice, {
    backTo: '참가자',
    ...options,
    onClose() {
      callOff();
      onClose?.();
    },
  });
  // The look of a game (battle.css); the podium opens inside it and shares it.
  screen.element.classList.add('vs-battle');
  screen.element.append(hud.element);
  screen.element.querySelector('.vs-stage')?.append(...hud.tags);
  // Whoever takes the race in hand is not counted at.
  const plot = screen.element.querySelector('.plot');
  for (const taking of ['pointerdown', 'keydown'])
    plot?.addEventListener(taking, callOff, true);
  return screen;
}
