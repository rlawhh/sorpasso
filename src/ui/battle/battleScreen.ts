import { loadMini } from '../../twin/miniRunner';
import {
  openRace,
  raceScore,
  unknownPlace,
  type RaceMoment,
  type RaceScreen,
  type RaceVoice,
} from '../versus/groupScreen';
import type { VersusOptions } from '../versus/pairScreen';
import { createArena, nameHeads, type Arena, type ArenaSpot } from './arena';
import {
  arrivalsOf,
  behindText,
  cleanName,
  lookOf,
  raceOf,
  ranks,
  type Entrant,
} from './entrants';
import { battleOf, keepBattle } from './battleHistory';
import { openPodium } from './podiumScreen';
import './battle.css';

export * from './entrants';

/** A battle: everyone has a place, and what is said is how far behind the first one they are. */
const BATTLE = {
  label: '대결',
  /** `place`: the places as the board shows them, so that both say the same. */
  title(
    moment: RaceMoment,
    distance: string,
    place: readonly number[],
  ): string {
    const { names, starting, atEnd, since, finished } = moment;
    if (starting) return '다 같이 출발해요';
    const first = names.filter((_, i) => place[i] === 1);
    if (first.length === 0) return 'GPS가 끊긴 곳이라 순위를 알 수 없어요';
    if (first.length > 1) return `${first.join(', ')} 나란히 1등이에요`;
    if (since[place.indexOf(1)] === null)
      return `${first[0]}, 1등으로 달리고 있어요`;
    // Different courses end where the shortest one does: that is said once everyone has covered it.
    return atEnd && !finished
      ? `${first[0]}, ${distance}까지 1등이에요`
      : `${first[0]}, 1등으로 들어왔어요`;
  },
  aside: () => '',
  lane(i: number, moment: RaceMoment): string {
    if (moment.starting) return '출발';
    const score = raceScore(moment);
    const own = score[i];
    // In, but nobody saw when: there is no time to give a place for.
    if (own === null)
      return moment.since[i] === null ? unknownPlace(moment, i) : '순위 없음';
    const place = ranks(score)[i];
    if (place === 1) return '1등';
    // Once the first one is in, the others have so much of the course before them; in the end only the time counts.
    if (moment.since[i] === null && moment.since.some((in_) => in_ !== null)) {
      const left = moment.total - moment.covered[i];
      return `${place}등, ${left < 1 ? '곧 도착' : `${Math.round(left)} m 남음`}`;
    }
    const best = Math.max(...score.map((value) => value ?? -Infinity));
    return `${place}등, ${behindText(best - own, moment.since[i] !== null)}`;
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
/** The camera is round at the race this many beats after the count began, just before they are off. */
const SWING_BEATS = 2.8;
/** A short course is over in 18 seconds, 10 km and more in 30: none outstays the patience of whoever watches. */
export const raceSeconds = (total: number) =>
  Math.min(30, Math.max(18, 16.5 + total / 740));
/** How fast a race may be watched. */
const RATES = [1, 2, 4];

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
const ROW_PX = 44;
function createHud(names: readonly string[], colours: readonly string[]) {
  const element = document.createElement('div');
  element.className = 'bt-hud';
  // The title and the lanes say the same in words.
  element.setAttribute('aria-hidden', 'true');
  element.innerHTML = `
    <div class="bt-me"><small>${names.length}명 중</small><b>–</b><span>등</span></div>
    <div class="bt-way"><small>출발</small><div>${names.map(() => '<i class="bt-pin"></i>').join('')}</div><small>도착</small></div>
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
  const say = (where: HTMLElement, word: string, who = ''): void => {
    where.textContent = word;
    if (who) {
      const name = document.createElement('small');
      name.textContent = who;
      where.prepend(name);
    }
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
  /** Who was in the last time it was shown, to call out who comes in. */
  let arrived = names.map(() => true);
  const settle = holdPlaces(HOLD_MS);
  const over = nameHeads(tags);
  return {
    element,
    tags,
    count: (word: string) => say(find('.bt-count'), word),
    place(
      spots: readonly ArenaSpot[],
      { top, bottom }: { top: number; bottom: number },
    ): void {
      over(spots);
      // Half the height of the words, and a little air.
      const room = element.clientHeight * 0.105;
      find('.bt-count').style.setProperty(
        '--clear',
        `${top > 108 + room * 1.85 ? top - room : bottom + room}px`,
      );
    },
    /** `playing`: the race is running by itself, so an order must stand a moment before it is taken up. */
    show(moment: RaceMoment, playing: boolean): number[] {
      const { total, starting, since } = moment;
      const places = settle(
        starting ? names.map(() => 0) : ranks(raceScore(moment)),
        !playing ||
          starting ||
          moment.atEnd ||
          since.some((in_) => in_ !== null),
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
        row.style.transform = `translateY(${order.indexOf(i) * ROW_PX}px)`;
        row.classList.toggle('bt-first', places[i] === 1);
        place.textContent = places[i] ? String(places[i]) : '–';
        // The distance is of this very moment; who is called the leader follows the place that is shown.
        const behind = BATTLE.lane(i, moment).replace(/^\d+등(, )?/, '');
        note.textContent =
          places[i] !== 1
            ? behind || '바로 뒤'
            : since[i] === null
              ? '선두'
              : '도착';
      });
      const mine = places[0];
      const me = find('.bt-me b');
      if (me.textContent !== (mine ? String(mine) : '–'))
        me.textContent = mine ? String(mine) : '–';
      find('.bt-me').classList.toggle('bt-none', !mine);
      pins.forEach((pin, i) => {
        const share = total ? moment.covered[i] / total : 0;
        pin.style.left = `${(share * 100).toFixed(1).replace(/\.0$/, '')}%`;
      });
      // My place changed while the race was running: that is shouted.
      if (
        playing &&
        mine > 0 &&
        before > 0 &&
        mine !== before &&
        since[0] === null
      )
        shout(mine < before ? `추월! ${mine}등` : `${mine}등으로 밀렸어요`);
      before = mine;
      // The first one in gets the middle of the screen, everyone after them a line of their own.
      since.forEach((in_, i) => {
        if (playing && in_ !== null && !arrived[i]) {
          if (since.every((other) => other === null || other <= in_))
            say(find('.bt-count'), '도착!', names[i]);
          else
            shout(
              places[i]
                ? `${names[i]}, ${places[i]}등 도착`
                : `${names[i]} 도착`,
            );
        }
      });
      arrived = since.map((in_) => in_ !== null);
      return places;
    },
  };
}

/** How fast the race is played: pressed, or reached with Tab. It stays as it is set, also for another go. */
function speeds(playback: RaceScreen['playback']): HTMLElement {
  const group = document.createElement('div');
  group.className = 'bt-rates';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', '재생 속도');
  const buttons = RATES.map((rate) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${rate}배속`;
    button.addEventListener('click', () => {
      playback.rate = rate;
      show();
    });
    return button;
  });
  const show = (): void =>
    buttons.forEach((button, k) =>
      button.setAttribute('aria-pressed', String(playback.rate === RATES[k])),
    );
  show();
  group.append(...buttons);
  return group;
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
  // The line-up shows everyone on the start line already: the race opens on that very picture.
  const cover = document.querySelector('.lu-cover')?.getBoundingClientRect();
  let arena: Arena | null = null;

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
    screen.element.classList.remove('bt-opening');
  };
  /** Everyone to the start line, the count, and off. */
  const countdown = (go: () => void): (() => void) => {
    callOff();
    screen.playback.seek(0);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      screen.element.classList.add('bt-opening');
      arena?.open(beat * SWING_BEATS);
    }
    COUNT.forEach((word, k) => {
      const call = (): void => {
        hud.count(word);
        // First the place as it was on the line-up and the count; then what a race has to say slides in.
        if (k === 1) screen.element.classList.remove('bt-opening');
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
    // Nothing of the race goes on behind it.
    screen.playback.seek(1);
    const battle = battleOf(entrants, versus);
    keepBattle(battle);
    openPodium(screen.element, battle, {
      again: () => countdown(() => screen.playback.start()),
      leave: () => screen.close(),
    });
  };

  const voice: RaceVoice = {
    ...BATTLE,
    finish: arrivalsOf(versus),
    // Asked once for every moment shown, so the game's writing follows the same moments as the title.
    title(moment, distance) {
      return BATTLE.title(
        moment,
        distance,
        hud.show(moment, live?.playback.playing ?? false),
      );
    },
    colours,
    seconds: seconds ?? raceSeconds(versus.total),
    after: { label: '결과 바로 보기', open: ceremony },
    track: async (canvas, count, widest, total) =>
      (arena = await createArena(canvas, {
        count,
        widest,
        total,
        cast: (lane) => loadMini(lookOf(entrants[lane], lane)),
        onDraw: hud.place,
        cover: cover?.height ? cover : undefined,
      })),
    launch: countdown,
    // Everyone is in; then the ceremony comes without being asked for.
    ended() {
      hud.count('경기 끝');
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
  screen.element.querySelector('.vs-race')?.append(speeds(screen.playback));
  screen.element.querySelector('.vs-stage')?.append(...hud.tags);
  // Whoever takes the race in hand is not counted at. Passing the graph with Tab is not taking it.
  const plot = screen.element.querySelector<HTMLElement>('.plot');
  plot?.addEventListener('pointerdown', callOff, true);
  plot?.addEventListener(
    'keydown',
    ({ key }) => {
      if (/^(Arrow(Left|Right)|Home|End)$/.test(key)) callOff();
    },
    true,
  );
  // Pressing play during the count means "go": the race starts, and the count stops with it.
  const play = screen.element.querySelector<HTMLElement>('.vs-play');
  play?.addEventListener('click', callOff, true);
  // The hand rests on play, so Space stops and starts the race (on the way back it would leave it).
  play?.focus({ preventScroll: true });
  return screen;
}
