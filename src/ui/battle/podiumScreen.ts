import { compareArrivalTime } from '../../align/compareRuns';
import { openOverlay } from '../overlay';
import { formatDuration } from '../upload/records';
import { formatKm } from '../upload/totals';
import { secondsAt, type Versus } from '../versus/versusData';
import { behindText, lookOf, raceOf, ranks, type Entrant } from './entrants';
import { createPodium, type PodiumStage } from './podiumStage';
import './podium.css';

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
export function standingsOf({ runs, names, total, same }: Versus): Standing[] {
  const seconds = runs.map((run) => {
    if (same) return run.seconds;
    // 김재환's function answers null where the run passed that distance without GPS; then there is no time to give.
    return compareArrivalTime(run.track, run.track, total) === null
      ? null
      : secondsAt(run, total);
  });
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

/** Bits of paper that come down once when the podium opens: how many, and how long the last one takes (seconds). */
const CONFETTI = 28;
const CONFETTI_S = 2.6;

export interface PodiumScreen {
  element: HTMLElement;
  /** Settles once the characters stand there (or are known not to come). */
  ready: Promise<void>;
  close(): void;
}

/** The ceremony after a battle: the first three on their steps, and everyone's time. Laid over the race screen. */
export function openPodium(
  root: HTMLElement,
  entrants: readonly Entrant[],
  versus: Versus = raceOf(entrants),
  /** What can be done next, as buttons under the result: both take the ceremony away first. */
  next: { again?: () => void; leave?: () => void } = {},
): PodiumScreen {
  const result = standingsOf(versus);
  const looks = result.map(({ lane }) => lookOf(entrants[lane], lane));
  const winners = result.filter(({ place }) => place === 1);
  // The runners' own colours, and the gold and white of a ceremony between them.
  const festive = [...looks.map(({ shirt }) => shirt), '#ffd43b', '#ffffff'];

  const element = document.createElement('section');
  element.className = 'podium-screen';
  element.setAttribute('aria-label', '시상대');
  element.innerHTML = `
    <header class="pd-head">
      <button type="button" class="pd-back btn-plain btn-back">대결로</button>
      <h1>${winners.map(({ name }) => name).join('·')} ${winners.length > 1 ? '공동 우승' : '우승'}</h1>
      <p class="pd-sub">${
        versus.same
          ? `${formatKm(versus.total)} 대결`
          : `코스가 서로 달라서, ${formatKm(versus.total)}까지 걸린 시간으로 순위를 매겼어요.`
      }</p>
    </header>
    <div class="pd-stage">
      <canvas aria-hidden="true"></canvas>
      ${result.map(({ place }) => (place >= 1 && place <= 3 ? `<b class="pd-step" aria-hidden="true">${place}</b>` : '<b class="pd-step" hidden></b>')).join('')}
      ${result.map(({ name }) => `<span class="pd-name" aria-hidden="true">${name}</span>`).join('')}
      <div class="pd-confetti" aria-hidden="true">${Array.from(
        { length: CONFETTI },
        (_, k) =>
          // Spread by a fixed rule, not by chance: the same every time, and nothing to seed.
          `<i style="left:${((k * 37) % 100) + 0.5}%;background:${festive[k % festive.length]};animation-delay:${((k * 53) % 100) / 100}s;animation-duration:${CONFETTI_S - ((k * 29) % 100) / 100}s"></i>`,
      ).join('')}</div>
      <p class="vs-wait" role="status">분신을 불러오는 중이에요</p>
    </div>
    <ol class="pd-list">${result
      .map(
        (
          { name, place, seconds, behind },
          k,
        ) => `<li${place === 1 ? ' class="pd-first"' : ''}>
          <span class="pd-place">${place ? `${place}등` : '순위 없음'}</span>
          <b><i style="background:${looks[k].shirt}"></i><span>${name}</span></b>
          <span class="pd-time">${seconds === null ? 'GPS가 끊겨 알 수 없어요' : formatDuration(Math.floor(seconds) * 1000)}</span>
          <span class="pd-behind">${place <= 1 || behind === null ? '' : behindText(behind, true)}</span>
        </li>`,
      )
      .join('')}</ol>
    ${
      next.again || next.leave
        ? `<footer class="pd-actions">
            ${next.again ? '<button type="button" class="pd-again btn-main">다시 달리기</button>' : ''}
            ${next.leave ? '<button type="button" class="pd-leave btn-line">참가자 바꾸기</button>' : ''}
          </footer>`
        : ''
    }
  `;
  const find = <T extends HTMLElement>(selector: string) =>
    element.querySelector<T>(selector)!;
  const closeOverlay = openOverlay(root, element);
  // A long name is cut short in the list: the whole of it can still be read.
  for (const name of element.querySelectorAll<HTMLElement>('.pd-list b span'))
    name.title = name.textContent ?? '';
  const numbers = element.querySelectorAll<HTMLElement>('.pd-step');
  const nameTags = element.querySelectorAll<HTMLElement>('.pd-name');

  let stage: PodiumStage | null = null;
  let closed = false;
  let frame = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function draw(now: number): void {
    if (!stage) return;
    stage.draw(still ? 0.3 : now / 1000).forEach(({ x, step, head }, k) => {
      numbers[k].style.transform =
        `translate(${x}px, ${step}px) translate(-50%, -50%)`;
      nameTags[k].style.transform =
        `translate(${x}px, ${head}px) translate(-50%, -150%)`;
    });
    if (!still) frame = requestAnimationFrame(draw);
  }
  const size = new ResizeObserver(() => {
    stage?.resize();
    if (still) draw(0);
  });
  size.observe(find('.pd-stage'));

  const ready = createPodium(
    find<HTMLCanvasElement>('canvas'),
    looks,
    result.map(({ place }) => place),
  ).then(
    (made) => {
      if (closed) {
        made.close();
        return;
      }
      stage = made;
      element.classList.add('vs-ready');
      draw(performance.now());
    },
    (error: unknown) => {
      // The list below says everything the picture would.
      console.error(error);
      find('.vs-wait').textContent =
        '분신을 불러오지 못했어요. 순위는 아래에서 볼 수 있어요.';
    },
  );

  function close(): void {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    size.disconnect();
    stage?.close();
    closeOverlay();
  }
  find('.pd-back').addEventListener('click', close);
  element.querySelector('.pd-again')?.addEventListener('click', () => {
    close();
    next.again?.();
  });
  element.querySelector('.pd-leave')?.addEventListener('click', () => {
    close();
    next.leave?.();
  });
  find('.pd-back').focus({ preventScroll: true });
  return { element, ready, close };
}
