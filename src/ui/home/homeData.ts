import type { RecordRun } from '../course/run';
import { sameCourse } from '../course/run';
import { formatKm } from '../upload/totals';
import { carried, lastPassing } from '../versus/pairScreen';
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
  const known = leads.filter((lead) => lead !== null);
  const ahead = same
    ? runs[1].seconds - runs[0].seconds
    : (known[known.length - 1] ?? null);
  const passed = lastPassing(carried(leads));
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
    lead: at ?? (faster ? '처음부터 끝까지' : '이번에는'),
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
