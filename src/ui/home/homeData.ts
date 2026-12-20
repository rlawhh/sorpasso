import type { RecordRun } from '../course/run';
import { sameCourse } from '../course/run';
import { formatKm } from '../upload/totals';
import { seenPassing } from '../versus/pairScreen';
import { leadCurve, type Versus } from '../versus/versusData';

/** How finely the course is asked who led. */
const STEPS = 200;
/** Closer than this at the end (seconds) is "the same". */
const LEVEL_S = 0.5;

/** The runs on the same course as `run`, itself included, newest first. */
export function matesOf(
  run: RecordRun,
  all: readonly RecordRun[],
): RecordRun[] {
  return all
    .filter((other) => other === run || sameCourse(run, other))
    .sort((a, b) => b.record.startMs - a.record.startMs);
}

/** Who a run is set against when nobody was picked: the one before it on the same course, or else any other. */
export const beforeOf = (
  run: RecordRun,
  mates: readonly RecordRun[],
): RecordRun | null =>
  mates.find(({ record }) => record.startMs < run.record.startMs) ??
  mates.find((other) => other !== run) ??
  null;

/** "22초", "1분 5초": a gap as people say it. */
export function formatGap(seconds: number): string {
  const whole = Math.round(Math.abs(seconds));
  return whole < 60
    ? `${whole}초`
    : `${Math.floor(whole / 60)}분 ${whole % 60}초`;
}

export interface Verdict {
  /** The line above the headline: where or how. May be empty. */
  lead: string;
  /** The headline: what happened between the newest run and the one before. */
  head: string;
  /** One sentence with the number. */
  say: string;
  /** Seconds the newest run was ahead at the end (below 0: behind); null when that is not known. */
  ahead: number | null;
  /** Seconds the newest run is ahead along the course, STEPS + 1 of them; null where GPS was lost. */
  leads: (number | null)[];
  /** Share of the course where the lead changed hands for good, or null. */
  passed: number | null;
}

/**
 * What to say about the newest run (the first of `versus`) against the second. `days` are their names in a sentence.
 * Nothing is said that the records do not show: an unknown end gives no number.
 */
export function verdictOf(
  versus: Versus,
  [newest, before]: readonly [string, string],
): Verdict {
  const { runs, total, same } = versus;
  const leads = leadCurve(versus, 1, STEPS).map((seconds) =>
    seconds === null ? null : -seconds,
  );
  // Not known at the end is not known: a number from further back would be another answer.
  const ahead = same ? runs[1].seconds - runs[0].seconds : leads[STEPS];
  const passed = seenPassing(leads);
  const where = same ? '끝에서' : `같이 달린 ${formatKm(total)}에서`;

  if (ahead === null) {
    return {
      lead: '',
      head: '나란히 달려 봤어요',
      say: 'GPS가 끊긴 곳이 있어서 차이를 다 알 수는 없어요.',
      ahead,
      leads,
      passed,
    };
  }
  if (Math.abs(ahead) < LEVEL_S) {
    return {
      lead: '',
      head: '지난 나와 똑같이 달렸어요',
      say: `${newest}의 나와 ${before}의 내가 ${where} 같이 들어왔어요.`,
      ahead,
      leads,
      passed,
    };
  }
  const at = passed === null ? null : `${formatKm(passed * total, 1)} 지점에서`;
  const faster = ahead > 0;
  return {
    // "All the way" is only said when all of the way was seen.
    lead:
      at ?? (faster && !leads.includes(null) ? '처음부터 끝까지' : '이번에는'),
    head: faster
      ? at
        ? '지난 나를 앞질렀어요'
        : '지난 나보다 앞섰어요'
      : at
        ? '지난 나에게 따라잡혔어요'
        : '지난 내가 더 빨랐어요',
    say: `${newest}의 내가 ${before}의 나보다 ${where} ${formatGap(ahead)} ${faster ? '빨랐어요' : '느렸어요'}.`,
    ahead,
    leads,
    passed,
  };
}

/** One column of the kilometres under the gap. */
export interface Stretch {
  /** "3 km", or what is left at the end: "마지막 0.62 km". */
  name: string;
  metres: number;
  /** Index of its last course point in the newest run. */
  to: number;
  /** Seconds per km of the newest run, and of the run before where it has this stretch. */
  pace: number;
  before: number | null;
}

