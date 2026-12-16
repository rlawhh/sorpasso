import type { PlayClock } from '../../twin/playClock';
import { formatDuration } from '../upload/records';
import './today.css';

const RATES = [1, 10, 30, 90];

export interface PlayBar {
  element: HTMLElement;
  playButton: HTMLButtonElement;
  /** Brings the button labels, time and slider up to the clock. The clock pauses itself at the end without telling anyone, so call it on a timer. */
  refresh(): void;
}

/** Look P play bar (play/pause, ×1 ×10 ×30 ×90, position slider, time), shared by 오늘 기록 and 비교. */
export function createPlayBar(
  clock: PlayClock,
  durationSeconds: number,
): PlayBar {
  const total = formatDuration(durationSeconds * 1000);
  const element = document.createElement('footer');
  element.className = 'td-card td-bar';
  element.innerHTML = `
    <button type="button" class="td-btn td-play">재생</button>
    <div class="td-rates" role="group" aria-label="배속">
      ${RATES.map(
        (rate) =>
          `<button type="button" class="td-btn" data-rate="${rate}" aria-pressed="false">×${rate}</button>`,
      ).join('')}
    </div>
    <input type="range" class="td-seek" min="0" max="${durationSeconds}" step="any" value="0" aria-label="재생 위치" />
    <span class="td-time"></span>
  `;
  const playButton = element.querySelector<HTMLButtonElement>('.td-play')!;
  const rateButtons = [
    ...element.querySelectorAll<HTMLButtonElement>('[data-rate]'),
  ];
  const seek = element.querySelector<HTMLInputElement>('.td-seek')!;
  const timeLabel = element.querySelector<HTMLElement>('.td-time')!;

  playButton.addEventListener('click', () =>
    clock.playing ? clock.pause() : clock.play(),
  );
  for (const button of rateButtons) {
    button.addEventListener('click', () =>
      clock.setRate(Number(button.dataset.rate)),
    );
  }
  // While the thumb is held, leave it where the finger is instead of pulling it back to the clock.
  let dragging = false;
  seek.addEventListener('pointerdown', () => (dragging = true));
  seek.addEventListener('pointerup', () => (dragging = false));
  seek.addEventListener('change', () => (dragging = false));
  seek.addEventListener('input', () => clock.seek(Number(seek.value)));

  function refresh(): void {
    const now = clock.now();
    playButton.textContent = clock.playing ? '일시정지' : '재생';
    timeLabel.textContent = `${formatDuration(now * 1000)} / ${total}`;
    if (!dragging) seek.value = String(now);
    for (const button of rateButtons) {
      const on = Number(button.dataset.rate) === clock.rate;
      button.setAttribute('aria-pressed', String(on));
    }
  }
  refresh();

  return { element, playButton, refresh };
}
