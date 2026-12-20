import {
  KENNEY_ACCESSORIES,
  KENNEY_CHARACTERS,
  type KenneyAccessory,
  type KenneyCharacter,
} from '../../outfit/kenneyOutfit';
import { MINI_BOTTOM, MINI_SHOES, type MiniLook } from '../../twin/miniRunner';
import { formatDay, formatDuration } from '../upload/records';
import { formatKm } from '../upload/totals';
import { carried, lastPassing } from '../versus/pairScreen';
import { leadCurve, type Versus } from '../versus/versusData';
import { cleanName, lookOf, standingsOf, type Entrant } from './entrants';
import { gapText } from '../versus/gapText';

/** One person in a battle that is over. */
export interface BattleRunner {
  name: string;
  /** 1 for the winner; two with the very same time share a place. 0: their time is not known. */
  place: number;
  seconds: number | null;
  /** The one who was entered first: me. */
  mine: boolean;
  look: Pick<MiniLook, 'character' | 'shirt' | 'accessory'> &
    Required<Pick<MiniLook, 'bottom' | 'shoes'>>;
}

/** The result of a battle: all its ceremony needs, and nothing about where anybody ran. */
export interface Battle {
  /** The same for the same people with the same runs, however often they race. */
  id: string;
  /** When it was last run (ms). */
  at: number;
  metres: number;
  /** Everyone ran the same course; otherwise they were timed to a distance all of them ran. */
  same: boolean;
  /** The winner first. */
  runners: BattleRunner[];
  /** I won, and this is the last one I passed for good, so many metres into the run. */
  passed?: { name: string; metres: number };
}

/** Spots a lead is looked at to find where it changed hands. */
const STEPS = 720;

