import { openOverlay } from '../overlay';
import { plain } from '../plot';
import { formatDay } from '../upload/records';
import { formatKm } from '../upload/totals';
import { timeText, wordsOf, type Battle } from './battleHistory';
import { behindText } from './entrants';
import { CHEER, drawPaper, drawRays, GOLD } from './festive';
import { createPodium, POSED_S, type PodiumStage } from './podiumStage';
import { openShare } from './shareResult';
import './podium.css';

export interface PodiumScreen {
  element: HTMLElement;
  /** Settles once the characters are there (or are known not to come). */
  ready: Promise<void>;
  close(): void;
}

/** Free between the ground and the words under it, and over the buttons (pixels). */
const UNDER_PX = 16;

/**
 * The ceremony after a battle, laid over the race or over the line-up: the blocks come up, everyone drops onto
 * theirs, the winner last, and paper flies. Who it was and how long they took is written under their feet.
 */
export function openPodium(
  root: HTMLElement,
  battle: Battle,
  /**
   * What can be done next, as buttons: both take the ceremony away first. Going back is leaving: the race is over, so
   * nothing of it is waiting behind the ceremony. A battle from the past has neither.
   */
  next: { again?: () => void; leave?: () => void } = {},
): PodiumScreen {
  const { runners } = battle;
  const words = wordsOf(battle);
  const best = runners[0].seconds;
  const colours = [
    ...runners.map(({ look }) => look.shirt),
    CHEER,
    GOLD,
    '#fff',
  ];

  const element = document.createElement('section');
  element.className = 'podium-screen';
  element.setAttribute('aria-label', '시상대');
  element.innerHTML = `
    <div class="pd-stage" aria-hidden="true">
      <canvas class="pd-rays"></canvas>
      <canvas class="pd-figures"></canvas>
      <canvas class="pd-paper"></canvas>
    </div>
    <p class="vs-wait" role="status">분신을 불러오는 중이에요</p>
    <button type="button" class="pd-back btn-plain btn-back">참가자</button>
    <header class="pd-head">
      <p class="pd-what">${
        battle.same
          ? `${formatDay(battle.at)}, ${formatKm(battle.metres)} 대결`
          : `코스가 서로 달라서 ${formatKm(battle.metres)}까지 걸린 시간으로 겨뤘어요`
      }</p>
      <h1${words.title.length > 11 ? ' class="pd-long"' : ''}>${plain(words.title)}</h1>
      <p class="pd-say">${plain(words.say)}</p>
    </header>
    <ol class="pd-list">${runners
      .map((runner) => {
        const { name, place, seconds } = runner;
        const onBlock = place >= 1 && place <= 3;
        return `<li><b title="${plain(name)}"><span class="pd-place${onBlock ? ' pd-said' : ''}">${place ? `${place}등` : '순위 없음'}</span> ${plain(name)}</b><span class="pd-time">${timeText(runner)}</span>${
          place > 1 && seconds !== null && best !== null
            ? `<small>${behindText(seconds - best, true)}</small>`
            : ''
        }</li>`;
      })
      .join('')}</ol>
    <footer class="pd-actions">
      <button type="button" class="pd-share btn-main">결과 공유</button>
      ${next.again ? '<button type="button" class="pd-again btn-line">다시 달리기</button>' : ''}
      ${next.leave ? '<button type="button" class="pd-leave btn-line">참가자 바꾸기</button>' : ''}
    </footer>
  `;
  const find = <T extends HTMLElement>(selector: string) =>
    element.querySelector<T>(selector)!;
  const closeOverlay = openOverlay(root, element);
  const [head, what, say, list, actions] = [
    '.pd-head',
    '.pd-what',
    '.pd-say',
    '.pd-list',
    '.pd-actions',
  ].map((selector) => find(selector));
  const lines = [...list.querySelectorAll('li')];
  const [rays, paper] = ['.pd-rays', '.pd-paper'].map((selector) =>
    find<HTMLCanvasElement>(selector),
  );
  const pen = paper.getContext('2d')!;

  let stage: PodiumStage | null = null;
  let closed = false;
  let frame = 0;
  let begun = 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** The podium stands between the headline and the names, whatever the size of the window. */
  const room = () => {
    const ground = actions.offsetTop - list.offsetHeight - UNDER_PX * 2;
    return {
      ground,
      tall: ground - head.offsetTop - head.offsetHeight - UNDER_PX,
      wide: element.clientWidth - 80,
    };
  };
  function draw(seconds: number): void {
    if (!stage) return;
    const spots = stage.draw(seconds);
    const { ground } = room();
    spots.forEach(({ x, landed }, k) => {
      lines[k].style.width = `${stage!.apart - 10}px`;
      lines[k].style.transform =
        `translate(${x.toFixed(1)}px, ${(ground + UNDER_PX).toFixed(1)}px) translateX(-50%)`;
      lines[k].classList.toggle('pd-in', landed);
    });
    element.classList.toggle('pd-won', seconds >= stage.won);
    pen.clearRect(0, 0, paper.width, paper.height);
    drawPaper(
      pen,
      paper.width,
      paper.height,
      seconds - stage.won,
      colours,
      spots[0].x,
      spots[0].head + (ground - spots[0].head) * 0.4,
      [
        ...spots.map(({ face }) => face),
        ...[what, say].map((line) => ({
          x: paper.width / 2,
          y: head.offsetTop + line.offsetTop + line.offsetHeight / 2,
          wide: line.offsetWidth / 2 + 24,
          tall: line.offsetHeight,
        })),
      ],
    );
  }
  function tick(now: number): void {
    draw((now - begun) / 1000);
    frame = requestAnimationFrame(tick);
  }
  /** Sizes everything to the window, and the light to where the winner is. */
  function fit(): void {
    if (!stage) return;
    stage.resize();
    for (const canvas of [rays, paper]) {
      canvas.width = canvas.clientWidth;
      canvas.height = canvas.clientHeight;
    }
    const [{ x, head: top }] = stage.draw(stage.won + POSED_S);
    drawRays(rays.getContext('2d')!, x, top + 60, rays.height * 0.95);
    draw(still ? stage.won + POSED_S : (performance.now() - begun) / 1000);
  }
  const size = new ResizeObserver(fit);
  size.observe(element);

  const ready = createPodium(
    find<HTMLCanvasElement>('.pd-figures'),
    runners.map(({ look }) => look),
    runners.map(({ place }) => place),
    room,
  ).then(
    (made) => {
      if (closed) {
        made.close();
        return;
      }
      stage = made;
      begun = performance.now();
      element.classList.add('vs-ready');
      fit();
      if (!still) frame = requestAnimationFrame(tick);
    },
    (error: unknown) => {
      // The words say everything the picture would.
      console.error(error);
      element.classList.add('vs-alone', 'pd-won');
      find('.vs-wait').textContent = '분신을 불러오지 못했어요.';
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
  /** A way on from here: the ceremony leaves first. */
  const on = (selector: string, act?: () => void) =>
    element.querySelector(selector)?.addEventListener('click', () => {
      close();
      act?.();
    });
  on('.pd-back', next.leave);
  on('.pd-again', next.again);
  on('.pd-leave', next.leave);
  find('.pd-share').addEventListener('click', () => openShare(element, battle));
  find('.pd-back').focus({ preventScroll: true });
  return { element, ready, close };
}
