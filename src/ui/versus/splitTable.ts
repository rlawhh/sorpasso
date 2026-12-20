import { formatDuration } from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import type { Versus } from './versusData';

export const DIFFERENT_COURSE =
  '코스나 GPS 기록이 서로 달라서, 출발부터 같은 거리끼리 비교했어요.';

/** How many stretches the table has room for. The width is the one of the phone layout in versus.css. */
export const tableColumns = () => (window.innerWidth <= 820 ? 5 : 12);

/**
 * One row per run, one column per kilometre, as wide as that kilometre is on the graph above. The fastest of each
 * column stands out. Finishing times are only set against each other when everyone ran the same course.
 */
export function splitTable(
  { runs, names, splits, total, every, same }: Versus,
  colours: readonly string[],
): string {
  const [first] = splits;
  const paces = splits.map((own) => own.map(({ pace }) => Math.round(pace)));
  const fastest = first.map((_, k) =>
    Math.min(...paces.map((own) => own[k] ?? Infinity)),
  );
  const times = runs.map(({ seconds }) => Math.floor(seconds));
  const best = Math.min(...times);
  /** GPS distances rarely end on a round number: 4.997 km is a whole 5 km too. */
  const isWhole = (metres: number) => metres > every * 1000 - 5;
  // Level everywhere is nobody's win.
  const wins = (value: number, others: number[], top: number) =>
    value === top && others.some((other) => other > top)
      ? ' class="vs-win"'
      : '';
  return `
    <table class="vs-table">
      <colgroup>
        <col class="vs-col-name" />
        ${first.map(({ metres }) => `<col style="width:calc((100% - var(--name) - var(--time)) * ${metres / total})" />`).join('')}
        <col class="vs-col-time" />
      </colgroup>
      <thead><tr>
        <td></td>
        ${first.map((split, k) => `<th scope="col">${isWhole(split.metres) ? `${(k + 1) * every} km` : `<span class="vs-last">마지막 </span>${formatKm(split.metres)}`}</th>`).join('')}
        <th scope="col">전체</th>
      </tr></thead>
      <tbody>${runs
        .map(
          (_, i) => `<tr>
            <th scope="row"><i style="background:${colours[i]}"></i>${names[i]}</th>
            ${first
              .map((__, k) => {
                const own = splits[i][k];
                return own
                  ? `<td${wins(
                      paces[i][k],
                      paces.map((p) => p[k]),
                      fastest[k],
                    )}>${formatPace(own.pace)}</td>`
                  : '<td></td>';
              })
              .join('')}
            <td${same ? wins(times[i], times, best) : ''}>${formatDuration(times[i] * 1000)}</td>
          </tr>`,
        )
        .join('')}</tbody>
    </table>`;
}