/** A last stretch under this share of the course is too narrow a column for its own words. */
const TOO_SHORT = 0.08;
/** From this share on a last stretch has room to be called "마지막". */
const ROOMY = 0.15;

/**
 * The stretches of the newest run with the pace of the run before beside each, for columns as wide as their metres.
 * A rest at the end that would be too narrow to read is counted with the stretch before it: nothing is left out, and
 * every column still stands under its own part of the course.
 */
export function stretchesOf({
  splits: [mine, theirs],
  total,
  every,
}: Versus): Stretch[] {
  const parts = mine.map(({ metres, pace, to }, i) => {
    const other = theirs[i];
    return {
      metres,
      to,
      seconds: (pace * metres) / 1000,
      // The run before is measured over its own metres.
      before: other
        ? { metres: other.metres, seconds: (other.pace * other.metres) / 1000 }
        : null,
    };
  });
  const rest = parts[parts.length - 1];
  if (parts.length > 1 && rest.metres / total < TOO_SHORT) {
    parts.pop();
    const into = parts[parts.length - 1];
    into.metres += rest.metres;
    into.seconds += rest.seconds;
    into.to = rest.to;
    if (into.before && rest.before) {
      into.before.metres += rest.before.metres;
      into.before.seconds += rest.before.seconds;
    }
  }
  return parts.map(({ metres, to, seconds, before }, i) => ({
    // GPS distances rarely end on a round number: 1.997 km is a whole 2 km too.
    name:
      i < parts.length - 1 || Math.abs(metres - every * 1000) < 5
        ? `${(i + 1) * every} km`
        : `${metres / total < ROOMY ? '' : '마지막 '}${formatKm(metres)}`,
    metres,
    to,
    pace: (seconds / metres) * 1000,
    before: before ? (before.seconds / before.metres) * 1000 : null,
  }));
}

/**
 * Metres run in each of the last four calendar weeks, Monday first: three weeks ago, two weeks ago, last week and
 * this week, counted from `nowMs` (today). A week bar must mean the week its label says.
 */
export function weeksOf(
  runs: readonly { startMs: number; metres: number }[],
  nowMs: number,
): number[] {
  const mondayOf = (ms: number): number => {
    const day = new Date(ms);
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
    return day.getTime();
  };
  // By the calendar, not by 7 x 24 hours: a week with a clock change in it is still one week.
  const weeksAgo = (ms: number) =>
    Math.round((mondayOf(nowMs) - mondayOf(ms)) / (7 * 86_400_000));
  return [3, 2, 1, 0].map((ago) =>
    runs
      .filter(({ startMs }) => weeksAgo(startMs) === ago)
      .reduce((sum, { metres }) => sum + metres, 0),
  );
}

/**
 * What home says over its picture, in few words: how the newest run stands to the one before on the same course.
 * `before` is the day of that run as it is said ("12월 6일"), null when there is none. `ahead` as in a verdict.
 */
export function greetingOf(
  metres: number,
  before: string | null,
  ahead: number | null,
  /** How often the same course was run besides this time. */
  others = 0,
): { head: string; say: string } {
  if (before === null)
    return {
      head: '이 길의 첫 기록',
      say: others
        ? `이 뒤로 같은 길을 ${others}번 더 달렸어요.`
        : '같은 길을 한 번 더 달리면 지난 나와 나란히 달릴 수 있어요.',
    };
  const same = `${before}과 같은 길 ${formatKm(metres)}`;
  if (ahead === null)
    return {
      head: '지난 나와 나란히',
      say: `${same}. GPS가 끊겨 차이는 알 수 없어요.`,
    };
  if (Math.abs(ahead) < LEVEL_S)
    return { head: '지난 나와 나란히', say: `${same}, 같은 기록으로.` };
  return ahead > 0
    ? {
        head: '지난 나를 앞서다',
        say: `${same}, ${formatGap(ahead)} 더 빠르게.`,
      }
    : {
        head: '지난 내가 앞서다',
        say: `${same}, ${formatGap(ahead)} 더 느리게.`,
      };
}
