import { readLook } from './looks';
import type { KenneyCharacter } from '../../outfit/kenneyOutfit';
import type { TwinFile } from '../../parse/twinFile';
import type { MiniLook } from '../../twin/miniRunner';
import { readRun, trackRun, type Run } from '../course/run';
import type { UploadedRecord } from '../upload/records';
import { tableColumns } from '../versus/splitTable';
import { SHIRTS } from '../versus/stage';
import { compareArrivalTime } from '../../align/compareRuns';
import { secondsAt, setAgainst, type Versus } from '../versus/versusData';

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

/** Seconds between two, as they are shown: whole ones, but tenths under a second, so two who are apart never show as level. */
export function gapText(seconds: number): string {
  if (seconds < 1) return `${seconds.toFixed(1)}초`;
  const whole = Math.round(seconds);
  return whole < 60
    ? `${whole}초`
    : `${Math.floor(whole / 60)}분${whole % 60 ? ` ${whole % 60}초` : ''}`;
}

/** How far behind, as it is shown. */
export function behindText(behind: number, inSeconds: boolean): string {
  if (!inSeconds) {
    if (behind >= 1000) return `${(behind / 1000).toFixed(1)} km 뒤`;
    return behind < 0.5 ? '바로 뒤' : `${Math.round(behind)} m 뒤`;
  }
  return `${gapText(behind)} 뒤`;
}

/** The entrants set against the first of them, under their names as they may be shown. */
export function raceOf(entrants: readonly Entrant[]): Versus {
  const versus = setAgainst(
    entrants.map(entrantRun),
    entrants.map(({ name }, lane) => cleanName(name, lane)),
    tableColumns(),
  );
  if (!versus.same) return versus;
  // One course has one finish line, but every watch counts its metres a little differently. Left as they are, someone
  // could lead all the way by metres and come in behind by the clock, so each is measured by the same course.
  return {
    ...versus,
    runs: versus.runs.map((run) => onCourse(run, versus.total)),
  };
}

/** The same run, second for second, with its finish at `total` metres. */
function onCourse(run: Run, total: number): Run {
  const share = total / run.metres;
  if (!Number.isFinite(share) || Math.abs(share - 1) < 1e-6) return run;
  const { samples } = run.track;
  const track = {
    ...run.track,
    samples: samples.map((sample) => ({
      ...sample,
      speed: sample.speed * share,
      distance: sample.distance * share,
    })),
  };
  return { ...trackRun(track), seconds: run.seconds };
}

/**
 * Seconds everyone took: to the finish of a shared course, else to the distance everybody ran. Null for someone who
 * passed that distance while GPS was lost: nobody saw when.
 */
export const arrivalsOf = ({ runs, total, same }: Versus): (number | null)[] =>
  runs.map((run) => {
    if (same) return run.seconds;
    // 김재환's function answers null where the run passed that distance without GPS; then there is no time to give.
    return compareArrivalTime(run.track, run.track, total) === null
      ? null
      : secondsAt(run, total);
  });

/** Where one entrant ended up. */
export interface Standing {
  /** The lane they raced in: their place among the entrants, and so their look. */
  lane: number;
  name: string;
  /** 1 for the winner; two with the very same time share a place. 0: no place, their time is not known. */
  place: number;
  /**
   * Seconds they took: to the finish of a shared course, else to the distance everybody ran. Null when they passed
   * that distance while GPS was lost: nobody saw when.
   */
  seconds: number | null;
  /** Seconds after the winner. */
  behind: number | null;
}

/** The result of a race, the winner first. */
export function standingsOf(versus: Versus): Standing[] {
  const { runs, names } = versus;
  const seconds = arrivalsOf(versus);
  const place = ranks(seconds.map((taken) => (taken === null ? null : -taken)));
  const best = Math.min(...seconds.filter((taken) => taken !== null));
  return runs
    .map((_, lane) => {
      const taken = seconds[lane];
      return {
        lane,
        name: names[lane],
        place: place[lane],
        seconds: taken,
        behind: taken === null ? null : taken - best,
      };
    })
    .sort(
      // Those without a place come last.
      (a, b) =>
        (a.place || Infinity) - (b.place || Infinity) || a.lane - b.lane,
    );
}

export const standings = (entrants: readonly Entrant[]) =>
  standingsOf(raceOf(entrants));
