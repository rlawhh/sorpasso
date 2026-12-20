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
 * Keeps an order of places until a new one has stood for `ms`: two runners side by side swap places many times a
 * second in noisy GPS, and neither the board nor the shouts should follow every one of those. `atOnce` takes the
 * new order immediately (a jump made by hand, the start, the finish).
 */
export function holdPlaces(
  ms: number,
  now: () => number = performance.now.bind(performance),
) {
  let held: number[] | null = null;
  let trying: { key: string; since: number } | null = null;
  return (places: number[], atOnce: boolean): number[] => {
    const key = places.join();
    if (atOnce || !held || key === held.join()) {
      trying = null;
      held = places;
      return held;
    }
    if (trying?.key !== key) trying = { key, since: now() };
    if (now() - trying.since < ms) return held;
    trying = null;
    held = places;
    return held;
  };
}
const HOLD_MS = 400;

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
    // A long name is cut short over the head: the whole of it can still be read.
    tag.title = name;
    return tag;
  });
  /** Says a word in the middle with a pop; said again, it pops again. */
  const say = (where: HTMLElement, word: string): void => {
    where.textContent = word;
    where.classList.remove('bt-pop');
    where.classList.toggle('bt-word', word.length > 1);
    if (!word) return;
    void where.offsetWidth;
    where.classList.add('bt-pop');
  };
  /** Puts up the banner for a moment. Called again while it is up, it only changes its words and stays. */
  let shouting = 0;
  const shout = (word: string): void => {
    const where = find('.bt-shout');
    where.textContent = word;
    where.classList.add('bt-pop');
    clearTimeout(shouting);
    shouting = window.setTimeout(() => where.classList.remove('bt-pop'), 1250);
  };
  /** My place the last time it was shown, to shout when it changes. */
  let before = 0;
  const settle = holdPlaces(HOLD_MS);
  /** How wide each name is, measured once they are on the page. */
  let widths: number[] | null = null;

  return {
    element,
    tags,
    count: (word: string) => say(find('.bt-count'), word),
    /** Puts the names over the heads. */
    place(spots: readonly ArenaSpot[]): void {
      if (!widths && tags[0].offsetWidth > 0)
        widths = tags.map((tag) => tag.offsetWidth);
      // Left to right: a name that would lie on the one before it goes up a line.
      const order = spots
        .map((_, i) => i)
        .sort((a, b) => spots[a].x - spots[b].x);
      let right = -Infinity;
      let lift = 0;
      for (const i of order) {
        const half = (widths?.[i] ?? 0) / 2;
        lift = spots[i].x - half < right + 6 ? lift + 26 : 0;
        right = spots[i].x + half;
        tags[i].style.transform =
          `translate(${spots[i].x}px, ${spots[i].head - lift}px) translate(-50%, -100%)`;
      }
    },
    /** `playing`: the race is running by itself, so an order must stand a moment before it is taken up. */
    show(moment: RaceMoment, playing: boolean): void {
      const { at, total, starting } = moment;
      const places = settle(
        starting ? names.map(() => 0) : ranks(raceScore(moment)),
        !playing || starting || moment.atEnd,
      );
      // By place, those without one last; people who share a place keep the order they were entered in.
      const order = names
        .map((_, i) => i)
        .sort(
          (a, b) =>
            (places[a] || names.length + 1) - (places[b] || names.length + 1) ||
            a - b,
        );
      rows.forEach(({ row, place, note }, i) => {
        row.style.transform = `translateY(${order.indexOf(i) * 50}px)`;
        row.classList.toggle('bt-first', places[i] === 1);
        place.textContent = places[i] ? String(places[i]) : '–';
        // The distance is of this very moment; who is called the leader follows the place that is shown.
        const behind = BATTLE.lane(i, moment).replace(/^\d+등( · )?/, '');
        note.textContent = places[i] === 1 ? '선두' : behind || '바로 뒤';
      });
      // The way back into the ceremony shows once the race is over.
      element.classList.toggle('bt-over', moment.atEnd);
      const mine = places[0];
      const me = find('.bt-me b');
      if (me.textContent !== (mine ? String(mine) : '–'))
        me.textContent = mine ? String(mine) : '–';
      find('.bt-me').classList.toggle('bt-none', !mine);
      pins.forEach((pin, i) => {
        const share = (at + (moment.metres[i] ?? 0)) / total;
        pin.style.left = `${(Math.min(Math.max(share, 0), 1) * 100).toFixed(1).replace(/\.0$/, '')}%`;
      });
      find('.bt-way em').textContent = `${formatKm(at)} / ${formatKm(total)}`;
      // My place changed while the race was running: that is shouted.
      if (playing && mine > 0 && before > 0 && mine !== before && at < total)
        shout(mine < before ? `추월! ${mine}등` : `${mine}등으로 밀렸어요`);
      before = mine;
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

  /** The race screen, once it is there: the first moments are shown while it is still being made. */
  let live: RaceScreen | undefined = undefined;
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
    // Asked for while the finish was still being shown: the one that was coming by itself is called off.
    callOff();
    if (screen.element.querySelector('.podium-screen')) return;
    screen.playback.stop();
    openPodium(screen.element, entrants, versus, {
      again: () => countdown(() => screen.playback.start()),
      leave: () => screen.close(),
    });
  };

  const voice: RaceVoice = {
    ...BATTLE,
    // Asked once for every moment shown, so the game's writing follows the same moments as the title.
    title(moment, distance) {
      hud.show(moment, live?.playback.playing ?? false);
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
  live = screen;
  // The look of a game (battle.css); the podium opens inside it and shares it.
  screen.element.classList.add('vs-battle');
  screen.element.append(hud.element);
  screen.element.querySelector('.vs-stage')?.append(...hud.tags);
  // Whoever takes the race in hand is not counted at.
  const plot = screen.element.querySelector('.plot');
  for (const taking of ['pointerdown', 'keydown'])
    plot?.addEventListener(taking, callOff, true);
  // Pressing play during the count means "go": the race starts, and the count stops with it.
  const play = screen.element.querySelector<HTMLElement>('.vs-play');
  play?.addEventListener('click', callOff, true);
  // The hand rests on play, so Space stops and starts the race (on the way back it would leave it).
  play?.focus({ preventScroll: true });
  return screen;
}
