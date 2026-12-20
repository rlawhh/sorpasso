import { formatDuration } from '../upload/records';
import { formatKm, formatPace } from '../upload/totals';
import { plain } from '../plot';
import { gapText } from './gapText';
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
            <th scope="row"><i style="background:${colours[i]}"></i>${plain(names[i])}</th>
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

/**
 * A gap graph as numbers: seconds ahead of the first run at every kilometre and at the end. `leads` tells the
 * seconds at a distance; it is asked at the very metre, as the next point of a graph may lie across a GPS gap. Nothing is
 * filled in.
 */
export function gapTable(
  headers: readonly string[],
  leads: readonly ((metres: number) => number | null)[],
  total: number,
): string {
  const stops = [
    ...Array.from(
      { length: Math.max(Math.ceil(total / 1000) - 1, 0) },
      (_, k) => (k + 1) * 1000,
    ),
    total,
  ];
  const cell = (lead: number | null) =>
    lead === null
      ? 'GPS 끊김'
      : Math.round(lead) === 0
        ? '같음'
        : `${gapText(Math.abs(lead))} ${lead > 0 ? '앞' : '뒤'}`;
  return `<details class="plot-table"><summary>표로 보기</summary><table>
    <thead><tr><th scope="col">지점</th>${headers.map((name) => `<th scope="col">${plain(name)}</th>`).join('')}</tr></thead>
    <tbody>${stops
      .map(
        (metres) =>
          `<tr><th scope="row">${metres === total ? '끝' : `${metres / 1000} km`}</th>${leads.map((lead) => `<td>${cell(lead(metres))}</td>`).join('')}</tr>`,
      )
      .join('')}</tbody>
  </table></details>`;
}