/** A short name for something long: the same again for the same thing, and nothing can be read from it. */
function digest(words: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < words.length; i++) {
    const sign = words.charCodeAt(i);
    a = Math.imul(a ^ sign, 2654435761);
    b = Math.imul(b ^ sign, 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Whom I passed last on my way to winning, and where. Null when I led all the way, or nobody saw it happen. */
function lastPassed(versus: Versus): Battle['passed'] | null {
  let found: Battle['passed'] | null = null;
  versus.runs.slice(1).forEach((_, k) => {
    const curve = leadCurve(versus, k + 1, STEPS);
    const share = lastPassing(carried(curve));
    if (share === null) return;
    const spot = Math.round(share * STEPS);
    // Passed while GPS was lost, or lost from sight after it: then it is not known where it was.
    if (curve.slice(spot - 1).includes(null)) return;
    const metres = share * versus.total;
    if (!found || metres > found.metres)
      found = { name: versus.names[k + 1], metres };
  });
  return found;
}

export function battleOf(
  entrants: readonly Entrant[],
  versus: Versus,
  at = Date.now(),
): Battle {
  const runners = standingsOf(versus).map(
    ({ lane, name, place, seconds }): BattleRunner => ({
      name,
      place,
      seconds,
      mine: lane === 0,
      look: {
        bottom: MINI_BOTTOM,
        shoes: MINI_SHOES,
        ...lookOf(entrants[lane], lane),
      },
    }),
  );
  const winners = runners.filter(({ place }) => place === 1);
  const passed =
    winners.length === 1 && winners[0].mine ? lastPassed(versus) : null;
  return {
    id: digest(
      JSON.stringify(
        entrants.map((entrant) =>
          'twin' in entrant ? entrant.twin.record : entrant.record.id,
        ),
      ),
    ),
    at,
    metres: versus.total,
    same: versus.same,
    runners,
    ...(passed ? { passed } : {}),
  };
}

/** How names that end in a digit are read out: whether that reading ends in a consonant. */
const CLOSED_DIGIT = '013678';

/** A name as the object of a sentence. Korean asks how its last sound ends; where that is not known, a polite 님 settles it. */
export function objectOf(name: string): string {
  const last = name.charCodeAt(name.length - 1);
  if (last >= 0xac00 && last <= 0xd7a3)
    return `${name}${(last - 0xac00) % 28 ? '을' : '를'}`;
  if (/\d$/.test(name))
    return `${name}${CLOSED_DIGIT.includes(name.slice(-1)) ? '을' : '를'}`;
  return `${name} 님을`;
}

export const timeText = ({ seconds }: BattleRunner) =>
  seconds === null ? 'GPS 끊김' : formatDuration(Math.floor(seconds) * 1000);

/** The headline of a result, and one true sentence under it. */
export function wordsOf({ runners, passed, metres }: Battle): {
  title: string;
  say: string;
} {
  const winners = runners.filter(({ place }) => place === 1);
  if (winners.length === 0)
    return { title: '경기 끝', say: 'GPS가 끊겨서 순위를 알 수 없어요' };
  if (winners.length > 1)
    return {
      title: `${winners.map(({ name }) => name).join(', ')} 공동 우승`,
      say: '같은 시간에 들어왔어요',
    };
  if (passed)
    return {
      title: 'SORPASSO!',
      say: `${formatKm(passed.metres)}에서 ${objectOf(passed.name)} 추월했어요`,
    };
  const [winner] = winners;
  const next = runners.find(({ place }) => place > 1);
  return {
    title: `${winner.name} 우승`,
    say: next
      ? `${next.name}보다 ${gapText(next.seconds! - winner.seconds!)} 빨랐어요`
      : `${formatKm(metres)}를 ${timeText(winner)}에 달렸어요`,
  };
}

/** The result in words, for where a picture cannot go. */
export function resultText(battle: Battle): string {
  const { title, say } = wordsOf(battle);
  return [
    `${title}${/[!?]$/.test(title) ? '' : '.'} ${say}`,
    `${formatDay(battle.at)}, ${formatKm(battle.metres)}`,
    ...battle.runners.map(
      (runner) =>
        `${runner.place ? `${runner.place}등` : '순위 없음'} ${runner.name} ${timeText(runner)}`,
    ),
    'Sorpasso',
  ].join('\n');
}

const KEY = 'sorpasso.battles';
export const MOST_BATTLES = 50;
const COLOUR = /^#[0-9a-f]{6}$/i;
/** Told when a battle is kept or thrown away. */
const CHANGED = 'sorpasso-battles';

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const isColour = (value: unknown): value is string =>
  typeof value === 'string' && COLOUR.test(value);
const parts = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};

function readRunner(value: unknown, k: number): BattleRunner | null {
  const { name, place, seconds, mine, look } = parts(value);
  const { character, shirt, bottom, shoes, accessory } = parts(look);
  if (
    typeof name !== 'string' ||
    !isNumber(place) ||
    !(seconds === null || isNumber(seconds)) ||
    // Who has a place has a time, and nobody else.
    place > 0 !== (seconds !== null) ||
    !KENNEY_CHARACTERS.includes(character as KenneyCharacter) ||
    !isColour(shirt) ||
    !isColour(bottom) ||
    !isColour(shoes)
  )
    return null;
  return {
    name: cleanName(name, k),
    place,
    seconds,
    mine: mine === true,
    look: {
      character: character as KenneyCharacter,
      shirt,
      bottom,
      shoes,
      ...(KENNEY_ACCESSORIES.includes(accessory as KenneyAccessory)
        ? { accessory: accessory as KenneyAccessory }
        : {}),
    },
  };
}

function readBattle(value: unknown): Battle | null {
  const { id, at, metres, same, runners, passed } = parts(value);
  if (
    typeof id !== 'string' ||
    !isNumber(at) ||
    !isNumber(metres) ||
    !Array.isArray(runners) ||
    runners.length < 2 ||
    runners.length > 4
  )
    return null;
  const people = runners.map(readRunner);
  if (!people.every((person) => person !== null)) return null;
  const { name, metres: where } = parts(passed);
  return {
    id,
    at,
    metres,
    same: same === true,
    runners: people,
    ...(typeof name === 'string' && isNumber(where)
      ? { passed: { name: cleanName(name, 1), metres: where } }
      : {}),
  };
}

/** The battles kept in this browser, the newest first. What cannot be read is left out. */
export function readBattles(): Battle[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept)
      ? kept.map(readBattle).filter((battle) => battle !== null)
      : [];
  } catch {
    // No store (a private window), or something else's writing under this name.
    return [];
  }
}

function write(battles: Battle[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(battles.slice(0, MOST_BATTLES)));
  } catch (error) {
    // The result is still shown and can be shared; it is only not there the next time.
    console.error(error);
  }
  document.dispatchEvent(new Event(CHANGED));
}

/** Puts a battle on top. Run again by the same people with the same runs, it takes the place of the one before. */
export const keepBattle = (battle: Battle): void =>
  write([battle, ...readBattles().filter(({ id }) => id !== battle.id)]);

export const forgetBattle = (id: string): void =>
  write(readBattles().filter((battle) => battle.id !== id));

/** Calls `act` whenever the battles kept have changed. */
export const onBattles = (act: () => void): void =>
  document.addEventListener(CHANGED, act);
